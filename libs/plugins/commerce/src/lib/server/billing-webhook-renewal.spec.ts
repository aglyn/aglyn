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

import type { PluginContactCaptureRequest } from '@aglyn/aglyn/plugin-manager/plugin-contact-capture'
import { standInRecordSystem } from '../testing/stand-in-record-system'
import { commerceBillingWebhookHandler } from './billing-webhook'

/**
 * Storefront subscription RENEWALS (AGL-1743).
 *
 * AGL-1732 gave the initial charge a home on the subscription document and
 * stopped there, because `invoice.payment_succeeded` was unhandled repo-wide:
 * month 2 onward took the customer's money and produced no record anywhere.
 *
 * Same harness as `billing-webhook-subscription.spec.ts` and for the same
 * reason — the handler returns nothing, so every assertion is about WHAT
 * LANDED IN THE DATABASE. Firestore is an in-memory map keyed by document
 * path. `global.fetch` is replaced and asserted unused: localhost carries the
 * LIVE secret key, so no Stripe path may be exercised on any run.
 */

// ---------------------------------------------------------------------------
// In-memory Firestore
// ---------------------------------------------------------------------------

const docs = new Map<string, Record<string, any>>()
let autoIdCounter = 0

/** Direct children of `path` — a collection `get()` must not return grandchildren. */
function childPaths(path: string): string[] {
  const prefix = `${path}/`
  return [...docs.keys()].filter(
    (key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'),
  )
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
      docs.set(
        path,
        options?.merge ? { ...(docs.get(path) ?? {}), ...value } : value,
      )
    },
    delete: async () => {
      docs.delete(path)
    },
    collection: (name: string) => makeCollectionRef(`${path}/${name}`),
  }
}

function makeCollectionRef(path: string): any {
  const ref: any = {
    /**
     * A document id matching `__.*__` is RESERVED — Firestore rejects the path
     * rather than returning an absent snapshot (AGL-1763). Reproduced because
     * the handler used to reach for `products/__missing__` as a deliberate
     * miss, and a double that quietly returned "not found" for it would hide
     * exactly the throw that dropped the renewal.
     */
    doc: (id?: string) => {
      if (id && /^__.*__$/.test(id)) {
        const error: any = new Error(
          `INVALID_ARGUMENT: Document name "${path}/${id}" is invalid: ` +
            'the id matches the reserved pattern __.*__',
        )
        error.code = 3
        throw error
      }
      return makeDocRef(`${path}/${id ?? `auto-${++autoIdCounter}`}`)
    },
    get: async () => ({
      docs: childPaths(path).map(makeSnapshot),
      size: childPaths(path).length,
    }),
    add: async (value: Record<string, any>) => {
      const created = makeDocRef(`${path}/auto-${++autoIdCounter}`)
      docs.set(created.path, value)
      return created
    },
    where: () => ref,
    limit: () => ref,
  }
  return ref
}

const fakeFirestore = {
  collection: (name: string) => makeCollectionRef(name),
  runTransaction: async (fn: (transaction: any) => Promise<any>) =>
    fn({
      get: (ref: any) => ref.get(),
      set: (ref: any, value: any, options?: any) => {
        void ref.set(value, options)
      },
    }),
}

const notifications: any[] = []
let contactUpserts: PluginContactCaptureRequest[] = []

/**
 * The OWNING org, as the renewal branch re-reads it per cycle (AGL-2071).
 * Mutable because the whole point of that gate is that the answer changes
 * between the sale and the cycle — a fixture frozen at `business` can only
 * ever prove the entitled path.
 *
 * Shaped like the real doc `getOrgDoc` returns: the WHOLE org, no projection,
 * so `resolveEffectivePlan` has `plan` and `subscription.status` to work with.
 */
let orgFixture: any = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }
/** Set to make the org read REJECT, as a Firestore outage does. */
let orgReadError: Error | null = null

jest.mock('@aglyn/tenant-data-admin', () => ({
  /*
   * The real resolution's shape: an org that declared no pooling resolves
   * every site to a group of ONE. Faked rather than imported because this
   * file mocks the whole module — but faked to the NARROW answer, which is
   * the direction a wrong group may fail in.
   */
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
        serverTimestamp: () => '<server-timestamp>',
        arrayUnion: (value: any) => ({ __arrayUnion: value }),
        increment: (value: number) => ({ __increment: value }),
      },
    },
  },
  findUserByUidAcrossPools: async () => null,
  getOrgForHost: async () => {
    // A Firestore read that REJECTS, which the fake could not express before
    // (AGL-2258) — and a double that cannot fail the way the real thing fails
    // cannot prove anything about what happens when it does.
    if (orgReadError) throw orgReadError
    return { org: orgFixture }
  },
  meterHostEmail: async () => undefined,
  notifyHostManagers: async (hostId: string, notification: any) => {
    notifications.push({ hostId, ...notification })
  },
  renderHostEmailWithTokens: async () => null,
}))

jest.mock('@aglyn/shared-util-email', () => ({
  isEmailConfigured: () => false,
  sendEmail: async () => undefined,
}))

/**
 * Typed at the declaration on purpose. An implementation that only throws
 * infers `Promise<never>` and a one-element parameter tuple, which then makes
 * every `mockImplementation` returning a response unassignable and every
 * `mock.calls[n] as [string, any]` a non-overlapping cast (AGL-2098). The
 * shape here is `fetch`'s: a url and an optional init.
 */
/**
 * Stripe, as far as this suite is concerned.
 *
 * `POST /v1/subscriptions/{id}` succeeds by default (AGL-2289). Two different
 * writes now land there — the AGL-2071 lapse stop and the fee re-price — and a
 * mock that threw for both made every ordinary renewal fixture fail for a
 * reason that had nothing to do with what it was testing. The two are told
 * apart by BODY rather than by URL, which is the only thing that distinguishes
 * them in the wire shape too.
 */
const defaultFetch = async (url: any, _init?: any): Promise<any> => {
  const href = String(url)
  if (href.includes('/v1/subscriptions/')) {
    return { ok: true, status: 200, json: async () => ({ id: 'sub_1' }) } as any
  }
  // The items-only fee correction (AGL-2317). Any fixture here whose invoice
  // carries tax or shipping now reaches it, so the double has to answer the
  // charge lookup, the fee list and the refund — a double that cannot model
  // the real call sequence fabricates a red that is about the double.
  // The correction itself is asserted in `billing-webhook-fee-basis.spec.ts`.
  if (href.includes('/v1/payment_intents/')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: 'pi_2', latest_charge: 'ch_2' }),
    } as any
  }
  if (href.includes('/v1/application_fees') && href.includes('/refunds')) {
    return { ok: true, status: 200, json: async () => ({ id: 'fr_1' }) } as any
  }
  if (href.includes('/v1/application_fees')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: [{ id: 'fee_1', amount: 180, amount_refunded: 0 }],
      }),
    } as any
  }
  // The subscription tax reversal (AGL-1956). Any fixture here whose invoice
  // sets `automatic_tax[enabled]` and carries tax now reaches it — the tax on
  // a Stripe Tax cycle is AGLYN's to remit, so it is pulled back out of the
  // transfer. Same rule as the AGL-2317 block above: the double answers the
  // real call sequence (charge → transfer → reversal) rather than fabricating
  // a red about the double. The reversal itself is asserted in
  // `billing-webhook-subscription-tax.spec.ts`.
  if (href.includes('/reversals')) {
    return { ok: true, status: 200, json: async () => ({ id: 'trr_1' }) } as any
  }
  if (href.includes('/v1/transfers/')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'tr_1',
        amount: 11325,
        amount_reversed: 0,
        reversals: { data: [] },
      }),
    } as any
  }
  if (href.includes('/v1/charges/')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: 'ch_2', amount: 11325, transfer: 'tr_1' }),
    } as any
  }
  throw new Error(`Unexpected fetch to ${href}`)
}

const fetchMock = jest.fn(defaultFetch)

/** Stripe calls that CANCEL at period end — the AGL-2071 lapse stop. */
function stopCalls() {
  return fetchMock.mock.calls.filter(
    (call) =>
      String(call[0]).includes('/v1/subscriptions/') &&
      String((call[1] as any)?.body ?? '').includes('cancel_at_period_end'),
  )
}

