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
import { orderListFields } from '../model/order-list-fields'

/**
 * The store's sample data (AGL-4285): three draft products, three online
 * orders at different stages, one register sale and two quotes, so Products,
 * Orders, Quotes and the register's day all show what they do on a new site.
 *
 * Written directly, never through checkout, the register or the quote route,
 * so nothing raises an order event, takes a number from the store's counter,
 * reaches Stripe, schedules a review request or mails anybody. Every order
 * has no `number`, so its label is the end of its id (`#S-1001`) and the
 * store's first real order is still #1; every product is a draft and a
 * sample, which the storefront never reads; every customer is at the sample
 * domain the mail sender drops.
 */

type Doc = Record<string, unknown>

const NOTE = SAMPLE_DATA_NOTE

/** Sample ids: fixed, so a retried seed writes nothing twice. */
const PRODUCT = { tee: 'sample-product-tee', mug: 'sample-product-mug', guide: 'sample-product-guide' } as const

interface SampleProduct {
  id: string
  name: string
  slug: string
  type: 'physical' | 'digital'
  priceCents: number
  body: string
  tags: string[]
  sizes?: string[]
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
  },
  {
    id: PRODUCT.mug,
    name: 'Sample: Ceramic Mug',
    slug: 'sample-ceramic-mug',
    type: 'physical',
    priceCents: 1600,
    body: 'A 12 oz ceramic mug, dishwasher safe.',
    tags: ['gifts'],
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

  for (const product of PRODUCTS) {
    const variants = product.sizes
      ? product.sizes.map((size) => ({ id: size, options: { Size: size }, priceUsd: product.priceCents / 100, inventory: null }))
      : [{ id: 'default', priceUsd: product.priceCents / 100, inventory: null }]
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
      categoryIds: [],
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

  return docs
}

/** The store's provider behind core's `core.sample-data`. */
export function commerceSampleDataProvider(
  firestore: () => FirebaseFirestore.Firestore = () => firebaseAdmin.app().firestore(),
): PluginSampleDataProvider {
  const collections = (scope: SampleDataScope) => {
    const host = firestore().collection('hosts').doc(scope.hostId)
    return [host.collection('products'), host.collection('orders')]
  }
  return {
    label: 'Products, orders, quotes and a register sale',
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
