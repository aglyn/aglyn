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

import { isSampleRecord } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { validateProductForSave } from '../model/product-card-rules'
import * as Aglyn from '@aglyn/aglyn/server'
import { countLiveDocuments } from '@aglyn/aglyn/app-utils/live-document-count'
import {
  buildMatchLookup,
  type BuildTransferPlanInput,
  type MatchKeySpec,
  type MatchLookupRequest,
  type TransferChunk,
  type TransferPlan,
  type TransferRowResult,
  type TransferUndoEntry,
  type TransferUndoSnapshot,
} from '@aglyn/aglyn/data-transfer'
import type { PicklistValue } from '@aglyn/aglyn/app-utils/picklists'
import type {
  TransferApplyResult,
  TransferApplyWriter,
  TransferLookupResult,
  TransferPicklistList,
  TransferReadOptions,
  TransferReadPage,
  TransferResourceContext,
  TransferRevertDecisions,
  TransferRevertResult,
} from '@aglyn/aglyn/plugin-manager/plugin-transfer-resources'
import { firebaseAdmin, getOrgForHost, logHostActivity } from '@aglyn/tenant-data-admin'
import { pluginMediaIngest } from '@aglyn/aglyn/plugin-manager/plugin-media-ingest'
import { parseMediaRef } from '@aglyn/aglyn/app-utils/media-ref'
import { PRODUCT_LIST_QUERY } from '../constants/product-list-query'
import {
  commerceSlug,
  liftLegacyProduct,
  productCollectionIds,
  productSearchFields,
  productStockFields,
  variantMatrixProblem,
  type HostProduct,
  type SmartCollectionRules,
} from '../model/commerce'
import {
  PRODUCT_CATEGORY_PICKLIST,
  PRODUCT_FIELD,
  PRODUCT_FIXED_PICKLISTS,
  PRODUCT_LEVEL_FIELDS,
  PRODUCT_VARIANT_ORDER,
  applyProductRow,
  createProductDocument,
  planProductTransfer,
  productExportRowCount,
  productExportRows,
  productPlanHandles,
  productRecord,
  productRowChanges,
  productVariantKey,
  type ProductPlannedRow,
  type ProductRowPlan,
} from './product-transfer'
import { PRODUCT_IMPORT_FOLDER_NAME, PRODUCT_IMPORT_IMAGE_SLOT_MS, productImageCell } from './product-images'
import {
  productImageCopier,
  productImageKey,
  type CopiedProductImage,
  type ProductImageCopier,
  type ProductImageCopierDeps,
} from './product-image-copy.server'
import { productFileSource } from './product-sources'
import {
  NOTHING,
  ROW_BUDGET_MS,
  eachSourceDoc,
  firestoreOf,
  hostRefOf,
  readSourcePage,
  readerSeesHost,
  revertEntries,
  withoutUndefined,
  type CommerceListSource,
  type Firestore,
} from './server-common'

/*
 * PRODUCTS: THE SERVER HALF (AGL-3531). The pure half — the fields, the
 * Shopify layout, the plan that folds rows into products — is
 * `product-transfer.ts`; this is where it meets the store.
 *
 * Writes keep the product write path's rules: a create is counted against
 * the plan's product allowance in the same transaction that creates it (the
 * `api/hosts/resources` rule, AGL-2231), is born live (`deletedAt: null`)
 * with its creator and stamps, and every write carries the search, stock
 * and smart-collection keys every writer derives (AGL-3321) and leaves an
 * entry in the site's activity. A stock count a file changes is logged as a
 * correction, the same log a manual adjustment writes.
 */

type ProductDoc = Partial<HostProduct> & Record<string, unknown>

const ID_IN_MAX = 30

function productsOf(firestore: Firestore, ctx: TransferResourceContext) {
  return hostRefOf(firestore, ctx).collection('products')
}

function productSource(firestore: Firestore, ctx: TransferResourceContext): CommerceListSource {
  return {
    collection: productsOf(firestore, ctx),
    declaration: PRODUCT_LIST_QUERY,
    base: [{ path: 'deletedAt', op: '==', value: null }],
  }
}

const isLive = (data: FirebaseFirestore.DocumentData | undefined): boolean =>
  Boolean(data) && (data?.['deletedAt'] === null || data?.['deletedAt'] === undefined)

/** The site's categories, id → name. */
async function readCategoryNames(firestore: Firestore, ctx: TransferResourceContext): Promise<Map<string, string>> {
  const snapshot = await hostRefOf(firestore, ctx).collection('productCategories').limit(2000).get()
  return new Map(snapshot.docs.map((doc) => [doc.id, String(doc.get('name') ?? doc.id)]))
}

