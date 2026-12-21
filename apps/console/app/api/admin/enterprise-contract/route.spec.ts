/**
 * @jest-environment node
 *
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

/**
 * The staff contract door (AGL-4233), as decided 2026-11-30:
 *
 * - a rate under cost + 30% WARNS, and saves once staff acknowledge it,
 *   recording who accepted which rates on the terms and in the audit entry;
 * - no ceiling is the default;
 * - a YEARLY contract's usage bills monthly on its own subscription, never on
 *   the yearly plan subscription; a monthly one carries the metered item.
 *
 * NO STRIPE PATH IS EXERCISED. `fetch` is mocked and never calls out.
 */

export {}

const ORG_ID = 'org-contract'

let mockOrgDoc: Record<string, unknown>
let mockBillingDoc: Record<string, unknown>
let mockUpdates: Array<Record<string, unknown>> = []
let mockAudits: Array<Record<string, any>> = []
let stripeCalls: Array<{ href: string; method: string; body: URLSearchParams }> = []
/** The customer's live subscriptions, as Stripe lists them. */
let liveSubscriptions: any[] = []

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      auth: () => ({
        verifyIdToken: async () => ({ uid: 'staff-1', email_verified: true, staff: true }),
      }),
      firestore: () => ({
        collection: () => ({
          doc: () => ({
            get: async () => ({ exists: true, data: () => mockOrgDoc }),
            update: async (value: Record<string, unknown>) => {
              mockUpdates.push(value)
            },
          }),
        }),
      }),
    }),
    firestore: {
      FieldValue: { serverTimestamp: () => 'ts', delete: () => '<delete>' },
    },
  },
  emailUnverifiedResponse: () => Response.json({ error: 'Email unverified' }, { status: 403 }),
  isImpersonationSession: () => false,
  readOrgBilling: async () => mockBillingDoc,
}))

jest.mock('@aglyn/tenant-data-admin/server/admin-audit-write', () => ({
  __esModule: true,
  addAdminAudit: async (_firestore: unknown, entry: Record<string, unknown>) => {
    mockAudits.push(entry)
  },
}))

jest.mock('../../../../constants/plugins.declarations.server.generated', () => ({
  __esModule: true,
  registerPluginServerDeclarations: async () => undefined,
}))

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  isLiveSubscriptionStatus: jest.requireActual('@aglyn/aglyn/app-utils/org-billing-doc')
    .isLiveSubscriptionStatus,
  ...jest.requireActual('../../../../../../libs/aglyn/src/lib/app-utils/plan-entitlements'),
  pluginRequestFromWeb: async (request: Request) => ({
    method: request.method,
    query: {},
    body: await request.json().catch(() => ({})),
    headers: { authorization: request.headers.get('authorization') ?? undefined },
  }),
}))

const CLEAN_ENV = (() => {
  const clean = { ...process.env }
  for (const key of Object.keys(clean)) {
    if (key.startsWith('STRIPE_') || key.startsWith('NEXT_PUBLIC_STRIPE_')) delete clean[key]
  }
  return clean
})()
const ORIGINAL_ENV = process.env
const ORIGINAL_FETCH = global.fetch

const planSubscription = (interval: 'month' | 'year', extra: Record<string, unknown> = {}) => ({
  id: 'sub_plan',
  status: 'active',
  collection_method: 'send_invoice',
  days_until_due: 45,
  automatic_tax: { enabled: true },
  metadata: { orgId: ORG_ID, plan: 'enterprise', custom: 'true' },
  items: {
    data: [
      {
        id: 'si_base',
        price: {
          id: 'price_enterprise_adhoc',
          recurring: { interval },
          metadata: { custom: 'true', plan: 'enterprise' },
        },
      },
    ],
  },
  ...extra,
})

function load() {
  jest.resetModules()
  process.env = {
    ...CLEAN_ENV,
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_PRICE_METERED: 'price_metered_usage',
    STRIPE_PRICE_METERED_YEARLY: 'price_metered_usage_yearly',
  } as NodeJS.ProcessEnv
  return require('./route').POST as (request: Request) => Promise<Response>
}

