/**
 * @license
 * Copyright 2022 Aglyn LLC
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

import * as Aglyn from '@aglyn/aglyn'
import { sendAnalyticsBeacon } from '@aglyn/aglyn/app-utils/analytics-beacon'
import {
  resolveAuthoredEventName,
  trackAuthoredEvent,
  trackEvent,
} from '@aglyn/aglyn/app-utils/analytics-events'
import { recordSiteJourneyStep } from '@aglyn/aglyn/app-utils/site-journey'
import {
  claimFirstCampaignTouch,
  notePageCampaigns,
  utmTouchField,
  whenUtmTouchConsentSettles,
} from '@aglyn/aglyn/app-utils/utm-touch'
import { resolvePaletteVars } from '@aglyn/aglyn/app-utils/palette-sx'
import { useTheme } from '@mui/material/styles'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import type { SiteRuntimeProps } from '@aglyn/aglyn'
import * as MarketingModel from '../model'
import type {
  AnnouncementBarData,
  ClientAutomation,
  PopupData,
  ScreenExperiment,
} from '../model/site-contract'

/**
 * Overlay metrics beacon (AGL-200): fire-and-forget, never blocks UX.
 * With an `overlayId` (marketing-hub docs, AGL-271) the collector also
 * increments that overlay's own stats counters.
 */
function sendOverlayBeacon(
  hostId: string | undefined,
  overlay: string,
  overlayId?: string,
) {
  if (!hostId) return
  // Best-effort, and refused outright from a non-production build or a browser
  // marked ours — the same gate the pageview beacon passes. The GA mirror
  // below is NOT gated here: `trackEvent` carries the taxonomy's own
  // environment check and stamps `traffic_type` rather than dropping the hit.
  sendAnalyticsBeacon({
    hostId,
    overlay,
    ...(overlayId ? { overlayId } : {}),
  })
  // A funnel step (AGL-3605): a click on a bar or popup, by the overlay.
  if (overlay === 'barClick' || overlay === 'popupClick') {
    recordSiteJourneyStep('overlay', overlayId)
  }
  // GA mirror (wave v8): sites with Analytics configured see overlay
  // engagement in their own property; no-op without gtag.
  //
  // Through the taxonomy since AGL-1591 rather than raw gtag. `trackEvent`
  // already swallows everything and never throws, so the try/catch this used
  // to need is gone rather than kept as decoration.
  trackEvent('aglyn_overlay', {
    overlay_action: overlay,
    ...(overlayId ? { overlay_id: overlayId } : {}),
  })
}

/**
 * Site-wide announcement bar (AGL-195). Dismissal is per content-hash in
 * localStorage (no cookies): editing the text re-shows the bar for
 * everyone who hid the old one.
 */
/**
 * Experiments runner (AGL-253): deterministic per-visitor assignment for
 * the screen's experiments. The first active experiment wins (one per
 * screen); its variant tree — composed server-side per variant version —
 * swaps in via canvas.setNodes on hydration. Exposures beacon on
 * assignment; the conversion listener matches the experiment's goal and
 * beacons once per pageview.
 */
