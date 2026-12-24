/**
 * Cloud Functions for Aglyn.
 *
 * Deliberately thin. Everything these do lives in the apps — a function here
 * is a BEAT or a hook, never a place where product logic accumulates. Keeping
 * it that way is what lets the tenant app own entitlement checks, cache keys
 * and `revalidatePath`, none of which are reachable from this package (it is a
 * plain npm project outside the nx workspace, with only firebase-admin and
 * firebase-functions available).
 */

import { onSchedule } from 'firebase-functions/scheduler'
import { beforeUserCreated } from 'firebase-functions/identity'
import { HttpsError } from 'firebase-functions/https'
import { defineSecret } from 'firebase-functions/params'
import * as logger from 'firebase-functions/logger'
import { getApps, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { getAuth } from 'firebase-admin/auth'
import {
  EMAIL_ON_ANOTHER_ACCOUNT_MARKER,
  aliasSignupVerdict,
} from './alias-signup'
import { signupsCreationVerdict } from './signups-lock'
import { domainOf, ssoDomainCreationRefused } from './sso-domain-policy'
import { fetchPastEdgeChallenge, isEdgeChallenge, outlastEdgeChallenge } from './edge-challenge'
import { rateLimitRetryDelayMs } from './rate-limit-retry'

/**
 * Shared secret for the tenant's job runner. Must match `PLUGIN_JOBS_SECRET`
 * on the tenant Vercel project — the runner returns 501 when it is unset and
 * 401 when it does not match, so a mismatch is silent from up here beyond the
 * status this logs.
 */
const PLUGIN_JOBS_SECRET = defineSecret('PLUGIN_JOBS_SECRET')

/**
 * Shared secret for the CONSOLE's scheduled routes. Must match `CRON_SECRET`
 * on the console Vercel project — every cron route compares it and answers
 * 401 when it does not match, 501 when it is unset there.
 *
 * The same value `.github/workflows/scheduled-crons.yml` sends as
 * `x-cron-secret` for the daily and weekly jobs. Two callers, one secret, on
 * purpose: rotating it is one act (docs/SECRET_ROTATION.md), not two.
 */
const CONSOLE_CRON_SECRET = defineSecret('CRON_SECRET')

/**
 * A QUARTER OF A vCPU FOR EVERY SCHEDULED WRAPPER (AGL-4121).
 *
 * Each scheduled function here does one thing: it POSTs to a route on the
 * console or tenant origin and waits. Cloud Run bills the allocated CPU for
 * that whole wait, so at the default of 1 vCPU these wrappers billed 206K
 * vCPU-seconds in October for almost no computing. A quarter is enough to make
 * an HTTP call, and it leaves the free tier room as the platform grows.
 *
 * `concurrency: 1` is not a choice: Cloud Run refuses less than 1 vCPU without
 * it. Every wrapper already runs one tick at a time on its own schedule, so an
 * overlapping tick simply gets a second instance.
 *
 * ⛔ `beforeSignupCreate` does not use this. It runs inside a sign-up under
 * Identity Platform's seven-second deadline, and a slower cold start there is a
 * failed account creation.
 */
const SCHEDULED_WRAPPER_RESOURCES = { cpu: 0.25, concurrency: 1 } as const

/**
 * Tenant origin to poke. Any host on THIS deployment works — the runner is not
 * host-scoped — but it must be a host on this deployment (AGL-2176).
 *
 * The default used to be `https://northwind-coffee.aglyn.app/...`: not merely
 * Aglyn's domain but one specific customer's published site. `cloud/functions`
 * ships in the open-source distribution, so an operator who deployed it and
 * missed this variable got a function POSTing to that stranger's site every
 * minute forever, carrying THEIR `PLUGIN_JOBS_SECRET` — while none of their own
 * scheduled publishing or booking-hold expiry ran, and nothing said so, because
 * the beat logged a perfectly healthy status from a server that was not theirs.
 *
 * So there is no default. Unset means the beat does not fire and says why, once
 * per tick, naming the variable. A job that visibly never runs is a bug the
 * operator can find; a request landing on someone else's server is one they
 * cannot see at all.
 */
const JOB_RUNNER_URL = process.env.AGLYN_JOB_RUNNER_URL?.trim()

/**
 * Console origin to poke for the high-frequency cron routes below.
 *
 * NO DEFAULT, for the AGL-2176 reason one variable up: a wrong-but-plausible
 * default sends a request carrying OUR `CRON_SECRET` to somebody else's host
 * while our own jobs quietly never run. Unset means the beat does not fire and
 * says which variable to set, once per tick.
 *
 * It must be the host that SERVES the console, not one that redirects to it.
 * A redirect drops the POST body and the `x-cron-secret` header — that is
 * AGL-786, and the fetch below refuses to follow one so it fails loudly
 * instead of quietly succeeding at nothing.
 */
const CONSOLE_URL = process.env.AGLYN_CONSOLE_URL?.trim()?.replace(/\/+$/, '')

/**
 * Optional Vercel Bot Protection bypass, same header and same token as every
 * other Aglyn-owned caller of our own hosts (`tools/scripts/lib/probe-headers.mjs`,
 * `scheduled-crons.yml`, `uptime-probe.yml`).
 *
 * ABSENT MEANS NOT SENT, never a crash — the failure direction the shared
 * helper argues for. A self-hoster with no firewall in front of their console
 * needs nothing here; on app.aglyn.com an unrecognised automated client is
 * answered with a 429 Security Checkpoint page, which the status check below
 * reports by number (AGL-2483).
 *
 * A plain env var rather than a Secret Manager binding so that "not
 * configured" is a state this can HAVE. `defineSecret` makes a deploy fail
 * when the secret does not exist, which would make the whole function
 * undeployable for every operator who does not need it.
 */
const PROBE_TOKEN = process.env.AGLYN_PROBE_TOKEN?.trim()

/**
 * VERCEL'S PROTECTION BYPASS FOR AUTOMATION (AGL-3281), sent as
 * `x-vercel-protection-bypass` on every request these functions make to a
 * Vercel-hosted origin of ours.
 *
 * `PROBE_TOKEN` above is matched by a CUSTOM firewall rule, and custom rules
 * are the wrong tool for the failure that prompted this. On 2026-09-19 the
 * console and the plugin job runner answered 403 with the Security
 * Checkpoint page for fifteen hours — 65 of the 95 ERROR log entries that
 * week — while the `Cron bypass` and `Plugin job runner bypass` rules were
 * in place and, probed afterwards, working. What a custom rule cannot
 * exempt is ATTACK CHALLENGE MODE, which challenges everything at the edge
 * ahead of them; the status is the tell, 403 under attack mode against the
 * 429 the bot-protection rule answers with normally.
 *
 * This secret is the one thing Vercel honours above it. Generated per
 * project (`automation-bypass` scope, same value on the console and the
 * tenant so rotating it is one act) and verified against a protected
 * deployment URL, which answers 302 without the header and 200 with it.
 *
 * ABSENT MEANS NOT SENT, exactly as for `PROBE_TOKEN` and for the same
 * reason: a self-hoster with no Vercel firewall in front of their console
 * needs nothing here, and `defineSecret` would make the function
 * undeployable for them.
 */
const VERCEL_BYPASS = process.env.AGLYN_VERCEL_BYPASS?.trim()

/** The headers that get a request of ours past our own edge, when configured. */
function edgeBypassHeaders(): Record<string, string> {
  return {
    ...(PROBE_TOKEN ? { 'x-aglyn-probe': PROBE_TOKEN } : {}),
    ...(VERCEL_BYPASS ? { 'x-vercel-protection-bypass': VERCEL_BYPASS } : {}),
  }
}

/**
 * How long one beat waits on the tenant job runner (AGL-3281).
 *
 * Below the function's own 120s so a hung runner is reported rather than
 * silently eating the whole budget, and well above any honest run: the
 * runner answers with what it RAN, and a minute's work is seconds of it.
 */
const JOB_RUNNER_REQUEST_TIMEOUT_MS = 90_000

/**
 * The platform's job beat (AGL-1159).
 *
 * `/api/plugins/run-jobs` has existed since AGL-435 and was built for exactly
 * this — "cloud cron, uptime pinger, GitHub Action, anything that can POST on
 * a beat". Nothing ever POSTed. `PLUGIN_JOBS_SECRET` was never set in
 * production, so the route returned 501 and **no scheduled job has ever run**:
 * not scheduled publishing, and not the bookings `expire-stale-holds` job that
 * has been registered and dark since AGL-435.
 *
 * Vercel cron was not an option — the Aglyn team is on the Hobby plan, which
 * caps crons at roughly daily, and scheduled publishing is supposed to be
 * accurate to the minute.
 *
 * Every-minute, because that is the resolution scheduled publishing promises.
 * The work itself is bounded per beat (the runner skips jobs that are not due,
 * and each job batches), so the cost is one small request per minute.
 */
export const pluginJobsBeat = onSchedule(
  {
    ...SCHEDULED_WRAPPER_RESOURCES,
    schedule: 'every 1 minutes',
    timeZone: 'Etc/UTC',
    secrets: [PLUGIN_JOBS_SECRET],
    // A beat that overruns must not pile up behind itself: the next tick will
    // pick up whatever is still due, and overlapping runs would double-apply
    // work the runner assumes is sequential.
    retryCount: 0,
    timeoutSeconds: 120,
  },
  async () => {
    if (!JOB_RUNNER_URL) {
      // Deliberately an error rather than a silent return: a scheduled job
      // that does nothing is indistinguishable from one that is working until
      // somebody notices a post that never published (AGL-2176).
      logger.error(
        'plugin job beat skipped — set AGLYN_JOB_RUNNER_URL to a tenant ' +
          'origin on THIS deployment, e.g. ' +
          'https://sites.example.com/api/plugins/run-jobs. Until it is set, ' +
          'no scheduled publishing and no booking-hold expiry will run.',
      )
      return
    }

    /*
     * THE SAME EDGE-CHALLENGE RETRY THE CONSOLE CRONS HAVE (AGL-3281).
     *
     * This was a bare `fetch` that logged `plugin job runner refused` on any
     * non-OK status and returned, so the Vercel firewall's Security
     * Checkpoint — a 403 carrying an HTML page, aimed at the client rather
     * than at the request — cost this beat the whole minute. Thirty of them
     * on 2026-09-19, which is thirty minutes with no scheduled publishing and
     * no booking-hold expiry.
     *
     * The body is read once here because the challenge test needs it and a
     * `Response` body can only be read once; the JSON parse below reads the
     * text rather than the stream.
     */
    const { response, text } = await fetchPastEdgeChallenge(
      async () => {
        const answer = await fetch(JOB_RUNNER_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-plugin-jobs-secret': PLUGIN_JOBS_SECRET.value(),
            // The beat crosses the same edge the console crons do, and on
            // 2026-09-19 it was challenged for fifteen hours (AGL-3281).
            ...edgeBypassHeaders(),
          },
          // The runner decides what is due; this carries no instructions.
          body: '{}',
          // A beat that runs every minute must not spend two on one request.
          // Without this a hung runner burned the function's whole 120s
          // budget and reported nothing at all.
          signal: AbortSignal.timeout(JOB_RUNNER_REQUEST_TIMEOUT_MS),
        })
        return { response: answer, text: await answer.text().catch(() => '') }
      },
      {
        onRetry: ({ status, retryInMs }) =>
          logger.warn('plugin job runner challenged by the edge — retrying once', {
            status,
            retryInMs,
          }),
      },
    )

    if (!response.ok) {
      // Logged, not thrown. Throwing would retry a beat that is about to fire
      // again anyway, and a 501 (secret unset on the tenant) would then log an
      // error every minute forever.
      logger.error('plugin job runner refused', {
        status: response.status,
        body: text.slice(0, 2000),
      })
      return
    }

    const result = (() => {
      try {
        return JSON.parse(text) as { ran?: unknown[] } | null
      } catch {
        return null
      }
    })()
    // Quiet on the common case — most minutes have nothing due, and an
    // every-minute function that logs unconditionally buries everything else.
    if (result?.ran?.length) {
      logger.info('plugin jobs ran', { ran: result.ran })
    }
  },
)

