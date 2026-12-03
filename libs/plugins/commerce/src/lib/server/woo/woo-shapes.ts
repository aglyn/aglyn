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
 * THE WOOCOMMERCE DIALECT, PURE (see `woo-route.ts`).
 *
 * Translations both ways between the store's own records and the shapes the
 * WooCommerce REST API v3 answers and accepts: products and their
 * variations, orders, statuses, money, dates and errors. Nothing here reads
 * or writes; the integer ids WooCommerce clients expect are looked up by the
 * caller (`woo-ids.ts`) and handed in.
 *
 * Conventions the clients lean on, kept exactly:
 * - money is a string with two decimals (`"19.99"`), never a number;
 * - dates are `YYYY-MM-DDTHH:mm:ss` with no zone, in the store's time and in
 *   GMT (`_gmt`); every store here reports UTC, so the two agree;
 * - ids are positive integers;
 * - an error is `{ code, message, data: { status } }`.
 *=========================================*/

import { htmlDescriptionToText, looksLikeHtml } from '@aglyn/aglyn/app-utils/html-description-text'
import { absoluteMediaSrc } from '@aglyn/aglyn/app-utils/media-ref'
import type { ProductWriteValues, VariantWrite } from '../api-v1/product-writes'

// ── Money, dates, errors ────────────────────────────────────────────────────

/** Dollars as WooCommerce writes them: `"19.99"`, or `""` for none. */
export function wooMoney(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : ''
}

/** Integer cents as WooCommerce money. */
export const wooCents = (cents: number | null | undefined): string =>
  wooMoney(typeof cents === 'number' && Number.isFinite(cents) ? cents / 100 : 0)

/**
 * A WooCommerce price string as dollars: `null` for blank, `undefined` when
 * it is not a price at all (the caller refuses it).
 */
export function readWooMoney(value: unknown): number | null | undefined {
  if (value === null || value === undefined || value === '') return null
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : ''
  if (!/^\d+(\.\d{1,4})?$/.test(text)) return undefined
  return Math.round(Number(text) * 100) / 100
}

/** A moment as WooCommerce dates it: no zone, seconds precision, UTC. */
export function wooDate(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return null
  return new Date(ms).toISOString().slice(0, 19)
}

/** A WooCommerce `after`/`before` filter as epoch ms; a zoneless date is UTC, as this store's dates are. */
export function readWooDate(value: string | null): number | null {
  if (!value) return null
  const text = /([zZ]|[+-]\d\d:?\d\d)$/.test(value) ? value : `${value}Z`
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? ms : null
}

/** WooCommerce's error envelope. */
export function wooError(status: number, code: string, message: string, headers: Record<string, string> = {}): Response {
  return Response.json({ code, message, data: { status } }, { status, headers })
}

export const wooNotFound = (message = 'No route was found matching the URL and request method.') =>
  wooError(404, 'rest_no_route', message)

export const wooInvalidId = (what: 'product' | 'variation' | 'order' | 'webhook' | 'note') =>
  wooError(404, `woocommerce_rest_${what === 'variation' ? 'product_variation' : what === 'note' ? 'order_note' : what}_invalid_id`, 'Invalid ID.')

/** A product or order refusal from the store's own checks, in WooCommerce's words. */
export function wooRefusalFrom(response: { status: number; body: unknown }): Response {
  const error = (response.body as { error?: { message?: string; fields?: Record<string, string> } } | null)?.error
  const fields = error?.fields ? Object.entries(error.fields).map(([field, why]) => `${field}: ${why}`).join('; ') : ''
  const message = [error?.message ?? 'The request was refused.', fields].filter(Boolean).join(' — ')
  const status = response.status >= 400 ? response.status : 400
  const code = status === 404 ? 'woocommerce_rest_invalid_id' : status === 403 ? 'woocommerce_rest_cannot_create' : 'woocommerce_rest_invalid_param'
  return wooError(status, code, message)
}

// ── Pagination ──────────────────────────────────────────────────────────────

export interface WooPage {
  page: number
  perPage: number
  offset: number
}

/** `page`, `per_page` (1–100, default 10) and `offset`, as WooCommerce reads them. */
export function readWooPage(search: URLSearchParams): WooPage {
  const perPageRaw = Number(search.get('per_page') ?? 10)
  const perPage = Number.isInteger(perPageRaw) ? Math.min(100, Math.max(1, perPageRaw)) : 10
  const pageRaw = Number(search.get('page') ?? 1)
  const page = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1
  const offsetRaw = Number(search.get('offset') ?? NaN)
  const offset = Number.isInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : (page - 1) * perPage
  return { page, perPage, offset }
}

