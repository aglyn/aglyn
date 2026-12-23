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

/* The storage half of a new site's sample data (AGL-4285): seed, record, remove. */
jest.mock('./firebase-admin', () => {
  const firebaseAdmin = {
    firestore: {
      FieldValue: {
        arrayUnion: (...v: unknown[]) => ({ arrayUnion: v }),
        arrayRemove: (...v: unknown[]) => ({ arrayRemove: v }),
        delete: () => ({ delete: true }),
      },
    },
  }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import {
  registerPluginSampleData,
  type PluginSampleDataProvider,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { resetPluginServicesForTests } from '@aglyn/aglyn/plugin-manager/plugin-services'
import {
  orgHoldsSampleData,
  removeSiteSamples,
  seedNewSiteSampleData,
  writeSampleDocs,
} from './sample-data'

function fakeFirestore() {
  const writes: Array<{ path: string; op: string; data: unknown }> = []
  const doc = (path: string) => ({
    set: jest.fn(async (data: unknown) => void writes.push({ path, op: 'set', data })),
    update: jest.fn(async (data: unknown) => void writes.push({ path, op: 'update', data })),
  })
  const firestore = { collection: (name: string) => ({ doc: (id: string) => doc(`${name}/${id}`) }) }
  return { firestore: firestore as unknown as FirebaseFirestore.Firestore, writes }
}

function provider(label: string, seeds: number | Error, removes: number | Error): PluginSampleDataProvider {
  return {
    label,
    seed: async () => {
      if (seeds instanceof Error) throw seeds
      return seeds
    },
    remove: async () => {
      if (removes instanceof Error) throw removes
      return removes
    },
  }
}

const site = { orgId: 'org-1', hostId: 'host-1', uid: 'u', siteName: 'Site', now: new Date(1_000) }

describe('sample data storage', () => {
  beforeEach(() => {
    resetPluginServicesForTests()
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  it('marks every sample, and never overwrites a document already there', async () => {
    const fresh = { create: jest.fn(async () => undefined) }
    const taken = { create: jest.fn(async () => Promise.reject(Object.assign(new Error('exists'), { code: 6 }))) }

    const written = await writeSampleDocs([
      { ref: fresh as never, data: { name: 'A' } },
      { ref: taken as never, data: { name: 'B' } },
    ])

    expect(written).toBe(1)
    expect(fresh.create).toHaveBeenCalledWith({ name: 'A', sample: true })
  })

  it('records only the plugins that wrote samples, with their labels', async () => {
    registerPluginSampleData(provider('Contacts', 4, 4), { pluginId: 'crm' })
    registerPluginSampleData(provider('Bookings', 0, 0), { pluginId: 'bookings' })
    registerPluginSampleData(provider('Broken', new Error('x'), 0), { pluginId: 'forms' })
    const { firestore, writes } = fakeFirestore()

    const seeded = await seedNewSiteSampleData(site, ['crm', 'bookings', 'forms'], firestore)

    expect(seeded).toEqual({ crm: 4, bookings: 0, forms: null })
    expect(writes).toContainEqual({
      path: 'hosts/host-1',
      op: 'set',
      data: { sampleData: { seededAtMs: 1_000, pluginIds: ['crm'], labels: ['Contacts'] } },
    })
    expect(writes).toContainEqual({
      path: 'orgs/org-1',
      op: 'set',
      data: { sampleDataHostIds: { arrayUnion: ['host-1'] } },
    })
  })

  it('takes the banner down only once every plugin removed its samples', async () => {
    registerPluginSampleData(provider('Contacts', 4, 4), { pluginId: 'crm' })
    registerPluginSampleData(provider('Inbox', 3, new Error('offline')), { pluginId: 'forms' })
    const failing = fakeFirestore()

    const partial = await removeSiteSamples({ orgId: 'org-1', hostId: 'host-1' }, failing.firestore)

    expect(partial).toEqual({ removed: { crm: 4, forms: null }, complete: false })
    expect(failing.writes).toEqual([])

    resetPluginServicesForTests()
    registerPluginSampleData(provider('Contacts', 4, 0), { pluginId: 'crm' })
    const ok = fakeFirestore()

    const done = await removeSiteSamples({ orgId: 'org-1', hostId: 'host-1' }, ok.firestore)

    expect(done.complete).toBe(true)
    expect(ok.writes).toContainEqual({ path: 'hosts/host-1', op: 'update', data: { sampleData: { delete: true } } })
    expect(ok.writes).toContainEqual({
      path: 'orgs/org-1',
      op: 'set',
      data: { sampleDataHostIds: { arrayRemove: ['host-1'] } },
    })
  })

  it('tells a workspace that still holds samples', () => {
    expect(orgHoldsSampleData({ sampleDataHostIds: ['host-1'] })).toBe(true)
    expect(orgHoldsSampleData({ sampleDataHostIds: [] })).toBe(false)
    expect(orgHoldsSampleData(null)).toBe(false)
  })
})
