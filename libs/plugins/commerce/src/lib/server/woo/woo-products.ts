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
 * PRODUCTS AND VARIATIONS, IN WOOCOMMERCE'S DIALECT.
 *
 * Every write goes through the store's own product writers
 * (`api-v1/product-writes.ts`), so a product an app publishes is saved
 * exactly as the editor would save it: search keys, stock verdict, slug,
 * collections, plan allowance, cache drop. WooCommerce's model differs in
 * one way that matters: a variable product's variations are created one by
 * one, while the store's variants are every combination of the product's
 * options. A variation is therefore found (or made, by adding its values to
 * the product's options) in that grid and priced; combinations nobody
 * priced stay unpriced, which the storefront shows as not for sale. Deleting
 * a variation unprices it.
 *=========================================*/

import { requireScope, requireSitePermission } from '@aglyn/tenant-data-admin/server/api-v1-kit'
import { variantComboKey } from '../../model/product-write'
import {
  createProduct,
  deleteProductOverApi,
  updateProduct,
  updateProductVariant,
  type VariantWrite,
} from '../api-v1/product-writes'
import { jsonRequest, readAnswer, type WooRequestContext } from './woo-context'
import { wooIdsFor, wooIdTarget, type WooIdTarget } from './woo-ids'
import { copyWooImages } from './woo-images'
import { mergeMeta, metaList, type ProductMeta, readProductMeta, readProductMetas, writeProductMeta } from './woo-meta'
import {
  imagesFromWoo,
  optionsWithVariation,
  productWriteFromWoo,
  readWooPage,
  variantWriteFromWoo,
  variationOptionsFromWoo,
  wooError,
  wooImageId,
  wooInvalidId,
  wooNotFound,
  wooPaged,
  wooProduct,
  type WooProductContext,
  wooRefusalFrom,
  wooVariation,
} from './woo-shapes'

type ProductData = Record<string, unknown>
interface StoreVariant {
  id?: string
  options?: Record<string, string>
  sku?: string
  priceUsd?: number
}

const productsOf = (ctx: WooRequestContext) => ctx.api.firestore.collection('hosts').doc(ctx.hostId).collection('products')

const variantsOf = (data: ProductData): StoreVariant[] => (Array.isArray(data['variants']) ? (data['variants'] as StoreVariant[]) : [])
const optionsOf = (data: ProductData): Array<{ name: string; values: string[] }> =>
  Array.isArray(data['options'])
    ? (data['options'] as Array<{ name?: unknown; values?: unknown }>).map((option) => ({
        name: String(option.name ?? ''),
        values: Array.isArray(option.values) ? option.values.map(String) : [],
      }))
    : []

async function categoriesOf(ctx: WooRequestContext): Promise<WooProductContext['categories']> {
  const snap = await ctx.api.firestore.collection('hosts').doc(ctx.hostId).collection('productCategories').get()
  const out = new Map<string, { id: number; name: string; slug: string }>()
  for (const doc of snap.docs) {
    const name = String(doc.get('name') ?? '')
    out.set(doc.id, { id: wooImageId(`category:${doc.id}`), name, slug: String(doc.get('slug') ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-')) })
  }
  return out
}

/** The ids a product's shape needs: its own and each variant's. */
async function idsForProduct(ctx: WooRequestContext, productId: string, data: ProductData) {
  const variants = variantsOf(data).filter((variant) => variant.id)
  const targets: WooIdTarget[] = [
    { kind: 'product', productId },
    ...variants.map((variant) => ({ kind: 'variant' as const, productId, variantId: String(variant.id) })),
  ]
  const ns = await wooIdsFor(ctx.api.firestore, ctx.hostId, targets)
  return { product: ns[0], variants: new Map(variants.map((variant, index) => [String(variant.id), ns[index + 1]])) }
}

/** A product's WooCommerce shape, with what the app stored beside it. */
async function shapeProduct(
  ctx: WooRequestContext,
  productId: string,
  data: ProductData,
  meta: ProductMeta,
  categories: WooProductContext['categories'],
) {
  const ids = await idsForProduct(ctx, productId, data)
  const shaped = wooProduct(data, ids, { origin: ctx.origin, categories })
  return {
    ...shaped,
    sku: shaped.type === 'variable' ? meta.sku : shaped.sku,
    meta_data: metaList(meta.meta),
  }
}

function shapeVariation(
  ctx: WooRequestContext,
  data: ProductData,
  variant: StoreVariant,
  variationId: number,
  productId: number,
  meta: ProductMeta,
) {
  const stored = meta.variants[String(variant.id)] ?? {}
  const shaped = wooVariation(data, variant as never, variationId, { origin: ctx.origin, categories: new Map() })
  return {
    ...shaped,
    parent_id: productId,
    image: shaped.image ?? (stored.image ? { id: wooImageId(stored.image), src: stored.image, name: '', alt: '', position: 0 } : null),
    meta_data: metaList(stored.meta ?? {}),
  }
}

/** The product an integer names, read; `null` when it names none (or a variation). */
async function productByWooId(ctx: WooRequestContext, raw: string | undefined) {
  const target = await wooIdTarget(ctx.api.firestore, ctx.hostId, Number(raw))
  if (!target || target.kind !== 'product') return null
  const snap = await productsOf(ctx).doc(target.productId).get()
  if (!snap.exists || snap.get('deletedAt')) return null
  return { productId: target.productId, data: snap.data() ?? {} }
}

function writeRefusal(ctx: WooRequestContext, hostDoc: FirebaseFirestore.DocumentSnapshot): Response | null {
  const denied = requireScope(ctx.api, 'products:write') ?? requireSitePermission(ctx.api, hostDoc, 'site.edit')
  return denied ? wooError(denied.status, 'woocommerce_rest_cannot_create', 'Sorry, you are not allowed to change products in this store.') : null
}

/** Run one of the store's product writers and read its answer. */
async function run(response: Promise<Response>) {
  return readAnswer(await response)
}

/** The stored product after a write, or a refusal. */
async function reread(ctx: WooRequestContext, productId: string) {
  const snap = await productsOf(ctx).doc(productId).get()
  return snap.exists && !snap.get('deletedAt') ? (snap.data() ?? {}) : null
}

// ── Products ────────────────────────────────────────────────────────────────

async function listProducts(ctx: WooRequestContext): Promise<Response> {
  const search = ctx.url.searchParams
  const page = readWooPage(search)
  const [snap, categories] = await Promise.all([productsOf(ctx).get(), categoriesOf(ctx)])
  const status = search.get('status')
  const sku = search.get('sku')
  const term = (search.get('search') ?? '').toLowerCase()
  const type = search.get('type')
  const include = new Set((search.get('include') ?? '').split(',').map(Number).filter(Boolean))
  let docs = snap.docs.filter((doc) => !doc.get('deletedAt'))
  if (status && status !== 'any') {
    const wanted = status === 'publish' ? 'active' : status === 'private' ? 'archived' : 'draft'
    docs = docs.filter((doc) => (doc.get('status') ?? 'draft') === wanted)
  }
  if (term) docs = docs.filter((doc) => String(doc.get('name') ?? '').toLowerCase().includes(term))
  if (type === 'simple' || type === 'variable') {
    docs = docs.filter((doc) => (optionsOf(doc.data()).length > 0 ? 'variable' : 'simple') === type)
  }
  const metas = await readProductMetas(ctx.api.firestore, ctx.hostId, docs.map((doc) => doc.id))
  if (sku) {
    const wanted = new Set(sku.split(',').map((value) => value.trim()).filter(Boolean))
    docs = docs.filter(
      (doc) => wanted.has(metas.get(doc.id)?.sku ?? '') || variantsOf(doc.data()).some((variant) => variant.sku && wanted.has(variant.sku)),
    )
  }
  if (include.size) {
    const ids = await wooIdsFor(ctx.api.firestore, ctx.hostId, docs.map((doc) => ({ kind: 'product', productId: doc.id })))
    docs = docs.filter((_, index) => include.has(ids[index]))
  }
  const ascending = search.get('order') === 'asc'
  docs.sort((a, b) => {
    const delta = Number(a.get('createdAtMs') ?? 0) - Number(b.get('createdAtMs') ?? 0)
    return ascending ? delta : -delta
  })
  const window = docs.slice(page.offset, page.offset + page.perPage)
  const shaped = await Promise.all(
    window.map((doc) => shapeProduct(ctx, doc.id, doc.data(), metas.get(doc.id) as ProductMeta, categories)),
  )
  return wooPaged(shaped, { ...page, offset: 0 }, { 'X-WP-Total': String(docs.length), 'X-WP-TotalPages': String(Math.max(1, Math.ceil(docs.length / page.perPage))) })
}

async function getProduct(ctx: WooRequestContext, raw: string): Promise<Response> {
  const found = await productByWooId(ctx, raw)
  if (!found) return wooInvalidId('product')
  const [meta, categories] = await Promise.all([readProductMeta(ctx.api.firestore, ctx.hostId, found.productId), categoriesOf(ctx)])
  return Response.json(await shapeProduct(ctx, found.productId, found.data, meta, categories))
}

/** The store's category ids for the WooCommerce category ids a write names. */
async function storeCategoryIds(ctx: WooRequestContext, wooIds: readonly number[]) {
  if (!wooIds.length) return undefined
  const categories = await categoriesOf(ctx)
  const wanted = new Set(wooIds)
  return [...categories.entries()].filter(([, category]) => wanted.has(category.id)).map(([id]) => id)
}

async function hostDoc(ctx: WooRequestContext) {
  return ctx.api.site?.snapshot ?? (await ctx.api.firestore.collection('hosts').doc(ctx.hostId).get())
}

/**
 * A write's `mediaUrls` as the store's own addresses: each picture an app
 * named by its address, copied into the site's library (`woo-images.ts`).
 */
async function withLibraryImages(ctx: WooRequestContext, values: Record<string, unknown>, productName: string): Promise<void> {
  if (!Array.isArray(values['mediaUrls'])) return
  const sources = (values['mediaUrls'] as unknown[]).map(String)
  const copies = await copyWooImages(ctx, productName, sources)
  values['mediaUrls'] = [...new Set(sources.map((src) => copies.get(src)).filter((src): src is string => Boolean(src)))]
}

/** Create one product from a WooCommerce body; answers its id or a refusal. */
async function createOne(ctx: WooRequestContext, body: Record<string, unknown>): Promise<{ productId: string } | { refusal: Response }> {
  const parsed = productWriteFromWoo(body, true)
  if ('error' in parsed) return { refusal: wooError(400, 'woocommerce_rest_invalid_param', parsed.error) }
  const values: Record<string, unknown> = { ...parsed.values }
  const categoryIds = await storeCategoryIds(ctx, parsed.categoryIds)
  if (categoryIds?.length) values['categoryIds'] = categoryIds
  if (parsed.simpleVariant) values['variants'] = [{ options: {}, ...parsed.simpleVariant }]
  await withLibraryImages(ctx, values, String(values['name'] ?? ''))
  const answer = await run(createProduct(jsonRequest('POST', values), ctx.api, ctx.hostId))
  if (answer.status >= 400) return { refusal: wooRefusalFrom(answer) }
  const productId = String((answer.body as { id?: unknown })?.id ?? '')
  const meta: ProductMeta = {
    sku: typeof body['sku'] === 'string' ? body['sku'].trim() : '',
    meta: mergeMeta({}, body['meta_data']),
    variants: {},
  }
  if (meta.sku || Object.keys(meta.meta).length) await writeProductMeta(ctx.api.firestore, ctx.hostId, productId, meta)
  return { productId }
}

/** Update one product from a WooCommerce body. */
async function updateOne(ctx: WooRequestContext, productId: string, body: Record<string, unknown>): Promise<Response | null> {
  const parsed = productWriteFromWoo(body, false)
  if ('error' in parsed) return wooError(400, 'woocommerce_rest_invalid_param', parsed.error)
  const values: Record<string, unknown> = { ...parsed.values }
  const categoryIds = await storeCategoryIds(ctx, parsed.categoryIds)
  if (categoryIds) values['categoryIds'] = categoryIds
  if (parsed.simpleVariant) {
    const stored = await reread(ctx, productId)
    if (stored && !optionsOf(stored).length && !values['options']) values['variants'] = [{ options: {}, ...parsed.simpleVariant }]
  }
  if (Array.isArray(values['mediaUrls'])) {
    const stored = await reread(ctx, productId)
    await withLibraryImages(ctx, values, String(values['name'] ?? stored?.['name'] ?? ''))
  }
  if (Object.keys(values).length) {
    const answer = await run(updateProduct(jsonRequest('PATCH', values), ctx.api, ctx.hostId, productId))
    if (answer.status >= 400) return wooRefusalFrom(answer)
  }
  if ('sku' in body || 'meta_data' in body) {
    const meta = await readProductMeta(ctx.api.firestore, ctx.hostId, productId)
    if (typeof body['sku'] === 'string') meta.sku = body['sku'].trim()
    meta.meta = mergeMeta(meta.meta, body['meta_data'])
    await writeProductMeta(ctx.api.firestore, ctx.hostId, productId, meta)
  }
  return null
}

async function postProduct(ctx: WooRequestContext): Promise<Response> {
  const created = await createOne(ctx, ctx.body)
  if ('refusal' in created) return created.refusal
  ctx.note({ productId: created.productId })
  const data = await reread(ctx, created.productId)
  if (!data) return wooInvalidId('product')
  const [meta, categories] = await Promise.all([readProductMeta(ctx.api.firestore, ctx.hostId, created.productId), categoriesOf(ctx)])
  return Response.json(await shapeProduct(ctx, created.productId, data, meta, categories), { status: 201 })
}

async function putProduct(ctx: WooRequestContext, raw: string): Promise<Response> {
  const found = await productByWooId(ctx, raw)
  if (!found) return wooInvalidId('product')
  const refused = await updateOne(ctx, found.productId, ctx.body)
  if (refused) return refused
  return getProduct(ctx, raw)
}

async function deleteProduct(ctx: WooRequestContext, raw: string): Promise<Response> {
  const found = await productByWooId(ctx, raw)
  if (!found) return wooInvalidId('product')
  const [meta, categories] = await Promise.all([readProductMeta(ctx.api.firestore, ctx.hostId, found.productId), categoriesOf(ctx)])
  const before = await shapeProduct(ctx, found.productId, found.data, meta, categories)
  const answer = await run(deleteProductOverApi(ctx.api, ctx.hostId, found.productId))
  if (answer.status >= 400) return wooRefusalFrom(answer)
  return Response.json(before)
}

async function batchProducts(ctx: WooRequestContext): Promise<Response> {
  const out: Record<string, unknown[]> = { create: [], update: [], delete: [] }
  const categories = await categoriesOf(ctx)
  const asError = async (response: Response) => {
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
    return { id: 0, error: { code: body['code'], message: body['message'], data: body['data'] } }
  }
  for (const body of (Array.isArray(ctx.body['create']) ? ctx.body['create'] : []).slice(0, 100)) {
    const created = await createOne(ctx, (body ?? {}) as Record<string, unknown>)
    if ('refusal' in created) out['create'].push(await asError(created.refusal))
    else {
      const data = (await reread(ctx, created.productId)) ?? {}
      const meta = await readProductMeta(ctx.api.firestore, ctx.hostId, created.productId)
      out['create'].push(await shapeProduct(ctx, created.productId, data, meta, categories))
    }
  }
  for (const body of (Array.isArray(ctx.body['update']) ? ctx.body['update'] : []).slice(0, 100)) {
    const record = (body ?? {}) as Record<string, unknown>
    const found = await productByWooId(ctx, String(record['id'] ?? ''))
    if (!found) {
      out['update'].push(await asError(wooInvalidId('product')))
      continue
    }
    const refused = await updateOne(ctx, found.productId, record)
    if (refused) out['update'].push(await asError(refused))
    else {
      const data = (await reread(ctx, found.productId)) ?? {}
      const meta = await readProductMeta(ctx.api.firestore, ctx.hostId, found.productId)
      out['update'].push(await shapeProduct(ctx, found.productId, data, meta, categories))
    }
  }
  for (const raw of (Array.isArray(ctx.body['delete']) ? ctx.body['delete'] : []).slice(0, 100)) {
    out['delete'].push(await (await deleteProduct(ctx, String(raw))).json().catch(() => ({})))
  }
  return Response.json(out)
}

// ── Variations ──────────────────────────────────────────────────────────────

/**
 * Find or make the variants a set of WooCommerce variation writes name, and
 * apply their prices, in as few saves as the writes allow: one to add every
 * missing option value, one for every variant's fields. Answers, per write,
 * the variant id it landed on, or a refusal.
 */
async function applyVariations(
  ctx: WooRequestContext,
  productId: string,
  writes: ReadonlyArray<{ variantId?: string; body: Record<string, unknown> }>,
): Promise<{ results: Array<{ variantId: string } | { refusal: Response }> } | { refusal: Response }> {
  const stored = await reread(ctx, productId)
  if (!stored) return { refusal: wooInvalidId('product') }
  let options = optionsOf(stored)
  const selections = writes.map((write) =>
    write.variantId ? null : variationOptionsFromWoo(write.body['attributes'], options),
  )
  for (const selection of selections) {
    if (!selection) continue
    const extended = optionsWithVariation(options, selection)
    if (extended) options = extended
  }
  if (JSON.stringify(options) !== JSON.stringify(optionsOf(stored))) {
    const answer = await run(updateProduct(jsonRequest('PATCH', { options }), ctx.api, ctx.hostId, productId))
    if (answer.status >= 400) return { refusal: wooRefusalFrom(answer) }
  }
  const current = (await reread(ctx, productId)) ?? stored
  const variants = variantsOf(current)
  const byCombo = new Map(variants.map((variant) => [variantComboKey(variant.options), String(variant.id)]))
  const results: Array<{ variantId: string } | { refusal: Response }> = []
  const variantWrites: Array<Record<string, unknown>> = []
  const images: string[] = []
  writes.forEach((write, index) => {
    const variantId = write.variantId ?? byCombo.get(variantComboKey(selections[index] ?? {}))
    if (!variantId || !variants.some((variant) => String(variant.id) === variantId)) {
      results.push({ refusal: wooError(400, 'woocommerce_rest_invalid_param', 'The variation’s attributes do not name one of the product’s variations.') })
      return
    }
    const read = variantWriteFromWoo(write.body)
    if ('error' in read) {
      results.push({ refusal: wooError(400, 'woocommerce_rest_invalid_param', read.error) })
      return
    }
    if (Object.keys(read.write).length) variantWrites.push({ id: variantId, ...(read.write as VariantWrite) })
    const image = imagesFromWoo(write.body['image'] ? [write.body['image']] : [])?.[0]
    if (image) images.push(image)
    results.push({ variantId })
  })
  const media = Array.isArray(current['mediaUrls']) ? (current['mediaUrls'] as string[]) : []
  const copies = images.length ? await copyWooImages(ctx, String(current['name'] ?? ''), images) : new Map<string, string | null>()
  const newImages = [...new Set(images.map((src) => copies.get(src)).filter((src): src is string => Boolean(src)))].filter((src) => !media.includes(src))
  if (variantWrites.length || newImages.length) {
    const body: Record<string, unknown> = {}
    if (variantWrites.length) body['variants'] = variantWrites
    if (newImages.length) body['mediaUrls'] = [...media, ...newImages]
    const answer = await run(updateProduct(jsonRequest('PATCH', body), ctx.api, ctx.hostId, productId))
    if (answer.status >= 400) return { refusal: wooRefusalFrom(answer) }
  }
  // What the app keeps on each variation: its meta and its picture.
  const meta = await readProductMeta(ctx.api.firestore, ctx.hostId, productId)
  let metaChanged = false
  writes.forEach((write, index) => {
    const result = results[index]
    if (!('variantId' in result)) return
    const entry = { ...(meta.variants[result.variantId] ?? {}) }
    if ('meta_data' in write.body) {
      entry.meta = mergeMeta(entry.meta ?? {}, write.body['meta_data'])
      metaChanged = true
    }
    const image = imagesFromWoo(write.body['image'] ? [write.body['image']] : [])?.[0]
    if (image) {
      entry.image = image
      metaChanged = true
    }
    meta.variants[result.variantId] = entry
  })
  if (metaChanged) await writeProductMeta(ctx.api.firestore, ctx.hostId, productId, meta)
  return { results }
}

async function variationContext(ctx: WooRequestContext, rawProduct: string) {
  const found = await productByWooId(ctx, rawProduct)
  if (!found) return null
  return found
}

async function shapeAllVariations(ctx: WooRequestContext, productId: string) {
  const data = (await reread(ctx, productId)) ?? {}
  const [ids, meta] = await Promise.all([idsForProduct(ctx, productId, data), readProductMeta(ctx.api.firestore, ctx.hostId, productId)])
  return {
    data,
    ids,
    meta,
    shaped: new Map(
      variantsOf(data).map((variant) => [
        String(variant.id),
        shapeVariation(ctx, data, variant, ids.variants.get(String(variant.id)) as number, ids.product, meta),
      ]),
    ),
  }
}

async function listVariations(ctx: WooRequestContext, rawProduct: string): Promise<Response> {
  const found = await variationContext(ctx, rawProduct)
  if (!found) return wooInvalidId('product')
  const { shaped } = await shapeAllVariations(ctx, found.productId)
  let list = [...shaped.values()]
  const sku = ctx.url.searchParams.get('sku')
  if (sku) list = list.filter((variation) => variation.sku === sku)
  return wooPaged(list, readWooPage(ctx.url.searchParams))
}

async function variantIdFor(ctx: WooRequestContext, productId: string, raw: string): Promise<string | null> {
  const target = await wooIdTarget(ctx.api.firestore, ctx.hostId, Number(raw))
  return target?.kind === 'variant' && target.productId === productId ? target.variantId : null
}

async function getVariation(ctx: WooRequestContext, rawProduct: string, rawVariation: string): Promise<Response> {
  const found = await variationContext(ctx, rawProduct)
  if (!found) return wooInvalidId('product')
  const variantId = await variantIdFor(ctx, found.productId, rawVariation)
  const shaped = variantId ? (await shapeAllVariations(ctx, found.productId)).shaped.get(variantId) : undefined
  return shaped ? Response.json(shaped) : wooInvalidId('variation')
}

async function postVariation(ctx: WooRequestContext, rawProduct: string): Promise<Response> {
  const found = await variationContext(ctx, rawProduct)
  if (!found) return wooInvalidId('product')
  const applied = await applyVariations(ctx, found.productId, [{ body: ctx.body }])
  if ('refusal' in applied) return applied.refusal
  const result = applied.results[0]
  if ('refusal' in result) return result.refusal
  const shaped = (await shapeAllVariations(ctx, found.productId)).shaped.get(result.variantId)
  return Response.json(shaped, { status: 201 })
}

async function putVariation(ctx: WooRequestContext, rawProduct: string, rawVariation: string): Promise<Response> {
  const found = await variationContext(ctx, rawProduct)
  if (!found) return wooInvalidId('product')
  const variantId = await variantIdFor(ctx, found.productId, rawVariation)
  if (!variantId) return wooInvalidId('variation')
  const applied = await applyVariations(ctx, found.productId, [{ variantId, body: ctx.body }])
  if ('refusal' in applied) return applied.refusal
  const result = applied.results[0]
  if ('refusal' in result) return result.refusal
  return Response.json((await shapeAllVariations(ctx, found.productId)).shaped.get(variantId))
}

async function deleteVariation(ctx: WooRequestContext, rawProduct: string, rawVariation: string): Promise<Response> {
  const found = await variationContext(ctx, rawProduct)
  if (!found) return wooInvalidId('product')
  const variantId = await variantIdFor(ctx, found.productId, rawVariation)
  if (!variantId) return wooInvalidId('variation')
  const before = (await shapeAllVariations(ctx, found.productId)).shaped.get(variantId)
  const answer = await run(
    updateProductVariant(jsonRequest('PATCH', { priceUsd: null }), ctx.api, ctx.hostId, found.productId, variantId),
  )
  if (answer.status >= 400) return wooRefusalFrom(answer)
  return Response.json(before)
}

async function batchVariations(ctx: WooRequestContext, rawProduct: string): Promise<Response> {
  const found = await variationContext(ctx, rawProduct)
  if (!found) return wooInvalidId('product')
  const creates = (Array.isArray(ctx.body['create']) ? ctx.body['create'] : []).slice(0, 100) as Array<Record<string, unknown>>
  const updates = (Array.isArray(ctx.body['update']) ? ctx.body['update'] : []).slice(0, 100) as Array<Record<string, unknown>>
  const deletes = (Array.isArray(ctx.body['delete']) ? ctx.body['delete'] : []).slice(0, 100)
  const updateIds = await Promise.all(updates.map((body) => variantIdFor(ctx, found.productId, String(body?.['id'] ?? ''))))
  const writes = [
    ...creates.map((body) => ({ body: body ?? {} })),
    ...updates.map((body, index) => ({ variantId: updateIds[index] ?? '__missing__', body: body ?? {} })),
  ]
  const applied = writes.length ? await applyVariations(ctx, found.productId, writes) : { results: [] }
  if ('refusal' in applied) return applied.refusal
  const after = await shapeAllVariations(ctx, found.productId)
  const toEntry = async (result: { variantId: string } | { refusal: Response }) => {
    if ('variantId' in result) return after.shaped.get(result.variantId) ?? { id: 0 }
    const body = (await result.refusal.json().catch(() => ({}))) as Record<string, unknown>
    return { id: 0, error: { code: body['code'], message: body['message'], data: body['data'] } }
  }
  const createResults = await Promise.all(applied.results.slice(0, creates.length).map(toEntry))
  const updateResults = await Promise.all(applied.results.slice(creates.length).map(toEntry))
  const deleteResults: unknown[] = []
  for (const raw of deletes) deleteResults.push(await (await deleteVariation(ctx, rawProduct, String(raw))).json().catch(() => ({})))
  return Response.json({ create: createResults, update: updateResults, delete: deleteResults })
}

// ── Dispatch ────────────────────────────────────────────────────────────────

/** `products…` under `/wc/v3`. `null` when the route is not a product route. */
export async function handleWooProducts(ctx: WooRequestContext): Promise<Response | null> {
  const [, first, second, third, fourth] = ctx.segments
  const method = ctx.request.method
  const writing = method !== 'GET' && method !== 'HEAD'
  if (writing) {
    const refused = writeRefusal(ctx, await hostDoc(ctx))
    if (refused) return refused
  } else {
    const denied = requireScope(ctx.api, 'products:read')
    if (denied) return wooError(403, 'woocommerce_rest_cannot_view', 'Sorry, you cannot list resources.')
  }
  if (first === undefined) {
    if (method === 'GET') return listProducts(ctx)
    if (method === 'POST') return postProduct(ctx)
    return null
  }
  if (first === 'batch' && second === undefined && (method === 'POST' || method === 'PUT' || method === 'PATCH')) return batchProducts(ctx)
  if (first === 'categories' && second === undefined && method === 'GET') {
    const categories = [...(await categoriesOf(ctx)).values()].map((category) => ({
      ...category,
      parent: 0,
      description: '',
      display: 'default',
      image: null,
      menu_order: 0,
      count: 0,
    }))
    return wooPaged(categories, readWooPage(ctx.url.searchParams))
  }
  if ((first === 'tags' || first === 'attributes' || first === 'shipping_classes') && second === undefined && method === 'GET') {
    return wooPaged([], readWooPage(ctx.url.searchParams))
  }
  if (!/^\d+$/.test(first)) return null
  if (second === undefined) {
    if (method === 'GET') return getProduct(ctx, first)
    if (method === 'PUT' || method === 'PATCH' || method === 'POST') return putProduct(ctx, first)
    if (method === 'DELETE') return deleteProduct(ctx, first)
    return null
  }
  if (second !== 'variations' || fourth !== undefined) return null
  if (third === undefined) {
    if (method === 'GET') return listVariations(ctx, first)
    if (method === 'POST') return postVariation(ctx, first)
    return null
  }
  if (third === 'batch' && (method === 'POST' || method === 'PUT' || method === 'PATCH')) return batchVariations(ctx, first)
  if (!/^\d+$/.test(third)) return wooNotFound()
  if (method === 'GET') return getVariation(ctx, first, third)
  if (method === 'PUT' || method === 'PATCH' || method === 'POST') return putVariation(ctx, first, third)
  if (method === 'DELETE') return deleteVariation(ctx, first, third)
  return null
}
