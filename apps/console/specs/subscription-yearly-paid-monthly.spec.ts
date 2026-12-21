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
 * A YEARLY PLAN PAID MONTHLY IS A 12-MONTH COMMITMENT (AGL-4286).
 *
 * The third way to pay for Starter and Pro: the yearly rate, charged each
 * month. What makes it a commitment is entirely in this route, so it is
 * pinned here:
 *
 * - cancelling inside the term sets Stripe's `cancel_at` to the term's end,
 *   never `cancel_at_period_end`: the plan stays on and keeps billing;
 * - in the term's last month a cancel is the ordinary period-end one;
 * - resuming clears whichever of the two fields holds the cancel;
 * - nobody enters a commitment without agreeing to it, and only where the
 *   option is released to the workspace;
 * - inside the term there is no step down and no move to plain monthly.
 *
 * No live Stripe call: `fetch` is mocked per endpoint, and the captured
 * request bodies plus the route's answer are the assertion surface.
 */

export {}

const mockVerifyIdToken = jest.fn()
const mockOrgGet = jest.fn()
const mockWriteOrgBilling = jest.fn()
const mockFlagOn = jest.fn()

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      auth: () => ({
        verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args),
      }),
      firestore: () => ({
        collection: () => ({
          doc: () => ({
            get: () => mockOrgGet(),
            collection: () => ({ doc: () => ({ create: async () => undefined }) }),
          }),
        }),
      }),
    }),
    firestore: { FieldValue: { serverTimestamp: () => 'now' } },
  },
  isImpersonationSession: () => false,
  emailUnverifiedResponse: () =>
    Response.json({ error: 'Verify your email' }, { status: 403 }),
  isServerReleaseFlagOnForOrg: (...args: unknown[]) => mockFlagOn(...args),
  memberHasOrgPermission: async () => true,
  readOrgBilling: async () => mockOrgBilling,
  resolveOrgMembership: async () => ({ orgId: 'org-1', member: { id: 'm-1' } }),
  writeOrgBilling: (...args: unknown[]) => mockWriteOrgBilling(...args),
}))

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  isLiveSubscriptionStatus: jest.requireActual('@aglyn/aglyn/app-utils/org-billing-doc')
    .isLiveSubscriptionStatus,
  buildRoute: () => '/acme/manage/billing',
  Route: { MANAGE_BILLING: 'MANAGE_BILLING' },
  isCustomPricedPlan: (plan: string) => plan === 'enterprise',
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
  STRIPE_PRICE_STARTER_YEARLY_MONTHLY: 'price_starter_yearly_monthly',
  STRIPE_PRICE_PRO: 'price_pro_monthly',
  STRIPE_PRICE_PRO_YEARLY: 'price_pro_yearly',
  STRIPE_PRICE_PRO_YEARLY_MONTHLY: 'price_pro_yearly_monthly',
  STRIPE_PRICE_METERED: 'price_metered_usage',
}

const seconds = (iso: string) => Math.round(new Date(iso).getTime() / 1000)

/** The term these cases live in: 18 January 2027 to 18 January 2028. */
const TERM_START = seconds('2027-01-18T15:00:00Z')
const TERM_END = seconds('2028-01-18T15:00:00Z')
/** Six months in: the period being paid for ends 18 August. */
const MID_TERM_NOW = new Date('2027-07-20T12:00:00Z')
const MID_TERM_PERIOD_END = seconds('2027-08-18T15:00:00Z')
/** The last month: the period ends when the term does. */
const LAST_MONTH_NOW = new Date('2027-12-20T12:00:00Z')

const METERED_ITEM = {
  id: 'si_metered',
  price: { id: 'price_metered_usage', recurring: { interval: 'month' } },
}

/** The live subscription Stripe lists; each case sets it. */
let live: Record<string, unknown>
let currentPlan: string
let stripeCalls: Array<{ href: string; method: string; body: string }>
let orgWrites: Array<Record<string, unknown>>

function subscriptionOn(
  priceId: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'sub_1',
    status: 'active',
    currency: 'usd',
    start_date: TERM_START,
    current_period_start: seconds('2027-07-18T15:00:00Z'),
    current_period_end: MID_TERM_PERIOD_END,
    automatic_tax: { enabled: true },
    collection_method: 'charge_automatically',
    cancel_at: null,
    cancel_at_period_end: false,
    metadata: {},
    items: {
      data: [
        { id: 'si_plan', price: { id: priceId, recurring: { interval: priceId.endsWith('_yearly') ? 'year' : 'month' } } },
        METERED_ITEM,
      ],
    },
    discounts: [],
    ...extra,
  }
}

