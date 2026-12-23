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

import { FieldPath } from 'firebase-admin/firestore'
import { INSIGHT_DIGESTS_FIELD, insightDigestSubscribed, notificationMuted } from '@aglyn/aglyn/app-utils/notifications'
import { resolveDigestSchedule, weeklyDigestDue } from '@aglyn/aglyn/app-utils/digest-schedule'
import { liveCustomDomain, TENANT_APEX } from '@aglyn/aglyn/app-utils/host-naming'
import { hostRoleFor } from '@aglyn/aglyn/app-utils/organizations'
import { checkEntitlement, resolveBrandingProfile, resolveEffectivePlan } from '@aglyn/aglyn/app-utils/plan-entitlements'
import { isReleaseFlagOnForOrg, parseOrgReleaseFlagOverrides, type ReleaseFlagValue } from '@aglyn/aglyn/app-utils/release-flags'
import type { AglynOrgMember } from '@aglyn/aglyn/foundation/definitions/organization.types'
import {
  weeklySummaryFootnoteHtml,
  weeklySummaryLeadHtml,
  weeklySummaryNoteHtml,
  weeklySummaryPeriod,
  weeklySummaryPlainDates,
  weeklySummaryRowLink,
  weeklySummarySectionsHtml,
  type WeeklySummaryColors,
  type WeeklySummarySection,
  type WeeklySummarySectionRow,
} from '@aglyn/aglyn/app-utils/weekly-summary'
import { pluginFigureCellText, pluginFigureDay, type PluginFigureColumn } from '@aglyn/aglyn/plugin-manager/plugin-figures'
import {
  AI_INSIGHT_DIGEST_DAYS,
  aiInsightDigestPeriod,
  aiInsightSourceHref,
  AI_INSIGHTS_COLLECTION,
  aiInsightIsoWeek,
  type AiInsight,
  type AiInsightRecord,
  type AiInsightTable,
} from '../model/ai-insight'
import { isAiOnForSite } from '../model/ai-site-switch'
import { cancelAiJob, createAiJob, getAiJob } from '../jobs/ai-jobs'

/**
 * THE WEEKLY INSIGHTS (AGL-2915): `POST /api/admin/ai-insights-digest`, twice
 * a day on the console's scheduler.
 *
 * ## Who asked for it
 *
 * A person turns weekly insights on for a workspace beside the answers
 * themselves (`users/{uid}.insightDigests.{orgId}`), and off there or in
 * Notifications. It is opt-in, because each digest is a generation the
 * workspace pays for. At the sweep, every rung is asked again rather than
 * trusted from the switch: the workspace's plan includes `aiGenerative`,
 * `release_ai_generative` is on for it, its AI is not paused, the site has AI
 * on, and the person still holds `ai.generate` on the site.
 *
 * ## Monday: one job per site
 *
 * On a Monday run, for each workspace with someone who asked, the sites those
 * people reach — the busiest `AI_INSIGHT_DIGEST_MAX_SITES` by yesterday's page
 * views — each get one `insight` job with the `digest` surface, created by the
 * first of them who may generate there. The job runs on the AI jobs beat like
 * any other: it reserves, meters and records its credits, and a workspace at
 * its band — a Free one that has used its credits — has its job parked by the
 * reservation like any other. `orgs/{orgId}/aiInsightDigests/{week}` records
 * the jobs; `aiInsightDigestQueue/{week}` lists the workspaces still owed a
 * delivery, so a run that delivers reads one document rather than every
 * workspace.
 *
 * ## Every run: deliver what is written, at each person's hour (AGL-4308)
 *
 * The route runs every hour. A person is sent a written digest once their
 * own Monday has reached the hour they chose for their daily emails and
 * notifications (6:00 AM in their zone until they choose), or on any later
 * day of their week; until then the site stays pending for them, and the
 * next hourly run asks again. Creation is unchanged: Monday from 06:00 UTC.
 *
 * A digest whose job is done and kept at least one insight is delivered once:
 * a `content.insightsDigest` notification (unless the person muted the
 * category) and an email through the platform's own sending path, to each
 * person who asked for the workspace's insights and reaches the site. A job
 * that failed, kept nothing, or parked for credits is SKIPPED SILENTLY: a
 * parked job is canceled rather than left to spend later, and nobody is told,
 * because nobody asked about that week in particular. A job still running
 * past `AI_INSIGHT_DIGEST_DEADLINE_MS` is canceled and skipped the same way.
 *
 * The email says only what the answer says, drawn to be run down rather than
 * read: the AI's reading of the week, then a block for each insight with what
 * most likely drove it, one thing to do next and the rows it rests on. The free
 * Weekly summary lists the figures; this says what they meant (AGL-4131). Every
 * reader draws the same way, from its table's own columns. It is sent by the
 * platform to a person who asked for it, never to a contact.
 */

