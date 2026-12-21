/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it is
 * silently ignored and the suite runs on jsdom.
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
 * The credit card fee on the FIRST invoice: quoted on the preview as its
 * own line inside the total, and charged on the subscription create as a
 * one-time line, only for a credit card on a US address that allows it.
 */

jest.mock('@aglyn/aglyn/app-utils/credit-card-fee', () => {
  const actual = jest.requireActual('@aglyn/aglyn/app-utils/credit-card-fee')
  // Switched on for this file: the shipped start day is null.
  return {
    ...actual,
    creditCardFeeIsOn: (at?: Date) => actual.creditCardFeeIsOn(at, '2020-01-01'),
    creditCardFeeCents: (input: unknown) => actual.creditCardFeeCents(input, '2020-01-01'),
  }
})


const mockVerifyIdToken = jest.fn()

/** The workspace's documents: the org (with its proposal), its bundle links, its billing record. */
const mockDocs = new Map<string, Record<string, any>>()
const mockUpdates: Array<{ path: string; patch: Record<string, unknown> }> = []

function mockSnapshot(path: string) {
  return {
    id: path.split('/').pop(),
    exists: mockDocs.has(path),
    data: () => mockDocs.get(path),
    get: (field: string) => mockDocs.get(path)?.[field],
  }
}

function mockFirestore(): any {
  return {
    runTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        get: async (ref: { path: string }) => mockSnapshot(ref.path),
        update: (ref: { path: string }, patch: Record<string, unknown>) =>
          mockUpdates.push({ path: ref.path, patch }),
        set: (ref: { path: string }, patch: Record<string, unknown>) =>
          mockUpdates.push({ path: ref.path, patch }),
      }),
    collection: (name: string) =>
      name === 'apiIdempotency'
        ? { doc: (id: string) => mockAttemptDocRef(id) }
        : {
            where: (field: string, _op: string, value: unknown) => ({
              limit: () => ({
                get: async () => ({
                  docs: [...mockDocs.keys()]
                    .filter((path) => path.startsWith(`${name}/`) && mockDocs.get(path)?.[field] === value)
                    .map((path) => ({ ...mockSnapshot(path), ref: { path } })),
                }),
              }),
            }),
            doc: (id = `auto-${mockDocs.size + mockUpdates.length}`) => ({
              path: `${name}/${id}`,
              collection: (sub: string) => ({
                doc: (subId: string) => ({
                  path: `${name}/${id}/${sub}/${subId}`,
                  get: async () => mockSnapshot(`${name}/${id}/${sub}/${subId}`),
                }),
              }),
              get: async () => mockSnapshot(`${name}/${id}`),
              update: async (patch: Record<string, unknown>) => {
                mockUpdates.push({ path: `${name}/${id}`, patch })
              },
            }),
          },
  }
}

const mockAttemptDocs = new Map<string, Record<string, unknown>>()

function mockAttemptDocRef(id: string) {
  return {
    create: async (data: Record<string, unknown>) => {
      if (mockAttemptDocs.has(id)) throw new Error('ALREADY_EXISTS')
      mockAttemptDocs.set(id, { ...data })
    },
    get: async () => ({
      get: (field: string) => mockAttemptDocs.get(id)?.[field],
    }),
    set: async (
      data: Record<string, unknown>,
      options?: { merge?: boolean },
    ) => {
      mockAttemptDocs.set(
        id,
        options?.merge ? { ...(mockAttemptDocs.get(id) ?? {}), ...data } : { ...data },
      )
    },
    delete: async () => {
      mockAttemptDocs.delete(id)
    },
  }
}

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      auth: () => ({
        verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args),
      }),
      firestore: () => mockFirestore(),
    }),
  },
  isImpersonationSession: () => false,
  emailUnverifiedResponse: () =>
    Response.json({ error: 'Verify your email' }, { status: 403 }),
  featureLockdownRefusal: async () => null,
  memberHasOrgPermission: async () => true,
  readOrgBilling: async () => ({ stripeCustomerId: 'cus_test_1' }),
  resolveOrgMembership: async () => ({ orgId: 'org-1', member: { id: 'm-1' } }),
  isServerReleaseFlagOnForOrg: async () => false,
}))

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  // The REAL plan model: `planSellsSiteCare(plan)` is the rule that keeps
  // Free from buying Site Care, and a stub would make that decision about
  // nothing.
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/plan-entitlements'),
  claimAttempt: jest.requireActual('@aglyn/aglyn/app-utils/api-idempotency')
    .claimAttempt,
  isOrgSubscriptionLive: jest.requireActual('@aglyn/aglyn/app-utils/org-billing-doc')
    .isOrgSubscriptionLive,
  isLiveSubscriptionStatus: jest.requireActual('@aglyn/aglyn/app-utils/org-billing-doc')
    .isLiveSubscriptionStatus,
  buildRoute: () => '/acme/manage/billing',
  Route: { MANAGE_BILLING: 'MANAGE_BILLING' },
  isReleaseFlagOn: () => false,
  pluginRequestFromWeb: async (
    request: Request,
    params?: Record<string, string | string[]>,
  ) => {
    const real = await jest
      .requireActual('@aglyn/aglyn/app-utils/api-adapter')
      .pluginRequestFromWeb(request, params)
    return {
      ...real,
      headers: {
        origin: 'https://app.aglyn.com',
        host: 'app.aglyn.com',
        ...real.headers,
      },
    }
  },
}))

