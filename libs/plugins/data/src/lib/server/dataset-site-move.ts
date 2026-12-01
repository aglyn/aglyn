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

import type {
  DocumentReference,
  Firestore,
  QueryDocumentSnapshot,
} from 'firebase-admin/firestore'
import { FieldValue } from 'firebase-admin/firestore'
import { checkDatasetQuota, checkEntitlement } from '@aglyn/aglyn/app-utils/plan-entitlements'
import { screenRoutePathToUrl } from '@aglyn/aglyn/app-utils/screen-route'
import {
  hostScopeToken,
  isSiteOnlyScope,
  ORG_SCOPE_TOKEN,
} from '@aglyn/aglyn/app-utils/scope-tokens'
import type {
  PluginSiteResourceGoing,
  PluginSiteResourceMovePreview,
  PluginSiteResourceMoveRequest,
  PluginSiteResourceStaying,
} from '@aglyn/aglyn/plugin-manager/plugin-site-resources'
import { firebaseAdmin } from '@aglyn/tenant-data-admin'
import {
  readUsageSources,
  type UsageSources,
} from '@aglyn/tenant-data-admin/server/live-page-usage'
import { DATASET_SCAN_LIMIT, screenIdsRepeatingDataset } from './dataset-live-pages'

/**
 * A SITE'S OWN DATASETS MOVE WITH IT (AGL-4260).
 *
 * Datasets belong to the organization, so moving a site to another one
 * (`transferHost`, AGL-3381) left every dataset behind — and the site's pages
 * read datasets from the organization the site belongs to NOW, so each one
 * that repeated over a dataset rendered empty, its record pages 404'd and the
 * site search lost them. The sharing says whose a dataset is, by the rule the
 * site delete uses (`dataset-site-erasure.ts`, AGL-4003):
 *
 * - shared with this site alone, it is the site's: it moves to the new
 *   organization with the SAME id, every record and its sharing, so a page
 *   bound by id, a record template and the search all find it again;
 * - shared with this site and others, it stays, and the site comes off its
 *   sharing once it has left;
 * - shared with every site, it stays, and names no site.
 *
 * Staying costs the site whatever its pages drew from it, so the preview
 * names every page on the moving site that repeats over a staying dataset, or
 * is a record template of one.
 *
 * Reached through the site-resource seam (`plugin-site-resources.ts`): copy
 * before the ownership flip, finish (copy again, remove the originals) after
 * it, undo when the flip does not land.
 */

export interface DatasetSiteMoveDeps {
  /** The Admin SDK handle; specs hand in a double. */
  firestore?: () => Firestore
  /** The site's screens, layouts and components with their published trees. */
  readSources?: (hostRef: DocumentReference) => Promise<UsageSources>
}

const platformFirestore = () => firebaseAdmin.app().firestore() as unknown as Firestore

const datasetsOf = (firestore: Firestore, orgId: string) =>
  firestore.collection('orgs').doc(orgId).collection('datasets')

const nameOf = (doc: { id: string; get(field: string): unknown }) =>
  String(doc.get('displayName') ?? '').trim() || doc.id

/** The datasets the site can see: its own, the ones it shares, and the org-wide ones. */
async function readSiteDatasets(
  firestore: Firestore,
  request: PluginSiteResourceMoveRequest,
): Promise<{
  only: QueryDocumentSnapshot[]
  shared: QueryDocumentSnapshot[]
  everySite: QueryDocumentSnapshot[]
}> {
  const datasets = datasetsOf(firestore, request.orgId)
  const [named, orgWide] = await Promise.all([
    datasets.where('visibleTo', 'array-contains', hostScopeToken(request.hostId)).get(),
    datasets.where('visibleTo', 'array-contains', ORG_SCOPE_TOKEN).get(),
  ])
  const live = (doc: QueryDocumentSnapshot) => !doc.get('deletedAt')
  const siteOnly = (doc: QueryDocumentSnapshot) => isSiteOnlyScope(doc.data(), request.hostId)
  const namedIds = new Set(named.docs.map((doc) => doc.id))
  return {
    only: named.docs.filter((doc) => siteOnly(doc)),
    shared: named.docs.filter((doc) => live(doc) && !siteOnly(doc)),
    everySite: orgWide.docs.filter((doc) => live(doc) && !namedIds.has(doc.id)),
  }
}

/** The ids of the datasets a reference field of this one points into. */
function referencedDatasetIds(doc: QueryDocumentSnapshot): string[] {
  const fields = (doc.get('model') as { fields?: Record<string, unknown> } | undefined)?.fields
  if (!fields || typeof fields !== 'object') return []
  const ids: string[] = []
  for (const field of Object.values(fields)) {
    const target = (field as { type?: string; reference?: { datasetId?: unknown } } | null)
    if (target?.type === 'reference' && typeof target.reference?.datasetId === 'string') {
      ids.push(target.reference.datasetId)
    }
  }
  return ids
}

