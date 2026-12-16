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

import type { HostFunction } from '@aglyn/aglyn/app-utils/functions'
import type { HostVariable } from '@aglyn/aglyn/app-utils/variables'
import type { PluginSampleDataProvider, SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
} from '@aglyn/tenant-data-admin/server/sample-data'

/**
 * Logic's sample data (AGL-4285): two variables and one function, so the
 * Logic page shows what a typed value and a small calculation look like on a
 * new site.
 *
 * Inert by construction: a variable or a function changes the live site only
 * where a page binds it (`{{var.…}}`, `{{fn.…}}`), and every sample's name
 * starts with `sample`, which no starter page, layout or component binds. The
 * values are plain, carry no markup and name nobody. Written directly, never
 * through the resources route, so nothing counts against the plan's variable
 * or function allowance (which leaves samples out besides).
 */

type Doc = Record<string, unknown>

/** The sample variables, by fixed id. */
const VARIABLES: ReadonlyArray<{ id: string; variable: Required<HostVariable> }> = [
  {
    id: 'sample-variable-free-shipping',
    variable: { name: 'sampleFreeShippingOver', type: 'number', value: '50' },
  },
  {
    id: 'sample-variable-opening-hours',
    variable: { name: 'sampleOpeningHours', type: 'text', value: 'Monday to Friday, 9 am to 5 pm' },
  },
]

/** The sample function, by fixed id: shipping that is free over a threshold. */
const FUNCTIONS: ReadonlyArray<{ id: string; definition: HostFunction }> = [
  {
    id: 'sample-function-shipping-cost',
    definition: {
      name: 'sampleShippingCost',
      parameters: [{ name: 'subtotal', type: 'number', required: true, label: 'Order subtotal', defaultValue: '35' }],
      variables: [{ name: 'cost', type: 'number' }],
      operations: [
        {
          if: { left: 'subtotal', comparator: '>=', right: '50' },
          then: [{ set: 'cost', expression: '0' }],
          otherwise: [{ set: 'cost', expression: '7.5' }],
        },
      ],
      returnValue: 'cost',
    },
  },
]

/** Every sample variable and function, by path. Pure, so a spec reads exactly what a seed writes. */
export function logicSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  const stamps = (daysAgo: number): Doc => ({
    createdAt: Timestamp.fromMillis(ago(daysAgo)),
    updatedAt: Timestamp.fromMillis(ago(daysAgo)),
    createdBy: site.uid,
  })
  return [
    ...VARIABLES.map(({ id, variable }, index) => ({
      path: `hosts/${site.hostId}/variables/${id}`,
      // `workflowId`/`workflowName` empty: a fixed value, computed by no workflow.
      data: { ...variable, workflowId: '', workflowName: '', ...stamps(3 - index) },
    })),
    ...FUNCTIONS.map(({ id, definition }) => ({
      path: `hosts/${site.hostId}/functions/${id}`,
      data: { ...definition, ...stamps(2) },
    })),
  ]
}

/** Logic's provider behind core's `core.sample-data`. */
export function logicSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const hostRef = (hostId: string) => firestore().collection('hosts').doc(hostId)
  const collections = (hostId: string) => [
    hostRef(hostId).collection('variables'),
    hostRef(hostId).collection('functions'),
  ]
  return {
    label: 'Variables and functions',
    async seed(site) {
      const db = firestore()
      return writeSampleDocs(logicSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    async remove(scope) {
      let removed = 0
      for (const collection of collections(scope.hostId)) removed += await deleteSampleDocs(collection, firestore())
      return removed
    },
    async count(scope) {
      const counts = await Promise.all(collections(scope.hostId).map((collection) => countSampleDocs(collection)))
      return counts.reduce((sum, count) => sum + count, 0)
    },
  }
}