/** Names → ids by the site's categories, in any case; a name it lacks is left out. */
function categoryIdsBy(names: ReadonlyMap<string, string>) {
  const byName = new Map([...names].map(([id, name]) => [name.trim().toLowerCase(), id]))
  return (wanted: readonly string[]) => {
    const ids: string[] = []
    for (const name of wanted) {
      const id = byName.get(name.trim().toLowerCase()) ?? (names.has(name) ? name : undefined)
      if (id && !ids.includes(id)) ids.push(id)
    }
    return ids
  }
}

/** The smart collections a product's write answers (AGL-3321). */
export async function readSmartCollections(firestore: Firestore, ctx: TransferResourceContext): Promise<SmartCollectionRules[]> {
  const snapshot = await hostRefOf(firestore, ctx)
    .collection('collections')
    .where('kind', '==', 'catalog')
    .where('mode', '==', 'smart')
    .get()
  return snapshot.docs.map((doc) => ({ id: doc.id, rules: doc.get('rules') ?? [], matchAll: doc.get('matchAll') }))
}

/** The keys every product write derives, from the product as it will stand. */
export function derivedKeys(product: HostProduct, smart: readonly SmartCollectionRules[]): Record<string, unknown> {
  return {
    ...productSearchFields(product),
    ...productStockFields(product),
    collectionIds: productCollectionIds(product, smart),
    priceUsd: product.variants[0]?.priceUsd ?? 0,
    imageUrl: product.mediaUrls?.[0] ?? null,
  }
}

/** The document fields a product write may set, the product resource's allow-list. */
const PRODUCT_DOC_KEYS = [
  'name',
  'description',
  'type',
  'status',
  'tags',
  'categoryIds',
  'mediaUrls',
  'options',
  'variants',
  'seo',
  'taxExempt',
  'oversellPolicy',
  'lowStockThreshold',
  'posQuickKey',
  'checkIn',
  'modifierGroups',
] as const

/** The record keys an undo entry keeps: the product's writable fields and its variants. */
function undoKeys(record: Readonly<Record<string, unknown>>, only?: readonly string[]): Record<string, unknown> {
  const keys =
    only ??
    [
      ...PRODUCT_LEVEL_FIELDS.filter((fieldId) => fieldId !== PRODUCT_FIELD.published),
      ...((record[PRODUCT_VARIANT_ORDER] as string[] | undefined) ?? []).map(productVariantKey),
    ]
  return Object.fromEntries(keys.map((key) => [key, record[key] ?? null]))
}

/*------------------------------------------
 * Export
 *-----------------------------------------*/

/** The rows of one page of products. A product is as many rows as it has variants (or images). */
export async function readProductsPage(
  ctx: TransferResourceContext,
  cursor: string | null,
  fieldIds: readonly string[],
  options?: TransferReadOptions,
  firestore: Firestore = firestoreOf(),
): Promise<TransferReadPage> {
  if (!readerSeesHost(ctx, options)) return NOTHING
  const pageSize = Math.max(1, Math.min(200, options?.pageSize ?? 200))
  const page = await readSourcePage(firestore, productSource(firestore, ctx), cursor, options, pageSize)
  const names = fieldIds.includes(PRODUCT_FIELD.categories) ? await readCategoryNames(firestore, ctx) : new Map()
  const rows = page.docs
    // A new site's sample products (AGL-4285) are never exported.
    .filter((doc) => isLive(doc.data()) && !isSampleRecord(doc.data()))
    .flatMap((doc) => productExportRows(doc.id, liftLegacyProduct(doc.data() as ProductDoc), fieldIds, names))
  return { rows, next: page.next }
}

/** How many rows the export writes: every live product's variant (or image) rows. */
export async function countProductRows(
  ctx: TransferResourceContext,
  options: TransferReadOptions,
  firestore: Firestore = firestoreOf(),
): Promise<number> {
  if (!readerSeesHost(ctx, options)) return 0
  let rows = 0
  await eachSourceDoc(firestore, productSource(firestore, ctx), options, (doc) => {
    const data = doc.data() as ProductDoc | undefined
    if (isLive(data) && !isSampleRecord(data)) rows += productExportRowCount(liftLegacyProduct(data as ProductDoc))
  })
  return rows
}

/*------------------------------------------
 * Matching
 *-----------------------------------------*/

