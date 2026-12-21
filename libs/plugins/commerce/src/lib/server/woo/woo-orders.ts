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

/*==========================================
 * ORDERS, IN WOOCOMMERCE'S DIALECT.
 *
 * Reads: the store's orders as WooCommerce orders, newest first, with the
 * filters fulfillment apps poll with (`status=processing`, `after`,
 * `modified_after`, `page`, `per_page`, `include`). A quote nobody has paid
 * is not an order yet and is never listed, nor is a record with no number.
 *
 * Writes are how tracking comes back, and apps write it in one of four ways,
 * all read here: a shipment-tracking entry (WooCommerce Shipment Tracking
 * and Advanced Shipment Tracking's own routes), tracking keys in
 * `meta_data`, a note whose text carries the number, or status `completed`.
 * Each becomes a shipment through `recordOrderShipment` — the console's own
 * transaction, which emails the buyer — once; a later number for an order
 * already shipped corrects that shipment's tracking instead. Cancelling or
 * refunding moves money or stock, so it is refused here, as the store's own
 * API refuses it.
 *=========================================*/

import { requireScope } from '@aglyn/tenant-data-admin/server/api-v1-kit'
import { isUnpaidQuote } from '../../model/commerce-quotes'
import { orderIsTestMode } from '../../model/commerce-orders'
import { recordOrderShipment, updateFulfillmentTracking } from '../fulfill-order'
import type { WooRequestContext } from './woo-context'
import { orderIdForWooId, wooIdsFor, type WooIdTarget, wooOrderId } from './woo-ids'
import { mergeMeta, metaList, type OrderMeta, readOrderMeta, readOrderMetas, writeOrderMeta } from './woo-meta'
import {
  lineIdKey,
  metaMap,
  readWooDate,
  readWooPage,
  storeStatusesForWooFilter,
  trackingFromNote,
  trackingFromShipmentEntry,
  trackingFromWooMeta,
  wooDate,
  wooError,
  wooInvalidId,
  wooOrder,
  wooPaged,
  type WooTracking,
} from './woo-shapes'

/** The most recent orders a list considers. A fulfillment app polls the newest. */
const LIST_WINDOW = 500

const ordersOf = (ctx: WooRequestContext) => ctx.api.firestore.collection('hosts').doc(ctx.hostId).collection('orders')

type OrderData = Record<string, unknown>

async function shapeOrders(ctx: WooRequestContext, orders: ReadonlyArray<{ id: string; data: OrderData }>, metas?: Map<string, OrderMeta>) {
  return shapeStoreOrders(ctx.api.firestore, ctx.hostId, orders, metas)
}

/** Store orders as WooCommerce orders, as a GET and a webhook both send them. */
export async function shapeStoreOrders(
  firestore: FirebaseFirestore.Firestore,
  hostId: string,
  orders: ReadonlyArray<{ id: string; data: OrderData }>,
  metas?: Map<string, OrderMeta>,
) {
  const targets: WooIdTarget[] = []
  for (const order of orders) {
    for (const line of Array.isArray(order.data['lineItems']) ? (order.data['lineItems'] as Array<Record<string, unknown>>) : []) {
      const productId = String(line['productId'] ?? '')
      if (!productId || line['custom']) continue
      targets.push({ kind: 'product', productId })
      if (typeof line['variantId'] === 'string' && line['variantId']) targets.push({ kind: 'variant', productId, variantId: line['variantId'] })
    }
  }
  const ns = await wooIdsFor(firestore, hostId, targets)
  const lines = new Map<string, number>()
  targets.forEach((target, index) => lines.set(target.kind === 'product' ? lineIdKey(target.productId) : lineIdKey(target.productId, target.variantId), ns[index]))
  const meta = metas ?? (await readOrderMetas(firestore, hostId, orders.map((order) => order.id)))
  return orders.map((order) => {
    const stored = meta.get(order.id) ?? { meta: {}, notes: [] }
    const shaped = wooOrder(order.id, order.data, { order: wooOrderId(order.data) as number, lines }, {
      meta: stored.meta,
      testMode: orderIsTestMode({ livemode: order.data['livemode'] as never, checkoutSessionId: order.data['checkoutSessionId'] as never, $id: order.id }),
    })
    return { ...shaped, meta_data: [...metaList(stored.meta), ...shaped.meta_data.filter((entry) => entry.key.startsWith('_aglyn'))] }
  })
}

