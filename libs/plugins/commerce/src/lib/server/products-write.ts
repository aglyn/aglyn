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

import { validateProductForSave } from '../model/product-card-rules'
import { createHash } from 'node:crypto'
import { holdsSiteKey, hostStampedSitePermission, siteKeyRefusal } from '@aglyn/aglyn/app-utils/host-permissions'
import { isRefusedIdToken } from '@aglyn/tenant-data-admin/server/id-token-refusal'
import { createResourceUid } from '@aglyn/aglyn/app-utils/create-resource-uid'
import type { HostAccessRole } from '@aglyn/aglyn/foundation/definitions/organization.types'
import { countLiveDocuments } from '@aglyn/aglyn/app-utils/live-document-count'
import { dropPluginSiteCache } from '@aglyn/aglyn/plugin-manager/plugin-site-cache'
import { type PluginApiHandler } from '@aglyn/aglyn/server'
import { firebaseAdmin, getLockdownVerdict, getOrgForHost, isImpersonationSession } from '@aglyn/tenant-data-admin'
import { FieldValue } from 'firebase-admin/firestore'
import {
  type EditedProduct,
  liftLegacyProduct,
  productCollectionIds,
  productDuplicateFields,
  productDuplicateName,
  productDuplicateSlugBase,
  productEditWrite,
  productMembershipInput,
  productSaveFields,
  smartCollectionRulesOf,
  stockAdjustmentWrite,
  variantMatrixProblem,
  type InventoryAdjustmentReason,
} from '../model'
import { planRefusal, roomRefusal } from './product-drafts'

/*
 * `POST /api/commerce/products/save` and `POST /api/commerce/products/stock`
 * (AGL-3652): the console product editor's save and its Adjust stock dialog,
 * for the native apps.
 *
 * The console makes both writes from the browser, computing derived fields
 * first (search keys, stock verdict, price, image, smart-collection
 * membership). These routes run THAT computation (`model/product-write.ts`,
 * which the console imports too) and make the same writes, under the gate
 * the Firestore rules put on them: a verified member with a write role on the
 * site (`canWriteHostContent`), or staff, while the site, its org and the
 * platform are not frozen (`hostWritesFrozen`). A new product also meets the
 * create path's own door: the plan's `commerce` entitlement and its
 * `productsPerHost` quota, counted in the same transaction as the create.
 */

type Firestore = FirebaseFirestore.Firestore

/** Names "Edit site content" (`site.edit`, AGL-4047), never a role. */
export const ROLE_REFUSAL = siteKeyRefusal('site.edit')
const MAX_BODY_BYTES = 256_000

/** The reasons the Adjust stock dialog offers. */
export const STOCK_ADJUST_REASONS: readonly InventoryAdjustmentReason[] = ['restock', 'correction', 'damage', 'refund']

export interface ProductsWriteDeps {
  firestore?: () => Firestore
  verifyIdToken?: (token: string) => Promise<Record<string, unknown> & { uid: string }>
  orgForHost?: (hostId: string) => Promise<{ org: Record<string, unknown> } | null>
  lockdown?: (options: Parameters<typeof getLockdownVerdict>[0]) => Promise<unknown>
  dropCache?: typeof dropPluginSiteCache
  now?: () => number
}

type Reply = Parameters<PluginApiHandler>[1]

export function bodyOf(req: Parameters<PluginApiHandler>[0]): Record<string, unknown> {
  const raw = req.body
  if (typeof raw === 'string') {
    if (raw.length > MAX_BODY_BYTES) return {}
    try {
      return JSON.parse(raw || '{}')
    } catch {
      return {}
    }
  }
  return (raw ?? {}) as Record<string, unknown>
}

export const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)

export interface Gate {
  uid: string
  /** The caller's address, for an activity line; null when the token has none. */
  email: string | null
  staff: boolean
  host: FirebaseFirestore.DocumentSnapshot
  org: Record<string, unknown>
}

/**
 * The permission a route built on {@link gate} checks instead of the site
 * role (AGL-4047): a key whose preset is the site role, that preset (the
 * declaring plugin's own table, so the answer does not depend on which
 * plugins this process loaded), and the refusal naming it.
 */
export interface GatePermission {
  key: string
  presetFor: Readonly<Record<HostAccessRole, boolean>>
  refusal: string
}

