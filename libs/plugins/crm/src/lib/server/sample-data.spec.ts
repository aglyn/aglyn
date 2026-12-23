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

/*
 * A new site's sample CRM records (AGL-4285): where they go, that no one real
 * is in them, that nothing in them can fire, and that removal reaches every
 * collection they were written to.
 */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = {
    firestore: {
      Timestamp: { fromMillis: (ms: number) => ({ ms }) },
      FieldValue: { delete: () => 'delete' },
    },
  }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

const mockHelpers = { deleted: [] as string[], counted: [] as string[], written: [] as string[] }
jest.mock('@aglyn/tenant-data-admin/server/sample-data', () => ({
  __esModule: true,
  sampleClock: (now: Date) => ({
    nowMs: now.getTime(),
    ago: (days: number, hour = 16) => {
      const at = new Date(now.getTime() - days * 86_400_000)
      at.setUTCHours(hour, 0, 0, 0)
      return at.getTime()
    },
  }),
  writeSampleDocs: async (docs: Array<{ ref: { path: string } }>) => {
    mockHelpers.written.push(...docs.map(({ ref }) => ref.path))
    return docs.length
  },
  deleteSampleDocs: async (query: { label: string }) => {
    mockHelpers.deleted.push(query.label)
    return 1
  },
  countSampleDocs: async (query: { label: string }) => {
    mockHelpers.counted.push(query.label)
    return 1
  },
}))

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { DEFAULT_DEAL_STAGES } from '@aglyn/aglyn/app-utils/crm'
import { SAMPLE_PIPELINE_ID, crmSampleDataProvider, crmSampleDocs, sampleDealStage } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

const collectionOf = (path: string) => path.split('/')[2]
const idOf = (path: string) => path.split('/').pop() as string

