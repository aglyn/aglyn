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

/**
 * SIGNUP VOLUME — a wave, a refusal wave, and a drought (AGL-1536, AGL-2583).
 *
 * ## The name is the fix
 *
 * This lived at `/api/health/signups` and answered one question: is org
 * creation running at WAVE volume? It answers it well. But "signups: ok" reads
 * to every human being as "people can sign up", and it means nothing of the
 * kind — zero creations in an hour is this check's healthiest possible score,
 * so the monitor named "signups" reported green through the three days
 * (AGL-2581) when account creation was refused for every visitor on the
 * platform. The path is now `/api/health/signup-volume`, which is what the
 * original check measures; `/api/health/signups` still answers, forwarding
 * here, so no monitor had to be reconfigured to keep working.
 *
 * Three checks now share the endpoint and the one org-creation count:
 *
 *  - `signupVolume` — too MANY creations (AGL-1536), the abuse wave.
 *  - `signupRefusals` — refusals, and any fail-closed `unreadable` one
 *    (AGL-1907, AGL-2583).
 *  - `signupDrought` — people ASKED for an org and NOT ONE came out of it
 *    (AGL-2583; denominator re-cut from page serves to attempts by
 *    AGL-2714). This is the one that would have caught AGL-2581 on its
 *    first hour.
 *
 * ## Below: the wave check, as it was
 *
 * The detection layer over the AGL-1534 rate limit. The limiter bounds each
 * uid (3/h) and each IP (10/h); a distributed farm holding every actor under
 * both caps is invisible to it until someone happens to look at the orgs
 * list. This makes the aggregate observable: one indexed COUNT of orgs
 * created in the trailing hour, spoken in the same 200/503 contract as the
 * sibling health endpoints, so the AGL-1502 uptime check + alert + email
 * path that already watches serving also watches signup volume. The manual
 * response is the AGL-1510 signups feature-lock (staff runbook).
 *
 * Why an endpoint and not a log-based metric: Vercel Hobby has no log
 * drains, so nothing this route family writes to stdout ever reaches GCP
 * Logging — the AGL-1502 honest-gaps list. Counting the `orgs` collection
 * directly also watches the thing itself rather than a log line about it: a
 * creation path that skips the log line still moves the count.
 *
 * Same three rules as the sibling health endpoints — never cached (the
 * response), checks the real thing, cost-bounded (the probe). The count is
 * one aggregation query over the automatic single-field `createdAt` index
 * (zero documents read), memoized for 5 minutes per instance. The body
 * carries a COUNT and the rule it was judged by — never org names, slugs or
 * owners, because this is public like its siblings.
 *
 * The verdict logic is `signupsHealth` in the shared health lib,
 * spec-covered branch by branch; the threshold reasoning lives on
 * `MAX_ORG_CREATIONS_PER_WINDOW` there.
 */
import {
  readRecentOrgs,
  readRecents,
  RECENT_ORGS_FIELD,
  RECENTS_FIELD,
} from '@aglyn/aglyn/app-utils/account-preferences'
import { recordHealthResponse } from '@aglyn/tenant-data-admin/server/operator-health'
import { getApp } from 'firebase-admin/app'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'
// Imported for its side effect too: guarantees the firebase-admin default app
// is initialized before `getApp()` runs, exactly like the sibling health route.
import {
  firebaseAdmin,
  RATE_LIMIT_COLLECTION,
  SIGNUP_REFUSAL_DOC_PREFIX,
  SIGNUP_ATTEMPT_DOC_PREFIX,
  SIGNUP_SERVED_DOC_PREFIX,
} from '@aglyn/tenant-data-admin'
import {
  deploymentCommitRef,
  deploymentEnvironmentLabel,
  healthBody,
  healthHeadOf,
  healthHeaders,
  healthHttpStatus,
  healthStatus,
  HEALTH_PROBE_TTL_MS,
  memoizeWithTtl,
  ORG_CREATION_WINDOW_MINUTES,
  platformVersion,
  SIGNUP_DROUGHT_WINDOW_MINUTES,
  SIGNUP_LANDING_GRACE_MINUTES,
  SIGNUP_LANDING_WINDOW_HOURS,
  SIGNUP_REFUSAL_WINDOW_MINUTES,
  SIGNUP_WORKSPACE_WINDOW_HOURS,
  signupDroughtHealth,
  signupLandingHealth,
  signupWorkspaceHealth,
  ORG_LANDED_AT_PATH,
  signupRefusalsHealth,
  signupsHealth,
  type SignupDroughtCheck,
  type SignupLandingCheck,
  type SignupLandingOrg,
  type SignupWorkspaceAccount,
  type SignupWorkspaceCheck,
  type SignupRefusalMarker,
  type SignupRefusalsCheck,
  type SignupAttemptMarker,
  type SignupServedMarker,
  type SignupsCheck,
} from '@aglyn/aglyn/server'