/** The values a product is found by: its handle, every SKU it carries, its id. */
function matchValues(id: string, data: ProductDoc): Record<string, unknown> {
  const product = liftLegacyProduct(data)
  return {
    [PRODUCT_FIELD.handle]: product.slug,
    [PRODUCT_FIELD.sku]: product.variants.map((variant) => variant.sku).filter(Boolean),
    id,
  }
}

/** The live products holding each requested handle, SKU or id, and each one's record. */
export async function lookupProducts(
  ctx: TransferResourceContext,
  requests: readonly MatchLookupRequest[],
  firestore: Firestore = firestoreOf(),
): Promise<TransferLookupResult> {
  const products = productsOf(firestore, ctx)
  const found = new Map<string, ProductDoc>()
  const keys: MatchKeySpec[] = []
  for (const request of requests) {
    keys.push({ fieldId: request.fieldId, normalizer: request.normalizer })
    for (let at = 0; at < request.values.length; at += ID_IN_MAX) {
      const slice = request.values.slice(at, at + ID_IN_MAX)
      if (request.fieldId === 'id') {
        const snapshots = await firestore.getAll(...slice.map((id) => products.doc(id)))
        for (const doc of snapshots) if (doc.exists && isLive(doc.data())) found.set(doc.id, doc.data() as ProductDoc)
        continue
      }
      const query =
        request.fieldId === PRODUCT_FIELD.handle
          ? products.where('slug', 'in', slice)
          : request.fieldId === PRODUCT_FIELD.sku
            ? products.where('skus', 'array-contains-any', slice)
            : null
      if (!query) continue
      for (const doc of (await query.get()).docs) if (isLive(doc.data())) found.set(doc.id, doc.data() as ProductDoc)
    }
  }
  const names = found.size ? await readCategoryNames(firestore, ctx) : new Map<string, string>()
  const records = new Map<string, Readonly<Record<string, unknown>>>()
  for (const [id, data] of found) records.set(id, productRecord(liftLegacyProduct(data), names))
  const lookup = buildMatchLookup(
    [...found].map(([id, data]) => ({ id, values: matchValues(id, data) })),
    keys,
  )
  return { lookup, records }
}

/*------------------------------------------
 * Lists
 *-----------------------------------------*/

/** The fixed lists, and the site's categories as a list a file may add to. */
export async function productPicklists(
  ctx: TransferResourceContext,
  picklistIds: readonly string[],
  firestore: Firestore = firestoreOf(),
): Promise<Record<string, TransferPicklistList>> {
  const out: Record<string, TransferPicklistList> = {}
  for (const picklistId of picklistIds) {
    const fixed = PRODUCT_FIXED_PICKLISTS[picklistId]
    if (fixed) {
      out[picklistId] = {
        spec: fixed,
        set: {
          values: fixed.standardValues.map((value) => ({ id: value.id, label: value.label, active: true })),
          defaultValueId: fixed.defaultValueId ?? null,
        },
      }
    } else if (picklistId === PRODUCT_CATEGORY_PICKLIST) {
      const names = await readCategoryNames(firestore, ctx)
      out[picklistId] = {
        spec: { restricted: false, standardValues: [] },
        set: {
          values: [...names].map(([id, label]) => ({ id, label, active: true })),
          defaultValueId: null,
        },
      }
    }
  }
  return out
}

/**
 * The categories the person chose to add, created before the first product
 * names them — each under the id the wizard minted, so a retry finds it.
 */
export async function addProductCategories(
  ctx: TransferResourceContext,
  picklistId: string,
  values: readonly PicklistValue[],
  firestore: Firestore = firestoreOf(),
): Promise<void> {
  if (picklistId !== PRODUCT_CATEGORY_PICKLIST) return
  const categories = hostRefOf(firestore, ctx).collection('productCategories')
  const names = await readCategoryNames(firestore, ctx)
  const held = new Set([...names.values()].map((name) => name.trim().toLowerCase()))
  for (const value of values) {
    const name = value.label.trim()
    if (!name || held.has(name.toLowerCase())) continue
    held.add(name.toLowerCase())
    await categories.doc(value.id).set({ name, slug: commerceSlug(name) || value.id, parentId: null }, { merge: true })
  }
}

/*------------------------------------------
 * Plan
 *-----------------------------------------*/

const newId = () => Aglyn.createResourceUid()
const newVariantId = () => `v${Aglyn.createResourceUid().slice(0, 10)}`

/**
 * The photos the matched products already show that an earlier import
 * copied (AGL-4245), by the photo's key: each library file a product names
 * is read once (a Firestore read, no file and no network), and one carrying
 * an `importedFrom` key answers for the address that key was made from. So
 * the same file imported again plans its photos as the files they already
 * are. A photo a product does not show, or whose file was deleted since,
 * is copied again.
 */
