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
 * A retry after a declined card pays the invoice the first attempt made.
 *
 * ## What was wrong
 *
 * `payment_behavior: default_incomplete` finalizes the first invoice when the
 * subscription is created, before any card is charged, and Stripe Tax bills
 * its fee on every finalized invoice, paid or not. When the saved card was
 * declined, the Billing page asked for another card, and the next click ran
 * the checkout route again: a SECOND subscription and a second finalized
 * invoice. In production the tax fee was paid on both, and the first
 * subscription sat `incomplete` until Stripe expired it 23 hours later.
 *
 * ## What is asserted
 *
 * Against a Stripe double that keeps what it created: the retry makes no
 * second subscription and confirms the existing invoice with the card on file
 * now; a retry that changed what it buys cancels the leftover and creates the
 * new purchase; a leftover still being paid is never doubled.
 */

export {}

const mockVerifyIdToken = jest.fn()
const mockOrgGet = jest.fn()
const mockReadOrgBilling = jest.fn()

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      auth: () => ({
        verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args),
      }),
      firestore: () => ({
        collection: () => ({ doc: () => ({ get: () => mockOrgGet() }) }),
      }),
    }),
  },
  isImpersonationSession: () => false,
  emailUnverifiedResponse: () =>
    Response.json({ error: 'Verify your email' }, { status: 403 }),
  featureLockdownRefusal: async () => null,
  memberHasOrgPermission: async () => true,
  readOrgBilling: (...args: unknown[]) => mockReadOrgBilling(...args),
  resolveOrgMembership: async () => ({ orgId: 'org-1', member: { id: 'm-1' } }),
  isServerReleaseFlagOnForOrg: async () => false,
}))

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  claimAttempt: jest.requireActual('@aglyn/aglyn/app-utils/api-idempotency')
    .claimAttempt,
  isOrgSubscriptionLive: jest.requireActual(
    '@aglyn/aglyn/app-utils/org-billing-doc',
  ).isOrgSubscriptionLive,
  buildRoute: () => '/acme/manage/billing',
  Route: { MANAGE_BILLING: 'MANAGE_BILLING' },
  isCustomPricedPlan: (plan: string) => plan === 'enterprise',
  isReleaseFlagOn: () => false,
  pluginRequestFromWeb: async (request: Request) => ({
    method: request.method,
    body: await request.json(),
    headers: {
      authorization: request.headers.get('authorization') ?? undefined,
      origin: 'https://app.aglyn.com',
      host: 'app.aglyn.com',
    },
  }),
  SELF_SERVE_PLANS: ['free', 'starter', 'pro'],
  PLAN_PRICING: {},
  POS_REGISTER_ADDON_MONTHLY_USD: 89,
  EVENT_CALENDAR_ADDON_MONTHLY_USD: 9,
}))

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
const STRIPE_ENV = {
  STRIPE_SECRET_KEY: 'sk_test_fake',
  STRIPE_PRICE_STARTER: 'price_starter_monthly',
  STRIPE_PRICE_STARTER_YEARLY: 'price_starter_yearly',
}

interface FakeSubscription {
  id: string
  status: string
  metadata: Record<string, string>
  latest_invoice: {
    id: string
    status: string
    subtotal: number
    tax: number
    total: number
    currency: string
    automatic_tax: { status: string }
    payment_intent: { id: string; status: string; client_secret: string }
  }
}

/**
 * A Stripe double with memory. It creates `incomplete` subscriptions whose
 * intent waits for a confirm, lists them back, cancels them, and answers each
 * confirm by the payment method it was confirmed with.
 */
class FakeStripe {
  subscriptions: FakeSubscription[] = []
  /** Every call, in order: `list`, `create`, `cancel <id>`, `confirm <pi>`. */
  log: string[] = []
  /** The `payment_method` each confirm carried (absent → null). */
  confirmMethods: Array<string | null> = []
  /** The saved card the customer has on file now. */
  defaultPaymentMethod = 'pm_declined'
  /** The cards the issuer declines. */
  declined = new Set(['pm_declined'])
  /** When set, the lookup is refused. */
  listFails = false

