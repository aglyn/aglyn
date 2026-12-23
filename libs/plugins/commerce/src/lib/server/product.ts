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
import * as Aglyn from '@aglyn/aglyn/server'
import * as CommerceModel from '../model'
import { firebaseAdmin } from '@aglyn/tenant-data-admin'
import {
  type MediaImageFacts,
  readMediaImageFacts,
} from '@aglyn/tenant-data-admin/server/media-image-facts'
import { readStoreDay } from './store-day'

export interface PublicProductDetail {
  id: string
  name: string
  slug: string
  description?: string
  type: CommerceModel.ProductType
  mediaUrls: string[]
  /**
   * Each photo's facts from its library document, keyed by the stored value
   * in `mediaUrls` or a variant's `imageUrl`: the version that makes its URL
   * the one the browser keeps for a year (AGL-3485), and its pixel width.
   * Laid on by {@link withProductImageFacts}; a photo with no entry renders
   * its stable URL, as before.
   */
  mediaFacts?: Record<string, MediaImageFacts>
  options: CommerceModel.ProductOption[]
  variants: Array<{
    id: string
    options?: Record<string, string>
    /**
     * `null` for a variant listed before it has a price (AGL-3676): the page
     * says "Price coming soon" and offers nothing to buy, as no sale door
     * would sell it.
     */
    priceUsd: number | null
    compareAtPriceUsd?: number
    /** The merchant's own price per currency (AGL-4248), major units; it wins over conversion. */
    fixedPrices?: Record<string, number>
    soldOut: boolean
    imageUrl?: string
    /**
     * Merchant's stock-keeping unit (AGL-686). Carried into the public DTO
     * so the server can put `sku` on the Product structured data — Google
     * Merchant treats it as required for a product offer, and without it a
     * listing is simply ineligible for rich results rather than warned about.
     * It is already public information: it prints on receipts and invoices.
     */
    sku?: string
    /**
     * The buyer may choose the day they will use it (a pass bought ahead,
     * AGL-4043): the page offers an optional date. Absent when it does not.
     */
    asksUseDate?: true
    /** A short line on the variant's picture card (AGL-4205). */
    note?: string
  }>
  /**
   * The page offers "Get a free mockup" (AGL-4205): the request form the site
   * placed in the product block opens with the shopper's picks.
   */
  mockupRequests?: true
  /**
   * The store's time zone, sent only when a variant asks for a use day, so
   * the page offers no day that has passed on the store's calendar.
   */
  useDayTimeZone?: string
  tags?: string[]
  /** Recurring billing (AGL-303) so the PDP frames the price. */
  subscription?: { interval: 'month' | 'year'; trialDays?: number }
  /** Buyer may choose one-time OR subscribe (AGL-545). */
  subscriptionOptional?: boolean
  /**
   * The add-ons the page offers (AGL-4100): ONLY the groups switched to
   * "Show on the website". A register-only group never leaves the server, so
   * a shop's in-person choices and prices are not published. Absent: none.
   * Display-only like the prices above; every sale door prices them again
   * from the product.
   */
  modifierGroups?: PublicModifierGroup[]
  /**
   * The store has paused online orders (`settings/store.onlineOrdersPaused`):
   * the page shows the product and its prices but offers nothing to buy.
   * Absent: orders are open. Display-only; every sale door asks again.
   */
  onlineOrdersPaused?: true
}

/** An add-on group as the product page shows it (AGL-4100). */
export interface PublicModifierGroup {
  id: string
  name: string
  min: number
  max: number
  /** A write-in the shopper types (write-ins), with its length and whether it takes numbers only. */
  kind?: CommerceModel.ProductModifierGroupKind
  maxLength?: number
  digitsOnly?: boolean
  nameOnOrder?: boolean
  /** Offered only once one of these choices in an earlier group is picked. */
  showWhen?: CommerceModel.ProductModifierGroupCondition
  /** The line under the group's heading, and whether a pick becomes the main picture. */
  note?: string
  previewOnPick?: boolean
  options: Array<{
    id: string
    name: string
    priceCents: number
    /** What the choice adds on a variant priced differently, by variant id. */
    priceCentsByVariant?: Record<string, number>
    /** What the choice adds in another currency (AGL-4248), minor units by ISO code. */
    fixedPriceCents?: Record<string, number>
    /** The choice's card (AGL-4205): its picture, its note, and what a combo includes. */
    imageUrl?: string
    note?: string
    includes?: string[]
    /** Priced in the shopper's quote, not at checkout: the card says so and checkout refuses it. */
    quoted?: boolean
    /** The tag on the choice's card. */
    badge?: string
    /** Picked when the page opens (AGL-4335). */
    startsPicked?: boolean
  }>
}

