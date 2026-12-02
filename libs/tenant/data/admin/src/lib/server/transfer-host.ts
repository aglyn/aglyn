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

import {
  type ConsentGroupSiteHold,
  consentGroupSiteHold,
} from '@aglyn/aglyn/app-utils/consent-groups'
import { holdsDedicatedSendingDomain } from '@aglyn/aglyn/app-utils/dedicated-sending-domain'
import type { HostTransferHold, HostTransferPlan } from '@aglyn/aglyn/app-utils/host-transfer'
import { checkQuota } from '@aglyn/aglyn/app-utils/plan-entitlements'
import { hostScopeToken, SCOPE_MODE_ALL_EXCEPT } from '@aglyn/aglyn/app-utils/scope-tokens'
import { MEDIA_CDN_ROUTE } from '@aglyn/aglyn/app-utils/media-ref'
import { resolveHostEnabledPlugins } from '@aglyn/aglyn/plugin-manager/enabled-plugins'
import { listPluginOrgCollections } from '@aglyn/aglyn/plugin-manager/plugin-host-collections'
import {
  copyPluginSiteResources,
  finishPluginSiteResourceMoves,
  previewPluginSiteResourceMoves,
  undoPluginSiteResourceMoves,
} from '@aglyn/aglyn/plugin-manager/plugin-site-resources'
import { normalizeSendingDomain } from '@aglyn/shared-util-email'
import { FieldValue } from 'firebase-admin/firestore'
import firebaseAdmin from './firebase-admin'
import {
  deleteHostProjectionForAllMembers,
  syncHostProjectionForMembers,
} from './host-memberships'
import { readUsageSources } from './live-page-usage'
import { syncOrgAuthProjections } from './organizations'
import { sweepScopeSharingAfterSiteChange } from './scope-sharing-sweep'
import { SENDING_LABELS_COLLECTION } from './host-sending-domain'
import { SENDING_DOMAINS_COLLECTION } from './sending-domains'
import { TRACKING_HOSTS_COLLECTION } from './tracking-hosts'
import { API_KEYS_COLLECTION } from './api-keys'
import { CONNECTOR_GRANTS_COLLECTION } from './connector-oauth'