/** Stripe calls that RE-PRICE the platform fee (AGL-2289). */
function feeRepriceCalls() {
  return fetchMock.mock.calls.filter(
    (call) =>
      String(call[0]).includes('/v1/subscriptions/') &&
      String((call[1] as any)?.body ?? '').includes('application_fee_percent'),
  )
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * The subscription record AGL-1732 writes from the completed Checkout Session:
 * a $50/month box, quantity 2, 10% coupon priced in, $8.25 of manual tax sent
 * as an ordinary one-time line item.
 */
const SOLD_SUBSCRIPTION = {
  productId: 'product-1',
  variantId: 'large',
  customerEmail: 'boxer@example.com',
  customerName: 'Bea Oxer',
  stripeCustomerId: 'cus_1',
  status: 'active',
  lineItems: [
    {
      productId: 'product-1',
      variantId: 'large',
      name: 'Monthly box',
      variantLabel: 'Large',
      sku: 'BOX-L',
      productType: 'physical',
      quantity: 2,
      unitAmountCents: 5000,
    },
  ],
  totals: {
    itemsCents: 10000,
    shippingCents: 0,
    taxCents: 825,
    discountCents: 1000,
    feeCents: 196,
    totalCents: 9825,
  },
  interval: 'month',
  checkoutSessionId: 'cs_sub_1',
  createdAtMs: 1799000000000,
}

/**
 * Cycle 2, as Stripe sends it.
 *
 * NOT the same amount as the initial charge, deliberately: in `manual` tax
 * mode `checkout.ts` sends the tax as a ONE-TIME `line_items[1]`, which a
 * subscription-mode session bills on the first invoice only. So the renewal
 * collects $90.00 where the sale collected $98.25 — precisely the divergence
 * AGL-1743 describes, and unrecoverable while the frozen initial `totals` was
 * the only figure Aglyn held.
 *
 *   subtotal              10000   Stripe `subtotal` (2 × the 5000 list price)
 *   - discount             1000   Stripe `total_discount_amounts`
 *   + tax                     0   no recurring tax line on a renewal
 *   + shipping                0   Stripe `shipping_cost`
 *   = amount_paid          9000   what actually arrived
 */
const RENEWAL_INVOICE = {
  id: 'in_2',
  object: 'invoice',
  customer: 'cus_1',
  subscription: 'sub_1',
  billing_reason: 'subscription_cycle',
  currency: 'usd',
  number: 'ACME-0002',
  hosted_invoice_url: 'https://invoice.stripe.com/i/in_2',
  amount_paid: 9000,
  subtotal: 10000,
  total: 9000,
  tax: 0,
  total_discount_amounts: [{ amount: 1000, discount: 'di_1' }],
  shipping_cost: null,
  application_fee_amount: 180,
  period_start: 1800000000,
  period_end: 1802678400,
  status_transitions: { paid_at: 1800000005 },
  customer_email: 'boxer@example.com',
  customer_name: 'Bea Oxer',
  payment_intent: 'pi_2',
  // An invoice's shipping block — NOT a session's `shipping_details`.
  customer_shipping: {
    name: 'Bea Oxer',
    address: {
      line1: '1 Box Lane',
      city: 'Boxville',
      state: 'TX',
      postal_code: '75001',
      country: 'US',
    },
  },
  lines: {
    data: [
      {
        amount: 9000,
        quantity: 2,
        description: '2 × Monthly box (at $50.00 / month)',
        price: { unit_amount: 5000, recurring: { interval: 'month' } },
        period: { start: 1800000000, end: 1802678400 },
      },
    ],
  },
  subscription_details: {
    metadata: {
      type: 'commerce-subscription',
      hostId: 'host-1',
      productId: 'product-1',
    },
  },
}

async function deliver(object: any, type = 'invoice.payment_succeeded') {
  await commerceBillingWebhookHandler({
    type,
    object,
    requestHost: 'acme.aglyn.app',
  } as any)
}

function invoiceDocs() {
  return childPaths('hosts/host-1/subscriptions/sub_1/invoices').map((path) =>
    docs.get(path),
  )
}

function storedSubscription(): any {
  return docs.get('hosts/host-1/subscriptions/sub_1')
}

function orderDocs() {
  return childPaths('hosts/host-1/orders').map((path) => docs.get(path))
}

beforeAll(() => {
  ;(global as any).fetch = fetchMock
})

beforeEach(() => {
  docs.clear()
  notifications.length = 0
  contactUpserts = standInRecordSystem({ reset: false })
  autoIdCounter = 0
  // `mockReset`, not `mockClear`: a case that installed a 503 or a network
  // reject leaves that implementation behind, and the next case then fails for
  // the previous one's reason. Only the call log is cleared by `mockClear`.
  fetchMock.mockReset()
  fetchMock.mockImplementation(defaultFetch)

  docs.set('hosts/host-1', { displayName: 'Acme Boxes' })
  docs.set('hosts/host-1/products/product-1', {
    name: 'Monthly box',
    type: 'physical',
    subscription: { interval: 'month' },
    variants: [
      { id: 'large', priceUsd: 50, sku: 'BOX-L', options: { size: 'Large' } },
    ],
  })
  docs.set('hosts/host-1/subscriptions/sub_1', { ...SOLD_SUBSCRIPTION })
  orgFixture = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }
  orgReadError = null
  process.env.STRIPE_SECRET_KEY = 'sk_test_renewal_spec'
})

// ---------------------------------------------------------------------------