function ExperimentsRunner(props: {
  hostId?: string
  experiments: ScreenExperiment[]
  /** Host consent config (AGL-1498); decides where the visitor id may live. */
  consentHost?: Aglyn.VisitorConsentHost | null
}) {
  const { hostId, experiments, consentHost } = props

  useEffect(() => {
    if (!hostId || !experiments.length) return undefined
    const experiment = experiments[0]
    // Visitor-id persistence honors the consent gate (AGL-1498): without an
    // analytics yes on a consent-gated site, the id lives in sessionStorage —
    // variants stay stable within the visit, and the indefinite identifier
    // is not kept. The id never leaves the browser either way (the beacons
    // below carry no visitor id), which is why this is a persistence
    // downgrade rather than a kill switch on experiments.
    const persistence = Aglyn.resolveVisitorIdPersistence(
      consentHost,
      Aglyn.readStoredVisitorConsent(hostId),
    )
    let visitorId: string
    try {
      const storage =
        persistence === 'local' ? localStorage : sessionStorage
      // Read across BOTH stores so the assignment survives a consent move:
      // a session id promoted to local (consent granted mid-visit) and a
      // legacy local id migrating down to session both keep their variant.
      visitorId =
        storage.getItem(Aglyn.VISITOR_ID_STORAGE_KEY) ??
        sessionStorage.getItem(Aglyn.VISITOR_ID_STORAGE_KEY) ??
        localStorage.getItem(Aglyn.VISITOR_ID_STORAGE_KEY) ??
        ''
      if (!visitorId) {
        visitorId = `v-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
      }
      storage.setItem(Aglyn.VISITOR_ID_STORAGE_KEY, visitorId)
      // A pre-consent-tool id may still sit in localStorage from before the
      // gate existed; while un-consented it must not persist.
      if (persistence === 'session') {
        localStorage.removeItem(Aglyn.VISITOR_ID_STORAGE_KEY)
      }
    } catch {
      return undefined // No storage (privacy mode) — serve the default.
    }
    const variant = MarketingModel.assignExperimentVariant(
      // Wire-typed props (AGL-418); the plugin narrows its own enum.
      { status: experiment.status as never, variants: experiment.variants,
        ...(experiment.winnerVariantId
          ? { winnerVariantId: experiment.winnerVariantId }
          : {}),
        // End dates (AGL-273): past-end experiments serve the default.
        ...(experiment.endAtMs ? { endAtMs: experiment.endAtMs } : {}) },
      experiment.id,
      visitorId,
    )
    if (!variant) return undefined
    const payload = experiment.payloads[variant.id]
    if (payload) Aglyn.canvas.setNodes(payload as any)

    const beacon = (kind: 'exposure' | 'conversion') => {
      void fetch('/api/experiments/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId,
          experimentId: experiment.id,
          variantId: variant.id,
          kind,
        }),
        keepalive: true,
      }).catch(() => undefined)
      // GA mirror (wave v8): exposure/conversion events land in the
      // site's own Analytics property when configured. Through the taxonomy
      // since AGL-1591 — which also reserves the name against an authored
      // `trackGaEvent` step, so nothing hand-written can add itself to the
      // counts that decide which variant wins.
      trackEvent('aglyn_experiment', {
        experiment_id: experiment.id,
        variant_id: variant.id,
        experiment_action: kind,
      })
    }
    // Finished experiments serve the winner without counting stats.
    if (experiment.status !== 'running') return undefined
    beacon('exposure')

    // Goal listener — client-observable goals only; server-side goals
    // (bookings etc.) count through their own pipelines in a follow-up.
    const cleanups: Array<() => void> = []
    let converted = false
    const convert = () => {
      if (converted) return
      converted = true
      beacon('conversion')
    }
    const goal = experiment.goal?.event ?? 'formSubmission'
    if (goal === 'formSubmission') {
      const onSubmit = () => convert()
      document.addEventListener('submit', onSubmit, true)
      cleanups.push(() => document.removeEventListener('submit', onSubmit, true))
    } else if (goal === 'elementClick') {
      const selector = experiment.goal?.filter?.trim() || 'a, button'
      const onClick = (event: MouseEvent) => {
        const target = event.target as Element | null
        if (target?.closest?.(selector)) convert()
      }
      document.addEventListener('click', onClick, true)
      cleanups.push(() => document.removeEventListener('click', onClick, true))
    } else if (goal === 'scrollDepth') {
      const onScroll = () => {
        const doc = document.documentElement
        const max = doc.scrollHeight - window.innerHeight
        if (max <= 0 || (window.scrollY / max) * 100 >= 50) {
          convert()
          window.removeEventListener('scroll', onScroll)
        }
      }
      window.addEventListener('scroll', onScroll, { passive: true })
      cleanups.push(() => window.removeEventListener('scroll', onScroll))
    } else if (goal === 'timeOnPage') {
      const timer = setTimeout(convert, 30_000)
      cleanups.push(() => clearTimeout(timer))
    }
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
    // Experiments are static per pageview (ISR props).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId, experiments.length && experiments[0]?.id])

  return null
}

/**
 * Site-event automations engine (AGL-256/257): arms the page's triggers
 * (scroll depth, element visibility/clicks, exit intent, dwell time),
 * runs each fired action's CLIENT steps in the browser, and dispatches
 * actions with server steps to /api/events/dispatch. Every trigger fires
 * at most once per pageview.
 */
function AutomationsEngine(props: {
  hostId?: string
  automations: ClientAutomation[]
  /** Host routing map (screen id → slug) for rename-safe redirects. */
  screens?: Record<string, string>
  onShowOverlay: (overlayId: string) => void
}) {
  const { hostId, automations, screens, onShowOverlay } = props
  const showOverlayRef = useRef(onShowOverlay)
  showOverlayRef.current = onShowOverlay

  useEffect(() => {
    if (!hostId || !automations.length) return undefined
    const fired = new Set<string>()
    const cleanups: Array<() => void> = []

    const showToast = (
      message: string,
      severity: 'info' | 'success' | 'warning' | 'error',
    ) => {
      const toast = document.createElement('div')
      toast.textContent = message
      toast.setAttribute('role', 'status')
      Object.assign(toast.style, {
        position: 'fixed',
        bottom: '16px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: '2147483000',
        padding: '10px 16px',
        borderRadius: '8px',
        fontSize: '14px',
        fontFamily: 'system-ui, sans-serif',
        color: '#fff',
        backgroundColor:
          severity === 'error'
            ? '#c62828'
            : severity === 'warning'
              ? '#e65100'
              : severity === 'success'
                ? '#2e7d32'
                : 'rgba(0, 0, 0, 0.85)',
        maxWidth: '90vw',
      })
      document.body.appendChild(toast)
      setTimeout(() => toast.remove(), 6000)
    }

    const runClientSteps = (automation: ClientAutomation) => {
      for (const step of automation.steps) {
        try {
          if (
            step.type === 'addClass' ||
            step.type === 'removeClass' ||
            step.type === 'toggleClass'
          ) {
            // Expand the raw-id selector to also match the layout-composed
            // live id (AGL-573); non-leaf selectors are unchanged.
            const targets = document.querySelectorAll(
              Aglyn.expandLeafSelector(step.selector),
            )
            targets.forEach((element) => {
              if (step.type === 'addClass') {
                element.classList.add(step.className)
              } else if (step.type === 'removeClass') {
                element.classList.remove(step.className)
              } else {
                element.classList.toggle(step.className)
              }
            })
          } else if (
            step.type === 'setAttribute' ||
            step.type === 'removeAttribute'
          ) {
            /*
              The semantics half of a hand-built disclosure (AGL-2546).

              Deliberately in THIS loop rather than behind a guard of its own:
              it then inherits exactly the gating the visibility steps have,
              including which surfaces mount the runtime at all. A separate
              path reaching `document.querySelector` directly is how this
              would come to run somewhere `showElement` does not.

              The name is re-checked here and not only in the editor. The
              editor is a convenience; a step can reach this runtime from a
              document written before the allowlist existed, or by any route
              that does not pass through the console UI.

              A rejected name is a NO-OP, not a throw — the `catch` around
              this loop would otherwise let one bad attribute name silently
              drop every step after it in the same automation.
            */
            if (Aglyn.isInteractionAttributeAllowed(step.name)) {
              const name = step.name.trim().toLowerCase()
              const targets = document.querySelectorAll(
                Aglyn.expandLeafSelector(step.selector),
              )
              targets.forEach((element) => {
                if (step.type === 'setAttribute') {
                  element.setAttribute(name, step.value ?? '')
                } else {
                  element.removeAttribute(name)
                }
              })
            }
          } else if (step.type === 'scrollTo') {
            // One target, the first one on screen (AGL-2867). A target that
            // is missing, deleted or hidden makes the step a no-op, and the
            // steps after it in this automation still run.
            Aglyn.runScrollToStep(Aglyn.expandLeafSelector(step.selector), {
              behavior: step.behavior,
              offsetPx: step.offsetPx,
            })
          } else if (step.type === 'playVideo') {
            // The Video element's own poster press, sent to the element: the
            // player loads only now, exactly as it would for a click on the
            // poster, and under the same consent rules.
            Aglyn.runPlayVideoStep(Aglyn.expandLeafSelector(step.selector))
          } else if (step.type === 'elementCommand') {
            // One of the commands the element declares (AGL-4288), sent to the
            // element: it does what its own button would. An element that is
            // missing or hidden makes the step a no-op.
            const target = Aglyn.resolveStepTarget(Aglyn.expandLeafSelector(step.selector))
            if (target) Aglyn.dispatchElementCommand(target, step.command)
          } else if (step.type === 'stickyNav') {
            const target = document.querySelector(
              Aglyn.expandLeafSelector(step.selector?.trim() || 'header, nav'),
            )
            if (target instanceof HTMLElement) {
              target.style.position = 'sticky'
              target.style.top = '0'
              target.style.zIndex = '1100'
            }
          } else if (step.type === 'showHtml') {
            const container = document.createElement('div')
            // Sanitize (AGL-504): unlike runJs, showHtml is NOT dropped by the
            // JS entitlement gate, so raw innerHTML would let any automations-
            // tier author execute event-handler attributes (<img onerror>).
            //
            // ONE policy for the surface (AGL-2486). AGL-1901 moved rich text
            // and Custom HTML onto `sanitizeAuthorHtml`; this call was the
            // last raw DOMPurify left on a published page, and two sanitizers
            // with different rules on one surface is worse than the weaker of
            // them — a reviewer reads the strict one and assumes it covers
            // both. It did not: DOMPurify filters NO CSS, so every `style`
            // attribute arriving here reached the visitor unexamined while
            // the Custom HTML block beside it went through `sanitizeAuthorCss`.
            //
            // Nothing this used to refuse is now allowed. `sanitizeAuthorHtml`
            // is a strict SUBSET of the DOMPurify config it replaces, and that
            // is measured rather than asserted: `rich-text-hydration.spec.tsx`
            // holds this exact former config as `referenceShowHtmlPurify` and
            // runs the shared corpus through both. So the change is only in
            // what it ADDITIONALLY refuses:
            //
            //  - `style` now gets the CSS rule — `http:` and unknown-scheme
            //    `url()` neutered to `about:invalid`, and `@import`,
            //    `expression()`, `behavior:` and `-moz-binding` dropping the
            //    declaration whole. Character references are decoded BEFORE
            //    the scheme is judged, which the old config did not do: it
            //    emitted `url(&#104;ttp://…)` as a literal `http://`.
            //  - `<form>` stops being an element. The former FORBID_TAGS here
            //    listed `script, iframe, object, embed, base` and omitted
            //    `form` — alone among this repo's author-HTML configs, both of
            //    which forbade it — so a password field on the owner's live
            //    page was one paste away.
            //
            // What is deliberately NOT refused, on either side of the change:
            // a third-party `https:` `url()`, and `position:fixed` / `z-index`.
            // The first is AGL-1725's actor analysis (the site owner chooses
            // recipients for their own visitors); the second is a capability
            // the Styles panel already gives the same author as a first-class
            // field, so refusing it only here would move nothing.
            container.innerHTML = Aglyn.sanitizeAuthorHtml(step.html)
            document.body.appendChild(container)
          } else if (step.type === 'runJs') {
            // Business-gated server-side (dropped from props otherwise);
            // the site owner's own code running on their own page.
            // eslint-disable-next-line no-new-func
            new Function(step.code)()
          } else if (step.type === 'redirect') {
            // Screen targets resolve through the routing map (AGL-339) so
            // slug renames never break the interaction; url is the manual
            // fallback.
            const screenSlug =
              (step as any).screenId != null
                ? screens?.[(step as any).screenId]
                : undefined
            const destination =
              screenSlug != null
                ? Aglyn.screenRoutePathToUrl(screenSlug)
                : step.url
            if (destination) window.location.assign(destination)
          } else if (
            step.type === 'showElement' ||
            step.type === 'hideElement' ||
            step.type === 'toggleElement'
          ) {
            // Element choreography (AGL-562): class-based so "show"
            // reveals targets the author started hidden. The tenant page
            // ships the hidden-class rule in its SSR HTML; ensure is the
            // fallback for other embeddings. Grace delays + Escape/
            // outside-click dismissal ride the same step (AGL-589).
            Aglyn.ensureElementHiddenStyle()
            Aglyn.runElementVisibilityStep(
              step.type === 'showElement'
                ? 'show'
                : step.type === 'hideElement'
                  ? 'hide'
                  : 'toggle',
              // Expand so a show/hide/toggle authored against the raw
              // canvas id still reaches the layout-composed node (AGL-573).
              Aglyn.expandLeafSelector(step.selector),
              {
                delayMs: (step as { delayMs?: number }).delayMs,
                dismissOn: (
                  step as { dismissOn?: Aglyn.ElementDismissOption[] }
                ).dismissOn,
              },
            )
          } else if (
            step.type === 'openDrawer' ||
            step.type === 'closeDrawer' ||
            step.type === 'toggleDrawer'
          ) {
            // Drawer commands (AGL-562) ride the window event bus; the
            // muiDrawer element answers (first drawer for broadcasts).
            Aglyn.dispatchDrawerCommand(
              step.type === 'openDrawer'
                ? 'open'
                : step.type === 'closeDrawer'
                  ? 'close'
                  : 'toggle',
              step.drawerNodeId || undefined,
            )
          } else if (
            step.type === 'openMenu' ||
            step.type === 'closeMenu' ||
            step.type === 'toggleMenu'
          ) {
            // Menu commands (AGL-568) ride their own event bus like
            // drawers; the nav-menu elements answer (first menu for
            // broadcasts). A hover-enter trigger stamps the hover flag
            // so a menu opened this way closes itself when the pointer
            // leaves the trigger + panel surface.
            Aglyn.dispatchMenuCommand(
              step.type === 'openMenu'
                ? 'open'
                : step.type === 'closeMenu'
                  ? 'close'
                  : 'toggle',
              step.menuNodeId || undefined,
              { hover: automation.event === 'elementHoverEnter' },
            )
          } else if (step.type === 'trackGaEvent') {
            // AGL-1587: the name and the params are AUTHORED, which makes
            // this the least trustworthy analytics input in the repo — a
            // param could carry a form field's value. It goes through the
            // shared sanitizer and the reserved-name refusal like everything
            // else, never raw gtag.
            trackAuthoredEvent(step.eventName, step.params)
            // A funnel step (AGL-3605), under the name GA would receive; a
            // name GA would refuse is no step either.
            const journeyEvent = resolveAuthoredEventName(step.eventName).name
            if (journeyEvent) recordSiteJourneyStep('event', journeyEvent)
          } else if (step.type === 'siteAlert') {
            showToast(
              String(step.message ?? '').slice(0, 300),
              step.severity ?? 'info',
            )
          } else if (step.type === 'showOverlay') {
            if (step.overlayId) showOverlayRef.current(step.overlayId)
          }
        } catch (error) {
          console.error('automation step failed', error)
        }
      }
    }

    const fire = (automation: ClientAutomation) => {
      // Repeatable UI choreography (AGL-562): everyTime automations skip
      // the once-per-pageview gate (explicit caps below still apply).
      if (!automation.everyTime) {
        if (fired.has(automation.id)) return
        fired.add(automation.id)
      }
      // Once per visitor (AGL-266): a persisted flag outlives the pageview.
      if (automation.oncePerVisitor) {
        const key = `aglyn:auto:${automation.id}`
        try {
          if (localStorage.getItem(key)) return
          localStorage.setItem(key, '1')
        } catch {
          // Storage unavailable — degrade to once per pageview.
        }
      } else if (automation.oncePerSession) {
        // Once per session (AGL-274): survives navigation, not the tab.
        const key = `aglyn:auto:${automation.id}`
        try {
          if (sessionStorage.getItem(key)) return
          sessionStorage.setItem(key, '1')
        } catch {
          // Storage unavailable — degrade to once per pageview.
        }
      } else if (automation.cooldownMinutes) {
        // Cooldown (AGL-274): a timestamp gates re-fires for the visitor.
        const key = `aglyn:auto:${automation.id}:at`
        try {
          const last = Number(localStorage.getItem(key) ?? 0)
          if (
            last &&
            Date.now() - last < automation.cooldownMinutes * 60_000
          ) {
            return
          }
          localStorage.setItem(key, String(Date.now()))
        } catch {
          // Storage unavailable — degrade to once per pageview.
        }
      }
      runClientSteps(automation)
      if (automation.hasServerSteps) {
        void fetch('/api/events/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            hostId,
            actionId: automation.id,
            event: automation.event,
            payload: { path: window.location.pathname },
          }),
          keepalive: true,
        }).catch(() => undefined)
      }
    }

    /**
     * Elements that arrive AFTER this effect binds (AGL-2512).
     *
     * `elementVisible` and `scrollToElement` are the only two triggers that
     * resolve their targets by querying the DOM — every other one listens on
     * `document` and so needs no element to exist yet. A single query at bind
     * time made them dead on the two pages where the tree lands late: a
     * deferred lazy panel patched back in on interaction (AGL-1285), and a
     * gated screen's tree swapped in once the visitor is past the gate
     * (AGL-2510).
     *
     * One MutationObserver for all of them, not one each, and it stops the
     * moment nothing is left watching — these triggers fire once per pageview
     * by construction, so a page whose targets have all been seen pays
     * nothing for the rest of the visit. A page with no such automation never
     * starts one at all.
     */
    const pendingObservers: Array<() => void> = []
    let domObserver: MutationObserver | null = null
    const rescan = () => {
      for (const attach of [...pendingObservers]) attach()
      if (!pendingObservers.length) {
        domObserver?.disconnect()
        domObserver = null
      }
    }
    const watchLateElements = (attach: () => void) => {
      pendingObservers.push(attach)
      if (domObserver || typeof MutationObserver === 'undefined') return
      domObserver = new MutationObserver(rescan)
      domObserver.observe(document.body, { childList: true, subtree: true })
    }
    const stopWatching = (attach: () => void) => {
      const index = pendingObservers.indexOf(attach)
      if (index >= 0) pendingObservers.splice(index, 1)
      if (!pendingObservers.length) {
        domObserver?.disconnect()
        domObserver = null
      }
    }
    cleanups.push(() => {
      pendingObservers.length = 0
      domObserver?.disconnect()
      domObserver = null
    })

    for (const automation of automations) {
      const { event, threshold } = automation
      // Composition namespaces a node's live `data-aglyn` id, but the
      // interaction builder records the RAW canvas id in the selector.
      // Expand it so the trigger still matches the live element — layouts
      // (AGL-573) and reusable-component grafts (AGL-1229), the latter being
      // why every interaction authored inside the Site nav bound to nothing.
      // Hand-typed CSS selectors pass through untouched.
      const selector = automation.selector
        ? Aglyn.expandLeafSelector(automation.selector)
        : automation.selector
      if (event === 'pageVisit') {
        fire(automation)
      } else if (event === 'timeOnPage') {
        const timer = setTimeout(
          () => fire(automation),
          Math.max(1, threshold ?? 5) * 1000,
        )
        cleanups.push(() => clearTimeout(timer))
      } else if (event === 'scrollDepth') {
        const onScroll = () => {
          const doc = document.documentElement
          const max = doc.scrollHeight - window.innerHeight
          const percent = max > 0 ? (window.scrollY / max) * 100 : 100
          if (percent >= Math.min(100, Math.max(1, threshold ?? 50))) {
            fire(automation)
            window.removeEventListener('scroll', onScroll)
          }
        }
        window.addEventListener('scroll', onScroll, { passive: true })
        cleanups.push(() => window.removeEventListener('scroll', onScroll))
      } else if (event === 'elementVisible' || event === 'scrollToElement') {
        if (!selector) continue
        let fired = false
        const observer = new IntersectionObserver((entries) => {
          if (fired || !entries.some((entry) => entry.isIntersecting)) return
          fired = true
          fire(automation)
          observer.disconnect()
          stopWatching(attachTargets)
        })
        // Re-entrant: called again on every DOM change until the trigger
        // fires, and observing an element twice is a no-op, so a rescan costs
        // one `querySelectorAll` and nothing else.
        const attachTargets = () => {
          if (fired) return stopWatching(attachTargets)
          document
            .querySelectorAll(selector)
            .forEach((target) => observer.observe(target))
        }
        attachTargets()
        watchLateElements(attachTargets)
        cleanups.push(() => observer.disconnect())
      } else if (event === 'elementClick') {
        if (!selector) continue
        const onClick = (mouseEvent: MouseEvent) => {
          const target = mouseEvent.target as Element | null
          if (target?.closest?.(selector)) fire(automation)
        }
        document.addEventListener('click', onClick, true)
        cleanups.push(() =>
          document.removeEventListener('click', onClick, true),
        )
      } else if (
        event === 'elementHoverEnter' ||
        event === 'elementHoverLeave'
      ) {
        // Hover choreography (AGL-562): delegated mouseover/mouseout with
        // enter/leave semantics — moves WITHIN the matched element (its
        // own children) never re-fire.
        if (!selector) continue
        const onHover = (mouseEvent: MouseEvent) => {
          const target = mouseEvent.target as Element | null
          const match = target?.closest?.(selector)
          if (!match) return
          const related = mouseEvent.relatedTarget as Element | null
          if (related && match.contains(related)) return
          fire(automation)
        }
        const type = event === 'elementHoverEnter' ? 'mouseover' : 'mouseout'
        document.addEventListener(type, onHover, true)
        cleanups.push(() =>
          document.removeEventListener(type, onHover, true),
        )
      } else if (event === 'exitIntent') {
        const onLeave = (mouseEvent: MouseEvent) => {
          if (mouseEvent.clientY <= 0) fire(automation)
        }
        document.addEventListener('mouseleave', onLeave)
        cleanups.push(() => document.removeEventListener('mouseleave', onLeave))
      }
    }
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
    // Automations are static per pageview (ISR props).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hostId,
    screens,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    JSON.stringify(automations.map((automation) => automation.id)),
  ])

  return null
}