/*
 * MOVING A SITE TO ANOTHER ORGANIZATION (AGL-3381).
 *
 * A site's CONTENT lives under `hosts/{hostId}` and goes wherever the site
 * goes: pages, layouts, versions, forms and their submissions, its members,
 * collections, orders. What ties it to its organization is a handful of
 * pointers and projections, and those are what a transfer rewrites:
 *
 *   hosts/{hostId}           orgId, and memberRoles / memberPermissions
 *                            recomputed from the NEW roster (replaced whole,
 *                            so the old organization's people drop out)
 *   hostIndex/{hostId}       orgId — how routing resolves the owner
 *   orgs/{from}              hosts[hostId], and the site's paid seat pools
 *                            (registerAllocations, collaboratorAllocations)
 *                            released back to the old organization
 *   orgs/{from}/members/*    hostAccess[hostId], hostPermissions[hostId]
 *   users/{uid}/hostMemberships/{hostId}
 *                            the old members' rows deleted, the new ones'
 *                            written
 *   orgs/{to}                hosts[hostId]
 *
 * The dedicated sending domain moves with it, because the reputation a
 * domain has earned is the site's: its record and its click-tracking host
 * move from `orgs/{from}` to `orgs/{to}`, and the label claim names the new
 * organization. It moves only to an organization whose plan may hold one.
 *
 * The site's own media library is `hosts/{hostId}/media`, its objects under
 * `hosts/{hostId}/` and its addresses `media:{hostId}/{id}` and
 * `/api/media/cdn/{hostId}/{id}`: none of it names an organization, so it is
 * already the site's and goes with it untouched — ids, references and CDN
 * links intact, and the new owner replaces files in place from the site's
 * library. The CDN reads the owner off `hostIndex` only for the lock and
 * bandwidth verdicts, which then follow the new organization.
 *
 * What a plugin shares with this site ALONE goes too (AGL-4260): a dataset
 * shared with the site alone is the site's own, by the rule a site delete
 * uses (AGL-4003), and its pages, record pages and search read it from the
 * organization the site belongs to now — so it moves under the same id, with
 * every record. Through the plugin's site-resource mover: copied before the
 * flip (a failure refuses the move with nothing changed), the originals
 * removed after it.
 *
 * ## What stays with the old organization, and why
 *
 *   Workspace media  `orgs/{from}/media`, stored under that organization's
 *                own object prefix. Published pages reference it by address
 *                (`media:org:{from}/…`), so the site keeps showing it; moving
 *                it would mean copying objects and rewriting every page
 *                version that names them. The plan counts the files shared
 *                with the site and NAMES the ones its pages use.
 *   Plugin resources shared with other sites or every site — a dataset the
 *                site shares — are the old organization's. The plan names
 *                each, and every page on the site that draws on one, since
 *                that page renders empty after the move.
 *   Records the site filed for its organization — CRM contacts, lists — are
 *                that organization's customer data, and so are the site's
 *                import jobs (`orgs/{from}/transferJobs`), its history.
 *   API keys and app connections (Claude, ChatGPT) belong to the
 *                organization, not the site: the old one's stop reaching it,
 *                and the new owner connects its own.
 *   Plugin documents a site OWNS on the organization (a declared
 *                `siteField`, e.g. sends made as the site) stay as the old
 *                organization's history: they name its lists, its
 *                containers and the consent it relied on. A plugin that has
 *                work still in flight on them (`holdsTransferWhile`) holds
 *                the transfer until it lands or is cancelled.
 *
 * ## What refuses a transfer
 *
 *   the site or either organization is missing, or it is already there;
 *   the site is in a consent group, or a group change naming it is running
 *     (its refusals are read by its siblings — it leaves the group first);
 *   the destination is at its site limit, unless staff override it;
 *   the site holds a dedicated sending domain the destination's plan
 *     cannot hold (release it first);
 *   a plugin reports work in flight on documents the site owns;
 *   a plugin's resource cannot move (its id is taken in the destination), or
 *     a plugin could not say what moves.
 */

const firestore = () => firebaseAdmin.app().firestore()

/** How many screens, layouts and components the workspace-media scan reads per collection. */
const USAGE_SCAN_LIMIT = 2000

export type { HostTransferHold, HostTransferPlan } from '@aglyn/aglyn/app-utils/host-transfer'

export interface PlanHostTransferInput {
  hostId: string
  toOrgId: string
  /** Staff may place a site past the destination's site limit. */
  overrideSiteLimit?: boolean
}

const count = async (query: FirebaseFirestore.Query): Promise<number> =>
  (await query.count().get()).data().count

const consentHoldMessage = (hold: ConsentGroupSiteHold): string =>
  hold.reason === 'grouped'
    ? `The site is in the consent group "${hold.name}". Remove it from the group first — its opt-outs are read by the other sites in it.`
    : 'A consent group change naming this site has not finished. Wait for it, then transfer.'

/** How many sites an organization holds: its directory or its query, whichever is larger. */
async function sitesHeld(
  db: FirebaseFirestore.Firestore,
  orgId: string,
  org: Record<string, unknown>,
): Promise<number> {
  const directory = org['hosts']
  const mapped =
    directory && typeof directory === 'object'
      ? Object.values(directory as Record<string, unknown>).filter(Boolean).length
      : 0
  const queried = await count(db.collection('hosts').where('orgId', '==', orgId))
  return Math.max(mapped, queried)
}

/** At most this many names are spelled out in one sentence of the plan. */
const NAMES_SHOWN = 12

/** `a, b, c and 4 more` — a list a sentence can carry. */
function namedList(names: string[]): string {
  const shown = names.slice(0, NAMES_SHOWN)
  const rest = names.length - shown.length
  return rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(', ')
}

const plural = (count: number, [one, many]: readonly [string, string]) =>
  `${count} ${count === 1 ? one : many}`

/** One CDN segment, the grammar `media-ref.ts` mints. */
const SEGMENT = '[A-Za-z0-9_-]{1,64}'

