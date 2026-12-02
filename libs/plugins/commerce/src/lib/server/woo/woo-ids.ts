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
 * WOOCOMMERCE IDS: STABLE INTEGERS FOR THE STORE'S RECORDS.
 *
 * WooCommerce clients store a product, a variation and an order by an
 * integer and match on it for good (Tapstitch links a store's variants by
 * "SKU codes and variant IDs"). The store's ids are strings, so each one a
 * client is shown gets an integer the first time, kept for ever under
 * `hosts/{hostId}/wooIds`:
 *
 * - `p.{productId}` and `v.{productId}.{variantId}` → `{ n }`
 * - `n.{n}` → `{ kind, productId, variantId? }`, the way back
 * - `counter` → `{ next }`, the site's next integer, from 1001
 *
 * An order is its own number (`#1042` is id 1042), which is already a
 * per-site integer and what a person reading the app sees; the way back is
 * a query on `number`.
 *
 * The documents sit under the site, so the site's deletion takes them, and no
 * rule names them, so no client reads them.
 *=========================================*/

const FIRST_ID = 1001

type Firestore = FirebaseFirestore.Firestore

export type WooIdTarget = { kind: 'product'; productId: string } | { kind: 'variant'; productId: string; variantId: string }

export function wooIdKey(target: WooIdTarget): string {
  return target.kind === 'product' ? `p.${target.productId}` : `v.${target.productId}.${target.variantId}`
}

/** The document that maps a WooCommerce number back to its Aglyn key. */
export const wooNumberKey = (n: number): string => `n.${n}`

const idsOf = (firestore: Firestore, hostId: string) => firestore.collection('hosts').doc(hostId).collection('wooIds')

/**
 * The integer for each target, allocating the ones never shown before.
 * Answers in the targets' order. Two calls racing for the same target agree:
 * the forward document is created inside the allocating transaction, which
 * re-reads it first.
 */
export async function wooIdsFor(firestore: Firestore, hostId: string, targets: readonly WooIdTarget[]): Promise<number[]> {
  if (!targets.length) return []
  const collection = idsOf(firestore, hostId)
  const keys = targets.map(wooIdKey)
  const unique = [...new Set(keys)]
  const known = new Map<string, number>()
  const snaps = await firestore.getAll(...unique.map((key) => collection.doc(key)))
  snaps.forEach((snap, index) => {
    const n = Number(snap.get('n'))
    if (snap.exists && Number.isInteger(n)) known.set(unique[index], n)
  })
  const missing = unique.filter((key) => !known.has(key))
  if (missing.length) {
    const targetByKey = new Map(targets.map((target) => [wooIdKey(target), target]))
    const allocated = await firestore.runTransaction(async (tx) => {
      const counterRef = collection.doc('counter')
      const refs = missing.map((key) => collection.doc(key))
      const [counter, ...current] = await tx.getAll(counterRef, ...refs)
      let next = Math.max(FIRST_ID, Number(counter.get('next') ?? FIRST_ID) || FIRST_ID)
      const out = new Map<string, number>()
      current.forEach((snap, index) => {
        const key = missing[index]
        const existing = Number(snap.get('n'))
        if (snap.exists && Number.isInteger(existing)) {
          out.set(key, existing)
          return
        }
        const n = next
        next += 1
        const target = targetByKey.get(key) as WooIdTarget
        tx.set(collection.doc(key), { n })
        tx.set(collection.doc(wooNumberKey(n)), {
          kind: target.kind,
          productId: target.productId,
          ...(target.kind === 'variant' ? { variantId: target.variantId } : {}),
        })
        out.set(key, n)
      })
      tx.set(counterRef, { next }, { merge: true })
      return out
    })
    for (const [key, n] of allocated) known.set(key, n)
  }
  return keys.map((key) => known.get(key) as number)
}

/** What an integer names, or `null` when this site never showed it. */
export async function wooIdTarget(firestore: Firestore, hostId: string, n: number): Promise<WooIdTarget | null> {
  if (!Number.isInteger(n) || n <= 0) return null
  const snap = await idsOf(firestore, hostId).doc(wooNumberKey(n)).get()
  if (!snap.exists) return null
  const productId = String(snap.get('productId') ?? '')
  if (!productId) return null
  if (snap.get('kind') === 'variant') {
    const variantId = String(snap.get('variantId') ?? '')
    return variantId ? { kind: 'variant', productId, variantId } : null
  }
  return { kind: 'product', productId }
}

/** The order an integer names: its number. */
export async function orderIdForWooId(firestore: Firestore, hostId: string, n: number): Promise<string | null> {
  if (!Number.isInteger(n) || n <= 0) return null
  const snap = await firestore.collection('hosts').doc(hostId).collection('orders').where('number', '==', n).limit(1).get()
  return snap.docs[0]?.id ?? null
}

/**
 * An order's integer: its number. An order with none (a record older than
 * numbering) is not shown to a WooCommerce client at all; `null` says so.
 */
export function wooOrderId(data: Record<string, unknown>): number | null {
  const n = data['number']
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}
