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

import type { PluginApiRequest, PluginApiResponse } from '@aglyn/aglyn/server'
import { checkoutHandler } from './checkout'
/**
 * A SUBSCRIPTION IS SOLD IN THE SHOPPER'S CURRENCY (AGL-4257), the way Shopify
 * does it: the recurring price is minted in that currency at the day's rate,
 * so every renewal charges the same amount at the rate of the first order,
 * and the rate rides the subscription's own metadata for the renewal webhook.
 */

// ---------------------------------------------------------------------------
// In-memory Firestore
// ---------------------------------------------------------------------------

const docs = new Map<string, Record<string, any>>()

const DELETE = Symbol('FieldValue.delete')

function mergeInto(
  target: Record<string, any>,
  patch: Record<string, any>,
): Record<string, any> {
  const next = { ...target }
  for (const [key, value] of Object.entries(patch)) {
    if (value === DELETE) {
      delete next[key]
    } else if (value && typeof value === 'object' && value.__increment != null) {
      next[key] = Number(next[key] ?? 0) + Number(value.__increment)
    } else if (value && typeof value === 'object' && value.__arrayUnion) {
      next[key] = [...(next[key] ?? []), value.__arrayUnion]
    } else if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      value.constructor === Object
    ) {
      next[key] = mergeInto(
        (next[key] && typeof next[key] === 'object' ? next[key] : {}) as any,
        value,
      )
    } else {
      next[key] = value
    }
  }
  return next
}

function writeDoc(
  path: string,
  value: Record<string, any>,
  merge: boolean,
): void {
  docs.set(path, merge ? mergeInto(docs.get(path) ?? {}, value) : value)
}

/**
 * Buffered writes applied at commit, and nothing else — the handler's stock
 * hold runs in a transaction, so a double without one fails before it reaches
 * anything this file is about. Contention is modelled elsewhere.
 */
async function runTransaction(
  body: (transaction: any) => Promise<any>,
): Promise<any> {
  const writes: Array<[string, Record<string, any>, boolean]> = []
  const transaction = {
    get: async (ref: any) => makeSnapshot(ref.path),
    set: (ref: any, value: Record<string, any>, options?: any) => {
      writes.push([ref.path, value, Boolean(options?.merge)])
    },
    update: (ref: any, value: Record<string, any>) => {
      writes.push([ref.path, value, true])
    },
  }
  const result = await body(transaction)
  for (const [path, value, merge] of writes) writeDoc(path, value, merge)
  return result
}

function makeSnapshot(path: string) {
  const data = docs.get(path)
  return {
    id: path.split('/').pop() as string,
    exists: data !== undefined,
    data: () => data,
    get: (field: string) => data?.[field],
  }
}

function makeDocRef(path: string): any {
  return {
    id: path.split('/').pop() as string,
    path,
    get: async () => makeSnapshot(path),
    set: async (value: Record<string, any>, options?: { merge?: boolean }) => {
      writeDoc(path, value, Boolean(options?.merge))
    },
    collection: (name: string) => makeCollectionRef(`${path}/${name}`),
  }
}

function makeCollectionRef(path: string): any {
  return {
    doc: (id: string) => makeDocRef(`${path}/${id}`),
    limit: () => makeCollectionRef(path),
    get: async () => ({ docs: [] as unknown[] }),
  }
}

const fakeFirestore = {
  collection: (name: string) => makeCollectionRef(name),
  runTransaction,
}

/**
 * Reassigned per scenario: the PLAN decides the fee, and the point of this
 * file is that a 0% tier and a fee tier both come out carrying the
 * pass-through, by different arithmetic.
 */
const mockOrg: any = {
  org: {
    id: 'org-1',
    plan: 'enterprise',
    subscriptionStatus: 'active',
    ownerUid: 'owner-1',
    slug: 'acme',
  },
}

jest.mock('@aglyn/tenant-data-admin', () => ({
  consentGroupForSite: async (hostId: string) => ({
    hostId,
    groupId: hostId,
    name: null,
    hostIds: [hostId],
    declared: false,
  }),
  firebaseAdmin: {
    app: () => ({ firestore: () => fakeFirestore }),
    firestore: {
      FieldValue: {
        delete: () => DELETE,
        increment: (value: number) => ({ __increment: value }),
        arrayUnion: (value: any) => ({ __arrayUnion: value }),
      },
    },
  },
  getOrgForHost: async () => mockOrg,
}))

// ---------------------------------------------------------------------------
// Stripe boundary — captured, never reached
// ---------------------------------------------------------------------------

let sessionBody: URLSearchParams | null = null

