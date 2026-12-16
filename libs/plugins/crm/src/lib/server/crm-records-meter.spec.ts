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
 * The records band's month (AGL-2611) leaves a new site's sample contacts,
 * companies and deals out (AGL-4285): a sample is never billed.
 */

const mockCounts: Record<string, { all: number; samples: number }> = {}

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      firestore: () => ({
        collection: () => ({
          doc: () => ({
            collection: (name: string) => ({
              name,
              count: () => ({ get: async () => ({ data: () => ({ count: mockCounts[name]?.all ?? 0 }) }) }),
            }),
          }),
        }),
      }),
    }),
  },
}))

jest.mock('@aglyn/tenant-data-admin/server/sample-data', () => ({
  __esModule: true,
  samplesToDiscount: async (query: { name: string }) => mockCounts[query.name]?.samples ?? 0,
}))

import { measureCrmRecords } from './crm-records-meter'

describe('measureCrmRecords', () => {
  it('bills no sample contact, company or deal (AGL-4285)', async () => {
    Object.assign(mockCounts, {
      contacts: { all: 14, samples: 4 },
      companies: { all: 5, samples: 3 },
      deals: { all: 3, samples: 3 },
    })
    const reading = await measureCrmRecords({
      orgId: 'org-1',
      org: { plan: 'starter' },
      previous: {},
      closed: false,
      releaseFlagOn: () => true,
    } as never)
    expect(reading.fields).toMatchObject({
      contactsCount: 10,
      companiesCount: 2,
      dealsCount: 0,
      crmRecordsCount: 12,
    })
    expect(reading.periodEndFields).toMatchObject({ crmRecordsCountAtPeriodEnd: 12 })
  })
})