type Firestore = FirebaseFirestore.Firestore

export const AI_INSIGHTS_DIGEST_CRON_ID = 'ai-insights-digest'
export const AI_INSIGHTS_DIGEST_PATH = 'admin/ai-insights-digest'

/** Orgs one call reads; a chunk that times out never advances the cursor, so the safe size is one that finishes. */
export const AI_INSIGHT_DIGEST_ORG_CHUNK = 25

/** Sites one workspace's digest covers a week. */
export const AI_INSIGHT_DIGEST_MAX_SITES = 5

/** Sites a workspace's sweep reads before it ranks them. */
export const AI_INSIGHT_DIGEST_HOST_READ_LIMIT = 50

/**
 * The page views a week needs to be worth explaining. Under this, a reading
 * rests on a handful of visits and would spend credits saying nothing, so the
 * site gets no job and the free Weekly summary stands alone.
 */
export const AI_INSIGHT_DIGEST_MIN_VIEWS = 50

/** Workspaces one run delivers to, per week. */
export const AI_INSIGHT_DIGEST_DELIVER_LIMIT = 100

/** How long a digest's job may take before its week is given up. */
export const AI_INSIGHT_DIGEST_DEADLINE_MS = 48 * 60 * 60_000

/**
 * The time one call works before it stops and leaves the rest to the next:
 * inside the plugin dispatcher's 60 s function ceiling, with room for the
 * reads before the first check and the reply after the last. A call killed
 * mid-send could send one person a site's digest twice, because a send is
 * stamped after it goes.
 */
export const AI_INSIGHT_DIGEST_RUN_BUDGET_MS = 45_000

export const AI_INSIGHT_DIGEST_MARKERS = 'aiInsightDigests'
export const AI_INSIGHT_DIGEST_QUEUE = 'aiInsightDigestQueue'

/** `quiet`: too little traffic to explain, so no job was made and no credits were drawn. */
export type AiInsightDigestSiteState = 'pending' | 'delivered' | 'skipped' | 'quiet'

export interface AiInsightDigestSite {
  /** `''` for a quiet site, which has no job. */
  jobId: string
  name: string
  state: AiInsightDigestSiteState
  /**
   * The people already sent this site's digest, so a run the send rate
   * stopped never sends one twice. Dropped when the site settles, so a
   * settled marker names no person.
   */
  sent?: Record<string, boolean>
}

export interface AiInsightDigestMarker {
  week: string
  createdAtMs: number
  sites: Record<string, AiInsightDigestSite>
}

/** What a send answered: whether it went, and whether the platform's send rate refused it for now. */
export interface AiInsightDigestSendResult {
  sent: boolean
  rateLimited: boolean
}

/** Everything the sweep reaches beyond Firestore, so a spec can hold each one. */
export interface AiInsightDigestDeps {
  firestore: Firestore
  now: Date
  flagValue: ReleaseFlagValue
  listMembers: (orgId: string) => Promise<AglynOrgMember[]>
  mayGenerate: (orgId: string, hostId: string, member: AglynOrgMember) => Promise<boolean>
  paused: (orgId: string) => Promise<boolean>
  notify: (uid: string, payload: { title: string; body: string; link: string; orgId: string; hostId: string }) => Promise<void>
  send: (email: {
    to: string
    subject: string
    text: string
    fromName: string
    /** The site the digest is about, and the org whose brand it wears (AGL-3367). */
    siteName: string
    org: Record<string, unknown>
    /** The designed email's merge values, from {@link aiInsightDigestEmailParts}. */
    merge?: Record<string, string>
  }) => Promise<AiInsightDigestSendResult>
  /** The console's absolute origin for an email link, or `''` when none is configured. */
  consoleOrigin: string
  /** The org's email theme, as the digest's drawing needs it. */
  colors: (org: Record<string, unknown>) => WeeklySummaryColors
  /** The call's working time; `AI_INSIGHT_DIGEST_RUN_BUDGET_MS` unless a spec holds it. */
  budgetMs?: number
}

