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

import { modifierGroupsProblem, type ProductModifierGroup } from './product-modifiers'
import { productCheckInProblem, type ProductCheckIn } from './commerce-check-in-product'
import { nameSearchFields } from '@aglyn/aglyn/app-utils/name-search'
import { draftProductChannelFacts, type ProductChannelFacts } from './product-channel'
import type { PickupLocationSettings } from './order-local-fulfillment'

/**
 * Commerce catalog v1 (AGL-276): products with options/variants,
 * hierarchical categories, tags, and manual/smart collections. Pure
 * model + helpers — no I/O; the products hub and storefront APIs operate
 * over these shapes. Documents live under `hosts/{hostId}/products`,
 * `.../productCategories`, and `.../collections`; the legacy Commerce
 * Starter product doc (AGL-90: name/priceUsd/inventory) lifts into this
 * shape via `liftLegacyProduct`, so existing docs keep working.
 */

/*
 * THERE IS NO STOREFRONT FEE CONSTANT, and that absence is load-bearing
 * (AGL-2295).
 *
 * `COMMERCE_PLATFORM_FEE_PERCENT = 2` lived here with ZERO call sites. It
 * asserted a flat 2% that agreed with the plan table of the time for exactly
 * one cell (Starter, physical) and disagreed with the other fifteen — Starter
 * digital was 5%, Pro digital 3%, Business 2%, Scale 1%, and every physical
 * rate above Starter 0%. (The ladder has moved since; the table is the
 * answer, which is the point.) Nothing was wrong while nothing read it; the cost was that
 * the next reader wiring it up would silently re-price every plan, and a
 * constant sitting in the model beside the types reads like the answer.
 *
 * The single source is `resolveTransactionFeePct(org, productType)` in
 * `plan-entitlements.ts`, resolved PER REQUEST from the org — because it
 * depends on the plan, on per-org staff overrides, and on whether the
 * subscription is still alive. A constant cannot express any of that.
 * `commerce-fee-single-source.spec.ts` fails the build if one comes back.
 */
/** Product price ceiling (whole USD). */
export const COMMERCE_MAX_PRICE_USD = 10000

/**
 * The price a new product starts with (AGL-3676), in the store's currency —
 * USD, the only one a catalog prices in (`priceUsd`). Zach, 2026-10-08:
 * "product without price is ok, but default a price". So every create path
 * (the editor's New product, an accepted AI proposal, a guided start's
 * products) fills this in, where nothing states one, for the owner to
 * change; an owner may still clear it on purpose, and the storefront then
 * says "Price coming soon" and sells it nowhere (`variantHasPrice`).
 *
 * $25: a plain round number in the middle of what small shops list a
 * typical item at, above every payment method's floor but Affirm's ($50),
 * and never $0 — a default of nothing would sell the product for free.
 */
export const COMMERCE_DEFAULT_PRICE_USD = 25

export type ProductType = 'physical' | 'digital' | 'service'
export type ProductStatus = 'draft' | 'active' | 'archived'

/** One axis of variation, e.g. { name: 'Size', values: ['S','M','L'] }. */
export interface ProductOption {
  name: string
  values: string[]
}

/** A sellable configuration of a product (every product has ≥ 1). */
export interface ProductVariant {
  /** Stable id unique within the product (never reused after delete). */
  id: string
  /** Option selections keyed by option name; {} for the default variant. */
  options?: Record<string, string>
  sku?: string
  barcode?: string
  priceUsd: number
  /**
   * Fixed prices in other currencies the store sells in (AGL-4248), major
   * units keyed by ISO code: `{ NZD: 449 }`. A currency not listed converts
   * from `priceUsd` at the daily rate.
   */
  fixedPrices?: Record<string, number>
  /** Strike-through price; a sale badge shows when > priceUsd. */
  compareAtPriceUsd?: number
  weightGrams?: number
  /** null/undefined = untracked; 0 = sold out (matches AGL-96). */
  inventory?: number | null
  /**
   * Per-location stock (AGL-286); `inventory` stays the summed
   * denormalization. Absent = single default location.
   */
  inventoryByLocation?: Record<string, number>
  /**
   * Media-library image URL shown when this variant is selected, and on its
   * card when the product page shows choices as picture cards (AGL-4205).
   */
  imageUrl?: string
  /** A short line on the variant's picture card (AGL-4205): "Fits two tables". */
  note?: string
  /**
   * Whether this variant needs check-in at the window (AGL-4043), over the
   * product's own setting; absent follows the product.
   */
  checkIn?: ProductCheckIn
  /**
   * Whether the self-service kiosk offers this variant (AGL-4038), within the
   * product's own choice: `false` leaves it out; absent follows the product.
   */
  offerOnKiosk?: boolean
}

/** A product's packed size and customs facts (AGL-3612). */
export interface ProductShippingFacts {
  lengthCm?: number | null
  widthCm?: number | null
  heightCm?: number | null
  /** Harmonized System tariff code. */
  hsCode?: string
  /** ISO-3166 alpha-2 country the product was made in. */
  originCountry?: string
}

/** A place's postal address, in parts (AGL-3612). Country is ISO-3166 alpha-2. */
export interface PostalAddress {
  line1?: string
  line2?: string
  city?: string
  state?: string
  postalCode?: string
  country?: string
  phone?: string
}

/** `hosts/{hostId}/locations/{id}` doc (AGL-286). */
export interface InventoryLocation {
  name: string
  isDefault?: boolean
  /** Free text, as the location was first described. */
  address?: string
  /**
   * The same place as a postal address (AGL-3612), so parcels can ship from
   * it. Optional: a location written before this has only `address`.
   */
  postalAddress?: PostalAddress
  /** Whether buyers may collect orders here, and when (AGL-3624). */
  pickup?: PickupLocationSettings
}

/** A product's packed size for one unit, when all three sides are known. */
export function productParcelDimensions(
  product: Pick<HostProduct, 'shipping'> | null | undefined,
): { lengthCm: number; widthCm: number; heightCm: number } | undefined {
  const facts = product?.shipping
  const side = (value: unknown) => {
    const number = Number(value)
    return Number.isFinite(number) && number > 0 ? Math.min(number, 300) : 0
  }
  const lengthCm = side(facts?.lengthCm)
  const widthCm = side(facts?.widthCm)
  const heightCm = side(facts?.heightCm)
  return lengthCm && widthCm && heightCm ? { lengthCm, widthCm, heightCm } : undefined
}

/**
 * Shipping facts as the product editor stages them, keystroke by keystroke
 * (AGL-3647): {@link normalizeProductShippingFacts}, except that a country
 * of origin being typed keeps its first letter. The editor runs this on
 * every keystroke, and the strict form drops anything short of two letters,
 * so the field could never be typed into. Readers normalize what is stored.
 */
export function draftProductShippingFacts(value: unknown): ProductShippingFacts | undefined {
  const facts = normalizeProductShippingFacts(value)
  const typed = String((value as Record<string, unknown> | null)?.['originCountry'] ?? '')
    .trim()
    .toUpperCase()
  if (/^[A-Z]$/.test(typed)) return { ...facts, originCountry: typed }
  return facts
}

/** A stored product's shipping facts made safe (AGL-3612); never throws. */
export function normalizeProductShippingFacts(value: unknown): ProductShippingFacts | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const facts: ProductShippingFacts = {}
  for (const side of ['lengthCm', 'widthCm', 'heightCm'] as const) {
    const number = Number(raw[side])
    if (raw[side] !== null && raw[side] !== undefined && Number.isFinite(number) && number > 0) {
      facts[side] = Math.min(Math.round(number * 10) / 10, 300)
    }
  }
  const hsCode = String(raw['hsCode'] ?? '').replace(/[^0-9.]/g, '').slice(0, 14)
  if (hsCode) facts.hsCode = hsCode
  const originCountry = String(raw['originCountry'] ?? '').trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(originCountry)) facts.originCountry = originCountry
  return Object.keys(facts).length ? facts : undefined
}