// lockdown-423: exempt — infrastructure monitoring probe; no org-scoped action.

/** Never prerender, never revalidate. */

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * The shared health memo — see `HEALTH_PROBE_TTL_MS` for the ten-minute detection budget it fits.
 * It bounds the probe cost (the endpoint is public). Detection latency worst
 * case: one TTL + one check period + the alert's sustained-failure window.
 */
const PROBE_TTL_MS = HEALTH_PROBE_TTL_MS

/**
 * `SIGNUP_ALARM_MAX_PER_HOUR` overrides the shared default (10/h) without a
 * code change — the ops knob for tightening during an incident, and the
 * forced-failure knob the alert path was proven with (set to -1, every count
 * is over). Unset or unparsable means the default.
 */
function configuredThreshold(): number | undefined {
  const raw = process.env['SIGNUP_ALARM_MAX_PER_HOUR']
  if (!raw) return undefined
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * Orgs created in the trailing hour — the number BOTH volume checks read.
 *
 * One query, memoized once, because the wave verdict and the drought verdict
 * disagree about which direction is bad but agree entirely about the count.
 * Two probes would have doubled a public endpoint's cost to ask the same
 * question twice, and — worse — could have answered from two different
 * moments, so a body could have reported "0 created" beside "not a drought".
 */
const orgCreationsProbe = memoizeWithTtl<{ count: number | null; ms: number }>(
  PROBE_TTL_MS,
  async () => {
    const startedAt = Date.now()
    try {
      // Touch the facade so the import above can never be tree-shaken into
      // skipping app initialization.
      void firebaseAdmin
      const db = getFirestore(getApp())
      const cutoff = Timestamp.fromMillis(
        Date.now() - ORG_CREATION_WINDOW_MINUTES * 60_000,
      )
      // An aggregation, not a list: the server counts against the automatic
      // single-field `createdAt` index and returns one integer — no org
      // documents are read, so there is nothing here to leak or to pay for.
      const snapshot = await db
        .collection('orgs')
        .where('createdAt', '>', cutoff)
        .count()
        .get()
      return { count: snapshot.data().count, ms: Date.now() - startedAt }
    } catch {
      // A null count is degraded by contract (`count-unavailable`) — an alarm
      // that cannot see the thing it watches must not report calm. The error
      // is dropped: this body is public, and a Firestore error message can
      // carry project ids and paths.
      return { count: null, ms: Date.now() - startedAt }
    }
  },
)

/**
 * `SIGNUP_REFUSAL_ALARM_MAX_PER_HOUR` overrides the shared default (50/h),
 * the same knob shape as the sibling above — the ops lever for tightening
 * during an incident, and the forced-failure lever this check's red path was
 * proven with (set to -1 and every count is over).
 */
function configuredRefusalThreshold(): number | undefined {
  const raw = process.env['SIGNUP_REFUSAL_ALARM_MAX_PER_HOUR']
  if (!raw) return undefined
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * One minute-bucketed marker can be written per instance per minute, so a
 * 60-minute window is bounded by (minutes × instances). 240 is four times the
 * single-instance ceiling and keeps the probe's cost flat under a flood.
 */
const REFUSAL_MARKER_READ_LIMIT = 240

/**
 * Refused org creations in the trailing hour (AGL-1907).
 *
 * A range on ONE field ordered by the same field — served by the automatic
 * single-field index, so no composite index and no
 * `firebase-firestore.indexes.json` change. `refusedAtMs` exists only on
 * refusal markers: the live counters carry `count`/`windowStartMs` and the
 * AGL-1679 degradation markers carry `lastAtMs`, so this query cannot pick up
 * either, and — the reason for the distinct field name — the AGL-1693
 * degradation probe's `lastAtMs` range cannot pick up these.
 */
const refusalsProbe = memoizeWithTtl<SignupRefusalsCheck>(
  PROBE_TTL_MS,
  async () => {
    const startedAt = Date.now()
    try {
      void firebaseAdmin
      const db = getFirestore(getApp())
      const cutoff = Date.now() - SIGNUP_REFUSAL_WINDOW_MINUTES * 60_000
      const snapshot = await db
        .collection(RATE_LIMIT_COLLECTION)
        .where('refusedAtMs', '>=', cutoff)
        .orderBy('refusedAtMs', 'desc')
        .limit(REFUSAL_MARKER_READ_LIMIT)
        .get()
      const markers: SignupRefusalMarker[] = snapshot.docs
        // Belt and braces against a future field named `refusedAtMs` on some
        // other document in this collection; free, the docs are already read.
        .filter((doc: { id: string }) =>
          doc.id.startsWith(SIGNUP_REFUSAL_DOC_PREFIX),
        )
        .map((doc: { data: () => SignupRefusalMarker }) => doc.data())
      return signupRefusalsHealth(
        markers,
        Date.now() - startedAt,
        Date.now(),
        configuredRefusalThreshold(),
      )
    } catch {
      // Null is degraded by contract (`refusals-unavailable`) — same rule as
      // the sibling. The error is dropped: this body is public and a Firestore
      // error message can carry project ids and paths.
      return signupRefusalsHealth(
        null,
        Date.now() - startedAt,
        Date.now(),
        configuredRefusalThreshold(),
      )
    }
  },
)

/**
 * `SIGNUP_DROUGHT_MIN_TRAFFIC` overrides the shared default (5 serves), the
 * same knob shape as the two above.
 *
 * It is also this check's forced-failure lever, and it works the opposite way
 * round from its siblings: set it to **0** and any hour with zero accounts
 * created — including a perfectly healthy quiet one — reports a drought, so
 * the alert path can be proven end to end without breaking signup for anyone.
 * Unset or unparsable means the default.
 */
function configuredMinimumTraffic(): number | undefined {
  const raw = process.env['SIGNUP_DROUGHT_MIN_TRAFFIC']
  if (!raw) return undefined
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * Every minute of the drought window, and not one document fewer (AGL-4121).
 *
 * A serve or attempt marker's id is `{prefix}{minute}` with no instance in it,
 * and every instance merges its increment into that one document, so a minute
 * holds at most one marker and a 60-minute window at most 61: its 60 minutes
 * and the partial minute the cutoff lands in. This used to be 240, on the
 * premise of one marker per instance, which the writers never did: the cap
 * could not bind, so lowering it to the true ceiling changes no answer. It also
 * saves no read, because a query is billed for what it returns.
 *
 * It stops at 61 because of the body, not the verdict. `signupDrought` needs
 * only `minimumTraffic` attempt markers (each holds at least one attempt, so
 * the newest three clear a floor of three) and no serve markers at all. But
 * `signupPagesServed` and `signupAttempts` are printed sums, so a lower cap
 * would turn them into floors that read as totals during a busy hour.
 *
 * `SIGNUP_DROUGHT_WINDOW_MINUTES + 1`, so a change to the window cannot leave
 * the cap behind it.
 */
const SERVED_MARKER_READ_LIMIT = SIGNUP_DROUGHT_WINDOW_MINUTES + 1

/**
 * Signup pages served in the trailing hour — the drought DENOMINATOR.
 *
 * The same index-free shape as its siblings: a range on ONE field ordered by
 * the same field, served by the automatic single-field index.
 * `servedAtMs` exists only on serve markers, so this query cannot pick up a
 * live counter, a degradation marker, a refusal marker or a server-error
 * marker — and none of their range queries can pick up these.
 */
const servedProbe = memoizeWithTtl<{
  markers: SignupServedMarker[] | null
  ms: number
}>(PROBE_TTL_MS, async () => {
  const startedAt = Date.now()
  try {
    void firebaseAdmin
    const db = getFirestore(getApp())
    const cutoff = Date.now() - SIGNUP_DROUGHT_WINDOW_MINUTES * 60_000
    const snapshot = await db
      .collection(RATE_LIMIT_COLLECTION)
      .where('servedAtMs', '>=', cutoff)
      .orderBy('servedAtMs', 'desc')
      .limit(SERVED_MARKER_READ_LIMIT)
      .get()
    const markers: SignupServedMarker[] = snapshot.docs
      // Belt and braces against a future field named `servedAtMs` on some
      // other document in this collection; free, the docs are already read.
      .filter((doc: { id: string }) =>
        doc.id.startsWith(SIGNUP_SERVED_DOC_PREFIX),
      )
      .map((doc: { data: () => SignupServedMarker }) => doc.data())
    return { markers, ms: Date.now() - startedAt }
  } catch {
    // Null markers are degraded by contract (`traffic-unavailable`): with no
    // denominator this check has no opinion, and a check with no opinion must
    // not spend it saying everything is fine.
    return { markers: null, ms: Date.now() - startedAt }
  }
})

/**
 * Org-creation attempts in the trailing hour — the drought DENOMINATOR
 * (AGL-2714).
 *
 * Serves used to be this number and are now context beside it: they count
 * every rendering of a public page, so an hour of ordinary browsing read
 * identically to a door that would not open. An attempt is somebody who
 * authenticated, filled the form and asked for an org, which is a statement
 * about the door rather than about demand.
 *
 * The same index-free shape as its siblings: a range on ONE field ordered by
 * the same field, served by the automatic single-field index. `attemptedAtMs`
 * exists only on attempt markers, so this query cannot pick up a live counter,
 * a degradation marker, a refusal marker, a serve marker or a server-error
 * marker — and none of their range queries can pick up these.
 */
const attemptsProbe = memoizeWithTtl<{
  markers: SignupAttemptMarker[] | null
  ms: number
}>(PROBE_TTL_MS, async () => {
  const startedAt = Date.now()
  try {
    void firebaseAdmin
    const db = getFirestore(getApp())
    const cutoff = Date.now() - SIGNUP_DROUGHT_WINDOW_MINUTES * 60_000
    const snapshot = await db
      .collection(RATE_LIMIT_COLLECTION)
      .where('attemptedAtMs', '>=', cutoff)
      .orderBy('attemptedAtMs', 'desc')
      .limit(SERVED_MARKER_READ_LIMIT)
      .get()
    const markers: SignupAttemptMarker[] = snapshot.docs
      .filter((doc: { id: string }) =>
        doc.id.startsWith(SIGNUP_ATTEMPT_DOC_PREFIX),
      )
      .map((doc: { data: () => SignupAttemptMarker }) => doc.data())
    return { markers, ms: Date.now() - startedAt }
  } catch {
    // Null markers are degraded by contract (`traffic-unavailable`), the same
    // rule the serve probe follows: with no denominator this check has no
    // opinion, and a check with no opinion must not spend it saying
    // everything is fine.
    return { markers: null, ms: Date.now() - startedAt }
  }
})

/**
 * Orgs old enough to have a site, and whether they have one (AGL-3725).
 *
 * Both edges are on `createdAt`, so the automatic single-field index the
 * volume count above already uses serves it and no composite index is
 * needed. Only the size of each org's `hosts` map, whether its owner reached
 * the console, its creation time and an opaque key for who made it leave
 * this function, and the route's body
 * carries none of them, only counts.
 *
 * Who made it: the acquisition record's first-touch stamp is set once per
 * browser and copied onto every workspace that browser makes, so it groups
 * one person's second Google account with their first. An org with no stamp
 * falls back to its owner's uid.
 *
 * Bounded at 200. That is several weeks of sign-ups at today's rate packed
 * into twelve hours; a wave that large is `signupVolume`'s alarm, not this.
 */
const LANDING_ORG_READ_LIMIT = 200

/**
 * The org fields the landing check reads, and only those (AGL-4121). An org
 * document carries its whole billing and settings shape, and the check wants
 * five facts from it.
 *
 * Absent and null survive a field mask as themselves, which `landed` below
 * depends on: an org with no `landedAtMs` predates the marker and the check
 * abstains on it. Billed reads are unchanged, a masked document costs the same
 * one read; this saves the bytes.
 */
const LANDING_ORG_FIELDS = [
  'hosts',
  'createdAt',
  'acquisition.capturedAt',
  'ownerUid',
  ORG_LANDED_AT_PATH,
] as const

/**
 * The two lists the native apps keep on the account as it is used (AGL-4349):
 * the workspaces opened, and the screens and records opened in them. Only
 * these leave Firestore, for the reason `WORKSPACE_ACCOUNT_FIELDS` gives.
 */
const APP_USE_FIELDS = [RECENT_ORGS_FIELD, RECENTS_FIELD] as const

/**
 * Which of these orgs their owner has opened in a native app (AGL-4349).
 *
 * `landedAtMs` is set by the web console's activity beat, which the native
 * apps do not send, so a person who signed up in the app read as never having
 * arrived, and two of them in a row turned this check red on 2026-12-31. The
 * apps record what was opened on `users/{uid}`, and only once the workspace is
 * on screen, so a sign-up whose app never got there still counts as stranded.
 *
 * Asked only about orgs that would otherwise be stranded, so a healthy window
 * costs no read. A read that fails is thrown, and the probe reports degraded.
 */
async function openedInApp(
  db: ReturnType<typeof getFirestore>,
  orgs: ReadonlyArray<{ orgId: string; owner: string }>,
): Promise<Set<string>> {
  if (orgs.length === 0) return new Set()
  const owners = [...new Set(orgs.map((org) => org.owner))]
  const profiles = await db.getAll(
    ...owners.map((uid) => db.collection('users').doc(uid)),
    { fieldMask: [...APP_USE_FIELDS] },
  )
  const openedBy = new Map<string, Set<string>>()
  for (const profile of profiles) {
    const data = profile.data()
    openedBy.set(
      profile.id,
      new Set([
        ...readRecentOrgs(data),
        ...readRecents(data).map((item) => item.orgId),
      ]),
    )
  }
  return new Set(
    orgs
      .filter((org) => openedBy.get(org.owner)?.has(org.orgId))
      .map((org) => org.orgId),
  )
}

const landingProbe = memoizeWithTtl<{
  orgs: SignupLandingOrg[] | null
  ms: number
}>(PROBE_TTL_MS, async () => {
  const startedAt = Date.now()
  try {
    void firebaseAdmin
    const db = getFirestore(getApp())
    const now = Date.now()
    const snapshot = await db
      .collection('orgs')
      .where(
        'createdAt',
        '>',
        Timestamp.fromMillis(now - SIGNUP_LANDING_WINDOW_HOURS * 3_600_000),
      )
      .where(
        'createdAt',
        '<=',
        Timestamp.fromMillis(now - SIGNUP_LANDING_GRACE_MINUTES * 60_000),
      )
      .select(...LANDING_ORG_FIELDS)
      .limit(LANDING_ORG_READ_LIMIT)
      .get()
    const read = snapshot.docs.map(
      (doc: { id: string; get: (field: string) => unknown }) => {
        const hosts = doc.get('hosts')
        const createdAt = doc.get('createdAt') as Timestamp | null
        const capturedAt = (
          doc.get('acquisition') as { capturedAt?: unknown } | null
        )?.capturedAt
        const owner = doc.get('ownerUid')
        // `undefined` when the org predates the marker, so the check abstains.
        const landedAt = doc.get(ORG_LANDED_AT_PATH)
        const landing: SignupLandingOrg = {
          hostCount:
            hosts && typeof hosts === 'object' ? Object.keys(hosts).length : 0,
          landed:
            landedAt === undefined
              ? undefined
              : typeof landedAt === 'number' && Number.isFinite(landedAt),
          createdAtMs:
            createdAt && typeof createdAt.toMillis === 'function'
              ? createdAt.toMillis()
              : null,
          visitor:
            typeof capturedAt === 'number' && Number.isFinite(capturedAt)
              ? `first-touch:${capturedAt}`
              : typeof owner === 'string' && owner
                ? `owner:${owner}`
                : null,
        }
        return {
          orgId: doc.id,
          owner: typeof owner === 'string' ? owner : '',
          landing,
        }
      },
    )
    const inApp = await openedInApp(
      db,
      read.filter(
        ({ owner, landing }) =>
          owner && landing.hostCount === 0 && landing.landed === false,
      ),
    )
    const orgs = read.map(({ orgId, landing }) =>
      inApp.has(orgId) ? { ...landing, landed: true } : landing,
    )
    return { orgs, ms: Date.now() - startedAt }
  } catch {
    // Null is degraded by contract (`orgs-unavailable`), like every sibling.
    return { orgs: null, ms: Date.now() - startedAt }
  }
})

/**
 * The new accounts of the last 36 hours, whether each is verified and has
 * accepted the Terms, and whether it has a workspace (AGL-4021), for
 * `signupWorkspace`. Accounts come from
 * `users/{uid}.acquisition`, which every sign-up door writes (and the
 * legal-acceptance and hosts/create backstops write when a door died first),
 * so an account with no org is still found here. Membership is the
 * `users/{uid}/orgs` mirror and acceptance is `users/{uid}/legalAcceptances`,
 * one single-document read each.
 */
/**
 * The first account `signupWorkspace` grades (AGL-4021). The three phone
 * sign-ups that door stranded on 2026-10-20/21 are a known incident, tracked
 * on AGL-4021 with their rescue held for a decision; grading them would hold
 * the check red for a day and a half over a door that is already fixed. Moot
 * once the window has moved past it.
 */
const SIGNUP_WORKSPACE_GRADED_SINCE_MS = Date.parse('2026-10-21T23:00:00Z')

/**
 * The account fields the workspace check reads, and only those (AGL-4121). A
 * `users/{uid}` document is a person's whole profile, and this body is public,
 * so what the probe never reads it also never holds. The same one billed read
 * per account either way.
 */
const WORKSPACE_ACCOUNT_FIELDS = [
  'acquisition.door',
  'acquisition.accountCreatedAt',
] as const

const workspaceProbe = memoizeWithTtl<{
  accounts: SignupWorkspaceAccount[] | null
  ms: number
}>(PROBE_TTL_MS, async () => {
  const startedAt = Date.now()
  try {
    void firebaseAdmin
    const app = getApp()
    const db = getFirestore(app)
    const now = Date.now()
    const snapshot = await db
      .collection('users')
      .where(
        'acquisition.accountCreatedAt',
        '>',
        Math.max(
          now - SIGNUP_WORKSPACE_WINDOW_HOURS * 3_600_000,
          SIGNUP_WORKSPACE_GRADED_SINCE_MS,
        ),
      )
      .where(
        'acquisition.accountCreatedAt',
        '<=',
        now - SIGNUP_LANDING_GRACE_MINUTES * 60_000,
      )
      .select(...WORKSPACE_ACCOUNT_FIELDS)
      .limit(LANDING_ORG_READ_LIMIT)
      .get()
    const docs = snapshot.docs as Array<{
      id: string
      get: (field: string) => unknown
    }>
    if (docs.length === 0) return { accounts: [], ms: Date.now() - startedAt }
    const verified = new Set<string>()
    for (let index = 0; index < docs.length; index += 100) {
      // Through the wrapped admin app, never a raw `getAuth` handle
      // (token-revocation-coverage).
      const { users } = await firebaseAdmin
        .app()
        .auth()
        .getUsers(
        docs.slice(index, index + 100).map((doc) => ({ uid: doc.id })),
      )
      for (const user of users) if (user.emailVerified) verified.add(user.uid)
    }
    const accounts = await Promise.all(
      docs.map(async (doc): Promise<SignupWorkspaceAccount> => {
        const acquisition = doc.get('acquisition') as {
          door?: unknown
          accountCreatedAt?: unknown
        } | null
        const isVerified = verified.has(doc.id)
        const account = db.collection('users').doc(doc.id)
        const [memberships, acceptances] = isVerified
          ? await Promise.all([
              account.collection('orgs').limit(1).get(),
              account.collection('legalAcceptances').limit(1).get(),
            ])
          : [null, null]
        return {
          door: typeof acquisition?.door === 'string' ? acquisition.door : null,
          createdAtMs:
            typeof acquisition?.accountCreatedAt === 'number'
              ? acquisition.accountCreatedAt
              : null,
          verified: isVerified,
          accepted: acceptances ? !acceptances.empty : false,
          hasWorkspace: memberships ? !memberships.empty : false,
        }
      }),
    )
    return { accounts, ms: Date.now() - startedAt }
  } catch {
    // Null is degraded by contract (`accounts-unavailable`).
    return { accounts: null, ms: Date.now() - startedAt }
  }
})

export async function GET(): Promise<Response> {
  // Every probe in parallel — each memoizes independently, so a warm one
  // costs nothing and the endpoint's worst case stays one round trip.
  const [orgCreations, signupRefusals, served, attempts, landing, workspaces] =
    await Promise.all([
      orgCreationsProbe(),
      refusalsProbe(),
      servedProbe(),
      attemptsProbe(),
      landingProbe(),
      workspaceProbe(),
    ])
  const signupVolume: SignupsCheck = signupsHealth(
    orgCreations.count,
    orgCreations.ms,
    configuredThreshold(),
  )
  const signupDrought: SignupDroughtCheck = signupDroughtHealth(
    served.markers,
    attempts.markers,
    orgCreations.count,
    // The slower of the two reads, so the reported cost is the one the
    // endpoint actually waited for rather than whichever finished first.
    Math.max(served.ms, attempts.ms),
    configuredMinimumTraffic(),
  )
  // Did the sign-ups that got a workspace go on to a site (AGL-3725)? The
  // three checks above count workspaces, and AGL-3724 made every one of them.
  const signupLanding: SignupLandingCheck = signupLandingHealth(
    landing.orgs,
    landing.ms,
  )
  // Did every new verified account get a workspace at all (AGL-4021)? The
  // landing check above grades orgs, so an account with none never reaches it.
  const signupWorkspace: SignupWorkspaceCheck = signupWorkspaceHealth(
    workspaces.accounts,
    workspaces.ms,
  )
  const checks = {
    signupVolume,
    signupRefusals,
    signupDrought,
    signupLanding,
    signupWorkspace,
  }
  const status = healthStatus(checks)
  return recordHealthResponse(
    Response.json(
      healthBody({
        service: 'console-signup-volume',
        checks,
        commit: deploymentCommitRef(),
        // Which VERSION of the platform answered. The commit above is only
        // set off Vercel if the operator stamped it; this one is inlined
        // from package.json by every build, so a self-hoster always has
        // something to quote in a bug report (AGL-2091).
        version: platformVersion(),
        environment: deploymentEnvironmentLabel(),
        region: process.env['VERCEL_REGION'] ?? null,
      }),
      { status: healthHttpStatus(status), headers: healthHeaders(status) },
    ),
  )
}

/**
 * HEAD answers exactly what GET would, minus the body (AGL-1148).
 *
 * It used to return a hardcoded 200 and "touches nothing" — which made it a
 * check that could not go red, for the monitors most likely to use it. See
 * `healthHeadOf`. The probe memo is what keeps this cheap.
 */
export async function HEAD(): Promise<Response> {
  return healthHeadOf(GET)
}
