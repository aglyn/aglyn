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

import { type RepeatableDataset, visibleToHost } from '@aglyn/aglyn/server'
import { parseRepeatReadKey } from '@aglyn/aglyn/app-utils/expand-repeatables'
import type { RepeatQueryWhere } from '@aglyn/aglyn/app-utils/repeat-query'
import type {
  RepeatRowsAnswer,
  RepeatRowsRequest,
} from '@aglyn/aglyn/plugin-manager/repeat-rows'
import { orgDataQueryForHost } from '@aglyn/tenant-data-admin'
import {
  PUBLISHED_SITE_DATA_TTL_SECONDS,
  tenantDataTag,
  withRenderCache,
} from '@aglyn/tenant-data-admin/render-cache'
import {
  repeatReadBound,
  repeatRecordsFromPages,
} from './repeat-record-pages'
import { goneSitesOfRecords } from './gone-site-photos.server'
import { datasetRecordWithoutGonePhotos } from '../model/dataset-image-field'
import { FieldPath } from 'firebase-admin/firestore'
import { effectiveDatasetModel, repeatRowsModelOf } from '../model/dataset-models'
import type { HostDataset, HostDatasetRecord } from '../model/datasets'
import { readSiteRecordPageBindings } from '../record-pages/record-page-read.server'
import {
  type DatasetRecordPageBinding,
  withRecordPageUrls,
} from '../record-pages/record-pages'

/**
 * The render path's largest read (AGL-1302): up to two pages of records per
 * dataset a page repeats over. Records are mapped to plain values before
 * return, so the cached shape is what repeatable expansion consumes. Backstop
 * only; the publish path busts the tag — see PUBLISHED_SITE_DATA_TTL_SECONDS.
 */
const DATASETS_TTL_SECONDS = PUBLISHED_SITE_DATA_TTL_SECONDS

/**
 * The datasets a published page repeats over, with their records — this
 * plugin's answer to the platform's repeat-rows contract
 * (`plugin-manager/repeat-rows.ts`), registered from
 * `registerDataServerDeclarations` and read by the tenant composition.
 *
 * `keys` are the page's repeat keys (`repeatReadKeys`), each a dataset id or
 * a display name — editors type the friendly name into the Repeat attribute —
 * optionally carrying the repeat's filter (`repeatReadKey`). The map answers
 * under every key exactly as written, and under every dataset loaded WITHOUT
 * a filter by its id, which is how a reference hop (AGL-180) finds its
 * target: a hop reads the whole window, never another repeat's filtered rows.
 * Records are editor-ordered and capped at the repeat bound, a filtered
 * key's after its filter.
 *
 * Only the datasets the page names are read. A site may see thousands of
 * datasets, and a read of "the site's datasets" can only ever be a bounded
 * page of them, so a repeat bound to one outside that page rendered its
 * template once with nothing to say why.
 *
 * Fail-open, per key: a key that cannot be read is left out, and its
 * repeatable renders no copies (AGL-3496), without costing the others.
 *
 * Scoped to what THIS host may see (AGL-1039): a display name resolves inside
 * the host's scope, and an id outside it resolves to nothing. The Admin SDK
 * does not evaluate rules, so AGL-1041 does not cover this path; the filter
 * has to live here.
 */
export async function readPublishedDatasetRows(
  options: RepeatRowsRequest,
): Promise<RepeatRowsAnswer> {
  const keys = [
    ...new Set(options.keys.map((key) => key.trim()).filter(Boolean)),
  ].sort()
  if (!keys.length) return {}
  // The site's record templates (AGL-3475), read through their own cache: a
  // row of a dataset that has one carries its page as `url`.
  const bindings = await readSiteRecordPageBindings(options.hostId).catch(
    (error: unknown) => {
      console.error(error)
      return [] as DatasetRecordPageBinding[]
    },
  )
  try {
    return await withRenderCache({
      // `rows-v3`: rows carry their record page's `url` (AGL-3475); `v2`
      // carried the rows' references rather than the whole model (AGL-3080).
      key: ['tenant-datasets', 'rows-v3', options.hostId, ...keys],
      revalidate: DATASETS_TTL_SECONDS,
      tags: [tenantDataTag(options.hostId)],
      read: () => readDatasets(options.hostId, keys, bindings),
    })
  } catch (error) {
    console.error(error)
    return readDatasets(options.hostId, keys, bindings)
  }
}