/** A stored location's postal address made safe (AGL-3612); never throws. */
export function normalizePostalAddress(value: unknown): PostalAddress | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const address: PostalAddress = {}
  for (const field of ['line1', 'line2', 'city', 'state', 'postalCode', 'phone'] as const) {
    const text = String(raw[field] ?? '').trim().slice(0, 120)
    if (text) address[field] = text
  }
  const country = String(raw['country'] ?? '').trim().toUpperCase()
  if (/^[A-Z]{2}$/.test(country)) address.country = country
  return Object.keys(address).length ? address : undefined
}

/**
 * `hosts/{hostId}/registers/{id}` doc (AGL-472): a named point-of-sale
 * register. Creation is capped by the plan's `posRegisters` quota (Pro 1,
 * Business 2, Advanced 5; raised by a per-org entitlement override for the
 * $89/mo add-on), enforced server-side by the resources route. Each POS
 * sale stamps its `registerId` so takings are attributable per register.
 */
export interface PosRegister {
  name: string
  /** Optional default inventory location this register sells from. */
  locationId?: string
}

/**
 * The register ids within the plan's `posRegisters` cap (AGL-482), ranked
 * by creation order — the same ordering `pos-order.ts` enforces at sale
 * time. Registers beyond the cap (e.g. after a Business→Pro downgrade) are
 * excluded so the console/POS can dim or hide them instead of surfacing a
 * checkout 403. `cap` of `Infinity` returns all.
 */
export function registersWithinCap(
  registers: Array<{ $id: string; createdAt?: any }>,
  cap: number,
): Set<string> {
  const createdMs = (r: { createdAt?: any }) =>
    r.createdAt?.toMillis?.() ?? r.createdAt?.seconds ?? 0
  const ranked = [...registers].sort(
    (a, b) => createdMs(a) - createdMs(b) || a.$id.localeCompare(b.$id),
  )
  return new Set(ranked.slice(0, Math.max(0, cap)).map((r) => r.$id))
}

/**
 * `hosts/{hostId}/suppliers/{id}` doc (AGL-289): where dropshipped
 * order lines route on payment. Email and webhook are both optional but
 * one must be set for routing to do anything; webhook payloads are
 * HMAC-SHA256-signed with `webhookSecret`.
 */
export interface HostSupplier {
  name: string
  email?: string
  webhookUrl?: string
  webhookSecret?: string
}

/** `hosts/{hostId}/products/{id}` doc. */
export interface HostProduct {
  name: string
  /** Host-unique URL segment for /products/{slug}. */
  slug: string
  /**
   * A SAMPLE a guided start made for the merchant to replace (AGL-4065): the
   * store's brief named kinds of product and no product. Products shows it
   * as a sample; the storefront never reads it; the merchant's save clears
   * it (`productSaveFields`).
   */
  sample?: boolean
  description?: string
  type: ProductType
  status: ProductStatus
  /** Ordered media-library image URLs (first = primary). */
  mediaUrls?: string[]
  categoryIds?: string[]
  /**
   * The SMART collections this product's rules answer (AGL-3321), written by
   * every writer — see `productCollectionIds`.
   */
  collectionIds?: string[]
  tags?: string[]
  options?: ProductOption[]
  variants: ProductVariant[]
  /** Per-product overrides for PDP meta tags (AGL-299 consumes). */
  seo?: { title?: string; description?: string; imageUrl?: string }
  /**
   * What shopping channels ask of the product (AGL-3637): brand, GTIN, MPN,
   * condition and Google category. Absent means nothing was entered; the
   * channel feeds fall back to the store's defaults.
   */
  channel?: ProductChannelFacts
  /** Supplier for dropship routing (AGL-289). */
  supplierId?: string
  /** Out-of-stock behavior (AGL-281): deny (default) or allow backorder. */
  oversellPolicy?: 'deny' | 'backorder'
  /** Never taxed regardless of tax settings (AGL-285). */
  taxExempt?: boolean
  /**
   * Digital delivery (AGL-302): downloadable files for `digital`
   * products. Buyers always download the CURRENT list, so uploading a
   * new version re-delivers to everyone.
   */
  digitalFiles?: Array<{ url: string; fileName: string; version?: string }>
  /** Max download attempts per order line; absent = unlimited. */
  downloadLimit?: number
  /**
   * Recurring billing (AGL-303): buyers subscribe instead of buying
   * once; an active subscription is the entitlement content gating
   * checks (AGL-309).
   */
  subscription?: { interval: 'month' | 'year'; trialDays?: number }
  /**
   * Buyer-chosen billing (AGL-545): with `subscription` set, true lets
   * the buyer pick one-time OR subscribe on the PDP (default one-time);
   * absent/false keeps the product subscription-only.
   */
  subscriptionOptional?: boolean
  /** Members-only videos (AGL-315), streamed via short-TTL links. */
  gatedVideos?: Array<{ url: string; title?: string }>
  /**
   * Other products whose buyers or subscribers may also watch this product's
   * gated videos (AGL-4188): one tutorial library for every plan. Set by the
   * merchant on the product, so a page cannot widen it.
   */
  videoAccessProductIds?: string[]
  /** Manual related products for the upsell block (AGL-325). */
  relatedProductIds?: string[]
  /**
   * What one unit ships as (AGL-3612): its packed size, for a carrier to
   * price, and its customs facts, for a parcel that crosses a border. Weight
   * stays per variant. Absent means unknown, and a label is priced in the
   * merchant's default box.
   */
  shipping?: ProductShippingFacts
  /** Buying this issues a gift-card code for its price (AGL-322). */
  giftCard?: boolean
  /** Tracked-total at/below this alerts host managers (AGL-281). */
  lowStockThreshold?: number
  /**
   * Choices added to the item at the register (AGL-3607) — "Oat milk",
   * "Extra shot" — priced by the server from this list. See
   * `product-modifiers.ts`.
   */
  modifierGroups?: ProductModifierGroup[]
  /**
   * The product page offers "Get a free mockup" (AGL-4205): a shopper's picks
   * go with the request form the site placed in the product block, and a
   * quote started from the request begins with them. Absent: not offered.
   */
  mockupRequests?: boolean
  /** Shown under Quick keys on the register's first screen (AGL-3607). */
  posQuickKey?: boolean
  /**
   * Whether the product is sold online (AGL-4060): its page, the site's
   * product grids, search, the sitemap, the shopping feeds and marketplaces,
   * carts and checkout. `false` keeps it on the register, the kiosk, the
   * Aglyn POS apps and draft orders only. Absent reads as `true`, so every
   * product stored before the switch sells online as it did; read it through
   * {@link productSellsOnline}, never as a truthy field.
   */
  sellOnline?: boolean
  /**
   * What the site's review surfaces do with the reviews of a product sold in
   * person only (`sellOnline: false`, AGL-4060): `show` (or absent) lists
   * them, marked "Sold in store" and never linked; `hide` keeps them off
   * every online surface — the store-wide reviews list and its average. A
   * product sold online ignores it. Read it through
   * {@link productReviewsOnline}.
   */
  inStoreReviews?: 'show' | 'hide'
  /**
   * Whether the self-service kiosk offers the product (AGL-4038): `false`
   * leaves it off the kiosk's grid and refuses it in a kiosk's cart, while
   * the register, the POS apps and the site sell it as before. Absent reads
   * as `true`, so every product stored before the choice is offered as it
   * was; read it through `productOfferedOnKiosk` (`commerce-kiosk-offer.ts`). A variant's own
   * `offerOnKiosk` narrows it further.
   */
  offerOnKiosk?: boolean
  /**
   * The point of sale hardware item this product IS (AGL-4038), by its id in
   * the hardware catalog (`POS_HARDWARE_SKUS`): a sale of it on the
   * platform's own store becomes a hardware order for the buyer's workspace.
   * Read only on that store; on any other store it means nothing.
   */
  hardwareSku?: string
  /**
   * A pass, a camping spot, parking: each item sold is somebody to check in
   * at the window on the day it was bought, `headcount` people per item
   * (AGL-4043). A variant's own `checkIn` overrides it.
   */
  checkIn?: ProductCheckIn
  createdAtMs?: number
  updatedAtMs?: number
  deletedAt?: number | null
  /** Legacy Commerce Starter fields kept so old docs read back (AGL-90). */
  priceUsd?: number
  inventory?: number | null
  imageUrl?: string
}

