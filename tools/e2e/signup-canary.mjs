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
 * CAN A STRANGER SIGN UP RIGHT NOW? (AGL-2715)
 *
 * The only thing on this platform that answers that by DOING it. Every other
 * signup check is an inference: the auth doors assert Identity Platform is
 * reachable and refuses an account that cannot exist, `probeCreate` reads that
 * the platform is unlocked and a name is free, and the volume/refusal/drought
 * checks count what happened afterwards. On the day AGL-2714 paged, the
 * strongest thing any of them could say was "somebody got an account
 * recently", and recently was 24 hours ago.
 *
 * AGL-2581 is what that costs: signup refused every visitor for three days
 * while the monitor named for signups stayed green.
 *
 * ## The walk
 *
 * In a real browser, because it has to be. Identity Platform enforces App
 * Check and this project's provider is reCAPTCHA Enterprise, which has no
 * server-side equivalent: `accounts:signUp` from any script is refused
 * `401 Firebase App Check token is invalid`. That is the control working, not
 * a wall to climb.
 *
 * Fill the real signup form, submit, land on `/verify-email`, mint the
 * verification link, open the URL a person would click, arrive on the
 * workspace dashboard with an org provisioned, read it back out of Firestore —
 * then delete every artifact and prove each one is gone.
 *
 * A browser also means the edge is exercised for real. The walk carries no
 * bypass header of any kind, so if bot protection starts refusing visitors the
 * canary is refused with them. That is the point, and the reason this is not a
 * fetch script carrying the CI bypass that `uptime-probe.yml` uses.
 *
 * ## ⚠️ The one carve-out, and how it is covered
 *
 * An App Check **debug token** is injected before page scripts run, because
 * reCAPTCHA Enterprise is designed to score headless automation as a bot and
 * always will. Everything else in the journey is real; the attestation step is
 * not. So this canary CANNOT detect App Check being misconfigured for real
 * visitors.
 *
 * That is covered, not merely disclosed. `appCheckAttestationHealth` grades
 * `services/verification_count` — every request from every visitor — and one
 * canary request an hour against roughly a thousand a day cannot hold it
 * green. `app-check-debug-token.spec.ts` fails if that cover is ever deleted.
 *
 * ## Residue is a failure, even when the signup worked
 *
 * A canary that walks perfectly and does not clean up leaves a real org, a
 * real slug reservation and a real member roster on the production estate
 * every hour, forever. `reapedCleanly: false` is graded red by
 * `signupCanaryHealth` for exactly that reason. Every run also sweeps
 * residue left by a PREVIOUS run that died mid-walk, before it starts its
 * own — a crashed run must not accumulate.
 *
 * ## What this deliberately does NOT prove
 *
 * Email DELIVERY. The verification link is minted with the admin SDK rather
 * than read out of an inbox, so this asserts the redemption path and not that
 * the message arrived. Delivery is graded separately by the
 * `verificationDelivery` door on `/api/health/auth-doors`, against real
 * accounts, and duplicating it here would mean running a mailbox.
 *
 * ## The org it creates is real, and that is the point
 *
 * It bills nothing (a free workspace), and it is deleted within seconds. It
 * does briefly exist, and it does send the owner a welcome email — that is
 * the real signup path, and refusing to walk it is how you end up with a
 * check that proves nothing.
 *
 *   node tools/e2e/signup-canary.mjs
 *
 * Refuses to run without `SIGNUP_CANARY_ENABLE=1`, so it cannot be started by
 * accident from a shell that happens to have production credentials.
 */

import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { chromeExecutable } from './lib/chrome-executable.mjs'

const require = createRequire(import.meta.url)
// The repo's own reader, not a second copy: it owns the variable names and
// the newline unescaping the private key needs.
const { readServiceAccount, getServiceAccountToken, resolveStorageBucket } =
  await import('../scripts/lib/firebase-rules-api.mjs')
// Same principle for the bucket's CORS document: `check:upload-cors` already
// owns the read, the conditional write and the prune that refuses `*`.
const {
  CONSOLE_PROJECT,
  DEFAULT_WORKSPACE_DOMAIN,
  TEAM_SCOPE,
  fetchBucketCors,
  fetchProjectDomains,
  pruneUploadOrigins,
  uploadOriginFor,
  writeBucketCors,
} = await import('../scripts/lib/upload-cors-drift.mjs')
const { initializeApp, cert } = require('firebase-admin/app')
const { getFirestore } = require('firebase-admin/firestore')
const { getAuth } = require('firebase-admin/auth')

/**
 * The console to walk. No default, deliberately: a hard-coded Aglyn hostname
 * would put this on the self-host ratchet, and a self-hoster's canary should
 * walk THEIR console. Set `SIGNUP_CANARY_ORIGIN`.
 */
const CONSOLE = process.env['SIGNUP_CANARY_ORIGIN'] ?? ''
/**
 * Where the canary's welcome mail goes. Required — no default.
 *
 * It must be a REAL, deliverable address. Org creation welcomes the owner of a
 * first workspace, so an address that hard-bounces would hand the sending
 * domain a bounce every hour: a reputation cost paid to avoid an inbox rule.
 * The run plus-addresses it per walk, because each walk creates a new account.
 *
 * No default, for the same reason `SIGNUP_CANARY_ORIGIN` has none — a literal
 * here is an Aglyn address in a file a self-hoster runs, and it puts this on
 * the self-host ratchet.
 */
const EMAIL_BASE = process.env['SIGNUP_CANARY_EMAIL'] ?? ''

/**
 * Every slug this canary creates starts here, and the orphan sweep is bounded
 * to it — so the sweep can never reach a customer's workspace.
 */
const CANARY_SLUG_PREFIX = 'signup-canary-'

/**
 * The plus tag `SIGNUP_CANARY_EMAIL` must carry, checked in `main` below.
 *
 * `isSignupCanaryEmail` in `libs/aglyn/src/lib/app-utils/health-report.ts`
 * reads the same tag to keep a walk out of the staff sign-up feed. This file
 * cannot import it — it runs outside the workspace, on a CI runner with the
 * admin SDK — so the two are declared separately and held together by
 * `apps/console/specs/signup-canary-marker-wiring.spec.ts`, the same
 * arrangement the slug prefix above lives under.
 */
const CANARY_EMAIL_TAG = 'signup-canary'

/**
 * Where the workspace subdomain a walk creates actually lives.
 *
 * Same resolution as `workspace-domains.ts` and the reconcile script, so all
 * three name the same host for a slug. The Vercel coordinates default to the
 * console project's own constants rather than to literals, and a self-hoster
 * overrides them the way every other Vercel-aware script here lets them.
 */
const WORKSPACE_DOMAIN =
  process.env['NEXT_PUBLIC_WORKSPACE_DOMAIN'] ?? DEFAULT_WORKSPACE_DOMAIN
const VERCEL_TOKEN = process.env['VERCEL_TOKEN'] ?? ''
const VERCEL_PROJECT =
  process.env['VERCEL_CONSOLE_PROJECT_ID'] || CONSOLE_PROJECT
const VERCEL_TEAM = process.env['VERCEL_TEAM_ID'] || TEAM_SCOPE

/**
 * The shortest gap between two real walks.
 *
 * Forty-five minutes, which lands about one walk an hour once GitHub's queue
 * is taken into account, and holds that pace even if the queue suddenly starts
 * honoring every request. Each walk creates and deletes a real account and org
 * on production and sends real mail, so the work rate is a cost that has to be
 * bounded independently of how often the schedule asks.
 */