/**
 * The bar's live height, published on `<html>` while it is up (AGL-4176), the
 * same contract as the admin bar's `--aglyn-admin-bar-height`. A site header
 * lying over the hero is absolute to the top of the page, so nothing in flow
 * can move it; `muiAppBar`'s `overHero` header adds this to its `top`.
 */
export const ANNOUNCEMENT_BAR_HEIGHT_VAR = '--aglyn-announcement-bar-height'

function AnnouncementBar(props: {
  bar: AnnouncementBarData
  hostId?: string
}) {
  const { bar, hostId } = props
  const palette = useTheme().palette as unknown as Record<string, unknown>
  const storageKey = `aglyn-abar-${bar.contentHash}`
  const [hidden, setHidden] = useState(true)
  const barRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = barRef.current
    if (hidden || !element) return undefined
    const root = document.documentElement
    const publish = () =>
      root.style.setProperty(
        ANNOUNCEMENT_BAR_HEIGHT_VAR,
        `${element.getBoundingClientRect().height}px`,
      )
    publish()
    // The words wrap onto a second line on a phone, and rewrap on a rotate.
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish)
    observer?.observe(element)
    return () => {
      observer?.disconnect()
      root.style.removeProperty(ANNOUNCEMENT_BAR_HEIGHT_VAR)
    }
  }, [hidden])
  useEffect(() => {
    try {
      setHidden(Boolean(window.localStorage.getItem(storageKey)))
    } catch {
      setHidden(false)
    }
  }, [storageKey])
  // Impression (AGL-271): once per pageview, only when actually shown.
  useEffect(() => {
    if (!hidden) sendOverlayBeacon(hostId, 'barImpression', bar.overlayId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden])
  if (hidden) return null
  const style: CSSProperties = {
    position: 'relative',
    zIndex: 1300,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: '8px 40px 8px 16px',
    fontSize: 14,
    fontFamily: 'system-ui, sans-serif',
    textAlign: 'center',
    // A theme colour (AGL-4292) paints the site theme's value, light or dark,
    // falling back to the colour stored beside it.
    color: resolvePaletteVars(bar.textColor || '#fff', palette),
    backgroundColor: resolvePaletteVars(bar.backgroundColor || '#111827', palette),
  }
  const text = bar.href ? (
    <a
      href={bar.href}
      onClick={() => sendOverlayBeacon(hostId, 'barClick', bar.overlayId)}
      style={{ color: 'inherit', textDecoration: 'underline' }}
    >
      {bar.text}
    </a>
  ) : (
    <span>{bar.text}</span>
  )
  return (
    <div ref={barRef} role="region" aria-label="Announcement" style={style}>
      {text}
      {bar.dismissible ? (
        <button
          type="button"
          aria-label="Dismiss announcement"
          onClick={() => {
            try {
              window.localStorage.setItem(storageKey, '1')
            } catch {
              // Storage may be unavailable (private mode); hide anyway.
            }
            sendOverlayBeacon(hostId, 'barDismiss', bar.overlayId)
            setHidden(true)
          }}
          style={{
            position: 'absolute',
            right: 8,
            top: '50%',
            transform: 'translateY(-50%)',
            border: 'none',
            background: 'transparent',
            color: 'inherit',
            fontSize: 16,
            lineHeight: 1,
            cursor: 'pointer',
            padding: 6,
          }}
        >
          {'✕'}
        </button>
      ) : null}
    </div>
  )
}

