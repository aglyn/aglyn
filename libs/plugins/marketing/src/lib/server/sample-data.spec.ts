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
 * A new site's sample campaign, bar and A/B test (AGL-4285): what is written,
 * that all of it is inert, and that the scheduled processor and the live
 * site's overlay and experiment reads pass a sample by.
 */

/** The documents each collection's read answers, by collection name. */
const mockFixtures: Record<string, Array<{ id: string; data: Record<string, unknown>; path?: string }>> = {}
const mockTransaction = jest.fn()
const mockPerformCampaignSend = jest.fn()

function mockQuery(name: string): Record<string, unknown> {
  const query: Record<string, unknown> = {}
  for (const method of ['where', 'limit', 'orderBy', 'select']) query[method] = () => query
  query['get'] = async () => ({
    docs: (mockFixtures[name] ?? []).map((doc) => ({
      id: doc.id,
      ref: { path: doc.path ?? `${name}/${doc.id}` },
      data: () => doc.data,
      get: (field: string) => doc.data[field],
    })),
  })
  query['doc'] = (id: string) => ({
    collection: (sub: string) => mockQuery(sub),
    get: async () => {
      const doc = (mockFixtures[name] ?? []).find((entry) => entry.id === id)
      return { id, exists: Boolean(doc), data: () => doc?.data, get: (field: string) => doc?.data[field] }
    },
  })
  return query
}

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      firestore: () => ({
        collection: (name: string) => mockQuery(name),
        collectionGroup: (name: string) => mockQuery(name),
        runTransaction: (...args: unknown[]) => mockTransaction(...args),
      }),
    }),
  },
}))
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})
jest.mock('@aglyn/tenant-data-admin/render-cache', () => ({
  __esModule: true,
  PUBLISHED_SITE_DATA_TTL_SECONDS: 60,
  tenantDataTag: (hostId: string) => `tenant:${hostId}`,
  withRenderCache: async (options: { read: () => Promise<unknown> }) => options.read(),
}))
jest.mock('@aglyn/tenant-runtime/compose-screen-nodes', () => ({
  __esModule: true,
  default: jest.fn(async () => ({ root: {} })),
}))
jest.mock('@aglyn/aglyn/server', () => ({
  ...jest.requireActual('@aglyn/aglyn/server'),
  writeCronBeat: jest.fn(async () => undefined),
}))
jest.mock('./campaign-send', () => ({
  __esModule: true,
  CampaignSendDeferredError: class extends Error {},
  CampaignSendError: class extends Error {},
  performCampaignSend: (...args: unknown[]) => mockPerformCampaignSend(...args),
}))

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { campaignProcessScheduledHandler } from './campaign-process-scheduled'
import { getOverlays } from './get-overlays'
import { getScreenExperiments } from './get-screen-experiments'
import { marketingSampleDocs } from './sample-data'
import { createCampaignsPackage } from '../transfer/campaigns-package.server'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

beforeEach(() => {
  for (const key of Object.keys(mockFixtures)) delete mockFixtures[key]
  jest.clearAllMocks()
})

