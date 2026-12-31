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
 * Shared shape for the `/api/health` endpoints (AGL-1102).
 *
 * Both the console and the tenant runtime answer this, and they must answer it
 * IDENTICALLY — an uptime series is only comparable across services if the
 * status codes and the field names agree. Two near-identical route files would
 * have drifted the first time one of them was touched.
 *
 * The rules encoded here, each of which is a way health checks routinely lie:
 *
 * **The status code is the contract.** Most uptime monitors read nothing else,
 * so a degraded dependency has to be a 503. A 200 whose body says "degraded"
 * is a signal nobody receives.
 *
 * **Never cacheable.** A cached health check returns 200 from the edge while
 * the origin is on fire, and the graph stays green straight through the
 * outage. Three separate caches have faked a green check in this repo already,
 * so this sets `no-store` on every response including the failures — an error
 * response is the one you least want served from a cache.
 *
 * **No internals in the body.** It is public and unauthenticated, so a failing
 * check reports a CODE and never the underlying message, which can carry
 * project ids, paths or credentials fragments.
 */

export interface HealthCheck {
  ok: boolean
  /** How long the dependency took. The number that turns into a latency graph. */
  ms: number
  /** A stable code on failure — never a raw error message. */
  code?: string
}

export interface HealthReport {
  service: string
  checks: Record<string, HealthCheck>
  commit?: string | null
  /**
   * Which VERSION of the platform answered (AGL-2091).
   *
   * `commit` alone could only ever be answered on Aglyn's own cloud, so a
   * self-host operator had nothing to quote in a bug report and no way to ask
   * whether a fix had reached them. This is the field that answers it, and
   * unlike the commit it needs no operator configuration —
   * `platformVersion()` reads the number the build inlined from package.json.
   */
  version?: string | null
  environment?: string | null
  region?: string | null
  /** Injected so the body is deterministic in tests. */
  at?: string
}

export const HEALTH_NO_STORE =
  'no-store, no-cache, must-revalidate, max-age=0'

/** Degraded if ANY check failed. There is no partial credit for uptime. */
export function healthStatus(checks: Record<string, HealthCheck>): 'ok' | 'degraded' {
  return Object.values(checks).every((check) => check.ok) ? 'ok' : 'degraded'
}

export function healthBody(report: HealthReport): Record<string, unknown> {
  return {
    status: healthStatus(report.checks),
    service: report.service,
    checks: report.checks,
    commit: report.commit ?? null,
    version: report.version ?? null,
    environment: report.environment ?? null,
    region: report.region ?? null,
    at: report.at ?? new Date().toISOString(),
  }
}

export function healthHeaders(status: 'ok' | 'degraded'): Record<string, string> {
  return {
    'Cache-Control': HEALTH_NO_STORE,
    // Readable from any origin, deliberately.
    //
    // A status page must not live on the thing it reports on, so it is served
    // from a DIFFERENT deployment and reads these cross-origin. Without this
    // header the browser blocks the read and the page renders every service as
    // down during a perfectly healthy day — a status page that cries outage is
    // worse than none.
    //
    // Safe to open: the body is already public and unauthenticated, carries no
    // secrets, and a failing check reports a code rather than a message.
    'Access-Control-Allow-Origin': '*',
    // Tells a well-behaved monitor the failure is transient rather than a
    // permanent 5xx worth escalating on the first sample.
    ...(status === 'ok' ? {} : { 'Retry-After': '30' }),
  }
}

export function healthHttpStatus(status: 'ok' | 'degraded'): number {
  return status === 'ok' ? 200 : 503
}

/**
 * A HEAD response for a health endpoint: the SAME status and headers its GET
 * would return, with no body (AGL-1148).
 *
 * ## Why this exists
 *
 * Every health route used to answer HEAD with a hardcoded `200` and the
 * comment "cheap liveness for monitors that only issue HEAD. Touches
 * nothing." Touching nothing is precisely the problem: **a HEAD that knows
 * nothing is a health check that cannot go red.** A monitor configured with
 * HEAD — which several uptime providers use by default — would have reported
 * green through any outage that left the function able to boot, which is most
 * of them. `/api/health/crons` sat at 503 for fifty-one hours; a HEAD monitor
 * pointed at it would have agreed with the green board the whole time.
 *
 * It also violated the contract this file opens with. "The status code is the
 * contract" cannot hold for one method and not another, and HTTP requires a
 * HEAD response to carry the same status and headers its GET would.
 *
 * ## The cost argument, which is why this is safe
 *
 * Delegating to GET means HEAD runs the dependency probe. Every route
 * memoizes that probe (`memoizeWithTtl`, 15s on the root and 5 minutes on the
 * subsystems) explicitly so a public unauthenticated endpoint cannot be made
 * to read in a loop — the same bound that already lets a fifteen-minute probe
 * hit seven endpoints for nearly nothing. HEAD now costs exactly what GET
 * costs, which is a memo lookup between refreshes, and it serializes no body.
 *
 * Headers are carried over rather than rebuilt so `Cache-Control: no-store`,
 * the open CORS origin and `Retry-After` reach a HEAD client identically — a
 * HEAD response that was cacheable while its GET was not would be the same
 * lie one layer down.
 */
export async function healthHeadOf(
  get: () => Promise<Response>,
): Promise<Response> {
  const response = await get()
  return new Response(null, {
    status: response.status,
    headers: response.headers,
  })
}

/**
 * Firestore backup state, reduced to a health verdict (AGL-1490, AGL-1502).
 *
 * The 2026-08-02 backup sat at `NOT_AVAILABLE` for eleven days and nothing
 * noticed — the schedule ran, the API reported the failure, and no one was
 * listening. This turns "is the newest backup real and recent" into the same
 * 200/503 contract the other health checks speak, so the existing uptime
 * probe + alert path is the listener.
 *
 * Pure on purpose: the route fetches, this decides, the spec exercises every
 * branch without a network.
 */
export interface BackupSnapshot {
  /** `READY` | `CREATING` | `NOT_AVAILABLE` (or whatever the API adds next). */
  state?: string
  /** ISO timestamp of the data the backup captured. */
  snapshotTime?: string
}

export interface BackupsCheck extends HealthCheck {
  /**
   * Histogram by state — `{ READY: 1, NOT_AVAILABLE: 1 }`. Counts only: the
   * endpoint is public, and backup ids or resource paths have no business in
   * it. Counts are enough to know WHAT is wrong before opening gcloud.
   */
  states: Record<string, number>
  /** Age of the newest READY backup, in days. Null when there is none. */
  newestReadyAgeDays: number | null
  /**
   * Present, and always `false`, ONLY in the third state (AGL-1843): the
   * check could not determine whether backups are healthy. Omitted entirely
   * from a real verdict, exactly as `code` is omitted from a healthy one, so
   * `ok: true` with no `determinate` key means "measured, and fine".
   *
   * An indeterminate check reports `ok: true` and therefore does not page.
   * That is deliberate and it is bounded — see the escalation note in
   * `backupsHealth`.
   */
  determinate?: false
}

/**
 * Weekly Sunday schedule + one day of slack. A healthy cadence never exceeds
 * 7; day 8 means the last run produced nothing usable.
 */
export const MAX_BACKUP_AGE_DAYS = 8

/**
 * States in which a backup has not FAILED — it is simply not usable yet.
 *
 * `STATE_UNSPECIFIED` is a real member of the API's `Backup.State` enum ("The
 * state is unspecified"), and proto3 JSON omits a default-valued field, so a
 * backup in it arrives with **no `state` key at all**. Treating that absence
 * as a failure is the `strictNullChecks`-off trap this file is otherwise
 * careful about: a missing field must never fold into a red.
 */
const BACKUP_IN_FLIGHT = new Set(['CREATING', 'STATE_UNSPECIFIED'])

/**
 * `backups` is the listing, or `null` when it could not be read at all.
 *
 * `options.unreachable` is `ListBackupsResponse.unreachable` — the locations
 * the API could not reach. Non-empty means the listing is a PARTIAL result
 * set. `options.code` is the code to report when `backups` is `null`.
 */
export function backupsHealth(
  backups: BackupSnapshot[] | null,
  ms: number,
  now: number = Date.now(),
  options: { unreachable?: string[]; code?: string } = {},
): BackupsCheck {
  // ## THE THREE STATES (AGL-1843, second pass)
  //
  // This check used to have two: healthy, and failed. Everything it could not
  // establish — an upstream that errored, a partial listing, a run that had
  // not finished — collapsed into "backup failed", which is the loudest thing
  // it can say and was, in every one of those cases, false. It reported 503
  // `backup-failed` continuously for four and a half days while the backups
  // were fine, against a monitor that emails on a five-minute interval.
  //
  // ### Why `NOT_AVAILABLE` is not a failure — measured, not assumed
  //
  // The API documents the state as "The backup is not available **at this
  // moment**", and that temporal wording is literal. The same three backup
  // ids, read from `gcloud firestore backups list` on three dates:
  //
  //   id          2026-08-13      2026-08-17/18    2026-08-24
  //   3b5238df…   NOT_AVAILABLE   NOT_AVAILABLE    READY
  //   eb4d21e3…   READY           NOT_AVAILABLE    READY
  //   d14ce827…   —               READY            READY
  //
  // `NOT_AVAILABLE` flips in BOTH directions, on backups whose `expireTime`
  // is months away, independent of age. The 2026-08-02 backup that AGL-1490
  // was filed about — "half the Firestore backups are NOT_AVAILABLE" — is
  // READY today, twenty-two days old. It was never broken. Neither was the
  // 2026-08-09 one, which went READY → NOT_AVAILABLE → READY. And the
  // predicted permanent day-7 degradation did not happen: d14ce827 is READY
  // at day 8. So every rule that reads a `NOT_AVAILABLE` count as damage is
  // reading a maintenance window as an outage.
  //
  // ### What the check actually needs to answer
  //
  // "Can we restore, and is the restore point recent?" That question is
  // answered ENTIRELY by the age of the newest READY backup. No other row in
  // the listing can make a fresh READY backup un-restorable. So a fresh READY
  // backup is unconditionally green, and everything below it is the taxonomy
  // of why we could not find one.
  //
  // ### Why indeterminate answers 200, and why that is not fail-open
  //
  // Three things bound it, because a backups check that cannot go red is
  // worse than no backups check:
  //   1. It is time-bounded. Indeterminacy is only tolerated while a backup
  //      younger than `MAX_BACKUP_AGE_DAYS` exists. A schedule that stops, or
  //      that never produces anything usable, crosses the budget and goes red
  //      within eight days whatever the states say.
  //   2. It never overrides staleness. If a READY backup exists and is over
  //      budget, that is `backup-stale` — a newer CREATING or NOT_AVAILABLE
  //      row earns no freshness credit, so a run that hangs every week cannot
  //      hold the check green.
  //   3. The route classifies PERMANENT upstream failures (no credential,
  //      401/403/404) as hard red rather than indeterminate, so a revoked IAM
  //      role cannot silence this forever. And `checks.exports` in the same
  //      endpoint is an independent, still-hard-red probe of the GCS copy:
  //      "we cannot read the managed backups" answers 200 only while we can
  //      still prove a fresh independent copy exists.
  //
  // State 3a — the listing could not be read AT ALL. That is not a verdict;
  // it is the absence of one, and reporting it as `backup-failed` is the
  // defect this pass exists to remove.
  if (backups === null) {
    return {
      ok: true,
      ms,
      code: options.code ?? 'backups-unreadable',
      states: {},
      newestReadyAgeDays: null,
      determinate: false,
    }
  }

  const states: Record<string, number> = {}
  for (const backup of backups) {
    const state = backup.state ?? 'STATE_UNSPECIFIED'
    states[state] = (states[state] ?? 0) + 1
  }

  const snapshotMsOf = (backup: BackupSnapshot): number =>
    backup.snapshotTime ? Date.parse(backup.snapshotTime) : Number.NaN
  const newestOf = (keep: (backup: BackupSnapshot) => boolean): number | null =>
    backups
      .filter(keep)
      .map(snapshotMsOf)
      .filter((time) => Number.isFinite(time))
      .reduce<number | null>((newest, time) => Math.max(newest ?? time, time), null)
  const ageDaysOf = (time: number): number =>
    Math.round(((now - time) / 86_400_000) * 10) / 10

  const newestReadyMs = newestOf((backup) => backup.state === 'READY')
  const newestAnyMs = newestOf(() => true)
  const newestReadyAgeDays = newestReadyMs === null ? null : ageDaysOf(newestReadyMs)
  const newestAnyAgeDays = newestAnyMs === null ? null : ageDaysOf(newestAnyMs)

  // State 1 — HEALTHY. A restore point exists and it is recent. Nothing else
  // in the listing can falsify that, so nothing else is consulted.
  if (newestReadyAgeDays !== null && newestReadyAgeDays <= MAX_BACKUP_AGE_DAYS) {
    return { ok: true, ms, states, newestReadyAgeDays }
  }

  // State 2a — FAILED. A backup that is neither READY nor in flight and that
  // carries no usable `snapshotTime` cannot be aged at all, so we cannot even
  // say when the last run was. That is positive evidence of something wrong,
  // and "assume it aged out" is the assumption that hides a broken run.
  const undateable = backups.some(
    (backup) =>
      backup.state !== 'READY' &&
      !BACKUP_IN_FLIGHT.has(backup.state ?? 'STATE_UNSPECIFIED') &&
      !Number.isFinite(snapshotMsOf(backup)),
  )
  if (undateable) {
    return { ok: false, ms, code: 'backup-failed', states, newestReadyAgeDays }
  }

  // State 3b — the listing is a PARTIAL result set. `ListBackupsResponse`
  // carries `unreachable`: rather than failing the request when one location
  // cannot be reached, the API returns the backups it could see and names the
  // ones it could not. Positive evidence survives that (state 1 above already
  // returned); negative evidence does not — "we saw no fresh READY backup" is
  // not a finding when we did not see everything.
  if ((options.unreachable ?? []).length > 0) {
    return {
      ok: true,
      ms,
      code: 'backups-partial',
      states,
      newestReadyAgeDays,
      determinate: false,
    }
  }

  // State 3c — a recent run exists, it simply is not usable AT THIS MOMENT:
  // mid-creation on a Sunday, or inside one of the `NOT_AVAILABLE` windows
  // measured above. Only reachable when NOTHING is READY — a stale READY
  // backup falls through to `backup-stale` below, so this can never buy a
  // hanging schedule more than the eight-day budget.
  if (
    newestReadyAgeDays === null &&
    newestAnyAgeDays !== null &&
    newestAnyAgeDays <= MAX_BACKUP_AGE_DAYS
  ) {
    return {
      ok: true,
      ms,
      code: 'backups-not-ready-yet',
      states,
      newestReadyAgeDays,
      determinate: false,
    }
  }

  // State 2b — FAILED on freshness. Either nothing has ever been READY and
  // nothing recent exists to be waiting on, or the newest READY backup is
  // past the budget. Both mean the same operational thing: there is no recent
  // restore point, which is the only fact this check exists to protect.
  return {
    ok: false,
    ms,
    code: newestReadyAgeDays === null ? 'no-ready-backup' : 'backup-stale',
    states,
    newestReadyAgeDays,
  }
}

/**
 * GCS export freshness, reduced to a health verdict (AGL-1843).
 *
 * Exports are NOT managed backups — they are the independent copy that exists
 * BECAUSE the managed backups proved unreliable (every backup this project
 * took flipped `READY` → `NOT_AVAILABLE` at roughly one week old, AGL-1843).
 * A daily `exportDocuments` run writes portable snapshot files to a GCS
 * bucket, and this check watches that the newest one is real and recent, so
 * a managed-backup flip no longer means "one copy only". The two are kept as
 * SEPARATE checks in the same endpoint precisely so the body says which layer
 * is degraded rather than blending them into one dishonest verdict.
 *
 * The input is the list of `*.overall_export_metadata` completion markers —
 * Firestore writes exactly one per FINISHED export, so the marker's creation
 * time is the moment the export completed, not the moment it started. An
 * export that hangs forever never produces a marker and fails the age rule,
 * the same trick `backupsHealth` plays with `CREATING`.
 *
 * Pure on purpose, like its siblings: the route lists, this decides, the
 * spec exercises every branch without a network.
 */
export interface ExportMarker {
  /** ISO timestamp the completion marker was written — when the export FINISHED. */
  timeCreated?: string
}

export interface ExportsCheck extends HealthCheck {
  /**
   * Completed exports currently retained. A COUNT only — the endpoint is
   * public, and bucket names or object paths have no business in it. Null
   * when the listing itself failed.
   */
  exportCount: number | null
  /** Age of the newest completed export, in days. Null when there is none. */
  newestExportAgeDays: number | null
}

/**
 * Daily cadence (`consoleFirestoreExport`, 05:00 UTC) + one day of slack
 * (AGL-4339): a schedule that stops producing is as broken as one that fails.
 */
export const MAX_EXPORT_AGE_DAYS = 2

export function exportsHealth(
  markers: ExportMarker[] | null,
  ms: number,
  now: number = Date.now(),
): ExportsCheck {
  // A failed listing is degraded, not ok — same rule as `signupsHealth` and
  // `rateLimitsHealth`: an alarm that cannot see the thing it watches must
  // say so rather than report calm.
  if (markers === null) {
    return {
      ok: false,
      ms,
      code: 'exports-unavailable',
      exportCount: null,
      newestExportAgeDays: null,
    }
  }

  const newestMs = markers
    .map((marker) => Date.parse(marker.timeCreated ?? ''))
    .filter((time) => Number.isFinite(time))
    .reduce<number | null>((newest, time) => Math.max(newest ?? time, time), null)
  const newestExportAgeDays =
    newestMs === null ? null : Math.round(((now - newestMs) / 86_400_000) * 10) / 10

  // The cron exists, so "no exports" is a failure, not a fresh start — the
  // first export ran 2026-08-17, before this check first deployed.
  const code =
    newestExportAgeDays === null
      ? 'no-export'
      : newestExportAgeDays > MAX_EXPORT_AGE_DAYS
        ? 'export-stale'
        : undefined

  return {
    ok: code === undefined,
    ms,
    ...(code === undefined ? {} : { code }),
    exportCount: markers.length,
    newestExportAgeDays,
  }
}

/**
 * Org-creation volume, reduced to a health verdict (AGL-1536).
 *
 * The detection layer over the AGL-1534 rate limit: the limiter bounds each
 * uid (3/h) and each IP (10/h), so a distributed farm holding every actor
 * under both caps is invisible to it — but visible in aggregate. This turns
 * "how many orgs appeared in the trailing hour" into the same 200/503
 * contract the other health checks speak, so the existing uptime check +
 * alert + email path is the listener, and a wave becomes an email instead of
 * a surprise. The manual response lever is the AGL-1510 signups feature-lock.
 *
 * Pure on purpose, like `backupsHealth`: the route counts, this decides, the
 * spec exercises every branch without a network.
 */
export interface SignupsCheck extends HealthCheck {
  /**
   * Orgs created inside the trailing window. A COUNT only — the endpoint is
   * public, and org names, slugs or owners have no business in it. Null when
   * the count query itself failed.
   */
  recentOrgCreations: number | null
  /** The trailing window the count covers, so the body is self-describing. */
  windowMinutes: number
  /** The count above which this reports degraded. */
  threshold: number
}

/** Trailing window the org-creation count covers. */
export const ORG_CREATION_WINDOW_MINUTES = 60

/**
 * Degraded above 10 creations/hour. Calibrated against two facts: production
 * holds 4 orgs TOTAL (2026-08), so the organic baseline is ~zero per hour;
 * and the AGL-1534 per-IP cap is 10/h, so a single maxed-out address can
 * never trip this — 11+/h necessarily means multiple addresses, which is
 * exactly the distributed signature the rate limiter cannot see. If a launch
 * day legitimately beats this, the alert asks a human to glance at the orgs
 * list and enjoy the view; that is the correct outcome, not a false positive.
 */
export const MAX_ORG_CREATIONS_PER_WINDOW = 10

export function signupsHealth(
  recentOrgCreations: number | null,
  ms: number,
  threshold: number = MAX_ORG_CREATIONS_PER_WINDOW,
): SignupsCheck {
  // A failed count is degraded, not ok — an alarm that cannot see the thing
  // it watches must say so rather than report calm.
  const code =
    recentOrgCreations === null
      ? 'count-unavailable'
      : recentOrgCreations > threshold
        ? 'signup-wave'
        : undefined
  return {
    ok: code === undefined,
    ms,
    ...(code === undefined ? {} : { code }),
    recentOrgCreations,
    windowMinutes: ORG_CREATION_WINDOW_MINUTES,
    threshold,
  }
}

/**
 * Refused org creations, reduced to a health verdict (AGL-1907).
 *
 * `signupsHealth` above counts the signups that SUCCEEDED. That is the right
 * alarm for a wave that gets through, and the wrong one for a wave that is
 * being contained: when the AGL-1534 limiter starts refusing, org-creation
 * volume goes *down*, so the check that watches volume reads calmer at exactly
 * the moment scripted pressure arrives. The 429s are the signature. Before the
 * doors open on Sep 1 this is also the only thing that can answer "has the
 * limiter ever actually fired in production" — a control nobody has seen
 * refuse is a control nobody has tested.
 *
 * Counted from `rateLimits/signupRefused_{minuteBucket}` markers, which carry
 * per-reason counts and no identifiers. This is a separate check rather than
 * more fields on `SignupsCheck` so the AGL-1536 verdict keeps its meaning
 * exactly: a creation wave and a refusal wave are different events with
 * different responses (feature-lock the signups door vs. leave the limiter to
 * do its job and go read the refusal reasons).
 *
 * Pure on purpose, like its siblings: the route queries, this decides.
 */