export interface AiInsightDigestReport {
  week: string
  swept: number
  created: number
  delivered: number
  skipped: number
  /** The send rate refused or the call's time ran out; the run stops, and the next one delivers the rest. */
  deferred: boolean
  nextCursor: string | null
  done: boolean
}

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** The week a Monday digest covers: the week the run falls in. */
export function aiInsightDigestWeek(now: Date): string {
  return aiInsightIsoWeek(now)
}

/** The week before, whose late digests a run still delivers. */
function previousWeek(now: Date): string {
  return aiInsightIsoWeek(new Date(now.getTime() - 7 * 86_400_000))
}

/**
 * A digest email's words: the insights, the site's Analytics page, and where
 * to turn it off. The digest is an AI job metered against the workspace, so
 * it says what it drew, and it names the workspace a member of several asked
 * for it in.
 */
export function aiInsightDigestEmailText(input: {
  siteName: string
  productName: string
  /** The AI's read of the week, when it wrote one. */
  overview?: string | null
  insights: ReadonlyArray<Pick<AiInsight, 'text' | 'headline' | 'why' | 'next'>>
  /** Absolute links, or `null` where no console origin is configured to build one from. */
  analyticsUrl: string | null
  settingsUrl: string | null
  /** The workspace the digest was asked for in; `''` falls back to "this workspace". */
  workspaceName?: string
  /** The AI credits the digest's job drew; 0 or absent says nothing. */
  creditsSpent?: number
  /** The week the figures cover, "Oct 5 – Oct 11"; absent says "this week". */
  periodLabel?: string
}): string {
  const workspace = input.workspaceName?.trim() || ''
  const credits = Math.max(0, Math.round(Number(input.creditsSpent) || 0))
  const drew = credits
    ? ` Writing it used ${credits.toLocaleString('en-US')} of ` +
      `${workspace ? `${workspace}’s` : 'the workspace’s'} AI credits.`
    : ''
  const forWhom = workspace || 'this workspace'
  return [
    input.periodLabel
      ? `Here is what ${input.siteName}'s figures showed last week, ${input.periodLabel}.${drew}`
      : `Here is what ${input.siteName}'s figures showed this week.${drew}`,
    '',
    ...(input.overview ? [`The week in short: ${weeklySummaryPlainDates(input.overview)}`, ''] : []),
    ...input.insights.map((insight, index) => `${index + 1}. ${aiInsightDigestLine(insight)}`),
    '',
    input.analyticsUrl
      ? `Each of these is traced to the figures it cites. See them in ${input.productName}: ${input.analyticsUrl}`
      : `Each of these is traced to the figures it cites. See them on the site's Analytics page in ${input.productName}.`,
    '',
    input.settingsUrl
      ? `You asked for weekly insights for ${forWhom}. Turn them off in Notifications: ${input.settingsUrl}`
      : `You asked for weekly insights for ${forWhom}. Turn them off in your Notifications settings.`,
  ].join('\n')
}

/** An insight in plain text, its dates as a person says them, its reason and next step on their own lines. */
function aiInsightDigestLine(insight: Pick<AiInsight, 'text' | 'headline' | 'why' | 'next'>): string {
  const text = weeklySummaryPlainDates(insight.text)
  return [
    insight.headline ? `${insight.headline}: ${text}` : text,
    ...(insight.why ? [`Likely why: ${weeklySummaryPlainDates(insight.why)}`] : []),
    ...(insight.next ? [`Try this: ${weeklySummaryPlainDates(insight.next)}`] : []),
  ].join('\n')
}