async function copiedPhotosOf(
  firestore: Firestore,
  ctx: TransferResourceContext,
  existing: BuildTransferPlanInput['existing'],
): Promise<(url: string) => string | null> {
  const hostId = ctx.hostId as string
  const named = new Map<string, string>()
  for (const record of existing.values()) {
    const values: unknown[] = [...((record[PRODUCT_FIELD.image] as unknown[] | undefined) ?? [])]
    for (const variantId of (record[PRODUCT_VARIANT_ORDER] as string[] | undefined) ?? []) {
      values.push((record[productVariantKey(variantId)] as Record<string, unknown> | undefined)?.[PRODUCT_FIELD.variantImage])
    }
    for (const value of values) {
      const ref = parseMediaRef(value)
      if (ref && ref.scope === hostId && !named.has(ref.mediaId)) named.set(ref.mediaId, String(value))
    }
  }
  const byKey = new Map<string, string>()
  const media = hostRefOf(firestore, ctx).collection('media')
  const ids = [...named.keys()]
  for (let at = 0; at < ids.length; at += ID_IN_MAX) {
    const docs = await firestore.getAll(...ids.slice(at, at + ID_IN_MAX).map((id) => media.doc(id)))
    for (const doc of docs) {
      const key = doc.exists ? doc.get('importedFrom.key') : null
      if (typeof key === 'string' && key && !doc.get('deletedAt')) byKey.set(key, named.get(doc.id) as string)
    }
  }
  return (url) => (byKey.size ? (byKey.get(productImageKey(url)) ?? null) : null)
}

/**
 * The dry run: the slugs a new product would collide with (a deleted
 * product's included, which still holds its address) and the plan's room
 * for new products, then the fold of `planProductTransfer`.
 */
export async function planProducts(
  ctx: TransferResourceContext,
  input: BuildTransferPlanInput,
  firestore: Firestore = firestoreOf(),
): Promise<TransferPlan> {
  const products = productsOf(firestore, ctx)
  const taken = new Set<string>()
  const candidates = productPlanHandles(input.rows).flatMap((base) => [base, ...[2, 3, 4, 5].map((n) => `${base}-${n}`)])
  for (let at = 0; at < candidates.length; at += ID_IN_MAX) {
    const slice = candidates.slice(at, at + ID_IN_MAX)
    for (const doc of (await products.where('slug', 'in', slice).get()).docs) taken.add(String(doc.get('slug')))
  }
  const owner = await getOrgForHost(ctx.hostId as string)
  const org = owner?.org ?? null
  const used = await countLiveDocuments(products, undefined, { leaveOutSamples: true })
  const maxCreates = Aglyn.checkEntitlement(org as never, 'commerce')
    ? Aglyn.checkQuota(org as never, 'productsPerHost', used).remaining
    : 0
  return planProductTransfer(input, {
    newProductId: newId,
    newVariantId,
    slugTaken: (slug) => taken.has(slug),
    maxCreates,
    // A Wix or Squarespace file, by its headers (AGL-4245).
    source: productFileSource(ctx.headers, input.rows),
    copiedPhoto: await copiedPhotosOf(firestore, ctx, input.existing),
  })
}

/*------------------------------------------
 * Apply
 *-----------------------------------------*/

/** A refusal the apply records for one row, rather than failing the chunk. */
class RowRefusal extends Error {
  constructor(
    readonly reason: string,
    message: string,
  ) {
    super(message)
  }
}

/*------------------------------------------
 * Photos (AGL-4245)
 *-----------------------------------------*/

/** The photo addresses a planned row copies: a new product's, or the photos a row changes. */
export function rowPhotoUrls(row: ProductPlannedRow): string[] {
  const plan = row.commerce
  const values: unknown[] = []
  if (plan?.role === 'create' && plan.create) {
    values.push(...((plan.create.values[PRODUCT_FIELD.image] as unknown[] | undefined) ?? []))
    for (const variant of plan.create.variants) values.push(variant.values[PRODUCT_FIELD.variantImage])
  } else if (plan?.role === 'update') {
    for (const change of row.diff) {
      if (change.fieldId === PRODUCT_FIELD.image && Array.isArray(change.after)) values.push(...change.after)
      if (change.fieldId === PRODUCT_FIELD.variantImage) values.push(change.after)
    }
  }
  const urls: string[] = []
  for (const value of values) {
    const cell = productImageCell(value)
    if (cell?.kind === 'copy' && !urls.includes(cell.url)) urls.push(cell.url)
  }
  return urls
}

