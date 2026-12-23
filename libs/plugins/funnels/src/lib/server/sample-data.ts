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

/**
 * The funnels plugin's sample data (AGL-4285): one draft funnel, from the
 * home page to the contact page, so Funnels shows what a funnel is on a new
 * site.
 *
 * Inert. It is a draft (`status: 'draft'`), which is never measured, never
 * follows anybody up and never turns recording on; and on top of that every
 * door that would put it to work refuses a sample: Activate, results and a
 * drop-off follow-up answer `SAMPLE_RECORD_REFUSAL`, the follow-up state and
 * the funnel figures skip it, and it takes none of the site's room for
 * funnels. Saving an edit makes it the owner's, a draft like any other.
 *
 * Written directly, never through the save door, so recording is not
 * switched on for the site.
 */

type Doc = Record<string, unknown>

export const SAMPLE_FUNNEL_ID = 'sample-funnel-contact'

/** The sample funnel, by path. Pure, so a spec reads exactly what a seed writes. */
export function funnelsSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { nowMs, ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  return [
    {
      path: `hosts/${site.hostId}/funnels/${SAMPLE_FUNNEL_ID}`,
      data: {
        name: 'Sample: Home page to contact',
        steps: [
          { type: 'page', key: '/', match: 'exact', label: 'Home page' },
          { type: 'page', key: '/contact', match: 'prefix', label: 'Contact page' },
        ],
        // Never measured, never followed up, never turns recording on (AGL-3616).
        status: 'draft',
        createdAt: Timestamp.fromMillis(ago(7)),
        updatedAt: Timestamp.fromMillis(nowMs),
        createdBy: site.uid,
      },
    },
  ]
}

/** The funnels plugin's provider behind core's `core.sample-data`. */
export function funnelsSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const funnelsOf = (hostId: string) => firestore().collection('hosts').doc(hostId).collection('funnels')
  return {
    label: 'A funnel',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(funnelsSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    remove: async (scope) => deleteSampleDocs(funnelsOf(scope.hostId), firestore()),
    count: async (scope) => countSampleDocs(funnelsOf(scope.hostId)),
  }
}
