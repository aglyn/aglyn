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
 * The CRM's figures on `GET /v1/usage` leave a new site's samples out of the
 * records band (AGL-4285), as the meter that bills it does, and keep the
 * collection sizes whole, since a walk of the API still pages through them.
 */

const mockCounts: Record<string, { all: number; samples: number }> = {
  contacts: { all: 14, samples: 4 },
  companies: { all: 5, samples: 3 },
  deals: { all: 3, samples: 3 },
  crmTasks: { all: 2, samples: 2 },
  crmActivities: { all: 2, samples: 2 },
  leads: { all: 2, samples: 2 },
}

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  CRM_COLLECTIONS: { companies: 'companies', deals: 'deals', tasks: 'crmTasks', activities: 'crmActivities' },
  UNLIMITED: null,
  checkCrmRecordsQuota: (_org: unknown, used: number) => ({ used, included: 1_000, remaining: 1_000 - used, overageRateUsd: null }),
}))
jest.mock('@aglyn/tenant-data-admin/server/api-v1-kit', () => ({
  __esModule: true,
  usageBand: (used: number, included: unknown) => ({ used, included }),
}))
jest.mock('@aglyn/tenant-data-admin/server/sample-data', () => ({
  __esModule: true,
  samplesToDiscount: async (query: { name: string }) => mockCounts[query.name]?.samples ?? 0,
}))

import { crmUsageFigures } from './usage'

describe('crmUsageFigures', () => {
  it('bills no sample contact, company or deal, and keeps the sizes whole (AGL-4285)', async () => {
    const firestore = {
      collection: () => ({
        doc: () => ({
          collection: (name: string) => ({
            name,
            count: () => ({ get: async () => ({ data: () => ({ count: mockCounts[name]?.all ?? 0 }) }) }),
          }),
        }),
      }),
    }
    const figures = (await crmUsageFigures({ firestore, orgId: 'org-1', org: {} } as never)) as Record<string, any>
    expect(figures['contacts']).toEqual({ used: 10, included: 1_000 })
    expect(figures['crmRecords']).toEqual({ used: 12, included: 1_000 })
    expect(figures['crm']['deals']).toEqual({ used: 3, included: null })
    expect(figures['crm']['leads']).toEqual({ used: 2, included: null })
  })
})