describe('storefront subscription renewals (AGL-1743)', () => {
  /**
   * THE DEFECT. `invoice.payment_succeeded` was unhandled repo-wide, so every
   * charge after the first produced no record at all. Every assertion here
   * failed before this branch existed — there was no document to read.
   */
  it('records the renewal as its own invoice document', async () => {
    await deliver(RENEWAL_INVOICE)

    expect(invoiceDocs()).toHaveLength(1)
    const stored = invoiceDocs()[0] as any
    expect(stored.invoiceId).toBe('in_2')
    expect(stored.number).toBe('ACME-0002')
    expect(stored.billingReason).toBe('subscription_cycle')
    expect(stored.currency).toBe('usd')
    expect(stored.paidCents).toBe(9000)
    // When the money arrived, and what period it bought.
    expect(stored.paidAtMs).toBe(1800000005000)
    expect(stored.periodStartMs).toBe(1800000000000)
    expect(stored.periodEndMs).toBe(1802678400000)
    // Who it came from.
    expect(stored.customerEmail).toBe('boxer@example.com')
    // And where the merchant can see Stripe's own copy.
    expect(stored.hostedInvoiceUrl).toBe('https://invoice.stripe.com/i/in_2')
  })

  /** What the cycle actually bought, decomposed from the invoice's own fields. */
  it('decomposes the renewal into line items and totals', async () => {
    await deliver(RENEWAL_INVOICE)
    const stored = invoiceDocs()[0] as any

    expect(stored.lineItems).toEqual([
      {
        productId: 'product-1',
        variantId: 'large',
        name: 'Monthly box',
        variantLabel: 'Large',
        sku: 'BOX-L',
        productType: 'physical',
        quantity: 2,
        unitAmountCents: 5000,
      },
    ])
    expect(stored.totals.itemsCents).toBe(10000)
    expect(stored.totals.discountCents).toBe(1000)
    expect(stored.totals.taxCents).toBe(0)
    expect(stored.totals.shippingCents).toBe(0)
    // Aglyn's cut, from the invoice's own `application_fee_amount` — a
    // subscription carries `application_fee_percent`, so every cycle has one.
    expect(stored.totals.feeCents).toBe(180)
    expect(stored.totals.totalCents).toBe(9000)
  })

  /**
   * The parts must sum to what Stripe collected. AGL-1698's failure shape was
   * a decomposition that silently did not, so the invariant is asserted rather
   * than assumed.
   */
  it('stores parts that reconcile against the amount paid', async () => {
    await deliver(RENEWAL_INVOICE)
    const { totals } = invoiceDocs()[0] as any
    expect(
      totals.itemsCents +
        totals.shippingCents +
        totals.taxCents -
        totals.discountCents,
    ).toBe(RENEWAL_INVOICE.amount_paid)
  })

  /** Tax and shipping are read from the invoice's fields, not a session's. */
  it('reads tax and shipping off the invoice, which has no total_details', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      amount_paid: 10425,
      total: 10425,
      tax: 825,
      shipping_cost: { amount_total: 600 },
    })
    const { totals } = invoiceDocs()[0] as any
    expect(totals.taxCents).toBe(825)
    expect(totals.shippingCents).toBe(600)
    expect(totals.totalCents).toBe(10425)
  })

  /** The newer API shape, where the scalar `tax` gave way to `total_taxes`. */
  it('reads tax from total_taxes when the scalar field is absent', async () => {
    const { tax: _dropped, ...withoutScalarTax } = RENEWAL_INVOICE as any
    await deliver({
      ...withoutScalarTax,
      amount_paid: 9825,
      total: 9825,
      total_taxes: [{ amount: 825 }],
    })
    expect((invoiceDocs()[0] as any).totals.taxCents).toBe(825)
  })

  /**
   * The subscription document stops diverging. Its `totals` was the initial
   * charge, frozen: a price change, a tax change or a trial converting left
   * Aglyn's record disagreeing with what was being collected, silently.
   */
  it('rolls the renewal onto the subscription document', async () => {
    await deliver(RENEWAL_INVOICE)
    const stored = storedSubscription()

    expect(stored.lastInvoiceId).toBe('in_2')
    expect(stored.lastPaymentCents).toBe(9000)
    expect(stored.lastPaymentAtMs).toBe(1800000005000)
    expect(stored.paidThroughMs).toBe(1802678400000)
    // Lifetime, across every cycle recorded.
    expect(stored.paidCents).toBe(9000)
    expect(stored.invoicesCount).toBe(1)
    // And the frozen figure is refreshed to what this cycle actually cost.
    expect(stored.totals.totalCents).toBe(9000)
    expect(stored.totals.taxCents).toBe(0)
    // The sale record itself survives the merge.
    expect(stored.checkoutSessionId).toBe('cs_sub_1')
    expect(stored.customerEmail).toBe('boxer@example.com')
  })

  it('accumulates across cycles', async () => {
    await deliver(RENEWAL_INVOICE)
    await deliver({
      ...RENEWAL_INVOICE,
      id: 'in_3',
      number: 'ACME-0003',
      period_start: 1802678400,
      period_end: 1805356800,
      status_transitions: { paid_at: 1802678405 },
    })

    expect(invoiceDocs()).toHaveLength(2)
    const stored = storedSubscription()
    expect(stored.paidCents).toBe(18000)
    expect(stored.invoicesCount).toBe(2)
    expect(stored.lastInvoiceId).toBe('in_3')
    expect(stored.paidThroughMs).toBe(1805356800000)
  })

  /**
   * AGL-1750 answered AGL-1743's open question §1: a PHYSICAL cycle is a
   * shipment obligation, and the invoice record is a receipt, not a work
   * order. Each paid invoice of a physical subscription mints one order —
   * `paid` and unfulfilled, so it enters the same pick/pack flow as any
   * one-time sale — keyed on the invoice id (the order's doc id) so the
   * transaction's redelivery guard covers it.
   */
  /**
   * A SUBSCRIPTION SOLD IN ANOTHER CURRENCY (AGL-4257) renews in it, at the
   * rate locked at the first order, which rides the subscription's metadata.
   * The cycle records its currency and the store-currency figures at that
   * rate, as a one-time foreign order does.
   */
  it('records an NZD cycle in NZD with store-currency figures at the locked rate', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      currency: 'nzd',
      subscription_details: {
        metadata: {
          ...RENEWAL_INVOICE.subscription_details.metadata,
          currency: 'nzd',
          baseCurrency: 'usd',
          fxRate: '1.8',
        },
      },
    })

    const invoice = invoiceDocs()[0] as any
    expect(invoice.currency).toBe('nzd')
    expect(invoice.baseCurrency).toBe('usd')
    expect(invoice.fxRate).toBe(1.8)
    expect(invoice.baseTotals.totalCents).toBe(5000)
    const order = docs.get('hosts/host-1/orders/in_2') as any
    expect(order.currency).toBe('nzd')
    expect(order.baseCurrency).toBe('usd')
    expect(order.baseTotals.totalCents).toBe(5000)
  })

  it('records a store-currency cycle with its currency alone, as before', async () => {
    await deliver(RENEWAL_INVOICE)
    const order = docs.get('hosts/host-1/orders/in_2') as any
    expect(order.currency).toBe('usd')
    expect(order.baseTotals).toBeUndefined()
    expect((invoiceDocs()[0] as any).baseCurrency).toBeUndefined()
  })

  it('mints an order for a physical cycle, on the subscription channel', async () => {
    await deliver(RENEWAL_INVOICE)

    const order = docs.get('hosts/host-1/orders/in_2') as any
    expect(order).toBeDefined()
    expect(order.status).toBe('paid')
    // §2 answered too: its own channel, never folded into `online`, which
    // would silently rewrite every merchant's existing channel split.
    expect(order.channel).toBe('subscription')
    // Unfulfilled — no fulfillments yet, so the Orders tab offers Fulfill.
    expect(order.fulfillments).toBeUndefined()
    // A real sequential order number, from the same counter as every other
    // channel.
    expect(order.number).toBe(1)
    expect(docs.get('hosts/host-1/counters/orders')).toEqual({ next: 2 })
    // The join back to the cycle it fulfils.
    expect(order.subscriptionId).toBe('sub_1')
    expect(order.invoiceId).toBe('in_2')
    expect(order.customerEmail).toBe('boxer@example.com')
    expect(order.customerName).toBe('Bea Oxer')
    expect(order.paymentIntentId).toBe('pi_2')
    // Dated when the cycle was PAID, not when the event was processed.
    expect(order.createdAtMs).toBe(1800000005000)
    expect(order.timeline).toEqual([
      { atMs: 1800000005000, event: 'paid' },
    ])
  })

  /**
   * WHICH TAX THE CYCLE CARRIED (AGL-2451), and the door where reading the
   * lines instead of the flag would be most wrong: a MANUAL-mode subscription
   * attaches a real Stripe Tax Rate so the tax recurs (AGL-1751), so its
   * renewal invoices arrive with a populated `total_taxes[]` that is
   * indistinguishable from a Stripe Tax invoice by amount alone. The two arms
   * below carry the SAME tax lines and differ only in `automatic_tax.enabled`.
   */
  it('stamps the tax regime on the minted order, from the flag', async () => {
    const taxed = {
      ...RENEWAL_INVOICE,
      amount_paid: 9743,
      total: 9743,
      tax: 743,
      total_taxes: [
        {
          amount: 743,
          taxable_amount: 9000,
          taxability_reason: 'standard_rated',
          tax_rate_details: {
            tax_rate: { id: 'txr_1', percentage: 8.25, jurisdiction: 'Texas' },
          },
        },
      ],
    }
    await deliver({ ...taxed, automatic_tax: { enabled: false } })
    expect((docs.get('hosts/host-1/orders/in_2') as any).taxMode).toBe('manual')

    docs.delete('hosts/host-1/orders/in_2')
    docs.delete('hosts/host-1/subscriptions/sub_1/invoices/in_2')
    await deliver({
      ...taxed,
      automatic_tax: { enabled: true, liability: { type: 'self' } },
    })
    expect((docs.get('hosts/host-1/orders/in_2') as any).taxMode).toBe(
      'stripe-automatic',
    )
  })

  /** A cycle that carried no tax says so, rather than saying nothing. */
  it('stamps none on an untaxed cycle', async () => {
    await deliver(RENEWAL_INVOICE)
    expect((docs.get('hosts/host-1/orders/in_2') as any).taxMode).toBe('none')
  })

  it('prices the order from the invoice decomposition', async () => {
    await deliver(RENEWAL_INVOICE)

    const order = docs.get('hosts/host-1/orders/in_2') as any
    expect(order.lineItems).toHaveLength(1)
    expect(order.lineItems[0]).toMatchObject({
      productId: 'product-1',
      variantId: 'large',
      name: 'Monthly box',
      sku: 'BOX-L',
      productType: 'physical',
      quantity: 2,
      unitAmountCents: 5000,
    })
    expect(order.totals.itemsCents).toBe(10000)
    expect(order.totals.discountCents).toBe(1000)
    expect(order.totals.totalCents).toBe(9000)
    expect(order.amountCents).toBe(9000)
    expect(order.feeCents).toBe(180)
    // The session identity belongs to AGL-1732's sale record, and
    // `order-analytics.ts` resolves the opening purchase through the
    // SUBSCRIPTION's copy of it — an order repeating it would double the
    // answer.
    expect(order.checkoutSessionId).toBeUndefined()
  })

  it('ships to the invoice customer_shipping, which is not a session field', async () => {
    await deliver(RENEWAL_INVOICE)

    expect((docs.get('hosts/host-1/orders/in_2') as any).shippingAddress)
      .toEqual({
        name: 'Bea Oxer',
        line1: '1 Box Lane',
        city: 'Boxville',
        state: 'TX',
        postalCode: '75001',
        country: 'US',
      })
  })

  it('neither double-creates nor re-numbers the order on redelivery', async () => {
    await deliver(RENEWAL_INVOICE)
    await deliver(RENEWAL_INVOICE, 'invoice.paid')

    expect(orderDocs()).toHaveLength(1)
    expect(docs.get('hosts/host-1/counters/orders')).toEqual({ next: 2 })
  })

  /**
   * The opening cycle's box ships like any other, so it mints an order too —
   * while its contact/notification fan-out stays with AGL-1732's
   * `checkout.session.completed` branch, exactly as before.
   */
  it('mints an order for the opening cycle of a physical subscription', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      id: 'in_1',
      billing_reason: 'subscription_create',
      amount_paid: 9825,
      total: 9825,
      tax: 825,
    })

    const order = docs.get('hosts/host-1/orders/in_1') as any
    expect(order).toBeDefined()
    expect(order.channel).toBe('subscription')
    expect(order.status).toBe('paid')
    expect(contactUpserts).toHaveLength(0)
    expect(notifications).toHaveLength(0)
  })

  /**
   * A trial's opening invoice is $0 with NO lines — nothing ships until the
   * trial converts, and the conversion's own `subscription_cycle` invoice
   * lists the product and mints the order. A 100%-off cycle is different:
   * Stripe discounts at the INVOICE level, so its line survives and its box
   * still ships (as a $0 order).
   */
  it('mints no order for a $0 trial opening with no lines', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      id: 'in_trial',
      billing_reason: 'subscription_create',
      amount_paid: 0,
      total: 0,
      subtotal: 0,
      lines: { data: [] },
    })
    expect(orderDocs()).toHaveLength(0)
    expect(docs.has('hosts/host-1/counters/orders')).toBe(false)
  })

  /**
   * The other half of the AGL-1750 decision, pinned: a DIGITAL (or service)
   * subscription still produces NO order — nothing ships, so AGL-1732's "a
   * subscription is not an order" stands for it, and the merchant's order
   * sequence must not advance.
   */
  it('creates no order for a digital subscription cycle', async () => {
    docs.set('hosts/host-1/subscriptions/sub_1', {
      ...SOLD_SUBSCRIPTION,
      lineItems: [
        { ...SOLD_SUBSCRIPTION.lineItems[0], productType: 'digital' },
      ],
    })
    await deliver(RENEWAL_INVOICE)

    expect(orderDocs()).toHaveLength(0)
    expect(docs.has('hosts/host-1/counters/orders')).toBe(false)
    // The money is still recorded — the ledger and roll-up are unconditional.
    expect(invoiceDocs()).toHaveLength(1)
    expect(storedSubscription().paidCents).toBe(9000)
  })

  /**
   * Inventory per cycle (AGL-1750): the box that ships this cycle comes off
   * the shelf this cycle — the exact decrement AGL-1744 said could not exist
   * while renewals were recorded nowhere. Tracked variants only, one ledger
   * row joined to the order, behind the same redelivery guard.
   */
  it('decrements the tracked variant by the cycle quantity, with a ledger row', async () => {
    docs.set('hosts/host-1/products/product-1', {
      name: 'Monthly box',
      type: 'physical',
      subscription: { interval: 'month' },
      variants: [
        {
          id: 'large',
          priceUsd: 50,
          sku: 'BOX-L',
          options: { size: 'Large' },
          inventory: 5,
        },
      ],
    })
    await deliver(RENEWAL_INVOICE)

    const product = docs.get('hosts/host-1/products/product-1') as any
    expect(product.variants[0].inventory).toBe(3)
    expect(product.inventory).toBe(3)
    const ledger = [...docs.entries()]
      .filter(([path]) => path.includes('/inventoryAdjustments/'))
      .map(([, row]) => row)
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({
      productId: 'product-1',
      variantId: 'large',
      delta: -2,
      reason: 'sale',
      orderId: 'in_2',
    })
  })

  it('decrements once however many times Stripe delivers', async () => {
    docs.set('hosts/host-1/products/product-1', {
      name: 'Monthly box',
      type: 'physical',
      subscription: { interval: 'month' },
      variants: [{ id: 'large', priceUsd: 50, inventory: 5 }],
    })
    await deliver(RENEWAL_INVOICE)
    await deliver(RENEWAL_INVOICE, 'invoice.paid')

    const product = docs.get('hosts/host-1/products/product-1') as any
    expect(product.variants[0].inventory).toBe(3)
    expect(
      [...docs.keys()].filter((path) =>
        path.includes('/inventoryAdjustments/'),
      ),
    ).toHaveLength(1)
  })

  it('leaves an untracked variant alone, order minted regardless', async () => {
    await deliver(RENEWAL_INVOICE)

    expect(orderDocs()).toHaveLength(1)
    expect(
      [...docs.keys()].some((path) => path.includes('/inventoryAdjustments/')),
    ).toBe(false)
    const product = docs.get('hosts/host-1/products/product-1') as any
    expect(product.inventory).toBeUndefined()
  })

  /**
   * The AGL-1826 rule reaches cycles: every stock decrement fires the
   * crossing check, so a subscription that eats the last comfortable units
   * nudges the merchant exactly like a cart sale would.
   */
  it('alerts the low-stock crossing a cycle causes', async () => {
    docs.set('hosts/host-1/products/product-1', {
      name: 'Monthly box',
      type: 'physical',
      subscription: { interval: 'month' },
      lowStockThreshold: 3,
      variants: [{ id: 'large', priceUsd: 50, inventory: 4 }],
    })
    await deliver(RENEWAL_INVOICE)

    const lowStock = notifications.filter(
      (notification) => notification.type === 'content.lowStock',
    )
    expect(lowStock).toHaveLength(1)
    expect(lowStock[0].title).toBe('Low stock — Monthly box')
  })

  /**
   * RFM (AGL-328) counts a subscriber's lifetime value. AGL-1732 made the
   * first charge count; a subscriber in month 12 who has paid twelve times
   * must not still rank as a one-payment customer.
   */
  it('rolls the renewal into the contact lifetime value', async () => {
    await deliver(RENEWAL_INVOICE)
    expect(contactUpserts).toHaveLength(1)
    expect(contactUpserts[0].purchaseCents).toBe(9000)
    expect(contactUpserts[0].identity.email).toBe('boxer@example.com')
    expect(contactUpserts[0].interaction.refId).toBe('in_2')
  })

  /**
   * The console has no Subscriptions tab, so a notification is the only place
   * a merchant learns the money arrived at all.
   */
  it('tells the managers the money arrived, and how much', async () => {
    await deliver(RENEWAL_INVOICE)
    expect(notifications).toHaveLength(1)
    // The cadence rides the title exactly as the *New subscriber* one does
    // (AGL-1732) — $90.00 a month and $90.00 a year are the same number.
    expect(notifications[0].title).toBe(
      'Subscription renewed on {site} — $90.00/month',
    )
    // Whose subscription, to what, on which site (AGL-3432): the body was the
    // bare address.
    expect(notifications[0].body).toBe(
      "boxer@example.com's subscription to Monthly box on {site} renewed " +
        'for $90.00/month.',
    )
  })

  /**
   * Stripe delivers at least once, and the roll-up accumulates — a replay
   * that reached it would inflate lifetime paid, the cycle count and the
   * contact's LTV on every retry. Keyed on the INVOICE id.
   */
  it('absorbs a redelivered invoice without double-counting', async () => {
    await deliver(RENEWAL_INVOICE)
    await deliver(RENEWAL_INVOICE)

    expect(invoiceDocs()).toHaveLength(1)
    expect(storedSubscription().paidCents).toBe(9000)
    expect(storedSubscription().invoicesCount).toBe(1)
    expect(contactUpserts).toHaveLength(1)
    expect(notifications).toHaveLength(1)
  })

  /**
   * Stripe sends BOTH `invoice.paid` and `invoice.payment_succeeded` for the
   * same payment, and which of them a given endpoint receives is dashboard
   * configuration this repo cannot see. Handling both makes the branch fire
   * whichever is enabled; the invoice-id guard makes having both enabled
   * record the cycle exactly once rather than twice.
   */
  it('records one cycle when both invoice events are delivered', async () => {
    await deliver(RENEWAL_INVOICE, 'invoice.paid')
    await deliver(RENEWAL_INVOICE, 'invoice.payment_succeeded')

    expect(invoiceDocs()).toHaveLength(1)
    expect(storedSubscription().paidCents).toBe(9000)
    expect(contactUpserts).toHaveLength(1)
    expect(notifications).toHaveLength(1)
  })

  /**
   * The subscription's FIRST invoice also arrives as a paid invoice, carrying
   * `billing_reason: 'subscription_create'`. `checkout.session.completed` has
   * already counted that money into the contact's LTV and already notified the
   * managers (AGL-1732), so counting it again here would double every
   * subscriber's opening value. It is still recorded as an invoice document:
   * that is the ledger, and it must not have a hole where cycle 1 belongs.
   */
  it('records the opening invoice without re-counting the sale', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      id: 'in_1',
      billing_reason: 'subscription_create',
      amount_paid: 9825,
      total: 9825,
      tax: 825,
    })

    expect(invoiceDocs()).toHaveLength(1)
    expect((invoiceDocs()[0] as any).paidCents).toBe(9825)
    expect(storedSubscription().paidCents).toBe(9825)
    // No second contact increment and no second notification.
    expect(contactUpserts).toHaveLength(0)
    expect(notifications).toHaveLength(0)
    // And the sale's own decomposition is not overwritten by the invoice's.
    expect(storedSubscription().totals.totalCents).toBe(9825)
    expect(storedSubscription().totals.feeCents).toBe(196)
  })

  /**
   * A trial subscription's opening invoice is $0. Refreshing `totals` from it
   * would wipe the recorded sale to zero; the first real charge arrives later
   * as `subscription_cycle` and is what the record should follow.
   */
  it('never overwrites the recorded amount with a zero invoice', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      id: 'in_trial',
      billing_reason: 'subscription_create',
      amount_paid: 0,
      total: 0,
      subtotal: 0,
      lines: { data: [] },
    })
    expect(storedSubscription().totals.totalCents).toBe(9825)
    expect(contactUpserts).toHaveLength(0)
  })

  /**
   * Platform billing — Aglyn charging its own customers — runs through the
   * same endpoint and the same fan-out. Its invoices carry an `orgId` and no
   * `commerce-subscription` type, and this branch must not touch them.
   */
  it('ignores a platform-billing invoice entirely', async () => {
    await deliver({
      id: 'in_platform',
      customer: 'cus_org',
      subscription: 'sub_org',
      billing_reason: 'subscription_cycle',
      amount_paid: 4900,
      subscription_details: { metadata: { orgId: 'org-1', plan: 'pro' } },
    })

    expect(invoiceDocs()).toHaveLength(0)
    expect(contactUpserts).toHaveLength(0)
    expect(notifications).toHaveLength(0)
    // The stored storefront subscription is untouched.
    expect(storedSubscription().lastInvoiceId).toBeUndefined()
  })

  /**
   * Every subscription sold before AGL-1732 has no stored `lineItems` to take
   * the product identity from. The renewal still has to record, falling back
   * to the product document named in the subscription metadata.
   */
  it('records a renewal for a subscription that predates the sale record', async () => {
    docs.set('hosts/host-1/subscriptions/sub_1', {
      productId: 'product-1',
      customerEmail: 'boxer@example.com',
      status: 'active',
    })
    await deliver(RENEWAL_INVOICE)

    const stored = invoiceDocs()[0] as any
    expect(stored.paidCents).toBe(9000)
    expect(stored.lineItems[0].productId).toBe('product-1')
    expect(stored.lineItems[0].name).toBe('Monthly box')
    expect(stored.lineItems[0].quantity).toBe(2)
    expect(stored.lineItems[0].unitAmountCents).toBe(5000)
  })

  /**
   * The cadence comes off the invoice's own recurring price, so a plan the
   * merchant moved from monthly to yearly stops being described as monthly.
   */
  it('refreshes the interval from the invoice', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      lines: {
        data: [
          {
            amount: 9000,
            quantity: 2,
            description: '2 × Monthly box (at $50.00 / year)',
            price: { unit_amount: 5000, recurring: { interval: 'year' } },
            period: { start: 1800000000, end: 1802678400 },
          },
        ],
      },
    })
    expect(storedSubscription().interval).toBe('year')
    expect(notifications[0].title).toBe(
      'Subscription renewed on {site} — $90.00/year',
    )
  })

  /**
   * A mid-cycle plan switch invoices the proration against the OLD price
   * ahead of the new plan (AGL-1640), so `lines.data[0]` is not the
   * subscription's line. The cadence and the product identity must come from
   * the plan line, and the money recorded is still Stripe's own total.
   */
  it('picks the plan line out of a proration invoice', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      amount_paid: 11500,
      total: 11500,
      subtotal: 12500,
      lines: {
        data: [
          {
            amount: 2500,
            quantity: 1,
            proration: true,
            description: 'Unused time on Monthly box',
            price: { unit_amount: 5000, recurring: { interval: 'month' } },
          },
          {
            amount: 10000,
            quantity: 2,
            description: '2 × Monthly box (at $50.00 / month)',
            price: { unit_amount: 5000, recurring: { interval: 'month' } },
          },
        ],
      },
    })
    const stored = invoiceDocs()[0] as any
    expect(stored.totals.totalCents).toBe(11500)
    expect(stored.lineItems).toHaveLength(2)
    // The plan line carries the product identity; the proration line does not,
    // because it is not a sale of that product.
    const plan = stored.lineItems.find((line: any) => line.productId === 'product-1')
    expect(plan.name).toBe('Monthly box')
    expect(plan.quantity).toBe(2)
    expect(plan.unitAmountCents).toBe(5000)
    const proration = stored.lineItems.find((line: any) => !line.productId)
    expect(proration.name).toBe('Unused time on Monthly box')
    // `unit_amount` is the FULL price on a proration line, so the fraction
    // actually billed is what gets stored.
    expect(proration.unitAmountCents).toBe(2500)
    expect(storedSubscription().interval).toBe('month')
  })

  /**
   * A subscription whose host is not the one the metadata names must not be
   * reachable: the write path is built from the metadata, so a missing hostId
   * has to be a no-op rather than a write to `hosts/undefined`.
   */
  it('does nothing when the invoice names no host', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      subscription_details: {
        metadata: { type: 'commerce-subscription', productId: 'product-1' },
      },
    })
    expect(invoiceDocs()).toHaveLength(0)
    expect([...docs.keys()].some((key) => key.includes('undefined'))).toBe(false)
  })

  it('calls Stripe for the fee re-price and nothing else', async () => {
    // This used to assert `not.toHaveBeenCalled()`. AGL-2289 gave the renewal
    // one legitimate write — `application_fee_percent`, which lives on the
    // Stripe subscription and is the only place a stale take rate can be
    // corrected — so the honest assertion is that it makes THAT call and no
    // other. No lapse stop, in particular: this storefront is entitled.
    await deliver(RENEWAL_INVOICE)
    expect(stopCalls()).toHaveLength(0)
    expect(feeRepriceCalls()).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('re-prices ONCE, then leaves the subscription alone', async () => {
    await deliver(RENEWAL_INVOICE)
    expect(feeRepriceCalls()).toHaveLength(1)
    // The rate is recorded, so the next cycle compares two numbers and makes
    // no network call at all. Business physical is a 0% take, so what is
    // recorded is the pass-through alone: 3.77% on $90 of goods (AGL-2655).
    expect(storedSubscription().appliedFeePct).toBe(3.77)
    await deliver({ ...RENEWAL_INVOICE, id: 'in_second' })
    expect(feeRepriceCalls()).toHaveLength(1)
  })
})

