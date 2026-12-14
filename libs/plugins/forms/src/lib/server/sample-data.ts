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

import { messageSearchFields } from '@aglyn/aglyn/app-utils/message-search'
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
 * The Inbox's sample data (AGL-4285): three messages from the site's contact
 * form, one read and two new, so the Inbox shows what arrives from a site.
 *
 * Written directly, never through the submit route: nothing counts against
 * the submissions meter, notifies the site's managers, raises
 * `formSubmission` for a workflow or captures a contact. The site has no form
 * yet, so the messages name none (`formId` absent), as one from a form since
 * deleted does.
 */

type Doc = Record<string, unknown>

const MESSAGES = [
  {
    id: 'sample-message-1',
    who: SAMPLE_PEOPLE.priya,
    daysAgo: 3,
    read: true,
    subject: 'Quote for a spring event',
    message: 'Hi! We are planning an event for about 80 people in April. Could you send pricing and availability?',
  },
  {
    id: 'sample-message-2',
    who: SAMPLE_PEOPLE.marcus,
    daysAgo: 1,
    read: false,
    subject: 'Question about hours',
    message: 'Are you open on Saturdays? I would like to stop by with a couple of questions.',
  },
  {
    id: 'sample-message-3',
    who: SAMPLE_PEOPLE.elena,
    daysAgo: 0,
    read: false,
    subject: 'Thank you!',
    message: 'Just wanted to say thanks for the great service last week. We will be back soon.',
  },
] as const

/** Every sample message, by path. Pure, so a spec reads exactly what a seed writes. */
export function formsSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  return MESSAGES.map((entry) => {
    const fields = {
      name: entry.who.name,
      email: entry.who.email,
      phone: entry.who.phone,
      subject: entry.subject,
      message: `${entry.message}\n\n(${SAMPLE_DATA_NOTE})`,
    }
    return {
      path: `hosts/${site.hostId}/formSubmissions/${entry.id}`,
      data: {
        orgId: site.orgId,
        hostId: site.hostId,
        formName: 'Contact us (sample)',
        path: '/contact',
        fields,
        ...messageSearchFields(fields),
        read: entry.read,
        createdAt: Timestamp.fromMillis(ago(entry.daysAgo, 15)),
      },
    }
  })
}

/** The Inbox's provider behind core's `core.sample-data`. */
export function formsSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const submissionsOf = (hostId: string) => firestore().collection('hosts').doc(hostId).collection('formSubmissions')
  return {
    label: 'Inbox messages',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(formsSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    remove: async (scope) => deleteSampleDocs(submissionsOf(scope.hostId), firestore()),
    count: async (scope) => countSampleDocs(submissionsOf(scope.hostId)),
  }
}