/*==============================================================
 * THE CONSOLE'S HIGH-FREQUENCY CRONS (AGL-1617)
 *=============================================================*/

/**
 * The schedule the two routes below are driven on, five-field UTC cron.
 *
 * Pinned as a named constant because `scheduled-crons-wiring.spec.ts` reads
 * this file as text and asserts it against `SCHEDULED_JOBS` — the inventory
 * `/api/health/crons` judges these jobs against. A schedule changed here and
 * not there would silently redefine what "on time" means.
 */
const CONSOLE_FAST_CRON_SCHEDULE = '*/15 * * * *'

/**
 * WHY THESE TWO ARE NOT ON GITHUB ACTIONS ANY MORE.
 *
 * They were, until AGL-1617. GitHub coalesces and silently DROPS scheduled
 * triggers under load, and it does so per workflow — `scheduled-crons.yml`
 * carried fourteen `- cron:` entries and each run served exactly one, resolved
 * from `github.event.schedule`. Measured over 2026-08-22..24: the workflow
 * should have fired at least seven times an hour from the every-15-minute and
 * every-20-minute entries alone and actually fired **two to four**, a delivery
 * rate under 40%.
 * Because the surviving runs were split across both schedules, the campaign
 * processor specifically went **104 minutes** without a beat on 2026-08-24 —
 * on a fifteen-minute schedule — and the `scheduled-jobs` uptime monitor
 * correctly 503ed.
 *
 * That is not a monitoring artifact and not something a longer grace fixes:
 * `/product/marketing` SELLS "Schedule campaigns and overlays ahead of time",
 * the processor claims at most ten due campaigns per invocation, and a
 * backlog only drains at 40/hour while the schedule actually holds.
 *
 * The contrast was in the same health payload the whole time: `pluginJobsBeat`
 * above runs on Cloud Scheduler at `every 1 minutes` and reported an age of
 * zero. Cloud Scheduler is punctual; GitHub's scheduler is best-effort and
 * says so. So the frequent jobs move to the punctual runner and the daily and
 * weekly ones — for which an hour of drift is nothing — stay where they are.
 *
 * ONE function for both, not two: it is one Cloud Scheduler job rather than
 * two (the free tier is three jobs per billing account and `pluginJobsBeat`
 * already holds one), and the two routes are independent below, so neither can
 * stop the other. `finish-domain-attachments` moves from every twenty minutes
 * to every fifteen in the process, which is the direction AGL-2010 argued for
 * anyway — the customer is sitting there waiting for their site.
 *
 * THIS FUNCTION WRITES NO BEAT, deliberately. Each ROUTE stamps its own
 * `platformCronBeats/{jobId}` when it is invoked, so a tick that fired
 * perfectly and got a 401 back leaves no mark and `/api/health/crons` goes red
 * — which is correct. A beat written up here would mean "the scheduler is
 * alive", and the scheduler being alive is not the thing anyone downstream
 * needs to be true.
 */