function call(post: (request: Request) => Promise<Response>, body: Record<string, unknown>) {
  return post(
    new Request('https://app.aglyn.com/api/admin/enterprise-contract', {
      method: 'POST',
      headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
      body: JSON.stringify({ orgId: ORG_ID, ...body }),
    }),
  )
}

const posts = (fragment: string) =>
  stripeCalls.filter((c) => c.method === 'POST' && c.href.includes(fragment))

beforeEach(() => {
  mockUpdates = []
  mockAudits = []
  stripeCalls = []
  mockOrgDoc = { plan: 'enterprise', billingStatus: 'active', displayName: 'Contract Co' }
  mockBillingDoc = {
    stripeCustomerId: 'cus_contract',
    subscription: { status: 'active', interval: 'month', customMonthlyUsd: 5000 },
  }
  liveSubscriptions = [planSubscription('month')]
  global.fetch = jest.fn(async (url: unknown, init: any) => {
    const href = String(url)
    const method = String(init?.method ?? 'GET')
    const body = new URLSearchParams(String(init?.body ?? ''))
    stripeCalls.push({ href, method, body })
    let payload: unknown = {}
    if (href.includes('/subscriptions?customer=')) {
      payload = { data: liveSubscriptions }
    } else if (href.includes('/subscriptions/sub_plan') && method === 'GET') {
      payload = liveSubscriptions[0]
    } else if (href.endsWith('/v1/subscription_items') && method === 'POST') {
      payload = { id: 'si_metered' }
    } else if (href.endsWith('/v1/subscriptions') && method === 'POST') {
      payload = { id: 'sub_usage' }
    } else if (href.includes('/subscriptions/sub_usage') && method === 'POST') {
      payload = { id: 'sub_usage' }
    } else {
      throw new Error(`unexpected fetch: ${method} ${href}`)
    }
    return { ok: true, json: async () => payload }
  }) as never
})

afterEach(() => {
  process.env = ORIGINAL_ENV
  global.fetch = ORIGINAL_FETCH
  jest.restoreAllMocks()
})

describe('a rate under the floor warns, and saves once staff accept it (AGL-4233)', () => {
  const belowFloor = { rates: { extraHostMonthlyUsd: 0.5 } }

  it('without acceptance: a 400 warning with the figures, and nothing written', async () => {
    const post = load()
    const response = await call(post, { action: 'set', contract: belowFloor })
    expect(response.status).toBe(400)
    const payload = await response.json()
    expect(payload).toMatchObject({ code: 'contract_rate_floor', acknowledgeable: true })
    expect(payload.error).toMatch(/Extra site \(per month\) at \$0\.50 is under \$/)
    expect(payload.check.failures.map((f: any) => f.key)).toEqual(['extraHostMonthlyUsd'])
    expect(mockUpdates).toEqual([])
    expect(mockAudits).toEqual([])
  })

  it('accepted: saved, with who and when on the terms and in the audit entry', async () => {
    const post = load()
    const response = await call(post, {
      action: 'set',
      acknowledgeBelowFloor: true,
      contract: belowFloor,
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, belowFloor: true })
    const terms = mockUpdates[0]['entitlements.contract'] as any
    expect(terms.rates).toEqual({ extraHostMonthlyUsd: 0.5 })
    expect(terms.belowFloorAcknowledged).toMatchObject({
      byUid: 'staff-1',
      rates: { extraHostMonthlyUsd: { rateUsd: 0.5 } },
    })
    expect(typeof terms.belowFloorAcknowledged.atMs).toBe('number')
    expect(mockAudits).toEqual([
      expect.objectContaining({
        actorUid: 'staff-1',
        action: 'org.enterprise.contract',
        after: expect.objectContaining({ belowFloorAcknowledged: true }),
      }),
    ])
  })

  it('a rate card that clears saves without being asked, and carries no acceptance', async () => {
    const post = load()
    const response = await call(post, { action: 'set', contract: { rates: {} } })
    expect(response.status).toBe(200)
    const terms = mockUpdates[0]['entitlements.contract'] as any
    expect(terms.belowFloorAcknowledged).toBeUndefined()
  })
})