/**
 * A renewal for a subscription Aglyn has NO RECORD OF (AGL-1763).
 *
 * The roll-up was an unguarded `set(..., { merge: true })` against a document
 * that was read and never asked whether it exists, so this case minted one out
 * of the roll-up alone — money and nothing else. Refusing instead would be
 * AGL-1732 in reverse (a payment collected, recorded nowhere), and the id is
 * not caller-controlled the way AGL-1760's was: it rides a signature-verified
 * Stripe payload. So the record is RECONSTRUCTED, and these tests assert the
 * identity fields individually (AGL-1711) — because "not a stub" is precisely
 * the claim that every field a reader filters on is present.
 */
describe('a renewal whose subscription was never recorded (AGL-1763)', () => {
  beforeEach(() => {
    // The whole premise: the parent document is absent.
    docs.delete('hosts/host-1/subscriptions/sub_1')
  })

  it('records the money in the invoice ledger regardless', async () => {
    await deliver(RENEWAL_INVOICE)

    expect(invoiceDocs()).toHaveLength(1)
    const stored = invoiceDocs()[0] as any
    expect(stored.invoiceId).toBe('in_2')
    expect(stored.subscriptionId).toBe('sub_1')
    expect(stored.paidCents).toBe(9000)
    expect(stored.invoiceTotalCents).toBe(9000)
    expect(stored.billingReason).toBe('subscription_cycle')
    expect(stored.customerEmail).toBe('boxer@example.com')
    expect(stored.hostedInvoiceUrl).toBe('https://invoice.stripe.com/i/in_2')
  })

  it('reconstructs the subscription with the identity a reader can find it by', async () => {
    await deliver(RENEWAL_INVOICE)

    const stored = storedSubscription()
    expect(stored).toBeDefined()
    // `gate.ts:72`, `membership-account.ts:155` and `subscription-portal.ts:49`
    // all query `where('customerEmail', '==', …)`; a stub answered none of them.
    expect(stored.customerEmail).toBe('boxer@example.com')
    expect(stored.customerName).toBe('Bea Oxer')
    // `subscription-portal.ts:52` needs this or it 404s "No subscription
    // found" — the subscriber's only route to cancelling.
    expect(stored.stripeCustomerId).toBe('cus_1')
    // `gate.ts:76` and `member-post.ts:88` test `status` against LIVE_STATUSES.
    expect(stored.status).toBe('active')
    // `gate.ts:77` matches the entitlement on `productId`.
    expect(stored.productId).toBe('product-1')
    expect(stored.interval).toBe('month')
  })

  it('stores what the subscriber pays now, decomposed', async () => {
    await deliver(RENEWAL_INVOICE)

    const stored = storedSubscription()
    expect(stored.totals.itemsCents).toBe(10000)
    expect(stored.totals.discountCents).toBe(1000)
    expect(stored.totals.taxCents).toBe(0)
    expect(stored.totals.totalCents).toBe(9000)
    expect(stored.lineItems).toHaveLength(1)
    expect(stored.lineItems[0].productId).toBe('product-1')
    expect(stored.lineItems[0].name).toBe('Monthly box')
    expect(stored.lineItems[0].quantity).toBe(2)
    expect(stored.lineItems[0].unitAmountCents).toBe(5000)
  })

  it('dates the record from the cycle it can prove, not from now', async () => {
    await deliver(RENEWAL_INVOICE)

    // `period_start` 1800000000s. `Date.now()` would date a subscription of
    // unknown age to whichever cycle happened to be the first one seen.
    expect(storedSubscription().createdAtMs).toBe(1800000000000)
  })

  it('marks the record as reconstructed and claims no checkout session', async () => {
    await deliver(RENEWAL_INVOICE)

    const stored = storedSubscription()
    expect(stored.reconstructedFromInvoiceId).toBe('in_2')
    // `checkoutSessionId` is AGL-1732's redelivery key and the id
    // `order-analytics.ts:187` resolves the opening purchase through. A
    // reconstruction cannot answer that question, so it must not appear to.
    expect(stored.checkoutSessionId).toBeUndefined()
  })

  /**
   * A reconstruction states its tax regime, exactly as the order for the same
   * invoice does (AGL-2323).
   *
   * AGL-2323 stamped `taxMode` onto the subscription record at the SALE, on the
   * principle its commit states in as many words: "`none` is an answer; absent
   * is not." A record that omits the field is indistinguishable from one sold
   * before that shipped, and `strictNullChecks` is OFF repo-wide, so an absent
   * `taxMode` folds to falsy and reads to every downstream caller as "no tax
   * due" — which is this issue's own bug shape.
   *
   * This branch reconstructs a subscription from an invoice, and it filled
   * every other field the invoice can honestly supply while leaving the tax
   * regime out. The order minted from the SAME invoice, fifteen lines below,
   * has stamped `taxMode` since AGL-2451. So one `invoice.paid` wrote two
   * documents that disagreed: the order named the regime and the subscription
   * said nothing — the precise divergence the AGL-2323 commit set out to make
   * impossible ("cannot state three different regimes").
   *
   * Same one-argument derivation as that order, so the two agree BY
   * CONSTRUCTION rather than by two authors reaching the same conclusion. The
   * flag, never the tax lines: a manual-mode subscription carries a real Tax
   * Rate (AGL-1751), so its renewal invoices arrive with a populated
   * `total_taxes[]` indistinguishable from a Stripe Tax one by amount alone.
   *
   * `taxRateId`/`taxRatePct` stay ABSENT here on purpose. They name WHICH
   * merchant rate, and that lives on the subscription object's metadata, which
   * an invoice does not restate — a reconstruction genuinely does not know it,
   * and `reconstructedFromInvoiceId` is already on the record to say the rate
   * identity was never observed. Inventing one would be the plausible zero the
   * sale-side comment refuses.
   */
  it('states the tax regime, from the flag, exactly as the order does', async () => {
    const taxed = {
      ...RENEWAL_INVOICE,
      amount_paid: 9743,
      total: 9743,
      tax: 743,
      total_taxes: [
        {
          amount: 743,
          taxable_amount: 9000,
          tax_rate_details: {
            tax_rate: { id: 'txr_1', percentage: 8.25, jurisdiction: 'Texas' },
          },
        },
      ],
    }

    await deliver({ ...taxed, automatic_tax: { enabled: false } })
    expect(storedSubscription().taxMode).toBe('manual')
    // The order for the same invoice, from the same event, must agree.
    expect((docs.get('hosts/host-1/orders/in_2') as any).taxMode).toBe('manual')

    docs.delete('hosts/host-1/subscriptions/sub_1')
    docs.delete('hosts/host-1/orders/in_2')
    docs.delete('hosts/host-1/subscriptions/sub_1/invoices/in_2')
    await deliver({
      ...taxed,
      automatic_tax: { enabled: true, liability: { type: 'self' } },
    })
    expect(storedSubscription().taxMode).toBe('stripe-automatic')

    // And an untaxed cycle says `none`, rather than saying nothing.
    docs.delete('hosts/host-1/subscriptions/sub_1')
    docs.delete('hosts/host-1/orders/in_2')
    docs.delete('hosts/host-1/subscriptions/sub_1/invoices/in_2')
    await deliver(RENEWAL_INVOICE)
    expect(storedSubscription().taxMode).toBe('none')

    // The rate identity is genuinely unknown here, never a plausible zero.
    expect(storedSubscription().taxRateId).toBeUndefined()
    expect(storedSubscription().taxRatePct).toBeUndefined()
  })

  it('still rolls the money up, and still accumulates on the next cycle', async () => {
    await deliver(RENEWAL_INVOICE)

    expect(storedSubscription().paidCents).toBe(9000)
    expect(storedSubscription().invoicesCount).toBe(1)
    expect(storedSubscription().lastInvoiceId).toBe('in_2')

    await deliver({
      ...RENEWAL_INVOICE,
      id: 'in_3',
      amount_paid: 9000,
      status_transitions: { paid_at: 1802678405 },
    })

    expect(invoiceDocs()).toHaveLength(2)
    expect(storedSubscription().paidCents).toBe(18000)
    expect(storedSubscription().invoicesCount).toBe(2)
    expect(storedSubscription().lastInvoiceId).toBe('in_3')
    // Cycle 2 must not re-date the record it did not create.
    expect(storedSubscription().createdAtMs).toBe(1800000000000)
    expect(storedSubscription().reconstructedFromInvoiceId).toBe('in_2')
  })

  /**
   * The reserved-id landmine sitting in the same path. With no stored sale and
   * no `productId` in the metadata, the identity fallback reached for
   * `products/__missing__` — an id matching `__.*__`, which Firestore REFUSES.
   * `runBillingWebhookHandlers` lets the first throw propagate, so the renewal
   * was dropped whole and Stripe re-delivered into the same throw.
   */
  it('records the renewal when the metadata names no product', async () => {
    await deliver({
      ...RENEWAL_INVOICE,
      subscription_details: {
        metadata: { type: 'commerce-subscription', hostId: 'host-1' },
      },
    })

    expect(invoiceDocs()).toHaveLength(1)
    expect((invoiceDocs()[0] as any).paidCents).toBe(9000)
    const stored = storedSubscription()
    expect(stored.paidCents).toBe(9000)
    // Nothing is invented: no product was named, so none is claimed — and
    // no TYPE either (AGL-1837): the `{ name: 'Subscription' }` placeholder
    // must not be lifted into a claimed `physical`, which since AGL-1750
    // would manufacture a fulfilment order for a product Aglyn never read.
    expect(stored.productId).toBeUndefined()
    expect(stored.lineItems[0].name).toBe('Subscription')
    expect(stored.lineItems[0].productType).toBeUndefined()
    expect(orderDocs()).toHaveLength(0)
    // The identity that IS knowable still lands, so the subscriber can still
    // be found and can still reach the portal.
    expect(stored.customerEmail).toBe('boxer@example.com')
    expect(stored.stripeCustomerId).toBe('cus_1')
  })

  /**
   * The product document names its type, and the fallback read it — so the
   * reconstruction's cycle mints the same fulfilment order a recorded
   * renewal's does (AGL-1750). This population is EXACTLY the physical box
   * whose shipments were invisible.
   */
  it('mints the order from the product document the fallback read', async () => {
    await deliver(RENEWAL_INVOICE)

    const order = docs.get('hosts/host-1/orders/in_2') as any
    expect(order).toBeDefined()
    expect(order.channel).toBe('subscription')
    expect(order.lineItems[0].productType).toBe('physical')
  })

  it('does not stop or re-price a subscription it has no record of', async () => {
    // Both writes read the subscription document first, and there is none
    // worth speaking of here — re-pricing a record we did not make would be
    // asserting a rate against a sale we cannot describe.
    await deliver(RENEWAL_INVOICE)
    expect(stopCalls()).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------

/**
 * A LAPSED storefront keeps minting orders at a 0% take (AGL-2071).
 *
 * `checkout.ts:132/149` asked the plan when the subscription was SOLD. Nothing
 * asked it again. Stripe bills the subscriber on its own schedule, so a
 * merchant whose own Aglyn subscription dies keeps selling forever — and the
 * charge is a DESTINATION charge, so Stripe's processing fee is debited from
 * Aglyn's balance while `resolveEffectivePlan` has collapsed the merchant to
 * `free` and its take rate to nothing. Passive, permanent, loss-making.
 *
 * `global.fetch` is still the mock — no Stripe path is exercised for real on
 * any run, and `STRIPE_SECRET_KEY` is overwritten with a fake in `beforeEach`
 * so a leaked live key from the root `.env` cannot be read here either.
 */
describe('a lapsed storefront stops renewing (AGL-2071)', () => {
  /** The org's own subscription died: `resolveEffectivePlan` reads `free`. */
  const LAPSED = {
    id: 'org-1',
    plan: 'pro',
    ownerUid: 'owner-1',
    subscription: { status: 'canceled' },
  }

  // Filtered by BODY (AGL-2289): the fee re-price POSTs to the same URL, and a
  // URL-only filter counted it as a stop.
  const stripeStopCalls = stopCalls

  /**
   * Stripe accepting the cancel-at-period-end write. The default mock already
   * does; this survives as the explicit opt-in the cases below read as intent.
   */
  function acceptStop() {
    fetchMock.mockImplementation(async (url: any) => {
      if (String(url).includes('/v1/subscriptions/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'sub_1', cancel_at_period_end: true }),
        } as any
      }
      throw new Error(`Unexpected fetch to ${String(url)}`)
    })
  }

  it('tells Stripe to stop billing at the end of the paid period', async () => {
    orgFixture = LAPSED
    acceptStop()

    await deliver(RENEWAL_INVOICE)

    const calls = stripeStopCalls()
    expect(calls).toHaveLength(1)
    const [url, init] = calls[0] as [string, any]
    expect(url).toBe('https://api.stripe.com/v1/subscriptions/sub_1')
    expect(init.method).toBe('POST')
    // Idempotent across the delivery pair Stripe sends for one payment, and
    // across the window where the claim is written but no response arrives.
    expect(init.headers['Idempotency-Key']).toBe('lapsed-stop-sub_1')
    // `cancel_at_period_end`, NOT an outright cancel: the subscriber keeps
    // the period they already paid for, and the merchant has a full cycle to
    // restore their plan — the flag is reversible until it fires.
    expect(String(init.body)).toBe('cancel_at_period_end=true')

    expect(storedSubscription().cancelAtPeriodEnd).toBe(true)
    expect(storedSubscription().lapsedStopReason).toBe('plan')
    // And the merchant is told why, once.
    expect(
      notifications.filter((entry) =>
        String(entry.title).includes('stopped renewing'),
      ),
    ).toHaveLength(1)
  })

  /**
   * THE MERCHANT IS TOLD WHAT IS TRUE (AGL-3432).
   *
   * The notice said "Restore your plan before it ends to keep billing them",
   * and nothing clears `cancel_at_period_end` when the plan comes back, so the
   * merchant was offered a remedy that does not exist. It also never said
   * whose subscription, to what, or on which site.
   */
  it('names the subscriber, product, site and end date, and promises no remedy', async () => {
    orgFixture = { ...LAPSED, timeZone: 'America/Chicago' }
    fetchMock.mockImplementation(async (url: any) => {
      if (String(url).includes('/v1/subscriptions/')) {
        return {
          ok: true,
          status: 200,
          // 2027-01-01T00:00:00Z: still December 31 in Chicago.
          json: async () => ({
            id: 'sub_1',
            cancel_at_period_end: true,
            cancel_at: 1_798_761_600,
          }),
        } as any
      }
      throw new Error(`Unexpected fetch to ${String(url)}`)
    })

    await deliver(RENEWAL_INVOICE)

    const stopped = notifications.filter((entry) =>
      String(entry.title).includes('stopped renewing'),
    )
    expect(stopped).toHaveLength(1)
    expect(stopped[0].title).toBe('A subscription on {site} stopped renewing')
    expect(stopped[0].body).toBe(
      "boxer@example.com's subscription to Monthly box on {site} will end on " +
        'December 31, 2026 instead of renewing, because your plan no longer ' +
        'includes storefront subscriptions. The subscriber keeps the ' +
        'period they already paid for. Restoring your plan does not restart ' +
        'this subscription.',
    )
    expect(stopped[0].body).not.toMatch(/keep billing/i)
  })

  /**
   * AGL-2258. `getOrgForHost(...).catch(() => null)` made a transient
   * Firestore failure indistinguishable from a lapsed org:
   * `checkEntitlement(null, …)` resolves through `resolveOrgEntitlements(null)`
   * to the FREE plan, so a moment of unavailability cancelled a HEALTHY
   * merchant's subscriber at period end and notified them their plan no longer
   * covered subscriptions.
   *
   * The two directions are wildly asymmetric. Skipping the stop costs Aglyn
   * one cycle at the wrong take rate and the next cycle re-asks; taking it
   * costs a paying merchant a subscriber, irreversibly, on a question nobody
   * actually answered.
   */
  it('does NOT stop when the org could not be READ', async () => {
    // The org itself is perfectly healthy — the read is what failed.
    orgFixture = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }
    orgReadError = new Error('DEADLINE_EXCEEDED')
    acceptStop()

    await deliver(RENEWAL_INVOICE)

    expect(stripeStopCalls()).toHaveLength(0)
    expect(storedSubscription().cancelAtPeriodEnd).toBeUndefined()
    expect(
      notifications.filter((entry) =>
        String(entry.title).includes('stopped renewing'),
      ),
    ).toHaveLength(0)
  })

  /**
   * POSITIVE CONTROL for the branch above: a null org we successfully READ is
   * still an answer, and still stops. AGL-2071's fail-closed against a missing
   * storefront is not what AGL-2258 relaxes.
   */
  it('POSITIVE CONTROL: a successfully-read missing org still stops', async () => {
    orgFixture = null
    acceptStop()

    await deliver(RENEWAL_INVOICE)

    expect(stripeStopCalls()).toHaveLength(1)
  })

  /**
   * The cycle in hand is money Stripe ALREADY took. Refusing to record it
   * would be AGL-1732 in reverse — a payment collected and filed nowhere —
   * and the box the subscriber paid for still has to ship.
   */
  it('still records the cycle and still ships the box', async () => {
    orgFixture = LAPSED
    acceptStop()

    await deliver(RENEWAL_INVOICE)

    expect(invoiceDocs()).toHaveLength(1)
    expect((invoiceDocs()[0] as any).paidCents).toBe(9000)
    const order = docs.get('hosts/host-1/orders/in_2') as any
    expect(order).toBeDefined()
    expect(order.status).toBe('paid')
    expect(order.channel).toBe('subscription')
  })

  /**
   * BOTH flags, because `checkout.ts` required both to create the
   * subscription. A Pro org that merely drops to Starter still has a
   * storefront — `commerce` is true there — and must still stop billing
   * subscribers, because Starter cannot sell a recurring product at all.
   * (Recurring products start at Pro since pricing v4, AGL-4126; they
   * started at Business before.)
   */
  it('stops a merchant who downgraded below recurring products', async () => {
    orgFixture = { id: 'org-1', plan: 'starter', ownerUid: 'owner-1' }
    acceptStop()

    await deliver(RENEWAL_INVOICE)

    expect(stripeStopCalls()).toHaveLength(1)
  })

  /**
   * Once-only across the `invoice.paid` / `invoice.payment_succeeded` pair
   * Stripe sends for ONE payment, and across any redelivery of either. The
   * claim marker is what enforces it — not the invoice-existence guard, which
   * the stop deliberately runs ahead of.
   */
  it('claims the stop once across the delivery pair and a redelivery', async () => {
    orgFixture = LAPSED
    acceptStop()

    await deliver(RENEWAL_INVOICE, 'invoice.payment_succeeded')
    await deliver(RENEWAL_INVOICE, 'invoice.paid')
    await deliver(RENEWAL_INVOICE, 'invoice.paid')

    expect(stripeStopCalls()).toHaveLength(1)
    expect(
      notifications.filter((entry) =>
        String(entry.title).includes('stopped renewing'),
      ),
    ).toHaveLength(1)
    // And the ledger still recorded the cycle exactly once.
    expect(invoiceDocs()).toHaveLength(1)
  })

  /**
   * A marker that outlived a FAILED call would leave the subscription billing
   * forever with the books saying it had been stopped — the exact fail-open
   * this issue is about, moved one level up.
   */
  it('releases the claim when Stripe refuses, so a later cycle retries', async () => {
    orgFixture = LAPSED
    fetchMock.mockImplementation(async (url: any) => {
      if (String(url).includes('/v1/subscriptions/')) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: { message: 'nope' } }),
        } as any
      }
      throw new Error(`Unexpected fetch to ${String(url)}`)
    })

    await deliver(RENEWAL_INVOICE)

    expect(stripeStopCalls()).toHaveLength(1)
    expect(storedSubscription().lapsedStopRequestedAtMs).toBeNull()
    expect(storedSubscription().cancelAtPeriodEnd).toBeUndefined()
    // Nothing was claimed, so the next cycle tries again rather than reading
    // its own marker and going quiet.
    acceptStop()
    await deliver({ ...RENEWAL_INVOICE, id: 'in_3' })
    expect(stripeStopCalls()).toHaveLength(2)
  })

  /**
   * A 5xx is a failure a redelivery can fix, so it must THROW rather than be
   * swallowed — the ledger write is idempotent on the invoice id, so Stripe's
   * retry re-runs the stop and nothing else.
   */
  it('throws on a transient Stripe failure so the delivery is retried', async () => {
    orgFixture = LAPSED
    fetchMock.mockImplementation(async (url: any) => {
      if (String(url).includes('/v1/subscriptions/')) {
        return { ok: false, status: 503, json: async () => ({}) } as any
      }
      throw new Error(`Unexpected fetch to ${String(url)}`)
    })

    await expect(deliver(RENEWAL_INVOICE)).rejects.toThrow(
      /stop lapsed subscription sub_1/,
    )
    expect(storedSubscription().lapsedStopRequestedAtMs).toBeNull()
  })

  /** An entitled merchant is never touched. */
  it('leaves an entitled storefront alone', async () => {
    await deliver(RENEWAL_INVOICE)

    expect(stripeStopCalls()).toHaveLength(0)
    expect(storedSubscription().cancelAtPeriodEnd).toBeUndefined()
    expect(invoiceDocs()).toHaveLength(1)
  })
})