/**
 * Promotional popup (AGL-196). Client owns: schedule-window re-check (the
 * page is ISR-cached), trigger timing (delay/scroll/exit), and frequency
 * capping via a per-content-hash localStorage stamp (no cookies). ESC and
 * backdrop close; reduced-motion preferences skip the entrance ease.
 */
function PopupOverlay(props: {
  popup: PopupData
  hostId?: string
}) {
  const { popup, hostId } = props
  const storageKey = `aglyn-popup-${popup.contentHash}`
  const [open, setOpen] = useState(false)
  // Email capture (AGL-200): submits into the forms pipeline (inbox +
  // contacts); success suppresses the popup for ~10 years.
  const [email, setEmail] = useState('')
  // The honeypot's value, held in state so whatever a bot typed into the
  // hidden input below is what gets POSTed (AGL-1665). This used to be a
  // hardcoded `website: ''` in the request body: the route drops a
  // submission only when the field is NON-empty, so a constant empty string
  // never failed the check — it removed it. There was no field on the page
  // to fill and no value a script could set, which made the popup the one
  // form surface on the site with no honeypot at all.
  const [website, setWebsite] = useState('')
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    if (open) sendOverlayBeacon(hostId, 'popupImpression', popup.overlayId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hostId])

  useEffect(() => {
    const now = Date.now()
    if (popup.startAtMs && now < popup.startAtMs) return
    if (popup.endAtMs && now > popup.endAtMs) return
    try {
      // The decision itself is a pure function in the model (AGL-2174) —
      // which store to read is the whole feature, and it has to agree with
      // what `close` writes.
      const suppressed = MarketingModel.popupSuppressed(
        popup,
        MarketingModel.popupCapStore(popup) === 'session'
          ? { sessionFlag: window.sessionStorage.getItem(storageKey) }
          : { lastShownMs: Number(window.localStorage.getItem(storageKey) ?? 0) },
        now,
      )
      if (suppressed) return
    } catch {
      // Storage unavailable: show at most per-pageview.
    }
    let cleanup: (() => void) | undefined
    if (popup.trigger === 'scroll') {
      const threshold = Math.min(100, Math.max(0, popup.triggerValue)) / 100
      const onScroll = () => {
        const height =
          document.documentElement.scrollHeight - window.innerHeight
        if (height <= 0 || window.scrollY / height >= threshold) {
          setOpen(true)
        }
      }
      window.addEventListener('scroll', onScroll, { passive: true })
      cleanup = () => window.removeEventListener('scroll', onScroll)
    } else if (popup.trigger === 'exit') {
      const onLeave = (event: MouseEvent) => {
        if (event.clientY <= 0) setOpen(true)
      }
      document.addEventListener('mouseout', onLeave)
      cleanup = () => document.removeEventListener('mouseout', onLeave)
    } else {
      const timer = window.setTimeout(
        () => setOpen(true),
        Math.max(0, popup.triggerValue) * 1000,
      )
      cleanup = () => window.clearTimeout(timer)
    }
    return cleanup
  }, [popup, storageKey])

  const close = (kind: 'popupDismiss' | 'popupClick' = 'popupDismiss') => {
    try {
      // Written to whichever store the cap READS (AGL-2174). Stamping
      // `localStorage` for a session-capped popup would leave a timestamp
      // nothing reads, outliving the cap it was meant to record.
      if (MarketingModel.popupCapStore(popup) === 'session') {
        window.sessionStorage.setItem(storageKey, '1')
      } else {
        window.localStorage.setItem(storageKey, String(Date.now()))
      }
    } catch {
      // Private mode etc. — closing still works for this pageview.
    }
    sendOverlayBeacon(hostId, kind, popup.overlayId)
    setOpen(false)
  }

  const handleEmailSubmit = async () => {
    const value = email.trim()
    if (!value || submitted) return
    try {
      const response = await fetch('/api/forms/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hostId,
          // The door this capture comes through (AGL-3029): the popup is a
          // Marketing element, so a site that switched Forms off still
          // collects the address it shows the popup for.
          door: 'popup',
          formName: 'Popup',
          fields: { email: value },
          path: window.location.pathname,
          // Submitted AS-IS (AGL-1665) — the point of a honeypot is that the
          // client never judges it. `libs/plugins/mui/.../form.tsx` reads its
          // own hidden `website` input off the FormData and forwards it the
          // same way; `/api/forms/submit` is the single place that decides.
          website,
          // The campaign this visitor came from, when they came from one. A
          // popup capture is often a site's highest-converting door, so it
          // reports its campaign for the same reason it reports its lead.
          ...utmTouchField(),
        }),
      })
      // The popup's email capture is a lead, and it reported none: an
      // announcement popup is often a site's highest-converting capture, and
      // the merchant saw the impression and the dismiss (`aglyn_overlay`) with
      // nothing in between. The generic form block has sent `generate_lead`
      // since AGL-1561; this door was simply never wired to it.
      //
      // Gated on `response.ok`, unlike the visitor-facing thank-you below.
      // The two disagree deliberately: a spam-refused or rate-limited capture
      // is still shown the thank-you — telling a real visitor to try again
      // after a honeypot verdict would leak the honeypot — but it is NOT a
      // lead, and counting it would inflate the only number the merchant uses
      // to judge whether the popup is worth interrupting people with.
      //
      // `form_name` is the block's own name, matching the `formName` on the
      // wire; the address the visitor just typed never leaves this function.
      if (response.ok) {
        trackEvent('generate_lead', {
          form_name: 'Popup',
          form_location: window.location.pathname,
        })
      }
    } catch {
      // Best-effort — still thank the visitor.
    }
    setSubmitted(true)
    try {
      // Far-future stamp: a successful capture never re-prompts.
      window.localStorage.setItem(
        storageKey,
        String(Date.now() + 315360000000),
      )
    } catch {
      // Ignore.
    }
  }

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) return null
  return (
    <div
      onClick={() => close()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2147483200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(0, 0, 0, 0.5)',
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={popup.headline || 'Announcement'}
        onClick={(event) => event.stopPropagation()}
        style={{
          maxWidth: 420,
          width: '100%',
          background: '#fff',
          color: '#111827',
          borderRadius: 12,
          overflow: 'hidden',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.35)',
          fontFamily: 'system-ui, sans-serif',
          position: 'relative',
        }}
      >
        <button
          type="button"
          aria-label="Close"
          onClick={() => close()}
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            border: 'none',
            background: 'rgba(255, 255, 255, 0.85)',
            borderRadius: '50%',
            width: 28,
            height: 28,
            cursor: 'pointer',
            fontSize: 14,
            lineHeight: 1,
          }}
        >
          {'✕'}
        </button>
        {/* The popup image is a free-text console field rendered verbatim —
            one of AGL-1725's raw author sinks. Scheme rule only, never a
            host check: `http:` and unknown schemes render nothing;
            https/relative (the media picker's forms) render as stored,
            except a library file's Storage URL, which the resolver routes
            through the site's CDN like every other image (AGL-3506). */}
        {popup.imageUrl && !Aglyn.isRefusedAuthorImageSrc(popup.imageUrl) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={Aglyn.siteRelativeMediaSrc(popup.imageUrl, { hostId })}
            // AGL-1896. This was a hardcoded `alt=""` with no field behind
            // it. Still empty when the author left it empty — a decorative
            // banner beside its own headline is the case `alt=""` exists for
            // — but it is now their choice rather than ours, and picking the
            // image from the library fills it in from the asset.
            alt={popup.imageAlt ?? ''}
            style={{
              width: '100%',
              maxHeight: 200,
              objectFit: 'cover',
              display: 'block',
            }}
          />
        ) : null}
        <div style={{ padding: 24, textAlign: 'center' }}>
          {popup.headline ? (
            <h2 style={{ margin: '0 0 8px', fontSize: 20 }}>
              {popup.headline}
            </h2>
          ) : null}
          <p style={{ margin: 0, fontSize: 14, whiteSpace: 'pre-wrap' }}>
            {popup.body}
          </p>
          {popup.collectEmail ? (
            <div style={{ marginTop: 16 }}>
              {submitted ? (
                <p style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>
                  {'Thanks — you are on the list!'}
                </p>
              ) : (
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    void handleEmailSubmit()
                  }}
                  style={{ display: 'flex', gap: 8, justifyContent: 'center' }}
                >
                  <input
                    type="email"
                    required
                    placeholder="you@example.com"
                    // Same nameless-input defect as the newsletter block
                    // (AGL-2392). A popup is modal-ish and arrives unbidden,
                    // so a screen-reader user meets this field with no
                    // surrounding context at all.
                    aria-label="Email address"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    style={{
                      flex: 1,
                      maxWidth: 240,
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: '1px solid #d1d5db',
                      fontSize: 14,
                    }}
                  />
                  {/* Honeypot: humans never see or fill this (AGL-1665).
                      Off-screen rather than `display:none`/`hidden`, and
                      named `website`, so the naive form-filling bots the
                      route's check is aimed at treat it as an ordinary
                      field — the same bait, presented the same way, as the
                      site form's. Out of flow, so the flex row above is
                      unchanged. */}
                  <input
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    value={website}
                    onChange={(event) => setWebsite(event.target.value)}
                    style={{
                      position: 'absolute',
                      left: '-5000px',
                      height: 0,
                      width: 0,
                    }}
                  />
                  <button
                    type="submit"
                    style={{
                      padding: '8px 16px',
                      borderRadius: 8,
                      border: 'none',
                      background: '#111827',
                      color: '#fff',
                      fontSize: 14,
                      cursor: 'pointer',
                    }}
                  >
                    {'Sign up'}
                  </button>
                </form>
              )}
            </div>
          ) : null}
          {popup.ctaHref && popup.ctaLabel ? (
            <a
              href={popup.ctaHref}
              onClick={() => close('popupClick')}
              style={{
                display: 'inline-block',
                marginTop: 16,
                padding: '10px 24px',
                borderRadius: 8,
                background: '#111827',
                color: '#fff',
                textDecoration: 'none',
                fontSize: 14,
              }}
            >
              {popup.ctaLabel}
            </a>
          ) : null}
        </div>
      </div>
    </div>
  )
}


