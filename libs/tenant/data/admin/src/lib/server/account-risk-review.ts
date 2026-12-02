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

/*==========================================
 * RUNNING THE ACCOUNT SCREEN (AGL-4267).
 *
 * Reads what `@aglyn/aglyn/app-utils/account-risk-screen` judges: every
 * workspace created, or that gained a site, inside the look-back window;
 * its owner's address, display name and sign-in IPs; its sites' names and
 * addresses. Then it acts on the verdict:
 *
 *  - `hold` — an abuse row (source `account-screen`, urgent) and a
 *    `securityHolds/{orgId}` request, which the console applies on the same
 *    tick: workspace, sites (takedown) and owner locked as `security`, no
 *    owner email, audit rows naming `system:account-screen`;
 *  - `review` — an abuse row (high) and an operator alert, nothing locked;
 *  - `clear` — nothing but the review record.
 *
 * ## Where it runs, and what it costs
 *
 * On the fifteen-minute `security-holds` tick (`consoleFastCrons`), which
 * already exists to apply page holds: no new scheduler, function or paid
 * API, and nothing added to the sign-up path, so a slow read here can never
 * stop anyone signing up. A quiet tick costs two small queries.
 *
 * ## Once per change
 *
 * `accountScreenReviews/{orgId}` records each review with a signature of
 * what was read. A workspace is judged again only when that changes (a new
 * site, a new sign-in IP, a rename). The record also keeps the owner's
 * sign-in IPs, which is what lets a later workspace be matched to the
 * network of an account banned since — the sign-in records themselves are
 * not kept for a locked account.
 *
 * ## A person keeps the last word
 *
 * A row staff already dismissed is never escalated to a hold by a later
 * review, a workspace 14 or more days old is only ever flagged for review,
 * and a staff-owned or house workspace is never judged at all.
 *
 * ## Self-hosting
 *
 * `platformSettings/accountScreen` holds the switches and the operator's own
 * lists. With no document the screen runs with empty lists: the name and
 * identity signals still apply, and nothing operator-specific is read.
 *=========================================*/

import { createHash } from 'node:crypto'
import { ABUSE_REPORT_COLLECTION } from '@aglyn/aglyn/app-utils/abuse-report'
import { hostPublicOrigin } from '@aglyn/aglyn/app-utils/host-naming'
import {
  describeAccountScreenSignals,
  ipNetwork,
  screenAccount,
  type AccountScreenResult,
  type AccountScreenSignal,
  type AccountScreenVerdict,
} from '@aglyn/aglyn/app-utils/account-risk-screen'
import { isYoungWorkspaceAge } from '@aglyn/shared-util-email/outbound-phishing-screen'
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { findUserByUidAcrossPools } from './auth-pools'
import { raiseOperatorAlert } from './operator-alerts'
import { orgAgeDays } from './org-age'
import { isHouseWorkspace, requestAccountSecurityHold } from './page-security-hold'

type AdminFirestore = FirebaseFirestore.Firestore

export const ACCOUNT_SCREEN_SETTINGS_COLLECTION = 'platformSettings'
export const ACCOUNT_SCREEN_SETTINGS_DOC = 'accountScreen'
export const ACCOUNT_SCREEN_REVIEWS_COLLECTION = 'accountScreenReviews'
export const ACCOUNT_SCREEN_SOURCE = 'account-screen'

/** The switches and lists, as stored. Every field is optional. */
export interface AccountScreenSettings {
  /** `false` stops the screen. Default on. */
  enabled: boolean
  /** `false` files rows and alerts but never holds. Default on. */
  holdEnabled: boolean
  /** Known-bad sign-in addresses or prefixes. */
  ipPrefixes: string[]
  /** Hosting-provider address prefixes. */
  hostingPrefixes: string[]
  /** How far back each run looks for new workspaces and sites. */
  lookbackHours: number
  /** The most workspaces one run judges. */
  maxPerRun: number
}

export const DEFAULT_ACCOUNT_SCREEN_SETTINGS: AccountScreenSettings = {
  enabled: true,
  holdEnabled: true,
  ipPrefixes: [],
  hostingPrefixes: [],
  // Three missed ticks' worth and then some: a workspace is still judged
  // after a short outage, and the review record stops it being judged twice.
  lookbackHours: 6,
  maxPerRun: 40,
}