const CLEAN_ENV = (() => {
  const clean = { ...process.env }
  for (const key of Object.keys(clean)) {
    if (key.startsWith('STRIPE_') || key.startsWith('NEXT_PUBLIC_STRIPE_')) delete clean[key]
  }
  return clean
})()

const ORIGINAL_ENV = process.env

const ENV = {
  STRIPE_SECRET_KEY: 'sk_test_fake',
  STRIPE_PRICE_STARTER: 'price_starter_monthly',
  STRIPE_PRICE_STARTER_YEARLY: 'price_starter_yearly',
  STRIPE_PRICE_SITE_CARE: 'price_site_care',
  STRIPE_PRICE_SITE_CARE_YEARLY: 'price_site_care_yearly',
}

let stripeCalls: Array<{ href: string; method: string; body: URLSearchParams }> = []

function loadCheckout(env: Record<string, string> = {}) {
  jest.resetModules()
  process.env = { ...CLEAN_ENV, ...ENV, ...env } as NodeJS.ProcessEnv
  return require('../app/api/billing/checkout/route').POST as (request: Request) => Promise<Response>
}

let attemptSeq = 0
function post(handler: (request: Request) => Promise<Response>, body: Record<string, unknown>) {
  return handler(
    new Request('https://app.aglyn.com/api/billing/checkout', {
      method: 'POST',
      headers: {
        authorization: 'Bearer tok',
        'content-type': 'application/json',
        'Idempotency-Key': `attempt-${++attemptSeq}`,
      },
      body: JSON.stringify({ plan: 'starter', interval: 'month', orgId: 'org-1', ...body }),
    }),
  )
}

const subscribeBody = () =>
  stripeCalls.find((call) => call.method === 'POST' && /\/v1\/subscriptions$/.test(call.href))?.body ?? null
const previewQuery = () => {
  const call = stripeCalls.find((entry) => entry.href.includes('/invoices/upcoming'))
  return call ? new URL(call.href).searchParams : null
}

let funding = 'credit'
let brand = 'visa'
let state = 'TX'
let firstIntentStatus = 'succeeded'
let surchargeConfirm: 'succeeded' | 'requires_action' | 'declined' = 'succeeded'

const upcomingQueries = () =>
  stripeCalls.filter((entry) => entry.href.includes('/invoices/upcoming')).map((entry) => new URL(entry.href).searchParams)

