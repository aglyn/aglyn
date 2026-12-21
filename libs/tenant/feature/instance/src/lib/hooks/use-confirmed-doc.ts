/**
 * @license
 * Copyright 2026 Aglyn LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
'use client'

import {
  doc,
  getDocFromServer,
  onSnapshot,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
} from 'firebase/firestore'
import { useEffect, useState } from 'react'
import { createListenRetryBudget } from './listen-retry-budget'
import { trackListenConfirmation } from './helpers/listen-confirmation'

const RETRY_DELAY_MS = 400
const MAX_RETRIES = 8
const MAX_RETRY_DELAY_MS = 15_000

export interface ConfirmedDocState<T> {
  /** The doc's data (with `$id`), or undefined while loading / when absent. */
  data: T | undefined
  /**
   * True once an answer worth acting on has arrived: any snapshot that has
   * data, or a MISS the server itself has confirmed. Consumers must not
   * 404, fall back to a default, or otherwise treat "no doc" as real until
   * this is true.
   */
  ready: boolean
  /** True only when retries were exhausted — offer a retry, never a 404. */
  error: boolean
  /**
   * `data` is being served from the local cache and the server has not
   * confirmed it (AGL-1066). Never a reason to withhold the value — only a
   * reason not to let it decide something irreversible.
   */
  fromCache: boolean
}

export interface UseConfirmedDocOptions {
  /**
   * Also confirm a cache-served hit that EXISTS, not just a miss (AGL-1066).
   *
   * The base contract trusts any snapshot that exists, whatever its source.
   * That is right for ordinary content — the value was legitimately the
   * user's a moment ago, and blanking it costs more than it buys. It is NOT
   * right for the entitlement doc: `orgs/{orgId}` is the only plan source
   * (AGL-238), and a cached copy from before a plan change renders the org
   * at the wrong tier for as long as the session stays stale. AGL-887 closed
   * the tombstone direction of exactly this fault (a Business workspace
   * rendering as Free); this closes the stale-EXISTS direction.
   *
   * Opt-in because it can cost one extra server read, and only when the
   * listener has actually failed to reach the server — see the deferral in
   * the implementation. Enable it for entitlement-shaped documents only.
   */
  confirmCachedHit?: boolean
}

/**
 * How long a cached hit is allowed to stand before it is confirmed.
 *
 * Not zero, and this is the whole reason the option is affordable: on a
 * healthy load the first snapshot is routinely from cache and the server
 * snapshot follows within milliseconds. Confirming immediately would bill an
 * extra read on every mount for every user; waiting means the confirm fires
 * only when the server genuinely did not answer.
 */
const CONFIRM_CACHED_HIT_DELAY_MS = 1_500

/**
 * Confirms in flight, keyed by document path (AGL-1440).
 *
 * `useCurrentOrg` is a plain hook, not a context, and the console chrome mounts
 * it seven-plus times per page — user menu, org switcher, branding, and three
 * separate paths through `ConsolePluginsGate`. The `onSnapshot`s are nearly
 * free, because the SDK serves identical listens off ONE target; the confirms
 * are not. Each instance scheduled its own `getDocFromServer`, so a console
 * page load billed seven server reads of `orgs/{orgId}` to answer one question.
 *
 * Sharing the PROMISE, rather than suppressing the duplicates, is what keeps
 * this behaviour-preserving: every instance still resolves from a real server
 * snapshot and still calls `deliver(..., fromCache: false)`, so none of them is
 * left displaying a value flagged unconfirmed. Suppressing instead would leave
 * the six quiet instances on `fromCache: true` forever, which is a state
 * consumers are told means "do not let this decide anything irreversible".
 *
 * The entry is dropped as soon as it settles, so this is a burst collapser and
 * nothing more: a mount two seconds later asks the server again, exactly as it
 * does today. NOTHING about the entitlement is cached — this shares one READ
 * of the org document; every consumer evaluates the plan off it as before.
 */
const confirmsInFlight = new Map<
  string,
  Promise<DocumentSnapshot<DocumentData>>
>()

/** The server's copy of `ref`, shared with any confirm already in flight. */
function sharedConfirm(
  pathKey: string,
  ref: DocumentReference,
): Promise<DocumentSnapshot<DocumentData>> {
  const existing = confirmsInFlight.get(pathKey)
  if (existing) return existing
  const pending = getDocFromServer(ref).finally(() => {
    confirmsInFlight.delete(pathKey)
  })
  confirmsInFlight.set(pathKey, pending)
  return pending
}

/** Test seam — the in-flight map is module scope by design. */
export function resetConfirmedDocSharing(): void {
  confirmsInFlight.clear()
}

/**
 * A doc listen that never presents an unconfirmed miss (AGL-928).
 *
 * This is the shared form of the contract four consumers learned the hard
 * way (AGL-813/827/875/886/887): the console's multi-tab IndexedDB
 * persistence can serve a stale `noDocument` tombstone for a LIVE doc, and
 * a resumed listen never re-sends the correction — so `exists() === false`
 * from cache looks confirmed while being wrong. Symptoms ranged from valid
 * hosts 404ing to a Business workspace rendering as Free.
 *
 * Contract implemented here:
 * - Subscribe with a raw `onSnapshot` + exponential-backoff resubscribe:
 *   right after sign-in (and on cold loads behind App Check) the first
 *   listen can sit in transient `permission-denied` before the ID token
 *   attaches (AGL-216); reactfire's cached Observable would replay that
 *   error forever.
 * - A snapshot that EXISTS is trusted immediately, whatever its source.
 * - A snapshot that is MISSING and came from cache is confirmed via
 *   `getDocFromServer` before it is believed; a failed confirm leaves
 *   `ready` false rather than lying.
 * - Exhausted retries set `error` (and `ready`) so consumers can offer
 *   "try again" — never a false 404 or a fallback default.
 *
 * For QUERY listens the same contract lives in `useOrgHosts` (empty →
 * `getDocsFromServer` confirm); extract it the same way if a third query
 * consumer appears.
 *
 * @param segments Doc path segments (`['orgs', orgId]`), or null to idle
 *   (state resets while null, matching "clear on scope change").
 */