const listable = (data: OrderData) => wooOrderId(data) !== null && !isUnpaidQuote(data as never)

async function listOrders(ctx: WooRequestContext): Promise<Response> {
  const search = ctx.url.searchParams
  const page = readWooPage(search)
  const after = readWooDate(search.get('after'))
  const before = readWooDate(search.get('before'))
  const modifiedAfter = readWooDate(search.get('modified_after'))
  const modifiedBefore = readWooDate(search.get('modified_before'))
  let query: FirebaseFirestore.Query = ordersOf(ctx).orderBy('createdAtMs', 'desc')
  if (after !== null) query = query.where('createdAtMs', '>', after)
  if (before !== null) query = query.where('createdAtMs', '<', before)
  const snap = await query.limit(LIST_WINDOW).get()
  const statuses = storeStatusesForWooFilter(search.get('status'))
  const include = new Set((search.get('include') ?? '').split(',').map(Number).filter(Boolean))
  const exclude = new Set((search.get('exclude') ?? '').split(',').map(Number).filter(Boolean))
  const term = (search.get('search') ?? '').trim().toLowerCase()
  let orders = snap.docs.map((doc) => ({ id: doc.id, data: doc.data() })).filter((order) => listable(order.data))
  if (statuses) orders = orders.filter((order) => statuses.has(String(order.data['status'] ?? '')))
  if (include.size) orders = orders.filter((order) => include.has(wooOrderId(order.data) as number))
  if (exclude.size) orders = orders.filter((order) => !exclude.has(wooOrderId(order.data) as number))
  if (modifiedAfter !== null) orders = orders.filter((order) => Number(order.data['updatedAtMs'] ?? order.data['createdAtMs'] ?? 0) > modifiedAfter)
  if (modifiedBefore !== null) orders = orders.filter((order) => Number(order.data['updatedAtMs'] ?? order.data['createdAtMs'] ?? 0) < modifiedBefore)
  if (term) {
    orders = orders.filter((order) =>
      [order.data['customerEmail'], order.data['customerName'], order.data['number']].some((value) => String(value ?? '').toLowerCase().includes(term)),
    )
  }
  if (search.get('order') === 'asc') orders.reverse()
  const window = orders.slice(page.offset, page.offset + page.perPage)
  const shaped = await shapeOrders(ctx, window)
  const total = orders.length
  return Response.json(shaped, {
    headers: { 'X-WP-Total': String(total), 'X-WP-TotalPages': String(Math.max(1, Math.ceil(total / page.perPage))) },
  })
}

async function orderByWooId(ctx: WooRequestContext, raw: string) {
  const orderId = await orderIdForWooId(ctx.api.firestore, ctx.hostId, Number(raw))
  if (!orderId) return null
  const snap = await ordersOf(ctx).doc(orderId).get()
  const data = snap.data()
  if (!snap.exists || !data || !listable(data)) return null
  return { orderId, data }
}

async function answerOrder(ctx: WooRequestContext, orderId: string, status = 200): Promise<Response> {
  const snap = await ordersOf(ctx).doc(orderId).get()
  const [shaped] = await shapeOrders(ctx, [{ id: orderId, data: snap.data() ?? {} }])
  return Response.json(shaped, { status })
}

/**
 * Record what an app said about shipping an order: a shipment with tracking
 * when the order still has items to ship, or the tracking on the shipment it
 * already has. `null` when it was recorded; otherwise a word for the log.
 */
