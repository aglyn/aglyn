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

import type { PluginConsoleCronReport } from '@aglyn/aglyn/plugin-manager/plugin-console-crons'
import type { PluginEventPayloads } from '@aglyn/aglyn/plugin-manager/plugin-events'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'

/*==========================================
 * WHAT A DELETED SUBMISSION LEAVES UNDER IT (AGL-4276).
 *
 * Deleting a Firestore document never deletes its subcollections, and a
 * submission can hold one: the Inbox keeps a copy of every reply it sends
 * under `hosts/{hostId}/formSubmissions/{id}/replies` (who it went to, the
 * subject, the message). Every door that deletes a submission deletes only
 * the document — the console Inbox and the native apps from the client, the
 * public API and a person's erasure on the server — so a deleted submission
 * kept its replies, under a parent nothing lists and no screen can reach.
 *
 * {@link removeSubmissionRemnants} deletes every subcollection of a
 * submission that is gone. The API's delete and a person's erasure reach it
 * through `host.records.removed`, the console Inbox through the `release`
 * action it already posts after a delete. The native apps post nothing, so
 * {@link sweepSubmissionRemnants} finds the replies whose submission is gone,
 * once a day from the forms plugin's console job.
 *=========================================*/

/**
 * The subcollections other plugins keep under a submission, by name. A
 * collection-group read needs the name; the per-submission delete does not
 * (it lists what is there).
 */
export const SUBMISSION_CHILD_COLLECTIONS = ['replies'] as const

/** The UTC hour whose first tick runs the daily sweep. */
export const SUBMISSION_REMNANT_SWEEP_HOUR_UTC = 4

/** Child documents one sweep reads at most. */
export const SUBMISSION_REMNANT_SWEEP_BATCH = 2000

/**
 * Delete every subcollection of a submission. Only for a submission that is
 * gone: the caller has deleted it, or read that it does not exist.
 */
export async function removeSubmissionRemnants(
  firestore: FirebaseFirestore.Firestore,
  hostId: string,
  submissionId: string,
): Promise<number> {
  const ref = firestore.collection('hosts').doc(hostId).collection('formSubmissions').doc(submissionId)
  const children = await ref.listCollections()
  for (const child of children) await firestore.recursiveDelete(child)
  return children.length
}

/**
 * The remnants of each submission a `host.records.removed` names: the public
 * API's delete and a person's erasure. Best effort per submission — the
 * removal has happened, and the daily sweep takes what this misses.
 */
export async function removeRemovedSubmissionsRemnants(
  payload: PluginEventPayloads['host.records.removed'],
): Promise<void> {
  if (payload.collection !== 'formSubmissions' || !payload.records.length) return
  try {
    const firestore = firebaseAdmin.app().firestore()
    for (const record of payload.records) {
      const hostId = typeof record.data['hostId'] === 'string' ? record.data['hostId'] : payload.hostIds[0]
      if (!hostId) continue
      await removeSubmissionRemnants(firestore, hostId, record.id).catch((error) =>
        console.error(`[forms] what was kept under ${hostId}/${record.id} was not deleted`, error),
      )
    }
  } catch (error) {
    console.error('[forms] a removed submission’s remnants were not deleted', error)
  }
}

/** `hosts/{hostId}/formSubmissions/{submissionId}`, or null for any other parent. */
function submissionOf(childPath: string): { hostId: string; submissionId: string } | null {
  const parts = childPath.split('/')
  if (parts.length !== 6 || parts[0] !== 'hosts' || parts[2] !== 'formSubmissions') return null
  return { hostId: parts[1] as string, submissionId: parts[3] as string }
}

/** Is `nowMs` the first fifteen-minute tick of the sweep's hour. */
export function isSubmissionRemnantSweepTick(nowMs: number): boolean {
  const at = new Date(nowMs)
  return at.getUTCHours() === SUBMISSION_REMNANT_SWEEP_HOUR_UTC && at.getUTCMinutes() < 15
}

/**
 * Delete the child documents (and what is under them) of every submission
 * that is gone. Runs on one tick a day; any other tick returns at once.
 */
export async function sweepSubmissionRemnants(
  firestore: FirebaseFirestore.Firestore,
  context: { nowMs: number; deadlineMs: number },
): Promise<PluginConsoleCronReport> {
  if (!isSubmissionRemnantSweepTick(context.nowMs)) return { remnantSweep: false }
  const gone = new Map<string, { hostId: string; submissionId: string }>()
  let read = 0
  for (const name of SUBMISSION_CHILD_COLLECTIONS) {
    const children = await firestore.collectionGroup(name).select().limit(SUBMISSION_REMNANT_SWEEP_BATCH).get()
    read += children.size
    const parents = new Map<string, { hostId: string; submissionId: string }>()
    for (const child of children.docs) {
      const submission = submissionOf(child.ref.path)
      if (submission) parents.set(`${submission.hostId}/${submission.submissionId}`, submission)
    }
    for (const [key, submission] of parents) {
      if (gone.has(key)) continue
      const snapshot = await firestore
        .collection('hosts')
        .doc(submission.hostId)
        .collection('formSubmissions')
        .doc(submission.submissionId)
        .get()
      if (!snapshot.exists) gone.set(key, submission)
    }
  }
  let removed = 0
  let failed = 0
  for (const { hostId, submissionId } of gone.values()) {
    if (Date.now() > context.deadlineMs) break
    try {
      await removeSubmissionRemnants(firestore, hostId, submissionId)
      removed += 1
    } catch (error) {
      failed += 1
      console.error('[forms] a deleted submission’s remnants were not removed', { hostId, submissionId, error })
    }
  }
  return { remnantSweep: true, remnantsRead: read, remnantsRemoved: removed, remnantsFailed: failed }
}