/** The page-props slice the server enricher writes for a page filed under a campaign. */
export interface CampaignPageData {
  screenId: string
  campaignIds: string[]
}

/**
 * Pageviews already reported to their campaigns, keyed by host and address.
 * Module scope for the reason the pageview beacon's guard is: a page remounts
 * on its own, and a remount is not a second visit.
 */
const campaignVisitsReported = new Set<string>()

/**
 * How long the visit report waits for the visitor's storage consent to
 * settle before it reports the view alone. Long enough for the region check
 * a consent posture runs on load; short enough that a stalled one still
 * counts the page view.
 */
const CAMPAIGN_VISIT_CONSENT_WAIT_MS = 10_000

/**
 * A PAGE FILED UNDER A CAMPAIGN IS A CAMPAIGN TOUCH (AGL-3461).
 *
 * On every pageview this tells the core which campaigns the page is filed
 * under — the touch every conversion door on the page then reports, live and
 * with nothing written, and the one the device remembers under the visitor's
 * analytics grant (`utm-touch.ts`). A page filed under nothing clears the
 * live touch and keeps the remembered one.
 *
 * And it reports the visit to each campaign through the site collector's
 * `campaignVisit` beacon: a view of the campaign's page, and — when this is
 * the device's first campaign touch in the window — a first visit. A link
 * carrying a `utm_campaign` label is a touch too, credited as a first visit
 * to the campaign that declares it; the server answers which one. The
 * first-touch claim waits for consent to settle, because asked before it an
 * unresolved state would read as "may not remember", and the view would be
 * counted as nobody's first.
 *
 * Renders nothing.
 */