/**
 * Who may write this site's products, as the rules decide it. Answers the
 * caller's reply on a refusal and returns null.
 *
 * A route that is not about products names the key it checks instead
 * (`permission`, AGL-4047): the walk-in and the guests change ask their
 * reservation key, read as the rules read it, from the site's
 * `memberPermissions` stamp, else the preset of the member's `memberRoles`
 * entry, so the route and the rules give one answer. Without it, the
 * product routes ask "Edit site content" (`site.edit`) the same way.
 */
export async function gate(
  req: Parameters<PluginApiHandler>[0],
  res: Reply,
  hostId: string,
  deps: Required<ProductsWriteDeps>,
  options: { permission?: GatePermission } = {},
): Promise<Gate | null> {
  const authorization = String(req.headers.authorization ?? '')
  const token = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : ''
  if (!token) return void res.status(401).json({ error: 'Unauthenticated' }), null
  let decoded: Record<string, unknown> & { uid: string }
  try {
    decoded = await deps.verifyIdToken(token)
  } catch (error) {
    // Only a refused token is the caller's; an Auth outage is a 500 (AGL-2852).
    if (!isRefusedIdToken(error)) throw error
    return void res.status(401).json({ error: 'Sign in again to continue' }), null
  }
  const staff = decoded['staff'] === true
  if (!staff && decoded['email_verified'] !== true && !isImpersonationSession(decoded as never)) {
    return void res.status(403).json({ error: 'Verify your email address to make changes' }), null
  }
  const host = await deps.firestore().collection('hosts').doc(hostId).get()
  if (!host.exists) return void res.status(404).json({ error: 'Unknown site' }), null
  if (!staff) {
    const { permission } = options
    const allowed = permission
      ? hostStampedSitePermission(host.data(), decoded.uid, permission.key, permission.presetFor)
      : holdsSiteKey(host, decoded.uid, 'site.edit')
    if (!allowed) return void res.status(403).json({ error: permission?.refusal ?? ROLE_REFUSAL }), null
  }
  const org = ((await deps.orgForHost(hostId))?.org ?? {}) as Record<string, unknown>
  const locked = await deps.lockdown({ staff, uid: decoded.uid, org: org as never, host: host.data() as never, request: { method: 'POST' } as never })
  if (locked) return void res.status(423).json({ error: 'This site is not accepting changes right now' }), null
  const email = typeof decoded['email'] === 'string' ? decoded['email'] : null
  return { uid: decoded.uid, email, staff, host, org }
}

/** The site-wide cache drop a product change is owed (AGL-3386): an outbox entry in the write, then the drop. */
export function outboxEntry(firestore: Firestore, hostId: string) {
  return {
    ref: firestore.collection('publishOutbox').doc(createResourceUid()),
    data: { hostId, paths: ['/'], createdAt: FieldValue.serverTimestamp(), attempts: 0, entireHost: true },
  }
}

export async function settleCache(deps: Pick<Required<ProductsWriteDeps>, 'dropCache'>, hostId: string, entry: FirebaseFirestore.DocumentReference, reason: string) {
  const dropped = await deps.dropCache({ hostIds: [hostId], reason }).catch(() => ({ complete: false }))
  if (dropped.complete) await entry.delete().catch(() => undefined)
}

export function resolved(deps: ProductsWriteDeps): Required<ProductsWriteDeps> {
  return {
    firestore: deps.firestore ?? (() => firebaseAdmin.app().firestore() as unknown as Firestore),
    verifyIdToken: deps.verifyIdToken ?? ((token) => firebaseAdmin.app().auth().verifyIdToken(token) as never),
    orgForHost: deps.orgForHost ?? ((hostId) => getOrgForHost(hostId) as never),
    lockdown: deps.lockdown ?? ((options) => getLockdownVerdict(options)),
    dropCache: deps.dropCache ?? dropPluginSiteCache,
    now: deps.now ?? (() => Date.now()),
  }
}

/** Why a product save or delete was refused, for its caller to answer in its own words. */
export type ProductWriteRefusalCode =
  /** The product fails the editor's rules (`variantMatrixProblem`, `validateProductForSave`). */
  | 'invalid'
  /** The plan does not include commerce. */
  | 'plan'
  /** The plan's product allowance is used up. */
  | 'quota'
  /** The product does not exist, or was deleted. */
  | 'missing'
  /** Another product holds the slug (only asked with `uniqueSlug`). */
  | 'slug_taken'
  /** A refusal the caller's own `product` builder made. */
  | 'refused'

export interface ProductWriteRefusal {
  ok: false
  status: number
  code: ProductWriteRefusalCode
  error: string
  /** What a builder's refusal names, for its caller. */
  detail?: unknown
}