const CONSOLE_FAST_CRON_ROUTES: readonly string[] = [
  '/api/campaigns/process-scheduled',
  '/api/admin/finish-domain-attachments',
  '/api/lists/materialize',
  /*
   * The publish outbox drain (AGL-2575).
   *
   * Publishing a screen is a client Firestore write, so the cache-drop
   * announce is a fetch from the publishing tab and a tab that closes
   * mid-flight strands it — the page stays stale for the hour-long document
   * TTL and nothing records that it happened. The publish now writes the
   * announce down in the same batch as the routing map; this is what fires
   * the ones no tab ever managed to.
   *
   * A console route rather than a job on the platform beat for the same
   * reason its neighbours are: it holds `REVALIDATE_SECRET` and reaches the
   * tenant deployment, which is the console's side of that call.
   */
  '/api/admin/drain-publish-outbox',
  /*
   * The sending-domain sweep belongs on a runner rather than on nothing.
   *
   * It is a console route because issuing a DKIM key needs a full-access
   * mail-provider credential and writing the zone needs `VERCEL_TOKEN`,
   * neither of which the tenant runtime may hold — so the platform job beat,
   * which runs in the tenant app, cannot carry it. `CRON_SECRET` and this
   * function are the console-side equivalent. (The credential's own name is
   * deliberately absent here: `sending-domain-credential-isolation.spec.ts`
   * refuses it outside the console app, mention included.)
   *
   * Frequent rather than daily for the same reason `finish-domain-attachments`
   * is: a site's claim buys nothing until the vendor work behind it finishes,
   * and this sweep is the only thing that does it.
   *
   * What waits is the site's REPUTATION rather than its mail. An unverified
   * platform subdomain falls through to the shared pool, so receipts and
   * password resets keep going the whole time; what does not go is marketing,
   * which may not leave on the pool at all. So the cost of a slow beat is a
   * paying merchant who cannot run a campaign yet, and fifteen minutes is what
   * keeps that measured in minutes rather than in a day.
   */
  '/api/admin/provision-sending-domains',
  /*
   * Every console job a PLUGIN declares (AGL-2981), behind one route.
   *
   * A plugin whose scheduled work holds something only the console may hold
   * — a provider key, a sealed grant to a person's mailbox — declares the job
   * in its own code, and this route runs whatever is declared, each job
   * stamping its own mark for `/api/health/crons`. So this list names no
   * plugin and never grows for one: a plugin adding a job adds nothing here,
   * and needs no deploy of this function.
   */
  '/api/admin/plugin-crons',
  /*
   * Every consent group change still in flight (AGL-3320). The console's
   * editor works a change while its tab is open; this finishes the ones whose
   * tab was closed — the carry, the flip, the re-home and the delayed sweep —
   * so an abandoned change never holds the next one off.
   */
  '/api/admin/consent-group-changes',
  /*
   * The operator alerts tick (AGL-3377): asks every health endpoint so a
   * degraded check alerts the operator with no external monitor attached,
   * flags support tickets past their response time, and sends the daily
   * operator digest once its hour has passed.
   */
  '/api/admin/operator-alerts/tick',
  /*
   * The automatic security holds (AGL-3450). The page screen runs where a
   * page is composed — mostly the published-site runtime, which may not hold
   * the lockdown path — so a held page from a young workspace only RECORDS
   * the hold, and this places it: the workspace, the site and the account,
   * as `security`. Fifteen minutes is how long a held phisher's account can
   * keep working before it is locked; the page itself is already held.
   */
  '/api/admin/security-holds',
  /*
   * The import sweep (AGL-3524). The import wizard drives Apply from the
   * browser, a budgeted request at a time; a tab that closes leaves the job
   * `applying` where it stopped. This resumes it, so an import someone
   * started finishes whether or not they stayed on the page.
   */
  '/api/admin/transfer-jobs',
]

/** What one POST to a cron route settled as. */
interface ConsoleCronChunk {
  /** The request was accepted (200 or 207). A refusal is already logged. */
  accepted: boolean
  /** The edge's challenge page answered, so the route never ran. */
  challenged: boolean
  /** 207 — finished, and something in it needs a person. */
  partial: boolean
  /** The sweep has no further chunk. A route that does not chunk is done. */
  done: boolean
  nextCursor: string | null
}

/**
 * How long one POST waits for a route to answer, unless its caller says
 * otherwise: longer than any console cron route may run.
 */
const CONSOLE_CRON_REQUEST_TIMEOUT_MS = 240_000

/**
 * One POST. `cursor` resumes a chunked sweep (AGL-1141), exactly the body
 * `scheduled-crons.yml` sends: `{"cursor":"…"}`, and `{}` for a first call.
 */
async function postConsoleCron(
  route: string,
  cursor: string | null = null,
  timeoutMs: number = CONSOLE_CRON_REQUEST_TIMEOUT_MS,
): Promise<ConsoleCronChunk> {
  const url = `${CONSOLE_URL}${route}`
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-cron-secret': CONSOLE_CRON_SECRET.value(),
    ...edgeBypassHeaders(),
  }

  const refused: ConsoleCronChunk = {
    accepted: false,
    challenged: false,
    partial: false,
    done: true,
    nextCursor: null,
  }

  const attempt = async () => {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      // The routes treat a bodyless POST as their normal invocation; a body is
      // how `report-usage` and friends resume a sweep.
      body: cursor ? JSON.stringify({ cursor }) : '{}',
      // AGL-786. fetch would follow the redirect and drop `x-cron-secret` doing
      // it, turning a misconfigured origin into a request that 200s having
      // authenticated as nobody. Manual, so a 3xx is a status we can name.
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await response.text().catch(() => '')
    return { response, text }
  }

  // ONE retry, and only for the edge's challenge page (AGL-2642, shared with
  // the plugin job beat since AGL-3281). The Vercel firewall answers an
  // automated client it does not recognise with a Security Checkpoint page
  // before the request reaches the console at all, and that verdict is per
  // attempt: the same POST a few seconds later is routinely let through. A
  // route's own refusal — 401, 501, 500 — is not retried, because repeating
  // it repeats the refusal, and for a sweep that meters into Stripe a blind
  // repeat is worse than a miss. The second answer, whatever it is, goes
  // through the handling below unchanged, so a second challenge is reported
  // as `console cron refused` exactly as a first one was before this.
  const pastEdge = () =>
    fetchPastEdgeChallenge(attempt, {
      onRetry: ({ status, retryInMs }) =>
        logger.warn('console cron challenged by the edge — retrying once', {
          route,
          status,
          retryInMs,
        }),
    })
  let { response, text } = await pastEdge()
  // A JSON 429 — a rate limiter, not the edge — is retried a bounded number
  // of times (`rate-limit-retry.ts`). Nothing ran, so nothing can repeat.
  // A second edge challenge is NOT retried here: it stays reported, as the
  // one-retry rule in `edge-challenge.ts` argues.
  for (let retries = 0; ; retries += 1) {
    if (isEdgeChallenge(response.status, response.headers.get('content-type'), text)) break
    const retryInMs = rateLimitRetryDelayMs(
      response.status,
      response.headers.get('retry-after'),
      retries,
    )
    if (retryInMs === null) break
    logger.warn('console cron rate-limited — retrying', {
      route,
      status: response.status,
      retryInMs,
      retry: retries + 1,
    })
    await new Promise((resolve) => setTimeout(resolve, retryInMs))
    ;({ response, text } = await pastEdge())
  }
  if (response.status >= 300 && response.status < 400) {
    logger.error('console cron redirected — AGLYN_CONSOLE_URL is not the host that serves the console', {
      route,
      status: response.status,
      location: response.headers.get('location') ?? '',
    })
    return refused
  }
  if (!response.ok && response.status !== 207) {
    logger.error('console cron refused', { route, status: response.status, body: text.slice(0, 2000) })
    return {
      ...refused,
      challenged: isEdgeChallenge(response.status, response.headers.get('content-type'), text),
    }
  }
  if (response.status === 207) {
    // "Finished this chunk, and something in it needs a person" — the same
    // meaning the workflow gives it. The sweep CONTINUES (the cursor has
    // already moved past the failures) so one bad org cannot both stall the
    // run and go unnoticed; it must simply not read as success.
    logger.error('console cron chunk finished with failures (207)', {
      route,
      body: text.slice(0, 2000),
    })
  }

  const compact = text.replace(/\s/g, '')
  const done = !compact.includes('"done":false')
  const match = /"nextCursor":"([^"]*)"/.exec(compact)
  return {
    accepted: true,
    challenged: false,
    partial: response.status === 207,
    done,
    nextCursor: match?.[1] ?? null,
  }
}

/**
 * The chunk ceiling, mirroring `scheduled-crons.yml`. A sweep that has not
 * finished in fifty chunks is not a slow sweep, it is a loop.
 */
const CRON_SWEEP_MAX_CHUNKS = 50

/**
 * Drive one cron route to completion, following `nextCursor`.
 *
 * The workflow has always looped; this caller used to refuse to, and said so
 * loudly, because neither high-frequency route chunks. The daily routes do —
 * `report-usage` returns `done:false` with a cursor whenever a sweep outgrows
 * one invocation — so a caller that stopped after the first chunk would
 * report half the platform and leave the rest unmetered, silently.
 *
 * Answers whether the edge turned the FIRST request away, which is the one
 * case where nothing at all has run (AGL-4341).
 */
