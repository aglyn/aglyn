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

/* A new site's sample dataset (AGL-4285): where it goes, that it is marked and that no one real is in it. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = {
    firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) }, FieldValue: { delete: () => 'DELETE' } },
  }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})
jest.mock('@aglyn/tenant-data-admin/server/release-flags', () => ({
  __esModule: true,
  isServerReleaseFlagOnForOrg: async () => true,
}))
const mockWritten: Array<{ path: string; data: Record<string, unknown> }> = []
jest.mock('@aglyn/tenant-data-admin/server/sample-data', () => ({
  __esModule: true,
  ...jest.requireActual('@aglyn/tenant-data-admin/server/sample-data'),
  writeSampleDocs: async (docs: Array<{ ref: { path: string }; data: Record<string, unknown> }>) => {
    for (const { ref, data } of docs) mockWritten.push({ path: ref.path, data: { ...data, sample: true } })
    return docs.length
  },
}))

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { SAMPLE_DATASET_NAME, dataSampleDataProvider, dataSampleDocs, sampleDatasetId } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

const fakeFirestore = () => ({ doc: (path: string) => ({ path }) }) as unknown as FirebaseFirestore.Firestore

describe('dataSampleDocs', () => {
  const docs = dataSampleDocs(site)

  it('writes a fixed set, so a second seed adds nothing', () => {
    expect(docs.length).toBeGreaterThan(1)
    expect(dataSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) expect(path.split('/').pop()).toMatch(/^sample-/)
  })

  it('makes one dataset, shared with the new site alone, and its rows beneath it', () => {
    const [dataset, ...rows] = docs
    expect(dataset.path).toBe(`orgs/org-1/datasets/${sampleDatasetId('host-1')}`)
    expect(dataset.data['displayName']).toBe(SAMPLE_DATASET_NAME)
    expect(dataset.data['visibleTo']).toEqual(['host:host-1'])
    for (const row of rows) expect(row.path.startsWith(`${dataset.path}/records/`)).toBe(true)
  })

  it('names only sample people, and no address outside the sample domain', () => {
    for (const { data } of docs) {
      const emails = JSON.stringify(data).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
      for (const email of emails) expect(email.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    }
    for (const { data } of docs.slice(1)) {
      expect(String((data['values'] as Record<string, unknown>)['name'])).toMatch(/^Sample: /)
    }
  })
})

describe('dataSampleDataProvider', () => {
  beforeEach(() => mockWritten.splice(0))

  it('marks every record it writes', async () => {
    const provider = dataSampleDataProvider({ firestore: fakeFirestore, dataOpen: async () => true })
    expect(await provider.seed(site)).toBe(dataSampleDocs(site).length)
    for (const { data } of mockWritten) expect(data['sample']).toBe(true)
  })

  it('seeds nothing where Data does not run for the workspace', async () => {
    const provider = dataSampleDataProvider({ firestore: fakeFirestore, dataOpen: async () => false })
    expect(await provider.seed(site)).toBe(0)
    expect(mockWritten).toHaveLength(0)
  })
})