const MIN_WALK_INTERVAL_MS = 45 * 60 * 1000

/**
 * How long the reap waits before its second pass — long enough for the
 * signup's own trailing writes (the creation activity row, the device record)
 * to land so the second `recursiveDelete` takes them. Anything slower is
 * caught by the next run's `pendingReap`.
 */
const REAP_SETTLE_MS = 8_000

/**
 * The firewall bypass every probe in this repo already rides.
 *
 * Bot protection is `challenge`, and it refuses a datacenter IP outright: a
 * real Chrome on a GitHub runner sat on the Vercel Security Checkpoint for
 * 120 seconds and it never cleared. So without this the walk cannot run on a
 * schedule at all, which is the difference between a canary and a script
 * somebody remembers to run.
 *
 * Carrying it is the HOUSE PATTERN, not a new concession: `uptime-probe.yml`
 * rides the same token for every row including the two `front-door/*` ones
 * added to "grade the response the way a visitor experiences it", and
 * `check-external-facts.mjs` and `check-week-one-preflight.mjs` do the same.
 * The edge's behaviour toward an unbypassed visitor is unmonitored across the
 * whole estate — a real gap, and a pre-existing one this canary neither
 * creates nor closes.
 *
 * What it does keep is the distinction that gap deserves: if the checkpoint
 * appears ANYWAY, the walk reports `challenged` rather than pretending the
 * signup form is broken. Same convention the uptime rows use, and for the
 * same reason — a challenge is a statement about the edge, never about the
 * app behind it.
 */
const PROBE_TOKEN = process.env['AGLYN_PROBE_TOKEN'] ?? ''

/**
 * The operator's marketing site (AGL-4230), whose organization keeps a CRM
 * contact for every account that signs up. The walk's account is one of
 * them until the reap below deletes it. Unset on a deployment with no
 * marketing CRM, where there is nothing to reap.
 */
const MARKETING_HOST_ID = process.env['PLATFORM_MARKETING_HOST_ID'] ?? ''

/** How many canary contacts one run deletes at most; the next run takes the rest. */
const CANARY_CONTACT_REAP_LIMIT = 200

const steps = []
const t0 = Date.now()
let step = 'start'

function begin(name) {
  step = name
  steps.push({ name, startedAt: Date.now() })
  process.stdout.write(`  ${name} … `)
}
function done(detail = '') {
  const s = steps[steps.length - 1]
  s.ms = Date.now() - s.startedAt
  console.log(`ok ${s.ms}ms ${detail}`)
}

/**
 * Hand back the workspace subdomain, and the upload permission that rides
 * with it (AGL-3236).
 *
 * ## The write set is bigger than Firestore, and this is the part that is not
 *
 * `createOrganization` awaits `attachWorkspaceDomain(slug)`, and that call
 * reaches two systems no document delete can touch: it registers
 * `{slug}.{WORKSPACE_DOMAIN}` on the console's Vercel project, and it admits
 * `https://{slug}.{WORKSPACE_DOMAIN}` into the media bucket's upload CORS. A
 * reap that cleared only documents therefore left both behind on EVERY walk
 * — one of each per hour, collected by nothing. Measured 2026-09-21: 132
 * orphaned `signup-canary-*` domains on a project holding 159, and the same
 * 132 origins on a bucket holding 154, against 14 real `orgSlugs`.
 *
 * The stale origin is the one that matters. It is a standing upload permission
 * for a host nobody serves, on a bucket where the signed URL IS the
 * authorization.
 *
 * ## Vercel first, bucket second
 *
 * `detachProjectDomain`'s order, for `detachProjectDomain`'s reason: a name
 * that still resolves must never be the one to lose the origin its uploads
 * need. Reversed, a failed detach leaves a live workspace that cannot upload.
 *
 * ## Why it takes a list
 *
 * Cloud Storage rate-limits bucket metadata to one update per second, so the
 * sweep's batch is one read-modify-write for every origin rather than one
 * each — which is also why the write is retried: a 412 or a 429 here is the
 * expected shape under contention, not an anomaly.
 */
async function releaseWorkspaceDomains(slugs) {
  // Structural, not conventional. Everything this file reaps it also created,
  // and the prefix is the same bound the orphan sweep uses — so a future
  // caller cannot hand this a customer's slug even by mistake.
  const canary = [...new Set(slugs)].filter(
    (slug) => typeof slug === 'string' && slug.startsWith(CANARY_SLUG_PREFIX),
  )
  if (canary.length === 0) return []

  const domains = canary.map((slug) =>
    `${slug}.${WORKSPACE_DOMAIN}`.toLowerCase(),
  )
  const missed = []

  /*
   * No token is a deployment that never attached the name either — the attach
   * needs the same credential — so there is nothing here to hand back, and
   * saying so is honest rather than a silent pass. What makes it loud for THIS
   * deployment is the workflow, which refuses to start without the secret.
   */
  if (VERCEL_TOKEN) {
    for (const domain of domains) {
      const result = await fetch(
        `https://api.vercel.com/v9/projects/${encodeURIComponent(VERCEL_PROJECT)}` +
          `/domains/${encodeURIComponent(domain)}` +
          `?teamId=${encodeURIComponent(VERCEL_TEAM)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${VERCEL_TOKEN}` } },
      ).catch((error) => ({ ok: false, status: String(error).slice(0, 60) }))
      // Already gone is the success case: a reap that runs twice must not read
      // as a name that would not go.
      if (!result.ok && result.status !== 404) {
        missed.push(`vercel/${domain}: ${result.status}`)
      }
    }
  }

  missed.push(...(await releaseUploadOrigins(domains)))
  return missed
}

/**
 * Withdraw `https://{domain}` from the media bucket's upload CORS.
 *
 * One conditional read-modify-write for the whole set. `pruneUploadOrigins`
 * is the repo's own remover — it refuses `*` structurally — and
 * `writeBucketCors` carries the `ifMetagenerationMatch` that stops this
 * clobbering a concurrent attach.
 */
async function releaseUploadOrigins(domains) {
  const origins = domains.map((domain) => uploadOriginFor(domain)).filter(Boolean)
  const account = readServiceAccount()
  if (origins.length === 0 || !account) return []
  const bucket = resolveStorageBucket(account.projectId)

  try {
    const token = await getServiceAccountToken(account)
    for (let attempt = 1; ; attempt += 1) {
      const { rules, metageneration } = await fetchBucketCors({ token, bucket })
      const { rules: next, removed } = pruneUploadOrigins(rules, origins)
      // Nothing to withdraw is the success case, not a no-op to report: on a
      // deployment with no media bucket the attach never admitted anything.
      if (removed.length === 0) return []
      try {
        await writeBucketCors({ token, bucket, rules: next, metageneration })
        return []
      } catch (error) {
        // Re-READ before retrying, never re-send: a 412 means the document
        // moved, and the metageneration in hand is the stale one that caused
        // it. Three tries covers the one-per-second limit with room over.
        if (attempt === 3) throw error
        await new Promise((resolve) => setTimeout(resolve, 1_200 * attempt))
      }
    }
  } catch (error) {
    return [`upload-cors/${origins.length} origin(s): ${String(error).slice(0, 80)}`]
  }
}

