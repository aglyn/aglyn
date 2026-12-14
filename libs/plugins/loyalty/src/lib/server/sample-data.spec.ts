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
 * Loyalty's sample data (AGL-4285): a program left off, two sample members
 * holding no code, and the movements behind their points, all on fixed ids
 * so a second seed changes nothing, and all removed by the site.
 */

const mockWritten: Array<{ path: string; data: Record<string, unknown> }> = []
const mockDeleted: string[] = []
const mockCounted: string[] = []

jest.mock('@aglyn/tenant-data-admin', () => ({ __esModule: true, firebaseAdmin: { app: () => ({ firestore: () => ({}) }) } }))
jest.mock('@aglyn/tenant-data-admin/server/sample-data', () => ({
  __esModule: true,
  sampleClock: (now: Date) => ({
    nowMs: now.getTime(),
    ago: (days: number, hour = 16) => now.getTime() - days * 86_400_000 + hour * 0,
  }),
  writeSampleDocs: async (docs: Array<{ ref: { path: string }; data: Record<string, unknown> }>) => {
    for (const doc of docs) mockWritten.push({ path: doc.ref.path, data: doc.data })
    return docs.length
  },
  deleteSampleDocs: async (query: { label: string }) => {
    mockDeleted.push(query.label)
    return 1
  },
  countSampleDocs: async (query: { label: string }) => {
    mockCounted.push(query.label)
    return 2
  },
}))

import { SAMPLE_PEOPLE } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { memberKeyFor } from './db'
import { loyaltySampleDataProvider, loyaltySampleDocs, SAMPLE_LOYALTY_PROGRAM } from './sample-data'

const SITE = { orgId: 'org-1', hostId: 'host-1', uid: 'uid-owner', siteName: 'Candles', now: new Date('2026-12-14T12:00:00.000Z') }

const fakeFirestore = () =>
  ({
    doc: (path: string) => ({ path }),
    collection: () => ({
      doc: () => ({
        collection: (name: string) => ({
          where: (field: string, _op: string, value: string) => ({ label: `${name}:${field}=${value}` }),
        }),
      }),
    }),
  }) as unknown as FirebaseFirestore.Firestore

beforeEach(() => {
  mockWritten.length = 0
  mockDeleted.length = 0
  mockCounted.length = 0
})

describe('loyaltySampleDocs', () => {
  const docs = loyaltySampleDocs(SITE)
  const inCollection = (name: string) => docs.filter((doc) => doc.path.startsWith(`orgs/org-1/${name}/`))

  it('sets the program up but leaves it off', () => {
    expect(SAMPLE_LOYALTY_PROGRAM.enabled).toBe(false)
    expect(inCollection('loyaltyPrograms')).toEqual([
      { path: 'orgs/org-1/loyaltyPrograms/host-1', data: expect.objectContaining({ enabled: false, hostId: 'host-1' }) },
    ])
  })

  it('makes two sample members on the keys the console opens them by, holding no code', () => {
    const members = inCollection('loyaltyMembers')
    expect(members.map((doc) => doc.data['email'])).toEqual([SAMPLE_PEOPLE.jordan.email, SAMPLE_PEOPLE.elena.email])
    for (const { path, data } of members) {
      expect(String(data['email'])).toMatch(/@sample\.example\.com$/)
      expect(path).toBe(`orgs/org-1/loyaltyMembers/host-1__${memberKeyFor('host-1', String(data['email']))}`)
      expect(data).toMatchObject({ hostId: 'host-1', rewardsCode: '', referralCode: '', holds: {} })
    }
    expect(inCollection('loyaltyCodes')).toEqual([])
    expect(docs.some((doc) => doc.path.includes('loyaltySync') || doc.path.includes('loyaltyRedemptions'))).toBe(false)
  })

  it('writes each member’s movements on fixed sample ids, adding up to their balance, on no order', () => {
    const ledger = inCollection('loyaltyLedger')
    expect(ledger).toHaveLength(5)
    for (const { path, data } of ledger) {
      expect(path.split('/').pop()).toMatch(/^sample-host-1-(jordan|elena)-\d$/)
      expect(data).toMatchObject({ hostId: 'host-1', orderId: null, channel: null })
    }
    for (const member of inCollection('loyaltyMembers')) {
      const mine = ledger.filter((entry) => entry.data['memberKey'] === member.data['memberKey'])
      expect(mine.reduce((sum, entry) => sum + Number(entry.data['points']), 0)).toBe(member.data['points'])
      expect(mine.reduce((sum, entry) => sum + Number(entry.data['creditCents']), 0)).toBe(member.data['creditCents'])
    }
  })

  it('is the same every time for the same site', () => {
    expect(loyaltySampleDocs(SITE)).toEqual(docs)
  })
})

describe('loyaltySampleDataProvider', () => {
  it('seeds every record, and removes and counts the site’s members, ledger and program', async () => {
    const provider = loyaltySampleDataProvider(fakeFirestore)
    expect(provider.label).toBe('A rewards program, members and points')
    await expect(provider.seed(SITE)).resolves.toBe(8)
    expect(mockWritten.map((doc) => doc.path)).toEqual(loyaltySampleDocs(SITE).map((doc) => doc.path))
    const expected = ['loyaltyLedger:hostId=host-1', 'loyaltyMembers:hostId=host-1', 'loyaltyPrograms:hostId=host-1']
    await expect(provider.remove({ orgId: 'org-1', hostId: 'host-1' })).resolves.toBe(3)
    expect(mockDeleted).toEqual(expected)
    await expect(provider.count?.({ orgId: 'org-1', hostId: 'host-1' })).resolves.toBe(6)
    expect(mockCounted).toEqual(expected)
  })
})