function stringList(value: unknown, max = 2000): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, max)
}

/** The stored settings, with every default filled in. Pure. */
export function normalizeAccountScreenSettings(raw: Record<string, unknown> | null | undefined): AccountScreenSettings {
  const data = raw ?? {}
  const hours = Number(data['lookbackHours'])
  const max = Number(data['maxPerRun'])
  return {
    enabled: data['enabled'] !== false,
    holdEnabled: data['holdEnabled'] !== false,
    ipPrefixes: stringList(data['ipPrefixes']),
    hostingPrefixes: stringList(data['hostingPrefixes']),
    lookbackHours:
      Number.isFinite(hours) && hours > 0 ? Math.min(hours, 24 * 14) : DEFAULT_ACCOUNT_SCREEN_SETTINGS.lookbackHours,
    maxPerRun: Number.isFinite(max) && max > 0 ? Math.min(Math.floor(max), 200) : DEFAULT_ACCOUNT_SCREEN_SETTINGS.maxPerRun,
  }
}

export async function readAccountScreenSettings(firestore: AdminFirestore): Promise<AccountScreenSettings> {
  try {
    const snapshot = await firestore
      .collection(ACCOUNT_SCREEN_SETTINGS_COLLECTION)
      .doc(ACCOUNT_SCREEN_SETTINGS_DOC)
      .get()
    return normalizeAccountScreenSettings(snapshot.exists ? (snapshot.data() as Record<string, unknown>) : null)
  } catch (error) {
    console.error('[account-screen] settings unreadable; running with the defaults', error)
    return { ...DEFAULT_ACCOUNT_SCREEN_SETTINGS }
  }
}

/** Uids banned for abuse: `lockdowns/user--{uid}` with reason `abuse`. */
async function bannedUids(firestore: AdminFirestore): Promise<string[]> {
  const snapshot = await firestore
    .collection('lockdowns')
    .where('scope', '==', 'user')
    .where('reason', '==', 'abuse')
    .limit(1000)
    .get()
  return snapshot.docs
    .map((doc) => doc.id.replace(/^user--/i, ''))
    .filter((uid) => uid && !uid.includes('/'))
}

/**
 * The networks banned accounts signed in from: what this screen recorded
 * for them, and any sign-in records still kept. Read once per run, and only
 * when there is something to judge.
 */
export async function loadBannedNetworks(firestore: AdminFirestore): Promise<Set<string>> {
  const networks = new Set<string>()
  const uids = await bannedUids(firestore).catch((error: unknown) => {
    console.error('[account-screen] banned accounts unreadable', error)
    return [] as string[]
  })
  for (let at = 0; at < uids.length; at += 30) {
    const chunk = uids.slice(at, at + 30)
    const reviews = await firestore
      .collection(ACCOUNT_SCREEN_REVIEWS_COLLECTION)
      .where('uid', 'in', chunk)
      .get()
      .catch(() => null)
    reviews?.docs.forEach((doc) => {
      for (const ip of stringList(doc.get('ips'), 50)) {
        const network = ipNetwork(ip)
        if (network) networks.add(network)
      }
    })
  }
  await Promise.all(
    uids.slice(0, 200).map(async (uid) => {
      const devices = await firestore.collection('users').doc(uid).collection('devices').limit(10).get().catch(() => null)
      devices?.docs.forEach((doc) => {
        const ip = doc.get('ip')
        const network = typeof ip === 'string' ? ipNetwork(ip) : null
        if (network) networks.add(network)
      })
    }),
  )
  return networks
}

