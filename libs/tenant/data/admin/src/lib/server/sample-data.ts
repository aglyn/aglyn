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
  HOST_SAMPLE_DATA_FIELD,
  SAMPLE_RECORD_FIELD,
  listPluginSampleData,
  removeSiteSampleData,
  seedSiteSampleData,
  type HostSampleDataState,
  type SampleDataScope,
  type SampleDataSite,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import firebaseAdmin from './firebase-admin'

/**
 * The storage half of a new site's sample data (AGL-4285), shared by every
 * plugin's provider so each writes, finds and removes its samples the same
 * way. Generic: it knows a document, a query and the marker, never what a
 * record is. The records themselves are each plugin's.
 */

type Firestore = FirebaseFirestore.Firestore
type DocumentReference = FirebaseFirestore.DocumentReference
type Query = FirebaseFirestore.Query

/** The org doc field listing the sites that still hold samples, for the export's row count. */
export const ORG_SAMPLE_DATA_HOSTS_FIELD = 'sampleDataHostIds' as const

/** Firestore's ALREADY_EXISTS, which `create` answers for a document that is there. */
const ALREADY_EXISTS = 6

/** One sample document to write. */
export interface SampleDocWrite {
  ref: DocumentReference
  data: Record<string, unknown>
}

/**
 * Writes each sample, marked, only where no document is there yet: a rerun
 * (a retried create) adds nothing and a record the owner already made theirs
 * is never overwritten. Answers how many were written.
 */
export async function writeSampleDocs(docs: readonly SampleDocWrite[]): Promise<number> {
  let written = 0
  for (const { ref, data } of docs) {
    try {
      await ref.create({ ...data, [SAMPLE_RECORD_FIELD]: true })
      written += 1
    } catch (error) {
      if ((error as { code?: unknown })?.code === ALREADY_EXISTS) continue
      throw error
    }
  }
  return written
}

/** The samples a query holds: only documents still carrying the marker. */
export function sampleDocsOf(query: Query): Query {
  return query.where(SAMPLE_RECORD_FIELD, '==', true)
}

/**
 * Deletes every document the query holds that still carries the marker, with
 * anything the console added beneath it (a quote's revisions, a booking's
 * notes), and answers how many. A record the owner has made theirs no longer
 * carries the marker, so it is never touched.
 */
export async function deleteSampleDocs(
  query: Query,
  firestore: Firestore = firebaseAdmin.app().firestore(),
): Promise<number> {
  const snapshot = await sampleDocsOf(query).get()
  for (const doc of snapshot.docs) await firestore.recursiveDelete(doc.ref)
  return snapshot.size
}

/** How many samples the query holds. */
export async function countSampleDocs(query: Query): Promise<number> {
  const snapshot = await sampleDocsOf(query).count().get()
  return Number(snapshot.data().count) || 0
}

/**
 * How many samples a counted collection holds, for taking them off a plan's
 * allowance or a usage meter (AGL-4285): a sample never uses what the plan
 * allows. Zero when the count cannot be read: a quota that counted a sample
 * is stricter by a handful of records, never looser, so a failed read here
 * must not fail the write or the meter that asked.
 */
export async function samplesToDiscount(query: Query): Promise<number> {
  if (typeof (query as { where?: unknown })?.where !== 'function') return 0
  try {
    return await countSampleDocs(query)
  } catch (error) {
    console.warn('[sample-data] could not count samples to leave out of a count', error)
    return 0
  }
}

/** A query's count with its samples left out (see {@link samplesToDiscount}). */
export async function countWithoutSamples(query: Query): Promise<number> {
  const [all, samples] = await Promise.all([query.count().get(), samplesToDiscount(query)])
  return Math.max(0, (Number(all.data().count) || 0) - samples)
}

/** Dates for sample records, counted back from the seed's clock. */
export function sampleClock(now: Date): {
  nowMs: number
  /** `days` ago at `hour` (UTC); negative days are ahead. */
  ago(days: number, hour?: number): number
} {
  const nowMs = now.getTime()
  return {
    nowMs,
    ago(days, hour = 16) {
      const at = new Date(nowMs - days * 86_400_000)
      at.setUTCHours(hour, 0, 0, 0)
      return at.getTime()
    },
  }
}