/** The most rows an insight lists under it: support for what it says, not a report. */
export const AI_INSIGHT_DIGEST_MAX_ROWS = 3

/** The columns that hold a figure a row can show, as against a label or a change. */
const FIGURE_KINDS: ReadonlyArray<PluginFigureColumn['kind']> = ['count', 'money', 'percent', 'duration']

/** The rows an insight cites in a table, each once, in the order it cites them. */
function citedRows(insight: AiInsight, table: AiInsightTable): number[] {
  const rows = insight.cites.filter((cite) => cite.table === table.ref).flatMap((cite) => cite.rows)
  return [...new Set(rows)].filter((row) => Number.isInteger(row) && table.rows[row])
}

/**
 * The rows under an insight, from the table's own columns, so a reader added
 * tomorrow draws without a line here: each with its change where the table
 * has one, else with its second figure. A table of days, or one with no
 * figures, draws nothing: the free email carries the week, this one the reading.
 */
function aiInsightDigestRows(
  table: AiInsightTable,
  cited: readonly number[],
  siteUrl: string | null,
): WeeklySummarySectionRow[] {
  const label = table.columns.find((column) => column.kind === 'text' || column.kind === 'date')
  const figures = table.columns.filter((column) => FIGURE_KINDS.includes(column.kind))
  const change = table.columns.find((column) => column.kind === 'change')
  if (!label || label.kind === 'date' || !figures.length) return []
  // A `figure` row names what it counts. Any other row's count takes its column's word.
  const counted = label.key !== 'figure'
  const text = (column: PluginFigureColumn, row: AiInsightTable['rows'][number]) => {
    const cell = pluginFigureCellText(table, column.key, row[column.key])
    return counted && column.kind === 'count' ? `${cell} ${column.label.toLowerCase()}` : cell
  }
  const shown = figures.slice(0, change ? 1 : 2)
  return cited.slice(0, AI_INSIGHT_DIGEST_MAX_ROWS).map((index) => {
    const row = table.rows[index]
    const moved = change ? row[change.key] : null
    return {
      ...weeklySummaryRowLink(String(row[label.key] ?? ''), siteUrl),
      value: shown.map((column) => text(column, row)).join(' · '),
      change: typeof moved === 'number' ? moved : null,
    }
  })
}

/** The note's blocks: one an insight, in the order written, with what it rests on and where to act on it. */
function aiInsightDigestSections(
  insights: readonly AiInsight[],
  input: { tables: readonly AiInsightTable[]; siteUrl: string | null; sourceUrl: (table: AiInsightTable) => string | null },
): WeeklySummarySection[] {
  return insights.map((insight) => {
    const cited = insight.cites.flatMap((cite) => input.tables.find((table) => table.ref === cite.table) ?? [])
    const report = cited.find((table) => input.sourceUrl(table))
    const url = report ? input.sourceUrl(report) : null
    const rows = cited.map((table) => aiInsightDigestRows(table, citedRows(insight, table), input.siteUrl)).find((list) => list.length)
    return {
      points: [
        {
          headline: insight.headline?.trim() || null,
          text: weeklySummaryPlainDates(insight.text),
          why: insight.why ? weeklySummaryPlainDates(insight.why) : null,
          next: insight.next ? weeklySummaryPlainDates(insight.next) : null,
          nextLink: report && url ? { label: report.source.label, url } : null,
        },
      ],
      ...(rows ? { rows } : {}),
    }
  })
}

/**
 * The note's drawn parts: the week in short, one block an insight, what the
 * figures could not answer, and the small print. It carries no tiles and no
 * chart: the free Weekly summary lists the figures, and this says what they
 * meant, why they moved and what to do.
 */