/** Workspaces created, or that gained a site, since `sinceMs`. */
export async function listAccountScreenCandidates(
  firestore: AdminFirestore,
  sinceMs: number,
  limit: number,
): Promise<string[]> {
  const since = Timestamp.fromMillis(sinceMs)
  const [orgs, hosts] = await Promise.all([
    firestore.collection('orgs').where('createdAt', '>=', since).limit(limit).get(),
    firestore.collection('hosts').where('createdAt', '>=', since).limit(limit).get(),
  ])
  const ids = new Set<string>()
  orgs.docs.forEach((doc) => ids.add(doc.id))
  hosts.docs.forEach((doc) => {
    const orgId = doc.get('orgId')
    if (typeof orgId === 'string' && orgId) ids.add(orgId)
  })
  return [...ids].slice(0, limit)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

/** A site's public address on this install's apex, or null. */
function siteUrl(host: { subdomain: string | null } | null): string | null {
  if (!host?.subdomain) return null
  try {
    return hostPublicOrigin({ subdomain: host.subdomain }) || null
  } catch {
    return null
  }
}

/** A stable id for one workspace's account-screen row. */
export function accountScreenReviewId(orgId: string): string {
  return createHash('sha256').update(`account-screen\n${orgId}`).digest('hex').slice(0, 40)
}

/** The reference staff and the alert quote: `AS-` and the id's first ten. */
export function accountScreenReference(reviewId: string): string {
  return `AS-${reviewId.slice(0, 10).toUpperCase()}`
}

/** What one workspace's review read. */
export interface AccountScreenSubject {
  orgId: string
  orgName: string | null
  uid: string | null
  email: string | null
  displayName: string | null
  ips: string[]
  hosts: Array<{ id: string; name: string | null; subdomain: string | null }>
  ageDays: number | null
}

/** The signature of what was read: a workspace is judged again only when it changes. */
export function accountScreenSignature(subject: AccountScreenSubject, settings: AccountScreenSettings): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        subject.orgName,
        subject.uid,
        subject.email,
        subject.displayName,
        [...subject.ips].sort(),
        subject.hosts.map((host) => [host.id, host.name, host.subdomain]).sort(),
        settings.ipPrefixes.length,
        settings.hostingPrefixes.length,
      ]),
    )
    .digest('hex')
    .slice(0, 32)
}

/** Read what the screen judges about one workspace, or null to skip it. */
async function readSubject(
  firestore: AdminFirestore,
  orgId: string,
  nowMs: number,
): Promise<{ subject: AccountScreenSubject; org: Record<string, unknown> } | { skip: string }> {
  const orgSnapshot = await firestore.collection('orgs').doc(orgId).get()
  if (!orgSnapshot.exists) return { skip: 'gone' }
  const org = (orgSnapshot.data() ?? {}) as Record<string, unknown>
  if (org['suspendedAt'] != null) return { skip: 'already-locked' }
  const hostIds = org['hosts'] && typeof org['hosts'] === 'object' ? Object.keys(org['hosts'] as object) : []
  if (isHouseWorkspace({ hostId: hostIds[0] ?? null, org })) return { skip: 'house' }
  const uid = text(org['ownerUid']) ?? text(org['createdByUid'])
  const found = uid ? await findUserByUidAcrossPools(uid).catch(() => null) : null
  if (found?.record.customClaims?.['staff'] === true) return { skip: 'staff' }
  const [hosts, devices] = await Promise.all([
    Promise.all(
      hostIds.slice(0, 20).map(async (id) => {
        const host = await firestore.collection('hosts').doc(id).get().catch(() => null)
        return {
          id,
          name: text(host?.get('displayName')) ?? text(host?.get('name')),
          subdomain: text(host?.get('subdomain')),
        }
      }),
    ),
    uid
      ? firestore.collection('users').doc(uid).collection('devices').limit(10).get().catch(() => null)
      : Promise.resolve(null),
  ])
  const ipSet = new Set<string>()
  for (const doc of devices?.docs ?? []) {
    const ip: unknown = doc.get('ip')
    if (typeof ip === 'string' && ip.trim()) ipSet.add(ip.trim())
  }
  const ips = [...ipSet]
  return {
    org,
    subject: {
      orgId,
      orgName: text(org['name']),
      uid,
      email: found?.record.email ?? null,
      displayName: found?.record.displayName ?? null,
      ips,
      hosts,
      ageDays: orgAgeDays(org['createdAt'], nowMs),
    },
  }
}

/** What one workspace's review did. */
export interface AccountScreenOutcome {
  orgId: string
  verdict: AccountScreenVerdict | 'skipped'
  action: 'held' | 'flagged' | 'none' | 'unchanged' | 'kept-dismissed' | 'skipped'
  detail?: string
  reference?: string
}

/**
 * The verdict a person's earlier decision and the workspace's age leave
 * standing. Pure.
 */