async function readDatasets(
  hostId: string,
  keys: readonly string[],
  bindings: readonly DatasetRecordPageBinding[] = [],
): Promise<Record<string, RepeatableDataset>> {
  const datasets: Record<string, RepeatableDataset> = {}
  try {
    const { ref, query } = await orgDataQueryForHost(hostId, 'datasets')
    // The same visibility rule `resolveDatasetDoc` applies: a keyed read
    // bypasses the scoped query, so the scope is checked on the document.
    const orgScoped = ref.parent?.parent?.id === 'orgs'
    const usable = (snapshot: FirebaseFirestore.DocumentSnapshot | undefined) =>
      Boolean(snapshot?.exists) &&
      !snapshot?.get('deletedAt') &&
      (!orgScoped || visibleToHost(snapshot?.get('visibleTo'), hostId))

    // One read per dataset and filter: two keys naming one dataset (its id
    // and its name) with the same filter share it.
    const loads = new Map<string, Promise<RepeatableDataset>>()
    const load = (
      snapshot: FirebaseFirestore.DocumentSnapshot,
      where?: RepeatQueryWhere,
    ) => {
      const loadKey = where
        ? `${snapshot.id}\n${where.fieldId} ${where.op} ${where.value}`
        : snapshot.id
      let dataset = loads.get(loadKey)
      if (!dataset) {
        const model = effectiveDatasetModel(snapshot.data() as HostDataset)
        const binding = bindings.find((one) => one.datasetId === snapshot.id)
        dataset = readRepeatRecords(snapshot.ref, where).then((records) => ({
          records: withRecordPageUrls(records, binding, model),
          model: repeatRowsModelOf(model),
        }))
        loads.set(loadKey, dataset)
      }
      return dataset
    }

    // An id first, then a display name. An id that exists but that this host
    // cannot see does not fall through to the name: that would answer "which
    // dataset is called X" for a key that already named a specific one.
    const resolveKey = async (key: string) => {
      if (!key.includes('/')) {
        const byId = await ref.doc(key).get()
        if (byId.exists) return usable(byId) ? byId : undefined
      }
      const byName = await query.where('displayName', '==', key).limit(1).get()
      return byName.docs.find((snapshot) => usable(snapshot))
    }

    const resolved = await Promise.all(
      keys.map(async (key) => {
        try {
          const { key: datasetKey, where } = parseRepeatReadKey(key)
          const snapshot = await resolveKey(datasetKey)
          if (!snapshot) return undefined
          const dataset = await load(snapshot, where)
          datasets[key] = dataset
          if (!where) datasets[snapshot.id] = dataset
          return dataset
        } catch (error) {
          console.error(error)
          return undefined
        }
      }),
    )

    // One reference hop (AGL-180): `{{item.author.name}}` reads the target's
    // rows by id, so the target has to be loaded even though no repeat names it.
    const targets = new Set<string>()
    for (const dataset of resolved) {
      for (const targetId of Object.values(dataset?.model?.references ?? {})) {
        if (targetId && !targetId.includes('/') && !datasets[targetId]) {
          targets.add(targetId)
        }
      }
    }
    await Promise.all(
      [...targets].map(async (targetId) => {
        try {
          const target = await ref.doc(targetId).get()
          if (usable(target)) datasets[targetId] = await load(target)
        } catch (error) {
          console.error(error)
        }
      }),
    )
  } catch (error) {
    console.error(error)
  }
  return withoutGonePhotos(hostId, datasets)
}

/**
 * The loaded datasets with no photo of a site that no longer exists
 * (AGL-3912): each such field is left out of its record, so the card that
 * binds it draws no broken picture. One dataset loaded under several keys is
 * one object, rewritten once.
 */
async function withoutGonePhotos(
  hostId: string,
  datasets: Record<string, RepeatableDataset>,
): Promise<Record<string, RepeatableDataset>> {
  const loaded = [...new Set(Object.values(datasets))]
  const gone = await goneSitesOfRecords(
    hostId,
    loaded.flatMap((dataset) => dataset.records),
  )
  if (!gone.size) return datasets
  const rewritten = new Map(
    loaded.map((dataset) => [
      dataset,
      {
        ...dataset,
        records: dataset.records.map((record) =>
          datasetRecordWithoutGonePhotos(record, gone),
        ),
      },
    ]),
  )
  return Object.fromEntries(
    Object.entries(datasets).map(([key, dataset]) => [
      key,
      rewritten.get(dataset) ?? dataset,
    ]),
  )
}

/**
 * The records a repeat renders, in the order it renders them.
 *
 * `orderBy('order')` reads the first group, and matches only documents that
 * carry the field. When it comes back short, every ordered record is already
 * in hand — so at most that many rows of the first page by document id can be
 * ordered, and the rest of that page is exactly the first unordered records.
 * Two bounded reads, never a walk of the collection; which rows win, and in
 * what order, is {@link repeatRecordsFromPages}, the rule the besigner's
 * canvas preview reads through as well (AGL-3111). A repeat with a filter
 * reads deeper ({@link repeatReadBound}) and is filtered before the window.
 */
async function readRepeatRecords(
  datasetRef: FirebaseFirestore.DocumentReference,
  where?: RepeatQueryWhere,
): Promise<Array<Record<string, unknown>>> {
  const bound = repeatReadBound(where)
  const recordsRef = datasetRef.collection('records')
  const page = (snapshot: FirebaseFirestore.QuerySnapshot) =>
    snapshot.docs.map((doc) => ({
      id: doc.id,
      data: doc.data() as HostDatasetRecord,
    }))
  const byOrder = await recordsRef.orderBy('order').limit(bound).get()
  const byId =
    byOrder.docs.length < bound
      ? await recordsRef.orderBy(FieldPath.documentId()).limit(bound).get()
      : undefined
  return repeatRecordsFromPages(page(byOrder), byId ? page(byId) : [], where)
}
