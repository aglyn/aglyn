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

import type { PluginApiHandler } from '@aglyn/aglyn/server'
import { memberNameSearchFields, memberSearchTokens } from './member-name-search'
import * as Aglyn from '@aglyn/aglyn/server'
import * as CommerceModel from '../model'
import { firebaseAdmin } from '@aglyn/tenant-data-admin'
import { digitalDownloadLinks } from './download'
import { requireActiveMember } from './membership'

export interface AccountOrderView {
  id: string
  number: string
  status: CommerceModel.OrderStatus
  totalCents: number
  createdAtMs: number
  itemsSummary: string
  tracking?: { carrier?: string; trackingNumber?: string }
}

/** How many of each subscription's invoices the account page lists. */
export const ACCOUNT_INVOICE_WINDOW = 12

export interface AccountSubscriptionView {
  id: string
  productName: string
  status: string
  currentPeriodEndMs: number | null
  paidThroughMs?: number
  cancelAtPeriodEnd?: true
  /** What each cycle charges, tax included: what the subscriber pays. */
  priceCents?: number
  interval?: CommerceModel.SubscriptionBillingInterval
  invoices: Array<{
    id: string
    paidAtMs: number
    paidCents: number
    currency: string
    number?: string
    /** Stripe's hosted invoice, which carries the receipt download. */
    url?: string
  }>
}

/**
 * Member account (AGL-294): profile + address book + order history for
 * the signed-in site member (AGL-109 session cookie). Orders match by
 * the member's email — guest purchases made with the same address show
 * up too, which is what buyers expect.
 */
