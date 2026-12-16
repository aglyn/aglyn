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
import { REDIRECT_DEFAULT_PRIORITY, normalizeRedirectSource } from '../model/redirects'

/**
 * The redirects plugin's sample data (AGL-4285): one rule, an old contact
 * address sent to the contact page, so Redirects shows what a rule is on a
 * new site.
 *
 * A redirect is live on the public site, so the sample is seeded SWITCHED
 * OFF (`enabled: false`), which the live resolver never reads; on top of that
 * the resolver drops a sample even switched on, until the owner switches it
 * on or saves it from the Redirects page, which makes it theirs. It takes no
 * slot of the plan's redirects and the redirects export leaves it out. The
 * destination is on the site, so no off-site approval is involved.
 */

type Doc = Record<string, unknown>

export const SAMPLE_REDIRECT_ID = 'sample-redirect-old-contact'

/** The sample rule, by path. Pure, so a spec reads exactly what a seed writes. */
export function redirectsSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { nowMs, ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  return [
    {
      path: `hosts/${site.hostId}/redirects/${SAMPLE_REDIRECT_ID}`,
      data: {
        source: normalizeRedirectSource('/sample-old-contact'),
        destination: '/contact',
        statusCode: 301,
        kind: 'exact',
        priority: REDIRECT_DEFAULT_PRIORITY,
        // Never fires on the live site.
        enabled: false,
        createdAt: Timestamp.fromMillis(ago(7)),
        updatedAt: Timestamp.fromMillis(nowMs),
        createdBy: site.uid,
      },
    },
  ]
}

/** The redirects plugin's provider behind core's `core.sample-data`. */
export function redirectsSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const rulesOf = (hostId: string) => firestore().collection('hosts').doc(hostId).collection('redirects')
  return {
    label: 'A redirect',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(redirectsSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    remove: async (scope) => deleteSampleDocs(rulesOf(scope.hostId), firestore()),
    count: async (scope) => countSampleDocs(rulesOf(scope.hostId)),
  }
}
