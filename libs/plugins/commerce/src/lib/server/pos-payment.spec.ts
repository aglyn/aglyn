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

/**
 * Every money path of a split-tender register sale (AGL-3607): the sum of the
 * tenders, the take that excludes the tip, idempotent retries, a reader from
 * another store refused, a webhook replay that does nothing, stock taken
 * once, the gift card that cannot be spent twice, and a void that hands
 * everything back. Stripe is a fake keyed by idempotency key, as Stripe is.
 */

import type { PluginApiRequest, PluginApiResponse } from '@aglyn/aglyn/server'
import { fakeDocs, resetFakeFirestore } from '../testing/fake-firestore'
import { registerPluginSmsMessaging } from '@aglyn/aglyn/plugin-manager/plugin-sms-messaging'
import { posCardProcessingCostCents } from './pos-stripe'
import { posOfflineCardOrderMoney } from './pos-offline-card-order'

const mockDecrement = jest.fn(async (options: any) => ({
  before: { variants: [] },
  after: { variants: [] },
  options,
}))
const mockContacts: any[] = []
const mockSaleCompleted: any[] = []

const mockNotified: any[] = []
const mockResent: any[] = []
const mockReceiptDoor: { next: any; resend: any } = { next: null, resend: null }
const mockRaised: any[] = []
// The store's selling account, read through this spec's fake Firestore.
jest.mock('@aglyn/tenant-data-admin/server/seller-payment-account', () =>
  jest.requireActual('../testing/fake-seller-payment-account'),
)
jest.mock('./order-notifications', () => ({
  notifyOrderBuyer: async (ref: any, event: string, options: any) => {
    mockNotified.push({ ref, event, options })
    if (mockReceiptDoor.next) {
      const next = mockReceiptDoor.next
      mockReceiptDoor.next = null
      return next
    }
    return {
      outcome: 'handled',
      channels: [{ channel: options?.email ? 'email' : 'sms', outcome: 'sent' }],
    }
  },
  sendOrderReceipt: async (ref: any, input: any) => {
    mockResent.push({ ref, channel: input.channel, to: input.to })
    if (mockReceiptDoor.resend) {
      const resend = mockReceiptDoor.resend
      mockReceiptDoor.resend = null
      return resend
    }
    return { outcome: 'sent', channel: input.channel }
  },
}))
jest.mock('./order-events', () => ({
  raiseOrderEvent: async (_event: unknown, payload: any) => {
    mockRaised.push(payload)
  },
}))
jest.mock('./reserve-stock', () => ({
  decrementVariantStock: (options: any) => mockDecrement(options),
}))
jest.mock('./low-stock', () => ({ alertLowStockCrossing: () => undefined }))
jest.mock('@aglyn/aglyn/plugin-manager/record-captured-contact', () => ({
  __esModule: true,
  default: async (request: any) => {
    mockContacts.push(request)
  },
}))
jest.mock('@aglyn/shared-util-email', () => ({
  isEmailConfigured: () => false,
  sendEmail: async () => undefined,
}))
jest.mock('@aglyn/tenant-runtime/org-permissions', () => ({
  // As the real resolver answers for a site (AGL-4047): nothing for someone
  // with no access to it, the site role's default otherwise.
  resolveOrgPermissions: async (uid: string, context: { hostId?: string }) => ({
    permissions: {
      managePos: jest
        .requireActual('../testing/site-register-permissions')
        .siteRegisterVerdict(
          jest.requireActual('../testing/fake-firestore').fakeDocs.get(`hosts/${context?.hostId}`)?.memberRoles,
          uid,
        ),
    },
  }),
}))
jest.mock('@aglyn/tenant-data-admin/server/payment-provider', () => ({
  merchantAccountIsReady: () => true,
}))
jest.mock('@aglyn/tenant-data-admin', () => {
  const fake = jest.requireActual('../testing/fake-firestore')
  return {
    firebaseAdmin: {
      app: () => ({
        auth: () => ({
          verifyIdToken: async (token: string) => ({ uid: token === 'other' ? 'stranger' : 'cashier-1' }),
        }),
        firestore: () => fake.fakeFirestore,
      }),
      firestore: { FieldValue: fake.fakeFieldValue },
    },
    consumeRateLimit: async () => ({ allowed: true }),
    getOrgForHost: async () => ({
      orgId: 'org-1',
      org: { id: 'org-1', plan: 'pro', subscriptionStatus: 'active', ownerUid: 'owner-1', slug: 'acme' },
    }),
    getPluginConfig: async () => ({ posTippingEnabled: true, posTipPercentages: '15,20,25' }),
    meterHostEmail: async () => undefined,
    renderHostEmailWithTokens: async () => null,
    hostSendingIdentity: async () => null,
  }
})

import { posPaymentHandler } from './pos-payment'
import {
  cancelPosOfflineCardIntent,
  capturePosOfflineCardIntent,
  handlePosStripeEvent,
  KEYED_CARD_NEEDS_AUTHENTICATION,
  POS_READER_ON_OTHER_ACCOUNT,
  posCaptureFeeCents,
  retrievePosOfflineCardIntent,
} from './pos-terminal'
import { posOfflineCardFeeCents } from './pos-stripe'
import { onPosSaleCompleted } from './pos-sale'

/*==========================================
 * A fake Stripe.
 *=========================================*/

interface StripeCall {
  method: string
  path: string
  key: string | null
  /** The `Stripe-Account` header: a direct-charge store's own account. */
  account: string | null
  params: URLSearchParams
}
const stripeCalls: StripeCall[] = []
const intents = new Map<string, any>()
const replays = new Map<string, any>()
let intentCounter = 0