async function sweepConsoleCron(
  route: string,
  timeoutMs: number = CONSOLE_CRON_REQUEST_TIMEOUT_MS,
): Promise<boolean> {
  let cursor: string | null = null
  let partial = false
  for (let chunk = 1; chunk <= CRON_SWEEP_MAX_CHUNKS; chunk += 1) {
    const result = await postConsoleCron(route, cursor, timeoutMs)
    if (!result.accepted) return result.challenged && chunk === 1
    partial = partial || result.partial
    if (result.done) {
      logger.debug('console cron ok', { route, chunks: chunk, partial })
      return false
    }
    if (!result.nextCursor) {
      // The one shape that must never be retried blindly: without a cursor
      // the next call would re-read the same chunk for ever.
      logger.error('console cron returned done:false with no nextCursor', {
        route,
        chunk,
      })
      return false
    }
    cursor = result.nextCursor
  }
  logger.error('console cron sweep did not finish', {
    route,
    chunks: CRON_SWEEP_MAX_CHUNKS,
  })
  return false
}

/**
 * Drives the console's high-frequency cron routes on Cloud Scheduler.
 *
 * See `CONSOLE_FAST_CRON_ROUTES` above for why these two are here and the
 * daily/weekly jobs are not.
 */
export const consoleFastCrons = onSchedule(
  {
    ...SCHEDULED_WRAPPER_RESOURCES,
    schedule: CONSOLE_FAST_CRON_SCHEDULE,
    timeZone: 'Etc/UTC',
    secrets: [CONSOLE_CRON_SECRET],
    // No retry: the next tick is fifteen minutes away and both routes are
    // idempotent claim-and-work sweeps, so a retried tick can only duplicate
    // reads. A run that fails is visible as a silent job on /api/health/crons
    // within the grace, which is the signal that matters.
    retryCount: 0,
    timeoutSeconds: 540,
  },
  async () => {
    if (!CONSOLE_URL) {
      logger.error(
        'console cron beat skipped — set AGLYN_CONSOLE_URL to the origin that ' +
          'SERVES your console, e.g. https://app.example.com. Until it is set, ' +
          'no scheduled email campaign will send and no pending custom domain ' +
          'will finish attaching.',
      )
      return
    }
    if (!PROBE_TOKEN) {
      // Not fatal — a console with no bot protection in front of it needs
      // nothing here. Said once per tick so that a 429 below has an
      // explanation sitting next to it rather than three files away.
      logger.debug(
        'AGLYN_PROBE_TOKEN is not set; these POSTs will be challenged by ' +
          'Vercel Bot Protection on any host that has it enabled.',
      )
    }

    // allSettled, not a loop with awaits: one route that throws must not stop
    // the other from being called at all. They share nothing but a secret.
    const outcomes = await Promise.allSettled(
      CONSOLE_FAST_CRON_ROUTES.map((route) => sweepConsoleCron(route)),
    )
    outcomes.forEach((outcome, index) => {
      if (outcome.status === 'rejected') {
        logger.error('console cron threw', {
          route: CONSOLE_FAST_CRON_ROUTES[index],
          error: String(outcome.reason),
        })
      }
    })
  },
)

/*==============================================================
 * THE AI JOBS BEAT (AGL-3026)
 *=============================================================*/

/**
 * Every minute, five-field UTC cron — the same string the `ai-jobs-beat` row
 * of `SCHEDULED_JOBS` holds, which `scheduled-crons-wiring.spec.ts` asserts.
 */
const CONSOLE_AI_JOBS_BEAT_SCHEDULE = '* * * * *'

/**
 * The AI plugin's beat, served by the console at its own route.
 *
 * A console route and not a job on `pluginJobsBeat` above, for the reason
 * the sending-domain sweep gives: every AI step calls the provider, and the
 * provider's key is held by the console alone. The tenant app serves every
 * published site and holds no such key, so a step it ran could only fail.
 *
 * Its own job and not a route on `consoleFastCrons`, for two reasons. The
 * resolution: a step handed back by a budget, and every page pass after the
 * first, waits for the next beat, and a quarter hour between sections of one
 * page is not a product. And the time: one sweep may run for most of five
 * minutes, where the fast routes share a tick and each finishes in seconds.
 */
const CONSOLE_AI_JOBS_BEAT_ROUTE = '/api/admin/ai-jobs-beat'

/**
 * How long a beat's POST waits: the route's 300 s `maxDuration`, with room
 * for the answer to arrive. A beat still running when the next minute fires
 * overlaps it by design — each sweep claims steps under its own lease owner,
 * so two beats never run one step.
 */
const CONSOLE_AI_JOBS_BEAT_TIMEOUT_MS = 320_000

/**
 * Drives the AI jobs beat on Cloud Scheduler, every minute.
 *
 * No retry, like every console cron here: the next tick is a minute away,
 * and a failed beat shows as a silent job on `/api/health/crons`. The route
 * stamps that job's mark itself, so this function writes none.
 */
export const consoleAiJobsBeat = onSchedule(
  {
    ...SCHEDULED_WRAPPER_RESOURCES,
    schedule: CONSOLE_AI_JOBS_BEAT_SCHEDULE,
    timeZone: 'Etc/UTC',
    secrets: [CONSOLE_CRON_SECRET],
    retryCount: 0,
    // A POST at its full wait, after a challenged first attempt and the
    // retry's delay (AGL-2642).
    timeoutSeconds: 360,
  },
  async () => {
    if (!CONSOLE_URL) {
      logger.error(
        'AI jobs beat skipped — set AGLYN_CONSOLE_URL to the origin that ' +
          'SERVES your console, e.g. https://app.example.com. Until it is set, ' +
          'no AI generation job gets past its first step.',
      )
      return
    }
    try {
      await sweepConsoleCron(CONSOLE_AI_JOBS_BEAT_ROUTE, CONSOLE_AI_JOBS_BEAT_TIMEOUT_MS)
    } catch (error) {
      // A POST that never answered — the wait ran out, or the connection
      // failed. Named, like the fast routes' throws, rather than left to read
      // as an anonymous function failure.
      logger.error('console cron threw', {
        route: CONSOLE_AI_JOBS_BEAT_ROUTE,
        error: String(error),
      })
    }
  },
)

/*==============================================================
 * THE RENDER MONITOR (AGL-3568)
 *=============================================================*/

/**
 * Every five minutes, five-field UTC cron — the same string the
 * `render-monitor` row of `SCHEDULED_JOBS` holds, which
 * `scheduled-crons-wiring.spec.ts` asserts.
 *
 * On 2026-10-05 every uncached published page hung for 28 minutes and the
 * only page monitor that fetched over HTTP was the GitHub uptime probe, whose
 * fifteen-minute schedule GitHub ran four times that day. A detector is only
 * as fast as its scheduler, so this one is on the punctual runner.
 */
const CONSOLE_RENDER_MONITOR_SCHEDULE = '*/5 * * * *'

/**
 * The console route that fetches each watched site's uncached pages and
 * raises the operator alert. A console route and not a fetch from here, so
 * the alert goes through the operator-alert registry with everything else
 * and a person can run the same check by hand.
 */
const CONSOLE_RENDER_MONITOR_ROUTE = '/api/admin/render-monitor'

/**
 * How long the POST waits: the route's 60 s `maxDuration`, with room for the
 * answer to arrive.
 */
const CONSOLE_RENDER_MONITOR_TIMEOUT_MS = 75_000

/**
 * Drives the render monitor on Cloud Scheduler.
 *
 * Its own job rather than a route on `consoleFastCrons`, because fifteen
 * minutes is the cadence that missed the outage it exists for: two failing
 * runs at five minutes alert inside ten. No retry, like every console cron
 * here; the next tick is five minutes away, and the route stamps its own
 * beat, so a monitor that stops is itself a red row on `/api/health/crons`.
 */