describe('marketingSampleDocs', () => {
  const docs = marketingSampleDocs(site)
  const at = (path: string) => docs.find((doc) => doc.path === path)?.data

  it('writes a fixed set under sample- ids, so a second seed adds nothing', () => {
    expect(docs.length).toBe(4)
    expect(marketingSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) expect(path.split('/').pop()).toMatch(/^sample-/)
  })

  it('names nobody outside the sample domain', () => {
    for (const { data } of docs) {
      const emails = JSON.stringify(data).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
      for (const email of emails) expect(email.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    }
  })

  it('writes the email as a DRAFT aimed at the sample list, never on the clock', () => {
    const email = at('orgs/org-1/campaigns/sample-email-spring-news')
    expect(email?.['status']).toBe('draft')
    expect(email?.['sendAtMs']).toBeUndefined()
    expect(email?.['audience']).toBe('list')
    expect(email?.['listId']).toBe('sample-list-customers')
    expect(email?.['hostId']).toBe('host-1')
    expect(email?.['emailCampaignId']).toBe('sample-campaign-spring')
  })

  it('gives the campaign no dates and no UTM labels, so it credits nothing', () => {
    const campaign = at('orgs/org-1/emailCampaigns/sample-campaign-spring')
    expect(campaign?.['visibleTo']).toEqual(['host:host-1'])
    expect(campaign?.['startAtMs']).toBeUndefined()
    expect(campaign?.['endAtMs']).toBeUndefined()
    expect(campaign?.['utmCampaigns']).toBeUndefined()
  })

  it('writes the bar switched off and the A/B test as a draft', () => {
    expect(at('hosts/host-1/overlays/sample-overlay-bar')?.['enabled']).toBe(false)
    expect(at('hosts/host-1/experiments/sample-experiment-subject')?.['status']).toBe('draft')
  })
})

describe('the scheduled processor', () => {
  const run = async () => {
    const answer: { status?: number; body?: Record<string, unknown> } = {}
    const res = {
      status(code: number) {
        answer.status = code
        return res
      },
      json(body: Record<string, unknown>) {
        answer.body = body
        return res
      },
    }
    await campaignProcessScheduledHandler(
      { method: 'POST', headers: { 'x-cron-secret': 'cron-secret' }, query: {}, body: {}, cookies: {} } as never,
      res as never,
    )
    return answer
  }
  let previous: string | undefined
  beforeAll(() => {
    previous = process.env['CRON_SECRET']
    process.env['CRON_SECRET'] = 'cron-secret'
  })
  afterAll(() => {
    if (previous === undefined) delete process.env['CRON_SECRET']
    else process.env['CRON_SECRET'] = previous
  })

  it('never claims or sends a sample email, even one found scheduled', async () => {
    mockFixtures['campaigns'] = [
      {
        id: 'sample-email-spring-news',
        path: 'orgs/org-1/campaigns/sample-email-spring-news',
        data: { status: 'scheduled', sendAtMs: 1, hostId: 'host-1', sample: true },
      },
    ]
    const answer = await run()
    expect(answer.status).toBe(200)
    expect(answer.body?.['samples']).toBe(1)
    expect(mockTransaction).not.toHaveBeenCalled()
    expect(mockPerformCampaignSend).not.toHaveBeenCalled()
  })
})

describe('the live site', () => {
  it('never shows a sample bar, even switched on', async () => {
    mockFixtures['overlays'] = [
      { id: 'sample-overlay-bar', data: { kind: 'bar', enabled: true, sample: true, bar: { text: 'Sample' } } },
      { id: 'real-bar', data: { kind: 'bar', enabled: true, bar: { text: 'Real' } } },
    ]
    expect((await getOverlays({ hostId: 'host-1' })).map((overlay) => overlay.$id)).toEqual(['real-bar'])
  })

  it('never serves a sample A/B test, even running', async () => {
    mockFixtures['experiments'] = [
      {
        id: 'sample-experiment',
        data: {
          target: 'screen',
          status: 'running',
          screenId: 'home',
          sample: true,
          variants: [
            { id: 'a', versionId: 'v-1' },
            { id: 'b', versionId: 'v-2' },
          ],
        },
      },
    ]
    const experiments = await getScreenExperiments({
      hostId: 'host-1',
      screenId: 'home',
      screen: { $id: 'home', versionId: 'v-1' } as never,
    })
    expect(experiments).toEqual([])
  })
})

describe('the workspace package', () => {
  it('never carries a sample campaign', async () => {
    mockFixtures['emailCampaigns'] = [
      { id: 'sample-campaign-spring', data: { name: 'Sample', visibleTo: ['host:host-1'], sample: true } },
      { id: 'real', data: { name: 'Real', visibleTo: ['host:host-1'] } },
    ]
    const firestore = (jest.requireMock('@aglyn/tenant-data-admin') as {
      firebaseAdmin: { app: () => { firestore: () => FirebaseFirestore.Firestore } }
    }).firebaseAdmin.app().firestore()
    const items = await createCampaignsPackage({ firestore: () => firestore, now: Date.now }).readItems(
      { orgId: 'org-1' } as never,
      ['sample-campaign-spring', 'real'],
    )
    expect(items.map((item) => item.id)).toEqual(['real'])
  })
})