export const membershipAccountHandler: PluginApiHandler = async (req, res) => {
  const hostId = String(
    (req.method === 'GET' ? req.query.hostId : req.body?.hostId) ?? '',
  )
  if (!hostId) return res.status(400).json({ error: 'Missing hostId' })

  try {
    // Suspension gate (AGL-546/550): the shared guard 401s stale
    // sessions and 403s suspended members with the cookie cleared, so
    // the site stops presenting a signed-in shell; the account block
    // treats any non-OK response as signed-out, the graceful path here.
    const auth = await requireActiveMember(req, res, hostId)
    if (!auth) return
    const { memberId, member: memberSnapshot } = auth
    const firestore = firebaseAdmin.app().firestore()
    const hostRef = firestore.collection('hosts').doc(hostId)
    const memberRef = hostRef.collection('siteMembers').doc(memberId)

    if (req.method === 'POST') {
      const displayName = String(req.body?.displayName ?? '').slice(0, 80)
      const addresses = Array.isArray(req.body?.addresses)
        ? (req.body.addresses as CommerceModel.OrderAddress[]).slice(0, 5).map(
            (address) => ({
              name: String(address.name ?? '').slice(0, 80),
              line1: String(address.line1 ?? '').slice(0, 120),
              line2: String(address.line2 ?? '').slice(0, 120),
              city: String(address.city ?? '').slice(0, 80),
              state: String(address.state ?? '').slice(0, 40),
              postalCode: String(address.postalCode ?? '').slice(0, 20),
              country: String(address.country ?? '').slice(0, 2).toUpperCase(),
            }),
          )
        : undefined
      await memberRef.set(
        {
          ...(displayName
            ? {
                ...memberNameSearchFields(displayName),
                // The Site users list's search reads the new name beside
                // the address the member signed up with (AGL-3321).
                searchTokens: memberSearchTokens(
                  displayName,
                  String(memberSnapshot.get('email') ?? ''),
                ),
              }
            : {}),
          ...(addresses ? { addresses } : {}),
        },
        { merge: true },
      )
    }

    const email = String(memberSnapshot.get('email') ?? '')
    const ordersSnapshot = await hostRef
      .collection('orders')
      .where('customerEmail', '==', email)
      .limit(25)
      .get()
    const orders: AccountOrderView[] = ordersSnapshot.docs
      .map((docSnapshot) => {
        const order = CommerceModel.liftLegacyOrder(docSnapshot.data() as any)
        const latestFulfillment = (order.fulfillments ?? []).slice(-1)[0]
        return {
          id: docSnapshot.id,
          number: CommerceModel.formatOrderNumber(order, docSnapshot.id),
          status: order.status,
          totalCents:
            order.totals?.totalCents ?? Number(order.amountCents ?? 0),
          createdAtMs:
            order.createdAtMs ??
            ((docSnapshot.get('createdAt')?.seconds ?? 0) * 1000 || 0),
          itemsSummary: (order.lineItems ?? [])
            .map((line) => `${line.quantity}× ${line.name}`)
            .join(', ')
            .slice(0, 140),
          ...(latestFulfillment?.trackingNumber
            ? {
                tracking: {
                  carrier: latestFulfillment.carrier,
                  trackingNumber: latestFulfillment.trackingNumber,
                },
              }
            : {}),
        }
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs)

    // Digital downloads (AGL-302): tokened links for digital lines on
    // paid orders; files resolve to the product's current list, ONE LINK PER
    // FILE (AGL-4277). `url` stays the first file's link for a page that was
    // loaded before `files` existed.
    const downloads: Array<{
      orderId: string
      productId: string
      productName: string
      url: string
      files: Array<{ fileName: string; url: string }>
      licenseKeys?: string[]
    }> = []
    const digitalProductIds = [
      ...new Set(
        ordersSnapshot.docs.flatMap((docSnapshot) =>
          (
            CommerceModel.liftLegacyOrder(docSnapshot.data() as any)
              .lineItems ?? []
          )
            .filter((line) => line.productType === 'digital' && line.productId)
            .map((line) => line.productId),
        ),
      ),
    ]
    const digitalFilesByProduct = new Map(
      await Promise.all(
        digitalProductIds.map(async (productId) => {
          const snapshot = await hostRef
            .collection('products')
            .doc(productId)
            .get()
          return [
            productId,
            CommerceModel.liftLegacyProduct((snapshot.data() ?? {}) as never)
              .digitalFiles ?? [],
          ] as const
        }),
      ),
    )
    for (const docSnapshot of ordersSnapshot.docs) {
      const order = CommerceModel.liftLegacyOrder(docSnapshot.data() as any)
      if (!CommerceModel.orderEntitlesProduct(order, 'any')) continue
      const orderKeys = (docSnapshot.get('licenseKeys') ?? {}) as Record<
        string,
        string[]
      >
      for (const line of order.lineItems ?? []) {
        if (line.productType !== 'digital') continue
        // PER LINE (AGL-2454). The status test above only ever moved on a FULL
        // refund, so this page went on listing the download link AND the
        // licence key for a line the merchant had refunded. The key string is
        // the one thing here that cannot be taken back once mailed — which is
        // exactly why it is retired from the pool rather than reissued — so
        // removing it from the account page is the only withdrawal available.
        if (!CommerceModel.orderEntitlesProduct(order, line.productId)) continue
        const links = digitalDownloadLinks({
          origin: '',
          hostId,
          orderId: docSnapshot.id,
          productId: line.productId,
          files: digitalFilesByProduct.get(line.productId),
        })
        downloads.push({
          orderId: docSnapshot.id,
          productId: line.productId,
          productName: line.name,
          ...(orderKeys[line.productId]?.length
            ? { licenseKeys: orderKeys[line.productId] }
            : {}),
          url: links[0].url,
          files: links.map((link) => ({
            fileName: link.fileName,
            url: link.url,
          })),
        })
      }
    }

    // Storefront subscriptions (AGL-303) with product names resolved, and
    // what the subscriber needs to plan around (AGL-4191): the price, the one
    // date that matters next, and their recent invoices with Stripe's own
    // receipt link.
    const subscriptionsSnapshot = await hostRef
      .collection('subscriptions')
      .where('customerEmail', '==', email)
      .limit(10)
      .get()
    const subscriptions: AccountSubscriptionView[] = await Promise.all(
      subscriptionsSnapshot.docs.map(async (docSnapshot) => {
        const soldLine = (docSnapshot.get('lineItems') ?? [])[0] as
          | { name?: string }
          | undefined
        const [productSnapshot, invoicesSnapshot] = await Promise.all([
          soldLine?.name
            ? null
            : hostRef
                .collection('products')
                .doc(String(docSnapshot.get('productId') ?? '') || 'missing')
                .get()
                .catch(() => null),
          // The billing history is extra: a failed read leaves it empty
          // rather than taking the whole account page down with it.
          (async () => {
            try {
              return await hostRef
                .collection('subscriptions')
                .doc(docSnapshot.id)
                .collection('invoices')
                .orderBy('paidAtMs', 'desc')
                .limit(ACCOUNT_INVOICE_WINDOW)
                .get()
            } catch {
              return null
            }
          })(),
        ])
        const totalCents = docSnapshot.get('totals.totalCents')
        const interval = CommerceModel.subscriptionInterval(
          docSnapshot.get('interval'),
        )
        return {
          id: docSnapshot.id,
          productName: String(
            soldLine?.name ?? productSnapshot?.get('name') ?? 'Subscription',
          ),
          status: String(docSnapshot.get('status') ?? 'active'),
          currentPeriodEndMs: docSnapshot.get('currentPeriodEndMs') ?? null,
          ...(docSnapshot.get('paidThroughMs')
            ? { paidThroughMs: Number(docSnapshot.get('paidThroughMs')) }
            : {}),
          ...(docSnapshot.get('cancelAtPeriodEnd') === true
            ? { cancelAtPeriodEnd: true }
            : {}),
          ...(typeof totalCents === 'number' ? { priceCents: totalCents } : {}),
          ...(interval ? { interval } : {}),
          invoices: (invoicesSnapshot?.docs ?? [])
            // A trial's opening $0 invoice is a record, not a payment.
            .filter((invoice) => Number(invoice.get('paidCents') ?? 0) > 0)
            .map((invoice) => ({
              id: invoice.id,
              paidAtMs: Number(invoice.get('paidAtMs') ?? 0),
              paidCents: Number(invoice.get('paidCents') ?? 0),
              currency: String(invoice.get('currency') ?? 'usd'),
              ...(invoice.get('number')
                ? { number: String(invoice.get('number')) }
                : {}),
              ...(invoice.get('hostedInvoiceUrl')
                ? { url: String(invoice.get('hostedInvoiceUrl')) }
                : {}),
            })),
        }
      }),
    )

    return res.status(200).json({
      member: {
        email,
        displayName: memberSnapshot.get('displayName') ?? '',
        addresses: memberSnapshot.get('addresses') ?? [],
      },
      orders,
      downloads,
      subscriptions,
    })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Account unavailable' })
  }
}
