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
 * A 12-month commitment that Stripe ends or shortens (AGL-4286).
 *
 * The console never ends a yearly plan paid monthly before its term. Stripe
 * still can: the installments fail until it gives up, a payment is disputed,
 * or a cancel is made in its portal or dashboard. This pins what the webhook
 * does then: record the default, tell an operator, and move a
 * cancel-at-period-end to the end of the term.
 *
 * NO STRIPE PATH IS EXERCISED: `global.fetch` is a jest mock.
 */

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

const BASE_ENV = {
  STRIPE_WEBHOOK_SECRET: 'whsec_fake',
  STRIPE_PRICE_PRO: 'price_pro_monthly',
  STRIPE_PRICE_PRO_YEARLY_MONTHLY: 'price_pro_ypm',
  STRIPE_SECRET_KEY: 'sk_test_fake',
}

/** Every patch `updateExisting` was handed for the org doc. */
const mockOrgPatches: Array<Record<string, unknown>> = []
/** Every `writeOrgBilling(orgId, payload)` the route made. */
const mockBillingWrites: Array<{ orgId: string; payload: any }> = []
/** Every `org.seatAddons.changed` event the route raised (AGL-2929, AGL-2939). */
const mockActivityRows: unknown[][] = []

const mockRaiseOperatorAlert = jest.fn(async (..._args: unknown[]) => ({ outcome: 'delivered' }))

jest.mock('../../../libs/tenant/data/admin/src/lib/server/organizations', () => ({
  __esModule: true,
  logOrgActivity: async (...args: unknown[]) => {
    mockActivityRows.push(args)
  },
  logHostActivity: async () => undefined,
}))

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

jest.mock('next/server', () => ({
  after: (work: () => unknown) => work(),
}))

