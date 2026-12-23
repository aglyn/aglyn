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

import {
  SAMPLE_DATA_NOTE,
  SAMPLE_PEOPLE,
  type SamplePerson,
  type PluginSampleDataProvider,
  type SampleDataScope,
  type SampleDataSite,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import {
  countSampleDocs,
  deleteSampleDocs,
  sampleClock,
  writeSampleDocs,
  type SampleDocWrite,
} from '@aglyn/tenant-data-admin/server/sample-data'
import { productSearchFields, productStockFields } from '../model/commerce'
import { formatOrderNumber } from '../model/commerce-orders'
import { orderListFields } from '../model/order-list-fields'

/**
 * The store's sample data (AGL-4285): three draft products in a category,
 * three online orders at different stages, one register sale, two quotes, an
 * unsent invoice, a return asked for on one order, a switched-off discount
 * code and the stock history behind it all, so Products, Categories, Orders,
 * Invoices, Quotes, Returns, Discounts, Stock movements and the register's day
 * all show what they do on a new site.
 *
 * Written directly, never through checkout, the register or the quote route,
 * so nothing raises an order event, takes a number from the store's counter,
 * reaches Stripe, schedules a review request or mails anybody. Every order
 * has no `number`, so its label is the end of its id (`#S-1001`) and the
 * store's first real order is still #1; every product is a draft and a
 * sample, which the storefront never reads; every customer is at the sample
 * domain the mail sender drops.
 *
 * The rest is as inert: the discount is switched off and the checkout's
 * resolver never reads a sample one; the invoice has never been sent and its
 * send and pay link refuse a sample; the return's actions and the buyer's
 * return page refuse a sample order; the stock history is the ledger of the
 * sample orders above, and the stock reconciler passes sample orders over.
 *
 * Not seeded: gift cards. A gift card is stored value a buyer can spend, so a
 * sample one would be money on the books the store never took.
 */

type Doc = Record<string, unknown>

const NOTE = SAMPLE_DATA_NOTE

/** Sample ids: fixed, so a retried seed writes nothing twice. */
const PRODUCT = { tee: 'sample-product-tee', mug: 'sample-product-mug', guide: 'sample-product-guide' } as const

/** The sample category the two physical products sit in. */
export const SAMPLE_CATEGORY_ID = 'sample-category-merch'
/** The switched-off sample discount. */
export const SAMPLE_DISCOUNT_ID = 'sample-discount-welcome'
/** The unsent sample invoice: a draft order, as every invoice is. */
export const SAMPLE_INVOICE_ID = 'sample-invoice-S-1007'
/** The sample return, asked for on the first sample order. */
export const SAMPLE_RETURN_ID = 'sample-return-S-1001'

interface SampleProduct {
  id: string
  name: string
  slug: string
  type: 'physical' | 'digital'
  priceCents: number
  body: string
  tags: string[]
  sizes?: string[]
  /**
   * Units on the shelf per variant, before the sample orders took theirs:
   * tracked, so Stock movements has a history to show. The count written is
   * this less what the sample orders sold, which the ledger rows say.
   */
  restocked?: number
}

const PRODUCTS: readonly SampleProduct[] = [
  {
    id: PRODUCT.tee,
    name: 'Sample: Classic T-shirt',
    slug: 'sample-classic-t-shirt',
    type: 'physical',
    priceCents: 2400,
    body: 'A soft cotton tee with your logo on the front. Sizes S to XL.',
    tags: ['apparel'],
    sizes: ['S', 'M', 'L', 'XL'],
    restocked: 6,
  },
  {
    id: PRODUCT.mug,
    name: 'Sample: Ceramic Mug',
    slug: 'sample-ceramic-mug',
    type: 'physical',
    priceCents: 1600,
    body: 'A 12 oz ceramic mug, dishwasher safe.',
    tags: ['gifts'],
    restocked: 24,
  },
  {
    id: PRODUCT.guide,
    name: 'Sample: Getting Started Guide (PDF)',
    slug: 'sample-getting-started-guide',
    type: 'digital',
    priceCents: 900,
    body: 'A downloadable guide, delivered by email after purchase.',
    tags: ['digital'],
  },
]

const productById = Object.fromEntries(PRODUCTS.map((product) => [product.id, product]))

/** The sample customers: reserved addresses and 555-01xx numbers only. */
const PEOPLE = SAMPLE_PEOPLE
type Person = SamplePerson

const addressOf = (person: Person) => ({
  name: person.name.replace('Sample: ', ''),
  line1: '100 Sample St',
  city: person.city,
  state: person.state,
  postalCode: person.postalCode,
  country: 'US',
})

function line(productId: string, quantity = 1, variantId = 'default') {
  const product = productById[productId]
  return {
    productId,
    name: product.name,
    variantId,
    ...(variantId !== 'default' ? { variantLabel: variantId } : {}),
    productType: product.type,
    requiresShipping: product.type === 'physical',
    quantity,
    unitAmountCents: product.priceCents,
  }
}

function totals(lines: ReadonlyArray<ReturnType<typeof line>>, shippingCents = 0) {
  const itemsCents = lines.reduce((sum, entry) => sum + entry.unitAmountCents * entry.quantity, 0)
  const taxCents = Math.round(itemsCents * 0.0825)
  return { itemsCents, shippingCents, taxCents, discountCents: 0, feeCents: 0, totalCents: itemsCents + shippingCents + taxCents }
}

const event = (atMs: number, kind: string, detail: string) => ({ atMs, event: kind, detail })

/** Every sample document the store writes, by path. Pure, so a spec reads exactly what a seed writes. */
export function commerceSampleDocs(site: SampleDataSite): Array<{ path: string; data: Doc }> {
  const { nowMs, ago } = sampleClock(site.now)
  const { Timestamp } = firebaseAdmin.firestore
  const ts = (ms: number) => Timestamp.fromMillis(ms)
  const docs: Array<{ path: string; data: Doc }> = []
  const host = `hosts/${site.hostId}`

  /** What the sample sales took off each tracked variant, `productId|variantId` → units. */
  const sold = new Map<string, number>()
  /** The stock history: a restock, the sales, one damaged unit. Ids fixed, as every sample's. */
  const ledger: Array<{ id: string; data: Doc }> = []
  const movement = (id: string, data: { productId: string; variantId: string; delta: number; reason: string; atMs: number; orderId?: string }) =>
    ledger.push({ id: `sample-stock-${id}`, data: { ...data, note: NOTE } })
  /** One mug broke on the shelf: a hand adjustment, so the history shows one. */
  const damaged = new Map<string, number>([[`${PRODUCT.mug}|default`, 1]])
  movement('damage-mug-default', { productId: PRODUCT.mug, variantId: 'default', delta: -1, reason: 'damage', atMs: ago(9, 17) })

  const pushProducts = () => {
  for (const product of PRODUCTS) {
    const stock = (variantId: string) => {
      if (product.restocked == null) return null
      return Math.max(0, product.restocked - (sold.get(`${product.id}|${variantId}`) ?? 0) - (damaged.get(`${product.id}|${variantId}`) ?? 0))
    }
    const variants = product.sizes
      ? product.sizes.map((size) => ({ id: size, options: { Size: size }, priceUsd: product.priceCents / 100, inventory: stock(size) }))
      : [{ id: 'default', priceUsd: product.priceCents / 100, inventory: stock('default') }]
    if (product.restocked != null) {
      for (const variant of variants) {
        movement(`restock-${product.id.replace('sample-product-', '')}-${variant.id}`, {
          productId: product.id,
          variantId: variant.id,
          delta: product.restocked,
          reason: 'restock',
          atMs: ago(30, 15),
        })
      }
    }
    const data: Doc = {
      name: product.name,
      slug: product.slug,
      type: product.type,
      // A draft, and a sample: in Products with its tag, never on the site.
      status: 'draft',
      description: `${NOTE}\n\n${product.body}`,
      ...(product.sizes ? { options: [{ name: 'Size', values: product.sizes }] } : {}),
      variants,
      mediaUrls: [],
      tags: ['sample', ...product.tags],
      categoryIds: product.type === 'physical' ? [SAMPLE_CATEGORY_ID] : [],
      collectionIds: [],
      relatedProductIds: [],
      posQuickKey: false,
      sellOnline: true,
      oversellPolicy: 'deny',
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      createdAt: ts(nowMs),
      updatedAt: ts(nowMs),
      deletedAt: null,
      ...productSearchFields({ name: product.name, variants: variants as never }),
      ...productStockFields({ variants: variants as never, oversellPolicy: 'deny' }),
    }
    docs.push({ path: `${host}/products/${product.id}`, data })
  }
  }

  const order = (input: {
    id: string
    who: Person
    status: string
    channel?: 'online' | 'pos'
    lines: Array<ReturnType<typeof line>>
    at: number
    timeline: Doc[]
    extra?: Doc
  }) => {
    const shipping = input.channel !== 'pos' && input.lines.some((entry) => entry.requiresShipping)
    const sums = totals(input.lines, shipping ? 800 : 0)
    const data: Doc = {
      channel: input.channel ?? 'online',
      status: input.status,
      // Test mode in the books: never a live sale.
      livemode: false,
      currency: 'usd',
      taxMode: 'manual',
      lineItems: input.lines,
      totals: sums,
      requiresShipping: shipping,
      customerEmail: input.who.email,
      customerName: input.who.name,
      customerPhone: input.who.phone,
      ...(shipping ? { shippingAddress: addressOf(input.who), billingAddress: addressOf(input.who) } : {}),
      note: NOTE,
      timeline: input.timeline,
      // Never owed a review request: the hourly sweep reads only `reviewRequestDueAtMs`.
      reviewRequest: { state: 'skipped', reason: 'sample', atMs: nowMs },
      createdAtMs: input.at,
      updatedAtMs: Number(input.timeline[input.timeline.length - 1]?.['atMs'] ?? input.at),
      createdAt: ts(input.at),
      ...input.extra,
    }
    Object.assign(data, orderListFields(data, input.id))
    docs.push({ path: `${host}/orders/${input.id}`, data })
    // A sale took its units off the shelf, and the history says so: the
    // reconciler would otherwise read the order as one that never did.
    input.lines.forEach((entry, index) => {
      if (productById[entry.productId]?.restocked == null) return
      const key = `${entry.productId}|${entry.variantId}`
      sold.set(key, (sold.get(key) ?? 0) + entry.quantity)
      movement(`sale-${input.id.replace('sample-order-', '')}-${index}`, {
        productId: entry.productId,
        variantId: entry.variantId,
        delta: -entry.quantity,
        reason: 'sale',
        orderId: input.id,
        atMs: input.at,
      })
    })
  }

  {
    const at = ago(12)
    order({
      id: 'sample-order-S-1001',
      who: PEOPLE.jordan,
      status: 'delivered',
      at,
      lines: [line(PRODUCT.tee, 2, 'M'), line(PRODUCT.mug)],
      timeline: [
        event(at, 'paid', 'Paid online (sample: no payment was taken)'),
        event(ago(10), 'fulfilled', 'Shipped with USPS'),
        event(ago(7), 'delivered', 'Delivered'),
        event(ago(5), 'return-requested', '1 × Sample: Classic T-shirt (M)'),
      ],
      extra: {
        fulfillments: [
          { id: 'f-sample-1001', lineItemIds: [0, 1], lines: [{ lineItemId: 0, quantity: 2 }, { lineItemId: 1, quantity: 1 }], carrier: 'USPS', trackingNumber: 'SAMPLE0000001001', trackingStatus: 'delivered', trackingStatusAtMs: ago(7), notify: false, atMs: ago(10) },
        ],
      },
    })
  }
  {
    const at = ago(4)
    order({
      id: 'sample-order-S-1002',
      who: PEOPLE.priya,
      status: 'fulfilled',
      at,
      lines: [line(PRODUCT.mug, 3)],
      timeline: [event(at, 'paid', 'Paid online (sample: no payment was taken)'), event(ago(2), 'fulfilled', 'Shipped with UPS')],
      extra: {
        fulfillments: [
          { id: 'f-sample-1002', lineItemIds: [0], lines: [{ lineItemId: 0, quantity: 3 }], carrier: 'UPS', trackingNumber: 'SAMPLE0000001002', trackingStatus: 'in_transit', trackingStatusAtMs: ago(1), notify: false, atMs: ago(2) },
        ],
      },
    })
  }
  {
    const at = ago(0, 14)
    order({
      id: 'sample-order-S-1003',
      who: PEOPLE.marcus,
      status: 'paid',
      at,
      lines: [line(PRODUCT.tee, 1, 'L'), line(PRODUCT.guide)],
      timeline: [event(at, 'paid', 'Paid online (sample: no payment was taken). Ready to pack.')],
    })
  }
  {
    const at = ago(1, 19)
    const lines = [line(PRODUCT.mug, 2)]
    const sums = totals(lines)
    order({
      id: 'sample-order-S-1004',
      who: PEOPLE.elena,
      status: 'fulfilled',
      channel: 'pos',
      at,
      lines,
      timeline: [event(at, 'paid', 'Paid in cash at the register (sample)')],
      extra: {
        payments: [{ id: 'sample-cash-1004', method: 'cash', amountCents: sums.totalCents, status: 'succeeded', atMs: at, settledAtMs: at }],
        receiptRequest: { channel: 'none', atMs: at },
      },
    })
  }

  const quote = (input: { id: string; who: Person; stage: 'draft' | 'sent'; created: number; sentAt?: number; lines: Array<ReturnType<typeof line>>; notes: string }) => {
    const sums = totals(input.lines)
    const timeline: Doc[] = [event(input.created, 'quote', `Quote created by ${site.siteName}`)]
    if (input.sentAt) timeline.push(event(input.sentAt, 'quote-sent', 'Sample quote: nothing was emailed'))
    docs.push({
      path: `${host}/orders/${input.id}`,
      data: {
        status: 'pending',
        channel: 'quote',
        lineItems: input.lines,
        totals: sums,
        taxMode: 'manual',
        currency: 'usd',
        livemode: false,
        timeline,
        // No top-level `createdAtMs`, as a real quote has none until it is
        // paid: the Orders list's queries leave an unpaid quote out by it.
        quote: {
          stage: input.stage,
          revision: 1,
          customer: { name: input.who.name, email: input.who.email, emailLower: input.who.email, phone: input.who.phone },
          billTo: addressOf(input.who),
          shipTo: addressOf(input.who),
          notes: `${NOTE} ${input.notes}`,
          terms: 'Prices hold for 30 days.',
          discount: null,
          shipping: null,
          tax: { kind: 'rate', pct: 8.25, label: 'Sales tax' },
          requireProofApproval: false,
          proofs: [],
          responses: [],
          approval: null,
          approvedRevision: null,
          linkVersion: 1,
          sends: [],
          emailThread: null,
          createdAtMs: input.created,
          updatedAtMs: input.sentAt ?? input.created,
          createdBy: site.uid,
          updatedBy: site.uid,
        },
      },
    })
  }
  quote({ id: 'sample-quote-S-1005', who: PEOPLE.priya, stage: 'sent', created: ago(3, 15), sentAt: ago(3, 16), lines: [line(PRODUCT.tee, 25, 'L')], notes: 'Team shirts for a spring event, 25 large.' })
  quote({ id: 'sample-quote-S-1006', who: PEOPLE.jordan, stage: 'draft', created: ago(0, 15), lines: [line(PRODUCT.mug, 12)], notes: 'A dozen mugs for an office gift.' })

  // An invoice is a draft order (`channel: 'draft'`): this one is unsent, so
  // it carries no `invoice.sends`, and its send and pay link refuse a sample.
  {
    const at = ago(2, 15)
    const lines = [line(PRODUCT.mug, 6)]
    const data: Doc = {
      status: 'pending',
      channel: 'draft',
      livemode: false,
      currency: 'usd',
      taxMode: 'manual',
      lineItems: lines,
      totals: totals(lines),
      requiresShipping: true,
      customerEmail: PEOPLE.elena.email,
      customerName: PEOPLE.elena.name,
      customerPhone: PEOPLE.elena.phone,
      // Ships nothing until a real invoice offers a rate: no payment page can open on it.
      draftShipping: { countries: [], options: [] },
      note: `${NOTE} Six mugs for the front desk, to be invoiced.`,
      timeline: [event(at, 'draft', `Draft created by ${site.siteName} (sample: never sent)`)],
      createdAtMs: at,
      updatedAtMs: at,
      createdAt: ts(at),
    }
    Object.assign(data, orderListFields(data, SAMPLE_INVOICE_ID))
    docs.push({ path: `${host}/orders/${SAMPLE_INVOICE_ID}`, data })
  }

  // A return the buyer asked for on the first order, waiting on the store.
  {
    const at = ago(5)
    const returnLine = { lineItemId: 0, quantity: 1, reason: 'size_or_fit', name: productById[PRODUCT.tee].name }
    docs.push({
      path: `${host}/returns/${SAMPLE_RETURN_ID}`,
      data: {
        orderId: 'sample-order-S-1001',
        orderNumber: formatOrderNumber({}, 'sample-order-S-1001'),
        customerEmail: PEOPLE.jordan.email,
        customerName: PEOPLE.jordan.name,
        lines: [returnLine],
        status: 'requested',
        requestedBy: 'buyer',
        customerNote: 'The medium runs a little small. Could I send one back?',
        merchantNote: NOTE,
        timeline: [event(at, 'requested', 'Requested by the buyer: 1 × Sample: Classic T-shirt (M)')],
        createdAtMs: at,
        updatedAtMs: at,
      },
    })
  }

  // A category for the physical products, so Categories shows its tree.
  docs.push({
    path: `${host}/productCategories/${SAMPLE_CATEGORY_ID}`,
    data: { name: 'Sample: Merch', slug: 'sample-merch', parentId: null, order: 0, createdAtMs: nowMs, updatedAtMs: nowMs },
  })

  // A code, switched off: the resolver never reads a sample one either way.
  docs.push({
    path: `${host}/discounts/${SAMPLE_DISCOUNT_ID}`,
    data: {
      name: 'Sample: 10% off a first order',
      code: 'SAMPLE10',
      kind: 'percent',
      valuePct: 10,
      minSubtotalCents: 2000,
      enabled: false,
      redemptions: 0,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    },
  })

  pushProducts()
  for (const { id, data } of ledger) docs.push({ path: `${host}/inventoryAdjustments/${id}`, data })

  // Two reviews waiting in the moderation queue. Pending, never approved:
  // only approved reviews reach the storefront, and the moderation card
  // refuses to approve a sample, so a made-up review is never published.
  const review = (id: string, who: Person, productId: string, rating: number, body: string, days: number) =>
    docs.push({
      path: `${host}/reviews/${id}`,
      data: {
        productId,
        rating,
        body,
        authorName: who.name,
        authorEmail: who.email,
        verified: false,
        status: 'pending',
        createdAtMs: ago(days),
      },
    })
  review('sample-review-tee', SAMPLE_PEOPLE.jordan, PRODUCT.tee, 5, 'Soft, fits true to size, and it held up in the wash.', 6)
  review('sample-review-mug', SAMPLE_PEOPLE.priya, PRODUCT.mug, 4, 'Great mug. I wish it came in a bigger size.', 3)

  return docs
}

/** What the store's samples are, for the banner. */
export const COMMERCE_SAMPLE_DATA_LABEL = 'Products, orders, invoices, quotes, returns, reviews and a discount'

/** The store's provider behind core's `core.sample-data`. */
export function commerceSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const collections = (scope: SampleDataScope) => {
    const host = firestore().collection('hosts').doc(scope.hostId)
    return [
      host.collection('products'),
      host.collection('orders'),
      host.collection('returns'),
      host.collection('productCategories'),
      host.collection('discounts'),
      host.collection('inventoryAdjustments'),
      host.collection('reviews'),
    ]
  }
  return {
    label: COMMERCE_SAMPLE_DATA_LABEL,
    async seed(site) {
      const db = firestore()
      const writes: SampleDocWrite[] = commerceSampleDocs(site).map(({ path, data }) => ({ ref: db.doc(path), data }))
      return writeSampleDocs(writes)
    },
    async remove(scope) {
      let removed = 0
      for (const collection of collections(scope)) removed += await deleteSampleDocs(collection, firestore())
      return removed
    },
    async count(scope) {
      let count = 0
      for (const collection of collections(scope)) count += await countSampleDocs(collection)
      return count
    },
  }
}
