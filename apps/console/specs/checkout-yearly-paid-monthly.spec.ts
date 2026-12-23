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
 * SUBSCRIBING TO A YEARLY PLAN PAID MONTHLY (AGL-4286).
 *
 * The checkout for the third way to pay: the yearly rate, charged monthly,
 * on a 12-month commitment. Pinned here:
 *
 * - it buys the `*_YEARLY_MONTHLY` base price, with the MONTHLY metered
 *   price beside it (Stripe refuses mixed intervals on one subscription);
 * - nothing is created until the customer has agreed to the commitment, and
 *   what they agreed to is recorded on the subscription;
 * - it is sold only where the option is released to the workspace;
 * - a deploy that has not minted the price says so instead of selling the
 *   plain monthly or yearly one under the same name.
 *
 * No live Stripe call happens in this file: `fetch` is mocked and the
 * captured request body is the assertion surface.
 */

export {}

const mockVerifyIdToken = jest.fn()
const mockOrgGet = jest.fn()
const mockFlagOn = jest.fn()

/**
 * The attempt-claim store (AGL-1697), modelled rather than stubbed.
 *
 * This suite used to drive a request with NO `Idempotency-Key`, which let it
 * skip the store entirely — `claimAttempt` short-circuits on a missing key.
 * The real Billing page has never sent that request: it mints a key per
 * attempt and sends it on every checkout. AGL-2163 made the keyless path
 * `console.warn` that it is an unprotected money call, and the blanket
 * `expect(warnings).toHaveLength(0)` below — there to catch a MISSING metered
 * item — caught the spec's own unfaithful request instead.
 *
 * So the fixture now sends the key the client sends, and the double models
 * the one Firestore behaviour the claim is built on: `create()` REJECTS on an
 * existing document, which is the whole dedupe primitive. A double that
 * resolved instead would fabricate a green for a route that double-charges.
 */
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
      firestore: () => ({
        collection: (name: string) =>
          name === 'apiIdempotency'
            ? { doc: (id: string) => mockAttemptDocRef(id) }
            : { doc: () => ({ get: () => mockOrgGet() }) },
      }),
    }),
  },
  isImpersonationSession: () => false,
  emailUnverifiedResponse: () =>
    Response.json({ error: 'Verify your email' }, { status: 403 }),
  // Inert: this suite tests metered-price wiring; the checkout feature gate
  // (AGL-1510) has its own specs.
  featureLockdownRefusal: async () => null,
  memberHasOrgPermission: async () => true,
  readOrgBilling: async () => mockOrgBilling,
  resolveOrgMembership: async () => ({ orgId: 'org-1', member: { id: 'm-1' } }),
  // The checkout route resolves `release_native_checkout` through the ORG-AWARE
  // gate (AGL-2486), so this is the seam, not `getServerReleaseFlagValues`.
  // False keeps every case in these suites on the hosted redirect, which is
  // the shape they assert.
  isServerReleaseFlagOnForOrg: (...args: unknown[]) => mockFlagOn(...args),
}))

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  // The REAL claim helper (AGL-1697), against the modelled store above — a
  // stub would leave this suite asserting on its own mock while the route's
  // real answer drifted.
  claimAttempt: jest.requireActual('@aglyn/aglyn/app-utils/api-idempotency')
    .claimAttempt,
  // The REAL predicate, not a re-typed triple (AGL-1715). A hand-written mock
  // of a single-source list is the drift this guard exists to prevent: the
  // spec would keep passing while the route's real answer changed.
  isOrgSubscriptionLive: jest.requireActual('@aglyn/aglyn/app-utils/org-billing-doc')
    .isOrgSubscriptionLive,
  isLiveSubscriptionStatus: jest.requireActual('@aglyn/aglyn/app-utils/org-billing-doc')
    .isLiveSubscriptionStatus,
  buildRoute: () => '/acme/manage/billing',
  Route: { MANAGE_BILLING: 'MANAGE_BILLING' },
  isCustomPricedPlan: (plan: string) => plan === 'enterprise',
  isReleaseFlagOn: () => false,
  // The REAL adapter. The hand-written version this replaces forwarded three
  // headers by name, which made it a CLOSED WORLD: the route reads
  // `headers['idempotency-key']`, the adapter silently dropped it, and the
  // route saw every checkout as keyless no matter what the client sent — so
  // the suite could not have told an unprotected money call from a protected
  // one. `origin`/`host` are layered UNDER the real headers because the
  // platform adds them and a bare Web `Request` cannot carry them; everything
  // the fixture actually sets wins.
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
  // Read by utils/server/billing-addons, which checkout now imports for the
  // metered price. The plan ladder is the real one so `PAID_PLANS` derives
  // the same set it does in production.
  SELF_SERVE_PLANS: [
    'free',
    'starter',
    'pro',
    'business',
    'scale',
    'advanced',
    'agency',
  ],
  PLAN_PRICING: {},
  POS_REGISTER_ADDON_MONTHLY_USD: 89,
  EVENT_CALENDAR_ADDON_MONTHLY_USD: 9,
}))