export type ProductSaveResult = { ok: true; id: string; replayed: boolean } | ProductWriteRefusal

/** A refusal a {@link ProductSaveInput.product} builder answers instead of a product. */
export interface ProductBuildRefusal {
  refusal: { status: number; error: string; detail?: unknown }
}

/**
 * One product save, already authorized (AGL-4235): the console editor's
 * write, whoever asks for it. The native apps' save route and the public
 * API's product writes both call this, so the derived fields, the checks, the
 * smart-collection membership, the plan and allowance count, the publish
 * outbox and the cache drop are made once.
 *
 * The caller has decided who may write this site. Nothing here asks.
 */
export interface ProductSaveInput {
  firestore: Firestore
  hostId: string
  productId: string
  /** A new product under `productId` (a retry finds its own and answers `replayed`), or an edit of the live one. */
  create: boolean
  /**
   * The product to save, or how to make it from the stored document read in
   * the save's own transaction, so an edit merged onto it cannot lose a
   * change made between a read and the write.
   */
  product: EditedProduct | ((stored: FirebaseFirestore.DocumentSnapshot) => EditedProduct | ProductBuildRefusal)
  /** The organization the plan and the allowance are read from. */
  org: Record<string, unknown>
  /** Who a create is `createdBy`: a person's uid, or null when no person made it. */
  createdBy: string | null
  /** Further fields a create stamps, such as the API credential that made it. */
  createStamps?: Record<string, unknown>
  /** Refuse a slug another product of the site holds, live or deleted. */
  uniqueSlug?: boolean
  nowMs: number
  dropCache: Required<ProductsWriteDeps>['dropCache']
  /** What the cache drop says caused it. */
  cacheReason: string
}

const isBuildRefusal = (value: unknown): value is ProductBuildRefusal =>
  Boolean(value && typeof value === 'object' && 'refusal' in (value as object))

/**
 * Saves a product as the console editor does: `create` makes a new product
 * under `productId`; otherwise it replaces the live product, keeping its live
 * stock holds and the stored timestamps the product does not name.
 */
export async function saveProduct(input: ProductSaveInput): Promise<ProductSaveResult> {
  const { firestore: db, hostId, productId, create, nowMs } = input
  const hostRef = db.collection('hosts').doc(hostId)
  const products = hostRef.collection('products')
  const productRef = products.doc(productId)
  const smartQuery = hostRef.collection('collections').where('kind', '==', 'catalog').where('mode', '==', 'smart')
  const outbox = outboxEntry(db, hostId)
  const answer = await db.runTransaction(async (tx): Promise<ProductSaveResult> => {
    const [existing, smart] = await Promise.all([tx.get(productRef), tx.get(smartQuery)])
    const built = typeof input.product === 'function' ? input.product(existing) : input.product
    if (isBuildRefusal(built)) {
      return { ok: false, code: 'refused', ...built.refusal }
    }
    const product = built
    const fields = productSaveFields(product, nowMs)
    // More combinations than a product holds is refused with the count
    // (AGL-4100), never saved short of the options it names.
    const problem = variantMatrixProblem(fields.options) ?? validateProductForSave(fields as never)
    if (problem) return { ok: false, status: 400, code: 'invalid', error: problem }
    if (input.uniqueSlug) {
      const holders = await tx.get(products.where('slug', '==', fields.slug).limit(2))
      if (holders.docs.some((doc) => doc.id !== productId)) {
        return { ok: false, status: 409, code: 'slug_taken', error: `Another product already uses the slug “${fields.slug}”` }
      }
    }
    const membership = {
      collectionIds: productCollectionIds(
        productMembershipInput(fields, product) as never,
        smart.docs.map((doc) => smartCollectionRulesOf(doc.id, doc.data())),
      ),
    }
    if (create) {
      if (existing.exists) return { ok: true, id: productId, replayed: true }
      const early = planRefusal(input.org as never)
      if (early) return { ok: false, status: early.status, code: 'plan', error: early.error }
      const used = await countLiveDocuments(products, (aggregate) => tx.get(aggregate), { leaveOutSamples: true })
      const room = roomRefusal(input.org as never, Number(used) || 0)
      if (room) return { ok: false, status: room.status, code: 'quota', error: room.error }
      tx.create(productRef, {
        ...fields,
        ...membership,
        createdAtMs: nowMs,
        deletedAt: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdBy: input.createdBy,
        ...(input.createStamps ?? {}),
      })
    } else {
      if (!existing.exists || existing.get('deletedAt')) {
        return { ok: false, status: 404, code: 'missing', error: 'This product was deleted' }
      }
      tx.set(productRef, {
        ...storedTimestamps(existing.data() ?? {}, product as unknown as Record<string, unknown>),
        ...productEditWrite(fields, existing.get('stockHolds')),
        ...membership,
        updatedAt: FieldValue.serverTimestamp(),
      })
    }
    tx.set(outbox.ref, outbox.data)
    return { ok: true, id: productId, replayed: false }
  })
  if (answer.ok && !answer.replayed) {
    await settleCache({ dropCache: input.dropCache }, hostId, outbox.ref, input.cacheReason)
  }
  return answer
}