/**
 * AGL-2289. `checkout.ts` sets `subscription_data[application_fee_percent]`
 * ONCE, at the sale, and nothing has ever revisited it. That parameter lives on
 * the Stripe SUBSCRIPTION and applies to every invoice it will ever raise, so
 * the rate a merchant was on the day a shopper subscribed is the rate they pay
 * forever — wrong in both directions:
 *
 *  - Sold on Starter (5% digital), merchant now on Advanced (0%): Aglyn keeps
 *    taking 5% of every cycle from a merchant whose plan takes none. An
 *    over-charge to find and refund.
 *  - Sold on Advanced (the parameter omitted), merchant now on Starter: Aglyn
 *    keeps taking nothing, on a destination charge whose processing fee it pays
 *    out of its own balance. Every cycle is a loss.
 *
 * A renewal is the only event a subscription raises, so it is the only place
 * this can be corrected.
 *
 * Since AGL-2655 the figure re-priced to is the plan's take PLUS Stripe's
 * processing cost folded into the rate, sized on the cycle's recurring goods.
 * `RENEWAL_INVOICE` bills $90.00 of goods (`total` 9000, no tax, no shipping),
 * so at the card rate, 2.9% + 30¢ (AGL-4198; 6% before), the pass-through is
 * `2.9 + 0.30 ÷ 90` = 3.23…%, rounded UP to 3.24%. Pro digital (1%) re-prices
 * to 4.24%. Custom (0%) re-prices to what Stripe charges the platform for the
 * cycle, the card and the payout, 3.77%, since a 0% take cannot pay the payout.
 * Neither re-prices to "unset", because the pass-through is owed on every tier.
 */