/**
 * The ids of the old organization's library files a site names — as a
 * reference (`media:org:{orgId}[:{hostId}]/{id}`) or a CDN path — anywhere in
 * the published trees of its screens, layouts and components and on its own
 * document (its icon, its share card). Read off the serialized documents so a
 * field nobody listed is still seen, the way the where-used scan reads them.
 */
export function workspaceMediaIdsNamed(orgId: string, documents: unknown[]): string[] {
  const escaped = orgId.replace(/[^A-Za-z0-9_-]/g, '')
  if (!escaped) return []
  const pattern = new RegExp(
    `(?:media:|${MEDIA_CDN_ROUTE}/)org:${escaped}(?::${SEGMENT})?/(${SEGMENT})`,
    'g',
  )
  const ids = new Set<string>()
  for (const document of documents) {
    const text = JSON.stringify(document ?? null)
    for (const match of text.matchAll(pattern)) ids.add(match[1])
  }
  return [...ids]
}

/**
 * The transfer, worked out and not performed. Read only: safe to call for a
 * confirmation dialog, and called again by {@link transferHost} so what runs
 * is what was decided a moment ago, not what was true when the dialog opened.
 */
export async function planHostTransfer(input: PlanHostTransferInput): Promise<HostTransferPlan> {
  const db = firestore()
  const hostId = String(input.hostId ?? '').trim()
  const toOrgId = String(input.toOrgId ?? '').trim()
  const holds: HostTransferHold[] = []
  const warnings: string[] = []
  const host = hostId ? await db.collection('hosts').doc(hostId).get() : null
  const hostData = (host?.exists ? host.data() : null) ?? null
  const fromOrgId = typeof hostData?.['orgId'] === 'string' ? (hostData['orgId'] as string) : null
  const [fromOrg, toOrg] = await Promise.all([
    fromOrgId ? db.collection('orgs').doc(fromOrgId).get() : Promise.resolve(null),
    toOrgId ? db.collection('orgs').doc(toOrgId).get() : Promise.resolve(null),
  ])
  const fromData = (fromOrg?.exists ? fromOrg.data() : null) ?? null
  const toData = (toOrg?.exists ? toOrg.data() : null) ?? null

  const plan: HostTransferPlan = {
    hostId,
    siteName: (hostData?.['displayName'] as string | undefined) ?? null,
    fromOrgId,
    fromOrgName: (fromData?.['name'] as string | undefined) ?? null,
    toOrgId,
    toOrgName: (toData?.['name'] as string | undefined) ?? null,
    holds,
    moves: [],
    warnings,
    facts: {
      siteMediaMoving: 0,
      workspaceMediaUsed: [],
      siteResources: [],
      importJobsStaying: 0,
      connectionsStaying: 0,
      mediaStaying: 0,
      ownedDocumentsStaying: [],
      collaboratorsLosingAccess: 0,
      sendingDomain: null,
      pluginsLost: [],
      siteLimit: { used: 0, limit: 0, allowed: true },
    },
  }

  if (!hostData) {
    holds.push({ code: 'no-site', message: 'There is no such site.' })
    return plan
  }
  if (!toData) {
    holds.push({ code: 'no-destination', message: 'There is no such destination organization.' })
    return plan
  }
  if (fromOrgId === toOrgId) {
    holds.push({ code: 'same-organization', message: 'The site already belongs to that organization.' })
    return plan
  }

  // Consent: the site's refusals are its siblings' too.
  const consentHold = fromData ? consentGroupSiteHold(fromData, hostId) : null
  if (consentHold) holds.push({ code: 'consent-group', message: consentHoldMessage(consentHold) })

  // The destination's site limit, counted the way site creation counts it.
  const used = await sitesHeld(db, toOrgId, toData)
  const quota = checkQuota(toData as never, 'hostLimit', used)
  plan.facts.siteLimit = { used, limit: quota.limit, allowed: quota.allowed }
  if (!quota.allowed) {
    if (input.overrideSiteLimit) {
      warnings.push(
        `The destination is at its site limit (${used} of ${quota.limit}); the transfer places this site past it.`,
      )
    } else {
      holds.push({
        code: 'site-limit',
        message: `The destination holds ${used} of its ${quota.limit} sites. Raise its limit, or override it.`,
      })
    }
  }

  // The dedicated sending domain moves only to a plan that may hold one.
  const sendingDomain = normalizeSendingDomain(String(hostData['sendingDomain'] ?? '')) || null
  const sendingLabel = String(hostData['sendingLabel'] ?? '').trim()
  if (sendingLabel || sendingDomain) {
    plan.facts.sendingDomain = sendingDomain ?? sendingLabel
    if (!holdsDedicatedSendingDomain(toData as never)) {
      holds.push({
        code: 'sending-domain',
        message:
          `The site sends as ${plan.facts.sendingDomain}, and the destination's plan cannot hold a ` +
          'dedicated sending domain. Release it from the site first, or raise the destination’s plan.',
      })
    } else {
      warnings.push(`The dedicated sending domain ${plan.facts.sendingDomain} moves with the site.`)
    }
  }

  if (fromOrgId) {
    // Plugin documents the site owns on the old organization, and any still
    // in flight — each plugin's own declaration says which field and which
    // states, so no collection is named here.
    for (const declared of listPluginOrgCollections()) {
      if (!declared.siteField) continue
      const owned = db
        .collection('orgs')
        .doc(fromOrgId)
        .collection(declared.name)
        .where(declared.siteField, '==', hostId)
      const held = await count(owned).catch(() => 0)
      if (held) plan.facts.ownedDocumentsStaying.push({ collection: declared.name, count: held })
      const hold = declared.holdsTransferWhile
      if (held && hold) {
        const moving = await count(owned.where(hold.field, 'in', hold.values)).catch(() => 0)
        if (moving) {
          holds.push({
            code: 'in-flight',
            message:
              `${moving} ${declared.label ?? declared.name} of this site ${moving === 1 ? 'is' : 'are'} ` +
              `still ${hold.values.join(' or ')}. Let ${moving === 1 ? 'it' : 'them'} finish or cancel ` +
              `${moving === 1 ? 'it' : 'them'} first.`,
          })
        }
      }
    }
    if (plan.facts.ownedDocumentsStaying.length) {
      warnings.push(
        'Records the site made for its old organization (' +
          plan.facts.ownedDocumentsStaying.map((row) => `${row.count} ${row.collection}`).join(', ') +
          ') stay there as its history.',
      )
    }

    plan.facts.mediaStaying = await count(
      db
        .collection('orgs')
        .doc(fromOrgId)
        .collection('media')
        .where('visibleTo', 'array-contains', hostScopeToken(hostId)),
    ).catch(() => 0)
    if (plan.facts.mediaStaying) {
      // A file shared with all of the old organization's sites except some
      // reaches this site only while it is one of them: the sweep that runs
      // when the site leaves takes it off every such file (AGL-4047). Only the
      // marked files are read, so this costs nothing where none are.
      const leaving = await db
        .collection('orgs')
        .doc(fromOrgId)
        .collection('media')
        .where('scopeMode', '==', SCOPE_MODE_ALL_EXCEPT)
        .select('visibleTo')
        .get()
        .then(
          (marked) =>
            marked.docs.filter((doc) => {
              const visibleTo = doc.get('visibleTo')
              return Array.isArray(visibleTo) && visibleTo.includes(hostScopeToken(hostId))
            }).length,
        )
        .catch(() => 0)
      const keeping = Math.max(plan.facts.mediaStaying - leaving, 0)
      if (keeping) {
        warnings.push(
          `${keeping} media file(s) stay in the old organization's library. The site keeps ` +
            'showing them, but only the old organization can manage them — deleting them there removes them from this site.',
        )
      }
      if (leaving) {
        warnings.push(
          `${leaving} media file(s) the old organization shares with all of its sites except some stop ` +
            'showing on this site when it moves, because the site is no longer one of those sites. A link ' +
            'to one of them pasted into custom HTML or CSS on the site may keep loading.',
        )
      }
    }

    // The old organization's library files the site's pages name. They stay
    // and keep rendering; named, so staff can say which (AGL-4260).
    const hostRef = db.collection('hosts').doc(hostId)
    const named = await readUsageSources(hostRef, USAGE_SCAN_LIMIT)
      .then(({ candidates }) =>
        workspaceMediaIdsNamed(fromOrgId, [
          hostData,
          ...candidates.screens,
          ...candidates.layouts,
          ...candidates.components,
        ]),
      )
      .catch((error: unknown) => {
        console.error(`[transfer-host] could not read the pages of ${hostId}`, error)
        warnings.push('The site’s pages could not be read, so the workspace files they use are not listed.')
        return [] as string[]
      })
    if (named.length) {
      const media = db.collection('orgs').doc(fromOrgId).collection('media')
      const files = await db.getAll(...named.map((id) => media.doc(id)))
      plan.facts.workspaceMediaUsed = files
        .filter((file) => file.exists)
        .map((file) => ({
          id: file.id,
          name: String(file.get('fileName') ?? file.get('name') ?? '') || file.id,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
      if (plan.facts.workspaceMediaUsed.length) {
        warnings.push(
          `The site’s pages use ${plan.facts.workspaceMediaUsed.length} file(s) from the old organization’s ` +
            `workspace library, which stay there: ${namedList(plan.facts.workspaceMediaUsed.map((file) => file.name))}. ` +
            'They keep showing, but only the old organization can replace or delete them. To hand one to ' +
            'the new owner, upload it to the site’s library and swap it on the page.',
        )
      }
    }

    // What plugins share with this site: what moves with it, what stays and
    // which of its pages go empty (AGL-4260). A plugin that cannot say holds
    // the move — it must not run on a list nobody could read.
    const resourceRows = await previewPluginSiteResourceMoves({ orgId: fromOrgId, hostId, toOrgId })
    if (!resourceRows.length) {
      holds.push({
        code: 'resource-unknown',
        message:
          'No plugin answered what moves with the site (its declarations did not load here), so a dataset ' +
          'shared with it alone could be left behind. Try again in a moment; nothing was changed.',
      })
    }
    for (const row of resourceRows) {
      const preview = row.preview
      if (!preview) {
        holds.push({
          code: 'resource-unknown',
          message: `The ${row.pluginId} plugin could not say what moves with the site. Try again; nothing was changed.`,
        })
        continue
      }
      for (const refusal of preview.refusals) holds.push({ code: 'resource-conflict', message: refusal })
      warnings.push(...preview.notes)
      if (!preview.moving.length && !preview.staying.length) continue
      plan.facts.siteResources.push({
        pluginId: row.pluginId,
        noun: preview.noun,
        itemNoun: preview.itemNoun,
        moving: preview.moving,
        staying: preview.staying,
      })
      if (preview.moving.length) {
        plan.moves.push(
          `${plural(preview.moving.length, preview.noun)} shared with this site alone, same ids and every ` +
            `${preview.itemNoun[0]}: ` +
            preview.moving
              .map((one) => `${one.name} (${one.items === null ? '?' : plural(one.items, preview.itemNoun)})`)
              .join(', ') +
            '. Pages, record pages and search that use them keep working.',
        )
      }
      for (const one of preview.staying) {
        const sharing = one.sharedWith === 'all' ? 'every site' : 'other sites too'
        warnings.push(
          one.pages.length
            ? `The ${preview.noun[0]} "${one.name}" is shared with ${sharing}, so it stays with the old ` +
                `organization — and ${plural(one.pages.length, ['page', 'pages'])} on this site that use it ` +
                `render empty after the move: ${namedList(one.pages)}.`
            : `The ${preview.noun[0]} "${one.name}" is shared with ${sharing}, so it stays with the old ` +
                'organization. No page on this site uses it.',
        )
      }
    }

    // The site's import jobs are the old organization's history.
    plan.facts.importJobsStaying = await count(
      db.collection('orgs').doc(fromOrgId).collection('transferJobs').where('hostId', '==', hostId),
    ).catch(() => 0)
    if (plan.facts.importJobsStaying) {
      warnings.push(
        `${plan.facts.importJobsStaying} import job(s) run on this site stay in the old organization’s history; ` +
          'their undo is no longer available.',
      )
    }

    // API keys and app connections are the organization's: the old one's stop
    // reaching the site.
    const live = async (collection: string) =>
      (await db.collection(collection).where('orgId', '==', fromOrgId).select('revokedAt').get()).docs.filter(
        (doc) => !doc.get('revokedAt'),
      ).length
    plan.facts.connectionsStaying = (
      await Promise.all([live(API_KEYS_COLLECTION), live(CONNECTOR_GRANTS_COLLECTION)].map((read) => read.catch(() => 0)))
    ).reduce((sum, value) => sum + value, 0)
    if (plan.facts.connectionsStaying) {
      warnings.push(
        `The old organization’s ${plan.facts.connectionsStaying} API key(s) and app connection(s) (Claude, ChatGPT) ` +
          'stop reaching this site. The new owner creates its own from its workspace.',
      )
    }

    // Collaborators: old members who reached this site only through a grant.
    const members = await db.collection('orgs').doc(fromOrgId).collection('members').get()
    plan.facts.collaboratorsLosingAccess = members.docs.filter(
      (member) =>
        member.get('allHosts') !== true &&
        member.get('role') !== 'owner' &&
        Boolean((member.get('hostAccess') ?? {})[hostId]),
    ).length
    if (plan.facts.collaboratorsLosingAccess) {
      warnings.push(
        `${plan.facts.collaboratorsLosingAccess} collaborator(s) of the old organization lose access to the site.`,
      )
    }

    const before = resolveHostEnabledPlugins(fromData as never, hostData as never)
    const after = new Set(resolveHostEnabledPlugins(toData as never, hostData as never))
    plan.facts.pluginsLost = before.filter((id) => !after.has(id))
    if (plan.facts.pluginsLost.length) {
      warnings.push(
        `The destination does not enable ${plan.facts.pluginsLost.join(', ')}; what they draw on the site stops rendering.`,
      )
    }
  }

  // The site's own library goes with it: nothing in it names an organization.
  plan.facts.siteMediaMoving = await count(
    db.collection('hosts').doc(hostId).collection('media'),
  ).catch(() => 0)
  plan.moves.unshift(
    'Its pages, layouts, forms and submissions, members, orders and activity.',
    ...(plan.facts.siteMediaMoving
      ? [
          `The site’s own media library: ${plan.facts.siteMediaMoving} file(s), same ids. Every page reference ` +
            'and CDN link keeps resolving, and the new owner replaces files in place from the site library.',
        ]
      : []),
  )

  if (toData['suspendedAt']) {
    warnings.push('The destination organization is suspended, so the site goes offline with it.')
  }
  return plan
}

/** A transfer refused by its plan: nothing was written. */
export class HostTransferRefusedError extends Error {
  readonly plan: HostTransferPlan

  constructor(plan: HostTransferPlan) {
    super(plan.holds.map((hold) => hold.message).join(' '))
    this.name = 'HostTransferRefusedError'
    this.plan = plan
  }
}

/** Move one document from one path to another, deleting the original. */
async function moveDocument(
  from: FirebaseFirestore.DocumentReference,
  to: FirebaseFirestore.DocumentReference,
): Promise<boolean> {
  const snapshot = await from.get()
  if (!snapshot.exists) return false
  await to.set(snapshot.data() ?? {})
  await from.delete()
  return true
}

/**
 * Move a site to another organization (AGL-3381). Re-plans first and refuses
 * — writing nothing — when the plan holds; see the header for what moves,
 * what stays, and why.
 *
 * The ownership flip is one transaction over the site and both organization
 * documents, re-reading the site's organization inside it, so two transfers
 * of one site cannot both land. The site's access list is rebuilt straight
 * after it, before anything else. Everything after the flip is a projection
 * of it, recomputed from the documents rather than carried from the plan, so
 * a failure part-way is finished by running the projections again
 * ({@link syncOrgAuthProjections} and the membership sync).
 *
 * A site that belongs to no organization — left behind by a failed create or
 * a hand edit — is given one the same way, with nothing to release.
 */
export async function transferHost(input: PlanHostTransferInput): Promise<HostTransferPlan> {
  const plan = await planHostTransfer(input)
  if (plan.holds.length) throw new HostTransferRefusedError(plan)
  const db = firestore()
  const { hostId, toOrgId, fromOrgId } = plan
  const hostRef = db.collection('hosts').doc(hostId)
  const fromRef = fromOrgId ? db.collection('orgs').doc(fromOrgId) : null
  const toRef = db.collection('orgs').doc(toOrgId)
  const resources = fromOrgId ? { orgId: fromOrgId, hostId, toOrgId } : null

  // What plugins share with this site alone is copied into the destination
  // FIRST (AGL-4260). A copy that fails throws here, its partial copies
  // removed, and the site never moved. The flip below undoes them if it does
  // not land.
  if (resources) await copyPluginSiteResources(resources)

  const flip = db.runTransaction(async (tx) => {
    const current = await tx.get(hostRef)
    if ((current.get('orgId') ?? null) !== fromOrgId) {
      throw new HostTransferRefusedError({
        ...plan,
        holds: [{ code: 'same-organization', message: 'The site changed organization while this ran.' }],
      })
    }
    if (fromRef) {
      tx.set(
        fromRef,
        {
          hosts: { [hostId]: FieldValue.delete() },
          registerAllocations: { [hostId]: FieldValue.delete() },
          collaboratorAllocations: { [hostId]: FieldValue.delete() },
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      )
    }
    tx.set(
      toRef,
      { hosts: { [hostId]: true }, updatedAt: FieldValue.serverTimestamp() },
      { merge: true },
    )
    tx.update(hostRef, { orgId: toOrgId, updatedAt: FieldValue.serverTimestamp() })
  })
  try {
    await flip
  } catch (error) {
    if (resources) await undoPluginSiteResourceMoves(resources)
    throw error
  }

  // FIRST after the flip: the site's access list, rebuilt whole from the new
  // roster. Until this lands the old organization's people still hold the
  // keys the rules read, so nothing may run ahead of it.
  await syncOrgAuthProjections(toOrgId, hostId)
  // Routing names the new owner.
  await db.collection('hostIndex').doc(hostId).set({ orgId: toOrgId }, { merge: true })

  // Documents shared with all sites except some name their sites, and this
  // site just moved between the two lists they are worked out from. Both never
  // throw, and come before anything below that could.
  await sweepScopeSharingAfterSiteChange({ orgId: toOrgId, reason: 'site-added', hostId })
  if (fromOrgId) {
    await sweepScopeSharingAfterSiteChange({ orgId: fromOrgId, reason: 'site-removed', hostId })
  }

  if (fromRef && fromOrgId) {
    // The old roster's per-site grants on this site, then its projections.
    const grants = await fromRef.collection('members').get()
    for (let at = 0; at < grants.docs.length; at += 400) {
      const batch = db.batch()
      for (const member of grants.docs.slice(at, at + 400)) {
        const access = member.get('hostAccess') ?? {}
        const permissions = member.get('hostPermissions') ?? {}
        if (!(hostId in access) && !(hostId in permissions)) continue
        batch.update(member.ref, {
          [`hostAccess.${hostId}`]: FieldValue.delete(),
          [`hostPermissions.${hostId}`]: FieldValue.delete(),
        })
      }
      await batch.commit()
    }
    await deleteHostProjectionForAllMembers(fromOrgId, hostId)
    await syncOrgAuthProjections(fromOrgId)
  }
  await syncHostProjectionForMembers(toOrgId, hostId)

  // The originals of what moved, now the site reads from its new owner, and
  // the site off the sharing of what stays. Never throws: a failure leaves a
  // duplicate behind, never a loss.
  if (resources) await finishPluginSiteResourceMoves(resources)

  // The dedicated sending domain and its click-tracking host.
  const current = await hostRef.get()
  const domain = normalizeSendingDomain(String(current.get('sendingDomain') ?? '')) || null
  const label = String(current.get('sendingLabel') ?? '').trim()
  if (domain && fromRef) {
    for (const collection of [SENDING_DOMAINS_COLLECTION, TRACKING_HOSTS_COLLECTION]) {
      await moveDocument(
        fromRef.collection(collection).doc(domain),
        toRef.collection(collection).doc(domain),
      )
    }
  }
  if (label) {
    const claim = db.collection(SENDING_LABELS_COLLECTION).doc(label)
    if ((await claim.get()).exists) await claim.update({ orgId: toOrgId })
  }

  return plan
}