export interface SignupRefusalMarker {
  /** Refused attempts merged into this minute bucket. */
  refusals?: number
  /**
   * Split by what refused: `{ uid?: n, ip?: n, locked?: n, held?: n }`.
   *
   * `uid` and `ip` are the AGL-1534 rate limiter's two caps. `locked` and
   * `held` come from the `beforeUserCreated` blocking function (AGL-2583) — a
   * door the limiter never sees, because it decides account creation on the
   * Identity Platform path before any Aglyn route runs.
   */
  byReason?: Record<string, number>
  /**
   * Account creations the blocking function admitted BLIND: the signups lock
   * could not be read and nothing this instance remembered said it was pulled
   * (AGL-2583).
   *
   * Deliberately its own field rather than another `byReason` entry. Nobody
   * was refused, so folding it into the refusal split would make both counts
   * lie — and it is graded on its own terms below.
   */
  unreadable?: number
  /** When the most recent refusal in this bucket happened. */
  refusedAtMs?: number
}

export interface SignupRefusalsCheck extends HealthCheck {
  /**
   * Refused org creations inside the trailing window. A COUNT only — the
   * endpoint is public, and the limiter's keys are a uid and a hashed client
   * IP. Null when the query itself failed.
   */
  refusedSignups: number | null
  /**
   * Which cap did the refusing. A run that is almost all `ip` is one address
   * hammering; a run that is almost all `uid` is many accounts each pushing
   * past three, which is the distributed shape. Null when the query failed.
   */
  refusedByReason: Record<string, number> | null
  /**
   * Account creations decided WITHOUT the signups lock being readable
   * (AGL-2583). Graded on its own, at zero tolerance, because it is
   * categorically different from every entry in `refusedByReason`: those are
   * controls working as designed, this is the platform answering the signups
   * question without being able to consult it, and one of those is one too
   * many. Null when the query itself failed.
   */
  lockUnreadable: number | null
  /** Minutes since the most recent refusal, so the body dates itself. */
  minutesSinceLast: number | null
  /** The trailing window the count covers, so the body is self-describing. */
  windowMinutes: number
  /** The count above which this reports degraded. */
  threshold: number
}

/**
 * Trailing window the refusal count covers. One hour, matching the limiter's
 * own window (`org-create` is 3/h and 10/h) so the number is readable against
 * the caps that produced it.
 */
export const SIGNUP_REFUSAL_WINDOW_MINUTES = 60

/**
 * Degraded above 50 refusals/hour.
 *
 * Not zero, unlike the limiter-degradation alarm: a refusal is the system
 * working, and a real person who fumbles a workspace slug four times in an
 * hour produces one. The number that means something is *sustained* refusal.
 * Calibrated the same way AGL-1536's was: production holds single-digit orgs
 * (2026-08), so organic refusals are ~zero per hour, and 50 is far above any
 * plausible human while being reached in under a minute by a script. One
 * determined address can generate this alone — that is intended, because "one
 * address is hammering the signup door" is worth an email even though the
 * limiter is containing it.
 */
export const MAX_SIGNUP_REFUSALS_PER_WINDOW = 50

/**
 * The marker field the blocking function counts blind decisions under
 * (AGL-2583).
 *
 * `signupsCreationVerdict` answers `locked` when a completed read found the
 * lever pulled, `held` when a failed read fell back on an earlier one that
 * had, and — the case this names — admits the account when the read failed
 * and nothing remembered said the lever was pulled. That last one refuses
 * nobody, so it is not a `byReason` entry; it is the platform deciding the
 * signups question without being able to consult it, which is the visible
 * edge of a Firestore read outage on the account-creation path. AGL-2581 was
 * three days of that same read failing, and its only trace was a
 * `logger.warn` nothing alerts on.
 */
export const SIGNUP_LOCK_UNREADABLE_FIELD = 'unreadable'

/**
 * Blind signups-lock decisions tolerated per window: NONE.
 *
 * Deliberately not calibrated like `MAX_SIGNUP_REFUSALS_PER_WINDOW` above,
 * which is a volume threshold over refusals that mean the system is working.
 * A blind decision is never routine — a single one says the signups lock was
 * unreadable at least once, and the lock is unenforceable for as long as that
 * lasts. False positives here cost a glance at one endpoint.
 */
export const MAX_UNREADABLE_SIGNUP_DECISIONS_PER_WINDOW = 0

export function signupRefusalsHealth(
  markers: SignupRefusalMarker[] | null,
  ms: number,
  now: number = Date.now(),
  threshold: number = MAX_SIGNUP_REFUSALS_PER_WINDOW,
  windowMinutes: number = SIGNUP_REFUSAL_WINDOW_MINUTES,
  unreadableThreshold: number = MAX_UNREADABLE_SIGNUP_DECISIONS_PER_WINDOW,
): SignupRefusalsCheck {
  // A failed query is degraded, not ok — the same rule `signupsHealth` and
  // `rateLimitsHealth` follow. An alarm that cannot see the thing it watches
  // must not report calm.
  if (markers === null) {
    return {
      ok: false,
      ms,
      code: 'refusals-unavailable',
      refusedSignups: null,
      refusedByReason: null,
      lockUnreadable: null,
      minutesSinceLast: null,
      windowMinutes,
      threshold,
    }
  }

  let refusedSignups = 0
  let lockUnreadable = 0
  let newestAtMs: number | null = null
  const refusedByReason: Record<string, number> = {}
  for (const marker of markers) {
    refusedSignups += marker.refusals ?? 0
    // `Number(...) || 0` for the reason the split below gives: a corrupt
    // Firestore field must not turn this into NaN, which compares false
    // against every threshold and would report calm forever.
    lockUnreadable += Number(marker.unreadable) || 0
    for (const [reason, count] of Object.entries(marker.byReason ?? {})) {
      // `Number(...) || 0` rather than a bare add: these come out of Firestore
      // and a corrupt field must not turn the total into NaN, which compares
      // false against the threshold and would report calm forever.
      refusedByReason[reason] =
        (refusedByReason[reason] ?? 0) + (Number(count) || 0)
    }
    const at = marker.refusedAtMs
    if (typeof at === 'number' && (newestAtMs === null || at > newestAtMs)) {
      newestAtMs = at
    }
  }

  const over = refusedSignups > threshold
  // The blind count is graded FIRST and reported over the volume code. A wave
  // and an unreadable lock call for opposite responses — leave the limiter
  // alone and go read the refusal reasons, versus go find out why Firestore
  // is unreadable from the account-creation path — so the code has to name
  // the one that is actually happening.
  const blind = lockUnreadable > unreadableThreshold
  const code = blind
    ? 'signups-lock-unreadable'
    : over
      ? 'signup-refusal-wave'
      : undefined
  return {
    ok: code === undefined,
    ms,
    ...(code === undefined ? {} : { code }),
    refusedSignups,
    refusedByReason,
    lockUnreadable,
    minutesSinceLast:
      newestAtMs === null
        ? null
        : Math.max(0, Math.floor((now - newestAtMs) / 60_000)),
    windowMinutes,
    threshold,
  }
}

/**
 * NOBODY GOT AN ACCOUNT WHILE PEOPLE WERE TRYING (AGL-2583).
 *
 * `signupsHealth` watches for a FLOOD. Its healthiest possible reading —
 * zero orgs created in the trailing hour — is also what total failure looks
 * like, so the monitor named "signups" reports green precisely when nobody
 * can sign up. That is not a hypothetical: account creation was refused for
 * every visitor from Sep 1 to Sep 4 (AGL-2581) and the signup check was
 * green through all of it, because zero is comfortably under ten.
 *
 * ## Zero is only a signal next to a denominator
 *
 * Alone, "no accounts this hour" describes a quiet Tuesday night as loudly as
 * an outage, and an alarm that fires on quiet nights is an alarm everyone
 * mutes. What makes zero mean something is TRAFFIC: people arrived at the
 * signup page and none of them ended up with an account.
 *
 * ## The denominator is ATTEMPTS, and was once SERVES (AGL-2714)
 *
 * It began as signup-page serves — `signupServed_` markers written when the
 * page asks `/api/lockdown-status?feature=signups`, the one server request
 * every rendering makes. That counts LOOKERS: crawlers, link previews, a
 * person reading the plan names and closing the tab. On 2026-09-09 it paged
 * "Signups is down" on an hour with six such hits and no account, while the
 * signup page rendered clean, the lockdown was off, all seven auth doors were
 * green and not one signup had been refused. One of the six was the
 * diagnostic load made while investigating the alert.
 *
 * At this platform's conversion rate a quiet hour and a broken door produce
 * the same reading, so no threshold on serves could separate them. The
 * quantity was wrong, not the number.
 *
 * `signupAttempted_` markers are the right one: written at the top of
 * `/api/orgs/create` before any outcome is known, so an attempt means
 * somebody authenticated, filled the form and asked for an org. Arrivals with
 * no account is then a statement about the door rather than about demand.
 *
 * Writing the marker BEFORE the outcome is what makes this stronger than the
 * refusal check beside it: `signupRefusals` counts what the route chose to
 * turn away, so a request that 500s, hangs, or dies between the limiter and
 * the write leaves no refusal at all — and leaves an attempt with no org,
 * which is exactly this verdict.
 *
 * Not GA4, for the reason it was never GA4: its API needs a service account
 * and an OAuth round trip from a public health route, its data lands with
 * hours of latency, and a monitor that depends on an analytics vendor is a
 * monitor that reports an outage every time that vendor has one.
 *
 * The denominator UNDER-counts on purpose and that is the safe direction: a
 * marker write is fire-and-forget and a lost one is simply not counted.
 * Under-counting can only make this check quieter, never louder — it cannot
 * invent attempts that did not happen, so it cannot invent an outage.
 *
 * Serves are still read and still reported, as CONTEXT. They cost nothing
 * extra and they answer the second question an on-call person asks: was
 * anybody even looking.
 *
 * Pure on purpose, like its siblings: the route counts, this decides.
 */
export interface SignupServedMarker {
  /** Signup-page serves merged into this minute bucket. */
  serves?: number
  /** When the most recent serve in this bucket happened. */
  servedAtMs?: number
}

export interface SignupAttemptMarker {
  /** Org-creation attempts merged into this minute bucket. */
  attempts?: number
  /** When the most recent attempt in this bucket happened. */
  attemptedAtMs?: number
}

export interface SignupDroughtCheck extends HealthCheck {
  /**
   * Signup pages served inside the trailing window — the denominator. A
   * COUNT only; the markers carry no visitor, no IP and no referrer. Null
   * when the query itself failed.
   */
  signupPagesServed: number | null
  /**
   * Org-creation attempts inside the same window — the denominator the
   * verdict is actually taken on (AGL-2714). Null when that query failed.
   */
  signupAttempts: number | null
  /** Accounts (orgs) actually created in the same window. The numerator. */
  orgCreations: number | null
  /** The trailing window all three numbers cover, so the body is self-describing. */
  windowMinutes: number
  /**
   * Attempts below which zero creations is treated as a quiet hour rather
   * than an outage. Named `minimumTraffic` still, because it is the same
   * question — how much has to have happened before zero means something —
   * and renaming it would break every monitor body that reads it.
   */
  minimumTraffic: number
}

/**
 * Trailing window the drought verdict covers. One hour, matching the sibling
 * checks so the three numbers on this endpoint are all read against the same
 * clock — and long enough that a single slow afternoon does not page anyone.
 */
export const SIGNUP_DROUGHT_WINDOW_MINUTES = 60

/**
 * Attempts in the window below which zero accounts means nothing.
 *
 * Three, against attempts rather than the five it once meant against serves
 * (AGL-2714). The unit changed, so the number had to be re-argued rather than
 * carried over.
 *
 * Not one: a browser can lose a request, and a person can start the form and
 * abandon it between authenticating and the org write. Not ten either — at a
 * handful of signups a week, waiting for ten attempts to fail would mean
 * waiting days to notice a door that stopped opening, which is the failure
 * this check exists to catch inside an hour.
 *
 * Three distinct requests to create an org, none of which produced one and
 * none of which was refused, is a door that does not open. That reading has
 * no quiet-hour interpretation: nobody attempts three times by browsing.
 */
export const MIN_SIGNUP_TRAFFIC_FOR_DROUGHT = 3

export function signupDroughtHealth(
  markers: SignupServedMarker[] | null,
  attemptMarkers: SignupAttemptMarker[] | null,
  orgCreations: number | null,
  ms: number,
  minimumTraffic: number = MIN_SIGNUP_TRAFFIC_FOR_DROUGHT,
  windowMinutes: number = SIGNUP_DROUGHT_WINDOW_MINUTES,
): SignupDroughtCheck {
  // Serves are context, not the verdict, so they are summed wherever they are
  // readable and reported as null when they are not — a missing context line
  // must not decide anything on its own.
  let signupPagesServed: number | null = null
  if (markers !== null) {
    signupPagesServed = 0
    for (const marker of markers) {
      // `Number(...) || 0` for the reason the sibling gives: a corrupt
      // Firestore field must not turn the total into NaN, which compares
      // false against every threshold and would report calm forever.
      signupPagesServed += Number(marker.serves) || 0
    }
  }
  // A failed ATTEMPT query is degraded, not ok — the same rule the siblings
  // follow. Without the denominator this check has no opinion at all, and a
  // check with no opinion must not spend it saying everything is fine.
  if (attemptMarkers === null) {
    return {
      ok: false,
      ms,
      code: 'traffic-unavailable',
      signupPagesServed,
      signupAttempts: null,
      orgCreations,
      windowMinutes,
      minimumTraffic,
    }
  }
  let signupAttempts = 0
  for (const marker of attemptMarkers) {
    signupAttempts += Number(marker.attempts) || 0
  }
  if (orgCreations === null) {
    return {
      ok: false,
      ms,
      code: 'count-unavailable',
      signupPagesServed,
      signupAttempts,
      orgCreations: null,
      windowMinutes,
      minimumTraffic,
    }
  }
  // The whole verdict: people ASKED for an org and NOT ONE of them got it.
  const drought = signupAttempts >= minimumTraffic && orgCreations === 0
  return {
    ok: !drought,
    ms,
    ...(drought ? { code: 'signup-drought' } : {}),
    signupPagesServed,
    signupAttempts,
    orgCreations,
    windowMinutes,
    minimumTraffic,
  }
}

/**
 * Sign-ups that got a workspace and never reached a site (AGL-3725).
 *
 * Every check above asks about the workspace. AGL-3724 created every
 * workspace it was asked for and then sent the person to a 404 before the
 * site list, so for nine hours each of them read healthy: volume normal,
 * nothing refused, no drought, and the canary graded "a workspace exists"
 * and passed. The thing nobody measured was the OUTCOME a sign-up is for.
 *
 * So this reads it directly: orgs old enough that their owner has had time
 * to make a site, young enough to be this incident and not last month's,
 * and how many of them have none. It does not care why. A dead landing, a
 * broken create dialog, a create route that 500s and a starter that never
 * provisions all end the same way, with an org and no host.
 *
 * ## The numbers are from a backtest, not a guess
 *
 * Production, 2026-09-11 → 2026-10-11: 44 orgs created, 6 never got a site.
 * Three were this incident; the other three fell on 9/26, 10/6 and 10/8,
 * days apart. "Two or more inside twelve hours,
 * each at least thirty minutes old" fires for exactly one stretch of that
 * month, 10/11 04:00Z–12:00Z, which is AGL-3724, and it would have paged
 * at about 04:20Z, two hours before the third person was lost.
 *
 * ## It reads a streak of PEOPLE, not a count of orgs (2026-10-17)
 *
 * The first rule was "two orgs with no site in twelve hours". On 2026-10-17
 * it was red for 85 minutes and then for 350, while sign-ups worked, which
 * UptimeRobot reported as Signups down for six hours. Two things were wrong
 * with it.
 *
 * - It counted orgs. One phone visitor made a workspace with a password and
 *   then two more with two Google accounts, all under one name, in sixteen
 *   minutes. Two got sites, and the third read as a stranded sign-up. So
 *   orgs are grouped by `visitor` (the browser's first-touch stamp, or the
 *   owner's uid when there is none), and a person with a site in any of
 *   their orgs has landed.
 * - It counted. At nine sign-ups a day, two unrelated people leaving inside
 *   twelve hours is an ordinary Saturday, and no threshold on a count tells
 *   that apart from a broken landing. A broken landing strands EVERY new
 *   sign-up, so the newest people are all stranded. When people only leave,
 *   the next person who makes a site clears it. So the verdict is red when
 *   the newest {@link MAX_STRANDED_SIGNUPS} people in the window, in order of
 *   their latest org, all have no site.
 *
 * Backtest, 2026-09-07 → 2026-10-17, 105 orgs, five-minute steps: the count
 * of orgs was red for 1,125 minutes, and 435 of them were false (both of
 * 10/17's). The streak of two was red only on 10/11, AGL-3724, and nowhere
 * else. A streak of three missed AGL-3724 entirely.
 *
 * ## A site is not the question; reaching the console is (2026-10-18)
 *
 * The streak rule went red on 2026-10-18 at 15:37Z for the same reason the
 * count did: the two newest people had no site, and both had LEFT. One left
 * nine seconds after the workspace appeared. The other reached the site list,
 * walked four steps of the guided start, and stopped. Sign-ups on either side
 * of them made sites on the same build. "No site" is an outcome that leaving
 * produces as surely as a broken landing does, so no rule over sites alone
 * can tell the two apart.
 *
 * What AGL-3724 broke was the landing itself: the person never REACHED the
 * console after the workspace was made. That is recorded now. Every org is
 * born with `landedAtMs: null` ({@link ORG_LANDED_AT_PATH}), and the org
 * shell's activity beat, which fires the moment the workspace opens, sets it
 * the first time (`stampOrgLastActivity`). So an org counts as stranded only
 * when it has no site AND its owner never reached the console. A person who
 * arrived and then left is a drop-off, which is not this check's business.
 *
 * Only the web console sends that beat. An owner who opened the workspace in a
 * native app has arrived too, and the route reads that from the account's own
 * recents before it calls an org stranded (AGL-4349): on 2026-12-31 two people
 * in a row signed up in the app, and the check read both as lost.
 *
 * An org without the field predates the marker, and the check has no
 * evidence about it either way, so it ABSTAINS on it (`unmarkedOrgs`). It is
 * never counted as stranded, the way a check that cannot see its subject
 * says so instead of guessing.
 *
 * Pure, like its siblings: the route reads, this decides. The body carries
 * counts only, never an org id, slug or visitor key, because the endpoint is
 * public.
 */
export interface SignupLandingCheck extends HealthCheck {
  /**
   * Orgs in the window with no site whose owner never reached the console.
   * Null when the read failed.
   */
  strandedOrgs: number | null
  /** People in the window none of whose orgs has a site or a landing. */
  strandedPeople: number | null
  /**
   * How many of the newest people in the window, in a row, are stranded:
   * what the verdict reads. Null when the read failed.
   */
  strandedStreak: number | null
  /**
   * Orgs with no site that predate the landing marker, which the check
   * abstains on. Null when the read failed.
   */
  unmarkedOrgs: number | null
  /** Every org in the window, the context for the counts above. */
  orgsInWindow: number | null
  /** How far back the window reaches. */
  windowHours: number
  /** How old an org must be before having no site counts against it. */
  graceMinutes: number
  /** The stranded streak at which this goes red. */
  maxStranded: number
}

/** See {@link SignupLandingCheck}: twelve hours of orgs. */
export const SIGNUP_LANDING_WINDOW_HOURS = 12

/**
 * Thirty minutes before an org with no site counts. Sign-ups that do make
 * a site make it within minutes of the workspace (38 in the backtest month:
 * median under a minute, slowest 8.2), so thirty never counts a person still
 * typing a site name.
 */
export const SIGNUP_LANDING_GRACE_MINUTES = 30

/**
 * Red when the two newest people in the window are both stranded. See
 * {@link SignupLandingCheck}.
 */
export const MAX_STRANDED_SIGNUPS = 2

/**
 * Where an org records that its owner reached the console (see
 * {@link SignupLandingCheck}). `null` from birth, epoch millis once the
 * workspace has been opened, absent on an org made before it existed.
 */
export const ORG_LANDED_AT_PATH = 'landedAtMs'

/**
 * One org as the landing check reads it: whether it has any site, whether
 * its owner reached the console, when it was made, and who made it.
 * `landed` is `undefined` for an org that predates the marker. `visitor` is
 * an opaque key that never leaves the check; an org without one is its own
 * person.
 */
export interface SignupLandingOrg {
  hostCount: number
  landed?: boolean
  createdAtMs?: number | null
  visitor?: string | null
}