describe('crmSampleDocs', () => {
  const docs = crmSampleDocs(site)
  const of = (collection: string) => docs.filter(({ path }) => collectionOf(path) === collection)

  it('writes a fixed set, so a second seed adds nothing', () => {
    expect(docs.length).toBeGreaterThan(0)
    expect(crmSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) expect(idOf(path)).toMatch(/^sample-/)
  })

  it('names only sample people at the sample domain', () => {
    for (const { data } of docs) {
      const emails = JSON.stringify(data).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
      for (const email of emails) expect(email.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    }
  })

  it('writes contacts, companies, leads, a pipeline, deals, tasks and activities, all under the workspace', () => {
    const counts = Object.fromEntries(
      ['contacts', 'companies', 'leads', 'pipelines', 'deals', 'crmTasks', 'crmActivities'].map((name) => [name, of(name).length]),
    )
    expect(counts).toEqual({ contacts: 4, companies: 3, leads: 2, pipelines: 1, deals: 3, crmTasks: 2, crmActivities: 2 })
    for (const { path } of docs) expect(path.startsWith('orgs/org-1/')).toBe(true)
  })

  it('files every record under the new site, so its removal finds them', () => {
    for (const { path, data } of docs) {
      if (collectionOf(path) === 'leads') expect(data['capturedByHostIds']).toEqual(['host-1'])
      else expect(data['hostId']).toBe('host-1')
    }
  })

  it('places the deals at different stages of the pipeline, one of them won', () => {
    const deals = of('deals').map(({ data }) => data)
    expect(new Set(deals.map((deal) => deal['stageId'])).size).toBe(3)
    expect(deals.map((deal) => deal['status']).sort()).toEqual(['open', 'open', 'won'])
    for (const deal of deals) expect(deal['pipelineId']).toBe(SAMPLE_PIPELINE_ID)
    const [pipeline] = of('pipelines')
    expect(idOf(pipeline.path)).toBe(SAMPLE_PIPELINE_ID)
    expect(pipeline.data['stages']).toHaveLength(DEFAULT_DEAL_STAGES.length)
  })

  it('writes the tasks with no reminder, so nobody is ever reminded of one', () => {
    for (const { data } of of('crmTasks')) {
      expect(data['remindAtMs']).toBeNull()
      expect(data['status']).toBe('open')
      expect(typeof data['dueAtMs']).toBe('number')
    }
  })

  it('links what it writes to records it writes', () => {
    const ids = new Set(docs.map(({ path }) => idOf(path)))
    for (const { path, data } of docs) {
      if (['leads', 'pipelines'].includes(collectionOf(path))) continue
      for (const field of ['contactId', 'companyId', 'dealId', 'pipelineId']) {
        if (data[field]) expect(ids.has(String(data[field]))).toBe(true)
      }
    }
  })

  it('puts the deals in the site’s own pipeline when it has one, and writes no pipeline', () => {
    const existing = crmSampleDocs(site, { id: 'default', stages: DEFAULT_DEAL_STAGES, create: false })
    expect(existing.filter(({ path }) => collectionOf(path) === 'pipelines')).toEqual([])
    for (const { path, data } of existing) {
      if (collectionOf(path) === 'deals') expect(data['pipelineId']).toBe('default')
    }
  })

  it('writes no deal, and no task names one, for a site that sees none of the workspace’s pipelines', () => {
    const none = crmSampleDocs(site, null)
    expect(none.some(({ path }) => ['deals', 'pipelines'].includes(collectionOf(path)))).toBe(false)
    for (const { data } of none) expect(data['dealId']).toBeUndefined()
  })
})

describe('sampleDealStage', () => {
  it('reads a late open stage, an early one and the won stage off any pipeline', () => {
    expect(sampleDealStage(DEFAULT_DEAL_STAGES, 'won')?.id).toBe('won')
    expect(sampleDealStage(DEFAULT_DEAL_STAGES, 'early')?.id).toBe('qualification')
    expect(sampleDealStage(DEFAULT_DEAL_STAGES, 'late')?.id).toBe('proposal-price-quote')
    const short = [{ id: 'only', name: 'Only', order: 0, probability: 10, kind: 'open' as const }]
    expect(sampleDealStage(short, 'won')?.id).toBe('only')
    expect(sampleDealStage(short, 'late')?.id).toBe('only')
  })
})

describe('crmSampleDataProvider', () => {
  /** A Firestore that labels each query by its collection and answers an empty org. */
  function fakeFirestore(pipelines: Array<{ id: string; data: Record<string, unknown> }> = []) {
    const query = (label: string): any => ({
      label,
      where: (field: string) => query(`${label}?${field}`),
      limit: () => query(label),
      get: async () => {
        const docs = label.startsWith('pipelines')
          ? pipelines.map((entry) => ({ id: entry.id, data: () => entry.data, get: (field: string) => entry.data[field] }))
          : []
        return { docs, empty: docs.length === 0 }
      },
    })
    return {
      collection: () => ({ doc: () => ({ collection: (name: string) => query(name) }) }),
      doc: (path: string) => ({ path }),
    } as never
  }

  beforeEach(() => {
    mockHelpers.deleted.length = 0
    mockHelpers.counted.length = 0
    mockHelpers.written.length = 0
  })

  it('removes and counts every collection it seeds, by the site that wrote it', async () => {
    const provider = crmSampleDataProvider(() => fakeFirestore())
    await provider.remove({ orgId: 'org-1', hostId: 'host-1' })
    expect(mockHelpers.deleted.sort()).toEqual([
      'companies?hostId',
      'contacts?hostId',
      'crmActivities?hostId',
      'crmTasks?hostId',
      'deals?hostId',
      'leads?capturedByHostIds',
    ])
    await provider.count?.({ orgId: 'org-1', hostId: 'host-1' })
    expect(mockHelpers.counted.sort()).toEqual([...mockHelpers.deleted, 'pipelines?hostId'].sort())
  })

  it('writes the sample pipeline only in a workspace with none', async () => {
    await crmSampleDataProvider(() => fakeFirestore()).seed(site)
    expect(mockHelpers.written).toContain(`orgs/org-1/pipelines/${SAMPLE_PIPELINE_ID}`)
    mockHelpers.written.length = 0
    await crmSampleDataProvider(() =>
      fakeFirestore([{ id: 'default', data: { isDefault: true, stages: [...DEFAULT_DEAL_STAGES], visibleTo: ['org'] } }]),
    ).seed(site)
    expect(mockHelpers.written.some((path) => path.includes('/pipelines/'))).toBe(false)
    expect(mockHelpers.written).toContain('orgs/org-1/deals/sample-deal-priya')
  })

  it('is labeled for the banner with everything it seeds', () => {
    expect(crmSampleDataProvider(() => fakeFirestore()).label).toBe('Contacts, companies, leads, deals and tasks')
  })
})