/**
 * Saves a product as the console editor does. `create: true` makes a new
 * product under the client-minted `productId` (a retry finds its own product
 * and answers `replayed`); otherwise it replaces the live product, keeping
 * its live stock holds.
 */
export function createProductSaveHandler(options: ProductsWriteDeps = {}): PluginApiHandler {
  return async (req, res) => {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const deps = resolved(options)
    const body = bodyOf(req)
    const hostId = body['hostId']
    const productId = body['productId']
    const product = body['product'] as EditedProduct | undefined
    if (!validId(hostId) || !validId(productId) || !product || typeof product !== 'object' || !Array.isArray(product.variants)) {
      return res.status(400).json({ error: 'Missing site, product or its variants' })
    }
    if (typeof product.name !== 'string' || !product.name.trim()) return res.status(400).json({ error: 'Product name is required' })
    try {
      const door = await gate(req, res, hostId, deps)
      if (!door) return
      const saved = await saveProduct({
        firestore: deps.firestore(),
        hostId,
        productId,
        create: body['create'] === true,
        product,
        org: door.org,
        createdBy: door.uid,
        nowMs: deps.now(),
        dropCache: deps.dropCache,
        cacheReason: 'product saved from the app',
      })
      if (saved.ok === false) return res.status(saved.status).json({ error: saved.error })
      return res.status(200).json({ ok: true, id: saved.id, replayed: saved.replayed })
    } catch (error) {
      console.error('[commerce/products/save]', error)
      return res.status(500).json({ error: 'The product could not be saved' })
    }
  }
}

/**
 * The stored timestamps an edit keeps. The console's replace writes back the
 * Timestamps its seed carried (`createdAt`, a publish time); a client's JSON
 * cannot carry one, so each stored Timestamp field the request does not name
 * is kept as stored.
 */
export function storedTimestamps(stored: Record<string, unknown>, asked: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(stored).filter(
      ([key, value]) => !(key in asked) && typeof (value as { toDate?: unknown } | null)?.toDate === 'function',
    ),
  )
}

/** The ledger row id one attempt owns: the same key from the same member is the same row. */
export function stockAttemptId(uid: string, key: string): string {
  return 'app-' + createHash('sha256').update(`${uid}:${key}`).digest('hex').slice(0, 40)
}

/**
 * Adjusts one variant's stock as the Adjust stock dialog does: the variants
 * and stock fields on the product, and one `inventoryAdjustments` row, in one
 * transaction. The Idempotency-Key names that row, so a retried attempt finds
 * it and moves nothing twice.
 */