export function signupLandingHealth(
  orgs: SignupLandingOrg[] | null,
  ms: number,
  maxStranded: number = MAX_STRANDED_SIGNUPS,
  windowHours: number = SIGNUP_LANDING_WINDOW_HOURS,
  graceMinutes: number = SIGNUP_LANDING_GRACE_MINUTES,
): SignupLandingCheck {
  const shape = { windowHours, graceMinutes, maxStranded }
  // An unreadable window is degraded, never calm, the rule every sibling
  // follows: a check that cannot see the thing it watches has no opinion.
  if (orgs === null) {
    return {
      ok: false,
      ms,
      code: 'orgs-unavailable',
      strandedOrgs: null,
      strandedPeople: null,
      strandedStreak: null,
      unmarkedOrgs: null,
      orgsInWindow: null,
      ...shape,
    }
  }
  // `!(n > 0)` rather than `n === 0`, so a corrupt count (NaN, a string)
  // reads as "no site" and cannot hide a stranded org.
  const hasSite = (landing: SignupLandingOrg) =>
    Number(landing.hostCount) > 0
  // Each org is one of: arrived (a site, or its owner reached the console),
  // stranded (neither, and the marker says so), or unknown (neither, and it
  // predates the marker).
  const arrived = (landing: SignupLandingOrg) =>
    hasSite(landing) || landing.landed === true
  const isStranded = (landing: SignupLandingOrg) =>
    !arrived(landing) && landing.landed === false
  const strandedOrgs = orgs.filter(isStranded).length
  const unmarkedOrgs = orgs.filter(
    (landing) => !arrived(landing) && landing.landed === undefined,
  ).length
  const people = new Map<
    string,
    { latestMs: number; arrived: boolean; stranded: boolean }
  >()
  orgs.forEach((landing, index) => {
    const key = landing.visitor ? `visitor:${landing.visitor}` : `org:${index}`
    const createdAtMs = Number(landing.createdAtMs)
    const latestMs = Number.isFinite(createdAtMs) ? createdAtMs : 0
    const person = people.get(key)
    people.set(key, {
      latestMs: Math.max(person?.latestMs ?? 0, latestMs),
      arrived: (person?.arrived ?? false) || arrived(landing),
      stranded: (person?.stranded ?? false) || isStranded(landing),
    })
  })
  // A person with nothing but unmarked orgs is not graded at all: neither
  // arrived nor stranded, so they neither start nor break a streak.
  const newestFirst = [...people.values()]
    .filter((person) => person.arrived || person.stranded)
    .sort((a, b) => b.latestMs - a.latestMs)
  const strandedPeople = newestFirst.filter((person) => !person.arrived).length
  let strandedStreak = 0
  while (
    strandedStreak < newestFirst.length &&
    !newestFirst[strandedStreak].arrived
  ) {
    strandedStreak += 1
  }
  const stranded = strandedStreak >= maxStranded
  return {
    ok: !stranded,
    ms,
    ...(stranded ? { code: 'signups-stranded' } : {}),
    strandedOrgs,
    strandedPeople,
    strandedStreak,
    unmarkedOrgs,
    orgsInWindow: orgs.length,
    ...shape,
  }
}

/**
 * Did each new verified account end up in a workspace (AGL-4021)?
 *
 * {@link SignupLandingCheck} grades orgs, so an account that never got an org
 * is invisible to it. That is exactly how AGL-4021 hid: every phone Google
 * sign-up for a day reached the console with no workspace, and nothing went
 * red. The canary signs up through the password door, and the three failures
 * sat among healthy desktop and password sign-ups, so a streak over everyone
 * kept resetting.
 *
 * So the streak is taken per sign-up DOOR (`users/{uid}.acquisition.door`):
 * red when the newest {@link MAX_WORKSPACELESS_SIGNUPS} graded accounts that
 * came through any one door all have no workspace. A broken door strands
 * every account it makes. A person who leaves still has the workspace their
 * door made before they left, so leaving does not count here.
 *
 * Graded: verified accounts that accepted the Terms. An unverified password
 * account gets its workspace on its first verified session (AGL-2590), so it
 * waits by design. A Google account created from /signin is signed out and
 * sent to /signup to accept the Terms (AGL-1497), and one that walks away
 * there never agreed to anything, so it has no workspace by design too.
 *
 * Pure. The body carries counts only, never a uid or a door name, because the
 * endpoint is public.
 */
export interface SignupWorkspaceCheck extends HealthCheck {
  /** Graded accounts in the window with no workspace. Null when the read failed. */
  workspacelessAccounts: number | null
  /** The longest per-door streak of newest accounts with no workspace. */
  workspacelessStreak: number | null
  /** Graded accounts in the window, the context for the counts above. */
  gradedInWindow: number | null
  /** How far back the window reaches. */
  windowHours: number
  /** How old an account must be before having no workspace counts. */
  graceMinutes: number
  /** The per-door streak at which this goes red. */
  maxWorkspaceless: number
}

/** One account the route read for {@link signupWorkspaceHealth}. */
export interface SignupWorkspaceAccount {
  /** The sign-up door, or null when the account recorded none. */
  door: string | null
  createdAtMs: number | null
  verified: boolean
  /** Whether the account has any Terms acceptance on record. */
  accepted: boolean
  hasWorkspace: boolean
}

/** Red when the two newest verified accounts through one door have no workspace. */
export const MAX_WORKSPACELESS_SIGNUPS = 2

/**
 * Thirty-six hours of accounts, not the landing check's twelve. A door can be
 * quiet for longer than twelve hours (AGL-4021's three phone sign-ups were
 * 12 h and 5 h apart), and a window that never holds two of them can never
 * see the streak.
 */
export const SIGNUP_WORKSPACE_WINDOW_HOURS = 36

export function signupWorkspaceHealth(
  accounts: SignupWorkspaceAccount[] | null,
  ms: number,
  maxWorkspaceless: number = MAX_WORKSPACELESS_SIGNUPS,
  windowHours: number = SIGNUP_WORKSPACE_WINDOW_HOURS,
  graceMinutes: number = SIGNUP_LANDING_GRACE_MINUTES,
): SignupWorkspaceCheck {
  const shape = { windowHours, graceMinutes, maxWorkspaceless }
  if (accounts === null) {
    return {
      ok: false,
      ms,
      code: 'accounts-unavailable',
      workspacelessAccounts: null,
      workspacelessStreak: null,
      gradedInWindow: null,
      ...shape,
    }
  }
  const graded = accounts.filter(
    (account) => account.verified === true && account.accepted === true,
  )
  const byDoor = new Map<string, SignupWorkspaceAccount[]>()
  for (const account of graded) {
    const door = account.door || 'unknown'
    byDoor.set(door, [...(byDoor.get(door) ?? []), account])
  }
  let workspacelessStreak = 0
  for (const doorAccounts of byDoor.values()) {
    const newestFirst = [...doorAccounts].sort(
      (a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0),
    )
    let streak = 0
    while (
      streak < newestFirst.length &&
      newestFirst[streak].hasWorkspace !== true
    ) {
      streak += 1
    }
    workspacelessStreak = Math.max(workspacelessStreak, streak)
  }
  const stranded = workspacelessStreak >= maxWorkspaceless
  return {
    ok: !stranded,
    ms,
    ...(stranded ? { code: 'signups-without-workspace' } : {}),
    workspacelessAccounts: graded.filter(
      (account) => account.hasWorkspace !== true,
    ).length,
    workspacelessStreak,
    gradedInWindow: graded.length,
    ...shape,
  }
}

/**
 * Rate-limiter degradation, reduced to a health verdict (AGL-1693).
 *
 * `consumeRateLimit` fails SOFT: when the Firestore counter is unreachable it
 * answers from a per-instance `Map` and flags `degraded`. AGL-1679 made that
 * findable after the fact — on recovery the instance writes one summary
 * document `rateLimits/degraded_{minuteBucket}` — but nothing reads it, so a
 * degraded window during the beta still passes unnoticed in real time. This
 * turns "did any limiter fall back recently" into the same 200/503 contract
 * the sibling checks speak, so the AGL-1502 uptime check + alert + email path
 * is the listener.
 *
 * **The window is the whole design.** Markers carry a 30-day `expiresAt`, so
 * "does a marker exist" would leave the endpoint red for a month after a
 * thirty-second blip — a recovered incident permanently paging is how a check
 * gets muted, and muted is worse than absent. That is the opposite of the
 * backups check, which stays red BY DESIGN because a missing restore point is
 * a condition that persists until someone fixes it (DISASTER_RECOVERY.md gap
 * 2). A degraded limiter window is an EVENT: it is over, and what is owed is
 * a notification, not a standing alarm. So the verdict covers a trailing
 * window and clears itself.
 *
 * Filtering on `lastAtMs` rather than the marker's id: the id is bucketed on
 * `firstAtMs`, so a long episode's document is stamped with the minute the
 * outage STARTED. An id-range window would miss exactly the longest episodes,
 * which are the ones worth waking up for.
 *
 * Pure on purpose, like `backupsHealth` and `signupsHealth`: the route
 * queries, this decides, the spec exercises every branch without a network.
 */
export interface RateLimitDegradationMarker {
  /** Calls that fell back to the per-instance cap. */
  calls?: number
  /** Instance-episodes merged into this minute bucket. */
  episodes?: number
  /** When the episode's last fallback happened. */
  lastAtMs?: number
  /** The failure code the episode ended on. */
  code?: string
}

export interface RateLimitsCheck extends HealthCheck {
  /**
   * Fallback calls inside the trailing window. A COUNT only — the endpoint is
   * public, and limiter keys are hashed client IPs. Null when the query
   * itself failed.
   */
  degradedCalls: number | null
  /** Instance-episodes inside the window. 2+ means several instances saw it. */
  degradedEpisodes: number | null
  /** Minutes since the most recent fallback, so the body dates itself. */
  minutesSinceLast: number | null
  /** The trailing window the counts cover, so the body is self-describing. */
  windowMinutes: number
  /** The count above which this reports degraded. */
  threshold: number
}

/**
 * Trailing window the degradation counts cover.
 *
 * Bounded from below by the alert path, not by taste. The probe memoizes for
 * `HEALTH_PROBE_TTL_MS` (2 minutes), the slowest check on this door runs
 * every 15, and the alert policy wants a minute of sustained failure — so a
 * window shorter than ~18 minutes can go red and green again before that
 * check tells anyone, which is a check that reports nothing while looking
 * like it works. 30 leaves margin and still clears itself inside half an hour.
 */
export const RATE_LIMIT_DEGRADED_WINDOW_MINUTES = 30

/**
 * Any fallback at all is worth an email. Unlike the signup alarm there is no
 * organic baseline to clear: a healthy deployment produces exactly zero of
 * these, and one is already the statement "for some requests, the global cap
 * was not the cap". Firestore retries transactions internally, so a failure
 * that reaches this code is not a single unlucky contention.
 */
export const MAX_DEGRADED_CALLS_PER_WINDOW = 0

export function rateLimitsHealth(
  markers: RateLimitDegradationMarker[] | null,
  ms: number,
  now: number = Date.now(),
  threshold: number = MAX_DEGRADED_CALLS_PER_WINDOW,
  windowMinutes: number = RATE_LIMIT_DEGRADED_WINDOW_MINUTES,
): RateLimitsCheck {
  // A failed query is degraded, not ok — same rule as `signupsHealth`. An
  // alarm that cannot see the thing it watches must not report calm, and this
  // one reads the collection that just failed for the limiter.
  if (markers === null) {
    return {
      ok: false,
      ms,
      code: 'markers-unavailable',
      degradedCalls: null,
      degradedEpisodes: null,
      minutesSinceLast: null,
      windowMinutes,
      threshold,
    }
  }

  const cutoff = now - windowMinutes * 60_000
  // The window is re-applied here rather than trusted from the query, so the
  // rule lives in one spec-covered place and a marker whose `lastAtMs` is
  // missing cannot silently count as recent.
  const recent = markers.filter(
    (marker) =>
      typeof marker.lastAtMs === 'number' && marker.lastAtMs >= cutoff,
  )

  const degradedCalls = recent.reduce(
    (total, marker) => total + (Number(marker.calls) || 0),
    0,
  )
  const degradedEpisodes = recent.reduce(
    (total, marker) => total + (Number(marker.episodes) || 0),
    0,
  )
  const lastAtMs = recent.reduce<number | null>(
    (latest, marker) => Math.max(latest ?? -Infinity, marker.lastAtMs as number),
    null,
  )

  return {
    ok: degradedCalls <= threshold,
    ms,
    ...(degradedCalls <= threshold ? {} : { code: 'rate-limiter-degraded' }),
    degradedCalls,
    degradedEpisodes,
    minutesSinceLast:
      lastAtMs === null
        ? null
        : Math.round(((now - lastAtMs) / 60_000) * 10) / 10,
    windowMinutes,
    threshold,
  }
}

/**
 * Uncaught server-side errors, reduced to a health verdict (AGL-1921).
 *
 * ## The gap this closes
 *
 * Of the eleven alert policies in `aglyn-main`, not one could see a server
 * error rate. Every check is a LIVENESS probe on one URL: `/api/health` can be
 * green while `/api/billing/checkout` 500s for every paying customer, which is
 * the single most likely shape of a launch-day incident and the one nothing
 * could page on. Server errors lived only in the Vercel runtime log, which
 * retains ~60 minutes and drains nowhere (AGL-1799).
 *
 * The first pass gave both apps an `onRequestError` hook that forwards each
 * error to a `server-errors` log in `aglyn-main`. That closed the CAPTURE gap
 * and left the reading gap wide open, and the reading gap is the one this repo
 * keeps losing to — `/api/health/crons` was correct about a broken job for
 * fifty-one hours because nothing asked it. Measured 2026-08-24: the
 * production credential is refused `entries:list` on that log
 * (`403 Permission denied for all log views`), so no probe here can read what
 * the hook writes. The only reader that log can have is a GCP alert policy
 * created by hand.
 *
 * So the hook ALSO counts into a `rateLimits/serverError_{minute}` marker,
 * and this grades those counts into the same 200/503 contract the sibling
 * checks speak — which hands the signal to readers that already exist and
 * already run: the 15-minute GitHub uptime probe, the external keyword
 * monitors, and `docs.aglyn.com/status`.
 *
 * ## What it can and cannot see, exactly
 *
 * It counts what `onRequestError` counts: an uncaught throw in a render or a
 * route handler, in the nodejs runtime. It does NOT count an error that kills
 * the process before the hook runs, a platform-level 5xx that never reaches
 * our code (function timeout, OOM, cold-start 502), or anything thrown in the
 * edge runtime. A Vercel log drain sees all of those and remains the real fix.
 * This is the arm that ships without a purchase, and its blind spots are
 * written down rather than glossed — `docs/UPTIME_AND_SLA.md`.
 *
 * ## The third state is the one that matters here
 *
 * A monitoring path that cannot measure MUST NOT report a zero. `null` markers
 * — the query failed — is `errors-unavailable` and degraded, never "0 errors".
 * That is the same rule `rateLimitsHealth` and `billingWebhookHealth` follow,
 * and on this check it is the difference between "nothing is wrong" and "we
 * have no idea", which during a 5xx spike are the two readings furthest apart.
 *
 * ## It must be able to go GREEN
 *
 * A spike is an EVENT, not a condition (the AGL-1843 rule). Markers live seven
 * days, so "does a marker exist" would hold this red for a week after a
 * one-minute blip, and a check that stays red after recovery is a check that
 * gets muted. The verdict covers a trailing window and clears itself.
 *
 * Pure on purpose, like its siblings: the route queries, this decides, the
 * spec exercises every branch without a network.
 */
export interface ServerErrorMarker {
  /** Uncaught server errors merged into this minute bucket. */
  errors?: number
  /** Split by deployment — `{ 'console-web': n, 'tenant-web': n }`. */
  byService?: Record<string, number>
  /** When the most recent error in this bucket happened. */
  erroredAtMs?: number
}

export interface ServerErrorsCheck extends HealthCheck {
  /**
   * Uncaught server errors inside the trailing window. A COUNT only — the
   * endpoint is public, and messages, stacks and route patterns have no
   * business in it (they are in the Logging entry, which is not public). Null
   * when the query itself failed, and null is NEVER zero.
   */
  serverErrors: number | null
  /**
   * Which deployment produced them. The first thing an incident needs, and it
   * is a deployment name rather than anything about a request. Null when the
   * query failed.
   */
  byService: Record<string, number> | null
  /** Minutes since the most recent error, so the body dates itself. */
  minutesSinceLast: number | null
  /** The trailing window the count covers, so the body is self-describing. */
  windowMinutes: number
  /** The count above which this reports degraded. */
  threshold: number
}

/**
 * Trailing window the error count covers.
 *
 * Bounded from below by the alert path, not by taste — the same arithmetic as
 * `RATE_LIMIT_DEGRADED_WINDOW_MINUTES`: the probe memoizes for 2 minutes, the
 * slowest external check runs every 15, and an alert policy wants a minute of
 * sustained failure, so a window under ~18 minutes can go red and green again
 * before that check tells anyone. 30 leaves margin and still clears itself
 * inside half an hour of the last error.
 */
export const SERVER_ERROR_WINDOW_MINUTES = 30

/**
 * Errors tolerated in the window.
 *
 * NOT zero, unlike the rate-limiter and billing alarms, and the difference is
 * real rather than a matter of nerve. Those two watch controls that a healthy
 * deployment exercises exactly never. This one watches a count that a single
 * cold-start Firestore deadline, or one visitor's malformed request reaching a
 * route that throws instead of 400ing, can make non-zero on a perfectly good
 * day — and an alarm that pages on the first of those gets muted before the
 * one that matters arrives.
 *
 * Five over thirty minutes is chosen against the only two facts available.
 * Production serves single-digit orgs (2026-08), so the organic rate of
 * UNCAUGHT server errors is ~zero — the codebase answers its expected failures
 * with 4xx, and reaching this hook means nothing handled it. And the shape
 * being caught is "a route is failing for real users", which does not produce
 * six errors an hour; it produces six in a minute. There is deliberately no
 * pretence of calibration: the beta window exists to produce a baseline, and
 * `SERVER_ERROR_ALARM_MAX_ERRORS` moves this without a deploy when it does.
 */
export const MAX_SERVER_ERRORS_PER_WINDOW = 5

export function serverErrorsHealth(
  markers: ServerErrorMarker[] | null,
  ms: number,
  now: number = Date.now(),
  threshold: number = MAX_SERVER_ERRORS_PER_WINDOW,
  windowMinutes: number = SERVER_ERROR_WINDOW_MINUTES,
): ServerErrorsCheck {
  // ⚠️ THE MEASURED ZERO. A failed query is degraded, never calm, and on this
  // check that is not a convention borrowed from its siblings — it is the
  // whole reason the check is trustworthy. "We could not count the errors"
  // and "there were no errors" are the same JSON if this branch is missing,
  // and the first is most likely precisely when the second is false.
  if (markers === null) {
    return {
      ok: false,
      ms,
      code: 'errors-unavailable',
      serverErrors: null,
      byService: null,
      minutesSinceLast: null,
      windowMinutes,
      threshold,
    }
  }

  const cutoff = now - windowMinutes * 60_000
  // The window is re-applied here rather than trusted from the query, so the
  // rule lives in one spec-covered place and a marker whose `erroredAtMs` is
  // missing cannot silently count as recent. `strictNullChecks` is off
  // repo-wide, so an absent field would otherwise compare as 0 and fall
  // outside every window forever — a marker that can never be counted.
  const recent = markers.filter(
    (marker) =>
      typeof marker.erroredAtMs === 'number' && marker.erroredAtMs >= cutoff,
  )

  const byService: Record<string, number> = {}
  let serverErrors = 0
  let lastAtMs: number | null = null
  for (const marker of recent) {
    // `Number(...) || 0` rather than a bare add: these come out of Firestore
    // and a corrupt field must not turn the total into NaN, which compares
    // false against the threshold and would report calm forever.
    serverErrors += Number(marker.errors) || 0
    for (const [service, count] of Object.entries(marker.byService ?? {})) {
      byService[service] = (byService[service] ?? 0) + (Number(count) || 0)
    }
    const at = marker.erroredAtMs as number
    if (lastAtMs === null || at > lastAtMs) lastAtMs = at
  }

  const over = serverErrors > threshold
  return {
    ok: !over,
    ms,
    ...(over ? { code: 'server-error-spike' } : {}),
    serverErrors,
    byService,
    minutesSinceLast:
      lastAtMs === null
        ? null
        : Math.max(0, Math.round(((now - lastAtMs) / 60_000) * 10) / 10),
    windowMinutes,
    threshold,
  }
}

/**
 * How long a health door may reuse its verdict (AGL-2947).
 *
 * Cut from one budget: an outage must reach a person within ten minutes. A
 * green verdict computed just before the onset keeps being served for this
 * long, and only then can a prober see red. The fastest prober on most doors
 * is UptimeRobot, every five minutes, which then confirms before it notifies.
 * So the worst case is this + 5 + that confirmation: at two minutes the budget
 * holds for any confirmation delay up to three. The five minutes every door
 * used before spent the whole ten minutes before a notification could leave.
 *
 * It still bounds what a public door can be made to cost: at most one
 * computation per instance per two minutes, and {@link memoizeWithTtl} shares
 * a computation among the callers that arrive while it runs.
 */