/**
 * Delete everything one walk creates, and prove each piece is gone.
 *
 * The write set is `createOrganization`'s, read off the source rather than
 * guessed: `orgSlugs/{slug}`, `orgs/{orgId}` with its `members` and `billing`
 * subcollections, `users/{uid}/orgs/{orgId}`, the account itself — and, in
 * {@link releaseWorkspaceDomains}, the two things that are not documents at
 * all.
 *
 * `recursiveDelete` is what handles the subcollections — deleting an org
 * document alone orphans them, and an orphaned subcollection is residue that
 * no listing would ever show.
 *
 * ## Writes that land AFTER the reap
 *
 * The walk reaps seconds after the workspace appears, and the signup it just
 * drove is still writing: `createOrganization` commits the org, awaits the
 * Vercel domain attach, and only then logs "Created the workspace"; the
 * verification mail meters `counters/emailSends`; the session route records
 * `users/{uid}/devices`; the profile save writes `users/{uid}`. Each one that
 * lands after `recursiveDelete` re-creates a subtree under a parent that no
 * longer exists. Checking only the parent documents read every one of those
 * as a clean reap: 64 phantom orgs and 20 orphaned user trees built up that
 * way between 2026-09-09 and 2026-10-09.
 *
 * So the reap checks the SUBTREES, not just the parents, and makes a second
 * pass after {@link REAP_SETTLE_MS}. What still lands later than that is
 * carried to the next run in the marker's `pendingReap` and reaped again
 * there (see {@link sweepOrphans}), when the signup has long finished.
 */
async function reap(db, auth, { uid, orgId, slug }, { settle = true } = {}) {
  const missed = []
  const orgRef = orgId ? db.collection('orgs').doc(orgId) : null
  const userRef = uid ? db.collection('users').doc(uid) : null
  // The account screen's review of the workspace (AGL-4336): the fifteen-
  // minute `security-holds` tick judges every new workspace and records
  // `accountScreenReviews/{orgId}` with the owner's uid and sign-in IPs. A
  // walk's workspace is judged whenever a tick lands inside its life, and
  // nothing else would ever delete that record.
  const reviewRef = orgId ? db.collection('accountScreenReviews').doc(orgId) : null
  const deleteTrees = async () => {
    if (orgRef) await db.recursiveDelete(orgRef)
    if (userRef) await db.recursiveDelete(userRef)
    if (reviewRef) await reviewRef.delete()
  }
  try {
    await deleteTrees()
    if (slug) await db.collection('orgSlugs').doc(slug).delete()
    if (uid) await auth.deleteUser(uid).catch(() => undefined)
    if (settle) {
      await new Promise((resolve) => setTimeout(resolve, REAP_SETTLE_MS))
      await deleteTrees()
    }
  } catch (error) {
    missed.push(`delete threw: ${String(error).slice(0, 80)}`)
  }
  // Verified, not assumed. A delete that silently no-ops leaves residue that
  // reads as a clean run — and so does a parent that is gone while its
  // subcollections are not, which `get().exists` alone cannot see.
  if (orgRef && (await orgRef.get()).exists) missed.push(`orgs/${orgId}`)
  for (const ref of [orgRef, userRef]) {
    if (!ref) continue
    for (const sub of await ref.listCollections()) missed.push(sub.path)
  }
  if (userRef && (await userRef.get()).exists) missed.push(`users/${uid}`)
  if (reviewRef && (await reviewRef.get()).exists) {
    missed.push(`accountScreenReviews/${orgId}`)
  }
  if (slug && (await db.collection('orgSlugs').doc(slug).get()).exists) {
    missed.push(`orgSlugs/${slug}`)
  }
  if (uid) {
    const stillThere = await auth.getUser(uid).then(
      () => true,
      () => false,
    )
    if (stillThere) missed.push(`auth/${uid}`)
  }
  // Last, and outside the try: the documents are what a retry can reconstruct
  // from, and a domain released before them would leave a workspace that
  // exists and cannot be reached.
  if (slug) missed.push(...(await releaseWorkspaceDomains([slug])))
  return missed
}

/**
 * Delete the walks' contacts from the operator's own CRM (AGL-4230), the way
 * the account itself is deleted.
 *
 * Sign-up makes every account a contact on the marketing site's
 * organization. A walk's account is gone seconds later, so its contact is
 * residue: 422 of them had built up by 2026-11-16, each one a "lead" nobody
 * could ever reach. Sign-up now skips canary addresses, and this deletes
 * whatever a run, an older deployment or a race still left.
 *
 * Bounded to canary-shaped addresses twice over: the query is a prefix range
 * on this walk's own base address (`name+signup-canary-`), and each hit must
 * still carry the canary tag on the same domain before it is touched. The
 * contact's document goes with everything under it, and so does the email
 * index entry that points at it. Verified like the rest of the reap: a
 * contact still there afterwards is reported as missed.
 */
async function reapCanaryContacts(db) {
  if (!MARKETING_HOST_ID || !EMAIL_BASE) return { reaped: 0, missed: [] }
  // Never thrown: a reap that could not run is reported like one that missed.
  return reapCanaryContactsOnce(db).catch((error) => ({
    reaped: 0,
    missed: [`canary contacts: ${String(error).slice(0, 80)}`],
  }))
}

async function reapCanaryContactsOnce(db) {
  const host = await db.collection('hosts').doc(MARKETING_HOST_ID).get()
  const orgId = host.exists ? String(host.get('orgId') ?? '') : ''
  if (!orgId) return { reaped: 0, missed: ['marketing host has no organization'] }
  const orgRef = db.collection('orgs').doc(orgId)
  const [local, domain] = EMAIL_BASE.toLowerCase().split('@')
  const prefix = `${local}-`
  const isWalkAddress = (email) => {
    const value = String(email ?? '').toLowerCase()
    const at = value.lastIndexOf('@')
    if (at < 1 || value.slice(at + 1) !== domain) return false
    const tag = value.slice(0, at).split('+')[1] ?? ''
    return value.startsWith(prefix) && tag.startsWith(CANARY_EMAIL_TAG)
  }
  const found = async () =>
    (
      await orgRef
        .collection('contacts')
        .where('email', '>=', prefix)
        .where('email', '<', `${prefix}\uf8ff`)
        .limit(CANARY_CONTACT_REAP_LIMIT)
        .get()
    ).docs.filter((doc) => isWalkAddress(doc.get('email')))
  const missed = []
  let reaped = 0
  for (const doc of await found()) {
    try {
      const index = await orgRef.collection('emailIndex').where('contactId', '==', doc.id).get()
      for (const entry of index.docs) await entry.ref.delete()
      await db.recursiveDelete(doc.ref)
      reaped += 1
    } catch (error) {
      missed.push(`contact ${doc.id}: ${String(error).slice(0, 60)}`)
    }
  }
  if (reaped) {
    const left = await found()
    // A full page means more remain for the next run, not that these failed.
    if (reaped < CANARY_CONTACT_REAP_LIMIT && left.length) {
      missed.push(`${left.length} canary contact(s) still in the marketing CRM`)
    }
  }
  return { reaped, missed }
}

/**
 * Clear anything a PREVIOUS run left behind before this one starts.
 *
 * A walk that dies between creating an org and reaping it leaves residue that
 * nothing else on the platform will ever collect, and the next run would add
 * to it rather than notice it. Bounded to canary-shaped names so it can never
 * touch a customer's workspace.
 *
 * `pending` is the previous run's own ids, from the marker it wrote. They are
 * reaped again first because a late write re-creates a subtree under an org
 * document that is already gone, and the slug query below — which reads `orgs`
 * documents — can never find one of those. Only ids a canary minted reach the
 * marker, and each is still required to carry the canary prefix here.
 */