/** The site's record templates, by the dataset each draws from. */
async function recordTemplatesByDataset(
  hostRef: DocumentReference,
): Promise<Map<string, string[]>> {
  const rows = await hostRef.collection('recordPages').get()
  const byDataset = new Map<string, string[]>()
  for (const doc of rows.docs) {
    const datasetId = String(doc.get('datasetId') ?? '')
    const base = String(doc.get('base') ?? '').replace(/^\/+|\/+$/g, '')
    if (!datasetId) continue
    byDataset.set(datasetId, [...(byDataset.get(datasetId) ?? []), base ? `/${base}/…` : doc.id])
  }
  return byDataset
}

/**
 * What moving the site does to its workspace's datasets. Reads only.
 */
export async function previewSiteDatasetsMove(
  request: PluginSiteResourceMoveRequest,
  deps: DatasetSiteMoveDeps = {},
): Promise<PluginSiteResourceMovePreview> {
  const firestore = (deps.firestore ?? platformFirestore)()
  const { only, shared, everySite } = await readSiteDatasets(firestore, request)
  const refusals: string[] = []
  const notes: string[] = []

  const moving = await Promise.all(
    only.map(async (doc): Promise<PluginSiteResourceGoing> => {
      const items = await doc.ref
        .collection('records')
        .count()
        .get()
        .then((counted) => Number(counted.data().count) || 0)
        .catch(() => null)
      return { id: doc.id, name: nameOf(doc), items }
    }),
  )
  moving.sort((a, b) => a.name.localeCompare(b.name))

  // The destination, read once: an id it already holds refuses the move, a
  // name it already holds is said, and so is its plan's room for datasets.
  if (only.length) {
    const destination = datasetsOf(firestore, request.toOrgId)
    const [taken, theirs, toOrg] = await Promise.all([
      Promise.all(only.map((doc) => destination.doc(doc.id).get())),
      destination.get(),
      firestore.collection('orgs').doc(request.toOrgId).get(),
    ])
    for (const [index, existing] of taken.entries()) {
      if (existing.exists) {
        refusals.push(
          `The destination already has a dataset with the id of "${nameOf(only[index])}" ` +
            `(${only[index].id}), so it cannot move under the id its pages use.`,
        )
      }
    }
    const theirNames = new Set(
      theirs.docs.map((doc) => String(doc.get('nameLower') ?? nameOf(doc).toLowerCase())),
    )
    for (const doc of only) {
      const lower = String(doc.get('nameLower') ?? nameOf(doc).toLowerCase())
      if (theirNames.has(lower)) {
        notes.push(
          `The destination already has a dataset named "${nameOf(doc)}". Both keep their own ids; ` +
            'a page that names the dataset by name rather than by id may pick the other one.',
        )
      }
    }
    const org = (toOrg.data() ?? null) as Record<string, unknown> | null
    if (!checkEntitlement(org as never, 'dataStore')) {
      notes.push(
        'The destination’s plan does not include datasets: the moved ones keep rendering on the site, ' +
          'but the new organization cannot edit them until its plan does.',
      )
    }
    const quota = checkDatasetQuota(org as never, theirs.size + only.length - 1)
    if (!quota.allowed) {
      notes.push(
        `The destination holds ${theirs.size} dataset(s) of its ${quota.limit}; with these it is over its limit, ` +
          'so it cannot add another until it removes some or raises the limit.',
      )
    }
  }

  // A moving dataset's reference field into one that stays stops resolving.
  const movingIds = new Set(only.map((doc) => doc.id))
  for (const doc of only) {
    for (const target of referencedDatasetIds(doc)) {
      if (movingIds.has(target)) continue
      notes.push(
        `"${nameOf(doc)}" links its records to dataset ${target}, which stays with the old organization; ` +
          'those links stop resolving on the site.',
      )
    }
  }

  // What stays, and which of the site's pages draw on it.
  const hostRef = firestore.collection('hosts').doc(request.hostId)
  const staying: PluginSiteResourceStaying[] = []
  const candidates = [
    ...shared.map((doc) => ({ doc, sharedWith: 'sites' as const })),
    ...everySite.map((doc) => ({ doc, sharedWith: 'all' as const })),
  ]
  if (candidates.length) {
    const [sources, templates, host] = await Promise.all([
      (deps.readSources ??
        (async (ref: DocumentReference) =>
          (await readUsageSources(ref as never, DATASET_SCAN_LIMIT)).candidates))(hostRef),
      recordTemplatesByDataset(hostRef),
      hostRef.get(),
    ])
    const screens = (host.get('screens') ?? {}) as Record<string, string>
    for (const { doc, sharedWith } of candidates) {
      const keys = new Set([doc.id, String(doc.get('displayName') ?? '').trim()].filter(Boolean))
      const pages = [
        ...screenIdsRepeatingDataset(keys, sources)
          .map((screenId) => screens[screenId])
          .filter((path): path is string => Boolean(path))
          .map((path) => screenRoutePathToUrl(path)),
        ...(templates.get(doc.id) ?? []),
      ].filter((path, index, all) => all.indexOf(path) === index)
      // A dataset every site sees and no page here uses is not this move's business.
      if (sharedWith === 'all' && !pages.length) continue
      staying.push({ id: doc.id, name: nameOf(doc), sharedWith, pages })
    }
  }
  staying.sort((a, b) => a.name.localeCompare(b.name))

  return {
    noun: ['dataset', 'datasets'],
    itemNoun: ['record', 'records'],
    moving,
    staying,
    refusals,
    notes,
  }
}