async function recordShipped(ctx: WooRequestContext, orderId: string, tracking: WooTracking | null): Promise<string> {
  const number = tracking?.trackingNumber ?? ''
  const outcome = await recordOrderShipment({
    hostId: ctx.hostId,
    orderId,
    to: 'fulfilled',
    carrier: tracking?.carrier ?? '',
    trackingNumber: number,
    ...(tracking?.trackingUrl ? { trackingUrl: tracking.trackingUrl } : {}),
    idempotencyKey: `woo:${ctx.grantId}:${orderId}:${number || 'completed'}`,
  })
  if (outcome.outcome === 'recorded') return 'shipment_recorded'
  if (outcome.outcome !== 'already' || !tracking) return outcome.outcome
  // Already shipped: put the number on the shipment that lacks one, the
  // latest first, so tracking sent after "completed" still reaches the buyer's
  // order page.
  const snap = await ordersOf(ctx).doc(orderId).get()
  const fulfillments = (Array.isArray(snap.get('fulfillments')) ? snap.get('fulfillments') : []) as Array<Record<string, unknown>>
  if (fulfillments.some((entry) => entry['trackingNumber'] === tracking.trackingNumber)) return 'already'
  const bare = [...fulfillments].reverse().find((entry) => entry['status'] !== 'cancelled' && !entry['trackingNumber'])
  if (!bare) return 'already'
  const updated = await updateFulfillmentTracking({
    hostId: ctx.hostId,
    orderId,
    fulfillmentId: String(bare['id']),
    carrier: tracking.carrier,
    trackingNumber: tracking.trackingNumber,
    ...(tracking.trackingUrl ? { trackingUrl: tracking.trackingUrl } : {}),
  })
  return updated.outcome === 'updated' ? 'tracking_added' : updated.outcome
}

const SHIPPABLE = new Set(['paid', 'partially_fulfilled', 'fulfilled'])

async function updateOrder(ctx: WooRequestContext, raw: string): Promise<Response> {
  const found = await orderByWooId(ctx, raw)
  if (!found) return wooInvalidId('order')
  const status = typeof ctx.body['status'] === 'string' ? ctx.body['status'].replace(/^wc-/, '') : ''
  if (status === 'cancelled' || status === 'refunded' || status === 'failed') {
    return wooError(
      400,
      'woocommerce_rest_invalid_param',
      'Cancelling or refunding moves the shopper’s money and stock, so it is done by the store owner in their store, not over this connection.',
    )
  }
  let meta = await readOrderMeta(ctx.api.firestore, ctx.hostId, found.orderId)
  if ('meta_data' in ctx.body) {
    meta = { ...meta, meta: mergeMeta(meta.meta, ctx.body['meta_data']) }
    await writeOrderMeta(ctx.api.firestore, ctx.hostId, found.orderId, meta)
  }
  const tracking = trackingFromWooMeta({ ...meta.meta, ...metaMap(ctx.body['meta_data']) })
  if ((status === 'completed' || tracking) && SHIPPABLE.has(String(found.data['status']))) {
    ctx.note({ shipment: await recordShipped(ctx, found.orderId, tracking), tracking: Boolean(tracking) })
  }
  return answerOrder(ctx, found.orderId)
}

// ── Notes ───────────────────────────────────────────────────────────────────

function shapeNote(note: { id: number; note: string; customer_note: boolean; atMs: number }) {
  return {
    id: note.id,
    author: 'system',
    date_created: wooDate(note.atMs),
    date_created_gmt: wooDate(note.atMs),
    note: note.note,
    customer_note: note.customer_note,
  }
}

async function notes(ctx: WooRequestContext, raw: string, noteRaw: string | undefined): Promise<Response | null> {
  const found = await orderByWooId(ctx, raw)
  if (!found) return wooInvalidId('order')
  const meta = await readOrderMeta(ctx.api.firestore, ctx.hostId, found.orderId)
  const method = ctx.request.method
  if (noteRaw === undefined) {
    if (method === 'GET') return Response.json(meta.notes.map(shapeNote).reverse())
    if (method !== 'POST') return null
    const text = typeof ctx.body['note'] === 'string' ? ctx.body['note'].slice(0, 4000) : ''
    if (!text.trim()) return wooError(400, 'woocommerce_rest_missing_callback_param', 'Missing parameter(s): note')
    const note = {
      id: (meta.notes.reduce((max, entry) => Math.max(max, entry.id), 0) || 0) + 1,
      note: text,
      customer_note: ctx.body['customer_note'] === true,
      atMs: Date.now(),
    }
    await writeOrderMeta(ctx.api.firestore, ctx.hostId, found.orderId, { ...meta, notes: [...meta.notes, note] })
    const tracking = trackingFromNote(text)
    if (tracking && SHIPPABLE.has(String(found.data['status']))) {
      ctx.note({ shipment: await recordShipped(ctx, found.orderId, tracking), tracking: true, from: 'note' })
    }
    return Response.json(shapeNote(note), { status: 201 })
  }
  const note = meta.notes.find((entry) => entry.id === Number(noteRaw))
  if (!note) return wooInvalidId('note')
  if (method === 'GET') return Response.json(shapeNote(note))
  if (method === 'DELETE') {
    await writeOrderMeta(ctx.api.firestore, ctx.hostId, found.orderId, { ...meta, notes: meta.notes.filter((entry) => entry !== note) })
    return Response.json(shapeNote(note))
  }
  return null
}