/** `hosts/{hostId}/productCategories/{id}` doc (tree via parentId). */
export interface ProductCategory {
  name: string
  slug: string
  parentId?: string | null
  order?: number
}

export type CollectionRuleField =
  | 'tag'
  | 'categoryId'
  | 'priceUsd'
  | 'name'
  | 'type'
export type CollectionRuleOp = 'eq' | 'neq' | 'lt' | 'gt' | 'contains'

export interface CollectionRule {
  field: CollectionRuleField
  op: CollectionRuleOp
  value: string | number
}

/** `hosts/{hostId}/collections/{id}` doc. */
export interface HostCollection {
  name: string
  slug: string
  description?: string
  mode: 'manual' | 'smart'
  /** Manual mode: explicit ordered membership. */
  productIds?: string[]
  /** Smart mode: rules evaluated over active products. */
  rules?: CollectionRule[]
  /** Smart mode: true = every rule must match (default), false = any. */
  matchAll?: boolean
  /** Media-library image URL for the collection card/landing hero. */
  imageUrl?: string
  order?: number
}

/**
 * Payment-provider seam (AGL-284): checkout/session creation goes
 * through a provider id so PayPal (etc.) can slot in without reworking
 * callers. Stripe is the only implementation today; store settings
 * (AGL-295) will carry the selection when a second provider exists.
 */
export type PaymentProviderId = 'stripe'

export interface PaymentCheckoutRequest {
  provider: PaymentProviderId
  hostId: string
  amountCents: number
  feeCents: number
  productName: string
  successUrl: string
  cancelUrl: string
  metadata?: Record<string, string>
}

/** Variant ceiling per product (Shopify parity). */
export const COMMERCE_MAX_VARIANTS = 100
export const COMMERCE_MAX_OPTIONS = 3
export const COMMERCE_MAX_OPTION_VALUES = 25
export const COMMERCE_SLUG_MAX_LENGTH = 80

/** Lowercase-kebab slug from a product/category/collection name. */
export function commerceSlug(name: string): string {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, COMMERCE_SLUG_MAX_LENGTH)
}

/**
 * The search keys a product write carries, so the catalog can be searched by
 * the QUERY rather than by the rows a listener happened to fetch (AGL-2501).
 *
 * The hub lists `limit(500)`, and the search compared what that returned — so
 * a product past the window answered "no products match", which reads as the
 * product not existing rather than as the search not reaching it. Filtering
 * server-side needs fields Firestore can index, and neither of the two things
 * a merchant searches by is one:
 *
 *   - A NAME needs case-insensitive contains, which Firestore has no operator
 *     for. `nameSearchFields` denormalizes it into the three shapes that are
 *     indexable — an exact key, word-prefix tokens for `array-contains`, and
 *     the key reversed so "ends with" becomes a prefix range.
 *   - A SKU lives inside `variants`, an array of OBJECTS, and Firestore cannot
 *     query a field inside one. Flattened here into a top-level array so a SKU
 *     is one `array-contains`.
 *
 * ⛔ A SKU therefore matches WHOLE, not as a substring: "abc-123" finds it and
 * "123" does not. That is the right way round for a SKU, which is a value
 * somebody copies rather than half-remembers — unlike a name, where the tokens
 * above buy word-prefix matching precisely because names are half-remembered.
 *
 * `barcodes` is the same flattening for the same reason, and it is the one the
 * register depends on: a keyboard-wedge scanner types the code and presses
 * Enter, so the lookup has to be exact and has to reach the whole catalog. A
 * scan is never a half-remembered value.
 *
 * Lower-cased because the translator lower-cases the typed query before it
 * builds the `array-contains`; stored and typed have to be normalized the same
 * way or the two silently disagree.
 *
 * ⚠️ Each array is OMITTED when a product has none, rather than written as
 * `[]`. `isNotEmpty` is served as `!= null`, and an empty array is not null —
 * so a product with no SKUs at all would answer "has a SKU" for every row.
 *
 * `priceFromCents` is the storefront's price key (AGL-3321): the price a
 * product grid card shows — "From $X", the lowest variant price — in whole
 * cents, so the catalog's price slider and its price sorts are a range and an
 * `orderBy` on one stored number rather than a comparison over variants no
 * query can reach. Written only when the variants are, because it is derived
 * from them: a write that carries no variants must not stamp a price.
 *
 * ⚠️ Spread this at EVERY write that sets a product's name or variants. A
 * write that sets the name without it leaves the keys describing the previous
 * name, and the product becomes findable only by what it used to be called.
 */
export function productSearchFields(product: {
  name: string
  variants?: ProductVariant[]
}): {
  name: string
  nameLower: string
  nameTokens: string[]
  nameReversed: string
  skus?: string[]
  barcodes?: string[]
  priceFromCents?: number
} {
  const flatten = (read: (variant: ProductVariant) => string | undefined) => [
    ...new Set(
      (product.variants ?? [])
        .map((variant) => (read(variant) ?? '').trim().toLowerCase())
        .filter(Boolean),
    ),
  ]
  const skus = flatten((variant) => variant.sku)
  const barcodes = flatten((variant) => variant.barcode)
  return {
    ...nameSearchFields(product.name),
    ...(skus.length ? { skus } : {}),
    ...(barcodes.length ? { barcodes } : {}),
    ...(product.variants
      ? { priceFromCents: productPriceFromCents({ variants: product.variants }) }
      : {}),
  }
}

/**
 * The price a storefront card shows, in whole cents (AGL-3321): the low end
 * of the variant range, which is what "From $X" prints and what the catalog's
 * price filter and price sorts compare. Stored as `priceFromCents` by
 * {@link productSearchFields}; `0` for a product with no priced variant yet.
 */
export function productPriceFromCents(
  product: Pick<HostProduct, 'variants'>,
): number {
  return Math.round(productPriceRange(product)[0] * 100)
}

/**
 * The stock keys a product write carries (AGL-3321): the flat `inventory`
 * total, and `soldOut` — whether a storefront card reads "Sold out", which is
 * what the product grid's In stock chip asks the catalog query for
 * (`soldOut == false`). A grid cannot ask a query about stock inside
 * `variants`, so the verdict is stored beside them.
 *
 * ⚠️ Spread this at EVERY write that changes `variants` or `oversellPolicy`:
 * a sale, a cancellation, a stock adjustment and the editor alike. A write
 * that moves stock without it leaves a sold-out product under In stock, or an
 * in-stock one missing from it. Stored by `backfill-products-list-fields.mjs`
 * on the products written before it.
 */
export function productStockFields(
  product: Pick<HostProduct, 'variants' | 'oversellPolicy'>,
): { inventory: number | null; soldOut: boolean } {
  const inventory = productInventory(product)
  return {
    inventory,
    soldOut: inventory != null && inventory <= 0 && product.oversellPolicy !== 'backorder',
  }
}

/**
 * How many variants a product's options make (AGL-4100): the product of
 * each usable option's value count, 1 with none. Counted, never built, so
 * an answer past the ceiling costs nothing to reach.
 */
export function variantCombinationCount(options: ProductOption[] | undefined): number {
  return (options ?? [])
    .filter((option) => option.name && (option.values?.length ?? 0) > 0)
    .reduce((count, option) => count * option.values.length, 1)
}

/**
 * Why a product's options cannot be saved as variants, or null when they can
 * (AGL-4100): more combinations than a product holds. Said with the count and
 * the way out, because the choices a merchant typed are kept, not dropped —
 * {@link expandVariantMatrix} would stop at the ceiling, and a product whose
 * options name values no variant sells offers combinations it cannot sell.
 */