/** A Pro workspace six months into its commitment. */
const committedPro = (extra: Record<string, unknown> = {}) =>
  subscriptionOn('price_pro_yearly_monthly', {
    metadata: { billingTerm: 'yearMonthly', commitmentStartedAt: String(TERM_START) },
    ...extra,
  })

/** The org's billing document as `readOrgBilling` answers it. */
let mockOrgBilling: Record<string, unknown> = { stripeCustomerId: 'cus_test_1' }
beforeEach(() => {
  mockOrgBilling = { stripeCustomerId: 'cus_test_1' }
})

function loadSubscription() {
  jest.resetModules()
  process.env = { ...CLEAN_ENV, ...STRIPE_ENV } as NodeJS.ProcessEnv
  return require('../app/api/billing/subscription/route').POST as (
    request: Request,
  ) => Promise<Response>
}

function call(
  post: (request: Request) => Promise<Response>,
  body: Record<string, unknown>,
) {
  return post(
    new Request('https://app.aglyn.com/api/billing/subscription', {
      method: 'POST',
      headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
      body: JSON.stringify({ orgId: 'org-1', ...body }),
    }),
  )
}

/** Every write to the subscription, bodies decoded, in order. */
function subscriptionPosts(): URLSearchParams[] {
  return stripeCalls
    .filter((c) => c.method === 'POST' && c.href.includes('/subscriptions/sub_1'))
    .map((c) => new URLSearchParams(c.body))
}

/** Every write that would change what the customer is on or owes. */
function changingCalls() {
  return stripeCalls.filter((c) => c.method === 'POST' || c.method === 'DELETE')
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
  jest.setSystemTime(MID_TERM_NOW)
  live = committedPro()
  currentPlan = 'pro'
  stripeCalls = []
  orgWrites = []
  mockFlagOn.mockReset()
  mockFlagOn.mockResolvedValue(true)
  mockVerifyIdToken.mockResolvedValue({ uid: 'u-1', email: 'owner@example.com', email_verified: true })
  mockOrgGet.mockImplementation(async () => ({
    exists: true,
    data: () => ({ plan: currentPlan }),
    get: (field: string) => (field === 'plan' ? currentPlan : 'acme'),
    ref: {
      id: 'org-1',
      set: async (value: Record<string, unknown>) => {
        orgWrites.push(value)
      },
    },
  }))
  mockWriteOrgBilling.mockReset()
  mockWriteOrgBilling.mockResolvedValue(undefined)
  global.fetch = jest.fn(async (url: unknown, init: any) => {
    const href = String(url)
    const method = String(init?.method ?? 'GET')
    stripeCalls.push({ href, method, body: String(init?.body ?? '') })
    let payload: unknown
    if (href.includes('/subscriptions?customer=')) {
      payload = { data: [live] }
    } else if (href.includes('/subscriptions/sub_1')) {
      const body = new URLSearchParams(String(init?.body ?? ''))
      // Stripe's own refusal, reproduced: the two cancel fields never travel
      // together.
      if (body.has('cancel_at') && body.get('cancel_at') && body.get('cancel_at_period_end') === 'true') {
        return {
          ok: false,
          json: async () => ({ error: { message: 'cancel_at and cancel_at_period_end are exclusive.' } }),
        }
      }
      const next: Record<string, unknown> = { ...live }
      if (body.has('cancel_at')) {
        next.cancel_at = body.get('cancel_at') ? Number(body.get('cancel_at')) : null
      }
      if (body.has('cancel_at_period_end')) {
        next.cancel_at_period_end = body.get('cancel_at_period_end') === 'true'
        if (next.cancel_at_period_end) next.cancel_at = live.current_period_end
        else next.cancel_at = null
      }
      next.latest_invoice = {
        id: 'in_paid',
        status: 'paid',
        amount_due: 0,
        currency: 'usd',
        payment_intent: { status: 'succeeded' },
      }
      next.pending_update = null
      live = next
      payload = next
    } else if (href.includes('/invoices/upcoming')) {
      payload = {
        amount_due: 0,
        currency: 'usd',
        automatic_tax: { status: 'complete' },
        lines: { data: [] },
      }
    } else if (href.includes('/subscription_schedules')) {
      payload = { id: 'sub_sched_1', phases: [{ start_date: 1, end_date: 2, items: [] }] }
    } else {
      throw new Error(`unexpected fetch: ${method} ${href}`)
    }
    return { ok: true, json: async () => payload }
  }) as never
})

afterEach(() => {
  jest.useRealTimers()
  process.env = ORIGINAL_ENV
  jest.restoreAllMocks()
})

