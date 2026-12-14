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

import { crmListFields } from '@aglyn/aglyn/app-utils/crm'
import { displayNameSearchFields } from '@aglyn/aglyn/app-utils/name-search'
import {
  SAMPLE_DATA_NOTE,
  SAMPLE_PEOPLE,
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

/**
 * The CRM's sample data (AGL-4285): the sample people as contacts, one a
 * customer, one a lead in conversation and the rest at the stages between,
 * so Contacts, a contact's record and the lifecycle columns show what they do
 * on a new site.
 *
 * Written directly, never through capture or the add-contact route: nothing
 * schedules an address check, raises `contactCreated`, enrolls anybody in a
 * list or counts against the records band (the band leaves samples out). The
 * ids are the workspace's, one per sample person, so a second site seeded in
 * the same workspace adds no duplicate; each is removed with the site that
 * wrote it.
 */

type Doc = Record<string, unknown>

const STAGES: Record<keyof typeof SAMPLE_PEOPLE, { stage: string; source: string; note: string }> = {
  jordan: { stage: 'customer', source: 'Online purchase', note: 'Repeat buyer, prefers email.' },
  priya: { stage: 'opportunity', source: 'Website form', note: 'Asked for a quote for a spring event.' },
  marcus: { stage: 'lead', source: 'Website form', note: 'Downloaded the guide; follow up next week.' },
  elena: { stage: 'customer', source: 'In store', note: 'Bought at the register.' },
}

/** Every sample contact, by path. Pure, so a spec reads exactly what a seed writes. */
export function crmSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { nowMs, ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  return Object.values(SAMPLE_PEOPLE).map((person, index) => {
    const plan = STAGES[person.key as keyof typeof SAMPLE_PEOPLE]
    const created = ago(14 - index * 3)
    const facet = {
      name: person.name,
      sources: { manual: true },
      interactions: [],
      tags: ['sample'],
      notes: `${SAMPLE_DATA_NOTE} ${plan.note}`,
      phone: person.phone,
      jobTitle: person.jobTitle,
      companyName: person.company,
      leadSource: plan.source,
      lifecycleStage: plan.stage,
      address: { line1: '100 Sample St', city: person.city, state: person.state, postalCode: person.postalCode, country: 'US' },
    }
    const data: Doc = {
      hostId: site.hostId,
      capturedByHostIds: [site.hostId],
      visibleTo: ['org'],
      email: person.email,
      name: person.name,
      ...displayNameSearchFields(person.name),
      // Never checked, never mailed: the address is at the sample domain.
      emailStatus: 'none',
      nextTaskAtMs: null,
      facets: { [site.hostId]: facet },
      interactions: [],
      createdAt: Timestamp.fromMillis(created),
      updatedAt: Timestamp.fromMillis(nowMs),
    }
    Object.assign(data, crmListFields('contacts', data))
    return { path: `orgs/${site.orgId}/contacts/sample-contact-${person.key}`, data }
  })
}

/** The CRM's provider behind core's `core.sample-data`. */
export function crmSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const contactsOf = (orgId: string, hostId: string) =>
    firestore().collection('orgs').doc(orgId).collection('contacts').where('hostId', '==', hostId)
  return {
    label: 'Contacts',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(crmSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    remove: async (scope) => deleteSampleDocs(contactsOf(scope.orgId, scope.hostId), firestore()),
    count: async (scope) => countSampleDocs(contactsOf(scope.orgId, scope.hostId)),
  }
}
