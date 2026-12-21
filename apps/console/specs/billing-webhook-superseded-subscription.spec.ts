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
 * A subscription that is not live never overwrites a workspace that pays on
 * another one.
 *
 * Seen in production 2026-12-05: a workspace owner's first checkout attempt left a
 * subscription `incomplete`, the retry 90 seconds later created a second
 * one and paid it in full. Stripe expired the first a day later, and its
 * event mirrored `plan: 'free'` over the paid Pro + Site Care workspace.
 */

// A module, not a script — the const declarations below would otherwise
// collide with the other console billing route specs' globals under `tsc`.
export {}

import { createHmac } from 'node:crypto'
import type { Ga4SendResult } from '@aglyn/tenant-data-admin'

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

/**
 * `STRIPE_PRICE_PRO_YEARLY` is set so `planFromPriceId` can name the plan
 * from the price when the metadata does not — the fallback case below.
 */
const BASE_ENV = {
  STRIPE_WEBHOOK_SECRET: 'whsec_fake',
  STRIPE_PRICE_PRO_YEARLY: 'price_pro_annual',
  // The guard lists the customer's subscriptions with the platform key.
  STRIPE_SECRET_KEY: 'sk_test_fake',
}

type CancelInput = {
  plan: string
  billingInterval?: string
  tenureDays?: number
  clientId?: string | null
  stripeCustomerId?: string | null
}

const mockCancellations: CancelInput[] = []
const mockUpdateExisting = jest.fn(async (..._args: unknown[]) => true)

let docs = new Map<string, Record<string, unknown>>()

function mockMakeFirestore() {
  const doc = (path: string) => ({
    id: path.split('/').pop(),
    create: async (data: Record<string, unknown>) => {
      if (docs.has(path)) throw new Error('ALREADY_EXISTS')
      docs.set(path, { ...data })
      return undefined
    },
    get: async () => ({
      exists: docs.has(path),
      id: path.split('/').pop(),
      ref: { id: path.split('/').pop() },
      data: () => docs.get(path),
      get: (field: string) => (docs.get(path) ?? {})[field],
    }),
    set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
      docs.set(path, options?.merge ? { ...docs.get(path), ...data } : { ...data })
      return undefined
    },
    update: async (data: Record<string, unknown>) => {
      if (!docs.has(path)) throw new Error(`5 NOT_FOUND: ${path}`)
      docs.set(path, { ...docs.get(path), ...data })
      return undefined
    },
    delete: async () => {
      docs.delete(path)
      return undefined
    },
  })
  return {
    collection: (name: string) => ({
      doc: (id: string) => doc(`${name}/${id}`),
      add: async (data: Record<string, unknown>) => {
        docs.set(`${name}/auto-${docs.size}`, { ...data })
        return { id: `auto-${docs.size}` }
      },
    }),
  }
}

/**
 * `after()` from `next/server` is how this route schedules post-response work
 * (AGL-2346), and outside a real request scope Next's own `after` throws — so
 * a direct handler invocation needs a double. This one records every scheduled
 * callback AND runs it inline, leaving every existing assertion (all of which
 * observe the effect) unchanged, while `mockAfterScheduled` becomes the
 * evidence that the work was SCHEDULED rather than fired and forgotten. Revert
 * the route to a bare `void promise` and this array stays empty.
 */
const mockAfterScheduled: Array<() => unknown> = []
const mockRaiseOperatorAlert = jest.fn(async (..._args: unknown[]) => ({ outcome: 'delivered' }))

jest.mock('next/server', () => ({
  after: (work: () => unknown) => {
    mockAfterScheduled.push(work)
    return work()
  },
}))

