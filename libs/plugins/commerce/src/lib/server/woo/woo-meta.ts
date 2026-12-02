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
 * WHAT A WOOCOMMERCE APP WRITES THAT THE STORE HAS NO FIELD FOR.
 *
 * Apps keep their own references on a WooCommerce record (`meta_data`: a
 * supplier's product id on the product, a production id on the order), a
 * variable product's own SKU, a variation's picture, and notes on an order;
 * and they read them back to match their records. The store's products and
 * orders have no such fields, and adding them to the records every other
 * part of the store reads would be the wrong place, so they are kept beside
 * the record under `hosts/{hostId}/wooMeta`:
 *
 * - `p.{productId}` → `{ sku, meta, variants: { [variantId]: { meta, image } } }`
 * - `o.{orderId}` → `{ meta, notes: [{ id, note, customer_note, atMs }] }`
 * - `webhooks` → `{ list: [...] }`, the webhooks an app registered
 *
 * Bounded: a record keeps at most {@link MAX_META} entries of at most
 * {@link MAX_META_VALUE} characters each, and an order its last
 * {@link MAX_NOTES} notes.
 *=========================================*/

export const MAX_META = 50
export const MAX_META_VALUE = 4000
export const MAX_NOTES = 100

type Firestore = FirebaseFirestore.Firestore

export type WooMetaMap = Record<string, string>

export interface WooNote {
  id: number
  note: string
  customer_note: boolean
  atMs: number
}

const metaDoc = (firestore: Firestore, hostId: string, key: string) =>
  firestore.collection('hosts').doc(hostId).collection('wooMeta').doc(key)

/** `meta_data` entries merged onto a stored map, bounded. A `null` value removes a key. */
export function mergeMeta(stored: WooMetaMap, entries: unknown): WooMetaMap {
  const next: WooMetaMap = { ...stored }
  if (!Array.isArray(entries)) return next
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const key = (entry as Record<string, unknown>)['key']
    const value = (entry as Record<string, unknown>)['value']
    if (typeof key !== 'string' || !key || key.length > 255) continue
    if (value === null || value === undefined) {
      delete next[key]
      continue
    }
    if (!(key in next) && Object.keys(next).length >= MAX_META) continue
    next[key] = (typeof value === 'string' ? value : JSON.stringify(value)).slice(0, MAX_META_VALUE)
  }
  return next
}

/** A stored map as WooCommerce lists `meta_data`. */
export const metaList = (meta: WooMetaMap) => Object.entries(meta).map(([key, value], index) => ({ id: index + 1, key, value }))

export interface ProductMeta {
  sku: string
  meta: WooMetaMap
  variants: Record<string, { meta?: WooMetaMap; image?: string }>
}

export async function readProductMeta(firestore: Firestore, hostId: string, productId: string): Promise<ProductMeta> {
  const data = (await metaDoc(firestore, hostId, `p.${productId}`).get()).data() ?? {}
  return {
    sku: typeof data['sku'] === 'string' ? data['sku'] : '',
    meta: (data['meta'] ?? {}) as WooMetaMap,
    variants: (data['variants'] ?? {}) as ProductMeta['variants'],
  }
}

export async function readProductMetas(firestore: Firestore, hostId: string, productIds: readonly string[]): Promise<Map<string, ProductMeta>> {
  const out = new Map<string, ProductMeta>()
  if (!productIds.length) return out
  const snaps = await firestore.getAll(...productIds.map((id) => metaDoc(firestore, hostId, `p.${id}`)))
  snaps.forEach((snap, index) => {
    const data = snap.data() ?? {}
    out.set(productIds[index], {
      sku: typeof data['sku'] === 'string' ? data['sku'] : '',
      meta: (data['meta'] ?? {}) as WooMetaMap,
      variants: (data['variants'] ?? {}) as ProductMeta['variants'],
    })
  })
  return out
}

export async function writeProductMeta(firestore: Firestore, hostId: string, productId: string, next: ProductMeta): Promise<void> {
  await metaDoc(firestore, hostId, `p.${productId}`).set(next)
}

export interface OrderMeta {
  meta: WooMetaMap
  notes: WooNote[]
}

export async function readOrderMeta(firestore: Firestore, hostId: string, orderId: string): Promise<OrderMeta> {
  const data = (await metaDoc(firestore, hostId, `o.${orderId}`).get()).data() ?? {}
  return { meta: (data['meta'] ?? {}) as WooMetaMap, notes: Array.isArray(data['notes']) ? (data['notes'] as WooNote[]) : [] }
}

export async function readOrderMetas(firestore: Firestore, hostId: string, orderIds: readonly string[]): Promise<Map<string, OrderMeta>> {
  const out = new Map<string, OrderMeta>()
  if (!orderIds.length) return out
  const snaps = await firestore.getAll(...orderIds.map((id) => metaDoc(firestore, hostId, `o.${id}`)))
  snaps.forEach((snap, index) => {
    const data = snap.data() ?? {}
    out.set(orderIds[index], {
      meta: (data['meta'] ?? {}) as WooMetaMap,
      notes: Array.isArray(data['notes']) ? (data['notes'] as WooNote[]) : [],
    })
  })
  return out
}

export async function writeOrderMeta(firestore: Firestore, hostId: string, orderId: string, next: OrderMeta): Promise<void> {
  await metaDoc(firestore, hostId, `o.${orderId}`).set({ meta: next.meta, notes: next.notes.slice(-MAX_NOTES) })
}

export interface StoredWebhook {
  id: number
  name: string
  status: string
  topic: string
  delivery_url: string
  secret: string
  atMs: number
  grantId: string
  /** The store's address the app linked, sent as `X-WC-Webhook-Source`. */
  source?: string
}

export async function readWebhooks(firestore: Firestore, hostId: string): Promise<StoredWebhook[]> {
  const data = (await metaDoc(firestore, hostId, 'webhooks').get()).data() ?? {}
  return Array.isArray(data['list']) ? (data['list'] as StoredWebhook[]) : []
}

export async function writeWebhooks(firestore: Firestore, hostId: string, list: readonly StoredWebhook[]): Promise<void> {
  await metaDoc(firestore, hostId, 'webhooks').set({ list: list.slice(-50) })
}