/** How many writes one batch carries. */
const BATCH = 400

/**
 * A dataset document and every document in its subcollections (its records),
 * written at `to` under the same ids. One level deep: a record holds no
 * subcollection (`firebase-firestore.rules` declares none under
 * `datasets/{id}/records`).
 */
async function copyDataset(
  firestore: Firestore,
  from: DocumentReference,
  to: DocumentReference,
): Promise<boolean> {
  const snapshot = await from.get()
  if (!snapshot.exists) return false
  await to.set(snapshot.data() ?? {})
  for (const collection of await from.listCollections()) {
    const rows = await collection.get()
    for (let at = 0; at < rows.docs.length; at += BATCH) {
      const batch = firestore.batch()
      for (const row of rows.docs.slice(at, at + BATCH)) {
        batch.set(to.collection(collection.id).doc(row.id), row.data())
      }
      await batch.commit()
    }
  }
  return true
}

/**
 * Before the flip: each dataset shared with the site alone, written into the
 * destination under its id. Refuses (throws) on an id the destination already
 * holds, and on any failure removes the copies it made.
 */
export async function copySiteDatasets(
  request: PluginSiteResourceMoveRequest,
  deps: DatasetSiteMoveDeps = {},
): Promise<number> {
  const firestore = (deps.firestore ?? platformFirestore)()
  const { only } = await readSiteDatasets(firestore, request)
  const destination = datasetsOf(firestore, request.toOrgId)
  const made: DocumentReference[] = []
  try {
    for (const doc of only) {
      const target = destination.doc(doc.id)
      if ((await target.get()).exists) {
        throw new Error(`the destination already holds dataset ${doc.id}`)
      }
      made.push(target)
      await copyDataset(firestore, doc.ref, target)
    }
  } catch (error) {
    for (const ref of made) await firestore.recursiveDelete(ref).catch(() => undefined)
    throw error
  }
  return made.length
}

/**
 * After the flip: copied again, so a record written in between is kept, then
 * the original removed; and the site taken off the sharing of what it shares
 * with others. Per dataset, and never throws: a failure leaves the original
 * in place (a duplicate, never a loss) and is logged.
 */
export async function finishSiteDatasetsMove(
  request: PluginSiteResourceMoveRequest,
  deps: DatasetSiteMoveDeps = {},
): Promise<void> {
  const firestore = (deps.firestore ?? platformFirestore)()
  const { only, shared } = await readSiteDatasets(firestore, request)
  const destination = datasetsOf(firestore, request.toOrgId)
  for (const doc of only) {
    try {
      const target = destination.doc(doc.id)
      // Only a dataset this move copied: one that is not there was never ours to remove.
      if (!(await target.get()).exists) continue
      await copyDataset(firestore, doc.ref, target)
      await firestore.recursiveDelete(doc.ref)
    } catch (error) {
      console.error(`[data] dataset ${doc.id} was left in ${request.orgId} after site ${request.hostId} moved`, error)
    }
  }
  for (const doc of shared) {
    await doc.ref
      .update({ visibleTo: FieldValue.arrayRemove(hostScopeToken(request.hostId)) })
      .catch((error: unknown) => {
        console.error(`[data] dataset ${doc.id} still names moved site ${request.hostId}`, error)
      })
  }
}

/** The flip did not land: the copies go, the originals were never touched. */
export async function undoSiteDatasetsCopy(
  request: PluginSiteResourceMoveRequest,
  deps: DatasetSiteMoveDeps = {},
): Promise<void> {
  const firestore = (deps.firestore ?? platformFirestore)()
  const { only } = await readSiteDatasets(firestore, request)
  const destination = datasetsOf(firestore, request.toOrgId)
  for (const doc of only) {
    await firestore.recursiveDelete(destination.doc(doc.id)).catch((error: unknown) => {
      console.error(`[data] the copy of dataset ${doc.id} in ${request.toOrgId} was not removed`, error)
    })
  }
}