async function sweepOrphans(db, auth, pending = []) {
  const swept = []
  for (const ids of pending) {
    if (!ids || typeof ids.slug !== 'string' || !ids.slug.startsWith(CANARY_SLUG_PREFIX)) {
      continue
    }
    const missed = await reap(db, auth, ids, { settle: false })
    if (missed.length) swept.push(`STILL ${missed.join(', ')}`)
    else swept.push(`${ids.orgId ?? ids.slug} (re-reaped)`)
  }
  // A PREFIX range: the upper bound must be the prefix's successor. `>= p`
  // AND `< p` is the empty set — a sweeper written that way matches nothing
  // and looks exactly like a sweeper with nothing to do, while residue
  // accumulates forever behind a green run.
  const stale = await db
    .collection('orgs')
    .where('slug', '>=', CANARY_SLUG_PREFIX)
    .where('slug', '<', `${CANARY_SLUG_PREFIX}\uf8ff`)
    .limit(25)
    .get()
  for (const doc of stale.docs) {
    const slug = doc.get('slug')
    const ownerUid = doc.get('ownerUid')
    await reap(db, auth, { uid: ownerUid, orgId: doc.id, slug })
    swept.push(doc.id)
  }
  swept.push(...(await sweepOrphanDomains(db)))
  // Contacts in the operator's CRM that earlier walks left (AGL-4230).
  const contacts = await reapCanaryContacts(db)
  if (contacts.reaped) swept.push(`${contacts.reaped} canary contact(s)`)
  swept.push(...contacts.missed.map((miss) => `STILL ${miss}`))
  return swept
}

/**
 * The residue the document sweep above cannot see (AGL-3236).
 *
 * A domain outlives its org by design here: the reap deletes the documents
 * first, so a run killed in the seconds between leaves a name attached to a
 * project with nothing in Firestore left to find it by. The org sweep queries
 * `orgs`, so for that name it has already looked in the only place it knows
 * and found nothing — which is exactly how 132 of them accumulated behind a
 * sweep reporting "nothing to do".
 *
 * So this sweeps the OTHER direction: every canary-prefixed name the project
 * is holding whose slug no longer has an `orgSlugs` document. Bounded twice —
 * by the prefix, which no customer slug can carry, and by a per-run cap, so
 * one run can never turn into hundreds of writes against a bucket that takes
 * one a second.
 */
const ORPHAN_DOMAIN_SWEEP_LIMIT = 25

async function sweepOrphanDomains(db) {
  if (!VERCEL_TOKEN) return []
  let attached
  try {
    attached = await fetchProjectDomains({
      token: VERCEL_TOKEN,
      project: VERCEL_PROJECT,
      teamId: VERCEL_TEAM,
    })
  } catch {
    // A read that failed is not an empty project. Staying quiet here is the
    // right call — the walk itself is what this run exists to measure, and a
    // Vercel outage must not red it — but returning [] must never be read as
    // "nothing was orphaned".
    return []
  }
  const suffix = `.${WORKSPACE_DOMAIN}`.toLowerCase()
  const candidates = attached
    .map((entry) => String(entry?.name ?? '').toLowerCase())
    .filter((name) => name.endsWith(suffix))
    .map((name) => name.slice(0, -suffix.length))
    .filter((slug) => slug.startsWith(CANARY_SLUG_PREFIX))
    .slice(0, ORPHAN_DOMAIN_SWEEP_LIMIT)

  /*
   * A LIVE canary workspace is not residue. Two runs can overlap — the
   * interval guard makes that rare, not impossible — and taking the domain
   * out from under a walk in progress would fail it at a step nowhere near
   * the cause. `orgSlugs` is the reservation the attach follows, so a slug
   * still holding one is still somebody's.
   */
  const slugs = []
  for (const slug of candidates) {
    if ((await db.collection('orgSlugs').doc(slug).get()).exists) continue
    slugs.push(slug)
  }
  if (slugs.length === 0) return []

  const released = await releaseWorkspaceDomains(slugs)
  // One line naming the count, not one per name: at the sizes this collects a
  // backlog in, the list is the noise and the number is the signal.
  return released.length === 0
    ? [`${slugs.length} orphaned domain(s)`]
    : [`${slugs.length} orphaned domain(s), ${released.length} MISSED`]
}

/**
 * The walk, in a real browser, as a stranger performs it.
 *
 * Everything below happens on a page — not in `fetch` — because it has to.
 * Identity Platform enforces App Check and this project's provider is
 * reCAPTCHA Enterprise, which has no server-side equivalent: `accounts:signUp`
 * from any script is refused `401 Firebase App Check token is invalid`. That
 * is not a wall to climb, it is the control working.
 *
 * A browser also means bot protection is exercised for real. The walk carries
 * no bypass header of any kind, so if the edge starts refusing visitors the
 * canary is refused with them — which is the whole point, and the reason this
 * is not a fetch script riding the CI bypass.
 *
 * ⚠️ THE ONE CARVE-OUT, AND WHAT IT COSTS. An App Check **debug token** is
 * injected before page scripts run, because reCAPTCHA Enterprise is designed
 * to score headless automation as a bot and will always do so. Everything else
 * in the journey is real; the attestation step is not. So this canary CANNOT
 * detect App Check being misconfigured for real visitors. That gap is named
 * here rather than left to be discovered, and it is the reason the token is a
 * secret with a single purpose and a name that says so.
 */