export function variantMatrixProblem(options: ProductOption[] | undefined): string | null {
  const count = variantCombinationCount(options)
  if (count <= COMMERCE_MAX_VARIANTS) return null
  return (
    `These options make ${count.toLocaleString('en-US')} combinations, and a product holds at most ` +
    `${COMMERCE_MAX_VARIANTS}. Keep as options only what you stock separately, and move the rest to ` +
    'Add-ons: they combine without a limit, can be required, and can cost more on some options. A ' +
    'choice the customer types, such as a name to print, is a write-in.'
  )
}

/**
 * Cartesian product of option values → the variant option combinations
 * the products hub materializes into a variants matrix. Empty/absent
 * options yield a single default combination ({}).
 *
 * Stops at {@link COMMERCE_MAX_VARIANTS}: ask {@link variantMatrixProblem}
 * first, and refuse rather than build when it answers (AGL-4100) — the
 * matrix past the ceiling is dropped here, silently.
 */
export function expandVariantMatrix(
  options: ProductOption[] | undefined,
): Array<Record<string, string>> {
  const usable = (options ?? []).filter(
    (option) => option.name && (option.values?.length ?? 0) > 0,
  )
  if (usable.length === 0) return [{}]
  let combos: Array<Record<string, string>> = [{}]
  for (const option of usable) {
    const next: Array<Record<string, string>> = []
    for (const combo of combos) {
      for (const value of option.values) {
        next.push({ ...combo, [option.name]: value })
      }
    }
    combos = next
    if (combos.length > COMMERCE_MAX_VARIANTS) {
      return combos.slice(0, COMMERCE_MAX_VARIANTS)
    }
  }
  return combos
}

/**
 * The option axes renamed, with every variant's selection carried to the new
 * name in place (AGL-3066).
 *
 * A variant keeps its selections keyed by option NAME, so a rename has to move
 * each key rather than rebuild the matrix: a rebuild matches variants by name
 * and value, finds none under the new name, and replaces every variant with a
 * new id holding the first variant's price and stock and no SKU, barcode,
 * compare-at price or weight. Moving the key keeps the id every order line
 * and stock movement refers to, and every field a person set.
 *
 * `names` holds one entry per option, in order; an entry that is not a string
 * keeps that option's name. Each selection keeps its position among a
 * variant's selections, because a variant is labeled by them in order.
 *
 * Two options may share a name for a moment while a person types. A variant
 * cannot hold two selections under one name, so while the new names are not
 * all different nothing is moved, and `validateProduct` refuses the product.
 * The selection left under the old name is found again by its value once the
 * names differ, so typing through a duplicate loses nothing.
 */
export function renameProductOptions(
  product: Pick<HostProduct, 'options' | 'variants'>,
  names: ReadonlyArray<string | null | undefined>,
): Pick<HostProduct, 'options' | 'variants'> {
  const current = product.options ?? []
  const options = current.map((option, index) => {
    const name = names[index]
    return typeof name === 'string' ? { ...option, name } : option
  })
  const next = options.map((option) => option.name)
  if (new Set(next).size !== next.length) return { options, variants: product.variants }
  const variants = (product.variants ?? []).map((variant) => {
    const selections = variant.options
    if (!selections) return variant
    const axisOf = optionAxesOf(current, selections)
    const moved: Record<string, string> = {}
    let changed = false
    for (const [key, value] of Object.entries(selections)) {
      const axis = axisOf.get(key)
      const name = axis === undefined ? key : next[axis]
      if (name !== key) changed = true
      moved[name] = value
    }
    return changed ? { ...variant, options: moved } : variant
  })
  return { options, variants }
}

/**
 * Which option each of a variant's selections belongs to: the option of the
 * same name first, and then, for a selection under a name no option has any
 * longer, the one remaining option whose values hold its value. A selection
 * that fits neither belongs to no option and is left as it is.
 */
function optionAxesOf(
  options: readonly ProductOption[],
  selections: Readonly<Record<string, string>>,
): Map<string, number> {
  const axisOf = new Map<string, number>()
  const taken = new Set<number>()
  options.forEach((option, index) => {
    if (Object.prototype.hasOwnProperty.call(selections, option.name) && !axisOf.has(option.name)) {
      axisOf.set(option.name, index)
      taken.add(index)
    }
  })
  for (const [key, value] of Object.entries(selections)) {
    if (axisOf.has(key)) continue
    const axis = options.findIndex(
      (option, index) => !taken.has(index) && (option.values ?? []).includes(value),
    )
    if (axis === -1) continue
    axisOf.set(key, axis)
    taken.add(axis)
  }
  return axisOf
}

/**
 * Whether a variant has a price a sale can charge (AGL-2916).
 *
 * A product may be stored with a price left empty on purpose (an owner who
 * clears it, or a writer asked for none), so a stored variant can lack one. `Number(undefined)` is
 * no price, and neither is `null`, which `Number` reads as zero: a sale door
 * that priced either would charge nothing, or fail at the processor.
 */
export function variantHasPrice(variant: object | null | undefined): boolean {
  const price = (variant as { priceUsd?: unknown } | null | undefined)?.priceUsd
  return typeof price === 'number' && Number.isFinite(price) && price >= 0
}

/** Whether any variant of a product still needs its price set (AGL-2916). */
export function productPriceMissing(product: { variants?: readonly object[] }): boolean {
  return (product.variants ?? []).some((variant) => !variantHasPrice(variant))
}

/** Copy proposed for a product, by field (AGL-2916). A field left out is left alone. */
export interface ProductCopyValues {
  description?: string
  tags?: string[]
  categoryIds?: string[]
  /** One name per option the product has, in order. */
  optionNames?: string[]
  seoTitle?: string
  seoDescription?: string
  /**
   * Packed size and customs facts (AGL-3612), merged over what the product
   * has; a side set to `null` is cleared.
   */
  shipping?: Partial<ProductShippingFacts>
  /**
   * Shopping-channel facts (AGL-3637), merged over what the product has; a
   * field set to `''` is cleared.
   */
  channel?: { [Field in keyof ProductChannelFacts]?: string }
}

/**
 * The fields proposed copy changes on a product (AGL-2916), in the shape the
 * editor stores them: only the fields `values` names. Tags and categories are
 * each kept once; the search listing keeps its share image; and option names
 * rename the product's options through `renameProductOptions`, keeping every
 * variant, only when they name each option once with a name of its own.
 */
export function productCopyPatch(
  product: Pick<HostProduct, 'options' | 'variants' | 'seo' | 'shipping'> &
    Pick<Partial<HostProduct>, 'channel'>,
  values: ProductCopyValues,
): Partial<
  Pick<HostProduct, 'description' | 'tags' | 'categoryIds' | 'seo' | 'options' | 'variants' | 'shipping' | 'channel'>
> {
  const patch: Partial<
    Pick<HostProduct, 'description' | 'tags' | 'categoryIds' | 'seo' | 'options' | 'variants' | 'shipping' | 'channel'>
  > = {}
  if (values.shipping && typeof values.shipping === 'object') {
    // Stored whole, never `undefined`: the editor's save is a full `setDoc`,
    // which refuses an undefined field. Nothing known is an empty map.
    patch.shipping = draftProductShippingFacts({ ...product.shipping, ...values.shipping }) ?? {}
  }
  if (values.channel && typeof values.channel === 'object') {
    // Stored whole, never `undefined`, for the same reason. Nothing entered
    // is an empty map. Kept as typed: this runs on every keystroke.
    patch.channel = draftProductChannelFacts({ ...product.channel, ...values.channel }) ?? {}
  }
  if (typeof values.description === 'string') patch.description = values.description
  if (Array.isArray(values.tags)) {
    patch.tags = [...new Set(values.tags.map((tag) => tag.trim()).filter(Boolean))]
  }
  if (Array.isArray(values.categoryIds)) {
    patch.categoryIds = [...new Set(values.categoryIds.filter(Boolean))]
  }
  if (typeof values.seoTitle === 'string' || typeof values.seoDescription === 'string') {
    patch.seo = {
      ...product.seo,
      ...(typeof values.seoTitle === 'string' ? { title: values.seoTitle } : {}),
      ...(typeof values.seoDescription === 'string' ? { description: values.seoDescription } : {}),
    }
  }
  const options = product.options ?? []
  const names = values.optionNames?.map((name) => name.trim())
  if (
    names &&
    options.length > 0 &&
    names.length === options.length &&
    names.every(Boolean) &&
    new Set(names).size === names.length &&
    names.some((name, index) => name !== options[index].name)
  ) {
    Object.assign(patch, renameProductOptions(product, names))
  }
  return patch
}