/** One page of a list, with the headers WordPress sets on every collection. */
export function wooPaged<T>(items: readonly T[], page: WooPage, extra: Record<string, string> = {}): Response {
  const total = items.length
  const totalPages = Math.max(1, Math.ceil(total / page.perPage))
  return Response.json(items.slice(page.offset, page.offset + page.perPage), {
    headers: { 'X-WP-Total': String(total), 'X-WP-TotalPages': String(totalPages), ...extra },
  })
}

// ── Statuses ────────────────────────────────────────────────────────────────

/** An order's status as WooCommerce names it. */
export function wooOrderStatus(status: unknown): string {
  switch (status) {
    case 'paid':
    case 'partially_fulfilled':
      return 'processing'
    case 'fulfilled':
    case 'delivered':
      return 'completed'
    case 'cancelled':
      return 'cancelled'
    case 'refunded':
      return 'refunded'
    default:
      return 'pending'
  }
}

/**
 * The store statuses a WooCommerce `status` filter means. `any` (or none) is
 * every status; `on-hold`, `failed`, `checkout-draft` and `trash` match none,
 * because no order here is ever in them.
 */
export function storeStatusesForWooFilter(filter: string | null): ReadonlySet<string> | null {
  const names = String(filter ?? '')
    .split(',')
    .map((name) => name.trim().replace(/^wc-/, ''))
    .filter(Boolean)
  if (!names.length || names.includes('any')) return null
  const statuses = new Set<string>()
  for (const name of names) {
    if (name === 'processing') ['paid', 'partially_fulfilled'].forEach((s) => statuses.add(s))
    else if (name === 'completed') ['fulfilled', 'delivered'].forEach((s) => statuses.add(s))
    else if (name === 'pending' || name === 'cancelled' || name === 'refunded') statuses.add(name)
  }
  return statuses
}

/** A product's status as WooCommerce names it. */
export const wooProductStatus = (status: unknown): string =>
  status === 'active' ? 'publish' : status === 'archived' ? 'private' : 'draft'

/** A WooCommerce product status as the store's: only `publish` is on sale. */
export function storeProductStatus(status: unknown): 'active' | 'draft' | 'archived' | undefined {
  if (status === undefined || status === null || status === '') return undefined
  if (status === 'publish') return 'active'
  if (status === 'private' || status === 'trash') return 'archived'
  return 'draft'
}

// ── Products ────────────────────────────────────────────────────────────────

export interface WooProductIds {
  product: number
  /** Variant id → its WooCommerce variation id. */
  variants: ReadonlyMap<string, number>
}