describe('cancelling a yearly plan paid monthly', () => {
  it('ends it at the end of the 12-month term, and it keeps billing until then', async () => {
    const post = loadSubscription()
    const response = await call(post, { action: 'cancel' })
    expect(response.status).toBe(200)
    const [write] = subscriptionPosts()
    expect(write.get('cancel_at')).toBe(String(TERM_END))
    // Never the period end: that would stop the payments five months early.
    expect(write.has('cancel_at_period_end')).toBe(false)
    const answer = await response.json()
    expect(answer.endsAt).toBe('2028-01-18T15:00:00.000Z')
    expect(answer.cancelAt).toBe('2028-01-18T15:00:00.000Z')
    expect(answer.currentPeriodEnd).toBe('2027-08-18T15:00:00.000Z')
    // The mirror says a cancel is pending and when the plan really stops.
    expect(mockWriteOrgBilling).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({
        subscription: expect.objectContaining({
          cancelAtPeriodEnd: true,
          cancelAt: '2028-01-18T15:00:00.000Z',
        }),
      }),
    )
  })

  it('is an ordinary period-end cancel in the term’s last month', async () => {
    jest.setSystemTime(LAST_MONTH_NOW)
    live = committedPro({
      current_period_start: seconds('2027-12-18T15:00:00Z'),
      current_period_end: TERM_END,
    })
    const post = loadSubscription()
    const response = await call(post, { action: 'cancel' })
    expect(response.status).toBe(200)
    const [write] = subscriptionPosts()
    expect(write.get('cancel_at_period_end')).toBe('true')
    expect(write.has('cancel_at')).toBe(false)
    expect((await response.json()).endsAt).toBe('2028-01-18T15:00:00.000Z')
  })

  it('counts the term from the subscription’s start when no start was stamped', async () => {
    live = subscriptionOn('price_pro_yearly_monthly')
    const post = loadSubscription()
    await call(post, { action: 'cancel' })
    expect(subscriptionPosts()[0].get('cancel_at')).toBe(String(TERM_END))
  })

  it('CONTROL: a plain monthly plan still cancels at the period end', async () => {
    live = subscriptionOn('price_pro_monthly')
    const post = loadSubscription()
    const response = await call(post, { action: 'cancel' })
    expect(response.status).toBe(200)
    const [write] = subscriptionPosts()
    expect(write.get('cancel_at_period_end')).toBe('true')
    expect(write.has('cancel_at')).toBe(false)
    expect((await response.json()).endsAt).toBe('2027-08-18T15:00:00.000Z')
  })

  it('resumes by clearing the term-end cancel, not the period-end flag', async () => {
    live = committedPro({ cancel_at: TERM_END })
    const post = loadSubscription()
    const response = await call(post, { action: 'resume' })
    expect(response.status).toBe(200)
    const [write] = subscriptionPosts()
    expect(write.has('cancel_at')).toBe(true)
    expect(write.get('cancel_at')).toBe('')
    expect(write.has('cancel_at_period_end')).toBe(false)
    const answer = await response.json()
    expect(answer.cancelAtPeriodEnd).toBe(false)
    expect(answer.cancelAt).toBeNull()
  })
})

describe('entering a commitment', () => {
  beforeEach(() => {
    live = subscriptionOn('price_pro_monthly')
  })

  it('is refused until the customer has agreed to it', async () => {
    const post = loadSubscription()
    const response = await call(post, { action: 'switch', plan: 'pro', interval: 'yearMonthly' })
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('commitment_not_accepted')
    expect(changingCalls()).toEqual([])
  })

  it('is not offered where the option is not released', async () => {
    mockFlagOn.mockResolvedValue(false)
    const post = loadSubscription()
    const response = await call(post, {
      action: 'switch',
      plan: 'pro',
      interval: 'yearMonthly',
      commitmentAccepted: true,
    })
    expect(response.status).toBe(404)
    expect(mockFlagOn).toHaveBeenCalledWith('release_yearly_paid_monthly', 'org-1')
    expect(changingCalls()).toEqual([])
  })

  it('tells the confirm when the term would end, before anything is agreed', async () => {
    const post = loadSubscription()
    const response = await call(post, { action: 'preview', plan: 'pro', interval: 'yearMonthly' })
    expect(response.status).toBe(200)
    // Same monthly cadence, so the term starts with the period already paid
    // for and ends on a billing date a year on.
    expect((await response.json()).commitmentEndsAt).toBe('2028-07-18T15:00:00.000Z')
    expect(changingCalls()).toEqual([])
  })

  it('moves to the yearly-rate price and records who agreed, when, and to which wording', async () => {
    const post = loadSubscription()
    const response = await call(post, {
      action: 'switch',
      plan: 'pro',
      interval: 'yearMonthly',
      commitmentAccepted: true,
    })
    expect(response.status).toBe(200)
    const update = subscriptionPosts().find((body) => body.get('items[0][id]'))
    expect(update?.get('items[0][price]')).toBe('price_pro_yearly_monthly')
    expect(update?.get('metadata[billingTerm]')).toBe('yearMonthly')
    expect(update?.get('metadata[commitmentMonths]')).toBe('12')
    expect(update?.get('metadata[commitmentStartedAt]')).toBe(String(seconds('2027-07-18T15:00:00Z')))
    expect(update?.get('metadata[commitmentAcceptedBy]')).toBe('u-1')
    expect(update?.get('metadata[commitmentAcceptedAt]')).toMatch(/^2027-07-20T/)
    expect(update?.get('metadata[commitmentTermsVersion]')).toBeTruthy()
  })
})