/** A product proposed for a store, before anyone has priced it (AGL-2916). */
export interface ProposedProduct {
  name: string
  type: ProductType
  description: string
  tags: string[]
  options: ProductOption[]
  seoTitle: string
  seoDescription: string
}

/** A new product whose variants carry no price yet. */
export type UnpricedProductDraft = Omit<HostProduct, 'variants'> & {
  variants: Array<Omit<ProductVariant, 'priceUsd'>>
}

/**
 * The document a proposed product is created as (AGL-2916): a `draft`, under
 * a slug no product in `takenSlugs` has, with one variant for each
 * combination of its options and NO price on any of them. Prices are the
 * merchant's to set: the editor refuses to save the product until every
 * variant has one, and no sale door sells a variant without one
 * (`variantHasPrice`). The search keys travel with the name, as on every
 * create path.
 */
export function unpricedProductDraft(
  proposal: ProposedProduct,
  takenSlugs: ReadonlySet<string>,
  nowMs: number,
): UnpricedProductDraft {
  const name = proposal.name.trim().slice(0, 120)
  const base = commerceSlug(name) || 'product'
  let slug = base
  for (let suffix = 2; takenSlugs.has(slug); suffix += 1) slug = `${base}-${suffix}`
  const seen = new Set<string>()
  const options = proposal.options
    .map((option) => ({
      name: option.name.trim(),
      values: [...new Set(option.values.map((value) => value.trim()).filter(Boolean))].slice(
        0,
        COMMERCE_MAX_OPTION_VALUES,
      ),
    }))
    .filter((option) => {
      if (!option.name || !option.values.length || seen.has(option.name)) return false
      seen.add(option.name)
      return true
    })
    .slice(0, COMMERCE_MAX_OPTIONS)
  const variants = options.length
    ? expandVariantMatrix(options).map((combo, index) => ({
        id: `v${nowMs.toString(36)}${index}`,
        options: combo,
      }))
    : [{ id: 'default' }]
  const seoTitle = proposal.seoTitle.trim()
  const seoDescription = proposal.seoDescription.trim()
  return {
    // The keys for the variants as created: no price is `priceFromCents: 0`
    // and no tracked stock is never sold out, so the draft is ordered and
    // filtered like every other product once it is priced and activated.
    ...productSearchFields({ name, variants: variants as ProductVariant[] }),
    ...productStockFields({ variants: variants as ProductVariant[] }),
    slug,
    type: proposal.type,
    status: 'draft',
    description: proposal.description,
    tags: [...new Set(proposal.tags.map((tag) => tag.trim()).filter(Boolean))],
    ...(options.length ? { options } : {}),
    variants,
    ...(seoTitle || seoDescription
      ? { seo: { ...(seoTitle ? { title: seoTitle } : {}), ...(seoDescription ? { description: seoDescription } : {}) } }
      : {}),
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  }
}

/**
 * A proposed product as a new product is created from it (AGL-3676): the
 * draft `unpricedProductDraft` builds, with `priceUsd` on every variant —
 * the default price unless the caller states one — and the search keys
 * worked out again for that price. `null` leaves it unpriced on purpose.
 */
export function defaultPricedProductDraft(
  proposal: ProposedProduct,
  takenSlugs: ReadonlySet<string>,
  nowMs: number,
  priceUsd: number | null = COMMERCE_DEFAULT_PRICE_USD,
): UnpricedProductDraft | HostProduct {
  const draft = unpricedProductDraft(proposal, takenSlugs, nowMs)
  if (priceUsd === null) return draft
  const variants = draft.variants.map((variant) => ({ ...variant, priceUsd })) as ProductVariant[]
  return { ...draft, ...productSearchFields({ name: draft.name, variants }), variants }
}

/**
 * The price a proposed product is created at (Zach, 2026-10-12): a price an
 * AI proposal suggests for what the product is, when it is a real one — a
 * finite amount above $0, at most `COMMERCE_MAX_PRICE_USD`, rounded to whole
 * cents — else the default price (`COMMERCE_DEFAULT_PRICE_USD`). Never $0,
 * negative or past the ceiling, whatever a proposal carries; the owner
 * changes it like any price.
 */
export function proposedProductPriceUsd(suggested: unknown): number {
  if (typeof suggested !== 'number' || !Number.isFinite(suggested)) return COMMERCE_DEFAULT_PRICE_USD
  const cents = Math.round(suggested * 100)
  return cents > 0 && cents <= COMMERCE_MAX_PRICE_USD * 100 ? cents / 100 : COMMERCE_DEFAULT_PRICE_USD
}

/** Variant whose option selections match exactly; undefined if none. */
export function findVariant(
  product: Pick<HostProduct, 'variants'>,
  selections: Record<string, string>,
): ProductVariant | undefined {
  return product.variants?.find((variant) => {
    const options = variant.options ?? {}
    const keys = new Set([...Object.keys(options), ...Object.keys(selections)])
    for (const key of keys) {
      if (options[key] !== selections[key]) return false
    }
    return true
  })
}

/** [min, max] price across variants; [0, 0] when there are none. */
export function productPriceRange(
  product: Pick<HostProduct, 'variants'>,
): [number, number] {
  const prices = (product.variants ?? [])
    .map((variant) => Number(variant.priceUsd))
    .filter((price) => Number.isFinite(price) && price >= 0)
  if (prices.length === 0) return [0, 0]
  return [Math.min(...prices), Math.max(...prices)]
}

/**
 * What a product's price says to a shopper: the price, "From" the lowest
 * where variants differ, or "Price coming soon" for a product listed before
 * any variant has one (AGL-3676) — never "$0". `{{product.price}}` on the
 * product page, and the caption on a site search result.
 */
export function productPriceText(
  product: Pick<HostProduct, 'variants'>,
  minPrice: number,
  maxPrice: number,
): string {
  if (!(product.variants ?? []).some((variant) => variantHasPrice(variant))) {
    return 'Price coming soon'
  }
  return minPrice === maxPrice ? `$${minPrice}` : `From $${minPrice}`
}

/** Sum of tracked inventory; null when every variant is untracked. */
export function productInventory(
  product: Pick<HostProduct, 'variants'>,
): number | null {
  let total: number | null = null
  for (const variant of product.variants ?? []) {
    if (variant.inventory == null) continue
    total = (total ?? 0) + Number(variant.inventory)
  }
  return total
}

/**
 * Reasons an inventory adjustment doc may carry (AGL-281).
 *
 * `cancellation` is the only one written automatically in the PLUS direction
 * (AGL-1808): cancelling an order the transition rules prove was never
 * fulfilled puts back exactly what the sale took. It is deliberately not
 * `refund` — no money moved — and not `correction`, which is what a merchant
 * picks when the count disagreed with the shelf for a reason nobody recorded.
 * Kept out of the "Adjust stock" dialog's menu on purpose: a merchant reaching
 * for it by hand means something else happened.
 *
 * `sync` is a count another warehouse reported (AGL-3634): a fulfillment
 * network holding the goods said how many it can ship, and the count was set
 * to that. Written only through core's `core.stock-levels`, with `source`
 * naming who counted, and kept out of the dialog's menu for the same reason.
 */
export type InventoryAdjustmentReason =
  'sale' | 'refund' | 'restock' | 'correction' | 'damage' | 'cancellation' | 'sync'