export const consoleRenderMonitor = onSchedule(
  {
    ...SCHEDULED_WRAPPER_RESOURCES,
    schedule: CONSOLE_RENDER_MONITOR_SCHEDULE,
    timeZone: 'Etc/UTC',
    secrets: [CONSOLE_CRON_SECRET],
    retryCount: 0,
    // A POST at its full wait, after a challenged first attempt and the
    // retry's delay (AGL-2642).
    timeoutSeconds: 120,
  },
  async () => {
    if (!CONSOLE_URL) {
      logger.error(
        'render monitor skipped — set AGLYN_CONSOLE_URL to the origin that ' +
          'SERVES your console, e.g. https://app.example.com. Until it is set, ' +
          'nothing notices a published site that stops rendering pages.',
      )
      return
    }
    try {
      await sweepConsoleCron(CONSOLE_RENDER_MONITOR_ROUTE, CONSOLE_RENDER_MONITOR_TIMEOUT_MS)
    } catch (error) {
      logger.error('console cron threw', {
        route: CONSOLE_RENDER_MONITOR_ROUTE,
        error: String(error),
      })
    }
  },
)


/*==============================================================
 * THE CONSOLE'S DAILY CRONS
 *=============================================================*/

/**
 * WHY THESE MOVED TOO.
 *
 * AGL-1617 moved the frequent sweeps here and left the daily ones on GitHub
 * Actions, on the reasoning that "an hour of GitHub's drift costs nothing and
 * the six-hour graces are honest". On 2026-08-27 that reasoning failed: the
 * workflow's 02:00 and 03:00 schedules did not fire until 12:25 and 13:56 —
 * ten and eleven hours late — and the 04:00, 07:00 and 08:00 schedules did not
 * fire at all. `run-erasures`, `report-usage-current` and `usage-alerts` went
 * silent for thirty-plus hours and the uptime monitor correctly went red.
 *
 * Every run that DID fire succeeded. Nothing was broken but the dispatch, and
 * dispatch is the one part of GitHub's scheduler that is documented as
 * best-effort. In the same window both Cloud Scheduler jobs beat within a
 * minute of every tick, as they have since AGL-1617.
 *
 * What these jobs drive is not tolerant of a lost day: `report-usage` is the
 * only run that meters a closed month into Stripe, and `run-erasures` is a
 * deletion a customer has asked for with a clock running on it.
 *
 * ONE FUNCTION PER JOB, unlike the fast pair. Their times are staggered on
 * purpose — `report-usage-current` at 07:00 is deliberately an hour ahead of
 * `usage-alerts` so the budget evaluation reads a figure computed today — and
 * one function per schedule keeps those times exactly as `SCHEDULED_JOBS`
 * describes them, so `/api/health/crons` judges the same job it did before.
 * It also gives each sweep its own 540-second budget rather than five of them
 * sharing one.
 *
 * ⚠️ These routes must be scheduled in EXACTLY ONE place. `report-usage`
 * meters into Stripe, so a day on which both runners fired would be a day
 * customers were billed twice — which is why the matching `- cron:` entries
 * leave `scheduled-crons.yml` in the same commit that adds these.
 */
const CONSOLE_DAILY_CRONS = {
  'report-usage': {
    schedule: '0 2 * * *',
    route: '/api/billing/report-usage',
  },
  'audit-archive': {
    schedule: '0 3 * * *',
    route: '/api/admin/audit-archive',
  },
  'run-erasures': {
    schedule: '0 4 * * *',
    route: '/api/admin/run-erasures',
  },
  'report-usage-current': {
    schedule: '0 7 * * *',
    route: '/api/billing/report-usage?month=current',
  },
  'usage-alerts': {
    schedule: '0 8 * * *',
    route: '/api/billing/usage-alerts',
  },
  /*
   * AN HOUR AFTER `run-erasures`, and that ordering is the point.
   *
   * An erasure must never be held up by a mail provider or a DNS API, so it
   * records what it could not release and moves on. This is what collects
   * that debt — and what collects a site delete whose teardown the provider
   * refused, which `teardownSendingDomain` leaves "for the next pass".
   *
   * Daily rather than on the fifteen-minute job, because nothing waits on it:
   * a provider slot released four hours later costs nothing, while the
   * provisioning sweep beside it is what makes a new site able to send at
   * all. Daily also keeps a walk of every label claim to once a day.
   */
  'reap-sending-domains': {
    schedule: '0 5 * * *',
    route: '/api/admin/reap-sending-domains',
  },
  /*
   * ⛔ THE `?dryRun=0` IS WHAT ARMS IT (AGL-2585).
   *
   * `/api/admin/reap-unverified-orgs` erases whole workspaces, so unlike its
   * five siblings it reports rather than acts unless a caller says otherwise —
   * on a POST as much as on a GET. This is the one place that says otherwise,
   * which makes putting the sweep back into preview a four-character edit here
   * rather than a code change, and makes the fact that a scheduled job deletes
   * workspaces legible at the schedule instead of only inside the route.
   *
   * An hour after `run-erasures`, for the same ordering reason the sweep above
   * carries: it calls `eraseOrg`, and the erasure runner should be done first.
   */
  'reap-unverified-orgs': {
    schedule: '0 6 * * *',
    route: '/api/admin/reap-unverified-orgs?dryRun=0',
  },
  /*
   * The weekly insights (AGL-2915), served by the AI plugin. HOURLY since
   * AGL-4308: Monday from 06:00 makes the week's digests, which the AI jobs
   * beat writes over the next minutes, and every run delivers the written
   * ones to the people whose own hour ("Send my daily emails and
   * notifications at", 6:00 AM in their zone until they choose) has come.
   * Every other run reads one queue document and stops.
   */
  'ai-insights-digest': {
    schedule: '0 * * * *',
    route: '/api/admin/ai-insights-digest',
  },
  /*
   * The daily CRM digest (AGL-2619), HOURLY since AGL-4308: each member is
   * digested once their own chosen hour has come in their own zone, once per
   * local day (`orgs/{orgId}/crmDigests/{day}`). It ran on GitHub Actions at
   * 13:00 UTC, whose dispatch drifted it seven to eleven hours late — around
   * midnight for its readers — and could only ever pick one hour for
   * everybody. Five past, clear of the reminders' top of the hour.
   */
  'crm-daily-digest': {
    schedule: '5 * * * *',
    route: '/api/crm/daily-digest',
  },
  /*
   * The weekly summary (AGL-3867), HOURLY since AGL-4308: each person is sent
   * last week's figures on their own Monday at their own hour, once per week
   * (`orgs/{orgId}/weeklySummaries/{week}`, `done` per person, so a run after
   * they were told reads no figures). Was GitHub Actions, Mondays 13:00 UTC.
   */
  'weekly-summary': {
    schedule: '10 * * * *',
    route: '/api/admin/weekly-summary',
  },
  /*
   * HOURLY, and in this table anyway: nothing about `consoleDailyCron` is
   * daily except the name — one function, one schedule, one route. The CRM
   * task reminders (AGL-2659) send each task's reminder within the hour after
   * its time, which is the promise the task drawer makes.
   *
   * They started on GitHub Actions on the theory that an hour of drift was
   * inside that promise. The drift was not an hour: on 2026-09-28 the hourly
   * entry fired at 00:12 and 06:12 and nowhere between, so reminders were up
   * to six hours late and the row went red on `/api/health/crons`
   * (AGL-3351). Each run only claims reminders not yet stamped
   * `reminderSentAtMs`, so a manual dispatch beside this tick never sends one
   * twice.
   */
  'crm-task-reminders': {
    schedule: '0 * * * *',
    route: '/api/crm/task-reminders',
  },
  /*
   * HOURLY ACROSS THE FIRST TWO DAYS of the month, and idle for the rest
   * (AGL-2409). The route mails each org last month's usage summary in
   * resumable chunks, and every send asks the platform send-rate governor; a
   * run that meets the hourly ceiling stops without stamping the orgs it did
   * not reach, and the next hour's run mails exactly those. Forty-eight
   * windows are what let a low ceiling during a domain warm-up still drain
   * every org before the month's summaries would be lost.
   *
   * On GitHub Actions until 2026-10-01, when the hourly entry fired at 03:52
   * and 10:40 and nowhere between (AGL-3439): two of the forty-eight windows
   * gone by mid-morning, and the row red on `/api/health/crons`. `emailedAt`
   * on each org's rollup is the idempotence key, so a manual dispatch beside
   * this tick never mails an org twice.
   */
  'usage-email': {
    schedule: '0 * 1-2 * *',
    route: '/api/billing/usage-email',
  },
  /*
   * Hourly, at quarter past (AGL-3368): a workspace that crossed its hourly
   * allowance of risk notices gets ONE summary of the rest when its hour
   * closes. The next notice sends it too, but an attack that simply stops
   * sends no next notice, and the summary must still arrive.
   */
  'risk-notice-digests': {
    schedule: '15 * * * *',
    route: '/api/risk-notices/digests',
  },
  /*
   * Daily (AGL-3451): every live page's foreign links, looked up against
   * Google Web Risk again, because a credential harvester is often listed
   * only after the page linking to it went up. A page with a newly listed
   * link is held through the page review, and a young workspace's security
   * hold is placed in the same run. Chunked by site; the cache keeps a host
   * answered in the last twelve hours from being asked again.
   */
  'web-risk-recheck': {
    schedule: '30 9 * * *',
    route: '/api/admin/web-risk-recheck',
  },
  /*
   * Hourly at twenty past (AGL-3692): the getting-started emails. The
   * verification reminder is due an hour after sign-up, so this cannot be
   * daily. Each crossing is recorded on the account after its send, so a
   * manual dispatch beside this tick never mails one twice.
   */
  'retention-emails': {
    schedule: '20 * * * *',
    route: '/api/admin/retention-emails',
  },
  /*
   * Nightly (AGL-3780): the operator's own account holders, as hashed
   * addresses, kept in step with a customer-list audience on each ad account
   * whose variables are set. Sends nothing while `release_ad_audience_sync`
   * is off. Late in the US night, after the erasures and reapers above, so an
   * account erased today has left the audience by morning.
   */
  'ad-audience-sync': {
    schedule: '40 7 * * *',
    route: '/api/admin/ad-audience-sync',
  },
  /*
   * Daily at 14:15 UTC (09:15 America/Chicago), AGL-3959: each Site Care
   * request's billed hours against its Stripe invoice item and each month's
   * total against its statement; a difference raises
   * `billing.siteCareReconciliation`. On GitHub Actions until 2026-12-01,
   * when that entry had been firing seven to eleven hours late for two weeks
   * and dropped 2026-11-30 altogether, redding `/api/health/crons`. The
   * route only reads and alerts, deduped per workspace-month, so a manual
   * dispatch beside this tick raises nothing new.
   */
  'site-care-reconcile': {
    schedule: '15 14 * * *',
    route: '/api/admin/site-care/reconcile',
  },
  /*
   * Daily at 05:00 UTC (AGL-4339): the portable Firestore export. The nightly
   * Storage Transfer job copies it to the off-project bucket at about 09:30,
   * so this hour is what keeps that copy under a day and a half old. Weekly
   * on GitHub Actions until then, which left up to a week to lose with the
   * project. The route only starts the export; a second run on the same day
   * writes a second complete copy and nothing else.
   */
  'firestore-export': {
    schedule: '0 5 * * *',
    route: '/api/admin/firestore-export',
  },
} as const