beforeEach(() => {
  stripeCalls = []
  funding = 'credit'
  brand = 'visa'
  state = 'TX'
  firstIntentStatus = 'succeeded'
  surchargeConfirm = 'succeeded'
  mockAttemptDocs.clear()
  mockDocs.clear()
  mockUpdates.length = 0
  mockVerifyIdToken.mockResolvedValue({ uid: 'u-1', email_verified: true })
  mockDocs.set('orgs/org-1', { slug: 'acme' })
  global.fetch = jest.fn(async (url: unknown, init: any) => {
    const href = String(url)
    const method = String(init?.method ?? 'GET')
    stripeCalls.push({ href, method, body: new URLSearchParams(String(init?.body ?? '')) })
    if (/\/customers\//.test(href)) {
      return {
        ok: true,
        json: async () => ({
          invoice_settings: { default_payment_method: 'pm_saved_1' },
          address: { country: 'US', state },
          tax_ids: { data: [] },
        }),
      }
    }
    if (/\/payment_methods\/pm_saved_1/.test(href)) {
      return { ok: true, json: async () => ({ id: 'pm_saved_1', type: 'card', card: { funding, brand } }) }
    }
    if (/\/v1\/payment_intents$/.test(href)) {
      return { ok: true, json: async () => ({ id: 'pi_surcharge', status: 'requires_confirmation' }) }
    }
    if (/\/invoices\/in_first\/attach_payment$/.test(href)) {
      return { ok: true, json: async () => ({ id: 'in_first', status: 'open' }) }
    }
    if (/\/payment_intents\/pi_surcharge\/confirm$/.test(href)) {
      if (surchargeConfirm === 'declined') {
        return { ok: false, status: 402, json: async () => ({ error: { code: 'card_declined' } }) }
      }
      return {
        ok: true,
        json: async () => ({ id: 'pi_surcharge', status: surchargeConfirm, client_secret: 'pi_surcharge_secret' }),
      }
    }
    if (/\/payment_intents\/pi_surcharge\/cancel$/.test(href)) {
      return { ok: true, json: async () => ({ id: 'pi_surcharge', status: 'canceled' }) }
    }
    if (/\/payment_intents\/pi_invoice\/confirm$/.test(href)) {
      return { ok: true, json: async () => ({ id: 'pi_invoice', status: 'succeeded' }) }
    }
    if (/\/products\/search/.test(href)) {
      return { ok: true, json: async () => ({ data: [{ id: 'prod_card_fee' }] }) }
    }
    if (href.includes('/invoices/upcoming')) {
      const withFee = new URL(href).searchParams.get('invoice_items[0][price_data][product]') === 'prod_card_fee'
      return {
        ok: true,
        json: async () => ({
          subtotal: withFee ? 2707 : 2500,
          total_excluding_tax: withFee ? 2707 : 2500,
          tax: withFee ? 179 : 165,
          total: withFee ? 2886 : 2665,
          currency: 'usd',
          automatic_tax: { status: 'complete' },
        }),
      }
    }
    return {
      ok: true,
      json: async () => ({
        id: 'sub_1',
        status: 'active',
        latest_invoice: {
          id: 'in_first',
          customer: 'cus_test_1',
          subtotal: 2575,
          tax: 170,
          total: 2745,
          amount_remaining: 2745,
          currency: 'usd',
          automatic_tax: { status: 'complete' },
          payment_intent: { id: 'pi_invoice', status: firstIntentStatus },
        },
      }),
    }
  }) as never
})

afterEach(() => {
  process.env = ORIGINAL_ENV
  jest.restoreAllMocks()
})

describe('the credit card fee is quoted before payment', () => {
  it('rides the preview as its own line for a credit card, inside the total', async () => {
    const payload = await (await post(loadCheckout(), { action: 'preview' })).json()
    // $25.00 at 3% = 75 cents; our cost would be $1.03, so 3% is the fee.
    expect(payload.creditCardFee).toEqual({ amountCents: 75, label: 'Credit card fee (3%)', percent: 3 })
    const [without, withFee] = upcomingQueries()
    expect(without.get('invoice_items[0][price_data][product]')).toBeNull()
    expect(withFee.get('invoice_items[0][price_data][product]')).toBe('prod_card_fee')
    expect(withFee.get('invoice_items[0][price_data][unit_amount]')).toBe('75')
    expect(withFee.get('invoice_items[0][price_data][tax_behavior]')).toBe('exclusive')
    expect(payload.preview).toMatchObject({ subtotalCents: 2707, totalCents: 2886 })
  })

  it.each([
    ['a debit card', () => (funding = 'debit')],
    ['a prepaid card', () => (funding = 'prepaid')],
    ['an address in Connecticut', () => (state = 'CT')],
  ])('adds nothing for %s, and asks Stripe once', async (_name, arrange) => {
    arrange()
    const payload = await (await post(loadCheckout(), { action: 'preview' })).json()
    expect(payload).not.toHaveProperty('creditCardFee')
    expect(upcomingQueries()).toHaveLength(1)
  })
})