/** `hosts/{hostId}/inventoryAdjustments/{id}` doc. */
export interface InventoryAdjustment {
  productId: string
  variantId: string
  /** Positive = stock added, negative = removed. */
  delta: number
  /**
   * What the count ACTUALLY moved by, when the floor in
   * `adjustVariantInventory` absorbed part of `delta` (AGL-2149). Written only
   * when the two differ, which for a sale means a backorder product that sold
   * past zero: `delta` stays the units sold — that is the merchant's stock
   * history and it must keep saying "3 went out the door" — while this says how
   * many of them the count could give up.
   *
   * A REVERSAL MUST READ THIS, NOT `delta`. Restoring `delta` on a backorder
   * sale that the floor swallowed invents inventory that never existed: 0 sells
   * 3, the count stays 0, and a `+3` on cancellation leaves 3 units nobody has.
   * Absent on every row written before AGL-2149 and on every row where nothing
   * was clamped, so `appliedDelta ?? delta` is the reader.
   */
  appliedDelta?: number
  reason: InventoryAdjustmentReason
  /** Order id for sale/refund adjustments. */
  orderId?: string
  /** Location for multi-location stock (AGL-286); absent = default. */
  locationId?: string
  /**
   * Who counted, for a `sync` row: the warehouse that reported it (AGL-3634);
   * for a `sale` another channel made, that channel (AGL-3638).
   */
  source?: string
  atMs: number
}

/**
 * Whether `quantity` of a variant is purchasable (AGL-281): untracked
 * stock always is; tracked stock honors the product's oversell policy.
 */
export function canPurchase(
  product: Pick<HostProduct, 'variants' | 'oversellPolicy'>,
  variantId: string | undefined,
  quantity = 1,
): boolean {
  const variant = variantId
    ? product.variants?.find((item) => item.id === variantId)
    : product.variants?.[0]
  if (!variant) return false
  if (variant.inventory == null) return true
  if (product.oversellPolicy === 'backorder') return true
  return Number(variant.inventory) >= quantity
}

/**
 * What the register has to SAY about a line it is about to sell (AGL-2357).
 *
 * ## The defect
 *
 * `pos-order.ts` contains no `canPurchase` call. Every storefront door gates on
 * it; the register does not, so a merchant who set `oversellPolicy: 'deny'` in
 * the product editor silently got `backorder` at the counter — the count floors
 * at zero underneath and nothing anywhere says so.
 *
 * ## The decision, and why it is a shortfall and not a refusal
 *
 * Warn, never block. A till is the wrong place for a stale number to stop a
 * real sale: the cashier is holding the goods, the physical shelf is the truth,
 * and refusing loses a sale over data that is behind. But "deny" must at least
 * SAY something. So this reports the shortfall and the caller sells anyway.
 * Honouring the policy with a manager-level override is the post-launch shape
 * (AGL-2372) and wants an audit trail this deliberately does not build.
 *
 * ## Why the test is `canPurchase`
 *
 * Exactly the gate the register was missing, and no wider. An untracked variant
 * has no number to be short against, and a `backorder` product's merchant chose
 * to sell past zero — warning them would be noise about a setting they set on
 * purpose. So a shortfall is reported only where a purchase would have been
 * refused anywhere else in the product.
 */
export interface StockShortfall {
  productId: string
  variantId?: string
  /** Product name at the time of sale, for a message the cashier can read. */
  name: string
  variantLabel?: string
  /** Units the cashier is ringing up. */
  requested: number
  /** Units the count says are on the shelf; never negative. */
  available: number
}

export function stockShortfall(
  product: Pick<HostProduct, 'variants' | 'oversellPolicy'>,
  variantId: string | undefined,
  quantity = 1,
): { available: number } | null {
  if (canPurchase(product, variantId, quantity)) return null
  const variant = variantId
    ? product.variants?.find((item) => item.id === variantId)
    : product.variants?.[0]
  // `canPurchase` answers false for a variant that does not exist at all. That
  // is not a stock shortfall and must not be reported as "0 in stock" — the
  // register's own line builder falls back to `variants[0]`, so the case is
  // unreachable from the counter, and inventing a count for it would be the
  // one failure mode this feature must not have.
  if (!variant || variant.inventory == null) return null
  return { available: Math.max(0, Math.round(Number(variant.inventory) || 0)) }
}

/**
 * Whether stock tracking MEANS anything on a product (AGL-1744).
 *
 * `canPurchase` above gates every checkout on stock, subscription sessions
 * included, but nothing ever decrements for a subscription — not on the
 * initial charge (the `commerce-subscription` webhook branch deliberately
 * writes no order and touches no inventory, AGL-1732) and not on renewal
 * (`invoice.payment_succeeded` is unhandled repo-wide, AGL-1743). So on a
 * subscription-only product that gate is permanently satisfied: one unit of
 * stock sells an unlimited number of subscriptions, and the count never
 * moves however many boxes ship. The merchant set a number, the system
 * checks it on every sale, and the number is never true.
 *
 * AGL-1750 resolved the half AGL-1744 had to leave open: every paid invoice
 * of a PHYSICAL subscription now mints an order and decrements its variant's
 * stock (the `invoice.paid` branch of the commerce webhook), opening cycle
 * included. So the honest split is now three-way:
 *
 *   - `subscriptionOptional` ("Both") products have a real one-time path —
 *     the cart only ever builds `mode: 'payment'` sessions, and buy-now with
 *     `billing: 'once'` records a plain order — and that path decrements
 *     honestly. Withdrawing stock tracking there would delete a working
 *     control and re-open the AGL-1711 oversell on the half that works.
 *   - a PHYSICAL subscription box consumes a unit every cycle, and since
 *     AGL-1750 the cycle's own order decrements it — the count moves as the
 *     boxes ship, so the number the merchant sets is kept true again.
 *   - a DIGITAL or SERVICE subscription-only product still has no
 *     decrementing path anywhere, so the field stays withdrawn there: one
 *     unit would still sell unlimited subscriptions.
 *
 * This says nothing about what `canPurchase` returns — that is the gate for
 * every other purchase path and is deliberately untouched. This is a console
 * predicate: it stops the editor inviting a merchant to set a number the
 * system will never keep true.
 */
export function stockTrackingApplies(
  product: Pick<HostProduct, 'subscription' | 'subscriptionOptional' | 'type'>,
): boolean {
  return (
    !product.subscription ||
    product.subscriptionOptional === true ||
    product.type === 'physical'
  )
}

/**
 * Whether a product sells only as a subscription (AGL-4280): recurring
 * billing set and no one-time choice beside it. The cart bills every line
 * once, so such a product never goes in a cart; it is bought from its own
 * page, which subscribes.
 */
export function soldBySubscriptionOnly(
  product: Pick<HostProduct, 'subscription' | 'subscriptionOptional'> | null | undefined,
): boolean {
  return Boolean(product?.subscription) && product?.subscriptionOptional !== true
}

/** What a shopper is told when a subscription-only product is offered to a cart (AGL-4280). */
export function subscriptionNotInCartMessage(name: string | undefined): string {
  return `"${name || 'This product'}" is a subscription. Subscribe from its page.`
}

/** Buyer's requested billing mode on a checkout POST (AGL-545). */
export type CheckoutBillingChoice = 'once' | 'subscribe'

/**
 * Resolves the Stripe Checkout mode for a product + the buyer's
 * requested billing choice (AGL-545). The product doc is authoritative:
 * - no `subscription` → always one-time (the request field is ignored)
 * - `subscription` without `subscriptionOptional` → always subscription
 *   (a forged `billing: 'once'` cannot buy a subscription product once)
 * - `subscriptionOptional` → the buyer chooses; absent/invalid choices
 *   default to one-time, matching the PDP default.
 */
export function resolveCheckoutBillingMode(
  product: Pick<HostProduct, 'subscription' | 'subscriptionOptional'>,
  requested?: string | null,
): 'payment' | 'subscription' {
  if (!product.subscription) return 'payment'
  if (!product.subscriptionOptional) return 'subscription'
  return requested === 'subscribe' ? 'subscription' : 'payment'
}