/**
 * A library file a row's write named for a copied photo, kept with its undo
 * entry. Undo asks the library to remove each, and the library removes only
 * the ones this job stored and nothing still uses.
 */
export interface ImportedProductMedia {
  mediaId: string
  src: string
  key: string
  /** The photo's address in the file. */
  url: string
}

interface SettledPhotos {
  row: ProductPlannedRow
  failed: Array<{ url: string; reason: string }>
  created: ImportedProductMedia[]
}

/**
 * The row with each address it names swapped for the library file it was
 * copied to: a photo that was not copied is left out (a product whose every
 * new photo failed keeps the ones it has), and why is kept for its result.
 * Every library file it names is listed for its undo.
 */
function settlePhotos(row: ProductPlannedRow, copier: ProductImageCopier): SettledPhotos {
  const failed: SettledPhotos['failed'] = []
  const created: ImportedProductMedia[] = []
  const swap = (value: unknown): string | null => {
    const cell = productImageCell(value)
    if (!cell) return null
    if (cell.kind === 'stored') return cell.value
    if (cell.kind === 'skip') return null
    const answer = copier.result(cell.url) as (CopiedProductImage & { src?: string; mediaId?: string; created?: boolean; key?: string; reason?: string }) | undefined
    if (!answer?.ok) {
      if (!failed.some((entry) => entry.url === cell.url)) failed.push({ url: cell.url, reason: answer?.reason ?? 'it could not be copied' })
      return null
    }
    if (!created.some((entry) => entry.mediaId === answer.mediaId)) {
      created.push({ mediaId: answer.mediaId as string, src: answer.src as string, key: answer.key as string, url: cell.url })
    }
    return answer.src as string
  }
  const swapList = (value: unknown): string[] => {
    const out: string[] = []
    for (const entry of Array.isArray(value) ? value : []) {
      const next = swap(entry)
      if (next && !out.includes(next)) out.push(next)
    }
    return out
  }
  const plan = row.commerce as ProductRowPlan
  if (plan.role === 'create' && plan.create) {
    const values = { ...plan.create.values }
    if (PRODUCT_FIELD.image in values) {
      const list = swapList(values[PRODUCT_FIELD.image])
      if (list.length) values[PRODUCT_FIELD.image] = list
      else delete values[PRODUCT_FIELD.image]
    }
    const variants = plan.create.variants.map((variant) => {
      if (!(PRODUCT_FIELD.variantImage in variant.values)) return variant
      const next = { ...variant.values }
      const image = swap(next[PRODUCT_FIELD.variantImage])
      if (image) next[PRODUCT_FIELD.variantImage] = image
      else delete next[PRODUCT_FIELD.variantImage]
      return { ...variant, values: next }
    })
    return { row: { ...row, commerce: { ...plan, create: { ...plan.create, values, variants } } }, failed, created }
  }
  if (plan.role !== 'update') return { row, failed, created }
  const diff = row.diff.flatMap((change) => {
    if (change.fieldId === PRODUCT_FIELD.image && Array.isArray(change.after)) {
      const list = swapList(change.after)
      return list.length ? [{ ...change, after: list }] : []
    }
    if (change.fieldId === PRODUCT_FIELD.variantImage && !isBlankCell(change.after)) {
      const image = swap(change.after)
      return image ? [{ ...change, after: image }] : []
    }
    return [change]
  })
  return { row: { ...row, diff }, failed, created }
}

const isBlankCell = (value: unknown) => value === null || value === undefined || String(value).trim() === ''

/** A row's result sentence for the photos that were not copied, naming the product. */
export function photoFailureMessage(name: string, failed: SettledPhotos['failed']): string | undefined {
  if (!failed.length) return undefined
  const count = failed.length
  const listed = failed
    .slice(0, 3)
    .map((entry) => `${entry.url} (${entry.reason})`)
    .join('; ')
  const more = count > 3 ? `; and ${count - 3} more` : ''
  return (
    `${count} photo${count === 1 ? '' : 's'} of "${name || 'this product'}" could not be copied: ${listed}${more}. ` +
    `The product was saved without ${count === 1 ? 'it' : 'them'}; add ${count === 1 ? 'it' : 'them'} on the product.`
  )
}