describe('the credit card fee is charged on the first invoice', () => {
  it('goes on the subscription as a one-time line, at the quoted amount', async () => {
    const response = await post(loadCheckout(), {})
    expect(response.status).toBe(200)
    const body = subscribeBody()
    expect(body?.get('add_invoice_items[0][price_data][product]')).toBe('prod_card_fee')
    expect(body?.get('add_invoice_items[0][price_data][unit_amount]')).toBe('75')
    expect(body?.get('add_invoice_items[0][quantity]')).toBe('1')
    expect(body?.get('metadata[credit_card_fee_cents]')).toBe('75')
    // Read off a preview of this very create.
    const [preview] = upcomingQueries()
    expect(preview.get('subscription_details[items][0][price]')).toBe('price_starter_monthly')
    expect(preview.get('customer')).toBe('cus_test_1')
  })

  it('is not charged on a debit card', async () => {
    funding = 'debit'
    await post(loadCheckout(), {})
    expect(subscribeBody()?.get('add_invoice_items[0][price_data][product]')).toBeNull()
    expect(subscribeBody()?.get('metadata[credit_card_fee_cents]')).toBeNull()
  })

  it('is not charged on an American Express card', async () => {
    brand = 'amex'
    await post(loadCheckout(), {})
    expect(subscribeBody()?.get('add_invoice_items[0][price_data][product]')).toBeNull()
  })
})

describe('an invoice carrying the fee is paid with the fee flagged as a surcharge', () => {
  const posted = (pattern: RegExp) => stripeCalls.filter((call) => call.method === 'POST' && pattern.test(call.href))

  it('pays the first invoice with our own PaymentIntent, attached before it is confirmed', async () => {
    firstIntentStatus = 'requires_confirmation'
    const response = await post(loadCheckout(), {})
    expect(response.status).toBe(200)
    const [intent] = posted(/\/v1\/payment_intents$/)
    expect(intent.body.get('amount')).toBe('2745')
    expect(intent.body.get('amount_details[surcharge][amount]')).toBe('75')
    expect(intent.body.get('customer')).toBe('cus_test_1')
    expect(intent.body.get('payment_method')).toBe('pm_saved_1')
    expect(intent.body.get('confirm')).toBeNull()
    const order = stripeCalls.map((call) => call.href)
    const attachAt = order.findIndex((href) => href.endsWith('/invoices/in_first/attach_payment'))
    const confirmAt = order.findIndex((href) => href.endsWith('/payment_intents/pi_surcharge/confirm'))
    expect(attachAt).toBeGreaterThan(-1)
    expect(confirmAt).toBeGreaterThan(attachAt)
    // Stripe's own invoice intent is never confirmed.
    expect(posted(/\/payment_intents\/pi_invoice\/confirm$/)).toHaveLength(0)
    expect(await response.json()).not.toHaveProperty('declined')
  })

  it('hands a 3-D Secure challenge on our intent to the page', async () => {
    firstIntentStatus = 'requires_confirmation'
    surchargeConfirm = 'requires_action'
    const body = await (await post(loadCheckout(), {})).json()
    expect(body.requiresAction).toBe(true)
    expect(body.paymentClientSecret).toBe('pi_surcharge_secret')
  })

  it('reports a decline and cancels our intent', async () => {
    firstIntentStatus = 'requires_confirmation'
    surchargeConfirm = 'declined'
    const body = await (await post(loadCheckout(), {})).json()
    expect(body.declined).toBe(true)
    expect(posted(/\/payment_intents\/pi_surcharge\/cancel$/)).toHaveLength(1)
  })

  it('confirms the invoice intent as before when there is no fee', async () => {
    firstIntentStatus = 'requires_confirmation'
    funding = 'debit'
    await post(loadCheckout(), {})
    expect(posted(/\/v1\/payment_intents$/)).toHaveLength(0)
    expect(posted(/\/payment_intents\/pi_invoice\/confirm$/)).toHaveLength(1)
  })
})

export {}