describe('inside the term', () => {
  it('refuses a move to plain monthly', async () => {
    const post = loadSubscription()
    const response = await call(post, {
      action: 'switch',
      plan: 'pro',
      interval: 'month',
      leaveCommitment: true,
    })
    expect(response.status).toBe(409)
    const answer = await response.json()
    expect(answer.code).toBe('commitment_in_term')
    // The refusal names the date the customer can act on.
    expect(String(answer.error)).toMatch(/2028|January/)
    expect(changingCalls()).toEqual([])
  })

  it('refuses a step down to a smaller plan', async () => {
    const post = loadSubscription()
    const response = await call(post, { action: 'switch', plan: 'starter', interval: 'yearMonthly' })
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('commitment_in_term')
    expect(changingCalls()).toEqual([])
  })

  it('allows paying the rest of the way yearly, which is no smaller a commitment', async () => {
    const post = loadSubscription()
    const response = await call(post, { action: 'preview', plan: 'pro', interval: 'year' })
    expect(response.status).toBe(200)
  })

  it('allows an upgrade on the same term without asking to agree again', async () => {
    live = subscriptionOn('price_starter_yearly_monthly', {
      metadata: { billingTerm: 'yearMonthly', commitmentStartedAt: String(TERM_START) },
    })
    currentPlan = 'starter'
    const post = loadSubscription()
    const response = await call(post, { action: 'switch', plan: 'pro', interval: 'yearMonthly' })
    expect(response.status).toBe(200)
    const update = subscriptionPosts().find((body) => body.get('items[0][id]'))
    expect(update?.get('items[0][price]')).toBe('price_pro_yearly_monthly')
    // The term it is already in is left as it was agreed.
    expect(update?.has('metadata[commitmentStartedAt]')).toBe(false)
  })

  it('opens again in the term’s last month, at the period end like any other step down', async () => {
    jest.setSystemTime(LAST_MONTH_NOW)
    live = committedPro({
      current_period_start: seconds('2027-12-18T15:00:00Z'),
      current_period_end: TERM_END,
    })
    const post = loadSubscription()
    const response = await call(post, {
      action: 'preview',
      plan: 'pro',
      interval: 'month',
      leaveCommitment: true,
    })
    expect(response.status).toBe(200)
  })

  it('reads a bare "month" as the plan\u2019s own cadence, so an older app never leaves the rate', async () => {
    // Every native build shipped before this option echoes the mirrored
    // Stripe interval (`month`) on a plan change. That must upgrade the
    // commitment, never trade it for plain monthly.
    live = subscriptionOn('price_starter_yearly_monthly', {
      metadata: { billingTerm: 'yearMonthly', commitmentStartedAt: String(TERM_START) },
    })
    currentPlan = 'starter'
    const post = loadSubscription()
    const response = await call(post, { action: 'switch', plan: 'pro', interval: 'month' })
    expect(response.status).toBe(200)
    const update = subscriptionPosts().find((body) => body.get('items[0][id]'))
    expect(update?.get('items[0][price]')).toBe('price_pro_yearly_monthly')
  })
})

describe('after a commitment ended early for non-payment (AGL-4286)', () => {
  it('a switch onto the yearly price paid monthly is refused while that term is running', async () => {
    live = subscriptionOn('price_pro_monthly')
    mockOrgBilling = {
      stripeCustomerId: 'cus_test_1',
      subscription: {
        status: 'active',
        commitmentDefault: {
          termEndsAt: new Date(Date.now() + 200 * 24 * 60 * 60 * 1000).toISOString(),
        },
      },
    }
    const post = loadSubscription()
    const response = await call(post, {
      action: 'switch',
      plan: 'pro',
      interval: 'yearMonthly',
      commitmentAccepted: true,
    })
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('commitment_default_outstanding')
    expect(changingCalls()).toEqual([])
  })
})