/** Env without a trace of the developer's own Stripe config (`nx test` leaks the root env). */
const CLEAN_ENV = (() => {
  const clean = { ...process.env }
  for (const key of Object.keys(clean)) {
    if (key.startsWith('STRIPE_') || key.startsWith('NEXT_PUBLIC_STRIPE_')) {
      delete clean[key]
    }
  }
  return clean
})()

const ORIGINAL_ENV = process.env

const PLAN_PRICES = {
  STRIPE_SECRET_KEY: 'sk_test_fake',
  STRIPE_PRICE_STARTER: 'price_starter_monthly',
  STRIPE_PRICE_STARTER_YEARLY: 'price_starter_yearly',
  STRIPE_PRICE_STARTER_YEARLY_MONTHLY: 'price_starter_yearly_monthly',
  STRIPE_PRICE_METERED: 'price_metered_usage',
  STRIPE_PRICE_METERED_YEARLY: 'price_metered_usage_yearly',
}

let capturedBody: URLSearchParams | null = null
/** Calls that would create or charge something. */
let stripeWrites = 0
let warnings: unknown[][] = []

/**
 * The route snapshots `PRICE_ENV` at module load, so env has to be in place
 * BEFORE the require — which is also why this is a require and not an import.
 */
/** The org's billing document as `readOrgBilling` answers it. */
let mockOrgBilling: Record<string, unknown> = { stripeCustomerId: 'cus_test_1' }
beforeEach(() => {
  mockOrgBilling = { stripeCustomerId: 'cus_test_1' }
})

function loadCheckout(env: Record<string, string> = {}) {
  jest.resetModules()
  process.env = { ...CLEAN_ENV, ...PLAN_PRICES, ...env } as NodeJS.ProcessEnv
  return require('../app/api/billing/checkout/route').POST as (
    request: Request,
  ) => Promise<Response>
}

/**
 * One key per call, because one call here IS one attempt — the same thing the
 * Billing page does when it mints a key and retires it as the attempt ends.
 * A key shared across calls would make the second one a REPLAY, and a replay
 * never reaches Stripe, so `capturedBody` would silently be the previous
 * request's body and every assertion below would be checking a stale capture.
 */
let attemptSeq = 0

function checkout(
  post: (request: Request) => Promise<Response>,
  interval: string,
  extra: Record<string, unknown> = {},
) {
  return post(
    new Request('https://app.aglyn.com/api/billing/checkout', {
      method: 'POST',
      headers: {
        authorization: 'Bearer tok',
        'content-type': 'application/json',
        'Idempotency-Key': `attempt-${++attemptSeq}`,
      },
      body: JSON.stringify({ plan: 'starter', interval, orgId: 'org-1', ...extra }),
    }),
  )
}