/** The library files an undo entry's write stored. */
function importedMediaOf(entry: TransferUndoEntry): ImportedProductMedia[] {
  const list = (entry.extras?.['importedMedia'] as unknown[] | undefined) ?? []
  return list.filter(
    (item): item is ImportedProductMedia =>
      Boolean(item) && typeof (item as ImportedProductMedia).mediaId === 'string' && typeof (item as ImportedProductMedia).key === 'string',
  )
}

/** Writes one chunk of planned product rows through the product write path. */
export async function applyProducts(
  ctx: TransferResourceContext,
  chunk: TransferChunk<ProductPlannedRow>,
  writer: TransferApplyWriter,
  firestore: Firestore = firestoreOf(),
  images: ProductImageCopierDeps = { ingest: pluginMediaIngest() },
): Promise<TransferApplyResult> {
  const results: TransferRowResult[] = []
  const undo: TransferUndoEntry[] = []
  const products = productsOf(firestore, ctx)
  const hostId = ctx.hostId as string
  const { Timestamp, FieldValue } = firebaseAdmin.firestore
  const names = await readCategoryNames(firestore, ctx)
  const categoryIdsOf = categoryIdsBy(names)
  const smart = await readSmartCollections(firestore, ctx)
  const owner = await getOrgForHost(hostId)
  const org = owner?.org ?? null
  const actor = { uid: ctx.actorUid ?? 'import', email: null }
  const logged = new Set<string>()
  const adjustments: Array<{ productId: string; variantId: string; delta: number }> = []
  // The chunk's photos (AGL-4245): copied before the row that names them is written.
  const copier = productImageCopier({ hostId, uid: ctx.actorUid, ...(ctx.jobId ? { jobId: ctx.jobId } : {}) }, images)

  const done = async (result: TransferRowResult, entry?: TransferUndoEntry) => {
    results.push(result)
    if (entry) undo.push(entry)
    await writer.markApplied(result, entry)
  }

  for (const row of chunk.rows) {
    const earlier = await writer.alreadyApplied(row.index)
    if (earlier) {
      results.push(earlier)
      continue
    }
    if (writer.timeLeftMs() < ROW_BUDGET_MS) break
    if (!row.commerce) {
      await done({ row: row.index, outcome: 'failed', message: 'The dry run carried nothing to write for this row.' })
      continue
    }
    // A row's photos are copied first, never starting one that could not
    // finish in this pass; a row whose photos run out of time is written on
    // the next pass, which finds every photo this one stored.
    const photoUrls = rowPhotoUrls(row)
    if (copier.pending(photoUrls).length) {
      if (writer.timeLeftMs() < ROW_BUDGET_MS + PRODUCT_IMPORT_IMAGE_SLOT_MS) break
      const finished = await copier.copy(photoUrls, Date.now() + writer.timeLeftMs() - ROW_BUDGET_MS)
      if (!finished) break
    }
    const settled = photoUrls.length ? settlePhotos(row, copier) : { row, failed: [], created: [] }
    const plan = settled.row.commerce as ProductRowPlan
    const extras = settled.created.length ? { extras: { importedMedia: settled.created } } : {}
    const ref = products.doc(plan.productId)
    try {
      if (plan.role === 'create') {
        const product = createProductDocument(plan.create as NonNullable<typeof plan.create>, categoryIdsOf)
        const now = Date.now()
        const doc = withoutUndefined({
          ...product,
          ...derivedKeys(product, smart),
          createdAtMs: now,
          updatedAtMs: now,
          deletedAt: null,
          createdAt: Timestamp.now(),
          updatedAt: Timestamp.now(),
          createdBy: ctx.actorUid,
        })
        const created = await firestore.runTransaction(async (tx) => {
          const existing = await tx.get(ref)
          // A retry after the write landed and before its row was recorded.
          if (existing.exists) return false
          const used = await countLiveDocuments(products, (aggregate) => tx.get(aggregate), { leaveOutSamples: true })
          const quota = Aglyn.checkQuota(org as never, 'productsPerHost', Number(used) || 0)
          if (!quota.allowed) {
            throw new RowRefusal('planLimit', `Your plan includes ${quota.limit} products — upgrade in Billing for more.`)
          }
          tx.create(ref, doc)
          return true
        })
        if (created && !logged.has(plan.productId)) {
          logged.add(plan.productId)
          await logHostActivity(hostId, actor, 'Imported product', { type: 'content', id: plan.productId, name: product.name })
        }
        const message = photoFailureMessage(product.name, settled.failed)
        await done(
          { row: row.index, outcome: 'created', recordId: plan.productId, ...(message ? { message } : {}) },
          {
            row: row.index,
            recordId: plan.productId,
            action: 'created',
            written: undoKeys(productRecord(product, names)),
            ...extras,
          },
        )
        continue
      }

      if (plan.role === 'part') {
        // Written with its product by the product's first row.
        const snapshot = await ref.get()
        if (!snapshot.exists) {
          await done({
            row: row.index,
            outcome: 'failed',
            reason: 'matchedRecordMissing',
            message: `The product on row ${plan.leader + 1} was not created, so this row's variant was not either.`,
          })
        } else {
          await done({ row: row.index, outcome: 'created', recordId: plan.productId })
        }
        continue
      }

      // An existing product: this row's changes, read and written in one transaction.
      const changes = productRowChanges(settled.row)
      const outcome = await firestore.runTransaction(async (tx) => {
        const snapshot = await tx.get(ref)
        const data = snapshot.data() as ProductDoc | undefined
        if (!snapshot.exists || !isLive(data)) {
          throw new RowRefusal('matchedRecordMissing', 'The product was deleted after the dry run.')
        }
        const current = liftLegacyProduct(data as ProductDoc)
        const next = applyProductRow(current, changes, categoryIdsOf)
        const invalid = validateProductForSave(next)
        if (invalid) throw new RowRefusal('refusedValue', invalid)
        // What the product editor's Save asks too, of the options as stored.
        if (next.modifierGroups?.length && PRODUCT_FIELD.modifierGroups in changes.product) {
          const matrix = variantMatrixProblem(next.options)
          if (matrix) throw new RowRefusal('refusedValue', matrix)
        }
        const patch: Record<string, unknown> = {}
        for (const key of PRODUCT_DOC_KEYS) {
          const value = (next as unknown as Record<string, unknown>)[key]
          const was = (current as unknown as Record<string, unknown>)[key]
          if (JSON.stringify(value) === JSON.stringify(was)) continue
          patch[key] = value === undefined ? FieldValue.delete() : withoutUndefined(value)
        }
        Object.assign(patch, withoutUndefined(derivedKeys(next, smart)), {
          updatedAtMs: Date.now(),
          updatedAt: Timestamp.now(),
        })
        tx.update(ref, patch)
        return { current, next }
      })
      const before = productRecord(outcome.current, names)
      const afterRecord = productRecord(outcome.next, names)
      const touched = [
        ...Object.keys(changes.product).filter((fieldId) => fieldId !== PRODUCT_FIELD.published),
        ...(changes.variant ? [productVariantKey(changes.variant.id)] : []),
      ]
      if (changes.variant) {
        const was = outcome.current.variants.find((variant) => variant.id === changes.variant?.id)
        const now = outcome.next.variants.find((variant) => variant.id === changes.variant?.id)
        if (typeof was?.inventory === 'number' && typeof now?.inventory === 'number' && was.inventory !== now.inventory) {
          adjustments.push({ productId: plan.productId, variantId: now.id, delta: now.inventory - was.inventory })
        }
      }
      if (!logged.has(plan.productId)) {
        logged.add(plan.productId)
        await logHostActivity(hostId, actor, 'Updated product from an import', {
          type: 'content',
          id: plan.productId,
          name: outcome.next.name,
        })
      }
      const message = photoFailureMessage(outcome.next.name, settled.failed)
      await done(
        { row: row.index, outcome: 'updated', recordId: plan.productId, ...(message ? { message } : {}) },
        {
          row: row.index,
          recordId: plan.productId,
          action: 'updated',
          previous: undoKeys(before, touched),
          written: undoKeys(afterRecord, touched),
          ...extras,
        },
      )
    } catch (error) {
      if (!(error instanceof RowRefusal)) throw error
      await done({ row: row.index, outcome: 'failed', reason: error.reason, message: error.message })
    }
  }

  // The stock history: what the import moved, as a correction (AGL-281).
  const log = hostRefOf(firestore, ctx).collection('inventoryAdjustments')
  for (const adjustment of adjustments) {
    await log.doc(Aglyn.createResourceUid()).set({ ...adjustment, reason: 'correction', source: 'import', atMs: Date.now() })
  }
  return { results, undo }
}