interface StoreVariant {
  id?: string
  options?: Record<string, string>
  sku?: string
  priceUsd?: number
  compareAtPriceUsd?: number
  weightGrams?: number
  inventory?: number | null
  imageUrl?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function variantsOf(data: Record<string, unknown>): StoreVariant[] {
  return Array.isArray(data['variants']) ? (data['variants'] as StoreVariant[]) : []
}

function optionsOf(data: Record<string, unknown>): Array<{ name: string; values: string[] }> {
  return Array.isArray(data['options'])
    ? (data['options'] as Array<Record<string, unknown>>)
        .filter(isRecord)
        .map((option) => ({ name: String(option['name'] ?? ''), values: Array.isArray(option['values']) ? option['values'].map(String) : [] }))
    : []
}

/** A stable small integer for an image, from its address. */
export function wooImageId(src: string): number {
  let hash = 0
  for (let index = 0; index < src.length; index += 1) hash = (hash * 31 + src.charCodeAt(index)) | 0
  return (Math.abs(hash) % 900_000_000) + 100_000
}

/**
 * An image as WooCommerce answers it. A library file is stored by its
 * site-relative address, so an app is sent it absolute, on the store's own
 * address; its id stays the stored address's.
 */
function wooImage(src: string, position: number, name: string, origin: string) {
  const absolute = absoluteMediaSrc(src, { origin }) ?? src
  return { id: wooImageId(src), src: absolute, name, alt: name, position, date_created: null, date_created_gmt: null }
}

/** A weight as WooCommerce writes it, in the store's unit: grams (`woocommerce_weight_unit`). */
const gramsText = (grams: number | undefined): string =>
  typeof grams === 'number' && Number.isFinite(grams) ? String(Math.round(grams)) : ''

function stockOf(variants: readonly StoreVariant[]) {
  const tracked = variants.filter((variant) => typeof variant.inventory === 'number')
  if (!tracked.length) return { manage_stock: false, stock_quantity: null, stock_status: 'instock' }
  const total = tracked.reduce((sum, variant) => sum + Number(variant.inventory ?? 0), 0)
  return { manage_stock: true, stock_quantity: total, stock_status: total > 0 ? 'instock' : 'outofstock' }
}

/** The prices of one variant in WooCommerce's three fields. */
function pricesOf(variant: StoreVariant | undefined) {
  const price = typeof variant?.priceUsd === 'number' ? variant.priceUsd : null
  const compare = typeof variant?.compareAtPriceUsd === 'number' ? variant.compareAtPriceUsd : null
  const onSale = price !== null && compare !== null && compare > price
  return {
    price: wooMoney(price),
    regular_price: wooMoney(onSale ? compare : price),
    sale_price: onSale ? wooMoney(price) : '',
    on_sale: onSale,
    purchasable: price !== null,
  }
}

export interface WooProductContext {
  /** The store's own address, for `permalink`. */
  origin: string
  categories: ReadonlyMap<string, { id: number; name: string; slug: string }>
}

/** A product as `GET /wc/v3/products/{id}` answers it. */
export function wooProduct(data: Record<string, unknown>, ids: WooProductIds, context: WooProductContext) {
  const variants = variantsOf(data)
  const options = optionsOf(data)
  const variable = options.length > 0
  const name = String(data['name'] ?? '')
  const media = Array.isArray(data['mediaUrls']) ? (data['mediaUrls'] as unknown[]).map(String) : []
  const first = variants[0]
  const created = wooDate(Number(data['createdAtMs'] ?? 0))
  const modified = wooDate(Number(data['updatedAtMs'] ?? data['createdAtMs'] ?? 0))
  const priced = variants.filter((variant) => typeof variant.priceUsd === 'number')
  const lowest = priced.length ? priced.reduce((low, variant) => (Number(variant.priceUsd) < Number(low.priceUsd) ? variant : low)) : undefined
  const categoryIds = Array.isArray(data['categoryIds']) ? (data['categoryIds'] as unknown[]).map(String) : []
  return {
    id: ids.product,
    name,
    slug: String(data['slug'] ?? ''),
    permalink: data['slug'] ? `${context.origin}/products/${String(data['slug'])}` : context.origin,
    date_created: created,
    date_created_gmt: created,
    date_modified: modified,
    date_modified_gmt: modified,
    type: variable ? 'variable' : 'simple',
    status: wooProductStatus(data['status']),
    featured: false,
    catalog_visibility: 'visible',
    description: String(data['description'] ?? ''),
    short_description: '',
    sku: variable ? '' : String(first?.sku ?? ''),
    ...pricesOf(variable ? lowest : first),
    total_sales: 0,
    virtual: data['type'] === 'service',
    downloadable: data['type'] === 'digital',
    downloads: [],
    tax_status: 'taxable',
    tax_class: '',
    ...stockOf(variants),
    backorders: 'no',
    backorders_allowed: false,
    backordered: false,
    sold_individually: false,
    weight: variable ? '' : gramsText(first?.weightGrams),
    dimensions: { length: '', width: '', height: '' },
    shipping_required: data['type'] !== 'service' && data['type'] !== 'digital',
    shipping_taxable: true,
    shipping_class: '',
    shipping_class_id: 0,
    reviews_allowed: false,
    average_rating: '0.00',
    rating_count: 0,
    related_ids: [],
    upsell_ids: [],
    cross_sell_ids: [],
    parent_id: 0,
    purchase_note: '',
    categories: categoryIds
      .map((id) => context.categories.get(id))
      .filter((category): category is { id: number; name: string; slug: string } => Boolean(category)),
    tags: (Array.isArray(data['tags']) ? (data['tags'] as unknown[]).map(String) : []).map((tag) => ({
      id: wooImageId(`tag:${tag}`),
      name: tag,
      slug: tag.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    })),
    images: media.map((src, position) => wooImage(src, position, name, context.origin)),
    attributes: options.map((option, position) => ({
      id: 0,
      name: option.name,
      position,
      visible: true,
      variation: true,
      options: option.values,
    })),
    default_attributes: [],
    variations: variable ? variants.map((variant) => ids.variants.get(String(variant.id))).filter((id): id is number => typeof id === 'number') : [],
    grouped_products: [],
    menu_order: 0,
    meta_data: [],
  }
}

/** One variant as `GET /wc/v3/products/{id}/variations/{vid}` answers it. */
export function wooVariation(
  data: Record<string, unknown>,
  variant: StoreVariant,
  variationId: number,
  context: WooProductContext,
) {
  const created = wooDate(Number(data['createdAtMs'] ?? 0))
  const modified = wooDate(Number(data['updatedAtMs'] ?? data['createdAtMs'] ?? 0))
  const tracked = typeof variant.inventory === 'number'
  const prices = pricesOf(variant)
  const image = variant.imageUrl ? wooImage(variant.imageUrl, 0, String(data['name'] ?? ''), context.origin) : null
  return {
    id: variationId,
    date_created: created,
    date_created_gmt: created,
    date_modified: modified,
    date_modified_gmt: modified,
    description: '',
    permalink: data['slug'] ? `${context.origin}/products/${String(data['slug'])}` : context.origin,
    sku: String(variant.sku ?? ''),
    ...prices,
    status: prices.purchasable ? 'publish' : 'private',
    virtual: data['type'] === 'service',
    downloadable: false,
    downloads: [],
    tax_status: 'taxable',
    tax_class: '',
    manage_stock: tracked,
    stock_quantity: tracked ? Number(variant.inventory) : null,
    stock_status: tracked && Number(variant.inventory) <= 0 ? 'outofstock' : 'instock',
    backorders: 'no',
    backorders_allowed: false,
    backordered: false,
    weight: gramsText(variant.weightGrams),
    dimensions: { length: '', width: '', height: '' },
    shipping_class: '',
    shipping_class_id: 0,
    image,
    attributes: Object.entries(variant.options ?? {}).map(([name, option]) => ({ id: 0, name, option })),
    menu_order: 0,
    meta_data: [],
  }
}

// ── Reading a product write ─────────────────────────────────────────────────

/** An attribute as a WooCommerce write names one. */
interface WooAttributeIn {
  name: string
  options: string[]
  variation: boolean
}

function readAttributes(value: unknown): WooAttributeIn[] | null {
  if (!Array.isArray(value)) return null
  return value.filter(isRecord).map((attribute) => ({
    name: String(attribute['name'] ?? '').trim(),
    options: (Array.isArray(attribute['options'])
      ? attribute['options']
      : typeof attribute['option'] === 'string'
        ? [attribute['option']]
        : []
    )
      .map((option) => String(option).trim())
      .filter(Boolean),
    // WooCommerce's own default for an attribute sent without the flag is
    // false; an app that sends variations always sets it.
    variation: attribute['variation'] === true,
  }))
}

/** The prices of a WooCommerce write as the store's variant write. */
export function variantWriteFromWoo(body: Record<string, unknown>): { write: VariantWrite } | { error: string } {
  const write: VariantWrite = {}
  const regular = 'regular_price' in body ? readWooMoney(body['regular_price']) : undefined
  const sale = 'sale_price' in body ? readWooMoney(body['sale_price']) : undefined
  if ('regular_price' in body && regular === undefined) return { error: 'regular_price is not a price' }
  if ('sale_price' in body && sale === undefined) return { error: 'sale_price is not a price' }
  if (typeof sale === 'number' && typeof regular === 'number' && sale < regular) {
    write.priceUsd = sale
    write.compareAtPriceUsd = regular
  } else if ('regular_price' in body) {
    write.priceUsd = regular ?? null
    write.compareAtPriceUsd = null
  } else if (typeof sale === 'number') {
    write.priceUsd = sale
  }
  if (typeof body['sku'] === 'string') write.sku = body['sku'].trim() || null
  if ('weight' in body) {
    const grams = readWooMoney(body['weight'])
    if (grams === undefined) return { error: 'weight is not a number' }
    write.weightGrams = grams === null ? null : Math.round(grams)
  }
  if (body['manage_stock'] === false) write.inventory = null
  else if ('stock_quantity' in body && (body['manage_stock'] === true || body['manage_stock'] === undefined)) {
    const quantity = body['stock_quantity']
    if (quantity === null) write.inventory = null
    else if (typeof quantity === 'number' && Number.isInteger(quantity)) write.inventory = Math.max(0, quantity)
  }
  return { write }
}

/** The images a WooCommerce write names, as addresses, in their order. */
export function imagesFromWoo(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  return value
    .filter(isRecord)
    .map((image, index) => ({ src: typeof image['src'] === 'string' ? image['src'].trim() : '', position: Number(image['position'] ?? index) }))
    .filter((image) => /^https?:\/\/\S+$/.test(image.src))
    .sort((a, b) => a.position - b.position)
    .map((image) => image.src)
}

export interface ProductWriteFromWoo {
  values: Record<string, unknown>
  /** For a simple product: its one variant's prices, SKU, weight and stock. */
  simpleVariant: VariantWrite | null
  /** WooCommerce category ids the write names, to map to the store's. */
  categoryIds: number[]
}

/**
 * A WooCommerce product create or update as the body of the store's own
 * product write (`readProductWrite`), plus the one variant a simple product
 * prices. Attributes marked for variations become the product's options, so
 * its variant grid is every combination, as the editor builds it; the other
 * attributes are descriptive in WooCommerce and are not kept.
 */
export function productWriteFromWoo(body: Record<string, unknown>, create: boolean): ProductWriteFromWoo | { error: string } {
  const values: Partial<Record<keyof ProductWriteValues, unknown>> = {}
  if (typeof body['name'] === 'string') values.name = body['name']
  else if (create) values.name = 'Untitled product'
  // WooCommerce descriptions are HTML; a product page shows its description
  // as text, so markup is read into text rather than printed.
  const asText = (text: string) => (looksLikeHtml(text) ? htmlDescriptionToText(text) : text)
  if (typeof body['description'] === 'string') values.description = asText(body['description'])
  else if (typeof body['short_description'] === 'string' && create) values.description = asText(body['short_description'])
  const status = storeProductStatus(body['status'])
  // WooCommerce publishes a product created without a status.
  if (status) values.status = status
  else if (create) values.status = 'active'
  if (body['virtual'] === true) values.type = 'service'
  else if (create) values.type = 'physical'
  const images = imagesFromWoo(body['images'])
  if (images) values.mediaUrls = images
  if (Array.isArray(body['tags'])) {
    values.tags = (body['tags'] as unknown[])
      .map((tag) => (isRecord(tag) ? String(tag['name'] ?? tag['slug'] ?? '') : String(tag)))
      .map((tag) => tag.trim())
      .filter(Boolean)
  }
  const attributes = readAttributes(body['attributes'])
  const variationAttributes = attributes?.filter((attribute) => attribute.variation && attribute.name && attribute.options.length) ?? null
  const type = body['type']
  if (variationAttributes && (type === 'variable' || (type === undefined && variationAttributes.length))) {
    values.options = variationAttributes.map((attribute) => ({ name: attribute.name, values: attribute.options }))
  } else if (type === 'simple' && create) {
    values.options = []
  }
  const categoryIds = Array.isArray(body['categories'])
    ? (body['categories'] as unknown[]).filter(isRecord).map((category) => Number(category['id'])).filter((id) => Number.isInteger(id) && id > 0)
    : []
  const variable = Array.isArray(values.options) ? (values.options as unknown[]).length > 0 : type === 'variable'
  let simpleVariant: VariantWrite | null = null
  if (!variable) {
    const read = variantWriteFromWoo(body)
    if ('error' in read) return read
    simpleVariant = Object.keys(read.write).length ? read.write : null
  }
  return { values, simpleVariant, categoryIds }
}

/**
 * The options one WooCommerce variation names: `{ Color: 'Black', Size: 'M' }`.
 * Attribute names are matched to the product's options without regard to
 * case or a `pa_` prefix, and the product's spelling is kept.
 */
export function variationOptionsFromWoo(
  attributes: unknown,
  productOptions: ReadonlyArray<{ name: string; values: string[] }>,
): Record<string, string> {
  const out: Record<string, string> = {}
  const list = readAttributes(attributes) ?? []
  for (const attribute of list) {
    const option = attribute.options[0]
    if (!attribute.name || !option) continue
    const wanted = attribute.name.toLowerCase().replace(/^pa_/, '')
    const match = productOptions.find((candidate) => candidate.name.toLowerCase() === wanted)
    out[match?.name ?? attribute.name] = match?.values.find((value) => value.toLowerCase() === option.toLowerCase()) ?? option
  }
  return out
}

/**
 * The product's options with every value a variation names added, so the
 * variation exists in the grid. `null` when nothing is missing.
 */
export function optionsWithVariation(
  productOptions: ReadonlyArray<{ name: string; values: string[] }>,
  selection: Record<string, string>,
): Array<{ name: string; values: string[] }> | null {
  let changed = false
  const next = productOptions.map((option) => ({ name: option.name, values: [...option.values] }))
  for (const [name, value] of Object.entries(selection)) {
    const option = next.find((candidate) => candidate.name === name)
    if (!option) {
      next.push({ name, values: [value] })
      changed = true
    } else if (!option.values.includes(value)) {
      option.values.push(value)
      changed = true
    }
  }
  return changed ? next : null
}

// ── Orders ──────────────────────────────────────────────────────────────────

interface StoreAddress {
  name?: string
  line1?: string
  line2?: string
  city?: string
  state?: string
  postalCode?: string
  country?: string
  phone?: string
}

function splitName(name: string | undefined | null): { first_name: string; last_name: string } {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  return { first_name: parts[0] ?? '', last_name: parts.slice(1).join(' ') }
}

function wooAddress(address: StoreAddress | undefined | null, fallbackName: string | null, phone: string | null) {
  return {
    ...splitName(address?.name ?? fallbackName),
    company: '',
    address_1: String(address?.line1 ?? ''),
    address_2: String(address?.line2 ?? ''),
    city: String(address?.city ?? ''),
    state: String(address?.state ?? ''),
    postcode: String(address?.postalCode ?? ''),
    country: String(address?.country ?? ''),
    phone: String(address?.phone ?? phone ?? ''),
  }
}

export interface WooOrderIds {
  order: number
  /** `productId` → WooCommerce product id; `productId|variantId` → variation id. */
  lines: ReadonlyMap<string, number>
}

export const lineIdKey = (productId: string, variantId?: string) => (variantId ? `${productId}|${variantId}` : productId)

/** An order as `GET /wc/v3/orders/{id}` answers it. */
export function wooOrder(
  orderId: string,
  data: Record<string, unknown>,
  ids: WooOrderIds,
  extras: { meta: Record<string, string>; testMode: boolean },
) {
  const totals = isRecord(data['totals']) ? data['totals'] : {}
  const createdMs = Number(data['createdAtMs'] ?? 0) || null
  const modifiedMs = Number(data['updatedAtMs'] ?? data['createdAtMs'] ?? 0) || null
  const status = wooOrderStatus(data['status'])
  const lines = Array.isArray(data['lineItems']) ? (data['lineItems'] as Array<Record<string, unknown>>) : []
  const fulfillments = Array.isArray(data['fulfillments']) ? (data['fulfillments'] as Array<Record<string, unknown>>) : []
  const completedMs = fulfillments.map((entry) => Number(entry['atMs'] ?? 0)).filter((ms) => ms > 0).sort((a, b) => b - a)[0] ?? null
  const shippingCents = Number(totals['shippingCents'] ?? 0)
  const email = String(data['customerEmail'] ?? '')
  const phone = typeof data['customerPhone'] === 'string' ? data['customerPhone'] : null
  const name = typeof data['customerName'] === 'string' ? data['customerName'] : null
  const shippingAddress = (isRecord(data['shippingAddress']) ? data['shippingAddress'] : null) as StoreAddress | null
  const billingAddress = (isRecord(data['billingAddress']) ? data['billingAddress'] : shippingAddress) as StoreAddress | null
  const meta: Array<{ id: number; key: string; value: string }> = Object.entries(extras.meta).map(([key, value], index) => ({
    id: index + 1,
    key,
    value,
  }))
  if (extras.testMode) meta.push({ id: meta.length + 1, key: '_aglyn_test_mode', value: 'yes' })
  const paid = status !== 'pending' && status !== 'cancelled'
  return {
    id: ids.order,
    parent_id: 0,
    number: String(typeof data['number'] === 'number' ? data['number'] : ids.order),
    order_key: `wc_order_${orderId}`,
    created_via: data['channel'] === 'pos' ? 'pos' : 'checkout',
    version: WOO_REPORTED_VERSION,
    status,
    currency: 'USD',
    currency_symbol: '$',
    date_created: wooDate(createdMs),
    date_created_gmt: wooDate(createdMs),
    date_modified: wooDate(modifiedMs),
    date_modified_gmt: wooDate(modifiedMs),
    discount_total: wooCents(Number(totals['discountCents'] ?? 0)),
    discount_tax: '0.00',
    shipping_total: wooCents(shippingCents),
    shipping_tax: '0.00',
    cart_tax: wooCents(Number(totals['taxCents'] ?? 0)),
    total: wooCents(Number(totals['totalCents'] ?? data['amountCents'] ?? 0)),
    total_tax: wooCents(Number(totals['taxCents'] ?? 0)),
    prices_include_tax: false,
    customer_id: 0,
    customer_ip_address: '',
    customer_user_agent: '',
    customer_note: '',
    billing: { ...wooAddress(billingAddress, name, phone), email },
    shipping: wooAddress(shippingAddress, name, phone),
    payment_method: paid ? 'aglyn' : '',
    payment_method_title: paid ? 'Card' : '',
    transaction_id: '',
    date_paid: paid ? wooDate(createdMs) : null,
    date_paid_gmt: paid ? wooDate(createdMs) : null,
    date_completed: status === 'completed' ? wooDate(completedMs) : null,
    date_completed_gmt: status === 'completed' ? wooDate(completedMs) : null,
    cart_hash: '',
    meta_data: meta,
    line_items: lines.map((line, index) => {
      const productId = String(line['productId'] ?? '')
      const variantId = typeof line['variantId'] === 'string' ? line['variantId'] : undefined
      const quantity = Number(line['quantity'] ?? 0)
      const unitCents = Number(line['unitAmountCents'] ?? 0)
      const variationId = variantId ? ids.lines.get(lineIdKey(productId, variantId)) ?? 0 : 0
      return {
        id: index + 1,
        name: [line['name'], line['variantLabel']].filter(Boolean).join(' - '),
        product_id: ids.lines.get(productId) ?? 0,
        variation_id: variationId,
        quantity,
        tax_class: '',
        subtotal: wooCents(unitCents * quantity),
        subtotal_tax: '0.00',
        total: wooCents(unitCents * quantity),
        total_tax: '0.00',
        taxes: [],
        meta_data: [],
        sku: String(line['sku'] ?? ''),
        price: unitCents / 100,
        image: { id: '', src: '' },
        parent_name: variationId ? String(line['name'] ?? '') : null,
      }
    }),
    tax_lines: [],
    shipping_lines:
      shippingCents > 0 || shippingAddress
        ? [{ id: 1, method_title: 'Shipping', method_id: 'flat_rate', instance_id: '', total: wooCents(shippingCents), total_tax: '0.00', taxes: [], meta_data: [] }]
        : [],
    fee_lines: [],
    coupon_lines: data['couponCode'] ? [{ id: 1, code: String(data['couponCode']), discount: wooCents(Number(totals['discountCents'] ?? 0)), discount_tax: '0.00', meta_data: [] }] : [],
    refunds: [],
    set_paid: paid,
    needs_payment: !paid,
    needs_processing: status === 'processing',
    is_editable: false,
  }
}

// ── Tracking written back ───────────────────────────────────────────────────

export interface WooTracking {
  trackingNumber: string
  carrier: string
  trackingUrl: string
}

const TRACKING_NUMBER_KEYS = [
  '_tracking_number',
  'tracking_number',
  '_wc_shipment_tracking_number',
  '_aftership_tracking_number',
  'ywot_tracking_code',
  '_tracking_code',
  'tracking_code',
]
const CARRIER_KEYS = ['_tracking_provider', 'tracking_provider', '_aftership_tracking_provider_name', 'ywot_carrier_name', 'tracking_carrier', 'carrier', 'shipping_carrier']
const TRACKING_URL_KEYS = ['_tracking_url', 'tracking_url', 'tracking_link', '_tracking_link', 'ywot_tracking_url']

function firstText(meta: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = meta[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number') return String(value)
  }
  return ''
}

/**
 * Tracking from a WooCommerce shipment-tracking entry or from an order's
 * `meta_data`, in the forms the common tracking extensions write it:
 * WooCommerce Shipment Tracking and Advanced Shipment Tracking
 * (`_wc_shipment_tracking_items`), AfterShip, YITH and the bare
 * `tracking_number` many apps set. `null` when none names a number.
 */
export function trackingFromWooMeta(meta: Record<string, unknown>): WooTracking | null {
  const items = meta['_wc_shipment_tracking_items']
  const parsedItems = typeof items === 'string' ? safeJson(items) : items
  if (Array.isArray(parsedItems) && parsedItems.length) {
    const last = parsedItems[parsedItems.length - 1]
    if (isRecord(last)) {
      const entry = trackingFromShipmentEntry(last)
      if (entry) return entry
    }
  }
  const trackingNumber = firstText(meta, TRACKING_NUMBER_KEYS)
  if (!trackingNumber) return null
  return { trackingNumber, carrier: firstText(meta, CARRIER_KEYS), trackingUrl: httpsOrBlank(firstText(meta, TRACKING_URL_KEYS)) }
}

/** One shipment-tracking entry (`tracking_number`, `tracking_provider`, `tracking_link`, …). */
export function trackingFromShipmentEntry(entry: Record<string, unknown>): WooTracking | null {
  const trackingNumber = firstText(entry, ['tracking_number'])
  if (!trackingNumber) return null
  return {
    trackingNumber,
    carrier: firstText(entry, ['custom_tracking_provider', 'tracking_provider', 'tracking_provider_name', 'formatted_tracking_provider']),
    trackingUrl: httpsOrBlank(firstText(entry, ['custom_tracking_link', 'tracking_link', 'formatted_tracking_link'])),
  }
}

/** `meta_data: [{ key, value }]` as a map; later entries win, as WooCommerce's update does. */
export function metaMap(value: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!Array.isArray(value)) return out
  for (const entry of value) {
    if (isRecord(entry) && typeof entry['key'] === 'string') out[entry['key']] = entry['value']
  }
  return out
}

