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

import { CRM_COLLECTIONS } from '@aglyn/aglyn/app-utils/crm'
import { FieldValue } from 'firebase-admin/firestore'
import { runPluginEventHandlers } from '@aglyn/aglyn/plugin-manager/plugin-events'
import type {
  PluginPersonErasureReport,
  PluginPersonErasureRequest,
  PluginPersonErasureTarget,
  PluginPersonRecordsEraser,
} from '@aglyn/aglyn/plugin-manager/plugin-person-erasure'
import { companyContactsCountFields } from '@aglyn/tenant-data-admin/server/contact-company-link'
import { deleteWhereEquals } from '@aglyn/tenant-data-admin/server/paged-sweeps'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import { mediaStoragePathInScope } from '@aglyn/tenant-data-admin/server/media-storage-path'
import { mediaDerivedObjectPaths } from '@aglyn/tenant-data-admin/server/media-variants'
import { contactFacetHolders, repointContactReportsTo } from './contact-reports-to'
import { sweepDealContactRoles } from './deal-contact-roles'

/**
 * THE CRM'S SHARE OF A PERSON ERASURE (AGL-2623, AGL-3080): the records
 * eraser of the plugin that keeps people.
 *
 * `locate` names the person's contacts — every contact document whose address
 * is theirs — before anything is erased, so every other plugin can find what
 * it keeps by them. `erase` runs after every other eraser:
 *
 *  1. each contact and its satellites — each linked company's contact count
 *     moved down once, deals unlinked (a deal is the team's own pipeline
 *     record and stays; the person leaves its contact roles, AGL-3521), tasks and activities deleted, every other contact's
 *     reports-to that named the person cleared (AGL-3515) — then the contact
 *     document itself, WHOLE. Not the CRM's delete, which is a detach that
 *     leaves the row for the other holders: every site's facet, every consent
 *     entry and every attribution goes with it, and with the facets every
 *     profile field — the birthdate, the phones, the other address, the
 *     assistant — that Salesforce's standard fields put there;
 *  2. the person's lead: the organization's row (AGL-3275), and every legacy
 *     per-site row still standing on a site of this workspace — and no other
 *     workspace's;
 *  3. once those rows are gone, `host.records.removed` names them, so a plugin
 *     keeping a figure over leads — a form counting the people it filed —
 *     drops by this person and by nothing else (AGL-3330).
 *
 * Each step is best-effort against the others: a failure is logged and counted
 * as zero, and the report says what happened. A DRY RUN counts the contacts
 * and the lead rows and writes nothing.
 */

type Firestore = FirebaseFirestore.Firestore

/** The part of a Storage bucket the eraser uses: deleting an object by path. */
export interface CrmEraserBucket {
  file(path: string): { delete(): Promise<unknown> }
}

export interface CrmPersonEraserDeps {
  firestore(): Firestore
  /** The media bucket, where a call recording's bytes are. */
  bucket?(): CrmEraserBucket
}

/**
 * Takes `contactId` off every activity that names them among the others on
 * it (`participantIds`), in pages (AGL-4258). The entry is the other people's
 * and stays. Its recording stays too while the call is still filed on
 * someone or something else: its own **Name**, another participant, or a
 * company. A call left on none of them was the erased person's alone to
 * hear, so its recordings and its transcript are destroyed the way their
 * own calls' are, and the entry keeps its summary without them.
 *
 * A failure is logged and stops the sweep, as every step here is best-effort.
 */