export const HEALTH_PROBE_TTL_MS = 2 * 60_000

/**
 * Reuse a probe result for `ttlMs`, per instance.
 *
 * The endpoint is public and unauthenticated, so an unthrottled dependency
 * check is a free amplifier: anyone could turn a loop into database reads on
 * our account. This bounds the cost to one probe per instance per interval
 * however hard it is hit.
 *
 * Callers that arrive while a probe is running share it rather than starting
 * their own. The uptime check's regions, UptimeRobot and a HEAD twin routinely
 * land within the same second of an expired entry, and each used to pay for a
 * full probe.
 *
 * FAILURES ARE CACHED TOO, deliberately. A dependency that is down will be
 * down for the next caller as well, and re-probing per request turns an
 * outage into a stampede against the thing that is already failing. A probe
 * that THROWS is not cached: its callers all see the throw, and the next
 * caller probes again.
 */
export function memoizeWithTtl<T>(
  ttlMs: number,
  probe: () => Promise<T>,
  now: () => number = Date.now,
): () => Promise<T> {
  let cached: { at: number; value: T } | null = null
  let inFlight: Promise<T> | null = null
  return async () => {
    const at = now()
    const elapsed = cached ? at - cached.at : Infinity
    // `elapsed >= 0` is not paranoia. A plain `elapsed < ttlMs` treats a
    // BACKWARDS clock as permanently fresh — the entry never expires and the
    // endpoint reports a stale verdict forever, which on a health check means
    // reporting healthy through an outage. Serverless instances outlive more
    // clock weirdness than a local run suggests.
    if (cached && elapsed >= 0 && elapsed < ttlMs) return cached.value
    if (inFlight) return inFlight
    const flight = (async () => {
      const value = await probe()
      cached = { at, value }
      return value
    })()
    inFlight = flight
    // Cleared once settled, and only if it is still this flight. Clearing
    // inside the flight would run BEFORE the assignment above when `probe`
    // throws synchronously, and leave a rejected promise in the slot forever.
    const clear = () => {
      if (inFlight === flight) inFlight = null
    }
    flight.then(clear, clear)
    return flight
  }
}

/**
 * The error beacon's own liveness, reduced to a health verdict (AGL-1923).
 *
 * ## The failure this exists for
 *
 * The `Client error beacon` alert policy is a log-match: it fires when an
 * entry APPEARS in `client-errors`. A policy of that shape can only report
 * presence, so if the thing writing the entries stops writing, the policy
 * goes quiet — and quiet is the reading it also gives when everything is
 * healthy. **A dead beacon is indistinguishable from zero errors**, and
 * `reportClientErrors` has three fail-soft paths that each end in a
 * `console.warn` to a log that retains an hour and drains nowhere
 * (AGL-1799). Error Reporting would show zero errors; the policy would stay
 * silent; both readings look exactly like a clean launch.
 *
 * ## Why this shape and not a metric-absence policy
 *
 * AGL-1923 proposed a log-based metric plus `conditionAbsent`. This is the
 * same guarantee with two properties that one lacks. It is PROVABLE — the
 * verdict is graded synchronously against the write's own status, so the
 * degraded branch can be induced and observed rather than waited out over an
 * absence window. And it needs nothing new to run it: the uptime probe is
 * what winds the dead-man's switch, so there is no cron that can itself stop
 * without anyone noticing (which would only move the problem one layer out).
 *
 * ## It must be able to go GREEN
 *
 * The condition is an EVENT, not a state. A failed write degrades; the next
 * successful write clears it, within one probe TTL — nothing latches and
 * there is no retention window to age out of. That is the AGL-1843 rule
 * applied before the fact: the clearing event is named, and it is "the next
 * heartbeat that reaches Cloud Logging". The durable marker AGL-2713 added is
 * evidence of a LANDING, never of a failure, so it can only ever shorten the
 * red — a stale one forgives nothing.
 *
 * Pure on purpose, like its siblings: the route writes, this decides, the
 * spec exercises every branch without a network.
 */
export interface BeaconCheck extends HealthCheck {
  /**
   * The log id the heartbeat targets, so the body names what to query during
   * an incident rather than making someone go and find it.
   */
  logId: string
  /** Which deployment's credential was exercised — console and tenant differ. */
  service: string
  /**
   * How many heartbeat writes this probe attempted. Two means the first one
   * missed, which is a fact a green row must still carry: a credential that
   * needs a second attempt every time is on its way to failing outright.
   */
  attempts: number
  /**
   * Minutes since a heartbeat last durably landed, or null when the answer
   * could not be established — which includes "none ever has". Null is what
   * makes a missed heartbeat unforgivable, so the two cases fold safely.
   */
  minutesSinceHeartbeat: number | null
  /** How long a missed heartbeat is tolerated before this door reds. */
  graceMinutes: number
}

/**
 * Codes that mean the heartbeat got no ANSWER, as opposed to a refusal
 * (AGL-2713).
 *
 * The distinction is the whole of the tolerance below, so it is named once
 * and asserted directly rather than being spelled inline at the branch.
 *
 * - `credential-unavailable` — the admin app is configured and its credential
 *   simply did not mint a token on this attempt. On a cold lambda that is the
 *   first outbound TLS of the instance's life, and it is the measured shape of
 *   both 2026-09-09 blips.
 * - `transport-*` — the Logging write never came back inside its 4s deadline,
 *   or the fetch layer failed. Same class: nothing was decided.
 *
 * Everything else is a DECISION and must never be tolerated. `http-401` and
 * `http-403` are a lost `logging.logEntries.create` grant, `http-429` is
 * quota, and `no-credential` is a deployment whose `FIREBASE_*` env is absent
 * — every one of them permanent until a person fixes it, and every one of
 * them a state in which browser errors are being collected by nothing. So is
 * `heartbeat-unavailable`, which means a writer documented never to throw
 * threw.
 */
export function isTransientBeaconCode(code: string | undefined): boolean {
  return code === 'credential-unavailable' || (code ?? '').startsWith('transport-')
}

/**
 * How a missed heartbeat is graded (AGL-2713).
 *
 * `landedAtMs` is the durable, cross-instance fact — the last time ANY
 * instance of this deployment put an entry in the log. It has to be durable:
 * the probe memo dies with the lambda, so an in-process counter is at one on
 * every cold start and would forgive nothing at all on the one shape this
 * exists for.
 */
export interface BeaconTolerance {
  /** Heartbeat writes this probe made. Defaults to the single-attempt shape. */
  attempts?: number
  /** When a heartbeat last durably landed; null when that cannot be shown. */
  landedAtMs?: number | null
  /** How long a miss is forgiven after the last landing. Zero forgives none. */
  graceMs?: number
  now?: number
}

/**
 * ## Tolerating ONE miss without becoming a door that cannot red (AGL-2713)
 *
 * `/api/health/error-beacon` on the console answered `503 no-credential` twice
 * on 2026-09-09 — 15:12 and 17:22 UTC, each shortly after new capacity from
 * the 15:08 deploy, each self-clearing within minutes, with the beacon code
 * path changed by one comment line since the previous release. Between them
 * they took the 15-minute uptime workflow red and opened four GCP alert
 * events, on a monitor whose entire value is that somebody believes it.
 *
 * The tolerance is deliberately NOT "forgive a failure". It is three
 * conditions that must all hold, and each one is what keeps the door able to
 * go red:
 *
 *  1. the code says nothing was decided ({@link isTransientBeaconCode});
 *  2. a heartbeat is PROVEN to have landed within `graceMs` — proof being a
 *     durable marker a successful write left behind, so a deployment whose
 *     credential never worked has nothing to forgive with and reds on its
 *     first probe;
 *  3. that proof is not from the future, because a clock that ran backwards
 *     must not mint an unbounded grace.
 *
 * Absence of proof reds. A marker store that cannot be read reds. That is the
 * same rule the `*-unavailable` arms of every sibling grader apply, pointed at
 * the evidence for calm rather than at the evidence for alarm.
 */
export function beaconHealth(
  write: { ok: boolean; code?: string } | null,
  logId: string,
  service: string,
  ms: number,
  tolerance: BeaconTolerance = {},
): BeaconCheck {
  const {
    attempts = 1,
    landedAtMs = null,
    graceMs = 0,
    now = Date.now(),
  } = tolerance
  const sinceLanded = landedAtMs === null ? null : now - landedAtMs
  const base = {
    ms,
    logId,
    service,
    attempts,
    minutesSinceHeartbeat:
      sinceLanded === null
        ? null
        : Math.max(0, Math.round((sinceLanded / 60_000) * 10) / 10),
    graceMinutes: Math.round(graceMs / 60_000),
  }
  // A null result is degraded by contract, the same rule `signupsHealth` and
  // `rateLimitsHealth` follow: an alarm that cannot see the thing it watches
  // must not report calm. Here it is stronger than a convention — "we could
  // not determine whether the beacon works" IS the AGL-1923 condition.
  if (write === null) {
    return { ...base, ok: false, code: 'heartbeat-unavailable' }
  }
  if (write.ok) return { ...base, ok: true }
  const code = write.code ?? 'heartbeat-failed'
  if (
    isTransientBeaconCode(code) &&
    sinceLanded !== null &&
    sinceLanded >= 0 &&
    sinceLanded <= graceMs
  ) {
    // Green, and saying so out loud. A tolerance nobody can see on the board
    // is indistinguishable from a door that was widened until it stopped
    // reporting, which is the failure this whole change had to avoid being.
    return { ...base, ok: true, code: 'heartbeat-missed' }
  }
  return { ...base, ok: false, code }
}

/**
 * A tenant page render, reduced to a health verdict (AGL-2486).
 *
 * ## The gap this closes
 *
 * `marketing-home` (`aglyn.com/`) and `customer-site` (`demo.aglyn.app/`) are
 * the only two external checks that watched a REAL PAGE rather than a health
 * endpoint. Both sat at 0% from 2026-08-21, because bot protection answered
 * Google's checkers with a 429 checkpoint. The health-path firewall bypass
 * that recovered `tenant-health` and `beacon-heartbeat tenant` cannot reach
 * them: they fetch `/`, not `/api/health/*`.
 *
 * The alternative was allowlisting Google's 54 checker IPs — rejected because
 * an IP-valued bypass rule is one the drift checker cannot meaningfully
 * assert, and Google rotates the list. So the render moves to where the
 * bypass already is: an endpoint under `/api/health` that renders the page
 * server-side and grades the result.
 *
 * ## Why this is not "200 because the route exists"
 *
 * The caller runs the SAME loader the catch-all page route runs, against the
 * SAME host, and this grades what came back. A page that resolves no host,
 * 404s, redirects away, or composes an EMPTY node tree is a failure — and
 * those are the shapes an outage actually takes. A canary that cannot go red
 * for a broken page is worse than the dark check it replaces, because it
 * reports a confidence it has not earned.
 *
 * ## What is deliberately NOT asserted
 *
 * Never a string from the page. The marker is STRUCTURAL — a host resolved
 * and a non-empty composed node tree. Asserting copy would page whoever is
 * on call for an ordinary content edit, and this endpoint is public, so
 * customer content must not appear in its body either. `nodeCount` is a
 * count, which is enough to tell "rendered nothing" from "rendered" without
 * disclosing what was rendered.
 */
export type RenderOutcome =
  /** The loader returned props. `nodeCount` is the composed node total. */
  | { kind: 'rendered'; hostResolved: boolean; nodeCount: number }
  /** The loader chose the not-found branch. */
  | { kind: 'not-found' }
  /** The loader chose to redirect — a home page should never do this. */
  | { kind: 'redirect' }
  /** The loader threw, or could not be reached at all. */
  | { kind: 'unavailable' }
  /**
   * No target host is configured. A failure on purpose: "we are watching
   * nothing" must never read the same as "the page is fine".
   */
  | { kind: 'not-configured' }

export interface RenderCheck extends HealthCheck {
  /**
   * Composed nodes the page produced. A COUNT, never the nodes: this endpoint
   * is public and the nodes are the customer's page. Zero is the failure.
   */
  nodeCount: number
  /**
   * Which tenant host was rendered — a CONFIGURED host, never one derived
   * from the request, so no caller can choose what we render. Empty string
   * when nothing is configured.
   */
  host: string
}

export function renderHealth(
  outcome: RenderOutcome,
  host: string,
  ms: number,
): RenderCheck {
  const base = { ms, host }
  switch (outcome.kind) {
    case 'rendered':
      // Both halves are load-bearing. A host that resolved but composed
      // nothing is a blank page served with a 200 — the exact outage a
      // reachability ping calls healthy.
      if (!outcome.hostResolved) {
        return { ...base, ok: false, code: 'host-unresolved', nodeCount: outcome.nodeCount }
      }
      if (outcome.nodeCount <= 0) {
        return { ...base, ok: false, code: 'rendered-empty', nodeCount: 0 }
      }
      return { ...base, ok: true, nodeCount: outcome.nodeCount }
    case 'not-found':
      return { ...base, ok: false, code: 'not-found', nodeCount: 0 }
    case 'redirect':
      return { ...base, ok: false, code: 'redirected', nodeCount: 0 }
    case 'not-configured':
      return { ...base, ok: false, code: 'not-configured', nodeCount: 0 }
    case 'unavailable':
    default:
      // Same rule as `beaconHealth`: "we could not determine whether the page
      // renders" is a failure, never calm.
      return { ...base, ok: false, code: 'render-unavailable', nodeCount: 0 }
  }
}

/**
 * Billing webhook delivery, reduced to a health verdict (AGL-1924).
 *
 * ## The gap this closes
 *
 * Of the alert policies in `aglyn-main`, none watched billing. Sept 1 opens to
 * PAYING customers, and the billing path is the one place where a failure
 * nobody notices converts directly into lost revenue and a support incident
 * per affected customer. The webhook has a documented history of failing
 * exactly that way: AGL-1551 (every delivery rejected `400 Invalid signature`
 * for a week, behind a green "Active" badge), AGL-1560 (a secret roll 400ing
 * roughly half of deliveries), AGL-1552 (the replay window making every retry
 * unreceivable), AGL-1798 (`charge.refunded` never subscribed). Each is a
 * total or near-total failure of the billing event path, and not one of them
 * would have paged anyone.
 *
 * ## Why the denominator has to come from Stripe
 *
 * `stripeEvents` alone cannot answer this. `route.ts` returns 400 BEFORE
 * claiming the idempotency document, so a rejected delivery writes nothing —
 * an empty collection reads identically whether nothing happened or
 * everything was refused. That is precisely how the 2026-08-14 checklist tick
 * came out green while AGL-1551 was live. Stripe supplies what it TRIED to
 * deliver; we supply what we processed; the gap is the failure.
 *
 * ## Why this cannot false-page on a quiet night
 *
 * The verdict never keys on the ABSENCE of events. At beta volume a night
 * with zero deliveries is legitimate, and a naive freshness rule would page
 * on it — the AGL-1843 mistake in a new costume. `undelivered` is a count of
 * deliveries Stripe attempted AND failed, so a quiet window scores zero and
 * reads healthy for the right reason. `emitted` and `processed` are carried
 * for the human reading the incident and are DELIBERATELY not inputs to the
 * verdict: no floor for them exists yet, and inventing one before the beta
 * produces a baseline would be a threshold nobody could defend.
 *
 * ## Division of labour with the AGL-1906 audit
 *
 * `tools/scripts/lib/stripe-webhook-health.mjs` asserts the endpoint's full
 * subscribed-event list against `WEBHOOK_EVENTS`. That list is deliberately
 * NOT duplicated here — a second copy is the exact failure its own comment
 * warns about, and a subscription set is config that changes on deploys, not
 * a thing that changes minute to minute. This watches the two facts that DO
 * move continuously: whether the destination is still enabled, and whether
 * deliveries are landing.
 *
 * ## It must be able to go GREEN
 *
 * Everything here is a trailing window over live Stripe state. A destination
 * re-enabled, or a fixed handler whose retries then succeed, reads healthy on
 * the next probe. There is no marker to age out and nothing to latch
 * (AGL-1843): the clearing event is "a window with no failed deliveries and
 * an enabled endpoint".
 *
 * Pure on purpose, like its siblings: the route fetches, this decides, the
 * spec exercises every branch without a network.
 */
export interface BillingWebhookFacts {
  /** Our production destination, as Stripe currently holds it. */
  endpointStatus: 'enabled' | 'disabled' | 'missing'
  /** Events Stripe attempted and failed to deliver inside the window. */
  undelivered: number
  /** Events Stripe emitted inside the window. Reported, never a verdict input. */
  emitted: number
  /**
   * Events our handler claimed inside the window. Reported, never a verdict
   * input — and null when the Firestore arm could not run, which does NOT on
   * its own make the check red: Stripe already answered the question that
   * matters.
   */
  processed: number | null
  /**
   * Deliveries that answered 200 and moved NOTHING inside the window
   * (AGL-1954) — a required event type that produced neither a committed
   * effect nor a named deliberate skip. See `webhook-delivery.ts` for why
   * that is a defect by construction and a legitimate no-op is not one.
   *
   * Null when the Firestore arm could not run, and null is NOT red on its
   * own: Stripe already answered the question that matters, and a health
   * check that reds on its own read failure trains people to ignore it.
   */
  inert: number | null
  /**
   * Deliveries that only landed on a RETRY inside the window (AGL-2039).
   *
   * The arm every other count here is structurally blind to.
   * `undelivered` comes from `delivery_success=false`, which is a TERMINAL
   * filter over EVENTS: an event that 400s three times and then succeeds
   * reads back clean and is indistinguishable from one that succeeded
   * immediately. The Stripe Dashboard scores delivery ATTEMPTS and counted
   * all three — which is why AGL-1906 read 0% against the Dashboard's 30% and
   * both figures were correct. The three attempts it could not see were
   * AGL-1551.
   *
   * The webhook stamps `retriedAtMs` when the distance from `event.created`
   * to its own claim exceeds `RETRY_LAG_SECONDS`, so this is an aggregation
   * over a marker field rather than a scan of every claim in the window.
   *
   * Null when the Firestore arm could not run, and null is NOT red on its
   * own — same rule as `processed` and `inert`.
   */
  retried: number | null
  /**
   * Required event types the destination is NOT subscribed to (AGL-1948 /
   * AGL-1798). Empty is the healthy answer; null means the endpoint did not
   * report its subscriptions and the coverage question is unanswered.
   */
  unsubscribedEvents: readonly string[] | null
  /**
   * The CONNECT destination, as Stripe currently holds it (AGL-1948).
   *
   * A SECOND destination, and the platform one being perfectly healthy says
   * nothing about it: connected-account events are delivered only to a
   * destination created with `connect: true`, so its absence is invisible to
   * every count above. AGL-2122 found exactly that — `account.updated`
   * handled in two plugins, and no destination that could ever deliver it,
   * so every merchant's `stripeChargesEnabled` rotted silently.
   *
   * Null when the endpoint census itself could not be taken.
   */
  connectEndpoint: 'enabled' | 'disabled' | 'missing' | null
  /**
   * Required Connect events the Connect destination is NOT subscribed to.
   * Empty is healthy; null means there was no destination to ask, or it did
   * not state its subscriptions.
   */
  unsubscribedConnectEvents: readonly string[] | null
}

export interface BillingWebhookCheck extends HealthCheck {
  endpointStatus: BillingWebhookFacts['endpointStatus'] | null
  undelivered: number | null
  emitted: number | null
  processed: number | null
  inert: number | null
  retried: number | null
  unsubscribedEvents: readonly string[] | null
  connectEndpoint: BillingWebhookFacts['connectEndpoint'] | null
  unsubscribedConnectEvents: readonly string[] | null
  /** The trailing window the counts cover, so the body is self-describing. */
  windowMinutes: number
}

/**
 * Trailing window the delivery counts cover.
 *
 * Bounded from below by the alert path, not by taste, exactly like
 * `RATE_LIMIT_DEGRADED_WINDOW_MINUTES`: the probe memoizes for 5 minutes, the
 * uptime check runs every 5, and the policy wants ~10 minutes of sustained
 * failure before it emails — so a window under ~20 minutes can go red and
 * green again before anyone is told. Bounded from ABOVE by Stripe's retry
 * schedule: an event that fails and then succeeds on retry stops counting, so
 * a window much longer than an hour would hold transient blips red past their
 * own recovery.
 */
export const WEBHOOK_FAILURE_WINDOW_MINUTES = 60

/**
 * Failed deliveries tolerated in the window.
 *
 * Zero, and unlike the signup alarm there is no organic baseline to clear: a
 * healthy account produces exactly zero, and one is already the statement
 * "Stripe tried to tell us something about money and could not". Stripe
 * retries on its own, so a failure visible here is not one unlucky packet.
 */
export const MAX_FAILED_DELIVERIES_PER_WINDOW = 0

/**
 * How long a new event can sit on Stripe's undelivered list before it can
 * count at all (AGL-4133).
 *
 * `delivery_success=false` returns events "still pending" as well as events
 * that failed, so every event starts its life on that list. This is the time
 * a first attempt gets to land, because a probe memoized for minutes must not
 * hold that instant as a red.
 */