function CampaignPageTouch(props: {
  hostId?: string
  campaignPage: CampaignPageData | null
}) {
  const { hostId, campaignPage } = props
  const screenId = campaignPage?.screenId ?? ''
  const idsKey = (campaignPage?.campaignIds ?? []).join(',')

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const ids = idsKey ? idsKey.split(',') : []
    notePageCampaigns(
      ids.length ? { screenId, containerIds: ids, path: window.location.pathname } : null,
    )
    if (!hostId) return undefined
    const label = (new URLSearchParams(window.location.search).get('utm_campaign') ?? '')
      .trim()
      .toLowerCase()
      .slice(0, 100)
    if (!ids.length && !label) return undefined
    const visitKey = `${hostId}\x00${window.location.pathname}${window.location.search}`
    if (campaignVisitsReported.has(visitKey)) return undefined

    let done = false
    const report = (allowed: boolean) => {
      if (done) return
      done = true
      campaignVisitsReported.add(visitKey)
      const claimed = allowed
        ? claimFirstCampaignTouch([
            ...ids.map((id) => `c:${id}`),
            ...(label ? [`u:${label}`] : []),
          ])
        : []
      const first = claimed.filter((key) => key.startsWith('c:')).map((key) => key.slice(2))
      const firstLabel = Boolean(label) && claimed.includes(`u:${label}`)
      // A label arrival on a page filed under nothing is only a first visit;
      // with nothing first about it there is nothing to count.
      if (!ids.length && !firstLabel) return
      sendAnalyticsBeacon({
        hostId,
        campaignVisit: '1',
        ...(ids.length ? { screenId, campaignIds: ids } : {}),
        ...(first.length ? { first } : {}),
        ...(firstLabel ? { utmCampaign: label, firstLabel: true } : {}),
      })
    }
    const withdraw = whenUtmTouchConsentSettles(report)
    const timer = window.setTimeout(() => {
      withdraw()
      report(false)
    }, CAMPAIGN_VISIT_CONSENT_WAIT_MS)
    return () => {
      withdraw()
      window.clearTimeout(timer)
    }
  }, [hostId, screenId, idsKey])

  return null
}