function stripeAnswer(method: string, path: string, params: URLSearchParams): any {
  if (method === 'POST' && path === 'payment_intents') {
    const id = `pi_test_${++intentCounter}`
    const intent = {
      id,
      object: 'payment_intent',
      amount: Number(params.get('amount')),
      application_fee_amount: Number(params.get('application_fee_amount') ?? 0),
      capture_method: params.get('capture_method') ?? 'automatic',
      status: 'requires_payment_method',
      client_secret: `${id}_secret`,
      livemode: false,
      metadata: Object.fromEntries(
        [...params.entries()]
          .filter(([key]) => key.startsWith('metadata['))
          .map(([key, value]) => [key.slice(9, -1), value]),
      ),
    }
    intents.set(id, intent)
    return intent
  }
  const capture = /^payment_intents\/(pi_test_\d+)\/capture$/.exec(path)
  if (method === 'POST' && capture) {
    const intent = intents.get(capture[1])
    intent.status = 'succeeded'
    intent.application_fee_amount = Number(params.get('application_fee_amount') ?? 0)
    intent.latest_charge = { payment_method_details: { card_present: { brand: 'visa', last4: '4242' } } }
    return intent
  }
  const cancel = /^payment_intents\/(pi_test_\d+)\/cancel$/.exec(path)
  if (method === 'POST' && cancel) {
    const intent = intents.get(cancel[1])
    intent.status = 'canceled'
    return intent
  }
  const confirm = /^payment_intents\/(pi_test_\d+)\/confirm$/.exec(path)
  if (method === 'POST' && confirm) {
    // Test PaymentMethods by what they stand for: approved, declined, or asking for 3-D Secure.
    const intent = intents.get(confirm[1])
    const paymentMethod = String(params.get('payment_method'))
    if (paymentMethod === 'pm_cardDeclined') {
      intent.status = 'requires_payment_method'
      intent.last_payment_error = { message: 'Your card was declined.', code: 'card_declined' }
      return { ok: false, body: { error: { message: 'Your card was declined.', code: 'card_declined', payment_intent: intent } } }
    }
    if (paymentMethod === 'pm_card3dsRequired') {
      intent.status = 'requires_action'
      return intent
    }
    intent.status = 'succeeded'
    intent.payment_method = paymentMethod
    intent.latest_charge = { payment_method_details: { card: { brand: 'visa', last4: '4242' } } }
    return intent
  }
  const get = /^payment_intents\/(pi_test_\d+)$/.exec(path)
  if (method === 'GET' && get) return intents.get(get[1])
  if (method === 'POST' && /^terminal\/readers\/tmr_\w+\/process_payment_intent$/.test(path)) {
    return { id: path.split('/')[2], action: { status: 'in_progress' } }
  }
  if (method === 'GET' && /^terminal\/readers\/tmr_\w+$/.test(path)) {
    return { id: path.split('/')[2], status: 'online', action: null }
  }
  if (method === 'POST' && path === 'refunds') return { id: 're_1', status: 'succeeded' }
  // A PaymentMethod cloned onto a connected account gets an id of its own there.
  if (method === 'POST' && path === 'payment_methods') return { id: `${params.get('payment_method')}Clone` }
  if (method === 'POST' && path === 'checkout/sessions') {
    return { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1', livemode: false }
  }
  return {}
}

const fetchMock = jest.fn(async (url: any, init: any) => {
  const target = new URL(String(url))
  const path = target.pathname.replace(/^\/v1\//, '')
  const method = String(init?.method ?? 'GET')
  const params = new URLSearchParams(method === 'GET' ? target.search : String(init?.body ?? ''))
  const key = (init?.headers?.['Idempotency-Key'] as string | undefined) ?? null
  const account = (init?.headers?.['Stripe-Account'] as string | undefined) ?? null
  stripeCalls.push({ method, path, key, account, params })
  if (key && replays.has(key)) {
    return { ok: true, status: 200, json: async () => replays.get(key) }
  }
  const answer = stripeAnswer(method, path, params)
  // An answer shaped `{ ok: false, body }` is Stripe refusing the request (a decline is a 402).
  const refused = answer && answer.ok === false
  const body = refused ? answer.body : answer
  if (key) replays.set(key, body)
  return { ok: !refused, status: refused ? 402 : 200, json: async () => body }
})

/*==========================================
 * Harness.
 *=========================================*/

function response() {
  const result = { status: 0, body: undefined as any }
  const res = {
    status(code: number) {
      result.status = code
      return res
    },
    json(body: unknown) {
      result.body = body
    },
    send(body: unknown) {
      result.body = body
    },
    setHeader() {},
    redirect() {},
    end() {},
  } as unknown as PluginApiResponse
  return { res, result }
}

async function act(body: Record<string, unknown>, key?: string, token = 'staff') {
  const { res, result } = response()
  const req: PluginApiRequest = {
    method: 'POST',
    query: {},
    body: { hostId: 'host-1', orderId: 'sale-1', ...body },
    headers: {
      authorization: `Bearer ${token}`,
      host: 'console.example.com',
      ...(key ? { 'idempotency-key': key } : {}),
    },
    cookies: {},
    socket: {},
  }
  await posPaymentHandler(req, res)
  return result
}

const ORDER = 'hosts/host-1/orders/sale-1'

function seedSale(totalCents = 10_000, takeFeeCents = 200) {
  fakeDocs.set('hosts/host-1', { memberRoles: { 'cashier-1': 'admin' } })
  fakeDocs.set('hosts/host-1/registers/register-1', { name: 'Front' })
  fakeDocs.set('profiles/owner-1', { stripeAccountId: 'acct_merchant', stripeChargesEnabled: true })
  fakeDocs.set('hosts/host-1/terminalReaders/tmr_ours123', {
    label: 'Counter',
    stripeLocationId: 'tml_1',
    livemode: false,
    createdAtMs: 1,
  })
  fakeDocs.set('hosts/other-host/terminalReaders/tmr_theirs99', {
    label: 'Theirs',
    stripeLocationId: 'tml_2',
    livemode: false,
    createdAtMs: 1,
  })
  fakeDocs.set('hosts/host-1/products/coffee', {
    name: 'Coffee',
    variants: [{ id: 'default', priceUsd: 50, inventory: 9, options: {} }],
  })
  fakeDocs.set(ORDER, {
    number: 7,
    status: 'pending',
    channel: 'pos',
    registerId: 'register-1',
    lineItems: [{ productId: 'coffee', name: 'Coffee', quantity: 2, unitAmountCents: 5000 }],
    totals: {
      itemsCents: totalCents,
      shippingCents: 0,
      taxCents: 0,
      discountCents: 0,
      totalCents,
      feeCents: takeFeeCents,
    },
    posTakeFeeCents: takeFeeCents,
    posFeeOrgId: 'org-1',
    payments: [],
    timeline: [],
  })
}

function sale() {
  return fakeDocs.get(ORDER) as any
}

/** The org-month the invoiced part of a sale's take accrues to (AGL-2111). */
function accrual() {
  return fakeDocs.get(`orgs/org-1/offlineFees/${new Date().toISOString().slice(0, 7)}`) as any
}

beforeAll(() => {
  ;(global as any).fetch = fetchMock
  process.env.STRIPE_SECRET_KEY = 'sk_test_fake'
})

beforeEach(() => {
  resetFakeFirestore()
  stripeCalls.length = 0
  intents.clear()
  replays.clear()
  intentCounter = 0
  mockDecrement.mockClear()
  mockContacts.length = 0
  mockSaleCompleted.length = 0
  mockNotified.length = 0
  mockResent.length = 0
  mockReceiptDoor.next = null
  mockReceiptDoor.resend = null
  mockRaised.length = 0
  seedSale()
})

onPosSaleCompleted((event) => {
  mockSaleCompleted.push(event.orderId)
})

describe('split tender', () => {
  it('takes cash, a gift card and cash until the balance is zero, then completes once', async () => {
    fakeDocs.set('hosts/host-1/giftCards/GIFTCARD01', { balanceCents: 2500 })
    const first = await act({ action: 'cash', tenderedCents: 3000, amountCents: 3000 }, 'k1')
    expect(first.status).toBe(200)
    expect(first.body.sale).toMatchObject({ paidCents: 3000, dueCents: 7000 })
    const card = await act({ action: 'gift-card', code: 'giftcard01' }, 'k2')
    expect(card.body.sale).toMatchObject({ paidCents: 5500, dueCents: 4500 })
    expect(fakeDocs.get('hosts/host-1/giftCards/GIFTCARD01')?.balanceCents).toBe(0)
    const last = await act({ action: 'cash', tenderedCents: 5000 }, 'k3')
    expect(last.body.completed).toBe(true)
    expect(last.body.sale.payments.at(-1)).toMatchObject({ amountCents: 4500, changeCents: 500 })
    expect(sale().status).toBe('paid')
    // Cash and gift card carry no platform fee (AGL-4036): nothing is owed,
    // nothing goes on the invoice.
    expect(accrual()).toBeUndefined()
    expect(sale().totals.feeCents).toBe(0)
    expect(sale().feeCollection).toBeUndefined()
    expect(sale().payments.map((payment: any) => payment.takeFeeCents)).toEqual([0, 0, 0])
    expect(mockDecrement).toHaveBeenCalledTimes(1)
    expect(mockSaleCompleted).toEqual(['sale-1'])
  })

  it('replays a retried tender instead of taking the money twice', async () => {
    await act({ action: 'cash', tenderedCents: 2000 }, 'same')
    const again = await act({ action: 'cash', tenderedCents: 2000 }, 'same')
    expect(again.status).toBe(200)
    expect(sale().payments).toHaveLength(1)
    expect(again.body.sale.paidCents).toBe(2000)
  })

  it('refuses a tender with no idempotency key', async () => {
    expect((await act({ action: 'cash', tenderedCents: 2000 })).status).toBe(400)
  })

  it('refuses short cash and a tender bigger than the balance', async () => {
    expect((await act({ action: 'cash', tenderedCents: 500, amountCents: 1000 }, 'a')).body.error).toBe(
      'Cash received is short',
    )
    await act({ action: 'cash', tenderedCents: 9000 }, 'b')
    const over = await act({ action: 'card-keyed', amountCents: 2000 }, 'c')
    expect(over.status).toBe(409)
    expect(stripeCalls).toHaveLength(0)
  })
})

/*
 * NO PLATFORM FEE ON CASH OR GIFT CARD (AGL-4036). The seeded sale is $100.00
 * with a $2.00 take. Card parts keep their share, netted from their payout; a
 * room charge keeps its share, on the invoice; cash and gift-card parts owe
 * nothing.
 */
describe('the platform fee on a split sale (AGL-4036)', () => {
  it('gift card only: no fee and nothing accrued', async () => {
    fakeDocs.set('hosts/host-1/giftCards/GIFTCARD09', { balanceCents: 20_000 })
    const paid = await act({ action: 'gift-card', code: 'GIFTCARD09' }, 'g9')
    expect(paid.body.completed).toBe(true)
    expect(sale().payments[0]).toMatchObject({ method: 'gift_card', takeFeeCents: 0, feeCents: 0 })
    expect(sale().totals.feeCents).toBe(0)
    expect(sale().feeCollection).toBeUndefined()
    expect(accrual()).toBeUndefined()
  })

  it('room charge only: the whole take, accrued to the invoice', async () => {
    fakeDocs.set('hosts/host-1/reservations/stay-9', { status: 'checked-in' })
    const paid = await act({ action: 'folio', reservationId: 'stay-9' }, 'f9')
    expect(paid.body.completed).toBe(true)
    expect(sale().payments[0]).toMatchObject({ method: 'folio', takeFeeCents: 200 })
    expect(sale().totals.feeCents).toBe(200)
    expect(sale().feeCollection).toBe('invoice')
    expect(accrual()).toMatchObject({ feeCents: 200, orders: 1 })
  })

  it('room charge + cash: only the room-charge share is accrued', async () => {
    fakeDocs.set('hosts/host-1/reservations/stay-9', { status: 'checked-in' })
    await act({ action: 'folio', reservationId: 'stay-9', amountCents: 3000 }, 'f1')
    const paid = await act({ action: 'cash', tenderedCents: 7000 }, 'c1')
    expect(paid.body.completed).toBe(true)
    expect(sale().payments.map((payment: any) => [payment.method, payment.takeFeeCents])).toEqual([
      ['folio', 60],
      ['cash', 0],
    ])
    expect(sale().totals.feeCents).toBe(60)
    expect(sale().feeCollection).toBe('invoice')
    expect(accrual()).toMatchObject({ feeCents: 60, orders: 1 })
  })

  it('card + cash: the card carries its share in its own fee, and nothing is invoiced', async () => {
    const card = await act({ action: 'card-keyed', amountCents: 6000, paymentMethodId: 'pm_cardVisa1234' }, 'k1')
    expect(card.status).toBe(200)
    const create = stripeCalls.find((call) => call.path === 'payment_intents')!
    // 60% of the $2.00 take, plus Stripe's cost on the $60.00 charge.
    expect(Number(create.params.get('application_fee_amount'))).toBe(120 + posCardProcessingCostCents(6000))
    const paid = await act({ action: 'cash', tenderedCents: 4000 }, 'c1')
    expect(paid.body.completed).toBe(true)
    expect(sale().payments.map((payment: any) => [payment.method, payment.takeFeeCents])).toEqual([
      ['card_keyed', 120],
      ['cash', 0],
    ])
    expect(sale().totals.feeCents).toBe(120 + posCardProcessingCostCents(6000))
    expect(accrual()).toBeUndefined()
  })

  it('card + gift card: the card carries its share, and nothing is invoiced', async () => {
    fakeDocs.set('hosts/host-1/giftCards/GIFTCARD10', { balanceCents: 2500 })
    await act({ action: 'gift-card', code: 'GIFTCARD10' }, 'g1')
    const card = await act({ action: 'card-keyed', amountCents: 7500, paymentMethodId: 'pm_cardVisa1234' }, 'k1')
    expect(card.body.completed).toBe(true)
    const create = stripeCalls.find((call) => call.path === 'payment_intents')!
    expect(Number(create.params.get('application_fee_amount'))).toBe(150 + posCardProcessingCostCents(7500))
    expect(sale().payments.map((payment: any) => [payment.method, payment.takeFeeCents])).toEqual([
      ['gift_card', 0],
      ['card_keyed', 150],
    ])
    expect(sale().totals.feeCents).toBe(150 + posCardProcessingCostCents(7500))
    expect(accrual()).toBeUndefined()
  })

  it('a 0% plan owes nothing on a room charge either', async () => {
    seedSale(10_000, 0)
    fakeDocs.set('hosts/host-1/reservations/stay-9', { status: 'checked-in' })
    await act({ action: 'folio', reservationId: 'stay-9' }, 'f0')
    expect(sale().status).toBe('paid')
    expect(sale().totals.feeCents).toBe(0)
    expect(sale().feeCollection).toBeUndefined()
    expect(accrual()).toBeUndefined()
  })
})

/*
 * A CARD TAKEN OFFLINE THAT WAS DECLINED (AGL-4039), collected later at the
 * register. The offline sync records it unpaid, exactly as seeded here, with
 * the sale's take for the collection to read; the stock went with the
 * customer and was taken at sync, so completing it takes none.
 */
describe('a declined offline card, collected later at the register (AGL-4039)', () => {
  const seedDeclinedOffline = (withTake = true) => {
    seedSale()
    const totals = { itemsCents: 10_000, shippingCents: 0, taxCents: 0, discountCents: 0, feeCents: 0, totalCents: 10_000 }
    const money = posOfflineCardOrderMoney({
      settled: { kind: 'unpaid', flag: 'card-declined', intentId: 'pi_offline_9', message: 'Your card was declined.' },
      totals,
      planTakeCents: 200,
      soldAtMs: 1_000,
      nowMs: 2_000,
      cashierId: 'cashier-1',
      feeOrgId: 'org-1',
    })
    const withoutTake: Record<string, unknown> = { ...money.fields }
    delete withoutTake['posTakeFeeCents']
    delete withoutTake['posFeeOrgId']
    fakeDocs.set(ORDER, {
      number: 7,
      status: money.status,
      channel: 'pos',
      registerId: 'register-1',
      lineItems: [{ productId: 'coffee', name: 'Coffee', quantity: 2, unitAmountCents: 5000 }],
      totals: money.totals,
      payments: [money.payment],
      ...(withTake ? money.fields : withoutTake),
      offline: { saleKey: 'sale-1', soldAtMs: 1_000, syncedAtMs: 2_000, syncedBy: 'cashier-1', flags: ['card-declined'] },
      timeline: [],
    })
  }

  it('charges a card that collects it the sale’s take, and takes no stock twice', async () => {
    seedDeclinedOffline()
    const paid = await act({ action: 'card-keyed', amountCents: 10_000, paymentMethodId: 'pm_cardVisa1234' }, 'k-later')
    expect(paid.body.completed).toBe(true)
    const create = stripeCalls.find((call) => call.path === 'payment_intents')!
    expect(Number(create.params.get('application_fee_amount'))).toBe(200 + posCardProcessingCostCents(10_000))
    expect(sale().status).toBe('paid')
    expect(sale().totals.feeCents).toBe(200 + posCardProcessingCostCents(10_000))
    expect(sale().paymentIntentId).toBe(sale().payments[1].paymentIntentId)
    expect(mockDecrement).not.toHaveBeenCalled()
    expect(mockSaleCompleted).toEqual(['sale-1'])
  })

  it('accrues the take of a room charge that collects it to the invoice', async () => {
    seedDeclinedOffline()
    fakeDocs.set('hosts/host-1/reservations/stay-9', { status: 'checked-in' })
    const paid = await act({ action: 'folio', reservationId: 'stay-9' }, 'f-later')
    expect(paid.body.completed).toBe(true)
    expect(accrual()).toMatchObject({ feeCents: 200, orders: 1 })
    expect(mockDecrement).not.toHaveBeenCalled()
  })

  it('charged no take at all while the unpaid order carried none (the defect)', async () => {
    seedDeclinedOffline(false)
    await act({ action: 'card-keyed', amountCents: 10_000, paymentMethodId: 'pm_cardVisa1234' }, 'k-old')
    const create = stripeCalls.find((call) => call.path === 'payment_intents')!
    // No take, so the fee is what Stripe charges the platform for an online
    // card and its payout (AGL-4198): 2.9% + 30¢ and 0.25% + 25¢.
    expect(Number(create.params.get('application_fee_amount'))).toBe(290 + 30 + 25 + 25)
  })
})

describe('the register context (what the apps draw the till from)', () => {
  it('names the register rules beside the tip and receipt settings', async () => {
    const result = await act({ action: 'context' })
    expect(result.status).toBe(200)
    expect(result.body.settings).toMatchObject({ tippingEnabled: true, tipPercentages: [15, 20, 25] })
    // Nothing configured: a shift is not required, the register never locks.
    expect(result.body.ops).toEqual({
      requireOpenShift: false,
      refundLimitCents: expect.any(Number),
      autoLockMinutes: 0,
      receiptAddress: '',
      returnPolicy: '',
    })
  })

  it('says whether the store has decided sales tax before any sale is refused (AGL-4061)', async () => {
    fakeDocs.delete('hosts/host-1/settings/store')
    // An admin of the site holds "Edit the site", read off the site as the rules read it: they may decide.
    expect((await act({ action: 'context' })).body).toMatchObject({ taxDecided: false, canDecideTax: true })
    // Stamped without it: they are asked to fetch the owner.
    fakeDocs.set('hosts/host-1', {
      memberRoles: { 'cashier-1': 'admin' },
      memberPermissions: { 'cashier-1': { 'site.edit': false } },
    })
    expect((await act({ action: 'context' })).body).toMatchObject({ taxDecided: false, canDecideTax: false })
    fakeDocs.set('hosts/host-1/settings/store', { tax: { mode: 'manual', origin: { country: 'US' } } })
    expect((await act({ action: 'context' })).body).toMatchObject({ taxDecided: true, taxRefusal: null })
    // Manual with no store address: decided, and still refused at the register (AGL-2145).
    fakeDocs.set('hosts/host-1/settings/store', { tax: { mode: 'manual' } })
    expect((await act({ action: 'context' })).body).toMatchObject({
      taxDecided: true,
      taxRefusal: expect.stringContaining('has no store address set'),
    })
  })
})

describe('gift cards at the register (the AGL-2449 race guard)', () => {
  it('cannot spend dollars an online checkout is holding', async () => {
    fakeDocs.set('hosts/host-1/giftCards/GIFTCARD02', {
      balanceCents: 3000,
      holds: { cs_live: { cents: 2000, expiresAtMs: Date.now() + 60_000 } },
    })
    const taken = await act({ action: 'gift-card', code: 'GIFTCARD02' }, 'g1')
    expect(taken.body.sale.paidCents).toBe(1000)
    const empty = await act({ action: 'gift-card', code: 'GIFTCARD02' }, 'g2')
    expect(empty.status).toBe(409)
    expect(fakeDocs.get('hosts/host-1/giftCards/GIFTCARD02')?.balanceCents).toBe(2000)
  })

  it('refuses a frozen card', async () => {
    fakeDocs.set('hosts/host-1/giftCards/GIFTCARD03', { balanceCents: 3000, frozenAtMs: 5 })
    expect((await act({ action: 'gift-card', code: 'GIFTCARD03' }, 'g')).status).toBe(409)
  })
})

describe('card readers', () => {
  it('refuses a reader that belongs to another store, before Stripe is asked anything', async () => {
    const result = await act({ action: 'card-present', amountCents: 5000, readerId: 'tmr_theirs99' }, 'r1')
    expect(result.status).toBe(404)
    expect(stripeCalls).toHaveLength(0)
    expect(sale().payments).toHaveLength(0)
  })

  it('refuses a live card-present payment until Terminal is switched on for the platform', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_live_fake'
    delete process.env.STRIPE_TERMINAL_LIVE_ENABLED
    try {
      const refused = await act({ action: 'card-present', amountCents: 5000, readerId: 'tmr_ours123' }, 'live')
      expect(refused.status).toBe(409)
      const sdk = await act({ action: 'card-present-sdk', amountCents: 5000 }, 'live-sdk')
      expect(sdk.status).toBe(409)
      expect(stripeCalls.some((call) => call.path === 'payment_intents')).toBe(false)
    } finally {
      process.env.STRIPE_SECRET_KEY = 'sk_test_fake'
    }
  })

  it('authorizes on the reader, then captures with a fee that excludes the tip', async () => {
    const started = await act({ action: 'card-present', amountCents: 10_000, readerId: 'tmr_ours123' }, 'r2')
    expect(started.status).toBe(200)
    const create = stripeCalls.find((call) => call.path === 'payment_intents')!
    expect(create.params.get('capture_method')).toBe('manual')
    // Settlement stays on the platform account (ToS §10.7), like every
    // other storefront charge: a destination charge with no `on_behalf_of`.
    expect(create.params.has('on_behalf_of')).toBe(false)
    expect(create.params.get('transfer_data[destination]')).toBe('acct_merchant')
    expect(create.params.getAll('payment_method_types[]')).toEqual(['card_present'])
    expect(create.params.get('metadata[kind]')).toBe('pos')
    expect(create.params.has('metadata[chargeModel]')).toBe(false)
    expect(stripeCalls.some((call) => call.path.endsWith('/process_payment_intent'))).toBe(true)

    // The customer adds a $15 tip on the reader and taps.
    const intent = [...intents.values()][0]
    intent.status = 'requires_capture'
    intent.amount = 11_500
    intent.amount_details = { tip: { amount: 1500 } }
    const paymentId = started.body.paymentId
    const status = await act({ action: 'status', paymentId })
    expect(status.body.completed).toBe(true)
    const capture = stripeCalls.find((call) => call.path.endsWith('/capture'))!
    // The take is the sale's ($2.00 of $100), never the tip's; Stripe's own
    // cost is on the whole $115 charge.
    expect(Number(capture.params.get('application_fee_amount'))).toBe(
      200 + posCardProcessingCostCents(11_500),
    )
    expect(sale().totals).toMatchObject({ totalCents: 10_000, tipCents: 1500 })
    expect(sale().payments[0]).toMatchObject({
      status: 'succeeded',
      amountCents: 10_000,
      tipCents: 1500,
      cardBrand: 'visa',
      last4: '4242',
    })
    expect(sale().paymentIntentId).toBe(intent.id)
    // A card carried the whole take: nothing is invoiced.
    expect(fakeDocs.get(`orgs/org-1/offlineFees/${new Date().toISOString().slice(0, 7)}`)).toBeUndefined()
    // A destination store's every request is the platform's, as before.
    expect(stripeCalls.every((call) => call.account === null)).toBe(true)
    expect(sale().payments[0].chargeModel).toBeUndefined()
  })

  it('does nothing on a webhook replay: one capture, one completion, stock once', async () => {
    const started = await act({ action: 'card-present', amountCents: 10_000, readerId: 'tmr_ours123' }, 'r3')
    const intent = [...intents.values()][0]
    intent.status = 'requires_capture'
    const event = {
      type: 'terminal.reader.action_succeeded',
      object: { action: { type: 'process_payment_intent', process_payment_intent: { payment_intent: intent.id } } },
    }
    expect(await handlePosStripeEvent(event)).toEqual({ hostId: 'host-1' })
    expect(await handlePosStripeEvent(event)).toEqual({ hostId: 'host-1' })
    await act({ action: 'status', paymentId: started.body.paymentId })
    expect(stripeCalls.filter((call) => call.path.endsWith('/capture'))).toHaveLength(1)
    expect(mockDecrement).toHaveBeenCalledTimes(1)
    expect(mockSaleCompleted).toEqual(['sale-1'])
    expect(mockRaised).toEqual([{ hostId: 'host-1', orderId: 'sale-1', key: 'paid' }])
    expect(sale().timeline.filter((entry: any) => entry.event === 'paid')).toHaveLength(1)
  })

  it('ignores Stripe events that are not the register’s', async () => {
    expect(await handlePosStripeEvent({ type: 'payment_intent.succeeded', object: { metadata: {} } })).toBeNull()
    expect(await handlePosStripeEvent({ type: 'invoice.paid', object: {} })).toBeNull()
  })

  it('records a decline as failed, keeps the balance, and retries on the same intent', async () => {
    const started = await act({ action: 'card-present', amountCents: 4000, readerId: 'tmr_ours123' }, 'r4')
    const intent = [...intents.values()][0]
    intent.last_payment_error = { message: 'Your card was declined.' }
    await act({ action: 'status', paymentId: started.body.paymentId })
    expect(sale().payments[0]).toMatchObject({ status: 'failed', failureMessage: 'Your card was declined.' })
    delete intent.last_payment_error
    const retried = await act({ action: 'retry', paymentId: started.body.paymentId })
    expect(retried.status).toBe(200)
    expect(stripeCalls.filter((call) => call.path === 'payment_intents')).toHaveLength(1)
    expect(stripeCalls.filter((call) => call.path.endsWith('/process_payment_intent'))).toHaveLength(2)
  })

  it('records the declined card a native reader read, from its failed charge', async () => {
    const started = await act({ action: 'card-present-sdk', amountCents: 105 }, 'r5')
    const intent = [...intents.values()][0]
    intent.last_payment_error = { message: 'Your card was declined.', code: 'card_declined' }
    intent.latest_charge = { status: 'failed', payment_method_details: { card_present: { brand: 'visa', last4: '4242' } } }
    await act({ action: 'status', paymentId: started.body.paymentId })
    expect(sale().payments[0]).toMatchObject({
      status: 'failed',
      failureMessage: 'Your card was declined.',
      cardBrand: 'visa',
      last4: '4242',
    })
    expect(stripeCalls.some((call) => call.path.endsWith('/cancel'))).toBe(false)
  })
})

describe('typed card and the QR link', () => {
  it('creates a card-only intent with the tip in the charge and not in the take', async () => {
    const keyed = await act({ action: 'card-keyed', amountCents: 5000, tipCents: 1000 }, 'kd')
    expect(keyed.body.clientSecret).toMatch(/_secret$/)
    const create = stripeCalls.find((call) => call.path === 'payment_intents')!
    expect(create.params.get('amount')).toBe('6000')
    expect(create.params.getAll('payment_method_types[]')).toEqual(['card'])
    expect(create.params.get('capture_method')).toBeNull()
    // 2.9% + 30¢ passes through on a typed card and a reader's card alike (AGL-4198).
    expect(posCardProcessingCostCents(6000)).toBe(174 + 30)
    expect(Number(create.params.get('application_fee_amount'))).toBe(100 + posCardProcessingCostCents(6000))
  })

  it("confirms a card typed into the register's own fields by its PaymentMethod, never seeing the card", async () => {
    const keyed = await act({ action: 'card-keyed', amountCents: 5000, tipCents: 500, paymentMethodId: 'pm_cardVisa1234' }, 'kn')
    expect(keyed.status).toBe(200)
    expect(keyed.body.clientSecret).toBeUndefined()
    const confirm = stripeCalls.find((call) => call.path.endsWith('/confirm'))!
    expect(confirm.params.get('payment_method')).toBe('pm_cardVisa1234')
    expect([...confirm.params.keys()]).toEqual(['payment_method'])
    expect(sale().payments[0]).toMatchObject({ method: 'card_keyed', status: 'succeeded', amountCents: 5000, tipCents: 500 })
    expect(keyed.body.sale.dueCents).toBe(5000)
  })

  it('records a decline from the typed card with the bank’s words', async () => {
    const keyed = await act({ action: 'card-keyed', amountCents: 2000, paymentMethodId: 'pm_cardDeclined' }, 'kx')
    expect(keyed.status).toBe(200)
    expect(sale().payments[0]).toMatchObject({ status: 'failed', failureMessage: 'Your card was declined.' })
  })

  it('releases a typed card whose bank asks for 3-D Secure and points at Card (QR)', async () => {
    await act({ action: 'card-keyed', amountCents: 2000, paymentMethodId: 'pm_card3dsRequired' }, 'k3')
    expect(sale().payments[0]).toMatchObject({ status: 'failed', failureMessage: KEYED_CARD_NEEDS_AUTHENTICATION })
    expect(stripeCalls.some((call) => /payment_intents\/pi_test_\d+\/cancel$/.test(call.path))).toBe(true)
  })

  it('refuses anything that is not a PaymentMethod id before it reaches Stripe', async () => {
    const bad = await act({ action: 'card-keyed', amountCents: 2000, paymentMethodId: '4242424242424242' }, 'kb')
    expect(bad.status).toBe(400)
    expect(stripeCalls).toHaveLength(0)
  })

  it('hands back the publishable key the card form loads, so a register needs no context read to take it', async () => {
    const previous = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_fake'
    try {
      const keyed = await act({ action: 'card-keyed', amountCents: 2000 }, 'kp')
      expect(keyed.body.publishableKey).toBe('pk_test_fake')
      const cash = await act({ action: 'cash', tenderedCents: 500, amountCents: 500 }, 'kc')
      expect(cash.body.publishableKey).toBeUndefined()
    } finally {
      if (previous === undefined) delete process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
      else process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = previous
    }
  })
})

describe('voiding an open sale', () => {
  it('refunds the card, re-credits the gift card and cancels the order', async () => {
    fakeDocs.set('hosts/host-1/giftCards/GIFTCARD04', { balanceCents: 1000 })
    await act({ action: 'gift-card', code: 'GIFTCARD04' }, 'v1')
    const keyed = await act({ action: 'card-keyed', amountCents: 2000 }, 'v2')
    const intent = intents.get(sale().payments[1].paymentIntentId)
    intent.status = 'succeeded'
    await act({ action: 'status', paymentId: keyed.body.paymentId })
    const voided = await act({ action: 'void' })
    expect(voided.status).toBe(200)
    expect(sale().status).toBe('cancelled')
    expect(sale().payments.map((payment: any) => payment.status)).toEqual(['reversed', 'reversed'])
    expect(fakeDocs.get('hosts/host-1/giftCards/GIFTCARD04')?.balanceCents).toBe(1000)
    const refund = stripeCalls.find((call) => call.path === 'refunds')!
    expect(refund.params.get('reverse_transfer')).toBe('true')
    expect(refund.params.get('refund_application_fee')).toBe('true')
    expect(mockDecrement).not.toHaveBeenCalled()
  })

  it('refuses to void a paid sale', async () => {
    await act({ action: 'cash', tenderedCents: 10_000 }, 'paid')
    expect((await act({ action: 'void' })).status).toBe(409)
  })
})

describe('receipts', () => {
  it('sends the receipt the customer chose through the buyer-notification door, once', async () => {
    await act({ action: 'receipt', channel: 'email', to: 'Ann@Example.com', marketingOptIn: true })
    expect(sale().receiptRequest).toMatchObject({ channel: 'email', to: 'ann@example.com', marketingOptIn: true })
    expect(mockNotified).toHaveLength(0)
    await act({ action: 'cash', tenderedCents: 10_000 }, 'paid')
    expect(mockNotified).toEqual([
      { ref: { hostId: 'host-1', orderId: 'sale-1' }, event: 'receipt', options: { email: 'ann@example.com' } },
    ])
    expect(mockContacts[0]).toMatchObject({ marketingConsent: true, identity: { email: 'ann@example.com' } })
  })

  it('refuses a text receipt when no SMS provider is on', async () => {
    expect((await act({ action: 'receipt', channel: 'sms', to: '+1 555 010 0199' })).status).toBe(409)
  })

  describe('with an SMS provider registered (AGL-3610)', () => {
    let configured = true
    beforeAll(() => {
      registerPluginSmsMessaging(
        { isConfigured: () => configured, send: async () => ({ outcome: 'sent', id: 'SM1' }) as any },
        { pluginId: 'sms-spec' },
      )
    })
    afterAll(() => {
      configured = false
    })

    it('texts the receipt of a paid sale to the number the customer typed', async () => {
      await act({ action: 'cash', tenderedCents: 10_000 }, 'paid')
      mockNotified.length = 0
      const sent = await act({ action: 'receipt', channel: 'sms', to: '+1 (555) 010-0199' })
      expect(sent.status).toBe(200)
      expect(sale()).toMatchObject({
        customerPhone: '+15550100199',
        receiptRequest: { channel: 'sms', to: '+15550100199' },
      })
      expect(mockNotified).toEqual([
        { ref: { hostId: 'host-1', orderId: 'sale-1' }, event: 'receipt', options: {} },
      ])
      expect(mockResent).toHaveLength(0)
    })

    it('still texts the customer who asked when the store turned automatic texts off', async () => {
      await act({ action: 'cash', tenderedCents: 10_000 }, 'paid')
      mockNotified.length = 0
      mockResent.length = 0
      // The door skips the text: the store's `texts` switch is off.
      mockReceiptDoor.next = { outcome: 'handled', channels: [] }
      const sent = await act({ action: 'receipt', channel: 'sms', to: '+1 (555) 010-0199' })
      expect(sent.status).toBe(200)
      expect(mockResent).toEqual([
        { ref: { hostId: 'host-1', orderId: 'sale-1' }, channel: 'sms', to: '+15550100199' },
      ])
    })

    it('sends one text for a double tap, and lets a failed one be retried', async () => {
      await act({ action: 'cash', tenderedCents: 10_000 }, 'paid')
      mockNotified.length = 0
      mockResent.length = 0
      mockReceiptDoor.next = { outcome: 'handled', channels: [{ channel: 'sms', outcome: 'failed', error: 'x' }] }
      expect((await act({ action: 'receipt', channel: 'sms', to: '+15550100199' })).status).toBe(502)
      expect((await act({ action: 'receipt', channel: 'sms', to: '+15550100199' })).status).toBe(200)
      expect((await act({ action: 'receipt', channel: 'sms', to: '+15550100199' })).status).toBe(200)
      expect(mockNotified).toHaveLength(2)
    })
  })

  it('emails the address typed at the counter, not the one the sale was opened with', async () => {
    await act({ action: 'cash', tenderedCents: 10_000 }, 'paid')
    const order = sale()
    fakeDocs.set(ORDER, { ...order, customerEmail: 'opened@example.com' })
    mockNotified.length = 0
    mockResent.length = 0
    expect((await act({ action: 'receipt', channel: 'email', to: 'typed@example.com' })).status).toBe(200)
    expect(mockNotified).toHaveLength(0)
    expect(mockResent).toEqual([
      { ref: { hostId: 'host-1', orderId: 'sale-1' }, channel: 'email', to: 'typed@example.com' },
    ])
  })

  it('ends the customer display turn and drops the typed address once handled (AGL-3608)', async () => {
    const STATE = 'posDisplayStates/host-1__register-1'
    await act({ action: 'cash', tenderedCents: 10_000 }, 'paid')
    fakeDocs.set(STATE, {
      mode: 'receipt',
      promptId: 'r1',
      updatedAtMs: Date.now(),
      receipt: { channels: ['email', 'none'], offerMarketing: false },
      response: { promptId: 'r1', receiptChannel: 'email', email: 'ann@example.com', atMs: 1 },
    })
    expect((await act({ action: 'receipt', channel: 'email', to: 'ann@example.com' })).status).toBe(200)
    expect(fakeDocs.get(STATE)).toMatchObject({ mode: 'thanks', currency: 'usd' })
    expect(JSON.stringify(fakeDocs.get(STATE))).not.toContain('ann@example.com')
  })

  it('leaves the display alone for a receipt chosen before the sale is paid', async () => {
    const STATE = 'posDisplayStates/host-1__register-1'
    fakeDocs.set(STATE, { mode: 'cart', updatedAtMs: Date.now() })
    await act({ action: 'receipt', channel: 'none' })
    expect(fakeDocs.get(STATE)).toMatchObject({ mode: 'cart' })
  })
})

describe('the gate', () => {
  it('refuses someone who is not a member of the site', async () => {
    expect((await act({ action: 'cash', tenderedCents: 100 }, 'x', 'other')).status).toBe(403)
  })
})

describe('a store on its own Stripe account (direct charge, ToS v24 §10.2(a))', () => {
  beforeEach(() => {
    fakeDocs.set('profiles/owner-1', {
      stripeAccountId: 'acct_store',
      stripeChargesEnabled: true,
      stripeChargeModel: 'direct',
    })
    fakeDocs.set('hosts/host-1/terminalReaders/tmr_store1', {
      label: 'Counter (own account)',
      stripeLocationId: 'tml_store',
      stripeAccount: 'acct_store',
      livemode: false,
      createdAtMs: 1,
    })
  })

  it('refuses a reader registered on the platform, with words that say to register it again', async () => {
    const refused = await act({ action: 'card-present', amountCents: 5000, readerId: 'tmr_ours123' }, 'd0')
    expect(refused.status).toBe(409)
    expect(refused.body.error).toBe(POS_READER_ON_OTHER_ACCOUNT)
    expect(stripeCalls.some((call) => call.path === 'payment_intents')).toBe(false)
    expect(sale().payments).toHaveLength(0)
  })

  it('charges ON the store’s account with no transfer, and captures with the take alone (never the tip)', async () => {
    const started = await act({ action: 'card-present', amountCents: 10_000, readerId: 'tmr_store1' }, 'd1')
    expect(started.status).toBe(200)
    const create = stripeCalls.find((call) => call.path === 'payment_intents')!
    expect(create.account).toBe('acct_store')
    expect(create.params.has('transfer_data[destination]')).toBe(false)
    expect(create.params.has('on_behalf_of')).toBe(false)
    expect(create.params.get('metadata[chargeModel]')).toBe('direct')
    // Stripe bills the store its card fee: Aglyn's fee is the plan's take.
    expect(create.params.get('application_fee_amount')).toBe('200')
    const process = stripeCalls.find((call) => call.path.endsWith('/process_payment_intent'))!
    expect(process.account).toBe('acct_store')
    expect(sale().payments[0]).toMatchObject({ chargeModel: 'direct', stripeAccountId: 'acct_store' })

    const intent = [...intents.values()][0]
    intent.status = 'requires_capture'
    intent.amount = 11_500
    intent.amount_details = { tip: { amount: 1500 } }
    const status = await act({ action: 'status', paymentId: started.body.paymentId })
    expect(status.body.completed).toBe(true)
    const capture = stripeCalls.find((call) => call.path.endsWith('/capture'))!
    expect(capture.account).toBe('acct_store')
    expect(capture.params.get('application_fee_amount')).toBe('200')
    // Every request of the payment went to the store's account.
    expect(stripeCalls.every((call) => call.account === 'acct_store')).toBe(true)
    expect(sale().payments[0]).toMatchObject({ status: 'succeeded', feeCents: 200, tipCents: 1500 })
  })

  it('settles a reader event delivered through Connect by reading the intent on the store’s account', async () => {
    await act({ action: 'card-present', amountCents: 10_000, readerId: 'tmr_store1' }, 'd2')
    const intent = [...intents.values()][0]
    intent.status = 'requires_capture'
    stripeCalls.length = 0
    const event = {
      type: 'terminal.reader.action_succeeded',
      object: { action: { type: 'process_payment_intent', process_payment_intent: { payment_intent: intent.id } } },
      account: 'acct_store',
    }
    expect(await handlePosStripeEvent(event)).toEqual({ hostId: 'host-1' })
    expect(stripeCalls.length).toBeGreaterThan(0)
    expect(stripeCalls.every((call) => call.account === 'acct_store')).toBe(true)
    expect(stripeCalls.filter((call) => call.path.endsWith('/capture'))).toHaveLength(1)
  })

  it('cancels on the store’s account: the reader’s action and the intent', async () => {
    const started = await act({ action: 'card-present', amountCents: 4000, readerId: 'tmr_store1' }, 'd3')
    stripeCalls.length = 0
    const cancelled = await act({ action: 'cancel', paymentId: started.body.paymentId })
    expect(cancelled.status).toBe(200)
    expect(stripeCalls.some((call) => call.path.endsWith('/cancel_action'))).toBe(true)
    expect(stripeCalls.some((call) => /payment_intents\/pi_test_\d+\/cancel$/.test(call.path))).toBe(true)
    expect(stripeCalls.every((call) => call.account === 'acct_store')).toBe(true)
  })

  it('a typed card: the intent on the store’s account, and the form told which account to load', async () => {
    const keyed = await act({ action: 'card-keyed', amountCents: 5000, tipCents: 1000 }, 'd4')
    expect(keyed.body.stripeAccount).toBe('acct_store')
    const create = stripeCalls.find((call) => call.path === 'payment_intents')!
    expect(create.account).toBe('acct_store')
    expect(create.params.has('transfer_data[destination]')).toBe(false)
    // The take on $50 at 2% is $1; the tip carries none.
    expect(create.params.get('application_fee_amount')).toBe('100')
  })

  it('a card typed into the register’s fields is cloned onto the store’s account, and the clone confirms', async () => {
    const keyed = await act({ action: 'card-keyed', amountCents: 5000, paymentMethodId: 'pm_cardVisa1234' }, 'd5')
    expect(keyed.status).toBe(200)
    const clone = stripeCalls.find((call) => call.path === 'payment_methods')!
    expect(clone).toMatchObject({ method: 'POST', account: 'acct_store' })
    expect(clone.params.get('payment_method')).toBe('pm_cardVisa1234')
    const confirm = stripeCalls.find((call) => call.path.endsWith('/confirm'))!
    expect(confirm.account).toBe('acct_store')
    expect(confirm.params.get('payment_method')).toBe('pm_cardVisa1234Clone')
    expect(sale().payments[0]).toMatchObject({ method: 'card_keyed', status: 'succeeded', chargeModel: 'direct' })
  })

  it('a QR link: the payment page on the store’s account, the take alone as its fee', async () => {
    const link = await act({ action: 'card-link', amountCents: 5000, tipCents: 500 }, 'd6')
    expect(link.status).toBe(200)
    const session = stripeCalls.find((call) => call.path === 'checkout/sessions')!
    expect(session.account).toBe('acct_store')
    expect(session.params.has('payment_intent_data[transfer_data][destination]')).toBe(false)
    expect(session.params.get('payment_intent_data[application_fee_amount]')).toBe('100')
    expect(session.params.get('payment_intent_data[metadata][chargeModel]')).toBe('direct')
    expect(session.params.get('metadata[chargeModel]')).toBe('direct')
  })

  it('a void refunds on the store’s account, with no transfer to reverse', async () => {
    const keyed = await act({ action: 'card-keyed', amountCents: 2000 }, 'd7')
    const intent = intents.get(sale().payments[0].paymentIntentId)
    intent.status = 'succeeded'
    await act({ action: 'status', paymentId: keyed.body.paymentId })
    const voided = await act({ action: 'void' })
    expect(voided.status).toBe(200)
    const refund = stripeCalls.find((call) => call.path === 'refunds')!
    expect(refund.account).toBe('acct_store')
    expect(refund.params.has('reverse_transfer')).toBe(false)
    expect(refund.params.get('refund_application_fee')).toBe('true')
  })

  it('never asks a fee above the charge', async () => {
    seedSale(60, 60)
    fakeDocs.set('profiles/owner-1', { stripeAccountId: 'acct_store', stripeChargesEnabled: true, stripeChargeModel: 'direct' })
    await act({ action: 'card-keyed', amountCents: 60 }, 'd8')
    const create = stripeCalls.find((call) => call.path === 'payment_intents')!
    expect(Number(create.params.get('application_fee_amount') ?? 0)).toBeLessThanOrEqual(60)
  })
})

describe('an offline card read and captured at sync (AGL-4039)', () => {
  // Stripe reads `expand[]=latest_charge`. An array under the `expand[]` key was sent as `expand[][]`, which Stripe
  // refused ("Invalid string"), so no offline card was ever checked or captured and its sale waited forever.
  it('asks Stripe to expand the charge once, as a plain list', async () => {
    const { id } = await retrieveSeeded()
    await retrievePosOfflineCardIntent(id)
    await capturePosOfflineCardIntent(id, 0, 'offline-capture-test')
    const calls = stripeCalls.filter((call) => call.path.startsWith(`payment_intents/${id}`))
    expect(calls.map((call) => call.method)).toEqual(['GET', 'POST'])
    for (const call of calls) {
      expect(call.params.getAll('expand[]')).toEqual(['latest_charge'])
      expect(call.params.has('expand[][]')).toBe(false)
    }
  })

  it('reads and captures a direct-charge store’s card on its own account, with the same expand and the fee (AGL-4219)', async () => {
    const { id } = await retrieveSeeded()
    await retrievePosOfflineCardIntent(id, 'acct_1StoreOwnAcct')
    await capturePosOfflineCardIntent(id, 37, 'offline-capture-direct', 'acct_1StoreOwnAcct')
    const calls = stripeCalls.filter((call) => call.path.startsWith(`payment_intents/${id}`))
    expect(calls.map((call) => [call.method, call.account])).toEqual([
      ['GET', 'acct_1StoreOwnAcct'],
      ['POST', 'acct_1StoreOwnAcct'],
    ])
    for (const call of calls) {
      expect(call.params.getAll('expand[]')).toEqual(['latest_charge'])
      expect(call.params.has('expand[][]')).toBe(false)
    }
    const capture = calls[1]
    expect(capture.path).toBe(`payment_intents/${id}/capture`)
    expect(capture.params.get('application_fee_amount')).toBe('37')
    expect(capture.key).toBe('offline-capture-direct')
    // Nothing on a direct capture names a transfer: the money is the store's already.
    expect([...capture.params.keys()].some((key) => key.startsWith('transfer_data'))).toBe(false)
  })

  it('cancels a refused offline card’s authorization on the account it was made on, once (AGL-4219)', async () => {
    const { id } = await retrieveSeeded()
    expect(await cancelPosOfflineCardIntent(id, 'acct_1OldStoreAcct', 'pos-offline-release:shop:sale1')).toEqual({ ok: true })
    expect(await cancelPosOfflineCardIntent(id, null, 'pos-offline-release:shop:sale2')).toEqual({ ok: true })
    const calls = stripeCalls.filter((call) => call.path === `payment_intents/${id}/cancel`)
    expect(calls.map((call) => [call.method, call.account, call.key])).toEqual([
      ['POST', 'acct_1OldStoreAcct', 'pos-offline-release:shop:sale1'],
      ['POST', null, 'pos-offline-release:shop:sale2'],
    ])
    expect(calls[0].params.get('cancellation_reason')).toBe('abandoned')
  })

  it('captures an offline card by the same fee rule as an online reader payment, on either account (AGL-4219)', () => {
    for (const direct of [false, true]) {
      for (const [takeShareCents, chargeCents] of [[0, 500], [37, 2479], [200, 10_000], [9_000, 999_999]]) {
        const online = posCaptureFeeCents(
          {
            id: 'pay_1',
            method: 'card_present',
            amountCents: chargeCents,
            status: 'pending',
            atMs: 1,
            takeFeeCents: takeShareCents,
            ...(direct ? { chargeModel: 'direct' as const, stripeAccountId: 'acct_1StoreOwnAcct' } : {}),
          } as any,
          { amount: chargeCents, payment_method_types: ['card_present'] },
        )
        expect(posOfflineCardFeeCents({ takeShareCents, chargeCents, direct })).toBe(online)
      }
    }
  })

  async function retrieveSeeded() {
    const id = `pi_test_${++intentCounter}`
    intents.set(id, { id, object: 'payment_intent', status: 'requires_capture', amount: 500, metadata: {} })
    return { id }
  }
})