async function walk(page, db, auth, identity, created) {
  const { email, password, org, slug } = identity

  begin('signup-form')
  await page.goto(`${CONSOLE}/signup`, {
    waitUntil: 'domcontentloaded',
    timeout: 45_000,
  })
  /**
   * Wait through the edge, not just for the app.
   *
   * The password field, not the shell: bot protection answers with its own
   * page — a Vercel Security Checkpoint — and that page is a 200 (or a 429)
   * carrying no form at all, so waiting for the document proves nothing.
   *
   * But the checkpoint is not a dead end for a BROWSER. It ships a JS
   * challenge, solves it, and navigates on; only a fetch is stuck by it.
   * Measured 2026-09-09 from one machine: `curl` with a headless-Chrome UA
   * got `429 Vercel Security Checkpoint` while playwright on the same host
   * reached the form. So the right behaviour is to keep waiting through the
   * interstitial rather than to treat its appearance as failure — and the
   * first CI run failed here only because a flat 20s wait never allowed for
   * it.
   *
   * If it still has not cleared, say WHAT was on screen. A timeout that
   * reports only "selector not found" sent this investigation the long way
   * round once already.
   */
  const formBy = Date.now() + 120_000
  let sawCheckpoint = false
  let form = null
  while (Date.now() < formBy && !form) {
    // A phone is redirected to the auth host while this loop polls
    // (AGL-3690), and a query that lands mid-navigation throws "Execution
    // context was destroyed". That is the redirect working, not a missing
    // form, so it counts as "not yet" and the loop polls again.
    form = await page.$('input[name="Passwd"]').catch(() => null)
    if (form) break
    const title = await page.title().catch(() => '')
    if (/checkpoint|just a moment|attention required/i.test(title)) {
      sawCheckpoint = true
    }
    await page.waitForTimeout(2_000)
  }
  if (!form) {
    const title = await page.title().catch(() => '(unreadable)')
    if (sawCheckpoint) {
      /**
       * CHALLENGED — a statement about the edge, not about signup.
       *
       * The walk carries the bypass every probe here carries, so reaching this
       * means the bypass itself stopped working: revoked, rotated, or a
       * firewall edit that dropped the rule (which
       * `feedback_vercel_firewall_put_wipes_bot_protection` records happening
       * once already). Naming it separately keeps an on-call reader from
       * hunting a signup bug that is not there.
       */
      throw new Error(
        `challenged — the firewall bypass did not clear bot protection (at ${page.url()})`,
      )
    }
    throw new Error(
      `no signup form after 120s — at ${page.url()}, title ${JSON.stringify(title)}`,
    )
  }
  done(sawCheckpoint ? 'through the checkpoint' : '')

  begin('account')
  await page.fill('input[name="firstName"]', 'Signup')
  await page.fill('input[name="lastName"]', 'Canary')
  await page.fill('input[name="organization"]', org)
  await page.fill('input[name="email"]', email)
  await page.fill('input[name="Passwd"]', password)
  await page.fill('input[name="ConfirmPasswd"]', password)
  // The clickwrap is load-bearing: the launch smoke asserts an unticked box
  // refuses the signup.
  await page.check('input[type="checkbox"]')
  await page.click('button[type="submit"]')
  try {
    await page.waitForURL(/\/verify-email/, { timeout: 45_000 })
  } catch (error) {
    // Say what the page shows instead (AGL-4023): a timeout that names only
    // the URL it waited for sent this investigation the long way round.
    const shown = await page
      .$$eval('[role="alert"], .MuiAlert-message, .MuiFormHelperText-root.Mui-error', (nodes) =>
        nodes.map((n) => n.textContent.trim()).filter(Boolean).join(' | '),
      )
      .catch(() => '(unreadable)')
    const trace = (page.walkTrace ?? []).slice(-12).join('\n    ')
    throw new Error(
      `no /verify-email after submit — at ${page.url()}; on screen: ${shown || '(nothing)'}` +
        (trace ? `\n  trace:\n    ${trace}` : ''),
      { cause: error },
    )
  }
  const user = await auth.getUserByEmail(email)
  created.uid = user.uid
  if (user.emailVerified) throw new Error('a new account arrived pre-verified')
  // The host proves which path the leg took: a phone is on the auth host.
  done(`uid ${user.uid.slice(0, 6)}… on ${new URL(page.url()).host}`)

  begin('hold-name')
  /**
   * Wait for the typed workspace name to be DURABLE before touching anything.
   *
   * An unverified signup does not create the org — `rememberPendingSignUpWorkspace`
   * writes the typed name to `users/{uid}.pendingSignUpWorkspace` from the
   * browser, and the workspace is provisioned from it on the first verified
   * session. That is a client-side Firestore write, and redeeming the code
   * before it lands loses the name: the account verifies, no org is ever
   * created, and the walk fails at a step that looks unrelated.
   *
   * This was found the expensive way. An early run passed only because an
   * unrelated retry loop happened to stall for 75 seconds first, and every run
   * without that accident failed. Waiting on the document rather than on a
   * timer is what makes it deterministic.
   */
  const heldBy = Date.now() + 45_000
  let held = false
  while (Date.now() < heldBy && !held) {
    const snap = await db.collection('users').doc(created.uid).get()
    held = Boolean(snap.exists && snap.get('pendingSignUpWorkspace')?.name)
    if (!held) await new Promise((r) => setTimeout(r, 1_500))
  }
  if (!held) {
    throw new Error('the typed workspace name was never held for provisioning')
  }
  done()

  begin('verify-mint')
  /**
   * No `url` in the settings. The console origin is not an authorized continue
   * domain and passing it fails the generate call itself with
   * `auth/internal-error`; the product discards Firebase's handler URL anyway
   * and keeps only the code.
   *
   * Retried, because the signup page fires its own verification send and a
   * mint immediately behind it is throttled — measured at five refusals
   * before the sixth attempt succeeded.
   */
  let link = null
  let lastCode = ''
  for (let attempt = 1; attempt <= 8 && !link; attempt++) {
    try {
      link = await auth.generateEmailVerificationLink(email)
    } catch (error) {
      lastCode = String(error?.code ?? error)
      if (attempt === 8) {
        // `cause` kept: the code is what the body reports, but the original
        // error is the only thing that says WHY Identity Platform refused.
        throw new Error(`link never minted (${lastCode})`, { cause: error })
      }
      await new Promise((r) => setTimeout(r, 6_000 + attempt * 4_000))
    }
  }
  const oobCode = new URL(link).searchParams.get('oobCode')
  if (!oobCode) throw new Error('minted link carried no oobCode')
  done(lastCode ? `after retries (${lastCode})` : '')

  begin('verify-click')
  /**
   * The SAME tab, which is what actually happens.
   *
   * A mail client opens the link in the browser the person is already using,
   * and `/verify-email?mode=verifyEmail&oobCode=…` is an Aglyn page that
   * redeems the code once confirmed and carries the session straight on to the workspace it
   * provisions. Redeeming in a sibling tab instead leaves the original signed
   * out at `/signin` and no org is ever created — measured, both ways.
   *
   * Built the way `authActionUrl` builds it: Firebase's own handler is
   * bypassed by the product, which keeps only the code.
   */
  await page.goto(
    // On the origin the walk signed up on: the console on a desktop, the
    // auth host on a phone, where the session lives (AGL-3690).
    `${new URL(page.url()).origin}/verify-email?mode=verifyEmail&oobCode=${encodeURIComponent(oobCode)}`,
    { waitUntil: 'domcontentloaded', timeout: 45_000 },
  )
  // Opening the link redeems nothing until a person confirms (AGL-3786): mail
  // scanners render every link they deliver, so the code waits for a press.
  // Pressed when it shows and passed over when it doesn't: the canary runs
  // from main against whatever production serves, and a build from before the
  // confirm screen redeems on load. The verified-account poll below is the
  // verdict either way, so a page that neither shows the button nor redeems
  // still fails, with the screen it was left on.
  await page
    .getByRole('button', { name: 'Confirm my email' })
    .click({ timeout: 20_000 })
    .catch(() => undefined)
  /**
   * Poll the FACTS, and grade the RIGHT fact.
   *
   * The claim this canary exists to make is "a stranger can sign up" — an
   * account, created and verified, through the real doors. The workspace is a
   * separate journey, and the product has more than one honest path to it:
   *
   *  - it provisions at verification and lands on the dashboard, or
   *  - it consumes the held name and shows "create your first site", where
   *    "your first site sets up your workspace automatically", or
   *  - it bounces to `/signin`, and the held name survives so the next
   *    sign-in provisions.
   *
   * All three were observed across eight consecutive runs on 2026-09-09. An
   * earlier version of this step asserted "exactly one org exists" and failed
   * two of those eight — not because signup was broken, but because it was
   * grading a step that legitimately varies. A canary that reds on a healthy
   * platform one run in four is worse than no canary; that is the whole
   * lesson of AGL-2714, arriving from the other side.
   *
   * So the verdict is the account. Where the workspace went is recorded as
   * CONTEXT, because it is worth knowing and worth watching — see the note on
   * `outcome` below.
   */
  let verified = false
  const deadline = Date.now() + 90_000
  let nextNudge = Date.now() + 15_000
  while (Date.now() < deadline && !verified) {
    await new Promise((r) => setTimeout(r, 3_000))
    verified = (await auth.getUser(created.uid)).emailVerified === true
    if (!verified && Date.now() > nextNudge) {
      // The page provisions on the first verified session, so a tab that
      // redeemed while its token still said unverified needs a re-read.
      await page
        .reload({ waitUntil: 'domcontentloaded' })
        .catch(() => undefined)
      nextNudge = Date.now() + 15_000
    }
  }
  if (!verified) {
    const seen = (await page.innerText('body').catch(() => ''))
      .replace(/\s+/g, ' ')
      .slice(0, 200)
    throw new Error(
      `redeemed the code and the account is still unverified — at ${page.url()}, screen: ${seen}`,
    )
  }
  done()

  begin('assert')
  /**
   * THE WORKSPACE IS GRADED, NOT RECORDED (AGL-3690).
   *
   * A sign-up is only finished when the workspace exists, so this step fails
   * when none does. The console home page creates the workspace on the first
   * verified session (AGL-2590), which is a beat after verification. That is
   * why this step waits for it instead of reading once. Reading once reported
   * `first-site` on every run, desktop and phone alike, while real verified
   * sign-ups did get workspaces a minute later. So the canary could not tell
   * a working sign-up from one that never gets a workspace.
   *
   * It waits on Firestore, never on the address bar (see
   * `signup-canary-marker-wiring.spec.ts`).
   *
   * The tab that opened the code stops on "Email verified" and leaves the
   * next move to the person, so the canary clicks "Continue to Aglyn" the way
   * a person does. It must NOT reload: a reload re-redeems a spent code and
   * lands on "You're already verified". That is how the first graded run
   * failed both legs. A "Sign in to continue" there means the tab lost its
   * session, and the failure below reports it.
   */
  let orgs = null
  const workspaceBy = Date.now() + 90_000
  while (Date.now() < workspaceBy) {
    orgs = await db
      .collection('orgs')
      .where('ownerUid', '==', created.uid)
      .get()
    if (orgs.size > 0) break
    const proceed = page.getByRole('button', { name: /^Continue to / })
    if (await proceed.isVisible().catch(() => false)) {
      await proceed.click().catch(() => undefined)
    }
    await new Promise((r) => setTimeout(r, 3_000))
  }
  const url = page.url()
  if (!orgs || orgs.size === 0) {
    // Whether the held name was claimed (null) or never touched (still set)
    // separates "the claim never ran" from "the create lost it" (AGL-3690).
    const held = await db
      .collection('users')
      .doc(created.uid)
      .get()
      .then((snap) =>
        snap.exists
          ? JSON.stringify(snap.get('pendingSignUpWorkspace') ?? null).slice(0, 120)
          : 'no user doc',
      )
      .catch((error) => `unreadable: ${String(error).slice(0, 60)}`)
    console.log(`\n    held name at failure: ${held}`)
    for (const line of (page.walkTrace ?? []).slice(-40)) {
      console.log(`    trace: ${line}`)
    }
    const title = await page.title().catch(() => '(unreadable)')
    const seen = (await page.innerText('body').catch(() => ''))
      .replace(/\s+/g, ' ')
      .slice(0, 120)
    // The reason BEFORE the address: a signed URL is long, and the failure
    // line is cut at 220 characters.
    const where = new URL(url)
    throw new Error(
      `verified, and no workspace 90s later — title ${JSON.stringify(title)}, ` +
        `screen: ${seen}${/\/signin/.test(url) ? ' (signed out)' : ''} — at ${where.origin}${where.pathname}`,
    )
  }
  /**
   * THE LANDING IS GRADED TOO (AGL-3725).
   *
   * A workspace is not the end of a sign-up: the person has to reach the site
   * list to make a site. The console navigates there the moment the workspace
   * exists, so a short settle lets that navigation answer. This FAILS only on
   * a 404 the page actually received, never on a navigation that has not
   * happened yet, so a slow redirect cannot red it.
   */
  await new Promise((r) => setTimeout(r, 10_000))
  if ((page.documentNotFound ?? []).length > 0) {
    throw new Error(
      `workspace made, then the landing answered 404 at ${page.documentNotFound.join(', ')}`,
    )
  }
  const outcome = 'workspace'
  if (orgs.size > 1) {
    throw new Error(`one signup produced ${orgs.size} workspaces`)
  }
  const foundOrgId = orgs.docs[0].id
  const foundSlug = orgs.docs[0].get('slug')
  Object.assign(created, { orgId: foundOrgId, slug: foundSlug })
  if (!foundSlug || !foundSlug.startsWith(CANARY_SLUG_PREFIX)) {
    throw new Error(`org slug ${foundSlug} is outside the canary namespace`)
  }
  done(`account verified, workspace: ${outcome}`)
  return outcome
}