jest.mock('@aglyn/aglyn/server', () => ({
  formatOperatorAlertAmount: jest.requireActual(
    '../../../libs/aglyn/src/lib/app-utils/operator-alerts',
  ).formatOperatorAlertAmount,
  __esModule: true,
  // The event the route raises (AGL-2939); the AI plugin's handler — proven
  // in its own spec — is what writes the row.
  runPluginEventHandlers: async (_event: string, payload: unknown) => {
    mockActivityRows.push([payload])
    return { handled: 1, failed: [] }
  },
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
  // The REAL plan model: a schedule refresh re-derives the target phase with
  // the same add-on ceilings the product sells.
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/plan-entitlements'),
  // Real, for the metered-backfill decision the Stripe-keyed cases reach.
  isLiveSubscriptionStatus: jest.requireActual(
    '@aglyn/aglyn/app-utils/org-billing-doc',
  ).isLiveSubscriptionStatus,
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
  notifyStaff: async () => undefined,
  sendGa4Purchase: async (): Promise<Ga4SendResult> => ({
    sent: true,
    synthesizedClientId: true,
  }),
  sendGa4Refund: async (): Promise<Ga4SendResult> => ({
    sent: true,
    synthesizedClientId: true,
  }),
  sendGa4SubscriptionCancelled: async (): Promise<Ga4SendResult> => ({
    sent: true,
    synthesizedClientId: true,
  }),
  logOrgActivity: async () => undefined,
  // Captured, not stubbed — the `seatAddons` it carries IS the subject.
  writeOrgBilling: async (orgId: string, payload: unknown) => {
    mockBillingWrites.push({ orgId, payload })
  },
  // Captured: the `plan` it is handed is what every console surface gates on.
  updateExisting: async (_ref: unknown, patch: Record<string, unknown>) => {
    mockOrgPatches.push(patch)
    return true
  },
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
    type = 'customer.subscription.updated',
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

const DAY = 24 * 60 * 60
const now = () => Math.floor(Date.now() / 1000)

/** A Pro subscription at the yearly price paid monthly, started `daysAgo`. */
function committed(daysAgo: number, extra: Record<string, unknown> = {}) {
  return {
    id: 'sub_ypm',
    object: 'subscription',
    customer: 'cus_ypm',
    status: 'active',
    start_date: now() - daysAgo * DAY,
    current_period_end: now() + 15 * DAY,
    metadata: { orgId: 'org-real', plan: 'pro' },
    items: {
      data: [
        {
          id: 'si_plan',
          price: { id: 'price_pro_ypm', recurring: { interval: 'month' } },
          quantity: 1,
        },
      ],
    },
    ...extra,
  }
}

let stripeWrites: Array<{ href: string; params: URLSearchParams }>

const alertsOf = (type: string) =>
  mockRaiseOperatorAlert.mock.calls.filter((call) => call[0] === type)
const auditActions = () =>
  [...docs.entries()]
    .filter(([path]) => path.startsWith('adminAudit/'))
    .map(([, row]) => row['action'])

describe('a 12-month commitment that Stripe ends or shortens (AGL-4286)', () => {
  beforeEach(() => {
    docs = new Map()
    docs.set('orgs/org-real', { name: 'Acme Ltd', slug: 'acme', plan: 'pro' })
    mockOrgPatches.length = 0
    mockBillingWrites.length = 0
    mockActivityRows.length = 0
    mockRaiseOperatorAlert.mockClear()
    stripeWrites = []
    global.fetch = jest.fn(async (url: unknown, init: any) => {
      if (String(init?.method) === 'POST') {
        stripeWrites.push({
          href: String(url),
          params: new URLSearchParams(String(init?.body ?? '')),
        })
      }
      return { ok: true, status: 200, json: async () => ({ data: [] }) }
    }) as never
  })

  afterEach(() => {
    process.env = ORIGINAL_ENV
    jest.restoreAllMocks()
  })

  const deleted = (subscription: Record<string, unknown>) =>
    signed(subscriptionEvent(subscription, { type: 'customer.subscription.deleted' }))

  it('ended for failed payments mid-term: the default is recorded and an operator is told', async () => {
    const post = loadWebhook()
    const response = await post(
      deleted(
        committed(100, {
          status: 'canceled',
          cancellation_details: { reason: 'payment_failed' },
        }),
      ),
    )
    expect(response.status).toBe(200)

    const mirrored = mockBillingWrites[0]?.payload?.subscription
    expect(mirrored?.status).toBe('canceled')
    expect(mirrored?.commitmentDefault?.reason).toBe('payment_failed')
    // Started 100 days ago: 3 installments paid, the 4th failed, 8 still to come.
    expect(mirrored?.commitmentDefault?.paymentsLeft).toBe(9)
    expect(Date.parse(mirrored?.commitmentDefault?.termEndsAt)).toBeGreaterThan(Date.now())

    const alerts = alertsOf('billing.commitmentEndedEarly')
    expect(alerts).toHaveLength(1)
    expect((alerts[0][1] as any).context).toMatchObject({
      orgId: 'org-real',
      orgName: 'Acme Ltd',
      plan: 'pro',
      reason: 'payment failed',
      paymentsLeft: '9',
    })
    expect(auditActions()).toContain('billing.commitmentEndedEarly')
  })

  it('ended by a person in Stripe mid-term: an operator is told, and it is not marked a default', async () => {
    const post = loadWebhook()
    await post(
      deleted(
        committed(100, {
          status: 'canceled',
          cancellation_details: { reason: 'cancellation_requested' },
        }),
      ),
    )
    expect(mockBillingWrites[0]?.payload?.subscription?.commitmentDefault).toBeUndefined()
    expect(alertsOf('billing.commitmentEndedEarly')).toHaveLength(1)
  })

  it('CONTROL: ending at the end of the term is an ordinary end', async () => {
    const post = loadWebhook()
    await post(
      deleted(
        committed(365, {
          status: 'canceled',
          current_period_end: now(),
          cancellation_details: { reason: 'cancellation_requested' },
        }),
      ),
    )
    expect(mockBillingWrites[0]?.payload?.subscription?.commitmentDefault).toBeUndefined()
    expect(alertsOf('billing.commitmentEndedEarly')).toHaveLength(0)
  })

  it('CONTROL: a monthly plan that fails out raises nothing about a commitment', async () => {
    const post = loadWebhook()
    await post(
      deleted({
        ...committed(100, {
          status: 'canceled',
          cancellation_details: { reason: 'payment_failed' },
        }),
        items: {
          data: [
            {
              id: 'si_plan',
              price: { id: 'price_pro_monthly', recurring: { interval: 'month' } },
              quantity: 1,
            },
          ],
        },
      }),
    )
    expect(mockBillingWrites[0]?.payload?.subscription?.commitmentDefault).toBeUndefined()
    expect(alertsOf('billing.commitmentEndedEarly')).toHaveLength(0)
  })

  it('a cancel-at-period-end set in Stripe is moved to the end of the term', async () => {
    const post = loadWebhook()
    const started = now() - 100 * DAY
    const response = await post(
      signed(subscriptionEvent(committed(100, { start_date: started, cancel_at_period_end: true }))),
    )
    expect(response.status).toBe(200)

    const writes = stripeWrites.filter((write) => write.href.endsWith('/subscriptions/sub_ypm'))
    expect(writes.map((write) => [...write.params.keys()])).toEqual([
      ['cancel_at_period_end'],
      ['cancel_at'],
    ])
    expect(writes[0].params.get('cancel_at_period_end')).toBe('false')
    const cancelAt = Number(writes[1].params.get('cancel_at'))
    // The first anniversary of the start, give or take a leap day.
    expect(cancelAt).toBeGreaterThanOrEqual(started + 365 * DAY)
    expect(cancelAt).toBeLessThanOrEqual(started + 366 * DAY)
    expect(alertsOf('billing.commitmentCancelMoved')).toHaveLength(1)
    expect(auditActions()).toContain('billing.commitmentCancelMoved')
  })

  it('CONTROL: the console\'s own dated cancel, and a last-month cancel, are left alone', async () => {
    const post = loadWebhook()
    await post(signed(subscriptionEvent(committed(100, { cancel_at: now() + 265 * DAY }))))
    await post(
      signed(
        subscriptionEvent(
          committed(350, { cancel_at_period_end: true, current_period_end: now() + 15 * DAY }),
        ),
      ),
    )
    expect(stripeWrites.filter((write) => write.href.endsWith('/subscriptions/sub_ypm'))).toEqual([])
    expect(alertsOf('billing.commitmentCancelMoved')).toHaveLength(0)
  })
})