/*------------------------------------------
 * Undo
 *-----------------------------------------*/

/**
 * The library files an undone chunk's writes named (AGL-4245), handed to the
 * library to remove once this chunk's own products are put back: a record
 * kept on undo keeps its files, and the library removes only what this job
 * stored and its usage scan finds nowhere, a page or another product's
 * variant included. A file kept for being in use is a note on the undo,
 * cleared when a later chunk removes it.
 */
async function removeImportedProductMedia(
  ctx: TransferResourceContext,
  snapshot: TransferUndoSnapshot,
  kept: ReadonlySet<string>,
  ingest: ProductImageCopierDeps['ingest'],
): Promise<Record<string, string | null>> {
  const notes: Record<string, string | null> = {}
  if (!ingest?.removeImportedPhotos || !ctx.hostId || !ctx.actorUid) return notes
  const media = new Map<string, ImportedProductMedia>()
  for (const entry of snapshot.entries) {
    if (kept.has(entry.recordId)) continue
    for (const item of importedMediaOf(entry)) media.set(item.mediaId, item)
  }
  if (!media.size) return notes
  try {
    const answer = await ingest.removeImportedPhotos({
      hostId: ctx.hostId,
      uid: ctx.actorUid,
      jobId: snapshot.jobId,
      photos: [...media.values()].map((item) => ({ mediaId: item.mediaId, sourceKey: item.key })),
    })
    for (const mediaId of answer.removed) notes[`photo:${mediaId}`] = null
    const where = answer.usedBy.slice(0, 3).join(', ') + (answer.usedBy.length > 3 ? ` and ${answer.usedBy.length - 3} more` : '')
    for (const mediaId of answer.kept) {
      const url = media.get(mediaId)?.url
      notes[`photo:${mediaId}`] =
        `A photo this import copied${url ? ` (${url})` : ''} stays in your media library, in the "${PRODUCT_IMPORT_FOLDER_NAME}" folder, because it is still in use${where ? `: ${where}` : ''}.`
    }
  } catch (error) {
    // A file left behind is a file the owner can delete; the undo of the products stands.
    console.warn('[commerce] imported photos could not be removed on undo', { hostId: ctx.hostId, error })
  }
  return notes
}

