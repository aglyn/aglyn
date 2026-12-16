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

import { checkEntitlement } from '@aglyn/aglyn/app-utils/plan-entitlements'
import { hostScopeToken, newResourceScopeFields } from '@aglyn/aglyn/app-utils/scope-tokens'
import {
  SAMPLE_PEOPLE,
  SAMPLE_RECORD_FIELD,
  type PluginSampleDataProvider,
  type SampleDataScope,
  type SampleDataSite,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import { isServerReleaseFlagOnForOrg } from '@aglyn/tenant-data-admin/server/release-flags'
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
} from '@aglyn/tenant-data-admin/server/sample-data'
import { coerceDocumentValues, datasetIntegrityFields } from '../model/dataset-models'
import type { DatasetModel } from '../model/dataset-model-core'
import { datasetNameLower } from '../model/datasets'

/**
 * The data plugin's sample data (AGL-4285): one dataset, shared with the new
 * site alone, holding a testimonial from each sample person, so Data shows
 * what a dataset and its records look like.
 *
 * Inert by construction. The dataset and every row carry the marker. No page
 * is bound to it, so nothing shows on the live site until a member places it
 * on a page themselves. It never uses the plan's dataset allowance
 * (`countHeldDatasets`), and the dataset export and the site backup leave it
 * out. Written directly, never through the create route, so nothing is
 * announced and no live page is revalidated.
 *
 * A row a member adds makes the dataset theirs (the create clears the
 * dataset's marker); removal then takes only the rows still marked.
 *
 * Seeded only where Data would show it: the workspace's plan carries datasets
 * and the data store is released for it.
 */

type Doc = Record<string, unknown>

export const SAMPLE_DATASET_NAME = 'Sample: Testimonials'

/** The sample dataset's id on a site: one per site, since each is shared with its own site alone. */
export function sampleDatasetId(hostId: string): string {
  return `sample-dataset-${hostId}`
}

export const SAMPLE_DATASET_MODEL: DatasetModel = {
  fields: {
    name: { name: 'Name', type: 'text', required: true },
    company: { name: 'Company', type: 'text' },
    quote: { name: 'Quote', type: 'text' },
    rating: { name: 'Rating', type: 'int64', validation: { min: 1, max: 5 } },
  },
  order: ['name', 'company', 'quote', 'rating'],
}

const QUOTES: Record<keyof typeof SAMPLE_PEOPLE, { quote: string; rating: number }> = {
  jordan: { quote: 'Fast, friendly and exactly what we asked for.', rating: 5 },
  priya: { quote: 'They made planning our spring event easy.', rating: 5 },
  marcus: { quote: 'Clear pricing and they showed up on time.', rating: 4 },
  elena: { quote: 'Booking was simple and the whole team was kind.', rating: 5 },
}

/** The sample dataset and its rows, by path. Pure, so a spec reads exactly what a seed writes. */
export function dataSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { nowMs, ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  const datasetPath = `orgs/${site.orgId}/datasets/${sampleDatasetId(site.hostId)}`
  const model = SAMPLE_DATASET_MODEL
  const dataset: Doc = {
    displayName: SAMPLE_DATASET_NAME,
    nameLower: datasetNameLower(SAMPLE_DATASET_NAME),
    fields: [...model.order],
    model,
    ...newResourceScopeFields([hostScopeToken(site.hostId)]),
    createdAt: Timestamp.fromMillis(ago(14)),
    createdBy: site.uid,
  }
  const rows = (Object.keys(QUOTES) as Array<keyof typeof QUOTES>).map((key, order) => {
    const person = SAMPLE_PEOPLE[key]
    const values = coerceDocumentValues(model, {
      name: person.name,
      company: person.company,
      quote: QUOTES[key].quote,
      rating: QUOTES[key].rating,
    })
    return {
      path: `${datasetPath}/records/sample-record-${key}`,
      data: {
        values,
        ...datasetIntegrityFields(model, values),
        order,
        createdAt: Timestamp.fromMillis(ago(14 - order * 3)),
        updatedAt: Timestamp.fromMillis(nowMs),
      } as Doc,
    }
  })
  return [{ path: datasetPath, data: dataset }, ...rows]
}

export interface DataSampleDataDeps {
  firestore?: () => FirebaseFirestore.Firestore
  /** Whether Data runs for the workspace: its plan carries datasets and the data store is released for it. */
  dataOpen?: (orgId: string, firestore: FirebaseFirestore.Firestore) => Promise<boolean>
}

async function platformDataOpen(orgId: string, firestore: FirebaseFirestore.Firestore): Promise<boolean> {
  const org = (await firestore.collection('orgs').doc(orgId).get()).data() ?? null
  if (!checkEntitlement(org as never, 'dataStore')) return false
  return isServerReleaseFlagOnForOrg('release_data_store', orgId)
}

/** The data plugin's provider behind core's `core.sample-data`. */
export function dataSampleDataProvider(deps: DataSampleDataDeps = {}): PluginSampleDataProvider {
  const firestore = deps.firestore ?? (() => firebaseAdmin.app().firestore())
  const dataOpen = deps.dataOpen ?? platformDataOpen
  const datasetOf = (scope: SampleDataScope) =>
    firestore().collection('orgs').doc(scope.orgId).collection('datasets').doc(sampleDatasetId(scope.hostId))
  return {
    label: 'A dataset',
    async seed(site) {
      const db = firestore()
      if (!(await dataOpen(site.orgId, db))) return 0
      return writeSampleDocs(dataSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data })))
    },
    async remove(scope) {
      const db = firestore()
      const dataset = datasetOf(scope)
      const snapshot = await dataset.get()
      if (!snapshot.exists) return 0
      let removed = await deleteSampleDocs(dataset.collection('records'), db)
      // The dataset goes with its rows only while it is still a sample and
      // holds none of the owner's; otherwise it stays, theirs.
      if (snapshot.get(SAMPLE_RECORD_FIELD) === true) {
        const left = Number((await dataset.collection('records').count().get()).data().count) || 0
        if (left === 0) {
          await db.recursiveDelete(dataset)
          removed += 1
        } else {
          await dataset.update({ [SAMPLE_RECORD_FIELD]: firebaseAdmin.firestore.FieldValue.delete() })
        }
      }
      return removed
    },
    async count(scope) {
      const dataset = datasetOf(scope)
      const snapshot = await dataset.get()
      if (!snapshot.exists) return 0
      const rows = await countSampleDocs(dataset.collection('records'))
      return rows + (snapshot.get(SAMPLE_RECORD_FIELD) === true ? 1 : 0)
    },
  }
}