jest.mock('@aglyn/aglyn/server', () => ({
  formatOperatorAlertAmount: jest.requireActual(
    '../../../libs/aglyn/src/lib/app-utils/operator-alerts',
  ).formatOperatorAlertAmount,
  // The platform's billing events (AGL-3011). The webhook raises them once an
  // invoice or a dispute resolves to a workspace; what a plugin does with one
  // is proved in the plugin's own suite, so this only has to exist.
  runPluginEventHandlers: async () => ({ handled: 0, failed: [] }),
  __esModule: true,
  // The REAL classifier, ledger and write observer (AGL-1954), never stubs.
  // The route's "did this delivery do anything" verdict is the thing under
  // test in `billing-webhook-inert.spec.ts`, and a hand-written double here
  // would let this suite keep passing while the real rule changed under it.
  classifyDeliveryLag: jest.requireActual(
    '@aglyn/aglyn/app-utils/webhook-delivery',
  ).classifyDeliveryLag,
  classifyWebhookDelivery: jest.requireActual(
    '@aglyn/aglyn/app-utils/webhook-delivery',
  ).classifyWebhookDelivery,
  createWebhookEffectLedger: jest.requireActual(
    '@aglyn/aglyn/app-utils/webhook-delivery',
  ).createWebhookEffectLedger,
  observeWrites: jest.requireActual(
    '@aglyn/aglyn/app-utils/webhook-delivery',
  ).observeWrites,
  buildRoute: () => '/acme/manage/billing',
  Route: { MANAGE_BILLING: 'MANAGE_BILLING' },
  runBillingWebhookHandlers: async () => undefined,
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

jest.mock('@aglyn/tenant-data-admin', () => ({
  // The operator alert pipeline (AGL-3377): what the route raises, not how it is delivered.
  raiseOperatorAlert: (...args: unknown[]) => mockRaiseOperatorAlert(...args),
  __esModule: true,
  firebaseAdmin: {
    app: () => ({ firestore: () => mockMakeFirestore() }),
    firestore: {
      FieldValue: {
        delete: () => '__delete__',
        serverTimestamp: () => '__now__',
      },
    },
  },
  findOrgIdByStripeCustomer: async () => null,
  notifyOrgAdmins: async () => undefined,
  sendGa4Purchase: async (): Promise<Ga4SendResult> => ({
    sent: true,
    synthesizedClientId: true,
  }),
  sendGa4Refund: async (): Promise<Ga4SendResult> => ({
    sent: true,
    synthesizedClientId: true,
  }),
  // Captured, not stubbed — the input IS the subject of this file.
  sendGa4SubscriptionCancelled: async (
    input: CancelInput,
  ): Promise<Ga4SendResult> => {
    mockCancellations.push(input)
    return { sent: true, synthesizedClientId: !input.clientId }
  },
  // The subscription lifecycle entry (AGL-118). A no-op IS the contract: the
  // real one swallows its own failures and the route does not branch on it.
  // Named explicitly because this factory is a closed world — an absent
  // export is `undefined`, the route throws into its half-applied catch, and
  // the delivery reads as broken for a reason nothing here is testing.
  logOrgActivity: async () => undefined,
  writeOrgBilling: async () => undefined,
  // The live path settles the sale and may page staff; neither is this file's subject.
  settleSubscriptionStart: async () => ({}),
  notifyStaff: async () => undefined,
  updateExisting: (...args: unknown[]) => mockUpdateExisting(...args),
}))

jest.mock('../utils/server-plugin-loader', () => ({
  __esModule: true,
  serverPluginLoader: { ensureAll: async () => undefined },
}))

function signed(body: unknown, secret = 'whsec_fake') {
  const payload = JSON.stringify(body)
  const timestamp = Math.floor(Date.now() / 1000)
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.${payload}`)
    .digest('hex')
  return new Request('https://app.aglyn.com/api/billing/webhook', {
    method: 'POST',
    headers: {
      'stripe-signature': `t=${timestamp},v1=${signature}`,
      'content-type': 'application/json',
    },
    body: payload,
  })
}

function subscriptionEvent(
  subscription: Record<string, unknown>,
  {
    eventId = `evt_${Math.random().toString(36).slice(2)}`,
    type = 'customer.subscription.deleted',
  } = {},
) {
  return { id: eventId, type, data: { object: subscription } }
}

function loadWebhook() {
  jest.resetModules()
  process.env = { ...CLEAN_ENV, ...BASE_ENV } as NodeJS.ProcessEnv
  return require('../app/api/billing/webhook/route').POST as (
    request: Request,
  ) => Promise<Response>
}


const ORG = 'org-real'
const CUSTOMER = 'cus_own_1'

const PLAN_ITEMS = {
  data: [
    {
      id: 'si_plan',
      price: {
        id: 'price_pro_annual',
        recurring: { interval: 'year' },
        unit_amount: 58800,
      },
    },
  ],
}

const ABANDONED = {
  id: 'sub_abandoned',
  object: 'subscription',
  customer: CUSTOMER,
  status: 'incomplete_expired',
  created: 1_796_512_273,
  ended_at: 1_796_595_128,
  metadata: { orgId: ORG, plan: 'pro' },
  items: PLAN_ITEMS,
}

const PAID = {
  ...ABANDONED,
  id: 'sub_paid',
  status: 'active',
  ended_at: null,
}

function stripeLists(subscriptions: Array<Record<string, unknown>>) {
  global.fetch = jest.fn(async (url: string) => ({
    ok: true,
    json: async () =>
      String(url).includes('/v1/subscriptions?customer=')
        ? { object: 'list', data: subscriptions }
        : {},
  })) as never
}

function planWrites(): string[] {
  return mockUpdateExisting.mock.calls.map(
    (call) => String((call[1] as { plan?: string })?.plan),
  )
}

describe('a dead subscription never mirrors over a live one', () => {
  beforeEach(() => {
    docs = new Map()
    docs.set(`orgs/${ORG}`, { name: 'Acme Ltd', slug: 'acme', plan: 'pro' })
    mockCancellations.length = 0
    mockUpdateExisting.mockClear()
  })

  afterEach(() => {
    process.env = ORIGINAL_ENV
    jest.restoreAllMocks()
  })

  it.each([
    ['customer.subscription.deleted'],
    ['customer.subscription.updated'],
  ])('an expired checkout attempt (%s) leaves the paid plan alone', async (type) => {
    stripeLists([PAID, ABANDONED])
    const post = loadWebhook()
    const response = await post(signed(subscriptionEvent(ABANDONED, { type })))
    expect(response.status).toBe(200)
    expect(planWrites()).toEqual([])
    expect(mockCancellations).toHaveLength(0)
  })

  it('a sibling for ANOTHER workspace does not shield this one', async () => {
    stripeLists([{ ...PAID, metadata: { orgId: 'org-other', plan: 'pro' } }, ABANDONED])
    const post = loadWebhook()
    await post(signed(subscriptionEvent(ABANDONED)))
    expect(planWrites()).toEqual(['free'])
  })

  it('a real cancellation with no live sibling still lands as free', async () => {
    stripeLists([{ ...PAID, status: 'canceled' }])
    const post = loadWebhook()
    await post(signed(subscriptionEvent({ ...PAID, status: 'canceled' })))
    expect(planWrites()).toEqual(['free'])
  })

  it('an unreadable subscription list keeps the mirror as it was', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, json: async () => ({}) })) as never
    const post = loadWebhook()
    await post(signed(subscriptionEvent(ABANDONED)))
    expect(planWrites()).toEqual(['free'])
  })

  it('the live subscription itself always mirrors, without asking Stripe', async () => {
    stripeLists([PAID, ABANDONED])
    const post = loadWebhook()
    await post(
      signed(subscriptionEvent(PAID, { type: 'customer.subscription.updated' })),
    )
    expect(planWrites()).toEqual(['pro'])
    const listed = (global.fetch as jest.Mock).mock.calls.some((call) =>
      String(call[0]).includes('/v1/subscriptions?customer='),
    )
    expect(listed).toBe(false)
  })
})