export const WEBHOOK_EVENT_IN_FLIGHT_MS = 2 * 60_000

/**
 * How long a clean claim outranks Stripe's undelivered list (AGL-4133).
 *
 * The list lags the deliveries. On 2026-11-03 one new subscription produced
 * seven events, all seven answered 200 on the first attempt inside five
 * seconds, and Stripe went on listing one of them with `pending_webhooks: 1`
 * for about eight minutes before it cleared with no second POST. That read
 * `deliveries-failing` on a window with no failure in it.
 *
 * A claim says the handler STARTED, though, and a function killed mid-dispatch
 * leaves one behind, so it cannot vouch forever. Eight minutes is a lag; half
 * an hour is a delivery Stripe never got an answer to, and past this the list
 * is believed again.
 */
export const WEBHOOK_CLAIM_VOUCHES_FOR_MS = 30 * 60_000

/**
 * How many events on Stripe's `delivery_success=false` list really went
 * undelivered (AGL-4133).
 *
 * `claimed` is the events our handler took and did not fail on. Every real
 * failure stays out of it by construction: a rejected delivery returns 400
 * before it claims, an early throw deletes its claim, and a half-applied
 * dispatch holds its claim with `failedAfterEffects` set. An event with no
 * `created` counts, because an unreadable fact must not read as calm.
 */
export function countUndeliveredEvents(
  listed: ReadonlyArray<{ id?: string; created?: number }>,
  claimed: ReadonlySet<string>,
  nowMs: number,
): number {
  return listed.filter((event) => {
    const ageMs = nowMs - (event.created ?? 0) * 1000
    if (ageMs < WEBHOOK_EVENT_IN_FLIGHT_MS) return false
    const vouched = ageMs < WEBHOOK_CLAIM_VOUCHES_FOR_MS && claimed.has(String(event.id))
    return !vouched
  }).length
}

/**
 * Inert deliveries tolerated in the window (AGL-1954).
 *
 * Zero — and unlike `processed`, the count this check reports but refuses to
 * gate on because no defensible floor exists before the beta produces a
 * baseline, this one's floor follows from the definition. A delivery is
 * counted inert only when a required event type produced neither a committed
 * effect nor a NAMED deliberate skip (`classifyWebhookDelivery`). No
 * legitimate traffic pattern generates one: a tenant shopper's subscription,
 * a marketplace refund, a `won` dispute nobody claimed all name their reason
 * and classify as `ignored`. So any at all is the statement "Stripe told us
 * about money and nothing here moved" — the same "any at all" rule the
 * rate-limiter degradation markers use (AGL-1679).
 */
export const MAX_INERT_DELIVERIES_PER_WINDOW = 0

/**
 * Retried deliveries tolerated in the window (AGL-2039).
 *
 * Zero, and the reasoning is `MAX_FAILED_DELIVERIES_PER_WINDOW`'s: a delivery
 * counted here is one whose FIRST attempt did not get through, which is a
 * failed attempt that happened, not a statistical wobble. The healthy band
 * measured against the live account is 1.0–3.7 seconds against a 120-second
 * bar, so nothing organic sits anywhere near it.
 *
 * Cheap to be wrong in the safe direction, because this cannot latch: the
 * window is trailing and the marker is on the event's own claim, so a single
 * blip reds for at most one window and then clears itself — an event, not a
 * condition (the AGL-1843 rule). It is a parameter rather than a literal so
 * that if beta traffic turns out to produce organic retries, the knob is one
 * argument and not a rewrite.
 */
export const MAX_RETRIED_DELIVERIES_PER_WINDOW = 0

export function billingWebhookHealth(
  facts: BillingWebhookFacts | null,
  ms: number,
  windowMinutes: number = WEBHOOK_FAILURE_WINDOW_MINUTES,
  threshold: number = MAX_FAILED_DELIVERIES_PER_WINDOW,
  inertThreshold: number = MAX_INERT_DELIVERIES_PER_WINDOW,
  retriedThreshold: number = MAX_RETRIED_DELIVERIES_PER_WINDOW,
): BillingWebhookCheck {
  // A null census is degraded, the same rule `signupsHealth` and
  // `rateLimitsHealth` follow: an alarm that cannot see the thing it watches
  // must not report calm. Here it is also the AGL-1906 lesson — `unknown` was
  // read as `healthy` on 2026-08-14 and the endpoint was 400ing every
  // delivery at the time.
  if (facts === null) {
    return {
      ok: false,
      ms,
      code: 'stripe-unavailable',
      endpointStatus: null,
      undelivered: null,
      emitted: null,
      processed: null,
      inert: null,
      retried: null,
      unsubscribedEvents: null,
      connectEndpoint: null,
      unsubscribedConnectEvents: null,
      windowMinutes,
    }
  }

  const base = {
    ms,
    endpointStatus: facts.endpointStatus,
    undelivered: facts.undelivered,
    emitted: facts.emitted,
    processed: facts.processed,
    inert: facts.inert,
    retried: facts.retried,
    unsubscribedEvents: facts.unsubscribedEvents,
    connectEndpoint: facts.connectEndpoint,
    unsubscribedConnectEvents: facts.unsubscribedConnectEvents,
    windowMinutes,
  }

  // Order matters: a missing or disabled destination explains any delivery
  // count that follows, and is the more actionable statement. An endpoint
  // deleted or switched off in the dashboard is TOTAL silent failure — Stripe
  // stops attempting, so `undelivered` would read zero and a delivery-only
  // rule would call it healthy.
  if (facts.endpointStatus === 'missing') {
    return { ...base, ok: false, code: 'endpoint-missing' }
  }
  if (facts.endpointStatus === 'disabled') {
    return { ...base, ok: false, code: 'endpoint-disabled' }
  }
  // A required event the destination does not carry (AGL-1948 / AGL-1798),
  // ABOVE the delivery counts because it explains a silence they cannot see.
  // An unsubscribed event produces no delivery to fail, no request to reject
  // and no inert handler either — Stripe simply stops sending, and every
  // count below reads a perfectly healthy zero for as long as it lasts. It
  // also outranks `deliveries-failing` on actionability: this one names the
  // exact event to re-add, and `npm run setup:stripe` fixes it in a minute.
  //
  // `null` — the endpoint did not state its subscriptions — is deliberately
  // NOT red. It is a question that went unanswered, not an answer, and the
  // check already has `stripe-unavailable` for a census it could not take.
  if (facts.unsubscribedEvents && facts.unsubscribedEvents.length > 0) {
    return { ...base, ok: false, code: 'events-unsubscribed' }
  }
  if (facts.undelivered > threshold) {
    return { ...base, ok: false, code: 'deliveries-failing' }
  }
  // THE 200-THAT-DID-NOTHING (AGL-1954), and it is LAST on purpose: every
  // code above explains why a handler would have had nothing to do, so
  // reporting inertness over one of them would name the symptom instead of
  // the cause. Reached only when Stripe holds an enabled destination
  // subscribed to everything we asked for and delivered successfully — at
  // which point "a delivery moved nothing" has no innocent explanation left.
  if (facts.inert !== null && facts.inert > inertThreshold) {
    return { ...base, ok: false, code: 'handlers-inert' }
  }
  /*==========================================
   * THE ATTEMPTS NOTHING ELSE HERE CAN COUNT (AGL-2039).
   *
   * `undelivered` above is `delivery_success=false`, a TERMINAL-state filter
   * over EVENTS. An event that 400s three times and then succeeds on the
   * fourth reads back `true`, so it is zero there and zero in `emitted`,
   * `processed` and `inert` too — the handler DID eventually run. Every
   * number on this check reports a healthy window while three real delivery
   * attempts failed. That is not a hypothetical: it is the exact reading
   * AGL-1906 produced, 0.00% against the Stripe Dashboard's 30%, and the
   * three attempts the Dashboard was counting were AGL-1551's.
   *
   * BELOW `deliveries-failing` because an event failing every attempt
   * explains an event that needed several, and below `handlers-inert`
   * because a delivery that landed late and then moved nothing is worse than
   * one that landed late and worked. ABOVE the Connect codes because this is
   * this hour's revenue path and those are a slower rot.
   *
   * Null is not red: the marker is ours, so an unread Firestore is an
   * unanswered question, and `stripe-unavailable` already covers a census we
   * could not take.
   *=========================================*/
  if (facts.retried !== null && facts.retried > retriedThreshold) {
    return { ...base, ok: false, code: 'deliveries-retried' }
  }
  /*==========================================
   * THE CONNECT DESTINATION (AGL-1948, closing AGL-2122's blind spot).
   *
   * A SECOND destination, and every code above is about the first one. The
   * platform destination can be enabled, fully subscribed, delivering and
   * acting — the whole check green — while connected-account events reach
   * nothing at all, because they are delivered only to a destination created
   * with `connect: true`. AGL-2122 measured exactly that against the live
   * account on 2026-08-18: one destination, correct URL, all ten events, and
   * no Connect destination in existence. `account.updated` was handled in two
   * plugins and could never be delivered, so `syncConnectAccountStatus` never
   * ran and every merchant's charge-eligibility flag rotted where it stood.
   *
   * LAST on purpose, and for a different reason than `handlers-inert` above:
   * not because the codes above explain it, but because they do not. It is an
   * independent destination whose failure is slower — merchant readiness
   * drifting out of date — while everything above is this hour's revenue. The
   * facts ride in the body either way, so the staff board shows the Connect
   * state even when a louder code takes the headline; only the single `code`
   * is exclusive.
   *
   * `missing` IS red. Before AGL-2122 that would have been wrong, because
   * nothing created the destination and a permanently-red check teaches
   * people to ignore the board. Now that setup-stripe creates it, its absence
   * is a real regression with a one-line remedy.
   *=========================================*/
  if (facts.connectEndpoint === 'missing') {
    return { ...base, ok: false, code: 'connect-endpoint-missing' }
  }
  if (facts.connectEndpoint === 'disabled') {
    return { ...base, ok: false, code: 'connect-endpoint-disabled' }
  }
  if (
    facts.unsubscribedConnectEvents &&
    facts.unsubscribedConnectEvents.length > 0
  ) {
    return { ...base, ok: false, code: 'connect-events-unsubscribed' }
  }
  return { ...base, ok: true }
}

/**
 * Is every interval we can SELL also an interval we can BILL? (AGL-1931)
 *
 * The metered item is what turns reported usage into money. It is attached
 * from an env-configured price id that is keyed by billing interval —
 * `STRIPE_PRICE_METERED` for monthly, `STRIPE_PRICE_METERED_YEARLY` for
 * annual — because Stripe forbids one subscription mixing
 * `recurring.interval`.
 *
 * When one of those ids is missing, `meteredPriceId(interval)` returns null
 * and every subscription-mutating path does the only safe thing: it attaches
 * nothing and carries on. Failing a checkout over it would be worse. But the
 * result is a subscription that accrues usage against a meter and carries no
 * item to bill it, and NOTHING about that is visible — the plan is right, the
 * entitlements are right, the invoice looks right, and the only trace is
 * revenue that never arrives.
 *
 * That is the defect shape this check exists to end. The absence of a price
 * was indistinguishable from "correctly no overage", so it hid behind a
 * `console.warn` on a server log nobody reads. Here it is a 503 on the same
 * probe the uptime check and alert email already watch.
 *
 * ## Why ASYMMETRY is the loudest code
 *
 * One interval configured and the other not means one cohort of customers is
 * billed for overage and the other silently is not — off the same meter, on
 * the same plans, with no screen anywhere showing the difference. It cannot
 * be a deliberate state: there is no product reason to meter monthly
 * subscribers and exempt annual ones.
 *
 * ## Why BOTH missing is still red, but only with Stripe configured
 *
 * Both unset with no `STRIPE_SECRET_KEY` is simply an unprovisioned
 * deployment — local dev, a fresh preview — where no money is at stake and
 * going red would train everyone to ignore this check. That is the exact
 * reasoning the checkout and subscription routes already apply to their
 * warning, and it is preserved here.
 *
 * But both unset while Stripe IS configured is a deployment that can take
 * money and cannot bill a single unit of overage on ANY interval. That is
 * the same revenue loss, merely total instead of partial, and the earlier
 * code treated it as calm because it only ever compared the two ids to each
 * other. Comparing them to Stripe's presence instead is what closes it.
 */
export interface MeteredPricingFacts {
  /** Whether this deployment holds a Stripe secret key at all. */
  stripeConfigured: boolean
  /** `STRIPE_PRICE_METERED` — the monthly metered price — is set. */
  monthly: boolean
  /** `STRIPE_PRICE_METERED_YEARLY` — the annual metered price — is set. */
  yearly: boolean
}

export interface MeteredPricingCheck extends HealthCheck {
  stripeConfigured: boolean
  monthly: boolean
  yearly: boolean
  /**
   * The interval that would accrue unbilled usage, named so the body says
   * which cohort is affected without anyone re-deriving it from two booleans.
   */
  unbilledInterval: 'month' | 'year' | 'both' | null
}

export function meteredPricingHealth(
  facts: MeteredPricingFacts,
  ms: number,
): MeteredPricingCheck {
  const base = {
    ms,
    stripeConfigured: facts.stripeConfigured,
    monthly: facts.monthly,
    yearly: facts.yearly,
  }

  // Unprovisioned: no Stripe, no money, no alarm.
  if (!facts.stripeConfigured) {
    return { ...base, ok: true, code: 'stripe-unconfigured', unbilledInterval: null }
  }
  if (facts.monthly && facts.yearly) {
    return { ...base, ok: true, unbilledInterval: null }
  }
  if (!facts.monthly && !facts.yearly) {
    return { ...base, ok: false, code: 'metered-price-missing', unbilledInterval: 'both' }
  }
  // Exactly one. The AGL-1931 shape.
  return {
    ...base,
    ok: false,
    code: 'metered-price-asymmetric',
    unbilledInterval: facts.yearly ? 'month' : 'year',
  }
}

/*==========================================
 * SCHEDULED JOBS, WATCHED BY ABSENCE (AGL-1955).
 *
 * ## The failure this exists for
 *
 * `Cloud Scheduler job run failed (aglyn-main)` is a log-match on
 * `resource.type="cloud_scheduler_job" AND severity >= ERROR`, and the
 * `scheduled-crons.yml` workflow goes red on a non-200. Both of those are
 * triggered BY A RUN. A job that is deleted, paused, or whose `- cron:` line
 * is edited away produces no attempt, therefore no error entry, therefore no
 * red workflow, therefore nothing. Quiet reads as healthy — the same shape
 * AGL-1923 closed for the error beacon, one subsystem over.
 *
 * What is downstream of these jobs is not cosmetic: `report-usage` is the
 * only writer that meters a closed month into Stripe, `run-erasures` is the
 * GDPR deletion runner, `audit-archive` moves and then DELETES audit rows,
 * and `plugin-jobs-beat` is the only thing that makes scheduled publishing
 * and booking-hold expiry happen at all. A silently unscheduled job means
 * customers are not billed, or data is not reaped, behind a green board.
 *
 * ## The two properties that make this work
 *
 * **It does not need the job to be alive to fire.** That is the whole bug.
 * The verdict is computed by the READER — `/api/health/crons`, wound by the
 * uptime probe and by any staff member opening the Health page — against
 * marks the jobs left behind. Nothing here is on a schedule that could
 * itself stop; that would only move the problem one layer out, which is the
 * AGL-1923 argument for a graded switch over a `conditionAbsent` policy.
 *
 * **It cannot false-alarm on a legitimately idle period.** The mark is
 * stamped by the INVOCATION, not by the work: a `finish-domain-attachments`
 * run with no pending host still beats, and a quiet week for
 * `reap-plugin-artifacts` still beats. And the expected time is computed
 * from the job's own cron expression rather than from a fixed interval, so
 * `usage-email` — hourly, but only on the 1st and 2nd of the month — is
 * green for the twenty-nine days it is deliberately not running. A fixed
 * "expect one every hour" rule would have paged on the 3rd, every month.
 *
 * ## Why an output age rule was not enough on its own
 *
 * AGL-1843's `exportsHealth` watches the daily export by the age of what it
 * PRODUCES, and that is the better rule where an output exists — it catches
 * "ran and failed" as well as "never ran". Most of these jobs have no such
 * output. `backfill-scope` is detect-only and deliberately writes nothing.
 * `usage-alerts` produces a notification only when somebody is over budget.
 * `reap-plugin-artifacts` deletes nothing in a normal week. For those, the
 * only honest thing whose age moves on every run is a mark the run itself
 * leaves — so that is what this reads. `exportsHealth` stays where it is:
 * the two are complementary, and `firestore-export` is watched by both.
 *
 * ## It must be able to go GREEN
 *
 * Nothing latches. A job that missed a fire and then runs again stamps a
 * fresh mark and reads healthy on the next probe — the AGL-1843 rule, whose
 * clearing event here is named and is "the next invocation of that job".
 *=========================================*/

/** Where the marks live. One document per job id, written by the job. */
export const CRON_BEAT_COLLECTION = 'platformCronBeats'

/**
 * The document that records when this deployment STARTED watching.
 *
 * Without it a job that has never reported cannot be told apart from a job
 * that has stopped reporting, and every board would come up red on the day
 * the feature deploys — for `usage-email`, red until the 1st of the next
 * month. The rule this enables is stated once, in `cronJobsHealth`: a job
 * with no mark is only silent once a scheduled fire time has passed SINCE
 * we started watching.
 *
 * Not a reserved id: Firestore reserves `__.*__`, and this is a plain slug
 * that no job id can collide with (job ids never contain the word `watch`,
 * and the wiring spec asserts the inventory's ids against the workflow).
 */
export const CRON_BEAT_WATCH_DOC = 'watch-window'

/**
 * Where a degraded verdict is recorded, so a red window survives it.
 *
 * The response body names the late job, but only to whoever is holding it,
 * and the uptime probe reads the status and discards the body. Vercel's
 * runtime log keeps a `console.error` for about an hour, and the Cloud
 * Logging drain deliberately does not forward one — `isServerErrorEntry`
 * drops `level: 'error'`, because that is every fail-soft line the beacons
 * write and forwarding it is what a self-feeding bill is made of. So the
 * only sink that outlives the window is the one the endpoint already holds
 * a handle to.
 *
 * Written by the READER, like the verdict itself. One document, replaced on
 * each degraded probe, holding the failing rows and when the window opened.
 * Same collision argument as the watch document: a plain slug, and no job id
 * contains `degraded`.
 */
export const CRON_BEAT_DEGRADED_DOC = 'last-degraded'

/**
 * Every job's latest mark in one document, `{ beats: { [jobId]: atMs } }`.
 *
 * The reader's fast path (AGL-2946). Listing the collection costs one read per
 * job on every uncached probe — ~23 reads, several hundred times a day, on a
 * project that pays for reads past the free tier — to answer a question this
 * one document answers.
 *
 * A COPY, never the authority. `writeCronBeat` writes it second, so a job
 * whose own mark landed can still be missing or stale here, and the reader
 * confirms any job this document calls late against that job's own mark
 * before reporting it. Stale costs a read; it never costs a false red.
 *
 * Same collision argument as the other two: a plain slug no job id equals.
 */
export const CRON_BEAT_SUMMARY_DOC = 'summary'

/** The reserved documents in `CRON_BEAT_COLLECTION` that are not job marks. */
export const CRON_BEAT_RESERVED_DOCS: ReadonlySet<string> = new Set([
  CRON_BEAT_WATCH_DOC,
  CRON_BEAT_DEGRADED_DOC,
  CRON_BEAT_SUMMARY_DOC,
])

/**
 * How long a gap may be before the next degraded probe counts as a NEW
 * window rather than a continuation of the one on file.
 *
 * Three probe TTLs. Long enough that an instance answering intermittently
 * does not split one outage into a dozen, short enough that yesterday's
 * window is never mistaken for today's. The comparison is against the
 * failing set as well, so a different set always opens a new window.
 */
export const CRON_DEGRADED_WINDOW_CONTINUITY_MS = 15 * 60_000

/** Who fires the job. The two are operated, and fail, differently. */
export type CronRunner = 'github-actions' | 'cloud-scheduler'