describe('no ceiling is the default (AGL-4233)', () => {
  it('usage billing saves with no ceiling, and an empty ceiling clears one', async () => {
    mockOrgDoc = {
      ...mockOrgDoc,
      entitlements: { contract: { usageBilling: true, usageCeilingMonthlyUsd: 300 } },
    }
    const post = load()
    const response = await call(post, {
      action: 'set',
      contract: { usageBilling: true, usageCeilingMonthlyUsd: null },
    })
    expect(response.status).toBe(200)
    expect((mockUpdates[0]['entitlements.contract'] as any).usageCeilingMonthlyUsd).toBeNull()
  })
})

describe('usage past a contract invoices monthly (AGL-4233)', () => {
  it('a MONTHLY contract gets the monthly metered item on its own subscription', async () => {
    const post = load()
    const response = await call(post, { action: 'set', contract: { usageBilling: true } })
    expect(await response.json()).toMatchObject({ meteredItem: 'attached' })
    const [attach] = posts('/v1/subscription_items')
    expect(attach.body.get('subscription')).toBe('sub_plan')
    expect(attach.body.get('price')).toBe('price_metered_usage')
    expect(posts('/v1/subscriptions').filter((c) => c.href.endsWith('/v1/subscriptions'))).toEqual([])
  })

  it('a YEARLY contract gets a separate MONTHLY usage subscription, never the yearly price', async () => {
    liveSubscriptions = [planSubscription('year')]
    const post = load()
    const response = await call(post, { action: 'set', contract: { usageBilling: true } })
    expect(await response.json()).toMatchObject({ meteredItem: 'created' })
    expect(posts('/v1/subscription_items')).toEqual([])
    const created = posts('/v1/subscriptions').filter((c) => c.href.endsWith('/v1/subscriptions'))
    expect(created).toHaveLength(1)
    const params = created[0].body
    expect(params.get('customer')).toBe('cus_contract')
    expect(params.get('items[0][price]')).toBe('price_metered_usage')
    expect(params.get('metadata[contractUsageOrgId]')).toBe(ORG_ID)
    // Not the plan: the webhook's plan mirror keys on `metadata.orgId`.
    expect(params.has('metadata[orgId]')).toBe(false)
    // Collected the way the deal is.
    expect(params.get('collection_method')).toBe('send_invoice')
    expect(params.get('days_until_due')).toBe('45')
    expect(params.get('automatic_tax[enabled]')).toBe('true')
    const call0 = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => String(url).endsWith('/v1/subscriptions') && init?.method === 'POST',
    )
    expect(call0?.[1]?.headers?.['Idempotency-Key']).toBe(`contract-usage:${ORG_ID}:sub_plan`)
  })

  it('a yearly contract that already has its usage subscription creates nothing', async () => {
    liveSubscriptions = [
      planSubscription('year'),
      {
        id: 'sub_usage',
        status: 'active',
        metadata: { contractUsageOrgId: ORG_ID },
        items: { data: [{ id: 'si_m', price: { id: 'price_metered_usage' } }] },
      },
    ]
    const post = load()
    const response = await call(post, { action: 'set', contract: { usageBilling: true } })
    expect(await response.json()).toMatchObject({ meteredItem: 'present' })
    expect(posts('/v1/subscriptions').filter((c) => c.href.endsWith('/v1/subscriptions'))).toEqual([])
  })

  it('turning usage billing off ends the usage subscription at its period’s close', async () => {
    liveSubscriptions = [
      planSubscription('year'),
      {
        id: 'sub_usage',
        status: 'active',
        cancel_at_period_end: false,
        metadata: { contractUsageOrgId: ORG_ID },
        items: { data: [{ id: 'si_m', price: { id: 'price_metered_usage' } }] },
      },
    ]
    const post = load()
    expect((await call(post, { action: 'set', contract: { usageBilling: false } })).status).toBe(200)
    const [ended] = posts('/subscriptions/sub_usage')
    expect(ended.body.get('cancel_at_period_end')).toBe('true')
  })
})