export function createProductStockHandler(options: ProductsWriteDeps = {}): PluginApiHandler {
  return async (req, res) => {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const deps = resolved(options)
    const body = bodyOf(req)
    const hostId = body['hostId']
    const productId = body['productId']
    const variantId = body['variantId']
    const key = String(req.headers['idempotency-key'] ?? '').trim().slice(0, 200)
    const reason = body['reason'] as InventoryAdjustmentReason
    const delta = Math.round(Number(body['delta']))
    const locationId = typeof body['locationId'] === 'string' && body['locationId'] ? body['locationId'] : undefined
    if (!validId(hostId) || !validId(productId) || typeof variantId !== 'string' || !variantId) {
      return res.status(400).json({ error: 'Missing site, product or variant' })
    }
    if (!key) return res.status(400).json({ error: 'Missing Idempotency-Key' })
    if (!STOCK_ADJUST_REASONS.includes(reason)) return res.status(400).json({ error: 'Unknown reason' })
    if (!Number.isFinite(delta) || delta === 0) return res.status(400).json({ error: 'Enter a number of units' })
    try {
      const door = await gate(req, res, hostId, deps)
      if (!door) return
      const db = deps.firestore()
      const hostRef = db.collection('hosts').doc(hostId)
      const productRef = hostRef.collection('products').doc(productId)
      const ledgerRef = hostRef.collection('inventoryAdjustments').doc(stockAttemptId(door.uid, key))
      const outbox = outboxEntry(db, hostId)
      const answer = await db.runTransaction(async (tx) => {
        const [ledger, stored] = await Promise.all([tx.get(ledgerRef), tx.get(productRef)])
        if (ledger.exists) {
          return { status: 200, body: { ok: true, replayed: true, inventory: stored.get('inventory') ?? null } }
        }
        if (!stored.exists || stored.get('deletedAt')) return { status: 404, body: { error: 'This product was deleted' } }
        const product = stored.data() as never as Parameters<typeof stockAdjustmentWrite>[0]
        if (!(product.variants ?? []).some((variant) => variant.id === variantId)) {
          return { status: 404, body: { error: 'That variant is no longer on this product' } }
        }
        const write = stockAdjustmentWrite(product, productId, { variantId, delta, reason, locationId }, deps.now())
        if (!write) return { status: 400, body: { error: 'Enter a number of units' } }
        tx.update(productRef, write.update)
        tx.create(ledgerRef, write.ledger)
        tx.set(outbox.ref, outbox.data)
        return { status: 200, body: { ok: true, replayed: false, inventory: (write.update as { inventory?: unknown }).inventory ?? null } }
      })
      if (answer.status === 200 && !(answer.body as { replayed?: boolean }).replayed) {
        await settleCache(deps, hostId, outbox.ref, 'stock adjusted from the app')
      }
      return res.status(answer.status).json(answer.body)
    } catch (error) {
      console.error('[commerce/products/stock]', error)
      return res.status(500).json({ error: 'Stock could not be adjusted' })
    }
  }
}

/**
 * The first slug in `base`, `base-2`, `base-3`… no product of the site holds,
 * as the console's slug ledger claims one (`product-slugs.ts`): a second
 * Duplicate of the same product does not mint a second `-copy` (AGL-3321).
 */
export async function claimProductSlug(products: FirebaseFirestore.CollectionReference, base: string): Promise<string> {
  for (let suffix = 1; suffix < 1000; suffix += 1) {
    const candidate = suffix < 2 ? base : `${base}-${suffix}`
    const held = await products.where('slug', '==', candidate).limit(1).get()
    if (held.empty) return candidate
  }
  return `${base}-${Date.now()}`
}

/**
 * `POST /api/commerce/products/duplicate` (AGL-3841): the products list's
 * Duplicate for the native apps. The console builds the copy in the browser
 * (`productDuplicateFields`, its slug ledger, the copy's smart collections)
 * and creates it through the quota-enforcing resources route; this runs the
 * same model over the stored product and creates it under the save route's
 * create door (the plan's commerce entitlement and its product quota, counted
 * in the same transaction). `newProductId` is the client's, so a retry finds
 * its own copy and answers `replayed`.
 */
