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

import { isPosHardwareSkuId, parsePosHardwareInPersonConfig } from '../model/pos-hardware'
import type { PluginApiHandler } from '@aglyn/aglyn/server'
import * as Aglyn from '@aglyn/aglyn/server'
import * as CommerceModel from '../model'
import { firebaseAdmin } from '@aglyn/tenant-data-admin'
import { isDocumentId } from '@aglyn/tenant-data-admin/server/document-id'
import { cartCookieName, mintCartId, readCartId } from './cart-cookie'
import { readStoreDay } from './store-day'
import { storeOnlineOrdersPaused } from './online-orders-paused'
import { LINE_EXTENSION_REFUSED_MESSAGE, resolveLineExtensions } from './line-extensions'
import { planCheckoutShippingWithCarriers } from './carrier-shipping'
import {
  checkoutAmountMinor,
  checkoutVariantMinor,
  loadFxRates,
  resolveCheckoutCurrency,
  storeCurrencyContextFrom,
  type CheckoutCurrency,
} from './currency'

export interface ResolvedCartLine extends CommerceModel.CartLine {
  name: string
  variantLabel?: string
  unitAmountCents: number
  imageUrl?: string
  /** Line no longer purchasable (deleted/draft/sold out). */
  unavailable?: boolean
  /**
   * What the shopper must do about an unavailable line, when the cart can say
   * (AGL-4100): its add-ons no longer answer the product's choices.
   */
  problem?: string
  /**
   * What the line's extensions show (AGL-4289), each answered by the plugin
   * that keeps it: a shopper's design with its summary and preview.
   */
  details?: CommerceModel.LineExtensionView[]
}

/**
 * Server-backed cart (AGL-293): cookie-keyed doc under
 * `hosts/{hostId}/carts`. GET returns the resolved cart; POST mutates
 * with {action: add|set|remove|clear}. Lines resolve against product
 * docs on every read so prices/names never go stale, and unavailable
 * lines surface instead of silently charging.
 */