describe('the platform fee follows the plan (AGL-2289, AGL-2655)', () => {
  const DIGITAL_SOLD = {
    ...SOLD_SUBSCRIPTION,
    lineItems: [
      { ...SOLD_SUBSCRIPTION.lineItems[0], productType: 'digital' },
    ],
  }

  function sellDigital(appliedFeePct?: number) {
    docs.set('hosts/host-1/products/product-1', {
      name: 'Monthly zine',
      type: 'digital',
      subscription: { interval: 'month' },
      variants: [{ id: 'large', priceUsd: 50, inventory: null }],
    })
    docs.set('hosts/host-1/subscriptions/sub_1', {
      ...DIGITAL_SOLD,
      ...(appliedFeePct === undefined ? {} : { appliedFeePct }),
    })
  }

  function repriceBody() {
    return String((feeRepriceCalls()[0]?.[1] as any)?.body ?? '')
  }

  it('lowers a stale 5% take to the merchant’s current 0% plus the pass-through', async () => {
    // Sold on Starter, merchant is now on a 0% plan. The take goes to zero;
    // the card cost does not, because Aglyn still pays Stripe for the charge.
    sellDigital(5)
    orgFixture = { id: 'org-1', plan: 'enterprise', ownerUid: 'owner-1' }

    await deliver(RENEWAL_INVOICE)

    expect(feeRepriceCalls()).toHaveLength(1)
    expect(repriceBody()).toBe('application_fee_percent=3.77')
    expect(storedSubscription().appliedFeePct).toBe(3.77)
  })

  it('raises a stale 0% to the merchant’s current rate plus the pass-through', async () => {
    // Sold on Advanced before the pass-through existed (nothing was ever
    // sent), merchant is now on Pro's 1%.
    sellDigital(0)
    orgFixture = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }

    await deliver(RENEWAL_INVOICE)

    expect(feeRepriceCalls()).toHaveLength(1)
    expect(repriceBody()).toBe('application_fee_percent=4.24')
    expect(storedSubscription().appliedFeePct).toBe(4.24)
  })

  it('carries a subscription sold at the bare take onto the pass-through', async () => {
    // Sold on Business before AGL-2655: the 2% take was sent and recorded,
    // and the plan has not changed. The stored rate still disagrees with the
    // figure now owed, so the one pass re-prices it — no backfill.
    sellDigital(2)
    orgFixture = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }

    await deliver(RENEWAL_INVOICE)

    expect(feeRepriceCalls()).toHaveLength(1)
    expect(repriceBody()).toBe('application_fee_percent=4.24')
    expect(storedSubscription().appliedFeePct).toBe(4.24)
  })

  it('sizes the pass-through on the sale’s recurring goods when the invoice bills a fraction', async () => {
    // A proration invoice bills a slice of the cycle. A percent sized on the
    // slice would be applied to the NEXT full cycle and over-recover on it,
    // so the sale's own lines ($50 × 2 = $100) size it instead: 4.20% (1% + 3.20%), not
    // the 32.9% a $1 slice would give.
    sellDigital(undefined)
    orgFixture = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }

    await deliver({
      ...RENEWAL_INVOICE,
      id: 'in_prorated',
      billing_reason: 'subscription_update',
      amount_paid: 100,
      subtotal: 100,
      total: 100,
      application_fee_amount: 2,
      lines: {
        data: [
          {
            amount: 100,
            quantity: 2,
            description: 'Remaining time on 2 × Monthly box',
            proration: true,
            price: { unit_amount: 5000, recurring: { interval: 'month' } },
            period: { start: 1800000000, end: 1802678400 },
          },
        ],
      },
    })

    expect(repriceBody()).toBe('application_fee_percent=4.2')
  })

  it('leaves the rate alone when neither the invoice nor the sale can size the pass-through', async () => {
    // A proration invoice bills a slice, and this sale recorded no lines to
    // fall back on. A percent sized on nothing is zero, and zero would UNSET
    // the fee on Stripe — so the stale 2% stands until a full cycle can size
    // it, rather than being cleared on a doubt.
    docs.set('hosts/host-1/products/product-1', {
      name: 'Monthly zine',
      type: 'digital',
      subscription: { interval: 'month' },
      variants: [{ id: 'large', priceUsd: 50, inventory: null }],
    })
    docs.set('hosts/host-1/subscriptions/sub_1', {
      ...DIGITAL_SOLD,
      lineItems: [],
      appliedFeePct: 2,
    })
    orgFixture = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }

    await deliver({
      ...RENEWAL_INVOICE,
      id: 'in_prorated_blind',
      billing_reason: 'subscription_update',
      amount_paid: 100,
      subtotal: 100,
      total: 100,
      application_fee_amount: 2,
      lines: {
        data: [
          {
            amount: 100,
            quantity: 2,
            description: 'Remaining time on 2 × Monthly box',
            proration: true,
            price: { unit_amount: 5000, recurring: { interval: 'month' } },
            period: { start: 1800000000, end: 1802678400 },
          },
        ],
      },
    })

    expect(feeRepriceCalls()).toHaveLength(0)
    expect(storedSubscription().appliedFeePct).toBe(2)
  })

  it('re-prices a subscription sold before this shipped', async () => {
    // No `appliedFeePct` at all reads as UNKNOWN, never as agreement — which
    // is what makes this self-healing rather than needing a backfill.
    sellDigital(undefined)
    orgFixture = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }

    await deliver(RENEWAL_INVOICE)

    expect(repriceBody()).toBe('application_fee_percent=4.24')
  })

  it('treats a malformed stored rate as unknown', async () => {
    docs.set('hosts/host-1/products/product-1', {
      name: 'Monthly zine',
      type: 'digital',
      subscription: { interval: 'month' },
      variants: [{ id: 'large', priceUsd: 50, inventory: null }],
    })
    docs.set('hosts/host-1/subscriptions/sub_1', {
      ...DIGITAL_SOLD,
      appliedFeePct: 'two',
    })
    orgFixture = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }

    await deliver(RENEWAL_INVOICE)

    expect(repriceBody()).toBe('application_fee_percent=4.24')
  })

  /**
   * THE NOT-CHARGED BRANCH, and the one an "it re-prices" test alone leaves
   * unproven: a rate that already agrees makes NO Stripe call. Without this the
   * feature would be satisfied by a handler that POSTs on every single cycle.
   */
  it('POSITIVE CONTROL: an agreeing rate makes no Stripe call at all', async () => {
    sellDigital(4.24)
    orgFixture = { id: 'org-1', plan: 'pro', ownerUid: 'owner-1' }

    await deliver(RENEWAL_INVOICE)

    expect(feeRepriceCalls()).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not re-price a LAPSED org — it stops it instead', async () => {
    sellDigital(5)
    orgFixture = {
      id: 'org-1',
      plan: 'pro',
      ownerUid: 'owner-1',
      subscription: { status: 'canceled' },
    }

    await deliver(RENEWAL_INVOICE)

    expect(stopCalls()).toHaveLength(1)
    expect(feeRepriceCalls()).toHaveLength(0)
  })

  it('does not re-price against an org it could not READ', async () => {
    // The AGL-2258 asymmetry, held here too: an unreadable org resolves to the
    // free plan, and re-pricing against it would take Starter's rate off a
    // merchant on Advanced.
    sellDigital(5)
    orgReadError = new Error('DEADLINE_EXCEEDED')

    await deliver(RENEWAL_INVOICE)

    expect(feeRepriceCalls()).toHaveLength(0)
    expect(stopCalls()).toHaveLength(0)
  })
})