const fetchMock = jest.fn(async (url: any, init: any): Promise<any> => {
  const target = String(url)
  if (!target.startsWith('https://api.stripe.com')) {
    throw new Error(`Unexpected fetch to ${target}`)
  }
  if (target.endsWith('/v1/checkout/sessions')) {
    sessionBody = new URLSearchParams(String(init?.body ?? ''))
    return {
      ok: true,
      json: async () => ({
        id: 'cs_test_1',
        url: 'https://checkout.stripe.com/pay/cs_test_1',
      }),
    }
  }
  throw new Error(`Unexpected Stripe endpoint ${target}`)
})

// ---------------------------------------------------------------------------
// Request / response plumbing
// ---------------------------------------------------------------------------

function makeResponse() {
  const result = { status: 0, body: undefined as any }
  const res: PluginApiResponse = {
    status(code) {
      result.status = code
      return res
    },
    json(body) {
      result.body = body
    },
    send(body) {
      result.body = body
    },
    setHeader() {
      // unused
    },
    redirect() {
      // unused
    },
    end() {
      // unused
    },
  } as PluginApiResponse
  return { res, result }
}

interface Scenario {
  /** The seller's plan. Decides `transactionFeeDigitalPct`. */
  plan: string
  /** Recurring price in whole dollars. */
  priceUsd: number
}

/** A direct-charge host selling a $10 monthly membership, NZD on at 1.7 per USD. */
async function runCheckout(currency?: string) {
  docs.clear()
  docs.set('hosts/host-1', { name: 'Acme' })
  docs.set('profiles/owner-1', {
    stripeAccountId: 'acct_1',
    stripeChargesEnabled: true,
    stripeChargeModel: 'direct',
  })
  docs.set('hosts/host-1/products/p1', {
    name: 'Members-only zine',
    status: 'active',
    type: 'digital',
    subscription: { interval: 'month' },
    variants: [{ id: 'v1', priceUsd: 10, inventory: null }],
  })
  docs.set('hosts/host-1/settings/store', {
    tax: { mode: 'none' },
    currency: 'USD',
    currencies: { enabled: true, currencies: [{ code: 'NZD', rounding: 'none', bufferPct: 0 }] },
  })
  // Per 1 EUR, as the ECB publishes them: 1 USD = 1.7 NZD.
  docs.set('platform/fxRates', { base: 'EUR', asOfMs: Date.now(), rates: { USD: 1, NZD: 1.7 } })
  sessionBody = null
  const { res, result } = makeResponse()
  const req = {
    method: 'POST',
    body: { hostId: 'host-1', productId: 'p1', variantId: 'v1', quantity: 1, ...(currency ? { currency } : {}) },
    cookies: {},
    headers: { host: 'shop.example.com' },
    query: {},
  } as unknown as PluginApiRequest
  await checkoutHandler(req, res)
  return { result, body: sessionBody as URLSearchParams | null }
}

describe('a subscription is sold in the shopper currency (AGL-4257)', () => {
  const realFetch = global.fetch
  const realKey = process.env.STRIPE_SECRET_KEY

  beforeAll(() => {
    global.fetch = fetchMock as unknown as typeof fetch
    process.env.STRIPE_SECRET_KEY = 'sk_test_fake_never_used'
  })

  afterAll(() => {
    global.fetch = realFetch
    process.env.STRIPE_SECRET_KEY = realKey as string
  })

  beforeEach(() => fetchMock.mockClear())

  it('mints the recurring price in NZD and locks the rate on the subscription', async () => {
    const { result, body } = await runCheckout('NZD')
    expect(result.status).toBe(200)
    expect(body?.get('mode')).toBe('subscription')
    expect(body?.get('line_items[0][price_data][currency]')).toBe('nzd')
    expect(body?.get('line_items[0][price_data][unit_amount]')).toBe('1700')
    expect(body?.get('line_items[0][price_data][recurring][interval]')).toBe('month')
    expect(body?.get('subscription_data[metadata][currency]')).toBe('nzd')
    expect(body?.get('subscription_data[metadata][baseCurrency]')).toBe('usd')
    expect(body?.get('subscription_data[metadata][fxRate]')).toBe('1.7')
    expect(body?.get('metadata[currency]')).toBe('nzd')
  })

  it('a shopper in the store currency subscribes exactly as before', async () => {
    const { result, body } = await runCheckout()
    expect(result.status).toBe(200)
    expect(body?.get('line_items[0][price_data][currency]')).toBe('usd')
    expect(body?.get('line_items[0][price_data][unit_amount]')).toBe('1000')
    expect(body?.has('subscription_data[metadata][fxRate]')).toBe(false)
  })
})