export interface ScheduledJob {
  /** Stable id. The Firestore document id, and the health check's name. */
  id: string
  label: string
  /**
   * Five-field cron, UTC. The SAME string the scheduler holds — the wiring
   * spec asserts each one against its runner's source of truth
   * (`.github/workflows/scheduled-crons.yml` for `github-actions`,
   * `cloud/functions/src/index.ts` for `cloud-scheduler`), so an edit there
   * that is not made here fails the build rather than quietly changing what
   * "on time" means.
   */
  cron: string
  runner: CronRunner
  /** What the scheduler actually invokes, for the operator reading a red row. */
  target: string
  /**
   * How late a run may be before the row goes red.
   *
   * Generous on purpose, and the generosity is not padding. GitHub only runs
   * scheduled workflows from the default branch and delays them under load —
   * routinely by minutes, occasionally by an hour. The question this check
   * answers is "is this job still scheduled at all", not "did it start on the
   * second"; a grace that reds on ordinary lateness is alert fatigue, and an
   * alert people learn to ignore is the failure this issue is about wearing
   * a different hat.
   *
   * SO THE GRACE IS A PROPERTY OF THE RUNNER, not of the job (AGL-1617). The
   * ninety minutes the two frequent sweeps used to carry was GitHub's drift
   * budget, and it was bought with detection: on a fifteen-minute schedule it
   * takes SIX consecutive missed fires before anything is said. Moving those
   * two onto Cloud Scheduler — which is punctual, as `plugin-jobs-beat` has
   * been demonstrating at `every 1 minutes` in the same payload the whole
   * time — is what let the bar go back UP, to forty-five minutes and three
   * missed fires. That direction is the point: widening a grace to make a
   * monitor agree with a runner that drops 60% of its triggers is not a fix,
   * it is deciding not to look.
   *
   * IT IS A FLOOR, NOT THE EXACT BAR. `cronJobsHealth` compares the mark
   * against the last fire that is ALREADY this old, so where the threshold
   * lands depends on the clock's phase against the schedule: forty-five
   * minutes on a fifteen-minute cron reds somewhere between 45 and 60 minutes
   * of silence, six hours on a daily one between 6h and 30h. Quote the range,
   * not the number, when reasoning about how fast a dead job is found — and
   * never write a test that only holds at one phase.
   */
  graceMinutes: number
  /** What stops happening when this job stops. Rendered on the board. */
  drives: string
}

/**
 * THE INVENTORY.
 *
 * Five GitHub Actions schedules (`.github/workflows/scheduled-crons.yml`) —
 * the weekly jobs, for which hours of drift cost nothing — and the rows
 * driven by Cloud Scheduler out of
 * `cloud/functions/src/index.ts`: `pluginJobsBeat` and `consoleAiJobsBeat`
 * (every minute), the routes the `consoleFastCrons` job carries every
 * fifteen (AGL-1617), and one `consoleDailyCron` export per daily job.
 *
 * `scheduled-crons-wiring.spec.ts` holds BOTH runners against their source —
 * the workflow for the `github-actions` rows, the functions file for the
 * `cloud-scheduler` ones — in both directions. An inventory row for a job
 * nobody schedules and a scheduled job nobody watches are the same bug seen
 * from opposite ends, and both fail the build.
 *
 * `report-usage` appears TWICE and is two jobs, not one. The 02:00 run
 * rolls up the closed month and is the only run that ever reaches Stripe;
 * the 07:00 `?month=current` run writes the in-progress figure every usage
 * budget reads (AGL-2219). Either can stop without the other, and folding
 * them into one row would hide exactly that.
 */
/*
 * ⚠️ GRACE IS A PROPERTY OF THE RUNNER, not of the job.
 *
 * The five daily console jobs carried a SIX-HOUR grace because GitHub
 * Actions dispatches scheduled workflows on a best-effort basis and routinely
 * drifted by an hour or two. That grace bought tolerance and paid for it in
 * blindness: on 2026-08-27 GitHub dropped the whole day, and three of these
 * were thirty hours silent before anything said so.
 *
 * They run on Cloud Scheduler now, which has been punctual to the minute
 * since AGL-1617, and each function's own ceiling is 540 seconds. Ninety
 * minutes is therefore ten times the longest a healthy run can take and still
 * catches a dead job inside the working day, instead of most of a day later.
 */
export const SCHEDULED_JOBS: readonly ScheduledJob[] = [
  {
    id: 'report-usage',
    label: 'Metered usage rollup (closed month)',
    cron: '0 2 * * *',
    runner: 'cloud-scheduler',
    target: '/api/billing/report-usage',
    graceMinutes: 90,
    drives:
      'The only run that meters a closed month into Stripe. If it stops, customers are not billed for what they used.',
  },
  {
    id: 'audit-archive',
    label: 'Audit archive',
    cron: '0 3 * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/audit-archive',
    graceMinutes: 90,
    drives:
      'Moves adminAudit rows past the 90-day window into Storage and deletes them from Firestore. If it stops, the retention promise is not being kept.',
  },
  {
    id: 'run-erasures',
    label: 'GDPR erasure runner',
    cron: '0 4 * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/run-erasures',
    graceMinutes: 90,
    drives:
      'Executes accepted erasure requests. If it stops, personal data a customer asked us to delete is still here, and the clock on that request is still running.',
  },
  {
    id: 'report-usage-current',
    label: 'Metered usage rollup (current month)',
    cron: '0 7 * * *',
    runner: 'cloud-scheduler',
    target: '/api/billing/report-usage?month=current',
    graceMinutes: 90,
    drives:
      'Writes the in-progress month figure (AGL-2219). If it stops, every usage budget on the platform is structurally unable to fire and the Billing card stops totalling.',
  },
  {
    id: 'usage-alerts',
    label: 'Usage budget alerts',
    cron: '0 8 * * *',
    runner: 'cloud-scheduler',
    target: '/api/billing/usage-alerts',
    graceMinutes: 90,
    drives:
      'Evaluates usage budgets and notifies. If it stops, an org sails past its budget with no warning and finds out on the invoice.',
  },
  {
    id: 'reap-sending-domains',
    label: 'Orphaned sending-domain reaper',
    // An hour after `run-erasures`, which is what produces most of its work:
    // an erasure records what it could not release rather than waiting on a
    // vendor, and this is the only thing that settles that debt.
    cron: '0 5 * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/reap-sending-domains',
    graceMinutes: 90,
    drives:
      'Releases the provider domain object and the zone records of every sending domain whose site or workspace is gone. If it stops, each deleted site keeps one of a bounded number of provider domain slots forever — until the ceiling is reached and a site that asks for a domain of its own is refused one, which leaves it on the shared pool rather than stopping its mail — and leaves a live DKIM key in our zone under a label a future site can claim and inherit a stranger’s signature from.',
  },
  {
    id: 'reap-unverified-orgs',
    label: 'Unverified signup reaper',
    // 06:00, after `run-erasures` and the sending-domain sweep and before the
    // billing pair. It calls `eraseOrg` itself, so it wants the erasure runner
    // to have already finished with whatever it was holding.
    cron: '0 6 * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/reap-unverified-orgs?dryRun=0',
    graceMinutes: 90,
    drives:
      'Erases workspaces whose sole owner never confirmed an email address, releasing the workspace address they took, and promotes the held address of every owner who has since verified. If it stops, a name claimed with a throwaway inbox is held until its reservation expires — and, worse, a real customer who verified keeps a pending address that becomes claimable by anyone on day twenty-one.',
  },
  {
    id: 'ai-insights-digest',
    label: 'Weekly insights',
    // Hourly since AGL-4308 (06:00 and 14:00 before it, AGL-2915): Monday
    // from 06:00 UTC makes the week's digests, and every run delivers the
    // written ones to the people whose own hour has come. Served by the AI
    // plugin. The dailies' ninety-minute grace.
    cron: '0 * * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/ai-insights-digest',
    graceMinutes: 90,
    drives:
      'Each Monday, makes the weekly insights people asked for, and delivers them once they are written. If it stops, nobody who asked is sent their insights, and a digest parked for credits is never given up.',
  },
  {
    id: 'crm-daily-digest',
    label: 'Daily CRM digest',
    // Hourly at five past (AGL-4308): each member is told at the hour they
    // chose for their daily emails and notifications, in their own zone. On
    // GitHub Actions at 13:00 UTC until then (AGL-2619), whose drift put it
    // near midnight. The route beats on every POST. The dailies' grace.
    cron: '5 * * * *',
    runner: 'cloud-scheduler',
    target: '/api/crm/daily-digest',
    graceMinutes: 90,
    drives:
      'Tells each CRM member, once a day at their own hour, about their overdue and due-today tasks and the leads nobody has worked — a console notification, a push and an email (AGL-2619, AGL-4308). If it stops, late work and waiting leads go unmentioned.',
  },
  {
    id: 'weekly-summary',
    label: 'Weekly summary',
    // Hourly at ten past (AGL-4308): each person is sent last week's summary
    // on their own Monday at their own hour. On GitHub Actions Mondays at
    // 13:00 UTC until then (AGL-3867). The route beats on every POST.
    cron: '10 * * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/weekly-summary',
    graceMinutes: 90,
    drives:
      'Sends each workspace’s owners, admins and site admins last week’s figures on their own Monday morning (AGL-3867, AGL-4308). If it stops, nobody hears how their sites did.',
  },
  {
    id: 'usage-email',
    label: 'Monthly usage summaries',
    // Hourly across the FIRST TWO DAYS only (AGL-2409). The idle-period case
    // this whole check had to get right: for twenty-nine days a month this
    // job is correctly doing nothing, and must read green while it does. On
    // Cloud Scheduler since GitHub fired the hourly entry twice in the first
    // ten hours of 2026-10-01 (AGL-3439); ninety minutes is the dailies'
    // grace, one missed fire plus half an hour.
    cron: '0 * 1-2 * *',
    runner: 'cloud-scheduler',
    target: '/api/billing/usage-email',
    graceMinutes: 90,
    drives:
      "Mails each org last month's usage summary, chunked across 48 hourly windows. If it stops, the month's summaries are simply never sent.",
  },
  {
    id: 'crm-task-reminders',
    label: 'CRM task reminders',
    // Hourly, all month (AGL-2659), on Cloud Scheduler since GitHub delivered
    // the hourly entry about once every six hours and left reminders that
    // late. Ninety minutes is the dailies' grace: one missed fire plus half
    // an hour, and ten times the 540s a run may take.
    cron: '0 * * * *',
    runner: 'cloud-scheduler',
    target: '/api/crm/task-reminders',
    graceMinutes: 90,
    drives:
      'Sends each CRM task’s reminder at its own time — a console notification and an email to the assignee (AGL-2659). If it stops, every reminder a person set in the task drawer is silently late, and nothing but the morning digest says a task was due.',
  },
  {
    id: 'risk-notice-digests',
    label: 'Risk notice digests',
    // Hourly at quarter past (AGL-3368); the dailies' ninety-minute grace.
    cron: '15 * * * *',
    runner: 'cloud-scheduler',
    target: '/api/risk-notices/digests',
    graceMinutes: 90,
    drives:
      'Sends the one summary a workspace gets when more items were held or flagged in an hour than are sent one by one (AGL-3368). If it stops, a workspace whose attack ended hears nothing about the items folded into its digest until its next notice.',
  },
  {
    id: 'web-risk-recheck',
    label: 'Link re-check (Web Risk)',
    // Daily on Cloud Scheduler (AGL-3451); the dailies' ninety-minute grace.
    cron: '30 9 * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/web-risk-recheck',
    graceMinutes: 90,
    drives:
      'Looks up every live page’s outside links against Google Web Risk again, and holds a page whose link has been listed since it went live; a new workspace’s page also gets its security hold (AGL-3451, AGL-3450). If it stops, a page that linked to a harvester before the harvester was listed keeps serving until somebody publishes it again or a render after the cache expires catches it.',
  },
  {
    id: 'retention-emails',
    label: 'Getting-started emails',
    // Hourly at twenty past (AGL-3692): the verification reminder is due an
    // hour after sign-up, so a daily run would send it a day late. The
    // dailies' ninety-minute grace.
    cron: '20 * * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/retention-emails',
    graceMinutes: 90,
    drives:
      'Sends each new account the getting-started email its stage owes it, once per crossing: confirm your email, build your site, publish your changes, your site is live, pick up where you left off (AGL-3692). If it stops, an account that stalls hears nothing after the welcome email.',
  },
  {
    id: 'ad-audience-sync',
    label: 'Account-holder ad audiences',
    // Nightly (AGL-3780). It beats on every scheduled POST, flag on or off,
    // so the row is watched from the first night.
    cron: '40 7 * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/ad-audience-sync',
    graceMinutes: 90,
    drives:
      'Keeps the operator’s own Meta, Google and LinkedIn customer-list audiences in step with eligible US account holders, as hashed addresses (AGL-3780). If it stops, an account that was erased, banned or opted out stays in the audiences, and new sign-ups are never added.',
  },
  {
    id: 'firestore-export',
    label: 'Daily Firestore export',
    cron: '0 5 * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/firestore-export',
    graceMinutes: 90,
    drives:
      'Starts the independent GCS export — the restore point that exists because the managed backups kept flipping to NOT_AVAILABLE (AGL-1843). Also watched by output age on /api/health/backups.',
  },
  {
    id: 'reap-plugin-artifacts',
    label: 'Plugin artifact reaper',
    cron: '30 5 * * 1',
    runner: 'github-actions',
    target: '/api/admin/reap-plugin-artifacts',
    graceMinutes: 1440,
    drives:
      'Deletes orphaned plugin bundles from the artifacts bucket. If it stops, storage grows without bound and nothing says so.',
  },
  {
    id: 'reverify-plugin-versions',
    label: 'Plugin verdict re-verification',
    cron: '0 6 * * 1',
    runner: 'github-actions',
    target: '/api/admin/reverify-plugin-versions',
    graceMinutes: 1440,
    drives:
      'Re-checks stored plugin verdicts against the current verifier (AGL-1086). If it stops, a regression on a live version is never noticed.',
  },
  {
    id: 'reverify-sso-domains',
    label: 'SSO domain re-verification',
    // Mondays 07:30 UTC, after the rest of the weekly block. Weekly is the
    // right cadence because the threat needs a domain to lapse, clear a
    // registrar grace period and be re-bought — months, not days — and a
    // daily sweep would multiply DNS traffic by seven to learn nothing sooner.
    cron: '30 7 * * 1',
    runner: 'github-actions',
    target: '/api/admin/reverify-sso-domains',
    graceMinutes: 1440,
    drives:
      'Re-checks that every live SSO domain still publishes its DNS ownership token (AGL-1210). If it stops, a domain that changed hands keeps routing another company sign-ins and nothing notices. It reports only — it never revokes, because a revoke logs out an entire enterprise.',
  },
  {
    id: 'backfill-scope',
    label: 'Scope-drift detection',
    cron: '30 6 * * 1',
    runner: 'github-actions',
    target: '/api/admin/backfill-scope',
    graceMinutes: 1440,
    drives:
      'Reports documents with no visibleTo — invisible to every site-scoped read (AGL-1478). Detect-only by construction, so it has no output whose age could stand in for this mark.',
  },
  {
    id: 'site-care-reconcile',
    label: 'Site Care reconciliation',
    cron: '15 14 * * *',
    runner: 'cloud-scheduler',
    target: '/api/admin/site-care/reconcile',
    // On Cloud Scheduler since 2026-12-01, so it carries the ninety minutes
    // every other daily Cloud Scheduler row does. It sat on GitHub Actions
    // with a twelve-hour grace (AGL-4030), and GitHub outgrew it: from
    // 2026-11-16 the 14:15Z entry fired seven to eleven hours late every
    // day (01:39Z the next day on 2026-11-24), and on 2026-11-30 it did not
    // fire at all, which read `job-silent` from 02:15Z. A wider grace would
    // only have postponed the same red.
    graceMinutes: 90,
    drives:
      'Compares each Site Care month total and each pending extra-time charge against Stripe every day (AGL-3959). If it stops, a difference between what was billed and what Stripe holds is never found, and staff are never told about the drift.',
  },
  {
    id: 'campaigns-process-scheduled',
    label: 'Scheduled email campaigns',
    cron: '*/15 * * * *',
    // MOVED OFF GITHUB ACTIONS (AGL-1617), with the row below it. See the
    // grace note on `graceMinutes` for why that let the bar go UP.
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons → console /api/campaigns/process-scheduled',
    graceMinutes: 45,
    drives:
      'Claims and sends due campaigns. If it stops, a campaign the composer showed as Scheduled sits there and never sends — the AGL-2134 shape, which is sold on /product/marketing.',
  },
  {
    id: 'lists-materialize',
    label: 'Dynamic email lists',
    // Shares the `consoleFastCrons` job with the two rows around it — one
    // Cloud Scheduler job driving three routes, which is why adding this cost
    // no scheduler quota.
    cron: '*/15 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons \u2192 console /api/lists/materialize',
    graceMinutes: 45,
    drives:
      'Re-evaluates every dynamic list against its rule. If it stops, a list keeps whatever membership it last had, and a campaign sent to it reaches an audience that silently stopped tracking the rule the merchant wrote — which looks exactly like a rule that matched nobody new.',
  },
  {
    id: 'finish-domain-attachments',
    label: 'Custom domain re-check',
    // Every fifteen minutes rather than twenty since AGL-1617: it shares one
    // Cloud Scheduler job with the campaign processor, and AGL-2010's argument
    // was always that a customer is sitting there waiting for their site.
    cron: '*/15 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons → console /api/admin/finish-domain-attachments',
    graceMinutes: 45,
    drives:
      'Re-checks pending custom domains after the certificate or DNS settles (AGL-2010). If it stops, a correctly-configured domain stays dark until a human presses Re-attach.',
  },
  {
    id: 'provision-sending-domains',
    label: 'Sending domain provisioning',
    // The fourth route on the `consoleFastCrons` job, sharing its schedule
    // with the three rows above. It is a console route rather than a job on
    // the platform beat because issuing a DKIM key needs a full-access
    // provider credential the tenant runtime must never hold.
    cron: '*/15 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons → console /api/admin/provision-sending-domains',
    graceMinutes: 45,
    drives:
      'Turns a site’s sending-domain claim into a DKIM key and the DNS records that carry it. If it stops, every site that has ASKED for a domain of its own waits on a claim with no records to publish. Their mail keeps leaving on the shared pool throughout, which makes this a stall in reputation isolation rather than stopped mail — and it is invisible to the merchant, who sees only a domain that never finishes.',
  },
  {
    id: 'drain-publish-outbox',
    label: 'Publish outbox drain',
    // The fifth route on the `consoleFastCrons` job. Fifteen minutes is the
    // bound on how long a publish whose tab went away can stay invisible,
    // and it is the schedule this shares rather than one chosen for it —
    // buying a tighter one would mean a second Cloud Scheduler job against a
    // free-tier allowance of three.
    cron: '*/15 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons \u2192 console /api/admin/drain-publish-outbox',
    graceMinutes: 45,
    drives:
      'Fires the cache-drop announce for publishes whose tab closed before it landed (AGL-2575). Publishing is a client Firestore write, so the announce is a fetch from the browser and a closed tab strands it; this is the only thing that finishes one. If it stops, a stranded publish is invisible on the live site for the full hour-long document TTL, and the pending entry that records it is never read by anything.',
  },
  {
    id: 'plugin-console-crons',
    label: 'Plugin console jobs',
    // The sixth route on the `consoleFastCrons` job (AGL-2981). One route for
    // every job a plugin declares on `plugin-console-crons`, so a plugin's
    // job needs no route of its own in this list; each declared job has its
    // own row beside this one, added by `/api/health/crons` from the
    // declarations. This row answers the question under all of them: is the
    // route being posted at all.
    cron: '*/15 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons → console /api/admin/plugin-crons',
    graceMinutes: 45,
    drives:
      'Runs every console job a plugin declares, each with its own row on this board. If it stops, every one of those jobs stops with it — a plugin’s scheduled sends and syncs among them — and each of their rows goes silent too.',
  },
  {
    id: 'consent-group-changes',
    label: 'Consent group changes',
    // The seventh route on the `consoleFastCrons` job (AGL-3320). The editor's
    // progress panel works a change while it is open; this finishes every one
    // whose panel was closed, so fifteen minutes is how long an abandoned
    // change can sit between steps.
    cron: '*/15 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons \u2192 console /api/admin/consent-group-changes',
    graceMinutes: 45,
    drives:
      'Finishes every consent group change an admin started and then left: the refusals carried between separating sites, the new declaration, the re-homed records and the delayed sweep (AGL-3320). If it stops, a change whose editor was closed stays where it stopped — before the flip the old groups stay in force, after it the records keyed by the old groups wait to move — and no further change can start until it finishes.',
  },
  {
    id: 'operator-alerts',
    label: 'Operator alerts',
    // The eighth route on the `consoleFastCrons` job (AGL-3377). It asks
    // every health endpoint so a degraded one alerts the operator without an
    // external monitor, and it carries the support SLA sweep and the daily
    // operator digest.
    cron: '*/15 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons \u2192 console /api/admin/operator-alerts/tick',
    graceMinutes: 45,
    drives:
      'Asks every health check on the install so a degraded one emails the operator even with no uptime monitor watching; flags support tickets past their response time; sends the daily operator digest (AGL-3377). If it stops, a check that goes red is only noticed by whoever reads it, overdue tickets say nothing, and digest alerts pile up unsent — while every immediate alert still goes out.',
  },
  {
    id: 'security-holds',
    label: 'Automatic security holds',
    // The ninth route on the `consoleFastCrons` job (AGL-3450): the page
    // screen records a young workspace's hold wherever it runs, and this is
    // what places it.
    cron: '*/15 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons \u2192 console /api/admin/security-holds',
    graceMinutes: 45,
    drives:
      'Places the security hold the page screen asks for when it holds a phishing page from a workspace in its first two weeks: the workspace, the site (as a takedown) and the publishing account are locked as security, and staff are alerted (AGL-3450). If it stops, the page itself stays held, but the account that published it keeps working — it can publish the next page and send mail — until somebody locks it by hand.',
  },
  {
    id: 'transfer-jobs',
    label: 'Import sweep',
    // The tenth route on the `consoleFastCrons` job (AGL-3524): the browser
    // drives an import's Apply, and this finishes one whose tab closed.
    cron: '*/15 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleFastCrons \u2192 console /api/admin/transfer-jobs',
    graceMinutes: 45,
    drives:
      'Resumes every import a closed tab left part-written: the rows not yet written are written, chunk by chunk, under the ledger that keeps a row from being written twice (AGL-3524). If it stops, an import someone started and walked away from stays half applied until they open it again and press Resume.',
  },
  {
    id: 'ai-jobs-beat',
    label: 'AI jobs beat',
    // Its own Cloud Scheduler job, every minute (AGL-3026): the console route
    // runs steps for most of five minutes at a time, and a page waits a beat
    // between sections. The grace is the other every-minute job's, below.
    cron: '* * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleAiJobsBeat → console /api/admin/ai-jobs-beat',
    graceMinutes: 30,
    drives:
      'Runs the AI generation steps the doors leave queued: every plan, every page pass, the passes of a site scaffold, and any step an inline door’s budget handed back (AGL-3026). It runs on the console because only the console holds the AI provider key. If it stops, a generation job that plans never gets its plan and a page is never built — the job sits queued, spending nothing, and never finishes.',
  },
  {
    id: 'render-monitor',
    label: 'Render monitor',
    // Its own Cloud Scheduler job, every five minutes (AGL-3568): fifteen
    // minutes is the cadence that missed the outage it exists for. The grace
    // is the floor the fast jobs keep, six missed fires at this cadence.
    cron: '*/5 * * * *',
    runner: 'cloud-scheduler',
    target: 'consoleRenderMonitor → console /api/admin/render-monitor',
    graceMinutes: 30,
    drives:
      'Fetches pages no cache can answer from each watched published site, over HTTP from outside the site runtime, and alerts the operator when one stops rendering two runs in a row (AGL-3568). If it stops, a site runtime that renders nothing new goes unnoticed for as long as its cached pages keep the front door green.',
  },
  {
    id: 'plugin-jobs-beat',
    label: 'Plugin job beat',
    // Cloud Scheduler says `every 1 minutes`; the equivalent five-field
    // expression is what this check evaluates against.
    cron: '* * * * *',
    runner: 'cloud-scheduler',
    target: 'firebase-schedule-pluginJobsBeat-us-central1 → tenant /api/plugins/run-jobs',
    graceMinutes: 30,
    drives:
      'The only thing that runs scheduled publishing and booking-hold expiry (AGL-1159). It is also the one job that can fail by pointing at the WRONG deployment (AGL-2176) — the mark is stamped by the tenant runner that answers, so a beat aimed elsewhere reads as silence here.',
  },
] as const