/**
 * The marketing plugin's site runtime (AGL-419), relocated verbatim from
 * the tenant catch-all: announcement bar + popup rendering (AGL-195/200),
 * the experiments runner (AGL-253), the site-event automations engine
 * (AGL-256/257), and automation-triggered overlays. Reads back exactly the
 * page-props slices its server enricher wrote (site-contract shapes).
 */
export function MarketingSiteRuntime({ hostId, screens, page }: SiteRuntimeProps) {
  const [automationOverlay, setAutomationOverlay] = useState<any>(null)
  const announcementBar = page['announcementBar'] as AnnouncementBarData | null
  const popup = page['popup'] as PopupData | null
  const experiments = (page['experiments'] ?? []) as ScreenExperiment[]
  const clientAutomations = (page['clientAutomations'] ?? []) as ClientAutomation[]
  const automationOverlays = page['automationOverlays'] as Record<string, any> | null

  const campaignPage = (page['campaignPage'] ?? null) as CampaignPageData | null

  return (
    <>
      {/* A page filed under a campaign is a campaign touch (AGL-3461). */}
      <CampaignPageTouch hostId={hostId} campaignPage={campaignPage} />
      {announcementBar ? (
        <AnnouncementBar bar={announcementBar} hostId={hostId} />
      ) : null}
      {popup ? <PopupOverlay popup={popup} hostId={hostId} /> : null}
      {/* Screen/section experiments (AGL-253). */}
      {experiments.length ? (
        <ExperimentsRunner
          hostId={hostId}
          experiments={experiments}
          consentHost={page['data']?.host as Aglyn.VisitorConsentHost | null}
        />
      ) : null}
      {/* Site-event automations (AGL-256/257). */}
      {clientAutomations.length ? (
        <AutomationsEngine
          hostId={hostId}
          automations={clientAutomations}
          screens={screens}
          onShowOverlay={(overlayId) => {
            const overlay = automationOverlays?.[overlayId]
            if (overlay) setAutomationOverlay({ id: overlayId, ...overlay })
          }}
        />
      ) : null}
      {automationOverlay?.kind === 'bar' && automationOverlay.bar?.text ? (
        <AnnouncementBar
          bar={{
            ...automationOverlay.bar,
            text: String(automationOverlay.bar.text),
            dismissible: automationOverlay.bar.dismissible !== false,
            contentHash: `automation-${automationOverlay.id}`,
          }}
          hostId={hostId}
        />
      ) : null}
      {automationOverlay?.kind === 'popup' && automationOverlay.popup?.body ? (
        <PopupOverlay
          popup={{
            ...automationOverlay.popup,
            body: String(automationOverlay.popup.body),
            trigger: 'delay',
            triggerValue: 0,
            frequencyDays: Math.max(
              1,
              Number(automationOverlay.popup.frequencyDays ?? 1),
            ),
            contentHash: `automation-${automationOverlay.id}`,
          }}
          hostId={hostId}
        />
      ) : null}
    </>
  )
}