export function aiInsightDigestEmailHtml(input: {
  /** The AI's read of the week; absent on an answer from before it was asked for. */
  overview?: string | null
  insights: readonly AiInsight[]
  tables: readonly AiInsightTable[]
  /** What the figures could not answer. */
  gap?: string | null
  colors: WeeklySummaryColors
  /** The site's own address, which a row naming a page links to. */
  siteUrl: string | null
  /** Where a table's figures live in the console, absolute. */
  sourceUrl: (table: AiInsightTable) => string | null
  /** The sentence that says what the digest cost. */
  why: string
  settingsUrl: string | null
}): Record<'digest.html' | 'digest.footnote', string> {
  return {
    'digest.html':
      (input.overview ? weeklySummaryLeadHtml('The week in short', weeklySummaryPlainDates(input.overview), input.colors) : '') +
      weeklySummarySectionsHtml(aiInsightDigestSections(input.insights, input), input.colors) +
      (input.gap ? weeklySummaryNoteHtml(input.gap, input.colors) : ''),
    'digest.footnote': weeklySummaryFootnoteHtml(
      input.why,
      input.settingsUrl ? { label: 'Turn off weekly insights', url: input.settingsUrl } : null,
      input.colors,
    ),
  }
}

/**
 * The same digest as {@link aiInsightDigestEmailText}, cut into the parts the
 * `ai-insights-digest` system email draws: the workspace and week above the
 * heading, the figures and insights, a button to the site's Analytics page,
 * what it cost, and where to turn it off.
 */
export function aiInsightDigestEmailParts(
  input: Parameters<typeof aiInsightDigestEmailText>[0],
): Record<
  'digest.eyebrow' | 'digest.intro' | 'digest.insights' | 'digest.analyticsUrl' | 'digest.why',
  string
> {
  const workspace = input.workspaceName?.trim() || ''
  const credits = Math.max(0, Math.round(Number(input.creditsSpent) || 0))
  const spent = credits
    ? ` Writing these used ${credits.toLocaleString('en-US')} of ${workspace ? `${workspace}’s` : 'the workspace’s'} AI credits.`
    : ''
  return {
    'digest.eyebrow': [workspace, input.periodLabel?.trim()].filter(Boolean).join(' · '),
    'digest.intro':
      `What ${input.siteName}'s figures showed ${input.periodLabel ? 'last week' : 'this week'}. ` +
      'Each one is traced to the figures it cites, so you can check it on the Analytics page.',
    'digest.insights': input.insights
      .map((insight, index) => `${index + 1}. ${aiInsightDigestLine(insight)}`)
      .join('\n\n'),
    'digest.analyticsUrl': input.analyticsUrl ?? '',
    'digest.why': `Every number here is checked against ${input.siteName}'s own figures. The reasons and suggestions are the AI's reading of them.${spent}`,
  }
}

async function readUsers(firestore: Firestore, uids: readonly string[]) {
  if (!uids.length) return new Map<string, FirebaseFirestore.DocumentSnapshot>()
  const docs = await firestore.getAll(...uids.map((uid) => firestore.collection('users').doc(uid)))
  return new Map(docs.map((doc) => [doc.id, doc]))
}