/** The website add-on groups of a product, in the page's shape (AGL-4100). */
export function publicModifierGroups(
  product: { modifierGroups?: unknown },
): PublicModifierGroup[] {
  return CommerceModel.websiteModifierGroups(product).map((group) => ({
    id: group.id,
    name: group.name,
    min: group.min,
    max: group.max,
    ...(CommerceModel.modifierGroupIsWriteIn(group)
      ? {
          kind: 'text' as const,
          maxLength: CommerceModel.writeInMaxLength(group),
          ...(group.digitsOnly === true ? { digitsOnly: true } : {}),
        }
      : {}),
    ...(group.nameOnOrder === true ? { nameOnOrder: true } : {}),
    ...(group.showWhen
      ? { showWhen: { groupId: group.showWhen.groupId, optionIds: [...group.showWhen.optionIds] } }
      : {}),
    ...(typeof group.note === 'string' && group.note.trim() ? { note: group.note.trim() } : {}),
    ...(group.previewOnPick === true ? { previewOnPick: true } : {}),
    options: group.options.map((option) => ({
      id: option.id,
      name: option.name,
      priceCents: option.priceCents,
      ...(option.priceCentsByVariant && Object.keys(option.priceCentsByVariant).length
        ? { priceCentsByVariant: { ...option.priceCentsByVariant } }
        : {}),
      ...(publicFixedPrices(option.fixedPriceCents)
        ? { fixedPriceCents: publicFixedPrices(option.fixedPriceCents) }
        : {}),
      // Card fields are checked at save (`modifierCardsProblem`), not on this
      // read, so only well-formed values reach the page (AGL-4205).
      ...(typeof option.imageUrl === 'string' && option.imageUrl ? { imageUrl: option.imageUrl } : {}),
      ...(typeof option.note === 'string' && option.note.trim() ? { note: option.note.trim() } : {}),
      ...(CommerceModel.modifierOptionIsCombo(option) ? { includes: [...(option.includes ?? [])] } : {}),
      ...(CommerceModel.modifierOptionIsQuoted(option) ? { quoted: true } : {}),
      ...(typeof option.badge === 'string' && option.badge.trim() ? { badge: option.badge.trim() } : {}),
      ...(option.startsPicked === true && !CommerceModel.modifierGroupIsWriteIn(group) ? { startsPicked: true } : {}),
    })),
  }))
}

/**
 * Fixed prices per currency as a storefront may print them (AGL-4248): ISO
 * codes to non-negative numbers, or nothing. The charge prices them again.
 */
export function publicFixedPrices(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const entries = Object.entries(raw as Record<string, unknown>).filter(
    (entry): entry is [string, number] =>
      /^[A-Z]{3}$/.test(entry[0]) && typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0,
  )
  return entries.length ? Object.fromEntries(entries) : undefined
}

/**
 * Map a lifted product onto the public PDP DTO.
 *
 * Extracted (AGL-659) so the site-page resolver can put the SAME payload
 * into page props as the API returns — the PDP block used to fetch this in
 * an effect, which meant the server rendered a skeleton and crawlers saw a
 * product page with no product in it. One definition keeps the server-
 * rendered and client-fetched shapes from drifting.
 *
 * Display-only by design: stock is a `soldOut` boolean rather than a raw
 * count, and the charge still prices server-side.
 */