export function effectiveAccountScreenVerdict(input: {
  verdict: AccountScreenVerdict
  ageDays: number | null
  holdEnabled: boolean
  priorStatus: string | null
}): AccountScreenVerdict {
  if (input.verdict === 'clear') return 'clear'
  // Staff looked at this workspace and dismissed it: never hold it on the
  // same evidence plus a little more. They hear about it again instead.
  if (input.priorStatus === 'dismissed') return 'review'
  if (input.verdict === 'hold' && (!input.holdEnabled || !isYoungWorkspaceAge(input.ageDays))) return 'review'
  return input.verdict
}

async function fileRow(
  firestore: AdminFirestore,
  subject: AccountScreenSubject,
  result: AccountScreenResult,
  verdict: 'hold' | 'review',
  reviewId: string,
  reference: string,
  first: boolean,
): Promise<void> {
  const brand = result.signals.some((signal) => signal.code.startsWith('brand-'))
  const host = subject.hosts[0] ?? null
  const url = siteUrl(host)
  const evidence = describeAccountScreenSignals(result.signals)
  await firestore
    .collection(ABUSE_REPORT_COLLECTION)
    .doc(reviewId)
    .set(
      {
        reference,
        category: brand ? 'impersonation' : 'phishing',
        severity: verdict === 'hold' ? 'urgent' : 'high',
        source: ACCOUNT_SCREEN_SOURCE,
        url,
        reportedHostname: url ? new URL(url).hostname : null,
        hostId: host?.id ?? null,
        orgId: subject.orgId,
        details: [
          verdict === 'hold'
            ? `HELD: the account screen placed a precautionary security hold on workspace "${subject.orgName ?? subject.orgId}" (${subject.orgId}), its sites and its owner. Nothing was emailed to them.`
            : `REVIEW: the account screen flagged workspace "${subject.orgName ?? subject.orgId}" (${subject.orgId}). Nothing was locked.`,
          evidence,
          `Owner: ${subject.email ?? 'no address'}${subject.displayName ? ` ("${subject.displayName}")` : ''}, uid ${subject.uid ?? 'unknown'}. Sign-in IPs: ${subject.ips.join(', ') || 'none recorded'}. Sites: ${subject.hosts.map((entry) => entry.subdomain ?? entry.id).join(', ') || 'none'}.`,
          verdict === 'hold'
            ? 'Confirm it by re-placing the locks as abuse on Staff → Lockdown, or lift them if it is a false positive, then save this row.'
            : 'Hold or ban it on Staff → Lockdown if it is impersonation or fraud; dismiss this if the workspace is what it says it is.',
        ].join('\n'),
        accountScreen: {
          verdict,
          signals: result.signals.map((signal: AccountScreenSignal) => ({ ...signal })),
          uid: subject.uid,
          ips: subject.ips,
        },
        reporterEmail: null,
        reporterName: null,
        dmca: null,
        reportCount: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
        ...(first ? { status: 'open', createdAt: FieldValue.serverTimestamp() } : {}),
      },
      { merge: true },
    )
}