/** Creates one workspace's digests for the week; answers how many jobs it created. */
async function createOrgDigest(
  deps: AiInsightDigestDeps,
  orgDoc: FirebaseFirestore.QueryDocumentSnapshot,
  week: string,
): Promise<number> {
  const { firestore, now } = deps
  const orgId = orgDoc.id
  const org = (orgDoc.data() ?? {}) as Record<string, unknown>
  if (!checkEntitlement(org as never, 'aiGenerative')) return 0
  const flagOn = isReleaseFlagOnForOrg(
    'release_ai_generative',
    deps.flagValue,
    orgId,
    parseOrgReleaseFlagOverrides(org['releaseFlags']),
    resolveEffectivePlan(org as never),
  )
  if (!flagOn || (await deps.paused(orgId))) return 0
  const markerRef = orgDoc.ref.collection(AI_INSIGHT_DIGEST_MARKERS).doc(week)
  if ((await markerRef.get()).exists) return 0

  const members = (await deps.listMembers(orgId)).filter((member) => member.orgSuspended !== true)
  const users = await readUsers(firestore, members.map((member) => member.$id).sort())
  const subscribers = members
    .filter((member) => insightDigestSubscribed(users.get(member.$id)?.get(INSIGHT_DIGESTS_FIELD), orgId))
    .sort((a, b) => a.$id.localeCompare(b.$id))
  if (!subscribers.length) return 0

  const hosts = await firestore
    .collection('hosts')
    .where('orgId', '==', orgId)
    .limit(AI_INSIGHT_DIGEST_HOST_READ_LIMIT)
    .get()
  const { from } = weeklySummaryPeriod(now)
  const dayIds = Array.from({ length: AI_INSIGHT_DIGEST_DAYS }, (_, index) =>
    pluginFigureDay(new Date(Date.parse(`${from}T00:00:00Z`) + index * 86_400_000)),
  )
  const candidates: Array<{ hostId: string; name: string; creator: string; views: number }> = []
  for (const host of hosts.docs) {
    const data = host.data() ?? {}
    if (!isAiOnForSite(org, data)) continue
    let creator: string | null = null
    for (const member of subscribers) {
      if (hostRoleFor(member, host.id) !== null && (await deps.mayGenerate(orgId, host.id, member))) {
        creator = member.$id
        break
      }
    }
    if (!creator) continue
    const days = await firestore.getAll(...dayIds.map((day) => host.ref.collection('analytics').doc(day)))
    candidates.push({
      hostId: host.id,
      name: str(data['displayName']) || str(data['name']) || str(data['subdomain']) || host.id,
      creator,
      views: days.reduce((sum, day) => sum + (Number(day.get('total') ?? 0) || 0), 0),
    })
  }
  const chosen = candidates
    .sort((a, b) => b.views - a.views || a.hostId.localeCompare(b.hostId))
    .slice(0, AI_INSIGHT_DIGEST_MAX_SITES)
  if (!chosen.length) return 0

  const sites: Record<string, AiInsightDigestSite> = {}
  const active = chosen.filter((site) => site.views >= AI_INSIGHT_DIGEST_MIN_VIEWS)
  for (const site of chosen) {
    if (site.views < AI_INSIGHT_DIGEST_MIN_VIEWS) sites[site.hostId] = { jobId: '', name: site.name, state: 'quiet' }
  }
  for (const site of active) {
    const job = await createAiJob(
      firestore,
      {
        orgId,
        hostId: site.hostId,
        kind: 'insight',
        brief: `Weekly insights for ${site.name}`,
        inputs: { surface: 'digest', week, through: weeklySummaryPeriod(now).to },
        createdBy: site.creator,
      },
      now,
    )
    sites[site.hostId] = { jobId: job.$id, name: site.name, state: 'pending' }
  }
  // Stamped even when every site was quiet, so the next run of the week does
  // not read them all again, and a quiet site is on record as quiet.
  const marker: AiInsightDigestMarker = { week, createdAtMs: now.getTime(), sites }
  await markerRef.set(marker)
  if (!active.length) return 0
  await firestore
    .collection(AI_INSIGHT_DIGEST_QUEUE)
    .doc(week)
    .set({ week, pending: { [orgId]: true } }, { merge: true })
  return active.length
}