const KNOWN_CARRIERS: ReadonlyArray<[RegExp, string]> = [
  [/\busps\b/i, 'USPS'],
  [/\bups\b/i, 'UPS'],
  [/\bfed ?ex\b/i, 'FedEx'],
  [/\bdhl\b/i, 'DHL'],
  [/\byun ?express\b/i, 'YunExpress'],
  [/\bcanada post\b/i, 'Canada Post'],
]

/**
 * Tracking in an order note's text, as fulfillment apps write it:
 * "Tracking number: 9400…", "tracking no. LX123…", or a link to a carrier's
 * tracking page. `null` when the note names no number.
 */
export function trackingFromNote(note: string): WooTracking | null {
  const text = String(note ?? '').replace(/<[^>]*>/g, ' ')
  const labelled = /tracking\s*(?:number|no\.?|#|code|id)?\s*(?:is|:|-)?\s*([A-Z0-9][A-Z0-9-]{7,39})\b/gi
  let fromLabel = ''
  for (const match of text.matchAll(labelled)) {
    if (/\d/.test(match[1])) {
      fromLabel = match[1]
      break
    }
  }
  const link = /(https:\/\/[^\s"'<>]+)/i.exec(text)
  const trackingNumber = fromLabel || (link ? trackingNumberInLink(link[1]) : '')
  if (!trackingNumber || !/\d/.test(trackingNumber)) return null
  const carrier = KNOWN_CARRIERS.find(([pattern]) => pattern.test(text))?.[1] ?? ''
  return { trackingNumber, carrier, trackingUrl: link ? httpsOrBlank(link[1]) : '' }
}

function trackingNumberInLink(href: string): string {
  try {
    const url = new URL(href)
    for (const name of ['tracknum', 'tracking_number', 'trackingNumber', 'tLabels', 'tracknumbers', 'trknbr', 'number', 'nums', 'id']) {
      const value = url.searchParams.get(name)
      if (value && /^[A-Z0-9-]{8,40}$/i.test(value)) return value
    }
    const last = url.pathname.split('/').filter(Boolean).pop() ?? ''
    return /^[A-Z0-9-]{8,40}$/i.test(last) && /\d/.test(last) ? last : ''
  } catch {
    return ''
  }
}

function httpsOrBlank(value: string): string {
  return /^https:\/\/\S+$/i.test(value) ? value.slice(0, 2048) : ''
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// ── The store as WooCommerce describes itself ───────────────────────────────

/**
 * The WooCommerce version this surface reports. Apps gate features on it;
 * this is the line whose REST API v3 the surface follows.
 */
export const WOO_REPORTED_VERSION = '9.4.0'
export const WP_REPORTED_VERSION = '6.7'

/** The REST namespaces the store's `/wp-json/` index lists. */
export const WOO_NAMESPACES = ['wc/v3', 'wc/v2', 'wc-shipment-tracking/v3', 'wc-auth/v1'] as const