/** Judge one workspace, and act on it. Never throws. */
export async function reviewWorkspaceAccount(
  firestore: AdminFirestore,
  orgId: string,
  context: { settings: AccountScreenSettings; bannedNetworks: () => Promise<Set<string>>; nowMs: number },
): Promise<AccountScreenOutcome> {
  try {
    const read = await readSubject(firestore, orgId, context.nowMs)
    if ('skip' in read) return { orgId, verdict: 'skipped', action: 'skipped', detail: read.skip }
    const { subject, org } = read
    const signature = accountScreenSignature(subject, context.settings)
    const reviewRef = firestore.collection(ACCOUNT_SCREEN_REVIEWS_COLLECTION).doc(orgId)
    const prior = await reviewRef.get()
    if (prior.exists && prior.get('signature') === signature) {
      return { orgId, verdict: prior.get('verdict') ?? 'clear', action: 'unchanged' }
    }

    const result = screenAccount({
      workspaceName: subject.orgName,
      siteNames: subject.hosts.map((host) => host.name ?? '').filter(Boolean),
      subdomains: subject.hosts.map((host) => host.subdomain ?? '').filter(Boolean),
      email: subject.email,
      displayName: subject.displayName,
      ips: subject.ips,
      knownBadIpPrefixes: context.settings.ipPrefixes,
      bannedNetworks: subject.ips.length ? await context.bannedNetworks() : [],
      hostingIpPrefixes: context.settings.hostingPrefixes,
    })

    const reviewId = accountScreenReviewId(orgId)
    const reference = accountScreenReference(reviewId)
    const rowRef = firestore.collection(ABUSE_REPORT_COLLECTION).doc(reviewId)
    const row = result.verdict === 'clear' ? null : await rowRef.get()
    const priorStatus = row?.exists ? (text(row.get('status')) ?? null) : null
    const verdict = effectiveAccountScreenVerdict({
      verdict: result.verdict,
      ageDays: subject.ageDays,
      holdEnabled: context.settings.holdEnabled,
      priorStatus,
    })

    await reviewRef.set({
      orgId,
      uid: subject.uid,
      ips: subject.ips,
      signature,
      verdict,
      screenVerdict: result.verdict,
      signals: result.signals.map((signal) => ({ ...signal })),
      screenedAtMs: context.nowMs,
    })

    if (verdict === 'clear') return { orgId, verdict, action: 'none' }

    // A row a person already closed is left closed for a review; only a new
    // hold re-opens the question, and a dismissed row never gets one.
    const first = !row?.exists
    if (!first && priorStatus && priorStatus !== 'open' && verdict === 'review') {
      return { orgId, verdict, action: 'kept-dismissed', reference }
    }
    await fileRow(firestore, subject, result, verdict, reviewId, reference, first)

    if (verdict === 'hold') {
      const hold = await requestAccountSecurityHold({
        orgId,
        accountUid: subject.uid ?? '',
        hostIds: subject.hosts.map((host) => host.id),
        reviewId,
        reference,
        evidence: describeAccountScreenSignals(result.signals),
        siteName: subject.hosts[0]?.name ?? null,
        pageUrl: siteUrl(subject.hosts[0] ?? null),
        org,
        nowMs: context.nowMs,
      })
      return { orgId, verdict, action: 'held', detail: hold, reference }
    }

    await raiseOperatorAlert('security.accountScreenReview', {
      dedupeKey: orgId,
      orgId,
      ...(subject.hosts[0]?.id ? { hostId: subject.hosts[0].id } : {}),
      context: {
        orgName: subject.orgName ?? orgId,
        orgId,
        signal: describeAccountScreenSignals(result.signals),
        reference,
        reviewId,
      },
    })
    return { orgId, verdict, action: 'flagged', reference }
  } catch (error) {
    console.error('[account-screen] a workspace could not be reviewed', orgId, error)
    return { orgId, verdict: 'skipped', action: 'skipped', detail: 'error' }
  }
}

/** What one run did. */
export interface AccountScreenRun {
  enabled: boolean
  candidates: number
  held: number
  flagged: number
  outcomes: AccountScreenOutcome[]
}

/**
 * Judge every workspace created, or that gained a site, in the look-back
 * window. Run before the pending holds are applied, so a hold it requests is
 * placed on the same tick. Never throws.
 */
export async function runAccountScreen(
  firestore: AdminFirestore,
  options: { nowMs?: number } = {},
): Promise<AccountScreenRun> {
  const nowMs = options.nowMs ?? Date.now()
  const run: AccountScreenRun = { enabled: true, candidates: 0, held: 0, flagged: 0, outcomes: [] }
  try {
    const settings = await readAccountScreenSettings(firestore)
    if (!settings.enabled) return { ...run, enabled: false }
    const candidates = await listAccountScreenCandidates(
      firestore,
      nowMs - settings.lookbackHours * 60 * 60_000,
      settings.maxPerRun,
    )
    run.candidates = candidates.length
    let banned: Promise<Set<string>> | null = null
    const bannedNetworks = () => (banned ??= loadBannedNetworks(firestore))
    for (const orgId of candidates) {
      const outcome = await reviewWorkspaceAccount(firestore, orgId, { settings, bannedNetworks, nowMs })
      run.outcomes.push(outcome)
      if (outcome.action === 'held') run.held += 1
      if (outcome.action === 'flagged') run.flagged += 1
    }
  } catch (error) {
    console.error('[account-screen] the run failed', error)
  }
  return run
}