/** Delivers or settles one workspace's digests for a week; `deferred` when the send rate refused. */
async function deliverOrgDigest(
  deps: AiInsightDigestDeps,
  orgId: string,
  week: string,
  overBudget: () => boolean,
): Promise<{ delivered: number; skipped: number; settled: boolean; deferred: boolean }> {
  const { firestore, now } = deps
  const orgRef = firestore.collection('orgs').doc(orgId)
  const markerRef = orgRef.collection(AI_INSIGHT_DIGEST_MARKERS).doc(week)
  const markerSnapshot = await markerRef.get()
  const result = { delivered: 0, skipped: 0, settled: true, deferred: false }
  if (!markerSnapshot.exists) return result
  const marker = markerSnapshot.data() as AiInsightDigestMarker
  const org = ((await orgRef.get()).data() ?? {}) as Record<string, unknown>
  let members: AglynOrgMember[] | null = null
  const branding = resolveBrandingProfile(org as never)

  for (const [hostId, site] of Object.entries(marker.sites ?? {})) {
    if (site.state !== 'pending') continue
    const settle = async (state: AiInsightDigestSiteState) => {
      // Replaced whole rather than merged, which drops `sent`.
      const settled: AiInsightDigestSite = { jobId: site.jobId, name: site.name, state }
      await markerRef.update({ [`sites.${hostId}`]: settled })
      if (state === 'delivered') result.delivered += 1
      else result.skipped += 1
    }
    const job = await getAiJob(firestore, orgId, site.jobId)
    if (!job || job.status === 'failed' || job.status === 'canceled') {
      await settle('skipped')
      continue
    }
    if (job.status !== 'done') {
      const late = now.getTime() - Number(marker.createdAtMs ?? 0) > AI_INSIGHT_DIGEST_DEADLINE_MS
      // A job parked for credits — a Free workspace at its band — is given up
      // rather than left to spend on a week that is already over.
      if (job.status === 'needs_input' || late) {
        await cancelAiJob(firestore, orgId, site.jobId, now)
        await settle('skipped')
      } else {
        result.settled = false
      }
      continue
    }
    const answer = await orgRef.collection(AI_INSIGHTS_COLLECTION).doc(site.jobId).get()
    const record = answer.exists ? (answer.data() as AiInsightRecord) : null
    if (!record?.insights?.length) {
      await settle('skipped')
      continue
    }

    members ??= (await deps.listMembers(orgId)).filter((member) => member.orgSuspended !== true)
    const reaching = members.filter((member) => hostRoleFor(member, hostId) !== null)
    const users = await readUsers(firestore, reaching.map((member) => member.$id).sort())
    const host = (await firestore.collection('hosts').doc(hostId).get()).data() ?? {}
    const orgSlug = str(org['slug'])
    const subdomain = str(host['subdomain'])
    const origin = deps.consoleOrigin
    const analyticsUrl = origin && orgSlug && subdomain ? `${origin}/${orgSlug}/hosts/${subdomain}/analytics` : null
    let waiting = false
    for (const member of reaching.sort((a, b) => a.$id.localeCompare(b.$id))) {
      const user = users.get(member.$id)
      if (!insightDigestSubscribed(user?.get(INSIGHT_DIGESTS_FIELD), orgId)) continue
      if (site.sent?.[member.$id]) continue
      // Not yet their hour: the site stays pending, and a later run sends it.
      if (!weeklyDigestDue(now.getTime(), resolveDigestSchedule(user?.data()))) {
        waiting = true
        continue
      }
      if (overBudget()) {
        // Out of time: what was sent is stamped, and the next run sends the rest.
        result.deferred = true
        result.settled = false
        return result
      }
      const address = str(member.email ?? user?.get('email')).toLowerCase()
      if (address.includes('@')) {
        const emailInput = {
          siteName: site.name,
          productName: branding.productName,
          overview: record.overview ?? null,
          insights: record.insights,
          analyticsUrl,
          settingsUrl: origin ? `${origin}/manage/notifications` : null,
          workspaceName: str(org['name']),
          creditsSpent: job.creditsSpent,
          periodLabel: aiInsightDigestPeriod(job.inputs, new Date(Number(marker.createdAtMs) || now.getTime())).label,
        }
        const parts = aiInsightDigestEmailParts(emailInput)
        const domain = liveCustomDomain(host as never) ?? (subdomain ? `${subdomain}.${TENANT_APEX}` : '')
        const sent = await deps.send({
          to: address,
          subject: `Your weekly insights for ${site.name}`,
          text: aiInsightDigestEmailText(emailInput),
          fromName: branding.fromName,
          siteName: site.name,
          org,
          merge: {
            ...parts,
            ...aiInsightDigestEmailHtml({
              overview: record.overview ?? null,
              insights: record.insights,
              tables: record.tables ?? [],
              gap: record.gap ?? null,
              colors: deps.colors(org),
              siteUrl: domain ? `https://${domain}` : null,
              sourceUrl: (table) => {
                const href = origin ? aiInsightSourceHref(table, { orgSlug, host: subdomain || null }) : null
                return href ? `${origin}${href}` : null
              },
              why: parts['digest.why'],
              settingsUrl: emailInput.settingsUrl,
            }),
          },
        })
        if (sent.rateLimited) {
          // Nothing is marked, so the next run delivers this site whole.
          result.deferred = true
          result.settled = false
          return result
        }
      }
      if (!notificationMuted(user?.get('notificationPrefs'), 'content.insightsDigest')) {
        await deps.notify(member.$id, {
          title: `Weekly insights · ${site.name}`,
          body: aiInsightDigestLine(record.insights[0]),
          link: `/${hostId}/analytics`,
          orgId,
          hostId,
        })
      }
      await markerRef.set({ sites: { [hostId]: { sent: { [member.$id]: true } } } }, { merge: true })
    }
    if (waiting) {
      result.settled = false
      continue
    }
    await settle('delivered')
  }
  return result
}