/**
 * One scheduled function for one console route.
 *
 * RETRIED WHEN THE FUNCTION NEVER RAN, AND ONLY THEN (AGL-3580). Scheduler
 * retries a tick only when the invocation itself fails, and this handler
 * throws in one case, below: a route that refuses, answers 5xx or times out is logged as
 * `console cron refused` and the tick ends in success, so it is NOT retried
 * and still reads as a silent job on `/api/health/crons`. That visibility is
 * the signal that matters, and a retry must never hide a refusing route.
 *
 * What is retried is the call Cloud Run turns away before any code runs.
 * Every `firebase deploy --only functions` does that for about a minute (the
 * scheduler's call is answered "The request was not authenticated" while the
 * services are replaced): 2026-09-17 05:49Z, 09-20 04:34Z, 09-28 13:13Z and
 * 10-05 18:31Z. A daily job whose one fire lands in that minute misses its
 * only run of the day, `/api/health/crons` reds it 90 minutes later, and it
 * stays red until the next day's fire or a hand-run — the public `Scheduled
 * jobs` monitor read that as an outage for 5 h 20 min on 2026-09-07. Nothing
 * ran, so a retry a minute later cannot duplicate any work.
 *
 * The one answer that IS retried inside the invocation is the edge's
 * challenge page, because the route never ran and there is nothing to
 * duplicate: once after seven seconds in `postConsoleCron` (AGL-2642), then
 * for about twenty minutes in `outlastEdgeChallenge` (AGL-4341). On
 * 2026-12-24 a challenge outlasted the seven seconds, `run-erasures` ended in
 * success without having run, and nothing tried again. A job still challenged
 * after the waits THROWS, so Scheduler retries it and its failed attempt
 * pages. A challenge part-way through a chunked sweep does neither: a rerun
 * would start the sweep again from the top.
 */
function consoleDailyCron(job: keyof typeof CONSOLE_DAILY_CRONS) {
  const { schedule, route } = CONSOLE_DAILY_CRONS[job]
  return onSchedule(
    {
      ...SCHEDULED_WRAPPER_RESOURCES,
      schedule,
      timeZone: 'Etc/UTC',
      secrets: [CONSOLE_CRON_SECRET],
      // A deploy refuses calls for about a minute; three tries a minute or
      // more apart outlast it. See above for why only refusals retry.
      retryCount: 3,
      minBackoffSeconds: 60,
      maxBackoffSeconds: 300,
      // The waits of `outlastEdgeChallenge`, then the 540 seconds a sweep has
      // always had. The most a scheduled function may ask for.
      timeoutSeconds: 1800,
    },
    async () => {
      if (!CONSOLE_URL) {
        logger.error(
          `console daily cron ${job} skipped — set AGLYN_CONSOLE_URL to the ` +
            'origin that SERVES your console, e.g. https://app.example.com.',
        )
        return
      }
      const pastEdge = await outlastEdgeChallenge(
        async () => {
          // A POST that threw may have reached the route, so it is logged and
          // never tried again.
          try {
            return await sweepConsoleCron(route)
          } catch (error) {
            logger.error('console cron threw', { route, error: String(error) })
            return false
          }
        },
        {
          onWait: ({ retryInMs, attempt }) =>
            logger.warn('console cron still challenged by the edge — waiting', {
              route,
              retryInMs,
              attempt,
            }),
        },
      )
      // Nothing ran, so Scheduler may safely run the whole job again.
      if (!pastEdge) throw new Error(`console daily cron ${job} never got past the edge challenge`)
    },
  )
}

export const consoleReportUsage = consoleDailyCron('report-usage')
export const consoleAuditArchive = consoleDailyCron('audit-archive')
export const consoleRunErasures = consoleDailyCron('run-erasures')
export const consoleReportUsageCurrent = consoleDailyCron('report-usage-current')
export const consoleUsageAlerts = consoleDailyCron('usage-alerts')
export const consoleReapSendingDomains = consoleDailyCron('reap-sending-domains')
export const consoleReapUnverifiedOrgs = consoleDailyCron('reap-unverified-orgs')
export const consoleAiInsightsDigest = consoleDailyCron('ai-insights-digest')
export const consoleCrmDailyDigest = consoleDailyCron('crm-daily-digest')
export const consoleWeeklySummary = consoleDailyCron('weekly-summary')
export const consoleCrmTaskReminders = consoleDailyCron('crm-task-reminders')
export const consoleRiskNoticeDigests = consoleDailyCron('risk-notice-digests')
export const consoleUsageEmail = consoleDailyCron('usage-email')
export const consoleWebRiskRecheck = consoleDailyCron('web-risk-recheck')
export const consoleRetentionEmails = consoleDailyCron('retention-emails')
export const consoleAdAudienceSync = consoleDailyCron('ad-audience-sync')
export const consoleSiteCareReconcile = consoleDailyCron('site-care-reconcile')
export const consoleFirestoreExport = consoleDailyCron('firestore-export')

/*==============================================================
 * THE SIGNUPS LOCK, AT ACCOUNT CREATION (AGL-1531)
 *=============================================================*/

/**
 * Admin SDK, initialised once and lazily.
 *
 * Top-level `initializeApp()` would run on every cold start of every
 * function in this package, including the every-minute job beat that has no
 * use for it. `getApps()` makes a second call a no-op, which is what lets
 * the beat and the blocking function share one process safely.
 */