/**
 * Applies a stock delta to one variant, flooring at zero (race-window
 * sales can't drive the display negative), and returns the new variants
 * array — callers persist it plus the `productInventory` denormalization.
 * With `locationId`, the delta lands in that location's bucket and the
 * flat `inventory` re-sums across locations (AGL-286).
 */
export function adjustVariantInventory(
  product: Pick<HostProduct, 'variants'>,
  variantId: string,
  delta: number,
  locationId?: string,
): ProductVariant[] {
  return (product.variants ?? []).map((variant) => {
    if (variant.id !== variantId || variant.inventory == null) return variant
    if (locationId && variant.inventoryByLocation) {
      const buckets = {
        ...variant.inventoryByLocation,
        [locationId]: Math.max(
          0,
          Number(variant.inventoryByLocation[locationId] ?? 0) + delta,
        ),
      }
      return {
        ...variant,
        inventoryByLocation: buckets,
        inventory: Object.values(buckets).reduce(
          (sum, count) => sum + Number(count),
          0,
        ),
      }
    }
    return {
      ...variant,
      inventory: Math.max(0, Number(variant.inventory) + delta),
    }
  })
}

/**
 * What `adjustVariantInventory` will ACTUALLY move the count by (AGL-2149).
 *
 * The floor in that helper is not a rounding detail, it is a silent absorber. A
 * backorder product (`oversellPolicy: 'backorder'`, which `canPurchase` admits
 * at any stock level) sitting at 0 sells 3: `Math.max(0, 0 + -3)` is 0, so the
 * count does not move — correctly, since inventory is a shelf count and shelves
 * do not go negative — but the ledger row said `-3` and every reversal read it
 * as three units to put back. Cancelling that order handed the merchant 3 units
 * that never existed and a stock badge that offers them for sale.
 *
 * Removing the floor is not the alternative: every reader of `inventory` — the
 * badges, `canPurchase`, `productInventory`, `isLowStock` — assumes it cannot
 * go negative, and a negative count would be a far wider change than the bug.
 * So the clamp stays and the amount it absorbed is recorded instead.
 *
 * Deliberately mirrors `adjustVariantInventory`'s own arithmetic, including
 * which field the clamp applies to in the location-tracked case, so the two
 * cannot disagree about what happened.
 */
export function appliedVariantInventoryDelta(
  product: Pick<HostProduct, 'variants'>,
  variantId: string,
  delta: number,
  locationId?: string,
): number {
  const variant = (product.variants ?? []).find(
    (item) => item.id === variantId,
  )
  if (!variant || variant.inventory == null) return 0
  if (locationId && variant.inventoryByLocation) {
    const before = Number(variant.inventoryByLocation[locationId] ?? 0)
    return Math.max(0, before + delta) - before
  }
  const before = Number(variant.inventory)
  return Math.max(0, before + delta) - before
}

/**
 * Moves stock between two locations of a tracked variant (AGL-286).
 * Quantity clamps to what the source location holds; the flat total is
 * unchanged by construction.
 */
export function transferVariantInventory(
  product: Pick<HostProduct, 'variants'>,
  variantId: string,
  fromLocationId: string,
  toLocationId: string,
  quantity: number,
): ProductVariant[] {
  return (product.variants ?? []).map((variant) => {
    if (variant.id !== variantId || variant.inventory == null) return variant
    const buckets = { ...(variant.inventoryByLocation ?? {}) }
    const available = Math.max(0, Number(buckets[fromLocationId] ?? 0))
    const moved = Math.min(available, Math.max(0, Math.round(quantity)))
    if (moved === 0) return variant
    buckets[fromLocationId] = available - moved
    buckets[toLocationId] = Math.max(0, Number(buckets[toLocationId] ?? 0)) + moved
    return { ...variant, inventoryByLocation: buckets }
  })
}

/** True when tracked stock is at/below the product's alert threshold. */
export function isLowStock(
  product: Pick<HostProduct, 'variants' | 'lowStockThreshold'>,
): boolean {
  const threshold = product.lowStockThreshold
  if (threshold == null || !(threshold >= 0)) return false
  const total = productInventory(product)
  return total != null && total <= threshold
}

function ruleMatches(product: HostProduct, rule: CollectionRule): boolean {
  const value = rule.value
  switch (rule.field) {
    case 'tag': {
      const tags = product.tags ?? []
      const has = tags.includes(String(value))
      return rule.op === 'neq' ? !has : has
    }
    case 'categoryId': {
      const ids = product.categoryIds ?? []
      const has = ids.includes(String(value))
      return rule.op === 'neq' ? !has : has
    }
    case 'priceUsd': {
      const [min, max] = productPriceRange(product)
      const numeric = Number(value)
      if (!Number.isFinite(numeric)) return false
      if (rule.op === 'lt') return min < numeric
      if (rule.op === 'gt') return max > numeric
      if (rule.op === 'neq') return min !== numeric || max !== numeric
      return min <= numeric && numeric <= max
    }
    case 'name': {
      const name = (product.name ?? '').toLowerCase()
      const needle = String(value).toLowerCase()
      if (rule.op === 'contains') return name.includes(needle)
      if (rule.op === 'neq') return name !== needle
      return name === needle
    }
    case 'type': {
      const matches = product.type === value
      return rule.op === 'neq' ? !matches : matches
    }
    default:
      return false
  }
}

/**
 * Whether a product's own fields answer a SMART collection's rules — its
 * tags, categories, prices, name and type, and nothing about whether it is
 * on sale. That is the storefront query's scope (`deletedAt == null`,
 * `status == 'active'`), so membership stored on the product never goes stale
 * when a product is archived or brought back.
 *
 * A collection with no rules holds nothing.
 */
/** What smart-collection membership reads of a product — a draft's too. */
export interface MembershipProduct {
  name?: string
  type?: ProductType
  tags?: string[]
  categoryIds?: string[]
  variants?: ReadonlyArray<{ id?: string; priceUsd?: number | null }>
}

export function smartCollectionMatches(
  product: MembershipProduct,
  collection: Pick<HostCollection, 'rules' | 'matchAll'>,
): boolean {
  const rules = collection.rules ?? []
  if (rules.length === 0) return false
  const matcher = (rule: CollectionRule) => ruleMatches(product as HostProduct, rule)
  return collection.matchAll === false
    ? rules.some(matcher)
    : rules.every(matcher)
}

/**
 * Whether a product is sold online (AGL-4060). Only an explicit `false` turns
 * it off: a product stored before the switch existed carries no
 * `sellOnline` at all and sells online exactly as it did.
 */
export function productSellsOnline(product: { sellOnline?: unknown } | null | undefined): boolean {
  return product?.sellOnline !== false
}

/** Whether a product is a sample a guided start made for the merchant to replace (AGL-4065). */
export function productIsSample(product: { sample?: unknown } | null | undefined): boolean {
  return product?.sample === true
}

/** What Products says beside a sample (AGL-4065). */
export const PRODUCT_SAMPLE_NOTE =
  'A sample made from the kinds of product your site’s brief named. Replace it with your own product: saving your changes makes it yours.'

/**
 * Whether a shopper online may see or buy a product (AGL-4060): live, active
 * and sold online. Every online surface (the product page, grids, search,
 * the sitemap, feeds, carts, checkout) asks this; the register, the kiosk,
 * the POS apps and draft orders ask only that it is live and active.
 */
export function productListedOnline(
  product: { deletedAt?: unknown; status?: unknown; sellOnline?: unknown } | null | undefined,
): boolean {
  return Boolean(product) && !product?.deletedAt && product?.status === 'active' && productSellsOnline(product)
}

/** The choices a product sold in person only has for its reviews on the site (AGL-4060). */
export const IN_STORE_REVIEWS_CHOICES = ['show', 'hide'] as const