/**
 * One call of the sweep: delivery for this week and the last on the first
 * call, then — on a Monday — one chunk of workspaces' creation, resumed by
 * `cursor`. The response shape is the console crons' (`nextCursor`, `done`),
 * so the scheduler's loop carries a platform of any size across calls.
 */
export async function runAiInsightDigestSweep(
  deps: AiInsightDigestDeps,
  options: { cursor: string | null },
): Promise<AiInsightDigestReport> {
  const { firestore, now } = deps
  const startedAtMs = Date.now()
  const budgetMs = deps.budgetMs ?? AI_INSIGHT_DIGEST_RUN_BUDGET_MS
  const overBudget = () => Date.now() - startedAtMs > budgetMs
  const week = aiInsightDigestWeek(now)
  const report: AiInsightDigestReport = {
    week,
    swept: 0,
    created: 0,
    delivered: 0,
    skipped: 0,
    deferred: false,
    nextCursor: null,
    done: true,
  }

  if (!options.cursor) {
    for (const owed of [previousWeek(now), week]) {
      const queueRef = firestore.collection(AI_INSIGHT_DIGEST_QUEUE).doc(owed)
      const pending = Object.entries(((await queueRef.get()).get('pending') ?? {}) as Record<string, unknown>)
        .filter(([, owed]) => owed === true)
        .map(([orgId]) => orgId)
        .sort()
        .slice(0, AI_INSIGHT_DIGEST_DELIVER_LIMIT)
      for (const orgId of pending) {
        if (overBudget()) {
          report.deferred = true
          return report
        }
        try {
          const delivered = await deliverOrgDigest(deps, orgId, owed, overBudget)
          report.delivered += delivered.delivered
          report.skipped += delivered.skipped
          if (delivered.settled) {
            await queueRef.set({ pending: { [orgId]: false } }, { merge: true })
          }
          if (delivered.deferred) {
            report.deferred = true
            return report
          }
        } catch (error) {
          console.error('ai insight digest delivery failed', { orgId, week: owed, error })
        }
      }
    }
  }

  // Monday is the week's first day by ISO 8601, and the day a digest is made:
  // from 06:00 UTC, as when the route ran only at 06:00 and 14:00. The route
  // now runs hourly (AGL-4308) so each person is sent theirs at their own
  // hour; the later Monday runs re-ask creation, which the markers make safe.
  if (now.getUTCDay() !== 1 || now.getUTCHours() < 6) return report

  let query = firestore.collection('orgs').orderBy(FieldPath.documentId()).limit(AI_INSIGHT_DIGEST_ORG_CHUNK + 1)
  if (options.cursor) query = query.startAfter(firestore.collection('orgs').doc(options.cursor))
  const page = await query.get()
  const orgs = page.docs.slice(0, AI_INSIGHT_DIGEST_ORG_CHUNK)
  for (const [index, orgDoc] of orgs.entries()) {
    if (overBudget()) {
      // Out of time: the next call resumes after the last workspace read. A
      // call that read none has no cursor to hand on, and the next scheduled
      // run starts the week's workspaces again, which the markers make safe.
      report.nextCursor = index ? orgs[index - 1].id : (options.cursor ?? null)
      report.done = report.nextCursor === null
      return report
    }
    report.swept += 1
    try {
      report.created += await createOrgDigest(deps, orgDoc, week)
    } catch (error) {
      console.error('ai insight digest creation failed', { orgId: orgDoc.id, week, error })
    }
  }
  const more = page.docs.length > AI_INSIGHT_DIGEST_ORG_CHUNK
  report.nextCursor = more ? (orgs[orgs.length - 1]?.id ?? null) : null
  report.done = !more
  return report
}