export const cartHandler: PluginApiHandler = async (req, res) => {
  const isPost = req.method === 'POST'
  if (!isPost && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  const body = isPost
    ? typeof req.body === 'string'
      ? JSON.parse(req.body || '{}')
      : (req.body ?? {})
    : {}
  // AGL-1769: BOTH components of the path this handler writes come from the
  // caller — `hostId` off the body, `cartId` off a cookie whose name embeds
  // `hostId` — and `.doc()` appends a slash-separated PATH rather than taking
  // one opaque id. So an unvalidated pair named the nesting as well as the
  // document: a `hostId` of `a/b/c` wrote under `hosts/a/b/c`, invisible to
  // every console list because they resolve the host doc first.
  //
  // This handler is the one visitor-facing write in the AGL-1763 sweep that
  // needs NO credentials — no session, no member gate, no signature — so it is
  // the one place the id rule has to hold on its own.
  const hostId = String((isPost ? body.hostId : req.query.hostId) ?? '')
  // The message names BOTH causes it now covers (`762621581`): the guard reads
  // as "absent" but also refuses a hostId that is a path rather than an id, and
  // a caller told only "missing" would go looking for the wrong mistake.
  // AGL-1771: `isDocumentId`, not the cart module's old `isCartId` alias — this
  // value is a HOST id, and the rule it has to satisfy was never about carts.
  if (!isDocumentId(hostId))
    return res.status(400).json({ error: 'Missing or invalid hostId' })

  const cookieName = cartCookieName(hostId)
  // A cookie that is not a single document id reads as NO cart: a GET returns
  // an empty one and a POST mints a fresh id below, exactly as for a first-time
  // visitor. Nothing is stranded — a path that was never a cart id was never a
  // basket anyone filled.
  let cartId = readCartId(req.cookies, hostId)
  const firestore = firebaseAdmin.app().firestore()
  const hostRef = firestore.collection('hosts').doc(hostId)

  // The shopper's currency (AGL-4248), asked by a storefront showing another
  // than the store's: the cart prices in it exactly as checkout will charge.
  const requestedCurrency = String((isPost ? body.currency : req.query.currency) ?? '').trim()

  try {
    if (!cartId) {
      if (!isPost) return res.status(200).json({ lines: [], count: 0 })
      cartId = mintCartId()
      res.setHeader(
        'Set-Cookie',
        `${cookieName}=${cartId}; Path=/; Max-Age=${60 * 60 * 24 * 90}; ` +
          'HttpOnly; SameSite=Lax; Secure',
      )
    }
    const cartRef = hostRef.collection('carts').doc(cartId)
    const cartSnapshot = await cartRef.get()
    const cart: CommerceModel.HostCart = (cartSnapshot.data() as any) ?? { lines: [] }

    if (isPost) {
      const action = String(body.action ?? 'add')
      // The day the shopper chose to use a check-in item (AGL-4043): part of
      // the line's identity, so two days of one pass are two lines.
      const useDayKey = typeof body.useDayKey === 'string' ? body.useDayKey.trim() : ''
      // The add-ons chosen on the product's page (AGL-4100), ids only: part
      // of the line's identity, priced from the product, never from here.
      const requestedModifiers = CommerceModel.modifierSelectionFrom(body.modifiers)
      // Records other plugins keep about the line (AGL-4289), references only.
      // A request that names one we cannot keep is refused rather than
      // trimmed: a shopper never buys a line without the design they made.
      const requestedExtensions = CommerceModel.lineExtensionsFrom(body.extensions)
      if (
        CommerceModel.requestNamesLineExtensions(body.extensions) &&
        requestedExtensions.length === 0
      ) {
        return res.status(400).json({ error: LINE_EXTENSION_REFUSED_MESSAGE })
      }
      const line: CommerceModel.CartLine = {
        productId: String(body.productId ?? ''),
        ...(body.variantId ? { variantId: String(body.variantId) } : {}),
        ...(useDayKey ? { useDayKey } : {}),
        ...(requestedModifiers.length ? { modifiers: requestedModifiers } : {}),
        ...(requestedExtensions.length ? { extensions: requestedExtensions } : {}),
        // Clamped at the door as well as in the model (AGL-2285): the route
        // used `Math.round(Number(...))` alone, which yields `NaN` for
        // `{"quantity":"x"}` and slipped past `upsertCartLine`'s `<= 0` guard.
        quantity: Math.min(
          CommerceModel.CART_MAX_QUANTITY,
          Math.max(
            -CommerceModel.CART_MAX_QUANTITY,
            Number.isFinite(Number(body.quantity ?? 1))
              ? Math.round(Number(body.quantity ?? 1))
              : 0,
          ),
        ),
      }
      if (useDayKey && !CommerceModel.isCheckInDayKey(useDayKey)) {
        return res.status(400).json({ error: 'Choose the day as a date.' })
      }
      if (action === 'clear') {
        cart.lines = []
      } else if (!line.productId) {
        return res.status(400).json({ error: 'Missing productId' })
      } else if (action === 'remove') {
        cart.lines = CommerceModel.removeCartLine(cart, line)
      } else {
        // The store has paused online orders: nothing new goes in a basket.
        // A line already held stays removable, and `set` may lower it.
        const growing =
          line.quantity > 0 &&
          (action === 'add' ||
            !cart.lines.some((held) => CommerceModel.cartLineKey(held) === CommerceModel.cartLineKey(line)))
        if (growing && (await storeOnlineOrdersPaused(hostRef))) {
          return res.status(409).json(CommerceModel.ONLINE_ORDERS_PAUSED_BODY)
        }
        // A product sold in person only (AGL-4060) never enters a basket: it
        // answers as no product at all, as its page does. A line already in
        // the cart stays removable and resolves as unavailable below.
        if (line.quantity > 0 && isDocumentId(line.productId)) {
          const productSnapshot = await hostRef.collection('products').doc(line.productId).get()
          if (productSnapshot.exists && !CommerceModel.productSellsOnline(productSnapshot.data())) {
            return res.status(404).json({ error: 'Unknown product' })
          }
          // A use day is asked only by an item that asks for one, and is a
          // day that has not passed on the store's calendar (AGL-4043).
          const isNewLine = !cart.lines.some(
            (held) => CommerceModel.cartLineKey(held) === CommerceModel.cartLineKey(line),
          )
          const product = productSnapshot.exists ? CommerceModel.liftLegacyProduct(productSnapshot.data() as any) : null
          // A subscription-only product (AGL-4280) never enters a basket: the
          // cart bills every line once, so it would charge one month and
          // start no subscription. Its page subscribes. A line already held
          // stays removable (`remove`, or `set` to 0, never reach here).
          if (product && CommerceModel.soldBySubscriptionOnly(product)) {
            return res.status(400).json({ error: CommerceModel.subscriptionNotInCartMessage(product.name) })
          }
          if (useDayKey && (action === 'add' || isNewLine)) {
            const variantId = line.variantId ?? product?.variants[0]?.id
            if (!product || !CommerceModel.productAsksUseDate(product, variantId)) {
              return res.status(400).json({ error: 'This item has no day to choose.' })
            }
            const problem = CommerceModel.checkInUseDayProblem(useDayKey, (await readStoreDay(hostRef)).todayKey)
            if (problem) return res.status(400).json({ error: problem })
          }
          // Add-ons (AGL-4100): asked of the groups the website shows, every
          // required one answered, and kept as ids in the product's order. A
          // required group left unanswered is refused here, so no line goes
          // in a basket that checkout would have to turn away.
          if (product && (action === 'add' || isNewLine)) {
            const chosen = CommerceModel.resolveWebsiteLineModifiers(
              product,
              line.modifiers,
              line.variantId ?? product.variants[0]?.id,
            )
            if (!chosen.ok) return res.status(400).json({ error: chosen.error })
            const selection = CommerceModel.modifierSelectionOf(chosen.modifiers)
            if (selection.length) line.modifiers = selection
            else delete line.modifiers
            // Each extension answers for THIS product on this site, or the
            // line does not go in (AGL-4289).
            if (line.extensions?.length) {
              const details = await resolveLineExtensions(hostId, line)
              if (!details) return res.status(400).json({ error: LINE_EXTENSION_REFUSED_MESSAGE })
            }
          }
        }
        cart.lines = CommerceModel.upsertCartLine(
          cart,
          line,
          action === 'set' ? 'set' : 'add',
        )
      }
      // AGL-1769: never mint an EMPTY cart. `clear` returns above before the
      // `!line.productId` check, so `{ hostId, action: 'clear' }` — no
      // product, valid or otherwise, and no credentials — used to create a
      // document per request holding `lines: []` and two timestamps. A `remove`
      // or a `set 0` that empties an absent basket is the same request wearing
      // a productId. A cart that would store no lines is not a cart.
      //
      // AGL-1760's test — does refusing discard money or work that already
      // occurred — is passed trivially here: there is no basket to strand. The
      // caller still gets its cookie and its empty-cart response, so the next
      // add lands on this id and creates the document properly.
      if (cartSnapshot.exists || cart.lines.length > 0) {
        await cartRef.set(
          {
            lines: cart.lines,
            updatedAtMs: Date.now(),
            ...(cartSnapshot.exists ? {} : { createdAtMs: Date.now() }),
          },
          { merge: true },
        )
      }
    }

    // Resolve display lines from product docs — never trust stored data.
    const uniqueProductIds = [...new Set(cart.lines.map((l) => l.productId))]
    const productSnapshots = await Promise.all(
      uniqueProductIds.map((id) =>
        hostRef.collection('products').doc(id).get(),
      ),
    )
    const productsById = new Map(
      productSnapshots.map((snapshot) => [
        snapshot.id,
        snapshot.exists ? CommerceModel.liftLegacyProduct(snapshot.data() as any) : null,
      ]),
    )
    // What each line's extensions show, asked of their owners (AGL-4289).
    // A line whose record no longer resolves is unavailable, with what to do.
    const lineDetails = await Promise.all(
      cart.lines.map((line) =>
        line.extensions?.length ? resolveLineExtensions(hostId, line) : Promise.resolve([]),
      ),
    )
    const currency = requestedCurrency ? await cartCurrency(hostRef, requestedCurrency) : undefined
    // Each line in the store currency as well, for what the store's own
    // rules (free shipping over, zones) are written in.
    const baseUnitCents = new Map<CommerceModel.CartLine, number>()
    const lines: ResolvedCartLine[] = cart.lines.map((line, lineIndex) => {
      const details = lineDetails[lineIndex]
      const product = productsById.get(line.productId)
      if (!product || !CommerceModel.productListedOnline(product)) {
        return {
          ...line,
          name: product?.name ?? 'Unavailable product',
          unitAmountCents: 0,
          unavailable: true,
        }
      }
      const variant = line.variantId
        ? product.variants.find((item) => item.id === line.variantId)
        : product.variants[0]
      // A variant with no price yet (AGL-2916) is not for sale, and never a
      // line worth nothing.
      if (!variant || !CommerceModel.variantHasPrice(variant)) {
        return {
          ...line,
          name: product.name,
          unitAmountCents: 0,
          unavailable: true,
        }
      }
      const variantLabel = Object.keys(variant.options ?? {}).length
        ? Object.values(variant.options ?? {}).join(' / ')
        : undefined
      // Add-ons priced from the product on every read (AGL-4100), on this
      // variant. Choices the product no longer offers, or a required one
      // now unanswered, make the line unavailable with what to do.
      const chosen = CommerceModel.resolveWebsiteLineModifiers(product, line.modifiers, variant.id)
      if (!chosen.ok) {
        return {
          ...line,
          name: product.name,
          ...(variantLabel ? { variantLabel } : {}),
          unitAmountCents: 0,
          unavailable: true,
          problem: CommerceModel.cartLineModifierProblem(chosen.error),
        }
      }
      const label = CommerceModel.lineLabelWithModifiers(variantLabel, chosen.modifiers)
      if (!details) {
        return {
          ...line,
          name: product.name,
          ...(label ? { variantLabel: label } : {}),
          unitAmountCents: 0,
          unavailable: true,
          problem: LINE_EXTENSION_REFUSED_MESSAGE,
        }
      }
      const preview = details.find((detail) => detail.previewUrl)?.previewUrl
      const baseCents = Math.round(Number(variant.priceUsd) * 100) + chosen.extraCents
      baseUnitCents.set(line, baseCents)
      return {
        ...line,
        name: product.name,
        ...(label ? { variantLabel: label } : {}),
        unitAmountCents: currency?.foreign
          ? cartUnitMinor(currency, product, variant, chosen.modifiers)
          : baseCents,
        // A line's own picture first (AGL-4289): the shopper's design.
        ...(preview || variant.imageUrl || product.mediaUrls?.[0] || product.imageUrl
          ? {
              imageUrl:
                preview ??
                variant.imageUrl ??
                product.mediaUrls?.[0] ??
                product.imageUrl,
            }
          : {}),
        ...(details.length ? { details } : {}),
        ...(CommerceModel.canPurchase(product, variant.id, line.quantity)
          ? {}
          : { unavailable: true }),
      }
    })
    const subtotalCents = lines
      .filter((line) => !line.unavailable)
      .reduce((sum, line) => sum + line.unitAmountCents * line.quantity, 0)
    const baseSubtotalCents = currency?.foreign
      ? cart.lines.reduce(
          (sum, line, index) =>
            lines[index]?.unavailable ? sum : sum + (baseUnitCents.get(line) ?? 0) * line.quantity,
          0,
        )
      : subtotalCents
    // Card reader hardware the platform's own store sells (AGL-4038): the
    // cart asks for the terms of sale before checkout. Read from the
    // environment first, so no other store reads anything more.
    const sellerHostId = parsePosHardwareInPersonConfig(process.env)?.sellerHostId
    const hardwareTerms =
      sellerHostId === hostId &&
      cart.lines.some((line) => isPosHardwareSkuId(productsById.get(line.productId)?.hardwareSku))
    // Where it is going, asked WITH the cart rather than after the first
    // Checkout press: the same plan checkout makes, with no destination yet.
    const askShippingCountry = await shippingCountryNeeded({
      hostRef,
      lines,
      productsById,
      subtotalCents: baseSubtotalCents,
    })
    return res.status(200).json({
      lines,
      count: CommerceModel.cartCount(cart),
      subtotalCents,
      // The currency every amount above is in, when the storefront asked.
      ...(currency ? { currency: currency.code } : {}),
      ...(hardwareTerms ? { hardwareTerms: true } : {}),
      ...(askShippingCountry
        ? {
            needsShippingCountry: true,
            shippingCountries: [...askShippingCountry],
          }
        : {}),
    })
  } catch (error) {
    console.error(error)
    return res.status(500).json({ error: 'Cart unavailable' })
  }
}

/**
 * The currency a cart prices in (AGL-4248): the one the storefront asked for
 * when the store sells in it and fresh rates cover it, else the store's,
 * resolved exactly as checkout resolves it.
 */
async function cartCurrency(
  hostRef: FirebaseFirestore.DocumentReference,
  requested: string,
): Promise<CheckoutCurrency | undefined> {
  try {
    const [storeSnap, rates] = await Promise.all([
      hostRef.collection('settings').doc('store').get(),
      loadFxRates(),
    ])
    return resolveCheckoutCurrency(
      storeCurrencyContextFrom(storeSnap.data() as Record<string, unknown> | undefined, rates),
      requested,
    )
  } catch (error) {
    // The cart still shows, in the store currency, and says so by omission.
    console.error('commerce: cart currency unavailable', error)
    return undefined
  }
}

/**
 * One unit of a line in the checkout currency, as checkout charges it: the
 * variant's price there (its fixed price wins), plus each add-on converted
 * on its own (an add-on's fixed amount wins).
 */
export function cartUnitMinor(
  currency: CheckoutCurrency,
  product: { modifierGroups?: unknown },
  variant: { priceUsd?: number; fixedPrices?: Record<string, number> },
  modifiers: readonly CommerceModel.OrderLineModifier[],
): number {
  const groups = CommerceModel.productModifierGroups(product)
  return modifiers.reduce((sum, modifier) => {
    const option = groups
      .find((group) => group.id === modifier.groupId)
      ?.options.find((entry) => entry.id === modifier.optionId)
    return sum + checkoutAmountMinor(currency, modifier.priceCents, option?.fixedPriceCents)
  }, checkoutVariantMinor(currency, variant))
}

/**
 * Whether checkout will ask this cart where it is shipping to, answered while
 * the cart is shown so the cart can ask up front. A shopper who pressed
 * Checkout used to be refused with "Choose where you’re shipping to." and only
 * then shown the field.
 *
 * The same plan `cart-checkout.ts` makes, with no destination, so the two
 * cannot disagree: rates that differ by zone, or carrier rates, need one. A
 * cart with nothing posted reads nothing more, and a store with one zone, a
 * rest-of-world zone or no shipping at all is never asked. Checkout still asks
 * and enforces the answer on its own; this only moves the question earlier.
 */
async function shippingCountryNeeded(input: {
  hostRef: FirebaseFirestore.DocumentReference
  lines: ResolvedCartLine[]
  productsById: Map<string, CommerceModel.HostProduct | null>
  subtotalCents: number
}): Promise<readonly string[] | false> {
  let physical = false
  let totalGrams = 0
  for (const line of input.lines) {
    if (line.unavailable) continue
    const product = input.productsById.get(line.productId)
    if (!product) continue
    // A missing `type` reads as physical, as checkout reads it.
    if ((product.type ?? 'physical') !== 'physical') continue
    physical = true
    const variant = line.variantId
      ? product.variants.find((item) => item.id === line.variantId)
      : product.variants[0]
    totalGrams += Math.max(0, Number(variant?.weightGrams ?? 0)) * line.quantity
  }
  if (!physical) return false
  try {
    const storeSettings = await input.hostRef.collection('settings').doc('store').get()
    const plan = await planCheckoutShippingWithCarriers({
      hostId: input.hostRef.id,
      settings: storeSettings.get('shipping') as CommerceModel.ShippingSettings | undefined,
      cart: { subtotalCents: input.subtotalCents, totalGrams },
      destination: {},
    })
    return plan.refusal === 'destination-required' ? plan.countries : false
  } catch {
    // The cart still shows; checkout asks, as it always has.
    return false
  }
}