export function createProductDuplicateHandler(options: ProductsWriteDeps = {}): PluginApiHandler {
  return async (req, res) => {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const deps = resolved(options)
    const body = bodyOf(req)
    const { hostId, productId, newProductId } = body
    if (!validId(hostId) || !validId(productId) || !validId(newProductId) || productId === newProductId) {
      return res.status(400).json({ error: 'Missing site or product' })
    }
    try {
      const door = await gate(req, res, hostId, deps)
      if (!door) return
      const db = deps.firestore()
      const hostRef = db.collection('hosts').doc(hostId)
      const products = hostRef.collection('products')
      const copyRef = products.doc(newProductId)
      const already = await copyRef.get()
      if (already.exists) return res.status(200).json({ ok: true, id: newProductId, replayed: true })
      const source = await products.doc(productId).get()
      if (!source.exists || source.get('deletedAt')) return res.status(404).json({ error: 'This product was deleted' })
      const product = liftLegacyProduct((source.data() ?? {}) as never)
      const slug = await claimProductSlug(products, productDuplicateSlugBase(product.slug, product.name))
      const nowMs = deps.now()
      const fields = productDuplicateFields(product, slug, nowMs)
      const smartQuery = hostRef.collection('collections').where('kind', '==', 'catalog').where('mode', '==', 'smart')
      // The MANUAL collections holding the source by id, which the copy joins.
      const manualQuery = hostRef.collection('collections').where('productIds', 'array-contains', productId)
      const outbox = outboxEntry(db, hostId)
      const answer = await db.runTransaction(async (tx) => {
        const [existing, smart, manual] = await Promise.all([tx.get(copyRef), tx.get(smartQuery), tx.get(manualQuery)])
        if (existing.exists) return { status: 200, body: { ok: true, id: newProductId, replayed: true } }
        const early = planRefusal(door.org as never)
        if (early) return { status: early.status, body: { error: early.error } }
        const used = await countLiveDocuments(products, (aggregate) => tx.get(aggregate), { leaveOutSamples: true })
        const room = roomRefusal(door.org as never, Number(used) || 0)
        if (room) return { status: room.status, body: { error: room.error } }
        // The COPY's smart collections: its name differs from the source's.
        const collectionIds = productCollectionIds(
          productMembershipInput({ name: productDuplicateName(product.name) }, product) as never,
          smart.docs.map((doc) => smartCollectionRulesOf(doc.id, doc.data())),
        )
        tx.create(copyRef, {
          ...fields,
          collectionIds,
          deletedAt: null,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          createdBy: door.uid,
        })
        for (const held of manual.docs) {
          tx.update(held.ref, { productIds: FieldValue.arrayUnion(newProductId) })
        }
        tx.set(outbox.ref, outbox.data)
        return { status: 200, body: { ok: true, id: newProductId, replayed: false, slug } }
      })
      if (answer.status === 200 && !(answer.body as { replayed?: boolean }).replayed) {
        await settleCache(deps, hostId, outbox.ref, 'product duplicated from the app')
      }
      return res.status(answer.status).json(answer.body)
    } catch (error) {
      console.error('[commerce/products/duplicate]', error)
      return res.status(500).json({ error: 'Could not duplicate product' })
    }
  }
}

export type ProductDeleteResult = { ok: true; already: boolean } | ProductWriteRefusal

/**
 * The products list's Delete, already authorized (AGL-4235): `deletedAt` on
 * the product, which stops it being purchasable, with the publish outbox
 * entry and the site-wide cache drop. A deleted product answers `already`.
 * The native apps' delete route and the public API both call this.
 */
export async function deleteProduct(input: {
  firestore: Firestore
  hostId: string
  productId: string
  dropCache: Required<ProductsWriteDeps>['dropCache']
  cacheReason: string
}): Promise<ProductDeleteResult> {
  const { firestore: db, hostId, productId } = input
  const productRef = db.collection('hosts').doc(hostId).collection('products').doc(productId)
  const outbox = outboxEntry(db, hostId)
  const answer = await db.runTransaction(async (tx): Promise<ProductDeleteResult> => {
    const stored = await tx.get(productRef)
    if (!stored.exists) return { ok: false, status: 404, code: 'missing', error: 'This product no longer exists' }
    if (stored.get('deletedAt')) return { ok: true, already: true }
    tx.update(productRef, { deletedAt: FieldValue.serverTimestamp() })
    tx.set(outbox.ref, outbox.data)
    return { ok: true, already: false }
  })
  if (answer.ok && !answer.already) await settleCache(input, hostId, outbox.ref, input.cacheReason)
  return answer
}

/**
 * `POST /api/commerce/products/delete` (AGL-3841): the products list's Delete
 * for the native apps, the console's write (`deletedAt` on the product, which
 * stops it being purchasable) with the site-wide cache drop, under the save
 * route's gate. Deleting a deleted product answers `already`.
 */
export function createProductDeleteHandler(options: ProductsWriteDeps = {}): PluginApiHandler {
  return async (req, res) => {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const deps = resolved(options)
    const body = bodyOf(req)
    const { hostId, productId } = body
    if (!validId(hostId) || !validId(productId)) return res.status(400).json({ error: 'Missing site or product' })
    try {
      const door = await gate(req, res, hostId, deps)
      if (!door) return
      const removed = await deleteProduct({
        firestore: deps.firestore(),
        hostId,
        productId,
        dropCache: deps.dropCache,
        cacheReason: 'product deleted from the app',
      })
      if (removed.ok === false) return res.status(removed.status).json({ error: removed.error })
      return res.status(200).json({ ok: true, already: removed.already })
    } catch (error) {
      console.error('[commerce/products/delete]', error)
      return res.status(500).json({ error: 'Could not delete product' })
    }
  }
}

export const productSaveHandler = createProductSaveHandler()
export const productStockHandler = createProductStockHandler()
export const productDuplicateHandler = createProductDuplicateHandler()
export const productDeleteHandler = createProductDeleteHandler()