export function toPublicProductDetail(
  id: string,
  product: ReturnType<typeof CommerceModel.liftLegacyProduct>,
  options: { timeZone?: string | null; onlineOrdersPaused?: boolean } = {},
): PublicProductDetail {
  const asksUseDate = productAsksUseDateAnywhere(product)
  const modifierGroups = publicModifierGroups(product)
  return {
    id,
    name: product.name,
    slug: product.slug,
    ...(product.description ? { description: product.description } : {}),
    type: product.type,
    mediaUrls:
      product.mediaUrls ?? (product.imageUrl ? [product.imageUrl] : []),
    options: product.options ?? [],
    variants: product.variants.map((variant) => ({
      id: variant.id,
      ...(variant.options ? { options: variant.options } : {}),
      priceUsd: CommerceModel.variantHasPrice(variant) ? variant.priceUsd : null,
      ...(variant.compareAtPriceUsd
        ? { compareAtPriceUsd: variant.compareAtPriceUsd }
        : {}),
      ...(publicFixedPrices(variant.fixedPrices) ? { fixedPrices: publicFixedPrices(variant.fixedPrices) } : {}),
      soldOut:
        variant.inventory != null &&
        Number(variant.inventory) <= 0 &&
        product.oversellPolicy !== 'backorder',
      ...(variant.imageUrl ? { imageUrl: variant.imageUrl } : {}),
      ...(variant.sku ? { sku: variant.sku } : {}),
      ...(CommerceModel.productAsksUseDate(product, variant.id) ? { asksUseDate: true as const } : {}),
      ...(typeof variant.note === 'string' && variant.note.trim() ? { note: variant.note.trim() } : {}),
    })),
    ...(product.mockupRequests === true ? { mockupRequests: true as const } : {}),
    ...(asksUseDate ? { useDayTimeZone: options.timeZone || 'UTC' } : {}),
    ...(product.tags?.length ? { tags: product.tags } : {}),
    ...(product.subscription ? { subscription: product.subscription } : {}),
    ...(product.subscription && product.subscriptionOptional
      ? { subscriptionOptional: true }
      : {}),
    ...(modifierGroups.length ? { modifierGroups } : {}),
    ...(options.onlineOrdersPaused ? { onlineOrdersPaused: true as const } : {}),
  }
}

/**
 * {@link PublicProductDetail} with its photos' facts laid on, in one read for
 * the gallery and every variant's picture. Fail-open: a read that answers
 * nothing returns the detail unchanged.
 */
export async function withProductImageFacts(
  hostId: string,
  detail: PublicProductDetail,
): Promise<PublicProductDetail> {
  const values = [
    ...detail.mediaUrls,
    ...detail.variants.map((variant) => variant.imageUrl),
  ]
  if (!values.some(Boolean)) return detail
  const facts = await readMediaImageFacts({ hostId, values })
  return facts.size
    ? { ...detail, mediaFacts: Object.fromEntries(facts) }
    : detail
}

/** Whether any variant of a product asks the buyer for a use day (AGL-4043). */
export function productAsksUseDateAnywhere(
  product: Pick<ReturnType<typeof CommerceModel.liftLegacyProduct>, 'variants' | 'checkIn'>,
): boolean {
  return product.variants.some((variant) => CommerceModel.productAsksUseDate(product, variant.id))
}

/**
 * Public product detail by slug (AGL-292): everything the PDP block
 * needs — variants with per-option prices and stock booleans, never raw
 * counts. Display-only; the charge still prices server-side.
 */
export const productHandler: PluginApiHandler = async (req, res) => {
  const hostId = String(req.query.hostId ?? '')
  const slug = String(req.query.slug ?? '')
  // A product picked by id (the Product element's picker), else by its
  // address name. Either way the same public, listed-online detail.
  const productId = String(req.query.productId ?? '')
  if (!hostId || (!slug && !productId) || productId.includes('/')) {
    return res.status(400).json({ error: 'Missing hostId or slug' })
  }
  try {
    const firestore = firebaseAdmin.app().firestore()
    const hostRef = firestore.collection('hosts').doc(hostId)
    // The store's settings ride the same round trip, for whether online
    // orders are paused: the page learns it with the product, no second call.
    const products = hostRef.collection('products')
    const [docSnapshot, storeSettings] = await Promise.all([
      productId
        ? products.doc(productId).get()
        : products.where('slug', '==', slug).limit(1).get().then((snapshot) => snapshot.docs[0]),
      hostRef.collection('settings').doc('store').get(),
    ])
    const raw = (docSnapshot?.exists === false ? undefined : docSnapshot?.data()) as any
    // A product sold in person only (AGL-4060) has no page online: the same
    // 404 as a draft, so its address says nothing about it.
    if (!CommerceModel.productListedOnline(raw)) {
      return res.status(404).json({ error: 'Unknown product' })
    }
    const product = CommerceModel.liftLegacyProduct(raw)
    // The store's calendar, only for a product that asks for a use day.
    const timeZone = productAsksUseDateAnywhere(product)
      ? (await readStoreDay(hostRef)).timeZone
      : null
    const detail = await withProductImageFacts(
      hostId,
      toPublicProductDetail(docSnapshot.id, product, {
        timeZone,
        onlineOrdersPaused: CommerceModel.onlineOrdersPaused(storeSettings.data?.() ?? null),
      }),
    )
    res.setHeader(
      'Cache-Control',
      'public, s-maxage=60, stale-while-revalidate=300',
    )
    return res.status(200).json({ product: detail })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Product unavailable' })
  }
}