  install() {
    global.fetch = jest.fn(async (url: unknown, init: any) => {
      const href = String(url)
      const method = String(init?.method ?? 'GET')
      const answer = (body: unknown, ok = true) => ({ ok, json: async () => body })
      if (/\/customers\//.test(href)) {
        return answer({
          invoice_settings: { default_payment_method: this.defaultPaymentMethod },
          address: { country: 'US' },
        })
      }
      if (/\/v1\/subscriptions\?/.test(href)) {
        this.log.push('list')
        if (this.listFails) return answer({ error: { code: 'api_error' } }, false)
        const status = new URL(href).searchParams.get('status')
        return answer({
          data: this.subscriptions.filter((sub) => !status || sub.status === status),
        })
      }
      const cancel = href.match(/\/v1\/subscriptions\/([^/?]+)$/)
      if (cancel && method === 'DELETE') {
        this.log.push(`cancel ${cancel[1]}`)
        const sub = this.subscriptions.find((s) => s.id === cancel[1])
        if (sub) sub.status = 'canceled'
        return answer({ id: cancel[1], status: 'canceled' })
      }
      const confirm = href.match(/\/v1\/payment_intents\/([^/]+)\/confirm$/)
      if (confirm) {
        this.log.push(`confirm ${confirm[1]}`)
        const params = new URLSearchParams(String(init?.body ?? ''))
        const sub = this.subscriptions.find(
          (s) => s.latest_invoice.payment_intent.id === confirm[1],
        )
        const paidWith = params.get('payment_method') ?? this.defaultPaymentMethod
        this.confirmMethods.push(params.get('payment_method'))
        const status = this.declined.has(paidWith) ? 'requires_payment_method' : 'succeeded'
        if (sub) {
          sub.latest_invoice.payment_intent.status = status
          if (status === 'succeeded') {
            sub.status = 'active'
            sub.latest_invoice.status = 'paid'
          }
        }
        return answer({ id: confirm[1], status, client_secret: `${confirm[1]}_secret` })
      }
      if (/\/v1\/subscriptions$/.test(href) && method === 'POST') {
        this.log.push('create')
        const params = new URLSearchParams(String(init?.body ?? ''))
        const n = this.subscriptions.length + 1
        const metadata: Record<string, string> = {}
        for (const [key, value] of params.entries()) {
          const m = key.match(/^metadata\[(.+)\]$/)
          if (m) metadata[m[1]] = value
        }
        const sub: FakeSubscription = {
          id: `sub_${n}`,
          status: 'incomplete',
          metadata,
          latest_invoice: {
            id: `in_${n}`,
            status: 'open',
            subtotal: 2500,
            tax: 165,
            total: 2665,
            currency: 'usd',
            automatic_tax: { status: 'complete' },
            payment_intent: {
              id: `pi_${n}`,
              status: 'requires_confirmation',
              client_secret: `pi_${n}_secret`,
            },
          },
        }
        this.subscriptions.push(sub)
        return answer(JSON.parse(JSON.stringify(sub)))
      }
      throw new Error(`unexpected Stripe call: ${method} ${href}`)
    }) as never
  }
}

let stripe: FakeStripe

function loadCheckout() {
  jest.resetModules()
  process.env = { ...CLEAN_ENV, ...STRIPE_ENV } as NodeJS.ProcessEnv
  return require('../app/api/billing/checkout/route').POST as (
    request: Request,
  ) => Promise<Response>
}