/** One job's most recent mark, as read from `CRON_BEAT_COLLECTION`. */
export interface CronBeat {
  jobId: string
  /** Epoch ms of the invocation that left the mark. */
  atMs: number
}

export interface CronJobCheck extends HealthCheck {
  /** The schedule this row was judged against, so the body is self-describing. */
  schedule: string
  runner: CronRunner
  /** Minutes since the job last reported. Null when it never has. */
  lastBeatAgeMinutes: number | null
  /**
   * The most recent fire time the job should already have reported for, ISO.
   * Null when no such time has passed since we started watching — which is
   * the healthy reading for a job that is legitimately idle.
   */
  dueAt: string | null
  graceMinutes: number
}

/**
 * A cron field, expanded to the set of values it matches.
 *
 * Supports a star, `a`, `a-b`, `a,b,c` and a trailing `/n` step on any of
 * them — every form the inventory and `scheduled-crons.yml` use, and nothing
 * else. An unparsable field returns null, which the caller treats as "matches
 * nothing". A schedule that can never fire then produces a null `dueAt` and
 * a green row rather than a permanent red one, and the wiring spec is what
 * catches the typo — a monitor that reds on its own parse bug teaches people
 * to ignore it.
 */
function expandCronField(
  field: string,
  min: number,
  max: number,
): Set<number> | null {
  const values = new Set<number>()
  for (const part of field.split(',')) {
    const [range, stepRaw] = part.split('/')
    const step = stepRaw === undefined ? 1 : Number.parseInt(stepRaw, 10)
    if (!Number.isFinite(step) || step <= 0) return null
    let from: number
    let to: number
    if (range === '*') {
      from = min
      to = max
    } else if (range.includes('-')) {
      const [a, b] = range.split('-')
      from = Number.parseInt(a, 10)
      to = Number.parseInt(b, 10)
    } else {
      from = Number.parseInt(range, 10)
      to = stepRaw === undefined ? from : max
    }
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null
    if (from < min || to > max || from > to) return null
    for (let value = from; value <= to; value += step) values.add(value)
  }
  return values.size ? values : null
}

interface ParsedCron {
  minute: Set<number> | null
  hour: Set<number> | null
  dayOfMonth: Set<number> | null
  month: Set<number> | null
  dayOfWeek: Set<number> | null
  /** True when either day field is restricted — the standard OR applies. */
  domRestricted: boolean
  dowRestricted: boolean
}

function parseCron(expression: string): ParsedCron | null {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== 5) return null
  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields
  const parsed: ParsedCron = {
    minute: expandCronField(minute, 0, 59),
    hour: expandCronField(hour, 0, 23),
    dayOfMonth: expandCronField(dayOfMonth, 1, 31),
    month: expandCronField(month, 1, 12),
    dayOfWeek: expandCronField(dayOfWeek, 0, 6),
    domRestricted: dayOfMonth !== '*',
    dowRestricted: dayOfWeek !== '*',
  }
  if (
    !parsed.minute ||
    !parsed.hour ||
    !parsed.dayOfMonth ||
    !parsed.month ||
    !parsed.dayOfWeek
  ) {
    return null
  }
  return parsed
}

/**
 * Does this UTC date fall on a day the expression can fire?
 *
 * The day-of-month / day-of-week OR is the standard cron rule: when BOTH are
 * restricted the job fires on either, not on both. No expression in the
 * inventory restricts both, and the rule is implemented anyway so that one
 * added later is not silently misjudged.
 */
function cronDayMatches(parsed: ParsedCron, date: Date): boolean {
  if (!parsed.month.has(date.getUTCMonth() + 1)) return false
  const domHit = parsed.dayOfMonth.has(date.getUTCDate())
  const dowHit = parsed.dayOfWeek.has(date.getUTCDay())
  if (parsed.domRestricted && parsed.dowRestricted) return domHit || dowHit
  if (parsed.domRestricted) return domHit
  if (parsed.dowRestricted) return dowHit
  return true
}

/**
 * The latest time at or before `atMs` that `expression` fires, UTC.
 *
 * Null when the expression is unparsable, or when it does not fire inside
 * the lookback — 45 days, which comfortably clears the longest gap any
 * inventory entry has (`usage-email`'s twenty-nine idle days).
 *
 * Whole non-matching DAYS are skipped rather than walked minute by minute,
 * so the worst case is ~45 day checks plus 1,440 minute checks rather than
 * 64,800 of them.
 */
export function previousCronFire(
  expression: string,
  atMs: number,
  lookbackDays = 45,
): number | null {
  const parsed = parseCron(expression)
  if (!parsed) return null
  // Floor to the minute: a fire at 05:00:00 counts as due at 05:00:30.
  let cursor = Math.floor(atMs / 60_000) * 60_000
  const floor = cursor - lookbackDays * 86_400_000
  while (cursor >= floor) {
    const date = new Date(cursor)
    if (!cronDayMatches(parsed, date)) {
      // Jump to 23:59 of the previous UTC day.
      const startOfDay = Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
      )
      cursor = startOfDay - 60_000
      continue
    }
    if (
      parsed.hour.has(date.getUTCHours()) &&
      parsed.minute.has(date.getUTCMinutes())
    ) {
      return cursor
    }
    cursor -= 60_000
  }
  return null
}

/**
 * The scheduled jobs, reduced to one health check per job (AGL-1955).
 *
 * `beats` null means the marks could not be read at all — degraded for every
 * row, the same rule `signupsHealth`, `rateLimitsHealth` and `beaconHealth`
 * follow. An alarm that cannot see the thing it watches must say so rather
 * than report calm; here it is the literal condition the issue is about.
 *
 * `watchStartedAtMs` is when this deployment first read the marks. A job with
 * no mark is silent only once a fire time has passed SINCE then — otherwise
 * every row would be red on the day this deploys, and `usage-email` would
 * stay red until the 1st.
 *
 * `jobFirstSeenAtMs` is the same rule per job (AGL-3580), and it is the one
 * that matters after the first day. The watch window opened once, on
 * 2026-08-20, so a job ADDED later was graded against fire times from before
 * it existed: `transfer-jobs` and `render-monitor` shipped in beta.223 and
 * read `job-never-reported` within minutes of the console going live, which
 * took the public `Scheduled jobs` monitor red for fifteen minutes and posted
 * a must-know alert about two jobs that had not yet had a chance to run. A
 * job with no mark is now judged from whichever is later.
 *
 * Pure on purpose, like its siblings: the route reads, this decides, the
 * spec exercises every branch without a network.
 */
export function cronJobsHealth(
  beats: readonly CronBeat[] | null,
  watchStartedAtMs: number,
  ms: number,
  now: number = Date.now(),
  jobs: readonly ScheduledJob[] = SCHEDULED_JOBS,
  jobFirstSeenAtMs: Readonly<Record<string, number>> = {},
): Record<string, CronJobCheck> {
  const byId = new Map((beats ?? []).map((beat) => [beat.jobId, beat.atMs]))
  const checks: Record<string, CronJobCheck> = {}
  for (const job of jobs) {
    const lastBeatMs = byId.get(job.id) ?? null
    const lastBeatAgeMinutes =
      lastBeatMs === null ? null : Math.round((now - lastBeatMs) / 60_000)
    // The most recent fire time that is already past its grace. Everything
    // more recent than that is a run we are still waiting for, on time.
    const dueMs = previousCronFire(job.cron, now - job.graceMinutes * 60_000)
    const base = {
      ms,
      schedule: job.cron,
      runner: job.runner,
      lastBeatAgeMinutes,
      dueAt: dueMs === null ? null : new Date(dueMs).toISOString(),
      graceMinutes: job.graceMinutes,
    }
    if (beats === null) {
      checks[job.id] = { ...base, ok: false, code: 'beats-unavailable' }
      continue
    }
    if (dueMs === null) {
      // Nothing was due inside the lookback. Green, and honestly so.
      checks[job.id] = { ...base, ok: true }
      continue
    }
    if (lastBeatMs === null) {
      // Never reported. Only a defect once a fire time has passed since we
      // started watching — before that it is a job we have not met yet.
      const overdue = dueMs > Math.max(watchStartedAtMs, jobFirstSeenAtMs[job.id] ?? 0)
      checks[job.id] = overdue
        ? { ...base, ok: false, code: 'job-never-reported' }
        : { ...base, ok: true, code: 'awaiting-first-run' }
      continue
    }
    checks[job.id] =
      lastBeatMs < dueMs
        ? { ...base, ok: false, code: 'job-silent' }
        : { ...base, ok: true }
  }
  return checks
}

/**
 * The mark a run leaves — the only writes on the beat path.
 *
 * Structurally typed against firebase-admin's Firestore rather than importing
 * it: this module is pure and is imported by tenant Server Components, and a
 * health verdict library that drags in the admin SDK would be a new reason
 * for a page to fail. The console routes, the marketing plugin's scheduled
 * campaign processor and the tenant job runner all pass their own handle.
 *
 * Two writes, in order: the job's own document, which is the authority, then
 * its entry in {@link CRON_BEAT_SUMMARY_DOC}, which is what the reader reads
 * first. The summary merges one map key, so jobs beating at the same moment
 * do not overwrite each other's entries.
 *
 * NEVER THROWS. A beat that cannot be written must not take down the job it
 * is describing — the monitor becoming the outage is its own failure mode.
 * It returns false when the job's own mark could not be written, and a write
 * that keeps failing shows up where it should: as a silent job on the board.
 * A failed summary write still returns true, because the mark that decides
 * the verdict landed.
 */
export interface CronBeatStore {
  collection(name: string): {
    doc(id: string): {
      set(data: Record<string, unknown>, options?: unknown): Promise<unknown>
      /** Present on a real Firestore handle; {@link writeCronBeats} reads the summary through it. */
      get?(): Promise<{ get(field: string): unknown }>
    }
  }
}

/**
 * How often one instance re-marks an every-minute job.
 *
 * A job that runs every minute and is graded against a thirty-minute grace
 * does not need sixty marks an hour: each mark is two writes, and the two
 * every-minute beats alone were 5,760 writes a day. One mark per instance per
 * five minutes leaves a silent job silent for at most five minutes plus the
 * grace before it reads `job-silent` — still inside the budget the grace
 * describes, and an instance that stops running stops marking either way.
 */
export const CRON_BEAT_EVERY_MINUTE_MIN_INTERVAL_MS = 5 * 60_000

/** The jobs whose marks {@link CRON_BEAT_EVERY_MINUTE_MIN_INTERVAL_MS} spaces out. */
const EVERY_MINUTE_CRON_JOBS = new Set(
  SCHEDULED_JOBS.filter((job) => job.cron === '* * * * *').map((job) => job.id),
)

/** When this instance last marked each every-minute job. */
const lastEveryMinuteBeat = new Map<string, number>()

/** Test seam. */
export function resetCronBeatThrottleForTests(): void {
  lastEveryMinuteBeat.clear()
}

export async function writeCronBeat(
  store: CronBeatStore,
  jobId: string,
  now: number = Date.now(),
): Promise<boolean> {
  const throttled = EVERY_MINUTE_CRON_JOBS.has(jobId)
  if (throttled) {
    const last = lastEveryMinuteBeat.get(jobId)
    // `>= 0` so a clock that steps backwards marks rather than going quiet.
    if (last !== undefined && now - last >= 0 && now - last < CRON_BEAT_EVERY_MINUTE_MIN_INTERVAL_MS) {
      return true
    }
  }
  try {
    const beats = store.collection(CRON_BEAT_COLLECTION)
    await beats
      .doc(jobId)
      .set({ jobId, atMs: now, at: new Date(now).toISOString() }, { merge: true })
    try {
      await beats
        .doc(CRON_BEAT_SUMMARY_DOC)
        .set({ beats: { [jobId]: now } }, { merge: true })
    } catch {
      // The reader confirms a stale summary entry against the mark above.
    }
    if (throttled) lastEveryMinuteBeat.set(jobId, now)
    return true
  } catch {
    return false
  }
}

/**
 * How long a job's own document may lag its summary entry when the jobs are
 * marked together (AGL-3932).
 *
 * The reader judges from the summary and opens a job's own document only to
 * confirm an entry the summary calls late, so a job marked every fifteen
 * minutes does not need its own document rewritten every fifteen minutes:
 * half an hour, under every plugin job's forty-five-minute grace, keeps the
 * confirming mark fresh enough to agree with a summary that has stopped.
 */
export const CRON_BEAT_OWN_MARK_REFRESH_MS = 30 * 60_000

/**
 * The marks one run leaves for several jobs at once — the plugin-crons route
 * stamps twenty jobs a run, and {@link writeCronBeat} per job was forty
 * writes every fifteen minutes, half of everything the platform wrote
 * (AGL-3932).
 *
 * One summary write carries every job's entry (merged, like the single mark's).
 * A job's own document is rewritten only when the summary's current entry
 * for it is missing or older than {@link CRON_BEAT_OWN_MARK_REFRESH_MS},
 * which one read of the summary tells; a store without `get`, or a summary
 * that cannot be read or written, falls back to the single-mark shape for
 * every job, so no run can leave fewer marks than before.
 *
 * NEVER THROWS, as {@link writeCronBeat} never throws, and for the same
 * reason. Returns false only when nothing landed for some job.
 */
export async function writeCronBeats(
  store: CronBeatStore,
  jobIds: readonly string[],
  now: number = Date.now(),
): Promise<boolean> {
  const ids = [...new Set(jobIds)].filter((id) => !CRON_BEAT_RESERVED_DOCS.has(id))
  if (!ids.length) return true
  const beats = store.collection(CRON_BEAT_COLLECTION)
  const summary = beats.doc(CRON_BEAT_SUMMARY_DOC)
  let current: Map<string, number> | null = null
  try {
    if (summary.get) {
      const snapshot = await summary.get()
      current = new Map(cronBeatsFromSummary(snapshot.get('beats')).map((beat) => [beat.jobId, beat.atMs]))
    }
  } catch {
    // Unreadable: every job gets its own mark below, as before.
  }
  const refresh =
    current === null
      ? ids
      : ids.filter((id) => {
          const last = current.get(id)
          return last === undefined || now - last >= CRON_BEAT_OWN_MARK_REFRESH_MS || now < last
        })
  let landed = true
  for (const id of refresh) {
    try {
      await beats.doc(id).set({ jobId: id, atMs: now, at: new Date(now).toISOString() }, { merge: true })
    } catch {
      landed = false
    }
  }
  try {
    await summary.set({ beats: Object.fromEntries(ids.map((id) => [id, now])) }, { merge: true })
  } catch {
    // The summary is what the reader reads first; without it, give every job
    // the mark the reader confirms against, as the single mark would have.
    for (const id of ids) {
      if (refresh.includes(id)) continue
      try {
        await beats.doc(id).set({ jobId: id, atMs: now, at: new Date(now).toISOString() }, { merge: true })
      } catch {
        landed = false
      }
    }
  }
  return landed
}

/**
 * The beats a summary document holds, ignoring anything malformed.
 *
 * `raw` is the document's `beats` field as Firestore returns it — a plain map,
 * or undefined when the document does not exist yet.
 */
export function cronBeatsFromSummary(raw: unknown): CronBeat[] {
  if (!raw || typeof raw !== 'object') return []
  return Object.entries(raw as Record<string, unknown>)
    .map(([jobId, atMs]) => ({ jobId, atMs: Number(atMs) }))
    .filter((beat) => !CRON_BEAT_RESERVED_DOCS.has(beat.jobId))
    .filter((beat) => Number.isFinite(beat.atMs))
}

/**
 * DID A STRANGER ACTUALLY SIGN UP? (AGL-2715)
 *
 * Every other signup check on this platform is an inference. The auth doors
 * assert that Identity Platform is reachable and refuses an account that
 * cannot exist — configuration, not a signup. `probeCreate` reads that the
 * platform is unlocked and the probe's name is free — preconditions, not a
 * signup. `signupVolume`, `signupRefusals` and `signupDrought` count what
 * happened afterwards — a consequence, observed late.
 *
 * The strongest thing any of them could say, on the day AGL-2714 paged, was
 * "somebody got an account recently", and recently was 24 hours ago. AGL-2581
 * is what that costs: signup refused every visitor for three days while the
 * monitor named for signups stayed green.
 *
 * So something has to WALK it. A canary creates an account, verifies it,
 * mints a session, provisions an org, and deletes all of it — against
 * production, on a schedule — then stamps what happened into one marker. This
 * verdict reads that marker.
 *
 * ## Why the walk is not done here
 *
 * Health probes on this platform are read-only and cost-bounded by contract,
 * and this one is served from a PUBLIC unauthenticated endpoint. A probe that
 * created an account would hand anyone with `curl` an org factory. The write
 * lives in a scheduled job; the door only reports. Same split as the beacon
 * heartbeat (AGL-2713), for the same reason.
 *
 * ## The four ways this reds, and why residue is one of them
 *
 * A canary that walks perfectly and fails to clean up is not a success. It
 * leaves a real org, with a real slug reservation and a real host, on the
 * production estate — every hour, forever. `canary-left-residue` is red even
 * though the signup itself worked, because the alternative is a monitor that
 * quietly fills the database it is monitoring.
 */
export interface SignupCanaryMarker {
  /** When the walk finished. The freshness clock. */
  walkedAtMs?: number
  /** Whether every step of the walk succeeded. */
  ok?: boolean
  /** Which step broke, for the body. Never an error message, never a uid. */
  failedStep?: string | null
  /** Wall clock for the whole walk. */
  elapsedMs?: number
  /** Whether the walk deleted everything it created. */
  reapedCleanly?: boolean
}

export interface SignupCanaryCheck extends HealthCheck {
  /** Age of the last recorded walk, or null when there is no marker. */
  ageMs: number | null
  /** Which step broke on that walk, when one did. */
  failedStep: string | null
  /** How long the walk took, for the latency graph. */
  walkMs: number | null
  /** Whether it cleaned up after itself. */
  reapedCleanly: boolean | null
  /** The age past which a walk stops counting as evidence. */
  staleAfterMs: number
}

/**
 * How old the last successful walk may be before this reds.
 *
 * Two hours against an hourly schedule — one missed run is tolerated, two are
 * not. A canary that runs hourly and reds at 61 minutes would page on every
 * GitHub Actions queue delay, and an alarm that cries wolf on infrastructure
 * latency is one nobody reads by the time signup actually breaks. Two misses
 * is a pattern rather than a hiccup.
 *
 * This is deliberately NOT generous enough to sleep through AGL-2581: three
 * days of refused signups would red this inside two hours.
 */
