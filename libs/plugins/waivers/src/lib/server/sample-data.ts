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
  type PluginSampleDataProvider,
  type SampleDataSite,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
} from '@aglyn/tenant-data-admin/server/sample-data'
import { WAIVERS_COLLECTIONS } from '../constants/bundle-common'
import { waiverSnapshot, type WaiverDraft } from '../model/waiver'

/**
 * The waivers plugin's sample data (AGL-4285): one DRAFT waiver, so Waivers
 * shows what a waiver is on a new site.
 *
 * Inert. A draft takes no signature and is listed on no public page; on top
 * of that signing refuses a sample whatever its status says, and Publish
 * refuses it (`SAMPLE_RECORD_REFUSAL`) until the owner saves an edit, which
 * makes it theirs. It is not mirrored into the Besigner's waiver picker, so no
 * page can be pointed at it.
 *
 * No sample SIGNATURE is seeded: a signature is a legal record holding a
 * signer's date of birth and a drawn signature, kept under a retention period
 * and erased person by person, and nothing about a made-up one is inert.
 */

type Doc = Record<string, unknown>

/** The sample waiver's id: one per site, since waivers live under the workspace. */
export function sampleWaiverId(hostId: string): string {
  return `sample-waiver-${hostId}`
}

export const SAMPLE_WAIVER: WaiverDraft = {
  title: 'Sample: Activity waiver',
  body: [
    'This is a sample waiver. Edit it to say what your business needs, then publish it.',
    '',
    'I understand that taking part in activities at this business involves risks, including injury. I take part voluntarily and accept those risks.',
    '',
    '- I will follow the staff’s instructions and the posted rules.',
    '- I am in good health and know of no reason I should not take part.',
  ].join('\n'),
  checkboxes: [
    { id: 'risks', label: 'I have read this waiver and understand the risks.' },
    { id: 'rules', label: 'I agree to follow the rules.' },
  ],
  allowMinors: true,
  validity: { kind: 'days', days: 365 },
  adultAge: 18,
}

/** The sample waiver and its first version, by path. Pure, so a spec reads exactly what a seed writes. */
export function waiversSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { ago } = sampleClock(site.now)
  const atMs = ago(7)
  const path = `orgs/${site.orgId}/${WAIVERS_COLLECTIONS.waivers}/${sampleWaiverId(site.hostId)}`
  return [
    {
      path,
      data: {
        ...waiverSnapshot(SAMPLE_WAIVER),
        orgId: site.orgId,
        hostId: site.hostId,
        // Takes no signature and is on no public page.
        status: 'draft',
        version: 1,
        createdAtMs: atMs,
        updatedAtMs: atMs,
        publishedAtMs: null,
        updatedBy: site.uid,
        // Set, so the console's list does not mirror it into the page picker.
        listedAtMs: atMs,
      },
    },
    {
      path: `${path}/${WAIVERS_COLLECTIONS.versions}/1`,
      data: { version: 1, ...waiverSnapshot(SAMPLE_WAIVER), savedAtMs: atMs, savedBy: site.uid },
    },
  ]
}

/** The waivers plugin's provider behind core's `core.sample-data`. */
export function waiversSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const waiversOf = (orgId: string, hostId: string) =>
    firestore().collection('orgs').doc(orgId).collection(WAIVERS_COLLECTIONS.waivers).where('hostId', '==', hostId)
  return {
    label: 'A waiver',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(waiversSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    // The waiver with its versions beneath it.
    remove: async (scope) => deleteSampleDocs(waiversOf(scope.orgId, scope.hostId), firestore()),
    count: async (scope) => countSampleDocs(waiversOf(scope.orgId, scope.hostId)),
  }
}