/**
 * How a product's reviews appear on the site's online review surfaces
 * (AGL-4060), or `null` when there is no product to say (deleted, a draft):
 *
 * - `listed`: sold online, so named and linked to its page;
 * - `sold-in-store`: sold in person only, and the store shows its reviews —
 *   the default — named, marked "Sold in store", never linked (there is no
 *   page to link to);
 * - `hidden`: sold in person only, and the store chose to keep its reviews
 *   off the site: in no list and no average.
 *
 * The store's choice is honored whatever the product's status, so a hidden
 * product archived later stays hidden.
 */
export type ProductReviewsOnline = 'listed' | 'sold-in-store' | 'hidden'

export function productReviewsOnline(
  product:
    | { deletedAt?: unknown; status?: unknown; sellOnline?: unknown; inStoreReviews?: unknown }
    | null
    | undefined,
): ProductReviewsOnline | null {
  if (!product) return null
  if (!productSellsOnline(product) && product.inStoreReviews === 'hide') return 'hidden'
  if (productListedOnline(product)) return 'listed'
  if (!product.deletedAt && product.status === 'active' && !productSellsOnline(product)) return 'sold-in-store'
  return null
}

/**
 * Smart-collection membership: draft/archived/deleted products never
 * match; manual collections answer from productIds.
 */
export function matchesCollection(
  product: HostProduct,
  collection: HostCollection,
  productId?: string,
): boolean {
  if (product.deletedAt || product.status !== 'active') return false
  if (collection.mode === 'manual') {
    return productId != null &&
      (collection.productIds ?? []).includes(productId)
  }
  return smartCollectionMatches(product, collection)
}

/**
 * The stored membership of a product in the host's SMART collections
 * (AGL-3321): the ids of those whose rules it answers
 * ({@link smartCollectionMatches}), sorted.
 *
 * The storefront reads a smart collection whose rules no query can hold (a
 * NOT, an OR, a name rule, a price over) as `collectionIds array-contains
 * <id>` — so the membership is WRITTEN, by every product writer from the
 * host's smart collections as they stand, and by the collection-membership
 * route for every product whenever a smart collection's rules change or it
 * is deleted. `tools/scripts/backfill-product-collection-ids.mjs` stamps the
 * products written before; the two answer
 * `tools/scripts/lib/product-collection-ids.fixtures.json`.
 */
export const PRODUCT_COLLECTION_IDS = 'collectionIds'

/** A smart collection as membership is computed from it. */
export interface SmartCollectionRules {
  id: string
  rules?: CollectionRule[]
  matchAll?: boolean
}

export function productCollectionIds(
  product: MembershipProduct,
  smartCollections: readonly SmartCollectionRules[],
): string[] {
  return smartCollections
    .filter((collection) => smartCollectionMatches(product, collection))
    .map((collection) => collection.id)
    .sort()
}

/**
 * Lifts a legacy Commerce Starter doc (AGL-90: flat name/priceUsd/
 * inventory/imageUrl) into the catalog shape with a single default
 * variant. Already-lifted docs pass through unchanged.
 */
export function liftLegacyProduct(
  raw: Partial<HostProduct> & { name?: string },
): HostProduct {
  if (Array.isArray(raw.variants) && raw.variants.length > 0) {
    return raw as HostProduct
  }
  const priceUsd = Number(raw.priceUsd ?? 0)
  return {
    ...raw,
    name: raw.name ?? 'Product',
    slug: raw.slug || commerceSlug(raw.name ?? 'product'),
    type: raw.type ?? 'physical',
    status: raw.status ?? 'active',
    variants: [
      {
        id: 'default',
        priceUsd: Number.isFinite(priceUsd) ? priceUsd : 0,
        inventory: raw.inventory ?? null,
      },
    ],
  }
}

/** Actionable error, or null when the product is storable. */
export function validateProduct(product: HostProduct): string | null {
  if (!product.name?.trim()) return 'Product name is required'
  if (!product.slug || product.slug !== commerceSlug(product.slug)) {
    return 'Slug must be lowercase letters, numbers, and dashes'
  }
  if (!['physical', 'digital', 'service'].includes(product.type)) {
    return 'Unknown product type'
  }
  if (!['draft', 'active', 'archived'].includes(product.status)) {
    return 'Unknown product status'
  }
  const options = product.options ?? []
  if (options.length > COMMERCE_MAX_OPTIONS) {
    return `At most ${COMMERCE_MAX_OPTIONS} options per product`
  }
  for (const option of options) {
    if (!option.name?.trim()) return 'Option names are required'
    if ((option.values?.length ?? 0) === 0) {
      return `Option "${option.name}" needs at least one value`
    }
    if (option.values.length > COMMERCE_MAX_OPTION_VALUES) {
      return `Option "${option.name}" has too many values`
    }
    if (new Set(option.values).size !== option.values.length) {
      return `Option "${option.name}" has duplicate values`
    }
  }
  // A variant keys its selections by option name, so two options with one
  // name cannot both be selected (AGL-3066).
  if (new Set(options.map((option) => option.name.trim())).size !== options.length) {
    return 'Each option needs its own name'
  }
  const modifierProblem = modifierGroupsProblem(product.modifierGroups)
  if (modifierProblem) return modifierProblem
  const checkInProblem =
    productCheckInProblem(product.checkIn) ??
    (product.variants ?? []).map((variant) => productCheckInProblem(variant.checkIn)).find(Boolean) ??
    null
  if (checkInProblem) return checkInProblem
  const variants = product.variants ?? []
  if (variants.length === 0) return 'Products need at least one variant'
  if (variants.length > COMMERCE_MAX_VARIANTS) {
    return `At most ${COMMERCE_MAX_VARIANTS} variants per product`
  }
  const ids = new Set<string>()
  const skus = new Set<string>()
  for (const variant of variants) {
    if (!variant.id) return 'Variants need stable ids'
    if (ids.has(variant.id)) return 'Variant ids must be unique'
    ids.add(variant.id)
    // A variant with no price is storable (AGL-3676): the owner may list a
    // product before pricing it, the storefront says "Price coming soon",
    // and no sale door sells it (`variantHasPrice`).
    if (variant.priceUsd === undefined || variant.priceUsd === null) {
      if (variant.sku) {
        if (skus.has(variant.sku)) return 'Variant SKUs must be unique'
        skus.add(variant.sku)
      }
      continue
    }
    const price = Number(variant.priceUsd)
    if (!Number.isFinite(price) || price < 0) {
      return 'Variant prices must be zero or more'
    }
    if (price > COMMERCE_MAX_PRICE_USD) {
      return `Prices are capped at $${COMMERCE_MAX_PRICE_USD}`
    }
    if (variant.sku) {
      if (skus.has(variant.sku)) return 'Variant SKUs must be unique'
      skus.add(variant.sku)
    }
    if (
      variant.compareAtPriceUsd != null &&
      Number(variant.compareAtPriceUsd) <= price
    ) {
      return 'Compare-at price must exceed the price'
    }
  }
  return null
}

/** Actionable error, or null when the collection is storable. */
export function validateCollection(collection: HostCollection): string | null {
  if (!collection.name?.trim()) return 'Collection name is required'
  if (
    !collection.slug ||
    collection.slug !== commerceSlug(collection.slug)
  ) {
    return 'Slug must be lowercase letters, numbers, and dashes'
  }
  if (collection.mode !== 'manual' && collection.mode !== 'smart') {
    return 'Unknown collection mode'
  }
  if (collection.mode === 'smart') {
    const rules = collection.rules ?? []
    if (rules.length === 0) return 'Smart collections need at least one rule'
    for (const rule of rules) {
      if (
        !['tag', 'categoryId', 'priceUsd', 'name', 'type'].includes(rule.field)
      ) {
        return 'Unknown rule field'
      }
      if (!['eq', 'neq', 'lt', 'gt', 'contains'].includes(rule.op)) {
        return 'Unknown rule operator'
      }
      if (rule.value === '' || rule.value == null) {
        return 'Rule values are required'
      }
    }
  }
  return null
}