/** Reverses one chunk: a created product deleted, an updated one's fields and variants put back, and the photos it stored removed. */
export async function revertProducts(
  ctx: TransferResourceContext,
  snapshot: TransferUndoSnapshot,
  decisions?: TransferRevertDecisions,
  firestore: Firestore = firestoreOf(),
  images: Pick<ProductImageCopierDeps, 'ingest'> = { ingest: pluginMediaIngest() },
): Promise<TransferRevertResult> {
  const products = productsOf(firestore, ctx)
  const names = await readCategoryNames(firestore, ctx)
  const categoryIdsOf = categoryIdsBy(names)
  const smart = await readSmartCollections(firestore, ctx)
  const { Timestamp, FieldValue } = firebaseAdmin.firestore
  const reverted = await revertEntries(snapshot, decisions, {
    async current(entry) {
      const doc = await products.doc(entry.recordId).get()
      return doc.exists && isLive(doc.data()) ? productRecord(liftLegacyProduct(doc.data() as ProductDoc), names) : null
    },
    async remove(entry) {
      await products.doc(entry.recordId).delete()
    },
    async restore(entry, values) {
      const ref = products.doc(entry.recordId)
      await firestore.runTransaction(async (tx) => {
        const doc = await tx.get(ref)
        if (!doc.exists) return
        let next = liftLegacyProduct(doc.data() as ProductDoc)
        const productValues: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(values)) {
          if (!key.startsWith('$variant:')) {
            productValues[key] = value
            continue
          }
          const variantId = key.slice('$variant:'.length)
          if (value === null) next = { ...next, variants: next.variants.filter((variant) => variant.id !== variantId) }
          else {
            // A record holds a variant's own check-in only when it has one, so its absence here is a blank to put back.
            const restored = { [PRODUCT_FIELD.variantCheckIn]: null, ...(value as Record<string, unknown>) }
            next = applyProductRow(next, { variant: { id: variantId, isNew: false, values: restored } }, categoryIdsOf)
          }
        }
        next = applyProductRow(next, { product: productValues }, categoryIdsOf)
        const patch: Record<string, unknown> = {}
        for (const key of PRODUCT_DOC_KEYS) {
          const value = (next as unknown as Record<string, unknown>)[key]
          patch[key] = value === undefined ? FieldValue.delete() : withoutUndefined(value)
        }
        tx.update(ref, {
          ...patch,
          ...withoutUndefined(derivedKeys(next, smart)),
          updatedAtMs: Date.now(),
          updatedAt: Timestamp.now(),
        })
      })
    },
  })
  const kept = new Set(reverted.conflicts.map((step) => step.recordId))
  const notes = await removeImportedProductMedia(ctx, snapshot, kept, images.ingest)
  return Object.keys(notes).length ? { ...reverted, notes } : reverted
}