export async function leaveParticipantLists(input: {
  db: Firestore
  orgRef: FirebaseFirestore.DocumentReference
  contactId: string
  label: string
  bucket: CrmEraserBucket | null
}): Promise<{ activities: number; recordings: number }> {
  const { db, orgRef, contactId, label, bucket } = input
  const activities = orgRef.collection(CRM_COLLECTIONS.activities)
  const unheard: FirebaseFirestore.QueryDocumentSnapshot[] = []
  let changed = 0
  try {
    for (;;) {
      const page = await activities
        .where('participantIds', 'array-contains', contactId)
        .limit(200)
        .get()
      if (page.empty) break
      const batch = db.batch()
      for (const entry of page.docs) {
        const others = callOthersAfterErasure(entry.data() ?? {}, contactId)
        const recorded = Array.isArray(entry.get('mediaIds')) && entry.get('mediaIds').length > 0
        const transcribed = typeof entry.get('transcript') === 'string' && entry.get('transcript') !== ''
        if (!others && recorded) unheard.push(entry)
        batch.update(entry.ref, {
          participantIds: FieldValue.arrayRemove(contactId),
          ...(!others && recorded ? { mediaIds: FieldValue.delete() } : {}),
          ...(!others && transcribed ? { transcript: FieldValue.delete() } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        })
      }
      await batch.commit()
      changed += page.size
      if (page.size < 200) break
    }
  } catch (error) {
    console.error(`${label}: participant lists could not be cleared for ${contactId}`, error)
  }
  let recordings = 0
  if (unheard.length) {
    try {
      recordings = await eraseCallRecordings({ db, orgRef, activities: unheard, bucket })
    } catch (error) {
      console.error(`${label}: recordings on calls left to nobody could not be erased`, error)
    }
  }
  return { activities: changed, recordings }
}

/**
 * Whether a call a person is erased from is still filed on someone or
 * something else: a **Name** that is not them, another participant, or a
 * company.
 */
export function callOthersAfterErasure(
  activity: Record<string, unknown>,
  erasedContactId: string,
): boolean {
  const named = typeof activity['contactId'] === 'string' ? activity['contactId'].trim() : ''
  if (named && named !== erasedContactId) return true
  const listed = activity['participantIds']
  if (Array.isArray(listed) && listed.some((id) => typeof id === 'string' && id && id !== erasedContactId)) {
    return true
  }
  return typeof activity['companyId'] === 'string' && activity['companyId'].trim() !== ''
}

/**
 * Whether a media document is a CALL RECORDING: uploaded from a CRM activity
 * with the call-recording confirmation, as against a brochure or a logo that
 * happens to be attached to a record too and belongs to the business. The
 * upload routes mark it `mediaPurpose: 'callRecording'`.
 */
export function isCallRecordingMedia(data: Record<string, unknown> | undefined): boolean {
  if (data?.['mediaPurpose'] === 'callRecording') return true
  const confirmation = data?.['rightsConfirmation'] as Record<string, unknown> | undefined
  return confirmation?.['purpose'] === 'callRecording'
}

/**
 * The call recordings filed on a person's activities, destroyed with them:
 * the bytes (and anything derived from them), the media document, and the
 * library's counter. A recording is the person's voice, so it is personal
 * data in a way the sentence about the call is — and unlike a media delete in
 * the library, nothing is kept for a restore. Only files uploaded as call
 * recordings are touched; any other file a record names is the business's
 * and stays. Returns how many were destroyed.
 */
export async function eraseCallRecordings(input: {
  db: Firestore
  orgRef: FirebaseFirestore.DocumentReference
  activities: readonly FirebaseFirestore.QueryDocumentSnapshot[]
  bucket: CrmEraserBucket | null
}): Promise<number> {
  const { orgRef, activities, bucket } = input
  const ids = new Set<string>()
  for (const activity of activities) {
    const named: unknown = activity.get('mediaIds')
    if (!Array.isArray(named)) continue
    for (const id of named) if (typeof id === 'string' && id) ids.add(id)
  }
  let erased = 0
  const base = `orgs/${orgRef.id}`
  for (const mediaId of ids) {
    try {
      const mediaRef = orgRef.collection('media').doc(mediaId)
      const snapshot = await mediaRef.get()
      if (!snapshot.exists) continue
      const data = (snapshot.data() ?? {}) as Record<string, unknown>
      if (!isCallRecordingMedia(data)) continue
      const objectPath = mediaStoragePathInScope({
        storagePath: data['storagePath'],
        base,
        mediaId,
      })
      if (bucket) {
        for (const path of [objectPath, ...mediaDerivedObjectPaths(objectPath, data)]) {
          await bucket.file(path).delete().catch(() => undefined)
        }
      }
      const sizeBytes = Number(data['sizeBytes'] ?? 0) || 0
      // The document and the counter in one commit, so the library's total
      // never counts a file that is gone.
      const batch = input.db.batch()
      batch.delete(mediaRef)
      batch.set(
        orgRef.collection('counters').doc('media'),
        {
          bytes: FieldValue.increment(-sizeBytes),
          count: FieldValue.increment(-1),
        },
        { merge: true },
      )
      await batch.commit()
      erased += 1
    } catch (error) {
      console.error(`${LABEL}: call recording could not be erased`, error)
    }
  }
  return erased
}

/** The label every log line of this eraser carries — never the address. */
const LABEL = 'crm person eraser'

async function contactsOf(
  firestore: Firestore,
  target: PluginPersonErasureTarget,
): Promise<FirebaseFirestore.QueryDocumentSnapshot[]> {
  const contacts = firestore.collection('orgs').doc(target.orgId).collection('contacts')
  return (await contacts.where('email', '==', target.email).get()).docs
}

export function createCrmPersonEraser(deps: CrmPersonEraserDeps): PluginPersonRecordsEraser {
  async function locate(target: PluginPersonErasureTarget): Promise<readonly string[]> {
    return (await contactsOf(deps.firestore(), target)).map((contact) => String(contact.id))
  }

  async function erase(request: PluginPersonErasureRequest): Promise<PluginPersonErasureReport> {
    const db = deps.firestore()
    const orgRef = db.collection('orgs').doc(request.orgId)
    const report = {
      contacts: 0,
      companyLinks: 0,
      deals: 0,
      tasks: 0,
      activities: 0,
      recordings: 0,
      leads: 0,
    }
    const wanted = new Set(request.contactIds)
    // The contacts `locate` named, read again: a dry run counts them, and a
    // contact deleted since is simply not there to erase.
    const contacts = (await contactsOf(db, request)).filter((contact) => wanted.has(contact.id))
    const hostIds = (await db.collection('hosts').where('orgId', '==', request.orgId).get()).docs.map(
      (doc) => String(doc.id),
    )

    if (request.dryRun) {
      let leads = (await orgRef.collection('leads').doc(request.key).get()).exists ? 1 : 0
      for (const hostId of hostIds) {
        const lead = await db.collection('hosts').doc(hostId).collection('leads').doc(request.key).get()
        if (lead.exists) leads += 1
      }
      return { ...report, contacts: contacts.length, leads }
    }

    for (const contact of contacts) {
      const contactId = String(contact.id)
      const companyIds: unknown = contact.get('companyIds')
      const linked = Array.isArray(companyIds)
        ? companyIds.filter((id): id is string => typeof id === 'string' && !!id)
        : []
      for (const companyId of new Set(linked)) {
        try {
          await orgRef
            .collection(CRM_COLLECTIONS.companies)
            .doc(companyId)
            .update(companyContactsCountFields(-1))
          report.companyLinks += 1
        } catch (error) {
          console.error(`${LABEL}: company count could not move for ${companyId}`, error)
        }
      }
      // Off every deal: its contact role, and its Primary with `contactId` (AGL-3521).
      report.deals += await sweepDealContactRoles(
        db,
        orgRef.collection(CRM_COLLECTIONS.deals),
        contactId,
        null,
        LABEL,
      )
      report.tasks += await deleteWhereEquals(db, orgRef.collection(CRM_COLLECTIONS.tasks), 'contactId', contactId, LABEL)
      // The recordings BEFORE the activities that name them: once the
      // activities are gone, nothing says which files were this person's.
      try {
        const filed = await orgRef
          .collection(CRM_COLLECTIONS.activities)
          .where('contactId', '==', contactId)
          .get()
        report.recordings += await eraseCallRecordings({
          db,
          orgRef,
          activities: filed.docs,
          bucket: deps.bucket?.() ?? null,
        })
      } catch (error) {
        console.error(`${LABEL}: call recordings could not be read`, error)
      }
      report.activities += await deleteWhereEquals(
        db,
        orgRef.collection(CRM_COLLECTIONS.activities),
        'contactId',
        contactId,
        LABEL,
      )
      // Somebody else's call the person was one of the others on: the entry
      // stays and this person leaves its list; its recording and transcript
      // go only when the call is left filed on nobody else and no company.
      const left = await leaveParticipantLists({
        db,
        orgRef,
        contactId,
        label: LABEL,
        bucket: deps.bucket?.() ?? null,
      })
      report.activities += left.activities
      report.recordings += left.recordings
      // A pointer at an erased person is a trace of them: cleared in every
      // holder's facet that could hold one — the holders of this contact.
      await repointContactReportsTo(
        db,
        orgRef.collection('contacts'),
        contactFacetHolders(contact.data() ?? {}),
        contactId,
        null,
        LABEL,
      )
      try {
        await contact.ref.delete()
        report.contacts += 1
      } catch (error) {
        console.error(`${LABEL}: contact delete failed for ${contactId}`, error)
      }
    }

    /*
     * THE ORG ROW, ONCE (AGL-3275) — and then every legacy row still standing.
     * A lead is one document for the whole org now, but until every site is
     * folded a person can still be held at `hosts/{hostId}/leads`, and an
     * erasure that deleted only the org row would leave that copy behind. So
     * both are swept, and `leads` is what was actually destroyed rather than
     * how many places were looked at.
     */
    const erasedLeads: Array<{ id: string; data: Record<string, unknown> }> = []
    try {
      const orgLead = orgRef.collection('leads').doc(request.key)
      const snapshot = await orgLead.get()
      if (snapshot.exists) {
        erasedLeads.push({ id: request.key, data: snapshot.data() ?? {} })
        await orgLead.delete()
        report.leads += 1
      }
    } catch (error) {
      console.error(`${LABEL}: org lead delete failed`, error)
    }
    for (const hostId of hostIds) {
      try {
        const lead = db.collection('hosts').doc(hostId).collection('leads').doc(request.key)
        const snapshot = await lead.get()
        if (snapshot.exists) {
          erasedLeads.push({ id: request.key, data: snapshot.data() ?? {} })
          await lead.delete()
          report.leads += 1
        }
      } catch (error) {
        console.error(`${LABEL}: legacy lead delete failed for ${hostId}`, error)
      }
    }
    if (erasedLeads.length) {
      // Isolated per plugin by the seam, and never the erasure's failure.
      await runPluginEventHandlers('host.records.removed', {
        orgId: request.orgId,
        hostIds,
        collection: 'leads',
        records: erasedLeads,
      }).catch((error) => console.error(`${LABEL}: records-removed event failed`, error))
    }
    return report
  }

  return { locate, erase }
}

/** The records eraser over the platform's own Firestore, as the declarations register it. */
export function crmPersonEraser(): PluginPersonRecordsEraser {
  return createCrmPersonEraser({
    firestore: () => firebaseAdmin.app().firestore(),
    bucket: () =>
      firebaseAdmin.app().storage().bucket(process.env['NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET']),
  })
}