beforeEach(() => {
  capturedBody = null
  warnings = []
  mockAttemptDocs.clear()
  mockFlagOn.mockReset()
  mockFlagOn.mockImplementation(async (flag: string) => flag === 'release_yearly_paid_monthly')
  stripeWrites = 0
  mockVerifyIdToken.mockResolvedValue({ uid: 'u-1', email_verified: true })
  mockOrgGet.mockResolvedValue({ get: () => 'acme' })
  jest.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warnings.push(args)
  })
  global.fetch = jest.fn(async (url: unknown, init: any) => {
      const href = String(url)
      // The leftover-subscription lookup a retry makes first: nothing left over.
      if (/\/v1\/subscriptions\?/.test(href)) {
        return { ok: true, json: async () => ({ data: [] }) }
      }
      if (/\/customers\//.test(href)) {
        return {
          ok: true,
          json: async () => ({
            invoice_settings: { default_payment_method: 'pm_saved_1' },
            address: { country: 'US' },
          }),
        }
      }
    capturedBody = new URLSearchParams(String(init?.body ?? ''))
    stripeWrites += 1
    return {
      ok: true,
      json: async () => ({
        id: 'sub_1',
        status: 'active',
        latest_invoice: {
          subtotal: 2500,
          tax: 165,
          total: 2665,
          currency: 'usd',
          automatic_tax: { status: 'complete' },
          payment_intent: { status: 'succeeded', client_secret: 'pi_secret' },
        },
      }),
    }
  }) as never
})

afterEach(() => {
  process.env = ORIGINAL_ENV
  jest.restoreAllMocks()
})

describe('subscribing to a yearly plan paid monthly', () => {
  it('buys the yearly-rate price charged monthly, with the monthly metered price', async () => {
    const post = loadCheckout()
    const response = await checkout(post, 'yearMonthly', { commitmentAccepted: true })
    expect(response.status).toBe(200)
    expect(capturedBody?.get('items[0][price]')).toBe('price_starter_yearly_monthly')
    expect(capturedBody?.get('items[1][price]')).toBe('price_metered_usage')
    // Never the yearly metered price: one subscription, one interval.
    expect(String(capturedBody)).not.toContain('price_metered_usage_yearly')
    expect(warnings).toHaveLength(0)
  })

  it('records the commitment and who agreed to it on the subscription', async () => {
    const post = loadCheckout()
    await checkout(post, 'yearMonthly', { commitmentAccepted: true })
    expect(capturedBody?.get('metadata[billingTerm]')).toBe('yearMonthly')
    expect(capturedBody?.get('metadata[commitmentMonths]')).toBe('12')
    expect(capturedBody?.get('metadata[commitmentAcceptedBy]')).toBe('u-1')
    expect(capturedBody?.get('metadata[commitmentAcceptedAt]')).toMatch(/^\d{4}-\d\d-\d\dT/)
    expect(capturedBody?.get('metadata[commitmentTermsVersion]')).toBeTruthy()
  })

  it('reads the link spelling of the option too', async () => {
    const post = loadCheckout()
    const response = await checkout(post, 'year-monthly', { commitmentAccepted: true })
    expect(response.status).toBe(200)
    expect(capturedBody?.get('items[0][price]')).toBe('price_starter_yearly_monthly')
  })

  it('creates nothing until the customer has agreed to the commitment', async () => {
    const post = loadCheckout()
    const response = await checkout(post, 'yearMonthly')
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('commitment_not_accepted')
    expect(stripeWrites).toBe(0)
    // A truthy string is not agreement.
    const again = await checkout(post, 'yearMonthly', { commitmentAccepted: 'true' })
    expect(again.status).toBe(400)
    expect(stripeWrites).toBe(0)
  })

  it('is not sold where the option is not released', async () => {
    mockFlagOn.mockResolvedValue(false)
    const post = loadCheckout()
    const response = await checkout(post, 'yearMonthly', { commitmentAccepted: true })
    expect(response.status).toBe(404)
    expect(mockFlagOn).toHaveBeenCalledWith('release_yearly_paid_monthly', 'org-1')
    expect(stripeWrites).toBe(0)
  })

  it('is sold to staff acting for a workspace before it is released', async () => {
    mockFlagOn.mockResolvedValue(false)
    mockVerifyIdToken.mockResolvedValue({ uid: 'u-1', email_verified: true, staff: true })
    const post = loadCheckout()
    const response = await checkout(post, 'yearMonthly', { commitmentAccepted: true })
    expect(response.status).toBe(200)
  })

  it('says the price is not set up, and sells no other price in its place', async () => {
    const post = loadCheckout({ STRIPE_PRICE_STARTER_YEARLY_MONTHLY: '' })
    const response = await checkout(post, 'yearMonthly', { commitmentAccepted: true })
    expect(response.status).toBe(501)
    expect((await response.json()).code).toBe('commitment_price_unset')
    expect(stripeWrites).toBe(0)
  })

  it('CONTROL: monthly and yearly need no agreement and carry no commitment', async () => {
    const post = loadCheckout()
    for (const [interval, price] of [
      ['month', 'price_starter_monthly'],
      ['year', 'price_starter_yearly'],
    ] as const) {
      const response = await checkout(post, interval)
      expect(response.status).toBe(200)
      expect(capturedBody?.get('items[0][price]')).toBe(price)
      expect(capturedBody?.has('metadata[commitmentMonths]')).toBe(false)
      expect(capturedBody?.has('metadata[commitmentAcceptedAt]')).toBe(false)
    }
    // And neither consulted the option's release flag.
    expect(mockFlagOn).not.toHaveBeenCalledWith('release_yearly_paid_monthly', 'org-1')
  })
})