function subscribe(
  post: (request: Request) => Promise<Response>,
  body: Record<string, unknown> = { plan: 'starter', interval: 'month', orgId: 'org-1' },
) {
  return post(
    new Request('https://app.aglyn.com/api/billing/checkout', {
      method: 'POST',
      headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}

beforeEach(() => {
  mockVerifyIdToken.mockResolvedValue({
    uid: 'u-1',
    email: 'owner@example.com',
    email_verified: true,
  })
  mockOrgGet.mockResolvedValue({ get: () => 'acme' })
  // Never `active`: the webhook mirrors nothing while the subscription is
  // incomplete, which is exactly why the duplicate guard let the retry in.
  mockReadOrgBilling.mockResolvedValue({ stripeCustomerId: 'cus_test_1' })
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  stripe = new FakeStripe()
  stripe.install()
})

afterEach(() => {
  process.env = ORIGINAL_ENV
  jest.restoreAllMocks()
})

describe('a retry after a declined card', () => {
  it('pays the first invoice with the new card instead of creating a second subscription', async () => {
    const post = loadCheckout()
    const first = await (await subscribe(post)).json()
    expect(first.declined).toBe(true)

    // The page asks for another card; the customer adds one.
    stripe.defaultPaymentMethod = 'pm_new_card'
    const response = await subscribe(post)
    expect(response.status).toBe(200)
    const second = await response.json()
    expect(second.declined).toBeUndefined()
    expect(second.requiresAction).toBeUndefined()

    // THE DEFECT: two creates, two finalized invoices.
    expect(stripe.log.filter((call) => call === 'create')).toHaveLength(1)
    expect(stripe.log).toEqual(['list', 'create', 'confirm pi_1', 'list', 'confirm pi_1'])
    // Confirmed with the card on file NOW, not the declined one the intent held.
    expect(stripe.confirmMethods).toEqual([null, 'pm_new_card'])
    expect(stripe.subscriptions.map((s) => s.status)).toEqual(['active'])
    expect(second.invoice).toMatchObject({ totalCents: 2665 })
  })

  it('declined again on the same card still makes no second subscription', async () => {
    const post = loadCheckout()
    await subscribe(post)
    const again = await (await subscribe(post)).json()
    expect(again.declined).toBe(true)
    expect(stripe.log.filter((call) => call === 'create')).toHaveLength(1)
  })

  it('a retry that buys something else cancels the leftover, then creates the new purchase', async () => {
    const post = loadCheckout()
    await subscribe(post)
    stripe.defaultPaymentMethod = 'pm_new_card'
    const response = await subscribe(post, { plan: 'starter', interval: 'year', orgId: 'org-1' })
    expect(response.status).toBe(200)
    expect(stripe.log).toEqual([
      'list',
      'create',
      'confirm pi_1',
      'list',
      'cancel sub_1',
      'create',
      'confirm pi_2',
    ])
    expect(stripe.subscriptions.map((s) => s.status)).toEqual(['canceled', 'active'])
  })

  it('a leftover from before the fingerprint is cancelled, never reused', async () => {
    const post = loadCheckout()
    await subscribe(post)
    // Made before subscriptions carried the stamp.
    delete stripe.subscriptions[0].metadata['checkout_fingerprint']
    stripe.defaultPaymentMethod = 'pm_new_card'
    await subscribe(post)
    expect(stripe.log.slice(3)).toEqual(['list', 'cancel sub_1', 'create', 'confirm pi_2'])
  })

  it('a leftover whose payment is still processing is never doubled', async () => {
    const post = loadCheckout()
    await subscribe(post)
    stripe.subscriptions[0].latest_invoice.payment_intent.status = 'processing'
    const response = await subscribe(post, { plan: 'starter', interval: 'year', orgId: 'org-1' })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ code: 'payment_processing' })
    expect(stripe.log.slice(3)).toEqual(['list'])
  })

  it('CONTROL — a lookup Stripe refuses still lets the purchase through, as before', async () => {
    stripe.listFails = true
    stripe.defaultPaymentMethod = 'pm_new_card'
    const post = loadCheckout()
    const response = await subscribe(post)
    expect(response.status).toBe(200)
    expect(stripe.log).toEqual(['list', 'create', 'confirm pi_1'])
  })

  it('stamps every new subscription with what it sells', async () => {
    const post = loadCheckout()
    await subscribe(post)
    expect(stripe.subscriptions[0].metadata['checkout_fingerprint']).toMatch(/^[0-9a-f]{32}$/)
  })
})