export function useConfirmedDoc<T extends Record<string, unknown>>(
  firestore: Firestore,
  segments: readonly [string, ...string[]] | null,
  options: UseConfirmedDocOptions = {},
): ConfirmedDocState<T> {
  const [state, setState] = useState<ConfirmedDocState<T>>({
    data: undefined,
    ready: false,
    error: false,
    fromCache: true,
  })
  // Effect key: a new path must tear down and restart the listen.
  const pathKey = segments ? segments.join('/') : null
  const confirmCachedHit = options.confirmCachedHit

  useEffect(() => {
    setState({ data: undefined, ready: false, error: false, fromCache: true })
    if (!pathKey) return

    let cancelled = false
    let unsubscribe: (() => void) | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    // Re-armed only by a server answer or a long healthy listen, never by a
    // cached snapshot (see createListenRetryBudget).
    const budget = createListenRetryBudget()
    // One confirm per mount, and never once the server has answered.
    let confirmTimer: ReturnType<typeof setTimeout> | null = null
    let confirmRequested = false
    const ref = doc(firestore, pathKey)
    /** What a save waits on while this read is unconfirmed (AGL-4120). */
    const confirmation = trackListenConfirmation(undefined, {
      // A confirmation kept through a fall back to the cache ran out
      // before the server answered again (AGL-4047).
      onLapse: () => {
        if (cancelled) return
        setState((current) =>
          current.fromCache ? current : { ...current, fromCache: true },
        )
      },
    })
    /** The cached values on screen, while they are (AGL-4120). */
    let shownFromCache: string | undefined

    const deliver = (
      exists: boolean,
      id: string,
      payload: Record<string, unknown> | undefined,
      fromCache: boolean,
    ) => {
      const values = JSON.stringify(exists ? (payload ?? null) : undefined)
      // The snapshot's own, unless it is a short fall back to the cache
      // after a confirmation, which keeps it (AGL-4047).
      const shown = confirmation.report(
        fromCache,
        !fromCache && shownFromCache !== undefined && shownFromCache !== values,
      )
      shownFromCache = fromCache ? (values ?? 'missing') : undefined
      setState({
        data: exists ? ({ $id: id, ...payload } as unknown as T) : undefined,
        ready: true,
        error: false,
        fromCache: shown,
      })
    }

    const subscribe = () => {
      budget.opened()
      unsubscribe = onSnapshot(
        ref,
        (snapshot) => {
          if (cancelled) return
          const fromCache = snapshot.metadata.fromCache
          budget.answered(fromCache)
          if (!fromCache && confirmTimer) {
            // The server answered on its own; nothing left to confirm.
            clearTimeout(confirmTimer)
            confirmTimer = null
          }
          if (!snapshot.exists() && fromCache) {
            // Unconfirmed miss: ask the server before believing it. On
            // failure stay un-ready — the listener remains subscribed and
            // the next (server) snapshot resolves it.
            void sharedConfirm(pathKey, ref)
              .then((server) => {
                if (cancelled) return
                deliver(server.exists(), server.id, server.data(), false)
              })
              .catch(() => undefined)
            return
          }
          deliver(snapshot.exists(), snapshot.id, snapshot.data(), fromCache)

          /**
           * Unconfirmed HIT (AGL-1066), for entitlement-shaped docs only.
           *
           * The value is already delivered above and stays on screen
           * whatever happens here — this never blanks the page and never
           * holds `ready` false, because a transient blip must not become a
           * wrong tier OR a 404. It only replaces a cached answer with the
           * server's when the server can be reached.
           */
          if (
            confirmCachedHit &&
            fromCache &&
            snapshot.exists() &&
            !confirmRequested &&
            !confirmTimer
          ) {
            confirmTimer = setTimeout(() => {
              confirmTimer = null
              confirmRequested = true
              void sharedConfirm(pathKey, ref)
                .then((server) => {
                  if (cancelled) return
                  deliver(server.exists(), server.id, server.data(), false)
                })
                // Could not reach the server: keep showing the cached value,
                // still flagged `fromCache`. Refusing to answer would be the
                // stale-`ready` false-404 this hook exists to prevent.
                .catch(() => undefined)
            }, CONFIRM_CACHED_HIT_DELAY_MS)
          }
        },
        () => {
          if (cancelled) return
          unsubscribe?.()
          const spent = budget.spend()
          if (spent < MAX_RETRIES) {
            const delay = Math.min(
              RETRY_DELAY_MS * 2 ** spent,
              MAX_RETRY_DELAY_MS,
            )
            timer = setTimeout(subscribe, delay)
          } else {
            // Keep whatever was already shown. A spent budget used to be
            // reachable only on a cold load with nothing cached; now that a
            // cached snapshot no longer re-arms it, a refused session spends
            // it with a value on screen, and blanking that would read as "no
            // such workspace" to callers that never look at `error`.
            setState((previous) => ({
              data: previous.data,
              ready: true,
              error: true,
              fromCache: true,
            }))
          }
        },
      )
    }
    subscribe()

    return () => {
      cancelled = true
      confirmation.release()
      if (timer) clearTimeout(timer)
      if (confirmTimer) clearTimeout(confirmTimer)
      unsubscribe?.()
    }
  }, [firestore, pathKey, confirmCachedHit])

  return state
}

export default useConfirmedDoc