async function main() {
  if (!CONSOLE) throw new Error('SIGNUP_CANARY_ORIGIN is not set')
  if (!EMAIL_BASE) throw new Error('SIGNUP_CANARY_EMAIL is not set')
  // Identity Platform will not reuse an address, so every run needs its own —
  // and this makes one by appending a stamp to the LOCAL PART. Only a
  // plus-address survives that: `zach+canary@x` becomes `zach+canary-a1b2@x`
  // and still reaches the same mailbox, while a bare `canary@x` becomes
  // `canary-a1b2@x`, which no mailbox and no group answers. That is a hard
  // bounce charged to the sending domain on every walk, so it is refused here
  // rather than discovered in the delivery logs.
  if (!EMAIL_BASE.includes('+')) {
    throw new Error(
      `SIGNUP_CANARY_EMAIL must be a plus-address (name+tag@domain); got ${EMAIL_BASE}`,
    )
  }
  /*
   * AND THE TAG MUST BE THE ONE THE CONSOLE READS (AGL-3248).
   *
   * `/api/auth/session` suppresses the staff "New account" announcement for
   * an address carrying this tag, because at the moment a walk's account is
   * first seen there is no org yet and nothing else to recognize it by. The
   * tag is operator-supplied, so nothing makes it true except this line: set
   * a base address with some other tag and the walk starts announcing itself
   * to staff again, hourly, with no error anywhere.
   *
   * Refused at the top of `main` rather than fixed up silently — a canary
   * whose address does not match the estate's expectation is a configuration
   * question, and answering it by rewriting the operator's mailbox would send
   * every verification mail somewhere nobody is reading.
   */
  const tag = EMAIL_BASE.toLowerCase().split('@')[0].split('+')[1] ?? ''
  if (!tag.startsWith(CANARY_EMAIL_TAG)) {
    throw new Error(
      `SIGNUP_CANARY_EMAIL must be tagged +${CANARY_EMAIL_TAG} (name+${CANARY_EMAIL_TAG}@domain); got ${EMAIL_BASE}`,
    )
  }
  if (process.env['SIGNUP_CANARY_ENABLE'] !== '1') {
    console.error(
      'refusing to run: set SIGNUP_CANARY_ENABLE=1 to walk production signup',
    )
    process.exit(2)
  }
  const sa = readServiceAccount()
  if (!sa) throw new Error('admin credentials are not in the environment')

  const app = initializeApp({ credential: cert(sa) }, `canary-${Date.now()}`)
  const db = getFirestore(app)
  const auth = getAuth(app)

  /**
   * Already fresh? Then this run has nothing to prove.
   *
   * The schedule asks far more often than the walk needs to happen, because
   * GitHub serves `schedule` from a best-effort queue and drops most of what
   * it is asked for — measured 2026-09-10, the workflows that got served were
   * the ones asking four and five times an hour, while this one asking twice
   * went four hours untouched (AGL-2723). Asking often is the only lever this
   * side of the API has, so the request rate buys landing odds and this throttle
   * keeps the WORK rate sane: at most one real walk per interval, however many
   * runs GitHub decides to deliver.
   *
   * Only a SUCCESSFUL recent walk skips. After a failure the next run walks
   * immediately, because the question then is whether signup has recovered.
   *
   * Skipping deliberately leaves `walkedAtMs` alone. Touching it would refresh
   * the marker the health door grades and hand back a currency no walk earned,
   * which is the failure this whole check exists to prevent.
   *
   * Fails OPEN: any trouble reading the marker walks rather than skips. A
   * throttle that silently swallowed every run would starve the marker and
   * page for staleness, which is the exact outage it is here to avoid.
   */
  // The previous run's ids, re-reaped by `sweepOrphans` (see `reap`).
  let pendingReap = []
  try {
    const prior = (
      await db.collection('rateLimits').doc('signupCanary_production').get()
    ).data()
    if (Array.isArray(prior?.pendingReap)) pendingReap = prior.pendingReap
    const priorAgeMs =
      typeof prior?.walkedAtMs === 'number' ? Date.now() - prior.walkedAtMs : null
    if (prior?.ok === true && priorAgeMs !== null && priorAgeMs < MIN_WALK_INTERVAL_MS) {
      console.log(
        `fresh — last successful walk ${Math.round(priorAgeMs / 60_000)}min ago, ` +
          `under the ${MIN_WALK_INTERVAL_MS / 60_000}min floor; not walking`,
      )
      process.exit(0)
    }
  } catch (error) {
    console.log(`could not read the prior marker, walking: ${String(error).slice(0, 120)}`)
  }

  /**
   * Short on purpose. A workspace URL is capped at 30 characters, and the
   * typed organization name becomes the slug — so a stamp long enough to push
   * past the cap gets silently truncated, and the walk then fails asserting
   * its own name back. Base36 plus two bytes keeps `signup-canary-…` at 26.
   */
  const [local, domain] = EMAIL_BASE.split('@')
  const makeIdentity = () => {
    const stamp = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`
    return {
      email: `${local}-${stamp}@${domain}`,
      password: `Cy-${randomBytes(18).toString('base64url')}-Aa1!`,
      org: `Signup canary ${stamp}`,
      // The typed organization name becomes the slug, so the two must agree or
      // the orphan sweep cannot find what a crashed run left.
      slug: `${CANARY_SLUG_PREFIX}${stamp}`,
    }
  }

  const { chromium, devices } = require('playwright-core')
  /**
   * EVERY RUN WALKS A DESKTOP AND A PHONE (AGL-3690).
   *
   * They are different sign-ups. A desktop browser on the console signs up in
   * place. A phone browser is handed to the auth host (AGL-468) and comes
   * back with an absolute `continue`, a path the desktop never takes. On
   * 2026-10-08 that path looped every phone password sign-up between the two
   * hosts, so two of four real sign-ups that day were lost. This canary, a
   * desktop-only walk, passed every hour throughout. The phone leg would have
   * failed at `account`, because the loop never reaches `/verify-email`.
   *
   * The device descriptor gives the UA, touch and `userAgentData.mobile`
   * that `isMobileBrowser` reads. `defaultBrowserType` is dropped because the
   * walk always runs Chromium.
   */
  const { defaultBrowserType: _webkit, ...phone } = devices['iPhone 13']
  const ALL_LEGS = [
    { leg: 'desktop', device: {} },
    { leg: 'phone', device: phone },
  ]
  /**
   * One leg an hour, the two taking turns by the hour (AGL-3932). Each leg
   * creates and reaps a whole workspace, and two of them every hour were a
   * tenth of everything the platform wrote in a day. Either path is still
   * walked every two hours, inside the auth doors' own grace, and
   * `SIGNUP_CANARY_LEGS=both` walks both — for a hand-run after a sign-up
   * change, when waiting two hours for the other path is not an answer.
   */
  const LEGS =
    process.env['SIGNUP_CANARY_LEGS'] === 'both'
      ? ALL_LEGS
      : [ALL_LEGS[new Date().getUTCHours() % ALL_LEGS.length]]
  const results = []
  let failedStep = null
  let debugToken = ''
  const browser = await chromium.launch({
    headless: true,
    ...chromeExecutable({ explicit: process.env['CHROME_PATH'] }),
  })

  try {
    begin('sweep-orphans')
    const swept = await sweepOrphans(db, auth, pendingReap)
    done(swept.length ? `cleared ${swept.length} from a previous run` : '')

    /**
     * ⚠️ THE ONE CARVE-OUT (AGL-2402, allowed for this file only).
     *
     * This project's App Check provider is reCAPTCHA Enterprise, built to
     * score headless automation as a bot — and it does: `accounts:signUp` from
     * this walk is refused `401 Firebase App Check token is invalid` without a
     * debug token. There is no server-side way to mint that attestation.
     *
     * A debug token is a standing bypass, and `app-check-debug-token.spec.ts`
     * exists to stop one becoming live. It allows exactly this file, on two
     * conditions it asserts rather than trusts: that `tools/e2e/` is never
     * imported by app code, so the assignment can never reach a client bundle;
     * and that `appCheckAttestationHealth` still exists.
     *
     * That second one is the important one. A canary attesting with a debug
     * token cannot notice App Check refusing REAL people, so the blindness is
     * covered by measuring `services/verification_count` — every request from
     * every visitor. One canary request an hour against roughly a thousand a
     * day cannot hold that green.
     */
    begin('attest-setup')
    debugToken = process.env['FIREBASE_APPCHECK_DEBUG_TOKEN'] ?? ''
    if (!debugToken) {
      throw new Error('FIREBASE_APPCHECK_DEBUG_TOKEN is not set')
    }
    done()
  } catch (error) {
    failedStep = step
    console.log(`FAILED at ${step}: ${String(error).slice(0, 2000)}`)
  }

  const consoleSite = new URL(CONSOLE).hostname.split('.').slice(-2).join('.')
  for (const { leg, device } of failedStep ? [] : LEGS) {
    console.log(`\n${leg}`)
    const legStartedAt = Date.now()
    const identity = makeIdentity()
    const created = { uid: null, orgId: null, slug: null }
    let legFailedStep = null
    let outcome = null
    let context = null
    try {
      begin('attest-setup')
      // One CONTEXT, so the verification tab shares the signup tab's session and
      // storage the way two tabs of one browser do.
      context = await browser.newContext(device)
      if (PROBE_TOKEN) {
        /**
         * Scoped to the console, via routing rather than `extraHTTPHeaders`.
         *
         * A context-wide header goes to EVERY origin the page touches —
         * Identity Platform, Firestore, reCAPTCHA — where an unknown header
         * turns simple requests into preflighted ones and the cross-origin
         * calls start failing. Measured: the tab crashed outright, and the walk
         * failed at `account` with "Target page, context or browser has been
         * closed", which names nothing useful.
         *
         * Only requests to the console carry it. That is also the honest scope:
         * the bypass is for OUR firewall, and nobody else's edge should see it.
         * "The console" means its whole site: the phone leg is handed to the
         * auth host, which sits behind the same firewall. It also covers the
         * editor-hint hop (`EditHintBounce`) that a fresh session takes to
         * `console.<tenant apex>/api/edit-hint/` from its first console page.
         * Without it the walk sat on that hop, the console home never
         * rendered, and no workspace was created.
         */
        await context.route(
          (url) =>
            url.protocol === 'https:' &&
            (url.hostname === consoleSite ||
              url.hostname.endsWith(`.${consoleSite}`) ||
              (url.hostname.startsWith('console.') &&
                url.pathname.startsWith('/api/edit-hint/'))),
          (route) =>
            route.continue({
              headers: {
                ...route.request().headers(),
                'x-aglyn-probe': PROBE_TOKEN,
              },
            }),
        )
      }
      /**
       * ⛔ THE CANARY MUST NOT BE A VISITOR (AGL-2720).
       *
       * This walks the real signup page in a real browser, so without this it
       * fires `page_view` into GA4 on every step, every hour, forever — landing
       * in exactly the signup funnel the ad spend is measured against, and
       * looking most like real demand on the days there is none. An internal
       * traffic filter cannot catch it either: those match on IP and this runs
       * from whatever address a hosted runner happens to have.
       *
       * Blocked at the network rather than by a flag in the app, so the page
       * under test is the page a visitor gets — a build that skipped analytics
       * for the canary would be a different build from the one being proved.
       *
       * ⚠️ Analytics ONLY. reCAPTCHA is served from `google.com` and
       * `gstatic.com` and App Check dies without it, so the list is exact
       * hostnames rather than anything matching "google".
       */
      const ANALYTICS_HOSTS = new Set([
        'www.googletagmanager.com',
        'www.google-analytics.com',
        'analytics.google.com',
        'ssl.google-analytics.com',
        'stats.g.doubleclick.net',
      ])
      await context.route(
        (url) =>
          ANALYTICS_HOSTS.has(url.hostname) ||
          url.hostname.endsWith('.analytics.google.com') ||
          /^region\d+\.google-analytics\.com$/.test(url.hostname) ||
          url.pathname.startsWith('/_vercel/insights'),
        (route) => route.abort(),
      )

      // Before any page script: the SDK reads this the moment App Check
      // initializes, and after that it is too late.
      await context.addInitScript((token) => {
        self.FIREBASE_APPCHECK_DEBUG_TOKEN = token
      }, debugToken)
      const page = await context.newPage()
      /**
       * What the page did, kept for the no-workspace failure (AGL-3690): the
       * workspace create's answer, and the console's own errors. A failed
       * walk that says only "0 workspaces" cannot tell a claim that never ran
       * from a create that was refused.
       */
      page.walkTrace = []
      page.on('console', (message) => {
        if (message.type() === 'error' || message.type() === 'warning') {
          page.walkTrace.push(`console.${message.type()}: ${message.text().slice(0, 160)}`)
        }
      })
      /**
       * Every page the walk was SENT to that answered 404 (AGL-3725). A
       * document navigation that 404s is a fact, not a timing question, so
       * this needs no wait on the address bar. AGL-3724 made every workspace
       * and then landed the person on one of these, and a canary that graded
       * only the workspace passed straight through it.
       */
      page.documentNotFound = []
      page.on('response', (response) => {
        const u = new URL(response.url())
        const request = response.request()
        if (
          response.status() === 404 &&
          request.isNavigationRequest() &&
          request.frame() === page.mainFrame()
        ) {
          page.documentNotFound.push(`${u.host}${u.pathname}`)
          page.walkTrace.push(`404 ${u.host}${u.pathname}`)
        }
        if (u.pathname === '/api/orgs/create' || u.pathname.startsWith('/api/edit-hint/')) {
          page.walkTrace.push(`${response.request().method()} ${u.host}${u.pathname} → ${response.status()}`)
        } else if (
          response.status() >= 400 &&
          (u.pathname.startsWith('/api/') || /googleapis\.com$/.test(u.host))
        ) {
          // Any other refused API call: a sign-up that stalls after submit
          // usually stalls on one of these.
          page.walkTrace.push(`${request.method()} ${u.host}${u.pathname} → ${response.status()}`)
        }
      })
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) {
          const u = new URL(frame.url())
          page.walkTrace.push(`nav ${u.host}${u.pathname}`)
        }
      })
      done()

      outcome = await walk(page, db, auth, identity, created)
    } catch (error) {
      legFailedStep = step
      console.log(`FAILED at ${step}: ${String(error).slice(0, 2000)}`)
    } finally {
      await context?.close().catch(() => undefined)
    }

    // Always, on every path. A failed walk that leaves residue is two problems.
    begin('reap')
    const missed = await reap(db, auth, created)
    const legReapedCleanly = missed.length === 0
    done(legReapedCleanly ? 'clean' : `MISSED ${missed.join(', ')}`)
    results.push({
      leg,
      ok: legFailedStep === null,
      failedStep: legFailedStep,
      reapedCleanly: legReapedCleanly,
      workspaceOutcome: outcome,
      elapsedMs: Date.now() - legStartedAt,
      reaped: { uid: created.uid, orgId: created.orgId, slug: created.slug ?? identity.slug },
    })
  }
  await browser.close().catch(() => undefined)

  // This run's own contacts in the operator's CRM (AGL-4230): sign-up skips
  // canary addresses, so normally there are none, and any there is residue.
  begin('reap-contacts')
  const contacts = await reapCanaryContacts(db)
  done(
    contacts.missed.length
      ? `MISSED ${contacts.missed.join(', ')}`
      : contacts.reaped
        ? `deleted ${contacts.reaped}`
        : MARKETING_HOST_ID
          ? 'clean'
          : 'skipped: PLATFORM_MARKETING_HOST_ID is not set',
  )

  const failedLeg = results.find((r) => !r.ok) ?? null
  failedStep = failedStep ?? failedLeg?.failedStep ?? null
  const reapedCleanly =
    results.every((r) => r.reapedCleanly) && contacts.missed.length === 0
  // The desktop leg's, on the hours it walks; the other leg's otherwise.
  const outcome =
    (results.find((r) => r.leg === 'desktop') ?? results[0])?.workspaceOutcome ?? null
  const elapsedMs = Date.now() - t0
  const ok = failedStep === null && results.length === LEGS.length

  // The marker the health door reads. Written with the admin SDK rather than
  // through the workspace lib because this runs outside the app; the field
  // names are asserted against the reader by
  // `apps/console/specs/signup-canary-marker-wiring.spec.ts`.
  await db
    .collection('rateLimits')
    .doc('signupCanary_production')
    .set({
      walkedAtMs: Date.now(),
      ok,
      failedStep,
      elapsedMs,
      reapedCleanly,
      // Context, not a verdict. See the note in `assert`.
      workspaceOutcome: outcome,
      // Which walk failed, and each leg's own result (AGL-3690).
      failedLeg: failedLeg?.leg ?? null,
      legs: results,
      // Reaped again by the next run, for the writes that land after this
      // one's reap (see `reap`).
      pendingReap: results.map((r) => r.reaped).filter((ids) => ids.slug),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    })

  console.log(
    `\n${ok && reapedCleanly ? 'PASS' : 'FAIL'} — walk ${elapsedMs}ms` +
      `${failedStep ? `, failed at ${failedLeg ? `${failedLeg.leg} ` : ''}${failedStep}` : `, workspace: ${outcome}`}` +
      `${reapedCleanly ? '' : ', LEFT RESIDUE'}`,
  )
  process.exit(ok && reapedCleanly ? 0 : 1)
}

main().catch((error) => {
  console.error(`canary aborted: ${String(error).slice(0, 300)}`)
  process.exit(1)
})