function firestore() {
  if (getApps().length === 0) initializeApp()
  return getFirestore()
}

/**
 * `lockdowns/feature--signups` — the SAME document the staff panic page
 * writes through /api/admin/lockdown, spelled out because
 * `featureLockdownDocId('signups')` lives in a library this package cannot
 * import. Pinned by the wiring guard: a typo here would produce a valve that
 * reads a document nothing ever writes, and therefore never refuses
 * anything, silently and forever.
 */
const SIGNUPS_LOCK_COLLECTION = 'lockdowns'
const SIGNUPS_LOCK_DOC = 'feature--signups'

/**
 * The lock read, as ONE function, so the warm-up below and the handler
 * cannot end up reading different documents.
 */
async function readSignupsLock(): Promise<{ untilMs?: number } | null> {
  const snapshot = await firestore()
    .collection(SIGNUPS_LOCK_COLLECTION)
    .doc(SIGNUPS_LOCK_DOC)
    .get()
  return snapshot.exists ? (snapshot.data() as { untilMs?: number }) : null
}

/**
 * The entry point Cloud Run names in `FUNCTION_TARGET` for the container
 * that serves the blocking function. Pinned to the export below by the
 * wiring guard, because a rename that missed this string would leave a
 * warm-up that silently never runs and a cold read back on the critical
 * path.
 */
const SIGNUPS_LOCK_WARM_TARGET = 'beforeSignupCreate'

/** Tells "the warm read failed" apart from "there is no lock document". */
const WARM_READ_FAILED = Symbol('signups lock warm read failed')

/**
 * PAY THE COLD-START COST BEFORE THE REQUEST, NOT INSIDE ITS BUDGET
 * (AGL-2581).
 *
 * The first Firestore read in a container is not one round trip: it is
 * `initializeApp`, a metadata-server token fetch and a fresh gRPC channel,
 * and on a cold instance that is most of what the read costs. Cloud Run
 * starts the container and waits for it to listen before routing a request
 * to it, so work started here runs in that gap rather than inside the
 * handler's timeout.
 *
 * Gated on the target because this module is loaded by every function in
 * this package and again by the deploy-time trigger scan: an ungated read
 * would charge the every-minute job beat for a document it never uses, and
 * would run against whatever credentials the deploying machine happens to
 * carry.
 *
 * Consumed once. It answers the FIRST account creation this instance sees —
 * the only one whose read is cold — and every later one reads live, so a
 * lever pulled after the container started is still seen.
 */
let warmSignupsLock:
  | Promise<{ untilMs?: number } | null | typeof WARM_READ_FAILED>
  | undefined =
  process.env.FUNCTION_TARGET === SIGNUPS_LOCK_WARM_TARGET
    ? readSignupsLock().then(
        (state) => state,
        () => WARM_READ_FAILED,
      )
    : undefined

/**
 * THE SIGNUPS-LOCK EVENT MARKER (AGL-2583).
 *
 * Until this existed, everything this function decides left one trace: a
 * `logger.warn` on Cloud Run stderr that nothing alerts on. AGL-2581 refused
 * every account creation on the platform for three days from launch day and
 * no monitor moved, because the one check whose literal subject is "signup
 * refusals" reads `rateLimits/signupRefused_*` markers and the only writer of
 * those was the rate limiter — a control this function decides in front of
 * and never reaches. So the blocking function now writes the marker itself,
 * in the same collection with the same fields, and the existing check covers
 * this door for free.
 *
 * TWO EVENTS, ONE DOCUMENT, SEPARATE FIELDS. A refusal increments `refusals`
 * and its cause under `byReason`. An admission made BLIND — the lock could
 * not be read and nothing remembered said it was pulled — increments
 * `unreadable` instead, and never `refusals`, because it did not refuse
 * anybody and a count that conflated the two would misreport both. They share
 * the document and the `refusedAtMs` stamp so one range query sees both.
 *
 * These literals are spelled out rather than imported because `cloud/
 * functions` is a plain npm package outside the nx workspace and can resolve
 * only firebase-admin and firebase-functions — the same constraint that gave
 * `signups-lock.ts` its copied region.
 * `apps/console/specs/signup-refusal-marker-wiring.spec.ts` compares these
 * against `rate-limit-store.ts` and `health-report.ts` and fails on any
 * divergence, because a marker written under a name nothing reads is
 * indistinguishable from no marker at all — which is the exact failure this
 * whole issue is about.
 */
const REFUSAL_COLLECTION = 'rateLimits'
const REFUSAL_DOC_PREFIX = 'signupRefused_'
const REFUSAL_BUCKET_MS = 60_000
const REFUSAL_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

/**
 * How long the marker write may take before the decision proceeds without it.
 *
 * AWAITED, not fire-and-forget. A Cloud Function's process can be frozen the
 * moment its handler returns, so a promise left running is a promise that may
 * never reach Firestore — and a breadcrumb that only lands sometimes is worse
 * than none, because the count it feeds an alarm would be silently low.
 *
 * Bounded tightly because the `unreadable` case means Firestore reads are
 * already failing, so this write is the second thing likely to hang on the
 * same outage — and on that path it is spent on a signup that SUCCEEDS.
 * Identity Platform gives the blocking function a fixed window and the lock
 * read may already have spent 2.5s of it; one more second keeps the total
 * comfortably inside, and the decision stands either way.
 */
const REFUSAL_WRITE_TIMEOUT_MS = 1_000

/**
 * Record one signups-lock event where the health check can see it.
 *
 * `field` is `refusals` for a refusal and `unreadable` for an admission made
 * blind; `cause` splits the refusals under `byReason` and is absent for the
 * blind admission, which refused nobody and so belongs in no refusal split.
 *
 * `FieldValue.increment` with a merge, matching the AGL-1921 marker rather
 * than the AGL-1907 read-modify-write transaction: increments are commutative
 * server-side, so several instances deciding at once converge on one minute's
 * document without contending — which matters precisely here, since what this
 * counts arrives in waves.
 *
 * Nothing identifying is written. `cause` is `locked` or `held` and carries no
 * email, no uid, no provider and no tenant — the same blindness the verdict
 * itself has, and a requirement because the health body is public.
 *
 * Never throws: the decision below is the control, and failing to record it
 * must not turn a clean outcome into a platform error.
 */