/** Records on the site (for the banner) and the workspace (for exports) that samples were seeded. */
export async function recordSiteSampleData(
  input: { orgId: string; hostId: string; pluginIds: readonly string[]; labels?: readonly string[]; now: Date },
  firestore: Firestore = firebaseAdmin.app().firestore(),
): Promise<void> {
  if (!input.pluginIds.length) return
  const { FieldValue } = firebaseAdmin.firestore
  const state: HostSampleDataState = {
    seededAtMs: input.now.getTime(),
    pluginIds: [...input.pluginIds],
    ...(input.labels?.length ? { labels: [...input.labels] } : {}),
  }
  await Promise.all([
    firestore.collection('hosts').doc(input.hostId).set({ [HOST_SAMPLE_DATA_FIELD]: state }, { merge: true }),
    firestore
      .collection('orgs')
      .doc(input.orgId)
      .set({ [ORG_SAMPLE_DATA_HOSTS_FIELD]: FieldValue.arrayUnion(input.hostId) }, { merge: true }),
  ])
}

/** Takes the site's sample record away once its samples are removed. */
export async function clearSiteSampleData(
  input: { orgId: string; hostId: string },
  firestore: Firestore = firebaseAdmin.app().firestore(),
): Promise<void> {
  const { FieldValue } = firebaseAdmin.firestore
  await Promise.all([
    firestore.collection('hosts').doc(input.hostId).update({ [HOST_SAMPLE_DATA_FIELD]: FieldValue.delete() }),
    firestore
      .collection('orgs')
      .doc(input.orgId)
      .set({ [ORG_SAMPLE_DATA_HOSTS_FIELD]: FieldValue.arrayRemove(input.hostId) }, { merge: true }),
  ])
}

/** Whether any site of the workspace still holds samples. */
export function orgHoldsSampleData(org: Readonly<Record<string, unknown>> | null | undefined): boolean {
  const hosts = org?.[ORG_SAMPLE_DATA_HOSTS_FIELD]
  return Array.isArray(hosts) && hosts.length > 0
}

/**
 * Seeds a new site's samples through every enabled plugin's provider and
 * records which plugins wrote some (AGL-4285). Never throws: the site
 * already exists, and an empty screen is the worst a failure leaves.
 */
export async function seedNewSiteSampleData(
  site: SampleDataSite,
  enabledPluginIds: readonly string[],
  firestore?: Firestore,
): Promise<Record<string, number | null>> {
  try {
    const seeded = await seedSiteSampleData(site, enabledPluginIds, (pluginId, error) =>
      console.error('[sample-data] seeding failed', pluginId, error),
    )
    const pluginIds = Object.entries(seeded)
      .filter(([, written]) => typeof written === 'number' && written > 0)
      .map(([pluginId]) => pluginId)
    const labelOf = new Map(listPluginSampleData().map((entry) => [entry.pluginId, entry.label]))
    const labels = pluginIds.map((pluginId) => labelOf.get(pluginId)).filter((label): label is string => Boolean(label))
    await recordSiteSampleData({ orgId: site.orgId, hostId: site.hostId, pluginIds, labels, now: site.now }, firestore)
    return seeded
  } catch (error) {
    console.error('[sample-data] seeding failed', site.hostId, error)
    return {}
  }
}

/**
 * Removes every sample on the site through every provider, and takes the
 * site's sample record away once none failed (AGL-4285). Answers what each
 * plugin removed (`null` for one that failed, which keeps the banner up so
 * the owner can try again).
 */
export async function removeSiteSamples(
  scope: SampleDataScope,
  firestore?: Firestore,
): Promise<{ removed: Record<string, number | null>; complete: boolean }> {
  const removed = await removeSiteSampleData(scope, (pluginId, error) =>
    console.error('[sample-data] removal failed', pluginId, error),
  )
  const complete = Object.values(removed).every((count) => count !== null)
  if (complete) await clearSiteSampleData(scope, firestore)
  return { removed, complete }
}