/**
 * Workspace-slug prefix the signup canary owns, and the one piece of the
 * product that has to know the canary exists (AGL-2715).
 *
 * ## Why an exclusion is not optional
 *
 * The canary creates a real org and then deletes it. `signupDrought` compares
 * durable ATTEMPT markers against a live COUNT of orgs — and a deleted org
 * leaves the count while its attempt marker stays. So every canary walk adds
 * 1 to the denominator and 0 to the numerator, and after three walks the
 * platform reports `signup-drought` with nothing wrong.
 *
 * That is not theoretical. It fired on 2026-09-09 at six attempts against
 * zero creations — six walks that had each just proved, end to end, that a
 * stranger could sign up. A monitor that manufactures the outage it watches
 * for is worse than no monitor, and it is the same alarm fatigue AGL-2714
 * removed, arriving from inside the house.
 *
 * ## Why the slug, and what that costs
 *
 * `/api/orgs/create` receives the requested slug before it does anything, so
 * this needs no secret, no header and no second code path — the canary is
 * excluded by being what it says it is.
 *
 * The cost is that the prefix is caller-supplied: someone naming their
 * workspace `signup-canary-…` would not be counted in the drought's
 * denominator. That is bounded to one uncounted attempt per such workspace,
 * and it cannot hide an outage, because an outage is many attempts by many
 * people and only the oddly-named ones would go missing.
 *
 * The canary declares the same prefix in `tools/e2e/signup-canary.mjs`, which
 * cannot import this file — it runs outside the workspace. They are held
 * together by `apps/console/specs/signup-canary-marker-wiring.spec.ts`.
 */
export const SIGNUP_CANARY_ORG_SLUG_PREFIX = 'signup-canary-'

/**
 * Is this org creation the canary's own?
 *
 * Exported as a function rather than leaving callers to compare strings, so
 * the one place that decides is the one place to read when asking why a
 * number looks wrong.
 */
export function isSignupCanaryOrgSlug(slug: string | null | undefined): boolean {
  return typeof slug === 'string' && slug.startsWith(SIGNUP_CANARY_ORG_SLUG_PREFIX)
}

/**
 * The plus tag every canary address carries.
 *
 * Identity Platform will not reuse an address, so the walk stamps a fresh one
 * per run by appending to the LOCAL PART of `SIGNUP_CANARY_EMAIL`:
 * `name+signup-canary@example.com` becomes
 * `name+signup-canary-m2rso9ab12@example.com`, which still reaches the same
 * mailbox. The tag is therefore the only part of a canary account that the
 * console can recognize at the moment it first sees one — there is no org yet,
 * no claim, and nothing on the token that says CI.
 *
 * The address is operator-supplied, so this is a convention rather than a
 * fact, and `tools/e2e/signup-canary.mjs` is what makes it one: it refuses to
 * start on a base address whose tag is not this. Held together by
 * `apps/console/specs/signup-canary-marker-wiring.spec.ts`, exactly as the
 * slug prefix above is.
 */
export const SIGNUP_CANARY_EMAIL_TAG = 'signup-canary'

/**
 * Is this sign-up the canary's own?
 *
 * The cost mirrors the slug prefix's: a stranger who signs up as
 * `them+signup-canary@example.com` goes unannounced. That is bounded to the
 * one address, it cannot hide anything staff need — the account still exists,
 * still appears in the admin user list, and still bills — and it is the price
 * of a check that needs no secret and no second code path.
 */
export function isSignupCanaryEmail(email: string | null | undefined): boolean {
  if (typeof email !== 'string') return false
  const local = email.toLowerCase().split('@')[0] ?? ''
  const plus = local.indexOf('+')
  if (plus < 0) return false
  // `startsWith`, not equality: the walk's own address is the base tag plus a
  // stamp, and the base address itself must match too — a human reading the
  // mailbox should not find the two classified differently.
  return local.slice(plus + 1).startsWith(SIGNUP_CANARY_EMAIL_TAG)
}

/**
 * How old the last walk may be before the check goes red.
 *
 * Six hours, far wider than the schedule that writes it, and deliberately so.
 * GitHub Actions serves `schedule` from a best-effort queue that drops most
 * requests under load: measured 2026-09-10, `uptime-probe.yml` asks for every
 * fifteen minutes and actually fired at gaps of 1h55m to 4h38m across the
 * preceding day and a half. A window sized to the cron expression rather than
 * to that behavior reds on ordinary queue depth.
 *
 * Widening it costs no detection speed, because staleness is not how a broken
 * signup surfaces. A walk that cannot sign up FAILS and still writes its
 * marker, which reads `signup-walk-failed` on the next poll. Staleness can
 * only mean the walker never reported — a CI condition, not a product one —
 * so this window's whole job is to notice a canary that has genuinely stopped,
 * and it must not fire before then: this check grades the monitor that must
 * never be muted.
 */
export const SIGNUP_CANARY_STALE_AFTER_MS = 6 * 60 * 60 * 1000

/**
 * Grade the last recorded signup walk.
 *
 * Pure, like every sibling: the route reads the marker, this decides. Ordered
 * by which mistake costs most — a missing marker is treated as failure, never
 * as calm, because "no evidence" and "evidence of success" are the two
 * readings this whole issue exists to stop anyone from confusing.
 */
export function signupCanaryHealth(
  marker: SignupCanaryMarker | null,
  ms: number,
  nowMs: number = Date.now(),
  staleAfterMs: number = SIGNUP_CANARY_STALE_AFTER_MS,
): SignupCanaryCheck {
  const base: Omit<SignupCanaryCheck, 'ok' | 'code'> = {
    ms,
    ageMs: null,
    failedStep: null,
    walkMs: null,
    reapedCleanly: null,
    staleAfterMs,
  }
  // No marker at all, or a store that would not answer. The canary has never
  // run, or cannot be read — either way nothing here has demonstrated that a
  // stranger can sign up, and this check exists to say so out loud.
  if (!marker || typeof marker.walkedAtMs !== 'number') {
    return { ...base, ok: false, code: 'canary-unavailable' }
  }
  const ageMs = Math.max(0, nowMs - marker.walkedAtMs)
  const walkMs = typeof marker.elapsedMs === 'number' ? marker.elapsedMs : null
  const reapedCleanly =
    typeof marker.reapedCleanly === 'boolean' ? marker.reapedCleanly : null
  const failedStep =
    typeof marker.failedStep === 'string' ? marker.failedStep : null
  const carried = { ...base, ageMs, walkMs, reapedCleanly, failedStep }

  // A stale PASS is not a pass. A walk that succeeded long enough ago says
  // nothing about the door now, and the whole point of a canary is currency.
  // Checked before the verdict so a stale failure reports as stale rather
  // than as a failure that may since have healed.
  if (ageMs > staleAfterMs) {
    return { ...carried, ok: false, code: 'canary-stale' }
  }
  if (marker.ok !== true) {
    return { ...carried, ok: false, code: 'signup-walk-failed' }
  }
  // Walked fine, did not clean up. Red anyway — see the docblock.
  if (reapedCleanly === false) {
    return { ...carried, ok: false, code: 'canary-left-residue' }
  }
  return { ...carried, ok: true }
}

/**
 * IS ATTESTATION WORKING FOR REAL PEOPLE? (AGL-2715)
 *
 * The signup canary walks the real journey, but it attests with an App Check
 * DEBUG TOKEN — because this project's provider is reCAPTCHA Enterprise, which
 * is built to score headless automation as a bot and always will. Everything
 * else in that walk is real; the attestation step is not. So the canary is
 * structurally blind to the one failure it sits closest to: App Check refusing
 * the people it is supposed to admit.
 *
 * That blindness is not acceptable on its own, and it is not fixed by
 * argument. It is fixed by measuring the thing directly.
 *
 * ## What this reads, and why a token cannot fool it
 *
 * Firebase publishes `firebaseappcheck.googleapis.com/services/verification_count`
 * to Cloud Monitoring, labelled by `result` (ALLOW / DENY) and `security`
 * (VALID / INVALID / MISSING_UNKNOWN_ORIGIN), per service. Those counts are
 * every request from every visitor.
 *
 * The canary contributes at most one verification an hour against roughly a
 * thousand a day, and its debug-token attestation lands in the same ALLOW
 * bucket as everyone else's. So it cannot hold this green: if attestation
 * collapses for real people the rate collapses with it, one canary request
 * notwithstanding.
 *
 * ## Why only Identity Platform is graded
 *
 * `identitytoolkit.googleapis.com` is the service signup depends on, and it
 * runs clean — 939 ALLOW against 3 DENY over the 24 hours to 2026-09-09.
 * `firestore.googleapis.com` in the same window was 5493 ALLOW against 1046
 * DENY, because client Firestore reads are reached by crawlers and stale tabs
 * that legitimately fail attestation. Grading that number would either mute
 * this check with a floor low enough to admit the noise, or page on the noise.
 * The other services are reported for diagnosis and decide nothing.
 */
export interface AppCheckVerificationSample {
  /** `ALLOW` or `DENY`. */
  result?: string
  /** `VALID`, `INVALID`, `MISSING_UNKNOWN_ORIGIN`, … — for the body only. */
  security?: string
  /** The service the verdict was rendered for. */
  service?: string
  /** Requests in this bucket over the window. */
  count?: number
}

/**
 * IS THE EDGE STILL LETTING REAL VISITORS IN? (AGL-2720)
 *
 * Every synthetic on this platform carries the `x-aglyn-probe` firewall
 * bypass, because bot protection refuses a datacenter IP outright. So if the
 * edge started challenging real people, every check would ride past the thing
 * that was broken and stay green.
 *
 * Measured 2026-09-10 while looking for something to close that: Vercel
 * publishes no challenged-versus-allowed metric — seven endpoints probed, the
 * only one that answers returns rule actions rather than traffic. And a probe
 * cannot substitute, because the discriminator is not "was this request
 * challenged" but "can a REAL BROWSER get in": `curl` from a residential
 * address is challenged too, and that is the healthy state, since the
 * challenge is answerable and a non-JS client cannot answer it.
 *
 * What is left is the outcome, and it was already being counted for money.
 * Metered page views are written by real browsers on real customer sites
 * after the edge admitted them — 57 to 563 a day across hosts over the
 * preceding week. Nothing synthetic touches that number: the probes ride the
 * bypass and the signup canary walks the console, neither of which is a
 * metered tenant page view.
 *
 * So the question this asks is simply whether that number is still moving. A
 * platform serving tens of views an hour that serves none for hours has
 * either lost its edge or lost every customer site, and both are worth waking
 * somebody for.
 *
 * ⛔ What it is NOT. It watches the TENANT edge, because that is where the
 * volume is. The console's own front door serves a handful of signup views a
 * day — too few to floor, and now partly synthetic — so a firewall change
 * scoped only to `aglyn-console` would not show up here. It is also not a
 * latency or correctness check: it says traffic arrives, nothing more.
 *
 * ⚠️ And the volume is CONCENTRATED. On the day this was built, one host of
 * thirteen produced every view. So this reds if that one site goes quiet for
 * half a day, which is why the window is what it is — see
 * {@link EDGE_ADMISSION_QUIET_AFTER_MS}.
 */
/**
 * What the metered-traffic sampler leaves behind.
 *
 * `advancedAtMs` is the whole point and it is the WRITER's judgement, not the
 * reader's: the sampler compares this reading against the last one and stamps
 * the moment the total actually grew. A day rollover sets the counter back to
 * zero, so a grader handed a single sample could not tell midnight from an
 * outage.
 */
export interface EdgeAdmissionMarker {
  /** When the sampler last ran. Context; the verdict does not use it. */
  sampledAtMs?: number
  /** The last moment the metered total was seen to GROW. The clock. */
  advancedAtMs?: number
  /** Which UTC day the total belongs to. */
  day?: string
  /** The running total for that day at the last sample. */
  total?: number
}

export interface EdgeAdmissionCheck extends HealthCheck {
  /** How long since the metered total last moved, or null with no marker. */
  quietMs: number | null
  /** The day the sampled total belongs to, so a rollover is readable. */
  day: string | null
  /** The running total for that day at the last sample. */
  total: number | null
  /** How long the total may sit still before this reds. */
  quietAfterMs: number
  /** How long since the sampler last reported, or null with no marker. */
  sampleAgeMs: number | null
}

/**
 * How long metered page views may sit still before the edge is presumed shut.
 *
 * Twelve hours, and the width is deliberate rather than lazy.
 *
 * The quietest full day in the sampled week carried 57 views — about 2.4 an
 * hour on average, which would make six hours of zero look damning. But the
 * average is the wrong statistic here: measured 2026-09-10, the day's 62 views
 * came from ONE host of thirteen. Traffic that concentrated arrives in bursts,
 * and a burst distribution produces long empty stretches with nothing wrong.
 * A window sized to the average would page on one of them, which is how the
 * monitor that must never be ignored gets ignored.
 *
 * Twelve hours of exactly zero, on a platform serving 57 to 563 views a day,
 * is not a quiet stretch. It is slower to fire than anyone would like, and it
 * is the only thing that catches a fully blocked edge at all — nothing else
 * would ever fire, because every other check rides the bypass.
 *
 * ⚑ Tighten it once the real quiet-period distribution is known: the sampler
 * stamps `advancedAtMs` on every run, so a week of markers says what the true
 * maximum gap is. Do not tighten it from the daily average.
 */
export const EDGE_ADMISSION_QUIET_AFTER_MS = 12 * 60 * 60 * 1000

/**
 * How old the sampler's own reading may be before it stops being evidence.
 *
 * Six hours, sized like `SIGNUP_CANARY_STALE_AFTER_MS` to a scheduler that
 * drops most of what it is asked for (AGL-2723) rather than to the cron
 * expression. Shorter than the quiet window on purpose: a stalled sampler
 * should be named as one BEFORE its frozen reading has had time to look like
 * an edge outage.
 */
export const EDGE_ADMISSION_SAMPLE_STALE_AFTER_MS = 6 * 60 * 60 * 1000

/**
 * Grade the last recorded metered-traffic sample.
 *
 * Pure, like every sibling. The sampler decides when the total last MOVED and
 * stamps it; this only asks how long ago that was. Keeping the movement
 * detection in the writer is what lets the door stay a read: a day rollover
 * resets the counter to zero, and a grader looking at one sample could not
 * tell that from traffic stopping.
 */
export function edgeAdmissionHealth(
  marker: EdgeAdmissionMarker | null,
  ms: number,
  nowMs: number = Date.now(),
  quietAfterMs: number = EDGE_ADMISSION_QUIET_AFTER_MS,
  sampleStaleAfterMs: number = EDGE_ADMISSION_SAMPLE_STALE_AFTER_MS,
): EdgeAdmissionCheck {
  const base: Omit<EdgeAdmissionCheck, 'ok' | 'code'> = {
    ms,
    quietMs: null,
    day: null,
    total: null,
    quietAfterMs,
    sampleAgeMs: null,
  }
  // No marker, or one that cannot be read. Absence of proof reds here for the
  // same reason it does on every sibling: "nobody measured" and "traffic is
  // arriving" are the two readings this exists to keep apart.
  if (!marker || typeof marker.advancedAtMs !== 'number') {
    return { ...base, ok: false, code: 'edge-admission-unavailable' }
  }
  const sampleAgeMs =
    typeof marker.sampledAtMs === 'number'
      ? Math.max(0, nowMs - marker.sampledAtMs)
      : null
  const carried = {
    ...base,
    quietMs: Math.max(0, nowMs - marker.advancedAtMs),
    day: typeof marker.day === 'string' ? marker.day : null,
    total: typeof marker.total === 'number' ? marker.total : null,
    sampleAgeMs,
  }
  // ⛔ CHECKED FIRST, AND THE ORDER IS THE POINT.
  //
  // `advancedAtMs` only moves when the sampler runs, so a sampler that has
  // stopped looks exactly like traffic that has stopped — and the responder
  // would go looking at the firewall while the real fault was a job that
  // never fired. That is the confusion `canary-stale` was built to avoid on
  // the check next door, and it costs one comparison to avoid here too.
  if (sampleAgeMs === null || sampleAgeMs > sampleStaleAfterMs) {
    return { ...carried, ok: false, code: 'edge-sample-stale' }
  }
  if (carried.quietMs !== null && carried.quietMs > quietAfterMs) {
    return { ...carried, ok: false, code: 'edge-admits-nobody' }
  }
  return { ...carried, ok: true }
}

export interface AppCheckAttestationCheck extends HealthCheck {
  /** Allowed over total for the graded service, or null with no traffic. */
  allowRate: number | null
  /** Requests the rate is taken over. */
  allowed: number
  denied: number
  /** Below this many requests the rate says nothing and is not graded. */
  minimumRequests: number
  /** The floor the rate must clear. */
  minimumAllowRate: number
  /** The service graded. Everything else is context. */
  service: string
  /** Denials by `security`, so a red says which way it broke. */
  deniedBy: Record<string, number>
  /** The window the counts cover. */
  windowMinutes: number
}

/** The service signup depends on. See the docblock for why it is the only one. */
export const APP_CHECK_GRADED_SERVICE = 'identitytoolkit.googleapis.com'

/**
 * Window the attestation rate is taken over.
 *
 * Six hours, not one. This metric is aggregated by Google on its own schedule
 * and arrives late, so a one-hour window reads empty for reasons that have
 * nothing to do with attestation. Six hours is long enough to always carry
 * traffic on this platform and short enough that a real collapse is caught the
 * same working day.
 */
export const APP_CHECK_WINDOW_MINUTES = 6 * 60

/**
 * Requests below which the rate is not graded.
 *
 * A ratio over three requests is noise wearing a percentage. Twenty is a
 * fraction of the ~940 a day Identity Platform sees, so a healthy platform
 * always clears it, and a platform quiet enough not to is a platform where
 * this check has nothing to say.
 */
export const APP_CHECK_MIN_REQUESTS = 20

/**
 * The floor the allow rate must clear.
 *
 * 0.75, against real traffic that never read below 0.976 in any six-hour
 * window over the 30 days to 2026-10-16. The gap is deliberate: a handful of
 * genuine denials is ordinary — a stale tab, a bot, a browser that failed its
 * reCAPTCHA — and a floor set near the observed rate would page on those.
 *
 * ⛔ Our own native test runs are the largest source of denials, and they
 * cannot be made to attest. A Simulator or emulator build has no App Attest
 * or Play Integrity, and debug tokens are banned outright (AGL-2402), so every
 * sign-in such a build tries is an INVALID denial on this service, often in
 * retry bursts. One evening of native sign-in testing put 60 of them into a
 * quiet window and read 0.891, which paged as an outage under the old 0.90
 * floor while every real visitor was attesting. 0.75 needs roughly three
 * times that before it reds.
 *
 * What this is built to catch is not a drift of a few percent; it is the
 * documented failure mode of `recaptcha-allowlist.ts`, where an origin that is
 * attached and routed but not allowlisted renders a console that can never
 * sign anyone in. That reads as ~0%, and a breakage confined to one browser
 * family still lands well under 0.75.
 */
export const APP_CHECK_MIN_ALLOW_RATE = 0.75

/**
 * Grade attestation for real visitors.
 *
 * Pure, like every sibling: something else reads Cloud Monitoring, this
 * decides. Null samples are degraded rather than calm — an unreadable metric
 * is not evidence that attestation works, and this check exists precisely
 * because "we did not look" was being reported as "it is fine".
 */
export function appCheckAttestationHealth(
  samples: AppCheckVerificationSample[] | null,
  ms: number,
  service: string = APP_CHECK_GRADED_SERVICE,
  minimumRequests: number = APP_CHECK_MIN_REQUESTS,
  minimumAllowRate: number = APP_CHECK_MIN_ALLOW_RATE,
  windowMinutes: number = APP_CHECK_WINDOW_MINUTES,
): AppCheckAttestationCheck {
  const base: Omit<AppCheckAttestationCheck, 'ok' | 'code'> = {
    ms,
    allowRate: null,
    allowed: 0,
    denied: 0,
    minimumRequests,
    minimumAllowRate,
    service,
    deniedBy: {},
    windowMinutes,
  }
  if (samples === null) {
    return { ...base, ok: false, code: 'attestation-unavailable' }
  }
  let allowed = 0
  let denied = 0
  const deniedBy: Record<string, number> = {}
  for (const sample of samples) {
    if (sample.service !== service) continue
    // `Number(...) || 0` for the reason every sibling gives: a corrupt count
    // must not turn the total into NaN, which compares false against every
    // threshold and would report calm forever.
    const count = Number(sample.count) || 0
    if (sample.result === 'ALLOW') allowed += count
    else if (sample.result === 'DENY') {
      denied += count
      const why = sample.security || 'UNKNOWN'
      deniedBy[why] = (deniedBy[why] ?? 0) + count
    }
  }
  const total = allowed + denied
  const carried = { ...base, allowed, denied, deniedBy }
  // Too little traffic to say anything. Reported, not hidden: an on-call
  // person reading a green body deserves to know this one abstained.
  if (total < minimumRequests) {
    return { ...carried, ok: true, code: 'not-enough-traffic', allowRate: null }
  }
  const allowRate = allowed / total
  return {
    ...carried,
    allowRate,
    ok: allowRate >= minimumAllowRate,
    ...(allowRate >= minimumAllowRate ? {} : { code: 'attestation-failing' }),
  }
}