async function recordSignupsLockEvent(
  field: 'refusals' | 'unreadable',
  cause?: string,
): Promise<void> {
  const nowMs = Date.now()
  const bucketStart = Math.floor(nowMs / REFUSAL_BUCKET_MS) * REFUSAL_BUCKET_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const write = firestore()
      .collection(REFUSAL_COLLECTION)
      .doc(`${REFUSAL_DOC_PREFIX}${bucketStart}`)
      .set(
        {
          [field]: FieldValue.increment(1),
          ...(cause ? { byReason: { [cause]: FieldValue.increment(1) } } : {}),
          refusedAtMs: nowMs,
          expiresAt: new Date(nowMs + REFUSAL_RETENTION_MS),
        },
        { merge: true },
      )
    await Promise.race([
      write,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('signups lock marker write timed out')),
          REFUSAL_WRITE_TIMEOUT_MS,
        )
      }),
    ])
  } catch {
    // The decision still stands and the log line beside it still records it.
    // Only the queryable copy is lost, and only for this one attempt.
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * The marker a client looks for to tell this refusal from any other. Identity
 * Platform hands every blocking-function error to the client as one generic
 * code, so the text is the only thing that carries which rule refused.
 */
const SSO_DOMAIN_REQUIRED_MARKER = 'sso-domain-required'

/**
 * REFUSE A GOVERNED-DOMAIN ACCOUNT OUTSIDE ITS SSO TENANT (AGL-1993, AGL-3877).
 *
 * An `@aglyn.com` address that signs in with "Continue with Google" or a
 * password lands in the PROJECT pool, which is a different user database from
 * the domain's SSO tenant. Nothing links the two, so the person ends up with a
 * second account under the same address, outside Workspace MFA and
 * offboarding. The session mint already refuses such an account; this stops
 * it being created at all.
 *
 * A separate gate from the signups lock below, on purpose. The lock must stay
 * blind to pool, provider and address so it can never be made to skip a door;
 * this rule is ABOUT the pool and the address, and it is configuration
 * (`AGLYN_SSO_REQUIRED_DOMAINS`, `AGLYN_SSO_EXEMPT_EMAILS`,
 * `AGLYN_SSO_DOMAIN_ENFORCEMENT` in this package's `.env`), empty and off by
 * default. Its decision is the shared region in `./sso-domain-policy`.
 */
function refuseSsoDomainCreation(
  user: { email?: string | null; tenantId?: string | null } | undefined,
): void {
  if (!ssoDomainCreationRefused({ email: user?.email, tenantId: user?.tenantId })) {
    return
  }
  logger.warn('account refused at creation: SSO required for this domain', {
    domain: domainOf(user?.email),
  })
  throw new HttpsError(
    'permission-denied',
    'This address has to sign in with single sign-on (SSO). Accounts on ' +
      `its domain cannot use a password or Google sign-in. (${SSO_DOMAIN_REQUIRED_MARKER})`,
  )
}

/**
 * The longest the alias check may hold an account creation. Identity
 * Platform gives a blocking function 7 seconds in all, and the signups lock
 * still has to read after this. Past the cap the account is admitted.
 */
const ALIAS_SIGNUP_TIMEOUT_MS = 2_000

/**
 * REFUSE AN ACCOUNT UNDER ANOTHER ACCOUNT'S VERIFIED ADDRESS (AGL-4041).
 *
 * The decision, and why it fails open, is `./alias-signup`. This is only
 * the Firestore and Auth reads it asks for, under a time cap. The refusal
 * names no account: the caller is anonymous until it signs in, and the
 * address alone must not tell them whose it is.
 */
async function refuseAliasSignup(
  user: { uid?: string | null; email?: string | null; tenantId?: string | null } | undefined,
): Promise<void> {
  if (!user) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const verdict = await Promise.race([
    aliasSignupVerdict(user, {
      indexOwner: async (address) => {
        const entry = await firestore().collection('emailIdentityIndex').doc(address).get()
        const uid = entry.exists ? entry.get('uid') : null
        return typeof uid === 'string' && uid ? uid : null
      },
      rowVerified: async (uid, address) => {
        const row = await firestore()
          .collection('users')
          .doc(uid)
          .collection('emails')
          .doc(address)
          .get()
        return row.exists && row.get('verified') === true
      },
      ownerExists: async (uid) => {
        try {
          await getAuth().getUser(uid)
          return true
        } catch (error) {
          if ((error as { code?: unknown })?.code === 'auth/user-not-found') return false
          throw error
        }
      },
    }),
    new Promise<{ refused: false; cause: 'unreadable' }>((resolve) => {
      timer = setTimeout(() => resolve({ refused: false, cause: 'unreadable' }), ALIAS_SIGNUP_TIMEOUT_MS)
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })

  if (verdict.cause === 'unreadable') {
    logger.warn('alias check unreadable at creation, account admitted', { cause: 'unreadable' })
  }
  if (!verdict.refused) return

  logger.warn('account refused at creation: address is on another account', {
    cause: verdict.cause,
  })
  throw new HttpsError(
    'permission-denied',
    'This email address is already added to another account, so no new ' +
      `account was created. (${EMAIL_ON_ANOTHER_ACCOUNT_MARKER})`,
  )
}

/**
 * REFUSE ACCOUNT CREATION WHILE THE SIGNUPS LOCK IS ENGAGED (AGL-1531).
 *
 * The lock already refused the session mint, the legal-acceptance recorder
 * and the signup-page doors — so a bot wave's accounts were unusable, but
 * they were still CREATED, accumulating in the pool and against the Auth
 * quotas. Account creation is client -> Firebase Auth: a blocking function
 * is the only thing that can sit in front of it, which is what this is.
 *
 * ONE CHOKEPOINT, THREE DOORS. `beforeUserCreated` fires for every way an
 * account can come into existence — email/password
 * (`createUserWithEmailAndPassword` on /signup), Google
 * (`signInWithPopup`/`signInWithRedirect` on /signup and /signin, which
 * create the account on first sign-in), and SAML/OIDC SSO (/sso). This
 * handler is deliberately blind to which: it reads no provider, no email and
 * no `event.data.tenantId`, so there is nowhere for a per-door carve-out to
 * be added later. AGL-1993's two pools are covered by the same blindness —
 * SSO creates into a per-org GCIP tenant pool and everything else into the
 * project pool, and this refuses either.
 *
 * CREATION ONLY. There is deliberately no `beforeUserSignedIn` sibling. That
 * one fires for EXISTING accounts, and registering it would put every
 * sign-in — including the permanent break-glass account of AGL-1888, whose
 * whole purpose is to be reachable when nothing else is — behind this read at
 * all. The lock stops accounts being born; it never stops one coming home.
 *
 * NO STAFF BYPASS, which is not an omission: an account being created has no
 * claim yet, so a bypass here could only ever fire on a misattributed one.
 * `lockdownFeatureStaffBypass('signups')` has said `false` since AGL-1510
 * for exactly this reason.
 *
 * Cost while the lever is off: one Firestore `get` per account created, plus
 * one per cold start of this function for the warm-up above — not per
 * sign-in, not per request. Nothing here is on a hot path.
 *
 * !!! DEPLOY: this only exists in production once `firebase deploy --only
 * functions` has run AND Identity Platform shows the `beforeCreate` trigger
 * registered. Merging changes nothing. The staff lockdown page reports
 * whether the trigger is registered, so the gap is visible rather than
 * assumed.
 */
export const beforeSignupCreate = beforeUserCreated(async (event) => {
  refuseSsoDomainCreation(event.data)
  await refuseAliasSignup(event.data)

  const verdict = await signupsCreationVerdict(async () => {
    // The warm-up answers at most one creation, and only if it succeeded;
    // clearing it first means a second creation cannot be served a stale
    // answer even if this one throws.
    const warmed = warmSignupsLock
    warmSignupsLock = undefined
    if (warmed !== undefined) {
      const state = await warmed
      if (state !== WARM_READ_FAILED) return state
    }
    return readSignupsLock()
  }, Date.now())

  if (!verdict.refused) {
    // An admission made blind is the one outcome nothing else records: the
    // account is created, the person sees nothing unusual, and this line is
    // the only sign that the lever could not be consulted. Without it a
    // Firestore read outage is indistinguishable from a quiet week.
    if (verdict.unreadable) {
      logger.warn('signups lock unreadable at creation, account admitted', {
        cause: 'unreadable',
      })
      // And as DATA (AGL-2583). This is the reading a log line could never
      // deliver: `/api/health/signup-volume` reds on a single one of these,
      // because "the platform decided the signups question without being
      // able to consult it" is never routine, and because it is the visible
      // edge of a Firestore read outage on the account-creation path. It
      // costs a bounded write on a signup that succeeded, which is the whole
      // point — the alternative is a read outage that looks like a quiet
      // week.
      await recordSignupsLockEvent('unreadable')
    }
    return
  }

  // Logged before the throw because a refusal is otherwise invisible: the
  // caller sees a generic Auth error and nothing on the Aglyn side records
  // that the brake bit. `cause` is the field that matters during an
  // incident — `held` means the refusal rests on an earlier read rather
  // than on the one just made.
  logger.warn('signup refused at creation', { cause: verdict.cause })

  // And again as DATA, where an alarm can reach it (AGL-2583). The line above
  // is findable by someone who already suspects something; this one is
  // counted by `/api/health/signup-volume`, which reds on a wave of refusals
  // of any cause.
  await recordSignupsLockEvent('refusals', verdict.cause)

  // THROWN, not returned. A returned value MODIFIES the user being created;
  // only a thrown error refuses the operation. A `return` here would be a
  // lock that runs, decides "refuse", and creates the account anyway.
  // ONE sentence for both causes. `held` rests on an earlier read and the
  // operator needs to know that (the log line above says so), but the person
  // at the signup form cannot act on the difference, and the freshness of
  // that reading is an operational detail that does not belong in an error
  // handed to an anonymous caller. The wording matches the `signups` notice
  // in the lockdown library so the two doors read alike.
  throw new HttpsError(
    'permission-denied',
    'New signups are temporarily paused. Existing accounts can sign in and ' +
      'work as usual.',
  )
})