describe('from a year already paid for (AGL-4286)', () => {
  const YEAR_START = seconds('2027-01-18T15:00:00Z')
  const YEAR_END = seconds('2028-01-18T15:00:00Z')
  const paidYear = (priceId = 'price_pro_yearly') =>
    subscriptionOn(priceId, { current_period_start: YEAR_START, current_period_end: YEAR_END })
  const schedulePosts = () =>
    stripeCalls
      .filter((c) => c.method === 'POST' && c.href.includes('/subscription_schedules/sub_sched_1'))
      .map((c) => new URLSearchParams(c.body))

  beforeEach(() => {
    live = paidYear()
  })

  it('quotes nothing due today and a term that starts when the paid year ends', async () => {
    const post = loadSubscription()
    const response = await call(post, { action: 'preview', plan: 'pro', interval: 'yearMonthly' })
    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.atPeriodEnd).toBe(true)
    // The same plan paid another way is not a move down.
    expect(payload.downgrade).toBe(false)
    expect(payload.amountDueCents).toBe(0)
    expect(payload.prorationCents).toBe(0)
    expect(payload.chargesNow).toBe(false)
    expect(payload.periodEnd).toBe('2028-01-18T15:00:00.000Z')
    // Twelve monthly payments counted from the end of the paid year.
    expect(payload.commitmentEndsAt).toBe('2029-01-18T15:00:00.000Z')
    expect(changingCalls()).toEqual([])
  })

  it('is refused until the customer has agreed to the commitment', async () => {
    const post = loadSubscription()
    const response = await call(post, { action: 'switch', plan: 'pro', interval: 'yearMonthly' })
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('commitment_not_accepted')
    expect(changingCalls()).toEqual([])
  })

  it('is scheduled for the period end: nothing is re-priced, credited or charged today', async () => {
    const post = loadSubscription()
    const response = await call(post, {
      action: 'switch',
      plan: 'pro',
      interval: 'yearMonthly',
      commitmentAccepted: true,
    })
    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.scheduled).toBe(true)
    expect(payload.effectiveAt).toBe('2028-01-18T15:00:00.000Z')
    // The subscription's own items are never touched today: an update there
    // is what would restart the period and hand the unused months back.
    expect(subscriptionPosts().some((body) => body.has('items[0][id]') || body.has('items[0][price]'))).toBe(false)
    const [phases] = schedulePosts()
    expect(phases.get('proration_behavior')).toBe('none')
    expect(phases.get('phases[1][items][0][price]')).toBe('price_pro_yearly_monthly')
    expect(phases.get('phases[1][metadata][plan]')).toBe('pro')
    expect(phases.get('phases[1][metadata][billingTerm]')).toBe('yearMonthly')
    // The term counts from the end of the paid year, not from today.
    expect(phases.get('phases[1][metadata][commitmentStartedAt]')).toBe(String(YEAR_END))
    expect(phases.get('phases[1][metadata][commitmentAcceptedBy]')).toBe('u-1')
    expect(phases.get('phases[1][metadata][actorAction]')).toBe('switch')
    expect(mockWriteOrgBilling).toHaveBeenCalledWith(
      'org-1',
      expect.objectContaining({
        subscription: expect.objectContaining({
          pendingDowngrade: expect.objectContaining({
            plan: 'pro',
            billingTerm: 'yearMonthly',
            effectiveAt: '2028-01-18T15:00:00.000Z',
          }),
        }),
      }),
    )
  })

  it('waits for the period end with a bigger plan picked too', async () => {
    live = paidYear('price_starter_yearly')
    currentPlan = 'starter'
    const post = loadSubscription()
    const response = await call(post, { action: 'preview', plan: 'pro', interval: 'yearMonthly' })
    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.atPeriodEnd).toBe(true)
    expect(payload.amountDueCents).toBe(0)
    expect(changingCalls()).toEqual([])
  })

  it('takes no code, because nothing is priced today', async () => {
    const post = loadSubscription()
    const response = await call(post, {
      action: 'preview',
      plan: 'pro',
      interval: 'yearMonthly',
      promotionCode: 'SAVE10',
    })
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('promotion_code_on_scheduled_change')
  })

  it('CONTROL: from month to month it still applies today', async () => {
    live = subscriptionOn('price_pro_monthly')
    const post = loadSubscription()
    const response = await call(post, { action: 'preview', plan: 'pro', interval: 'yearMonthly' })
    expect(response.status).toBe(200)
    expect((await response.json()).atPeriodEnd).toBeUndefined()
  })
})