describe('after a commitment ended early for non-payment (AGL-4286)', () => {
  it('the workspace cannot start another one itself while that term is running', async () => {
    mockOrgBilling = {
  stripeCustomerId: 'cus_test_1',
  subscription: {
    status: 'canceled',
    commitmentDefault: {
      termEndsAt: new Date(Date.now() + 200 * 24 * 60 * 60 * 1000).toISOString(),
      endedAt: new Date().toISOString(),
      reason: 'payment_failed',
      paymentsLeft: 7,
    },
  },
}
    const post = loadCheckout()
    const response = await checkout(post, 'yearMonthly', { commitmentAccepted: true })
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('commitment_default_outstanding')
    expect(stripeWrites).toBe(0)
  })

  it('CONTROL: monthly is still sold to it', async () => {
    mockOrgBilling = {
  stripeCustomerId: 'cus_test_1',
  subscription: {
    status: 'canceled',
    commitmentDefault: {
      termEndsAt: new Date(Date.now() + 200 * 24 * 60 * 60 * 1000).toISOString(),
      endedAt: new Date().toISOString(),
      reason: 'payment_failed',
      paymentsLeft: 7,
    },
  },
}
    const post = loadCheckout()
    expect((await checkout(post, 'month')).status).toBe(200)
  })

  it('CONTROL: staff can set it up again, and it opens by itself once the term has passed', async () => {
    mockOrgBilling = {
  stripeCustomerId: 'cus_test_1',
  subscription: {
    status: 'canceled',
    commitmentDefault: {
      termEndsAt: new Date(Date.now() + 200 * 24 * 60 * 60 * 1000).toISOString(),
      endedAt: new Date().toISOString(),
      reason: 'payment_failed',
      paymentsLeft: 7,
    },
  },
}
    mockVerifyIdToken.mockResolvedValue({ uid: 'u-1', email_verified: true, staff: true })
    expect(
      (await checkout(loadCheckout(), 'yearMonthly', { commitmentAccepted: true })).status,
    ).toBe(200)

    mockVerifyIdToken.mockResolvedValue({ uid: 'u-1', email_verified: true })
    mockOrgBilling = {
      stripeCustomerId: 'cus_test_1',
      subscription: {
        status: 'canceled',
        commitmentDefault: { termEndsAt: new Date(Date.now() - 1000).toISOString() },
      },
    }
    expect(
      (await checkout(loadCheckout(), 'yearMonthly', { commitmentAccepted: true })).status,
    ).toBe(200)
  })
})