// ── Shipment tracking (WooCommerce Shipment Tracking, Advanced Shipment Tracking) ──

function shapeTracking(entry: Record<string, unknown>, index: number) {
  const atMs = Number(entry['atMs'] ?? 0)
  return {
    tracking_id: String(entry['id'] ?? index + 1),
    tracking_provider: String(entry['carrier'] ?? ''),
    tracking_link: String(entry['trackingUrl'] ?? ''),
    tracking_number: String(entry['trackingNumber'] ?? ''),
    date_shipped: atMs ? new Date(atMs).toISOString().slice(0, 10) : '',
  }
}

async function shipmentTrackings(ctx: WooRequestContext, raw: string): Promise<Response | null> {
  const found = await orderByWooId(ctx, raw)
  if (!found) return wooInvalidId('order')
  const method = ctx.request.method
  const list = () =>
    ((Array.isArray(found.data['fulfillments']) ? found.data['fulfillments'] : []) as Array<Record<string, unknown>>)
      .filter((entry) => entry['status'] !== 'cancelled' && entry['trackingNumber'])
      .map(shapeTracking)
  if (method === 'GET') return Response.json(list())
  if (method !== 'POST') return null
  const tracking = trackingFromShipmentEntry(ctx.body)
  if (!tracking) return wooError(400, 'woocommerce_rest_missing_callback_param', 'Missing parameter(s): tracking_number')
  if (!SHIPPABLE.has(String(found.data['status']))) {
    return wooError(400, 'woocommerce_rest_invalid_param', 'This order is not one that can be shipped.')
  }
  ctx.note({ shipment: await recordShipped(ctx, found.orderId, tracking), tracking: true, from: 'shipment-trackings' })
  return Response.json(
    {
      tracking_id: tracking.trackingNumber,
      tracking_provider: tracking.carrier,
      tracking_link: tracking.trackingUrl,
      tracking_number: tracking.trackingNumber,
      date_shipped: new Date().toISOString().slice(0, 10),
    },
    { status: 201 },
  )
}

// ── Dispatch ────────────────────────────────────────────────────────────────

/** `orders…` under `/wc/v3` (and the shipment-tracking namespace). `null` when not an order route. */
export async function handleWooOrders(ctx: WooRequestContext): Promise<Response | null> {
  const [, first, second, third, fourth] = ctx.segments
  const method = ctx.request.method
  const writing = method !== 'GET' && method !== 'HEAD'
  const denied = requireScope(ctx.api, writing ? 'orders:write' : 'orders:read')
  if (denied) return wooError(403, writing ? 'woocommerce_rest_cannot_edit' : 'woocommerce_rest_cannot_view', 'Sorry, you are not allowed to do that.')
  if (first === undefined) {
    if (method === 'GET') return listOrders(ctx)
    if (method === 'POST') {
      return wooError(400, 'woocommerce_rest_cannot_create', 'Orders are placed by shoppers at the store’s checkout, not over this connection.')
    }
    return null
  }
  if (first === 'batch') {
    const updates = (Array.isArray(ctx.body['update']) ? ctx.body['update'] : []).slice(0, 100) as Array<Record<string, unknown>>
    const out: unknown[] = []
    for (const update of updates) {
      const inner: WooRequestContext = { ...ctx, body: update ?? {} }
      out.push(await (await updateOrder(inner, String(update?.['id'] ?? ''))).json().catch(() => ({})))
    }
    return Response.json({ create: [], update: out, delete: [] })
  }
  if (!/^\d+$/.test(first)) return null
  if (second === undefined) {
    if (method === 'GET') {
      const found = await orderByWooId(ctx, first)
      return found ? answerOrder(ctx, found.orderId) : wooInvalidId('order')
    }
    if (method === 'PUT' || method === 'PATCH' || method === 'POST') return updateOrder(ctx, first)
    return null
  }
  if (second === 'notes' && fourth === undefined) return notes(ctx, first, third)
  if (second === 'shipment-trackings' && third === undefined) return shipmentTrackings(ctx, first)
  return null
}
