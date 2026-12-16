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

import { type SiteReturnHost, siteReturnUrl } from '@aglyn/aglyn/app-utils/site-return-url'
import type { AttemptClaim, PluginApiHandler } from '@aglyn/aglyn/server'
import {
  advertisingRequestFacts,
  recordAdvertisingOrderConsent,
} from '@aglyn/aglyn/plugin-manager/plugin-advertising-conversions'
import * as Aglyn from '@aglyn/aglyn/server'
import { planLabelGrantingFeature } from '@aglyn/aglyn/app-utils/plan-entitlements'
import * as CommerceModel from '../model'
import { claimAttempt, deriveStripeObjectKey } from '@aglyn/aglyn/server'
import { firebaseAdmin, getOrgForHost } from '@aglyn/tenant-data-admin'
import {
  connectedAccountHeader,
  directChargeParams,
  merchantAccountIsReady,
  saleChargeModel,
} from '@aglyn/tenant-data-admin/server/payment-provider'
import { checkoutSessionCardAuthenticationParams } from '@aglyn/tenant-data-admin/server/stripe-card-authentication'
import {
  CARRIER_POSTAL_CODE_MESSAGE,
  planCheckoutShippingWithCarriers,
  type CarrierShippingPlan,
} from './carrier-shipping'
import { readActiveMemberSession } from './membership'
import { readStoreDay } from './store-day'
import {
  LINE_EXTENSION_REFUSED_MESSAGE,
  lockLineExtensions,
  resolveLineExtensions,
} from './line-extensions'
import { storeOnlineOrdersPaused } from './online-orders-paused'
import { readClientIp } from '@aglyn/aglyn/app-utils/request-ip'
import { POS_HARDWARE_TAX_CODE } from '../model/pos-hardware'
import { posHardwareTermsMetadata } from '../model/pos-hardware-terms'
import { sellerStoreHardwareCheckout } from './pos-hardware-sale-fields'
import { resolveManualTaxRateId } from './manual-tax-rate'
import { taxEngineSessionMetadata } from '../model/commerce-tax-engine'
import { quoteSaleTaxWithEngine } from './tax-engine-quote'
import {
  type PromotionSlotHold,
  holdPromotionSlot,
  promotionHoldKey,
} from './promotion-hold'
import { holdStock, stockHoldKey } from './stock-hold'
import {
  appendLocalFulfillmentMetadata,
  localFulfillmentLocationId,
  localStockRefusalMessage,
  planLocalFulfillment,
  readLocalFulfillmentRequest,
  readLocalFulfillmentStore,
} from './local-fulfillment'
import {
  applyNativeCheckoutParams,
  nativeCheckoutStripeHeaders,
  readCheckoutSessionPayload,
  resolveNativeCheckoutMode,
} from './native-checkout'
import {
  type CheckoutCurrency,
  checkoutAmountMinor,
  checkoutLineMinor,
  loadFxRates,
  resolveCheckoutCurrency,
  storeCurrencyContextFrom,
  stripeCurrency,
} from './currency'
import { ensureCheckoutDomain } from './payment-method-domains'
import {
  SELLER_STRIPE_TAX_NOT_SET_UP_MESSAGE,
  sellerStripeTaxActive,
} from './seller-stripe-account'
import { tellCheckoutTaxRefusal } from './checkout-tax-refusal'

/**
 * Commerce Starter checkout (AGL-90): a site visitor buys a product. The
 * price ALWAYS comes from the host's product doc (never the request), the
 * money goes to the host owner's Connect account (AGL-46 onboarding) as a
 * DESTINATION charge, and the webhook records the order under the host.
 * 501 without Stripe env.
 *
 * Two claims in this comment were stale and are corrected here (AGL-2295),
 * both in the direction that matters:
 *
 *  - The fee is NOT "2%". It is `resolveTransactionFeePct(org, productType)`
 *    — a per-plan, per-product-type ladder with per-org staff overrides,
 *    resolved per request. 2% was one cell of sixteen (Starter, physical)
 *    when this was written, and the ladder has moved since.
 *  - Selling is gated on `commerce`, not on `marketplaceSelling` (AGL-470).
 *    They are different entitlements on different plans: `marketplaceSelling`
 *    gates the marketplace, and reading this comment as current would gate a
 *    storefront on the wrong one.
 */
/**
 * The 403 body for a sale whose product type the shop's plan does not carry
 * (AGL-4158): names the cheapest plan that includes `feature`, read from
 * `PLAN_ENTITLEMENTS` through `planLabelGrantingFeature`, so it can never
 * name a plan pricing retired (AGL-4126).
 */
export function planRequiredMessage(
  subject: string,
  feature: 'storefrontSubscriptions' | 'giftCards',
): string {
  const planLabel = planLabelGrantingFeature(feature)
  return planLabel
    ? `${subject} require the ${planLabel} plan`
    : `${subject} require a paid add-on`
}

export const checkoutHandler: PluginApiHandler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }
  if (!process.env.STRIPE_SECRET_KEY) {
    return res
      .status(501)
      .json({ error: 'Purchases are not configured on this site.' })
  }
  const body =
    typeof req.body === 'string' ? JSON.parse(req.body) : (req.body ?? {})
  const hostId = String(body.hostId ?? '')
  const productId = String(body.productId ?? '')
  const variantId = String(body.variantId ?? '')
  const quantity = Math.max(
    1,
    Math.min(CommerceModel.CART_MAX_QUANTITY, Math.round(Number(body.quantity ?? 1))),
  )
  // The day the buyer chose to use a check-in item (AGL-4043); checked below
  // against the product and the store's calendar.
  const useDayKey = typeof body.useDayKey === 'string' ? body.useDayKey.trim() : ''
  // The add-ons chosen on the product's page (AGL-4100), ids only: priced
  // below from the product, never from the request.
  const requestedModifiers = CommerceModel.modifierSelectionFrom(body.modifiers)
  // Records other plugins keep about the line (AGL-4289): a shopper's design.
  // Asked of their owners below; a request naming one we cannot keep is refused.
  const requestedExtensions = CommerceModel.lineExtensionsFrom(body.extensions)
  if (CommerceModel.requestNamesLineExtensions(body.extensions) && requestedExtensions.length === 0) {
    return res.status(400).json({ error: LINE_EXTENSION_REFUSED_MESSAGE })
  }
  const couponCode = String(body.couponCode ?? '')
    .trim()
    .toUpperCase()
    .slice(0, 40)
  // Buyer-chosen billing (AGL-545): a request, never an instruction —
  // the session mode re-resolves from the product doc below.
  const billingRaw = String(body.billing ?? '')
  const billing: CommerceModel.CheckoutBillingChoice | undefined =
    billingRaw === 'once' || billingRaw === 'subscribe' ? billingRaw : undefined
  // One buy-now attempt, minted by the product page (AGL-1697). Node
  // lowercases incoming headers, but read both spellings — the plugin API
  // request type makes no promise about casing.
  const idempotencyKey = String(
    req.headers['idempotency-key'] ?? req.headers['Idempotency-Key'] ?? '',
  ).trim().slice(0, 200)
  if (!hostId || !productId) {
    return res.status(400).json({ error: 'Missing hostId or productId' })
  }

  let claim: AttemptClaim | null = null
  /**
   * The coupon redemption slot this attempt reserved (AGL-2453), hoisted so
   * every refusal below the claim — and the catch — can hand it back. A throw
   * after the hold is placed is exactly the case where a slot would otherwise
   * sit invisibly against the merchant's cap until the TTL lapsed.
   */
  let couponSlot: PromotionSlotHold | null = null
  let couponHoldKey = ''
  const releaseCouponSlot = async (): Promise<void> => {
    const slot = couponSlot
    couponSlot = null
    couponHoldKey = ''
    if (slot) await slot.release()
  }
  /**
   * The units this attempt reserved (AGL-2356), hoisted for the same reason the
   * coupon slot is: every refusal below the claim — and the catch — has to hand
   * them back, or an abandoned request stands on a merchant's last unit until
   * the TTL lapses.
   */
  let stockHold: { holdKey: string; release: () => Promise<void> } | null = null
  let heldStockKey = ''
  const releaseStock = async (): Promise<void> => {
    const held = stockHold
    stockHold = null
    heldStockKey = ''
    if (held) await held.release()
  }
  try {
    const firestore = firebaseAdmin.app().firestore()
    const hostRef = firestore.collection('hosts').doc(hostId)
    const [hostSnapshot, productSnapshot] = await Promise.all([
      hostRef.get(),
      hostRef.collection('products').doc(productId).get(),
    ])
    if (!hostSnapshot.exists) {
      return res.status(404).json({ error: 'Unknown site' })
    }
    const product = productSnapshot.data() as any
    if (!product || product.deletedAt) {
      return res.status(404).json({ error: 'Unknown product' })
    }
    // Variant pricing (AGL-292): the buyer's selection maps to a variant;
    // absent variantId keeps the legacy default-variant behavior.
    const lifted = CommerceModel.liftLegacyProduct(product)
    // For sale online at all (AGL-4060): live, ACTIVE and sold online, the
    // one check the cart's checkout makes of every line. A draft or archived
    // product has no page, so Buy now answers it the 404 the product page
    // does; a product sold in person only is bought at the register, the
    // kiosk or the POS apps, never here. Asked of the LIFTED product, as the
    // cart asks it, so a legacy document with no status still sells.
    if (!CommerceModel.productListedOnline(lifted)) {
      return res.status(404).json({ error: 'Unknown product' })
    }
    // The store has paused online orders: the page still shows the product,
    // but Buy now takes nothing. Asked before anything is held.
    if (await storeOnlineOrdersPaused(hostRef)) {
      return res.status(409).json(CommerceModel.ONLINE_ORDERS_PAUSED_BODY)
    }
    const variant = variantId
      ? lifted.variants.find((item) => item.id === variantId)
      : lifted.variants[0]
    if (!variant) return res.status(404).json({ error: 'Unknown variant' })
    const priceUsd = Number(variant.priceUsd ?? 0)
    if (!(priceUsd > 0) || priceUsd > CommerceModel.COMMERCE_MAX_PRICE_USD) {
      return res.status(400).json({ error: 'Product is not purchasable' })
    }
    // Add-ons (AGL-4100): the groups the website shows, each required one
    // answered, priced on the variant sold. Refused before anything is held.
    const chosenModifiers = CommerceModel.resolveWebsiteLineModifiers(lifted, requestedModifiers, variant.id)
    if (!chosenModifiers.ok) {
      return res.status(400).json({ error: chosenModifiers.error })
    }
    // Carried to the webhook as ids so the order line names them; a payment
    // processor holds 500 characters a value, which only a pathological
    // number of choices on one item could pass. The cart has no such limit.
    const modifiersMetadata = CommerceModel.encodeModifierSelection(
      CommerceModel.modifierSelectionOf(chosenModifiers.modifiers),
    )
    if (modifiersMetadata.length > 500) {
      return res.status(400).json({
        error: 'This item has too many choices to buy on its own. Add it to your cart instead.',
      })
    }
    const lineLabel = CommerceModel.lineLabelWithModifiers(
      Object.keys(variant.options ?? {}).length
        ? Object.values(variant.options ?? {}).join(' / ')
        : undefined,
      chosenModifiers.modifiers,
    )
    // Inventory (AGL-281): variant-aware, honoring the product's oversell
    // policy (backorder products keep selling at zero). Enforced here (the
    // block's display is cosmetic) and decremented by the webhook.
    //
    // DELIBERATELY UNCHANGED for subscription sessions. For a PHYSICAL
    // subscription the gate is honest again since AGL-1750: every paid cycle
    // mints an order and decrements the variant (the webhook's invoice
    // branch), so the number this checks now moves as boxes ship. For a
    // digital or service subscription nothing decrements, and the console
    // withdraws the field there (`stockTrackingApplies`, AGL-1744) rather
    // than skipping this gate — it is the one shared by every purchase path,
    // and skipping it for subscription mode would silently RESUME selling
    // for any merchant who set 0 to stop new subscribers.
    if (!CommerceModel.canPurchase(lifted, variant.id, quantity)) {
      return res.status(409).json({ error: 'Sold out' })
    }

    // Seller resolution rides the owning org (AGL-238): plan gate from
    // the org doc, Stripe account from the owner's marketplace profile.
    const ownerOrg = await getOrgForHost(hostId)
    // A use day (AGL-4043): only on an item that asks for one, and a day
    // that has not passed on the store's calendar. Refused before anything
    // is held, so a wrong day costs the buyer nothing.
    if (useDayKey) {
      if (!CommerceModel.productAsksUseDate(lifted, variant.id)) {
        return res.status(400).json({ error: 'This item has no day to choose.' })
      }
      const storeDay = await readStoreDay(hostRef, {
        org: (ownerOrg?.org ?? null) as Record<string, unknown> | null,
        host: (hostSnapshot.data() ?? null) as Record<string, unknown> | null,
      })
      const problem = CommerceModel.checkInUseDayProblem(useDayKey, storeDay.todayKey)
      if (problem) return res.status(400).json({ error: problem })
    }
    const ownerId = ownerOrg?.org?.ownerUid
    if (!ownerId) {
      return res.status(409).json({ error: 'This site cannot sell yet' })
    }
    const ownerProfile = await firestore
      .collection('profiles')
      .doc(String(ownerId))
      .get()
    // Storefront selling is the `commerce` entitlement (Starter+) — not
    // `marketplaceSelling`, which gates the marketplace marketplace (AGL-470).
    if (!Aglyn.checkEntitlement(ownerOrg.org as any, 'commerce')) {
      return res.status(403).json({ error: 'Selling is not enabled' })
    }
    // Session mode (AGL-545): 'subscribe' only takes effect on
    // subscriptionOptional products, 'once' never applies to
    // subscription-only products, and price/interval always come from
    // the product doc — never the request.
    const isSubscription =
      CommerceModel.resolveCheckoutBillingMode(lifted, billing) ===
      'subscription'
    // The line's records answer for this product on this site (AGL-4289), and
    // a subscription — billed again without the shopper — carries none.
    if (requestedExtensions.length) {
      if (isSubscription) {
        return res.status(400).json({ error: 'Add this item to your cart to buy it with your design.' })
      }
      const details = await resolveLineExtensions(hostId, {
        productId,
        ...(variantId ? { variantId } : {}),
        extensions: requestedExtensions,
      })
      if (!details) return res.status(400).json({ error: LINE_EXTENSION_REFUSED_MESSAGE })
    }
    const extensionsMetadata = CommerceModel.encodeLineExtensions(requestedExtensions)
    // Tiered product types (AGL-470): recurring subscriptions and gift
    // cards are plan entitlements (Pro and up since pricing v4, AGL-4126),
    // checked per sale — the product doc
    // alone must not unlock them. Gated whenever the session ends up in
    // subscription mode (a subscriptionOptional one-time sale is a plain
    // order, so it rides the base `commerce` entitlement).
    if (
      isSubscription &&
      !Aglyn.checkEntitlement(ownerOrg.org as any, 'storefrontSubscriptions')
    ) {
      return res.status(403).json({
        error: planRequiredMessage('Subscription products', 'storefrontSubscriptions'),
      })
    }
    // CARD READER HARDWARE ON THE PLATFORM'S OWN STORE (AGL-4038), as the
    // cart reads it: the terms of sale and business use ticked, the online
    // order limits held, never by subscription, taxed as goods, and the
    // acceptance carried for the order. Before anything is held or claimed.
    const hardware = sellerStoreHardwareCheckout({
      hostId,
      orgId: String(ownerOrg?.org?.id ?? ownerOrg?.orgId ?? ''),
      lines: [{ productId: String(productId), quantity }],
      products: new Map([[String(productId), lifted]]),
      hardwareTerms: body.hardwareTerms,
      subscription: isSubscription,
    })
    if (hardware.refusal) {
      const { status: refusedStatus, ...refusal } = hardware.refusal
      return res.status(refusedStatus).json(refusal)
    }
    const hardwareParams: Record<string, string> = hardware.hardware
      ? {
          'line_items[0][price_data][product_data][tax_code]': POS_HARDWARE_TAX_CODE,
          ...Object.fromEntries(
            Object.entries(
              posHardwareTermsMetadata({
                ip: readClientIp(req.headers as never) ?? null,
                userAgent: String(req.headers?.['user-agent'] ?? '') || null,
              }),
            ).map(([key, value]) => [`metadata[${key}]`, value]),
          ),
        }
      : {}
    // ALREADY SUBSCRIBED? (AGL-1849)
    //
    // The idempotency key closes the RETRY shape: one attempt, one key, one
    // subscription. What it cannot close is a deliberate second submit under a
    // fresh key — `product-detail.tsx` mints a new UUID on every variant /
    // quantity / billing change — which is two RECURRING charges on one card
    // for one product, billed forever until someone notices.
    //
    // The issue filed this as impossible: the storefront buy-now path is
    // anonymous, so there is no buyer to ask about. That was half right. The
    // path admits anonymous buyers, but it is not ONLY anonymous — a signed-in
    // site member's `aglyn_member_{hostId}` cookie is already on this request
    // (same-origin `fetch` sends it, and `PluginApiRequest` exposes
    // `cookies`), and the handler simply never read it. So the guard covers
    // the case it can actually identify and, deliberately, no more.
    //
    // WHAT THIS DOES NOT COVER, stated rather than implied: a logged-out buyer
    // who types any email at Stripe. There is no identity for them before the
    // hosted page, and inventing one — forcing sign-in to buy — is a UX change
    // that belongs to a product decision, not to a duplicate guard. The
    // honest scope is "a member cannot silently double-subscribe", not "nobody
    // can".
    //
    // Live-status, NOT existence. A member who cancelled must be able to
    // re-subscribe; refusing on "a subscription row exists" would lock a
    // returning customer out of paying us, which is the AGL-1715 lesson
    // restated on the tenant side. `isTenantSubscriptionLive` is the shared
    // tenant predicate, the same one `gate.ts` grants content access with.
    if (isSubscription) {
      const session = await readActiveMemberSession(req, hostId)
      const memberEmail =
        session.status === 'active'
          ? String(session.member.get('email') ?? '')
          : ''
      if (memberEmail) {
        // Scoped by email because that is the join `billing-webhook.ts` writes
        // — `customerEmail` comes off Stripe's `customer_details` — and it is
        // the same key `gate.ts` reads. The 10-doc cap matches gate.ts too: a
        // member with more than ten subscriptions to ONE host is not the
        // shape this refuses, and an unbounded scan on a checkout path is a
        // cost with no matching benefit.
        const existing = await hostRef
          .collection('subscriptions')
          .where('customerEmail', '==', memberEmail)
          .limit(10)
          .get()
        const alreadySubscribed = existing.docs.some(
          (docSnapshot) =>
            docSnapshot.get('productId') === productId &&
            CommerceModel.isTenantSubscriptionLive(docSnapshot.get('status')),
        )
        if (alreadySubscribed) {
          // Above the claim, so the key is never burned: this is a
          // deterministic refusal the buyer resolves by cancelling first, and
          // a retry must get the same answer rather than a stale replay.
          return res.status(409).json({
            error:
              'You already have an active subscription to this product — ' +
              'manage it from your account.',
            code: 'already_subscribed',
          })
        }
      }
    }
    if (
      product.giftCard &&
      !Aglyn.checkEntitlement(ownerOrg.org as any, 'giftCards')
    ) {
      return res.status(403).json({
        error: planRequiredMessage('Gift cards', 'giftCards'),
      })
    }
    // A gift card is issued only by the cart's completion (AGL-3363): the
    // buy-now order branch mints no code, so a buy-now of one took the money
    // and delivered nothing — and bypassed the cart's cash-out ceilings.
    if (product.giftCard) {
      return res.status(409).json({
        error: 'Add this gift card to your cart to buy it.',
        code: 'gift_card_needs_cart',
      })
    }
    const accountId = ownerProfile.get('stripeAccountId')
    if (
      !merchantAccountIsReady(
        {
          accountId,
          chargesEnabled: ownerProfile.get('stripeChargesEnabled'),
          accountLivemode: ownerProfile.get('stripeAccountLivemode'),
        },
        { subject: `checkout host ${hostId}` },
      )
    ) {
      return res
        .status(409)
        .json({ error: 'This site has not enabled payments yet' })
    }
    // WHO SELLS (direct charges). A seller on their own full Stripe account
    // is the merchant of record: the session is created ON that account and
    // Aglyn keeps its take as an application fee. Express accounts from
    // before the switch stay destination charges, and so does Aglyn's own
    // card-reader hardware, which Aglyn sells and taxes itself.
    const chargeModel = hardware.hardware
      ? 'destination'
      : saleChargeModel(ownerProfile.get('stripeChargeModel'))
    const direct = chargeModel === 'direct'
    const sellerAccountHeader = connectedAccountHeader(chargeModel, accountId)

    // The list price per unit, before any coupon (AGL-1711). This is what the
    // order's line-item snapshot records, and it is carried in the session
    // metadata so the webhook never has to re-price from the product doc.
    // The add-ons are part of it (AGL-4100): what one configured unit costs.
    const listUnitAmountCents = Math.round(priceUsd * 100) + chosenModifiers.extraCents
    /**
     * The currency the shopper is charged in (AGL-4248). Buy-now prices and
     * checks everything below in the store currency as before; the amounts
     * handed to Stripe are scaled by the one ratio between the line's price
     * there and here, so a fixed price, a discount and the tax line all keep
     * their proportions. A direct sale only; a gift card's balance stays in
     * the store currency.
     *
     * A subscription is sold in the shopper's currency too, the way Shopify
     * does it (AGL-4257): its Stripe price is minted in that currency at the
     * day's rate, so every renewal charges the same amount at the rate of the
     * first order. The rate rides the subscription's own metadata, where the
     * renewal webhook reads it to record each cycle's store-currency figures.
     */
    let checkoutCurrency: CheckoutCurrency | undefined
    if (body.currency && direct && !product.giftCard) {
      const currencyStore = await hostRef.collection('settings').doc('store').get()
      const resolved = resolveCheckoutCurrency(
        storeCurrencyContextFrom(currencyStore.data(), await loadFxRates()),
        body.currency,
      )
      if (resolved.foreign) checkoutCurrency = resolved
    }
    const chargeCurrency = checkoutCurrency ? stripeCurrency(checkoutCurrency) : 'usd'
    const chargeListUnit = checkoutCurrency
      ? checkoutLineMinor(checkoutCurrency, lifted, variant, chosenModifiers.modifiers)
      : listUnitAmountCents
    /** A store-currency amount of this sale in the charge currency. */
    const inCharge = (cents: number): number =>
      checkoutCurrency ? Math.round((cents * chargeListUnit) / Math.max(1, listUnitAmountCents)) : cents
    let amountCents = listUnitAmountCents * quantity
    // THE DISCOUNTS HUB, ON THIS PATH TOO.
    //
    // `hosts/{hostId}/discounts` had exactly one reader — `cart-checkout.ts` —
    // so a code from the Discounts card worked in the cart and was rejected as
    // invalid on Buy now. Same goods, same code, two prices depending on which
    // button the shopper pressed, which is the disagreement AGL-1953 already
    // closed for TAX on these same two paths.
    //
    // Resolved through the SAME `resolveDiscount` the cart uses, so one code
    // cannot mean two amounts. The legacy AGL-96 coupons below stay as the
    // fallback for a code the hub does not know, exactly as the cart orders
    // them.
    //
    // Applied by reducing the AMOUNT rather than by minting a session-level
    // Stripe coupon, which is how this path already applies its legacy coupon.
    // That difference is load-bearing: buy-now carries its manual tax as a
    // real `line_items[1]` product line, and a session coupon spreads across
    // every line — so minting one here would discount the tax line too.
    const buyNowDiscountLines = [
      { productId, amountCents: listUnitAmountCents * quantity },
    ]
    const hubDiscounts = await hostRef.collection('discounts').limit(100).get()
    const resolvedDiscount = CommerceModel.resolveDiscount(
      hubDiscounts.docs.map((docSnapshot) => ({
        ...(docSnapshot.data() as CommerceModel.HostDiscount),
        $id: docSnapshot.id,
      })),
      {
        ...(couponCode ? { code: couponCode } : {}),
        subtotalCents: listUnitAmountCents * quantity,
        productIds: [productId],
        lines: buyNowDiscountLines,
      },
    )
    if (resolvedDiscount?.codeProblem) {
      return res.status(400).json({ error: resolvedDiscount.codeProblem })
    }
    let appliedDiscountId = ''
    if (resolvedDiscount && resolvedDiscount.benefit.kind !== 'none') {
      // Stripe's charge minimum is 50c — never discount below it, the same
      // floor the legacy coupon path applies.
      amountCents = Math.max(50, amountCents - resolvedDiscount.discountCents)
      appliedDiscountId = resolvedDiscount.discountId
    }
    // Coupons (AGL-96): host-defined percent-off codes; invalid codes are
    // a visible 400, never a silent full-price charge. Only consulted when the
    // hub did not already answer for this code.
    let appliedCoupon = ''
    if (couponCode && !resolvedDiscount) {
      const couponSnapshot = await hostRef
        .collection('coupons')
        .doc(couponCode)
        .get()
      const coupon = couponSnapshot.data() as any
      const percentOff = Number(coupon?.percentOff ?? 0)
      const expired =
        coupon?.expiresAtMs != null && Number(coupon.expiresAtMs) < Date.now()
      // A PRE-FILTER, no longer the enforcement (AGL-2453). It answers early so
      // an obviously spent code 400s before a claim is minted, and it counts
      // live holds so it agrees with the transaction below — the authority is
      // `holdPromotionSlot`, which re-asks this same question inside the write.
      const exhausted = CommerceModel.promotionExhausted(coupon, Date.now())
      if (
        !coupon ||
        coupon.enabled === false ||
        expired ||
        !(percentOff > 0 && percentOff <= 100)
      ) {
        return res.status(400).json({ error: 'Invalid or expired coupon' })
      }
      // Named separately from the invalid-code refusal (AGL-2453), and in the
      // same words the transaction below uses. "Invalid or expired" is wrong
      // about a code that is perfectly valid and simply spent — and once a live
      // hold can produce this answer, a shopper told their code is invalid
      // would stop trying rather than retry a moment later.
      if (exhausted) {
        return res
          .status(400)
          .json({ error: CommerceModel.PROMOTION_EXHAUSTED_MESSAGE })
      }
      // Stripe's charge minimum is 50¢ — never discount below it. The
      // percentage comes off the ORDER total, matching `cart-checkout.ts`'s
      // `Math.round(itemsCents * percentOff / 100)`, so the same code takes
      // the same money whichever button the shopper pressed. What the SESSION
      // is built from this figure is where the two used to diverge — see the
      // line-item construction below (AGL-2159).
      amountCents = Math.max(
        50,
        Math.round((amountCents * (100 - percentOff)) / 100),
      )
      appliedCoupon = couponCode
    }
    // The platform fee is NOT computed here (AGL-2152): Stripe's processing
    // cost is charged on the whole card total, so the fee cannot be known
    // until the manual tax and the shipping options are resolved below. The
    // per-plan ladder (AGL-284, AGL-278) is read inside the two resolvers
    // called after the shipping plan — `resolveTransactionFeeCents` for a
    // one-time sale and `resolveSubscriptionFeePercent` for a subscription.
    // The site's own page, never a header's say-so (AGL-3363): a caller
    // writes `Referer` and `Host`, and this URL is where Stripe sends the
    // payer — and what the receipt's download links are built from.
    const backUrl = siteReturnUrl({
      candidates: [String(req.headers.referer ?? ''), `https://${req.headers.host}`],
      site: hostSnapshot.data?.() as SiteReturnHost | undefined,
      requestHost: String(req.headers.host ?? ''),
    })
    const separator = backUrl.includes('?') ? '&' : '?'

    // Taxes (AGL-285): Stripe Tax when the host opted in; manual mode
    // taxes by store origin here (destination-based arrives with our own
    // checkout, AGL-296). Exempt products skip both.
    const storeSettings = await hostRef
      .collection('settings')
      .doc('store')
      .get()
    const taxSettings = (storeSettings.get('tax') ?? {}) as CommerceModel.TaxSettings
    // PICKUP OR THE STORE'S OWN DELIVERY (AGL-3624), for a one-time physical
    // sale, decided from the store's settings exactly as the cart decides it.
    // Above the claim, so a refusal keeps the key. See `local-fulfillment.ts`.
    const localRequest = readLocalFulfillmentRequest(body.fulfillment)
    const localPlan =
      localRequest && (lifted.type ?? 'physical') === 'physical' && !isSubscription
        ? await planLocalFulfillment({
            hostId,
            request: localRequest,
            itemsCents: listUnitAmountCents * quantity,
            hasPhysicalLine: true,
            store: await readLocalFulfillmentStore({
              hostRef,
              storeSettings: (storeSettings.data?.() ?? null) as Record<string, unknown> | null,
              org: ownerOrg.org as { timeZone?: string },
              host: (hostSnapshot.data?.() ?? null) as { timeZone?: string } | null,
            }),
          })
        : ({ kind: 'shipping' } as const)
    if (localPlan.kind === 'refusal') {
      return res.status(localPlan.status).json({
        error: localPlan.error,
        ...(localPlan.changed ? { fulfillmentChanged: localPlan.changed } : {}),
      })
    }
    // AGL-1999: an unset tax mode is NOT a decision, and it must not sell.
    // `mode` was `undefined` for every store whose owner never opened the
    // Taxes card — the default state of every new storefront — and each
    // branch below tested for a specific string, so no branch was taken, no
    // tax was computed, and the shopper was charged an untaxed total. See
    // `commerce-tax-decision.ts` for why refusing beats defaulting to either
    // mode. `mode: 'none'` is the explicit opt-out and passes straight
    // through.
    const taxDecision = CommerceModel.storefrontTaxDecision({
      settings: taxSettings,
      taxExempt: lifted.taxExempt,
    })
    if (taxDecision.kind === 'undecided') {
      // Above the attempt claim, like every other deterministic refusal on
      // this path — there is no claim to release yet. The owner is told once
      // (AGL-4245), not the shopper alone.
      tellCheckoutTaxRefusal(hostId, 'tax-undecided')
      return res
        .status(409)
        .json({ error: CommerceModel.STOREFRONT_TAX_UNDECIDED_MESSAGE })
    }
    const taxMisconfigured =
      CommerceModel.storefrontTaxMisconfiguration(taxSettings)
    if (taxMisconfigured) {
      // AGL-2145: the merchant DECIDED to collect and the sale would have
      // charged zero anyway — an unfinished settings card, not a
      // jurisdiction miss. Refused in the same words and the same place as
      // the undecided case above.
      return res.status(409).json({ error: taxMisconfigured })
    }
    const useStripeTax = taxDecision.kind === 'stripe-automatic'
    // A direct-charge store's Stripe Tax runs on ITS account, against its
    // registrations, and Stripe refuses the session where it is not set up.
    if (
      direct &&
      useStripeTax &&
      !(await sellerStripeTaxActive(String(accountId)))
    ) {
      tellCheckoutTaxRefusal(hostId, 'stripe-tax-not-active')
      return res.status(409).json({ error: SELLER_STRIPE_TAX_NOT_SET_UP_MESSAGE })
    }
    let taxCents = 0
    let taxLabel = ''
    let taxPct = 0
    if (taxSettings.mode === 'manual' && !lifted.taxExempt) {
      const rate = CommerceModel.resolveTaxRate(taxSettings, taxSettings.origin ?? {})
      if (rate && !taxSettings.pricesIncludeTax) {
        taxCents = CommerceModel.computeTaxCents(amountCents, rate.pct)
        taxLabel = rate.label || `Tax (${rate.pct}%)`
        taxPct = rate.pct
      }
    }
    // The merchant's own tax service, where they connected one (AGL-3631),
    // for a one-time sale. Taxed at the store's address, like the rate above:
    // the shopper's address arrives inside Stripe Checkout, after this
    // session exists. A subscription keeps the store's recurring rate — a
    // quote taken today does not price next month's renewal. When the service
    // does not answer, the rate above stands and the order says so.
    const engineTax =
      taxSettings.mode === 'manual' && !lifted.taxExempt && !isSubscription
        ? await quoteSaleTaxWithEngine({
            hostId,
            settings: taxSettings,
            channel: 'online',
            lines: [
              {
                id: '0',
                productId,
                ...(variantId ? { variantId } : {}),
                description: String(lifted.name ?? ''),
                quantity,
                amountCents,
              },
            ],
          })
        : { quote: null, stamp: null }
    if (engineTax.quote) {
      taxCents = engineTax.quote.taxCents
      taxLabel = 'Sales tax'
    }

    // Recurring manual tax (AGL-1751). The manual tax cannot ride the
    // `line_items[1]` product line on a SUBSCRIPTION session: a non-recurring
    // price in `mode: subscription` is a one-time item, and Stripe bills
    // one-time items on the FIRST invoice only — so the merchant's tax was
    // collected once and then, on every renewal the buyer had been shown a
    // taxed price for, never again. A Stripe Tax Rate attached to the
    // subscription line recurs: Checkout carries `line_items[][tax_rates]`
    // onto the subscription item, every invoice applies it, and the figure
    // lands where the records already look — the session's
    // `total_details.amount_tax` for the sale (AGL-1732) and the invoice's
    // own tax fields for each renewal (AGL-1743). No webhook change.
    //
    // The rate is created on the PLATFORM account — no Stripe-Account header,
    // matching the session call below — because that is where the
    // subscription lives (destination transfer); a connected-account rate id
    // would not resolve. Tax rates are immutable, so one is minted per
    // (percentage, label) and cached under the host; a merchant editing their
    // zone rate misses the cache and mints a fresh object, while the old one
    // stays behind on the subscriptions that already carry it, exactly as it
    // should.
    //
    // A creation failure is a VISIBLE 502, never a fallback: the one-time
    // line is this very bug, and a session with no tax at all would
    // under-collect every invoice silently.
    // Point of no return (AGL-1697): everything past here creates Stripe
    // objects — possibly a Tax Rate, then the session. Server-side a retry
    // looked free, but for `mode: subscription` two completed sessions are
    // two RECURRING subscriptions for the same member and product. The
    // shipping refusals BELOW this line release the claim: they are
    // deterministic asks the shopper answers and retries under the same key,
    // and the released key re-derives the same digests so Stripe replays the
    // tax rate rather than minting a twin (AGL-1714's rule).
    const claimed = await claimAttempt(firestore, {
      kind: 'commerce-checkout',
      scopeId: hostId,
      orgId: String(ownerOrg?.org?.id ?? ''),
      key: idempotencyKey,
      busyMessage: 'This checkout is already being processed',
    })
    if ('replay' in claimed) {
      return res.status(claimed.replay.status).json(claimed.replay.body)
    }
    claim = claimed.claim
    // Derived per OBJECT, never the raw digest (AGL-1714): Stripe
    // parameter-compares a repeated key account-wide, so one digest sent to
    // `/v1/tax_rates` and then `checkout/sessions` would error the second.
    const stripeKeyHeader = (object: string): Record<string, string> => {
      const derived = deriveStripeObjectKey(claimed.claim.stripeKey, object)
      return derived ? { 'Idempotency-Key': derived } : {}
    }

    // THE UNITS ARE RESERVED HERE (AGL-2356), not merely read above.
    //
    // The `canPurchase` gate at the top of this handler is a plain `.get()`
    // compared against a number, and the webhook decremented minutes later
    // without ever re-asking. Nothing was written, so there was no document to
    // contend on: every shopper who reached this line while the shelf held one
    // unit passed it, and they all paid. This is the write that makes them
    // serialise — see `model/commerce-stock-holds.ts` for why the shelf count
    // itself deliberately does not move.
    //
    // FIRST among the holds, before the coupon slot below: stock is the
    // likeliest refusal on this path, and reserving a promotion slot for a
    // basket the store cannot fill is a slot held against the merchant's cap
    // for nothing.
    {
      const held = await holdStock({
        firestore,
        hostRef,
        holdKey: stockHoldKey(claimed.claim.stripeKey),
        // Empty when there is nothing to reserve ON — an untracked variant or
        // a `backorder` product, whose merchant chose to sell past zero. See
        // the note in `cart-checkout.ts`: the unlimited case stays off the
        // write path entirely, and `holdStock` opens no transaction for it.
        lines: CommerceModel.stockIsReservable(lifted, variant.id, Date.now())
          ? [{ productId, variantId: variant.id, quantity }]
          : [],
        label: `buy-now ${hostId}/${productId}`,
        // At the pickup location, or the one deliveries leave from (AGL-3624).
        locationId: localFulfillmentLocationId(localPlan),
      })
      if (!held.ok) {
        // Nothing has been minted yet, so the key goes back and the same
        // button works when the units return (AGL-1697). `sold-out` is named
        // separately from an empty shelf: the merchant HAS stock and someone
        // else is in checkout with it, and a shopper told "sold out" leaves
        // while a shopper told to wait a few minutes comes back.
        await releaseStock()
        await claim.release()
        return res.status(409).json({
          error:
            held.reason === 'sold-out-at-location'
              ? localStockRefusalMessage(localPlan, String(lifted.name ?? ''))
              : held.reason === 'sold-out'
              ? CommerceModel.STOCK_HELD_MESSAGE
              : 'Sold out',
        })
      }
      if (held.holdKey) {
        stockHold = held
        heldStockKey = held.holdKey
      }
    }

    // THE COUPON SLOT IS RESERVED HERE (AGL-2453), not merely read above.
    //
    // The check at the top of this handler was a comparison against a plain
    // `.get()`, and the webhook incremented `redemptions` minutes later without
    // re-asking — so a cap of one admitted every shopper who reached checkout
    // before the first of them paid. Placed BELOW the claim because the hold is
    // keyed by the attempt: a retry of one attempt must re-claim its own slot
    // rather than be refused by it.
    //
    // Buy-now runs no automatic-discount path — `resolveDiscount` is the cart's
    // — so the typed coupon is the only counter this handler can burn.
    if (appliedCoupon || appliedDiscountId) {
      const slot = await holdPromotionSlot({
        firestore,
        // The hub discount and the legacy coupon are two counters and only one
        // of them can be in play — the hub answers first and the legacy block
        // is skipped when it did.
        ref: appliedDiscountId
          ? hostRef.collection('discounts').doc(appliedDiscountId)
          : hostRef.collection('coupons').doc(appliedCoupon),
        holdKey: promotionHoldKey(claimed.claim.stripeKey),
        label: appliedDiscountId
          ? `discount ${appliedDiscountId}`
          : `coupon ${appliedCoupon}`,
      })
      if (!slot.ok) {
        // Nothing has been minted yet, so this is retryable and the key goes
        // back (AGL-1697). Exhaustion is named; anything else reads as the
        // same invalid-code refusal the pre-filter above would have given.
        await releaseCouponSlot()
        await releaseStock()
        await claim.release()
        return res.status(400).json({
          error:
            slot.reason === 'exhausted'
              ? CommerceModel.PROMOTION_EXHAUSTED_MESSAGE
              : 'Invalid or expired coupon',
        })
      }
      if (slot.holdKey) {
        couponSlot = slot
        couponHoldKey = slot.holdKey
      }
    }

    // Minting and caching now live in `manual-tax-rate.ts` (AGL-1953), which
    // the cart path needs too — two copies of a money-shaped cache is how two
    // paths quietly diverge. Behaviour here is unchanged.
    let recurringTaxRateId = ''
    if (isSubscription && taxCents > 0) {
      recurringTaxRateId =
        (await resolveManualTaxRateId({
          hostRef,
          taxPct,
          taxLabel,
          headers: stripeKeyHeader('tax-rate'),
          ...(direct ? { stripeAccount: String(accountId) } : {}),
        })) ?? ''
      if (!recurringTaxRateId) {
        // Nothing was sold — hand the key back so the same button works
        // once Stripe does (AGL-1697).
        await releaseCouponSlot()
        await releaseStock()
        await claim.release()
        return res.status(502).json({ error: 'Checkout failed' })
      }
    }

    // Shipping (AGL-1720), from the same settings document tax was just read
    // from. Buy-now declared neither `shipping_address_collection` nor
    // `shipping_options`, so a merchant who configured zones and rates in the
    // console collected them on cart orders (AGL-1707) and nothing at all on
    // buy-now — same merchant, same product, two totals depending on which
    // button the shopper pressed.
    //
    // CONDITIONAL, unlike the cart's, on two things the cart cannot know:
    //
    //   - PHYSICAL PRODUCTS ONLY. This is the PDP path for one product, and it
    //     sells digital downloads and services too. Asking a shopper buying a
    //     PDF for a shipping address, then charging them to ship it, would be
    //     a worse bug than the one being fixed. A missing `type` reads as
    //     physical, exactly as the fee ladder above already reads it —
    //     `liftLegacyProduct` only defaults the field on docs it synthesizes
    //     variants for, so a part-migrated doc can reach here without one, and
    //     the two reads must not disagree about what that doc is.
    //   - ONE-TIME SALES ONLY. Originally because the webhook's
    //     `commerce-subscription` branch never touched `total_details`, so
    //     shipping charged there would have been real money recorded NOWHERE.
    //     Both halves of that are now closed: AGL-1732 decomposed the initial
    //     charge onto the subscription document, `amount_shipping` included,
    //     and AGL-1743 records every renewal invoice — `shipping_cost` read
    //     the same way — so a recurring shipping charge would now land.
    //
    //     What remains is the PRODUCT question, and only it: a rate editor
    //     written for one-time orders never asks the merchant whether a rate
    //     should be re-charged every cycle, and Stripe bills a subscription's
    //     one-time line items on the FIRST invoice only, so a shipping rate
    //     added as a session line item would be charged once and then silently
    //     stop. Answering that is AGL-1720's revisit, not wiring.
    //
    // Weight is per unit TIMES the quantity bought. `weightGrams` alone would
    // quote the lightest tier on a multi-unit order — the same under-collection
    // this issue is about, and adjacent to the hardcoded `quantity: 1` that
    // AGL-1711 just removed from this function.
    //
    // The subtotal fed to the resolver is the PRE-discount list total, matching
    // the cart's, so "free over $50" means what the shopper saw it mean.
    //
    // WHICH DESTINATIONS the session may serve is decided with the rates and
    // not after them (AGL-1721): a session that declared every zone's rates
    // while accepting an address in any country let a shopper pick a domestic
    // rate for an international parcel, and Stripe re-checks nothing — a
    // `shipping_rate_data` carries no country. `planCheckoutShipping` pairs
    // the two lists, and refuses rather than guessing.
    const shippingSettings = storeSettings.get('shipping') as
      | CommerceModel.ShippingSettings
      | undefined
    const shipsPhysically =
      (lifted.type ?? 'physical') === 'physical' && !isSubscription
    // Live carrier rates (AGL-3612) are quoted here, before the session,
    // for the destination the shopper declared; see `carrier-shipping.ts`.
    const shippingPlan: CarrierShippingPlan =
      // Collected: nothing to price, no address (AGL-3624).
      localPlan.kind === 'pickup'
        ? { countries: [], options: [] }
        : // Driven by the store: its one fee, an address in its country only.
          localPlan.kind === 'local_delivery'
          ? { countries: [localPlan.country], options: [localPlan.option] }
          : shipsPhysically
      ? await planCheckoutShippingWithCarriers({
          hostId,
          settings: shippingSettings,
          cart: {
            subtotalCents: listUnitAmountCents * quantity,
            totalGrams:
              Math.max(0, Number(variant.weightGrams ?? 0)) * quantity,
            ...(quantity === 1 ? { parcel: CommerceModel.productParcelDimensions(lifted) } : {}),
            // A rate's own order-price bound in the shopper's currency is
            // judged against what they are charged there (AGL-4255).
            ...(checkoutCurrency
              ? { shopperSubtotal: { code: checkoutCurrency.code, minor: chargeListUnit * quantity } }
              : {}),
          },
          destination: {
            country: body.shippingCountry,
            postalCode: body.shippingPostalCode,
          },
        })
      : { countries: CommerceModel.CHECKOUT_SHIPPING_COUNTRIES, options: [] }
    // The unnamed `Local pickup` rate gives way to the store's pickup
    // locations, which the shopper chooses before checkout (AGL-3624).
    if (
      localPlan.kind === 'shipping' &&
      shippingSettings?.localPickup &&
      shippingPlan.options.some((option) => option.rateId === CommerceModel.LOCAL_PICKUP_RATE_ID)
    ) {
      const { pickupLocations } = await readLocalFulfillmentStore({
        hostRef,
        storeSettings: (storeSettings.data?.() ?? null) as Record<string, unknown> | null,
        host: null,
      })
      if (pickupLocations.length) {
        shippingPlan.options = shippingPlan.options.filter(
          (option) => option.rateId !== CommerceModel.LOCAL_PICKUP_RATE_ID,
        )
      }
    }
    if (shippingPlan.needsPostalCode) {
      await releaseCouponSlot()
      await releaseStock()
      await claim.release()
      return res.status(400).json({
        error: CARRIER_POSTAL_CODE_MESSAGE,
        needsShippingCountry: true,
        needsShippingPostalCode: true,
        shippingCountries: [...CommerceModel.checkoutShippingCountries(shippingSettings)],
      })
    }
    if (shippingPlan.refusal === 'destination-required') {
      // A deterministic ask the shopper answers and retries under the same
      // key — released, not burned (AGL-1697). The tax rate possibly minted
      // above replays from its cache (or its derived key) on the retry.
      await releaseCouponSlot()
      await releaseStock()
      await claim.release()
      return res.status(400).json({
        error: 'Choose where you’re shipping to.',
        needsShippingCountry: true,
        shippingCountries: [...CommerceModel.checkoutShippingCountries(shippingSettings)],
      })
    }
    if (shippingPlan.refusal === 'destination-unserved') {
      const declared = CommerceModel.normalizeCheckoutShippingCountry(
        body.shippingCountry,
      )
      await releaseCouponSlot()
      await releaseStock()
      await claim.release()
      return res.status(409).json({
        error: `This store does not ship to ${
          CommerceModel.CHECKOUT_SHIPPING_COUNTRY_NAMES[declared as string] ??
          'that country'
        }.`,
        needsShippingCountry: true,
        shippingCountries: [...CommerceModel.checkoutShippingCountries(shippingSettings)],
      })
    }
    // The merchant priced shipping and no rate of theirs reaches this cart
    // (AGL-2232). Released like every other deterministic refusal on this
    // path — the shopper can change the basket and retry under the same key.
    if (shippingPlan.refusal === 'cart-unpriceable') {
      await releaseCouponSlot()
      await releaseStock()
      await claim.release()
      return res
        .status(409)
        .json({ error: CommerceModel.CART_UNPRICEABLE_SHIPPING_MESSAGE })
    }

    // THE PLATFORM FEE (AGL-2152). Formerly `feePct` of the goods and nothing
    // else, which on a DESTINATION charge meant Aglyn paid Stripe 2.9% + 30¢
    // out of its own balance and — on every tier carrying
    // `transactionFeePhysicalPct: 0` — collected nothing back. The advertised
    // platform take is unchanged; the card cost is now passed through at cost
    // so the net per order is the take rather than the take minus Stripe's fee.
    //
    // The charge base is everything Stripe will run the card for: the goods
    // after the coupon, the manual tax line, and the DEAREST shipping option on
    // the session. The dearest, not the cheapest, because the shopper picks
    // after the session is created and `application_fee_amount` is a fixed
    // number Stripe will not let us revise — under-reaching would put the
    // difference back on Aglyn. A store on Stripe Tax is the one residual: its
    // tax is computed by Stripe after this point and cannot be seen from here.
    const shippingCeilingCents = shippingPlan.options.reduce(
      (most, option) => Math.max(most, Math.max(0, Number(option.amountCents ?? 0))),
      0,
    )
    // A SUBSCRIPTION carries the same pass-through AS A PERCENT (AGL-2655).
    // Stripe offers a Subscription no `application_fee_amount`, only
    // `application_fee_percent`, which cannot carry a fixed 30¢ as cents — so
    // the 30¢ is folded into the rate: `(rate × amount + fixed) ÷ amount`,
    // rounded UP to the two decimals the parameter allows, on top of the
    // plan's own percent. `resolveSubscriptionFeePercent` owns that
    // arithmetic and its rounding. Sized on the recurring goods alone: Stripe
    // applies the percent to the whole invoice, and the paid-invoice
    // correction (`chargeSubscriptionFeeOnItemsOnly`, AGL-2317) scales it
    // back to the items, so the goods are the base the recovery has to come
    // out at cost on.
    //
    // This branch never reaches `payment_intent_data[application_fee_amount]`
    // (the emission below is gated on `!isSubscription`); the percent goes
    // out on `subscription_data` further down, and `feeCents` here is what
    // that percent takes of the opening cycle's goods — the figure
    // `metadata[feeCents]` records as what Aglyn keeps.
    const subscriptionFeePercent = isSubscription
      ? Aglyn.resolveSubscriptionFeePercent(
          ownerOrg.org as any,
          lifted.type ?? 'physical',
          amountCents,
          { stripeTax: useStripeTax, direct },
        )
      : 0
    const feeCents = isSubscription
      ? subscriptionFeePercent > 0
        ? Math.max(
            1,
            Math.round((amountCents * subscriptionFeePercent) / 100),
          )
        : 0
      : Aglyn.resolveTransactionFeeCents(
          ownerOrg.org as any,
          lifted.type ?? 'physical',
          amountCents,
          amountCents + taxCents + shippingCeilingCents,
          { stripeTax: useStripeTax, direct },
        )

    // The unit price Stripe actually charges — the coupon is priced INTO it
    // rather than sent as a Stripe discount, which is why `amount_discount` is
    // 0 on every buy-now session and the discount has to ride the metadata
    // (AGL-1711). Hoisted so the Stripe param and the metadata cannot drift.
    // THE SESSION CHARGES `amountCents`, EXACTLY (AGL-2159).
    //
    // A Stripe line is `quantity` units at ONE integer `unit_amount`, so it can
    // only express totals divisible by `quantity` — and a percentage coupon
    // does not respect that. This used to be
    // `Math.round(amountCents / quantity)` multiplied back by `quantity`, which
    // missed `amountCents` by up to `quantity / 2` cents in either direction:
    // the shopper was charged something the storefront never quoted, and the
    // fee and the manual tax were computed on a base nothing collected.
    // Rounding UP was worse still — `discountCents` below is
    // `list - charged` under a `Math.max(0, …)`, so a charge that met or passed
    // the list price clamped it to ZERO and the order recorded no discount on a
    // sale the shopper had applied a coupon to. On a 99-unit order of a 50¢
    // item with 1% off that is not a cent of drift: the shopper paid the full
    // $49.50 and the promotion vanished from the merchant's own record.
    //
    // So when the total does not divide evenly, the line becomes ONE unit at
    // the exact total, with the count moved into the display name. The
    // shopper's real quantity was never carried by this field anyway —
    // `metadata[quantity]` is what `computeBuyNowOrder` builds the order's line
    // item from, and it is untouched — so nothing downstream can tell the
    // difference except that the arithmetic now closes.
    //
    // The even case (every sale with no coupon, and most with one) keeps the
    // per-unit shape byte for byte, so the ordinary Stripe checkout page is
    // unchanged.
    const evenUnitAmountCents = Math.floor(amountCents / quantity)
    const remainderCents = amountCents - evenUnitAmountCents * quantity
    const chargedQuantity = remainderCents === 0 ? quantity : 1
    const chargedUnitAmountCents =
      remainderCents === 0 ? evenUnitAmountCents : amountCents
    // The variant and its add-ons in the name (AGL-4100), as the order prints them.
    const chargedLineName = `${String(product.name ?? 'Product')}${
      lineLabel ? ` (${lineLabel})` : ''
    }${
      remainderCents === 0 ? '' : ` × ${quantity}`
    }`.slice(0, 120)
    // What was ACTUALLY discounted, now that the charge and `amountCents` are
    // the same number. `Math.max(0, …)` stays as a guard against a future floor
    // lifting the charge above list; it no longer erases a real discount,
    // because there is no longer a rounding that can push the charge past it.
    const discountCents = Math.max(
      0,
      listUnitAmountCents * quantity - amountCents,
    )

    // Subscriptions (AGL-303): recurring prices bill on the platform with
    // a destination transfer + percent fee; the webhook records the sub.
    // `isSubscription` resolved above (AGL-545).
    const params = new URLSearchParams({
      mode: isSubscription ? 'subscription' : 'payment',
      // 3-D Secure, from the one seam every card payment shares (AGL-3360).
      ...checkoutSessionCardAuthenticationParams(
        isSubscription ? 'subscription' : 'payment',
      ),
      'line_items[0][quantity]': String(chargedQuantity),
      'line_items[0][price_data][currency]': chargeCurrency,
      'line_items[0][price_data][unit_amount]': String(inCharge(chargedUnitAmountCents)),
      // Pinned whenever the charge is not in USD (AGL-1956 invariant 5).
      ...(checkoutCurrency
        ? {
            'line_items[0][price_data][tax_behavior]': checkoutCurrency.entry.pricesIncludeTax
              ? 'inclusive'
              : 'exclusive',
          }
        : {}),
      'line_items[0][price_data][product_data][name]': chargedLineName,
      // A long set of choices is cut from the name at 120; the description carries all of them.
      ...(lineLabel && chargedLineName.length >= 120
        ? { 'line_items[0][price_data][product_data][description]': lineLabel.slice(0, 500) }
        : {}),
      ...(isSubscription
        ? {
            'line_items[0][price_data][recurring][interval]':
              lifted.subscription!.interval,
            ...(lifted.subscription!.trialDays
              ? {
                  'subscription_data[trial_period_days]': String(
                    lifted.subscription!.trialDays,
                  ),
                }
              : {}),
            ...(direct
              ? { 'subscription_data[metadata][chargeModel]': 'direct' }
              : {
                  'subscription_data[transfer_data][destination]':
                    String(accountId),
                }),
            // A PERCENT here, and Stripe applies it to the whole invoice —
            // tax and shipping included — because it offers no items-only
            // base for `application_fee_percent` and a Subscription carries
            // no `application_fee_amount` to send instead. The basis is
            // corrected on the paid invoice, where the composition is finally
            // knowable and no event is racing: see
            // `chargeSubscriptionFeeOnItemsOnly` in `billing-webhook.ts`
            // (AGL-2317), which refunds the part taken on tax and shipping
            // back to the merchant. `metadata[feeCents]` below — the
            // items-only figure — is therefore what Aglyn ends up keeping.
            //
            // The percent is the plan's take PLUS the card cost as a rate
            // (AGL-2655), so it is non-zero on every tier, a 0% tier
            // included; the guard only still fires for a recurring amount
            // that resolved to nothing. Stripe rejects a zero here, and
            // omitting the key is how the parameter is left unset. A
            // renewal re-derives the same figure against the merchant's
            // CURRENT plan (AGL-2289), so this is the opening value, not a
            // permanent one.
            ...(subscriptionFeePercent > 0
              ? {
                  'subscription_data[application_fee_percent]':
                    String(subscriptionFeePercent),
                }
              : {}),
            'subscription_data[metadata][type]': 'commerce-subscription',
            // The currency and the rate locked at the first order (AGL-4257).
            ...(checkoutCurrency
              ? {
                  'subscription_data[metadata][currency]': chargeCurrency,
                  'subscription_data[metadata][baseCurrency]': checkoutCurrency.base.toLowerCase(),
                  'subscription_data[metadata][fxRate]': String(checkoutCurrency.rate),
                }
              : {}),
            'subscription_data[metadata][hostId]': hostId,
            'subscription_data[metadata][productId]': productId,
            // WHICH RATE this subscription will bill, on the subscription
            // itself (AGL-2323).
            //
            // The rate above is attached to `line_items[0]` and Checkout
            // carries it onto the subscription item, where it bills correctly
            // and forever. But the id it lands on is then visible to nothing
            // we own: `line_items` is not expanded on a delivered
            // `checkout.session.completed`, and the subscription object the
            // renewal webhook reads does not restate it either.
            //
            // That is what made AGL-2323's second half unanswerable. Tax rates
            // are immutable, so a merchant correcting 8.25% → 6.25% mints a
            // NEW object and every existing subscriber keeps billing the old
            // one — correct behaviour for an immutable object, and invisible
            // drift without this. Naming the rate here makes the live Stripe
            // subscription self-describing, so the set of subscribers a
            // correction would affect can be enumerated before anyone decides
            // whether to touch them.
            //
            // Metadata only. Nothing here changes what is charged.
            ...(recurringTaxRateId
              ? {
                  'subscription_data[metadata][taxRateId]': recurringTaxRateId,
                  'subscription_data[metadata][taxPct]': String(taxPct),
                }
              : {}),
          }
        : {}),
      // One-time sales keep the AGL-1711 construction — an ordinary product
      // line Stripe is never told is tax; subscriptions get the recurring
      // tax rate resolved above instead (AGL-1751). Never both: the rate
      // would tax the opening invoice a second time on top of the line.
      ...(taxCents > 0 && !isSubscription
        ? {
            'line_items[1][quantity]': '1',
            'line_items[1][price_data][currency]': chargeCurrency,
            'line_items[1][price_data][unit_amount]': String(inCharge(taxCents)),
            ...(checkoutCurrency ? { 'line_items[1][price_data][tax_behavior]': 'exclusive' } : {}),
            'line_items[1][price_data][product_data][name]': taxLabel.slice(
              0,
              120,
            ),
          }
        : {}),
      ...(recurringTaxRateId
        ? { 'line_items[0][tax_rates][0]': recurringTaxRateId }
        : {}),
      ...(useStripeTax ? { 'automatic_tax[enabled]': 'true' } : {}),
      // THE CONNECT SPLIT, and on a Stripe Tax sale it is a fixed TRANSFER
      // rather than a fee (AGL-1956). `automatic_tax` computes against Aglyn's
      // registrations and Aglyn remits it (AGL-1904), but
      // `application_fee_amount` makes Stripe transfer `amount_total − fee` —
      // and `amount_total` has that tax inside it, so every taxed sale handed
      // the state's money to the merchant. See
      // `commerce-connect-transfer.ts` for the full mechanism and for why the
      // two knobs are mutually exclusive.
      //
      // Subscriptions are untouched here: a Stripe Subscription has no
      // `transfer_data[amount]` to fix, only `application_fee_percent`, so the
      // recurring path cannot be repaired this way. It is left exactly as it
      // was rather than half-changed — see the AGL-1956 note in
      // `billing-webhook.ts`.
      // A direct charge is already the seller's money, and the seller owns
      // the Stripe Tax on it (their registrations, their liability), so the
      // split is the take alone and none of the AGL-1956 transfer arithmetic
      // applies.
      ...(direct && !isSubscription
        ? directChargeParams(checkoutCurrency ? checkoutAmountMinor(checkoutCurrency, feeCents) : feeCents)
        : {}),
      ...(direct ? { 'metadata[chargeModel]': 'direct' } : {}),
      ...(!isSubscription && !direct
        ? CommerceModel.destinationChargeParams({
            accountId: String(accountId),
            feeCents,
            taxOwner: useStripeTax ? 'platform' : 'merchant',
            merchantGoodsCents: amountCents,
            shippingFloorCents:
              CommerceModel.shippingFloorCents(shippingPlan.options),
          })
        : {}),
      // Substituted by Stripe on redirect — see the note in `cart-checkout.ts`
      // (AGL-1641). The single-product path returns the shopper to the product
      // page, so the `purchase` is reported by the PDP rather than the cart.
      success_url: `${backUrl}${separator}order=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${backUrl}${separator}order=canceled`,
      'metadata[type]': isSubscription
        ? 'commerce-subscription'
        : 'commerce-order',
      'metadata[hostId]': hostId,
      'metadata[productId]': productId,
      ...(variantId ? { 'metadata[variantId]': variantId } : {}),
      ...(useDayKey ? { 'metadata[useDayKey]': useDayKey } : {}),
      // The add-ons the order line names (AGL-4100); their price is already
      // in `unitAmountCents` below.
      ...(modifiersMetadata ? { 'metadata[modifiers]': modifiersMetadata } : {}),
      // The line's records (AGL-4289), references only; the webhook asks
      // their owners what the order line keeps.
      ...(extensionsMetadata ? { 'metadata[extensions]': extensionsMetadata } : {}),
      'metadata[quantity]': String(quantity),
      'metadata[feeCents]': String(feeCents),
      // Card reader hardware on the platform's own store (AGL-4038).
      ...hardwareParams,
      // The postal code live carrier rates were quoted for (AGL-3612).
      ...(shippingPlan.quotedPostalCode
        ? { 'metadata[shippingQuotePostalCode]': shippingPlan.quotedPostalCode }
        : {}),
      // WHAT THE MERCHANT WAS ACTUALLY PAID, on the sales where Aglyn fixed it
      // (AGL-1956). Only a Stripe Tax sale carries this: it is the one shape
      // where `transfer.amount` is no longer `charge.amount`, so it is the one
      // shape where the figure cannot be re-derived from the charge. The
      // shipping baseline rides along because the gap between it and the
      // shipping the shopper actually chose is money owed BACK to the
      // merchant, and a number nobody wrote down is a number nobody can repay.
      ...(useStripeTax && !isSubscription && !direct
        ? {
            'metadata[transferCents]': String(
              CommerceModel.platformLiableTransferCents({
                feeCents,
                merchantGoodsCents: amountCents,
                shippingFloorCents: CommerceModel.shippingFloorCents(
                  shippingPlan.options,
                ),
              }),
            ),
            'metadata[transferShippingCents]': String(
              CommerceModel.shippingFloorCents(shippingPlan.options),
            ),
          }
        : {}),
      // The same two facts on the SESSION, because that is the object
      // `billing-webhook.ts` is handed when it writes the subscription record
      // (AGL-2323). Mirrored rather than moved: the subscription copy above is
      // what a Stripe-side enumeration reads, this one is what our own
      // database gets. Absent on every path with no merchant rate to name — a
      // Stripe Tax sale computes against Aglyn's registrations and has no rate
      // object of the merchant's own (AGL-1904), and a one-time sale mints
      // none at all.
      ...(recurringTaxRateId
        ? {
            'metadata[taxRateId]': recurringTaxRateId,
            'metadata[taxPct]': String(taxPct),
          }
        : {}),
      // The order's decomposition, snapshotted as we compute it (AGL-1711).
      // Two of these three are invisible to Stripe's own `total_details` BY
      // OUR OWN CONSTRUCTION — the manual tax goes over as an ordinary
      // `line_items[1]` product line, and the coupon is priced into
      // `line_items[0]`'s unit amount — so the webhook cannot recover them
      // from the session. Frozen here rather than re-derived from the product
      // doc at webhook time, which a price edit in between would falsify.
      //
      // EXCEPT the tax on a subscription (AGL-1751): there it is a real tax
      // rate, `amount_tax` carries it, and this snapshot must say 0 —
      // `computeBuyNowOrder` SUMS the metadata figure with Stripe's, on the
      // documented ground that the two are mutually exclusive, so carrying
      // both would double-count the tax on the recorded sale.
      // In the charge currency, like every figure Stripe reports back
      // (AGL-4248); the order's store-currency figures come from `fxRate`.
      'metadata[unitAmountCents]': String(inCharge(listUnitAmountCents)),
      'metadata[taxCents]': String(isSubscription ? 0 : inCharge(taxCents)),
      ...(checkoutCurrency
        ? {
            'metadata[currency]': chargeCurrency,
            'metadata[baseCurrency]': checkoutCurrency.base.toLowerCase(),
            'metadata[fxRate]': String(checkoutCurrency.rate),
            'metadata[chargeFeeCents]': String(checkoutAmountMinor(checkoutCurrency, feeCents)),
          }
        : {}),
      ...taxEngineSessionMetadata(engineTax.stamp),
      'metadata[discountCents]': String(inCharge(discountCents)),
      ...(appliedCoupon ? { 'metadata[couponCode]': appliedCoupon } : {}),
      ...(appliedDiscountId
        ? { 'metadata[discountId]': appliedDiscountId }
        : {}),
      // Set only when a slot was actually reserved (AGL-2453). Its ABSENCE is
      // what tells the webhook to fall back to the unconditional increment,
      // which is right for an uncapped coupon and for a session minted before
      // this deploy — both of which reserved nothing and must still be counted.
      ...(couponHoldKey ? { 'metadata[couponHoldKey]': couponHoldKey } : {}),
      // Set only when units were actually reserved (AGL-2356). Its ABSENCE is
      // what tells the webhook there is nothing to release — right for an
      // untracked or backorder product, and right for a session minted before
      // this deploy, neither of which reserved anything.
      ...(heldStockKey ? { 'metadata[stockHoldKey]': heldStockKey } : {}),
      // A HALF-HOUR SESSION, AND IT IS THE HOLD'S WHOLE SAFETY ARGUMENT
      // (AGL-2356). Stripe's default is 24 hours, and a hold must outlive any
      // session that can still be paid — so the default would mean one
      // abandoned cart standing on a merchant's last unit for a day, which is
      // exactly the unbounded, invisible UNDER-sell this issue was held back
      // for. Shortening the SESSION is what bounds it; 30 minutes is Stripe's
      // own minimum and the same figure the bookings plugin gives a held room.
      // Sent on subscription sessions too, deliberately: a shopper who has been
      // sitting on a payment page for half an hour is starting again either
      // way, and one rule is one thing to reason about.
      expires_at: String(
        Math.floor(
          (Date.now() + CommerceModel.CHECKOUT_SESSION_TTL_MS) / 1000,
        ),
      ),
    })
    // Both keys or neither (AGL-1720). Stripe will not apply a shipping rate
    // without an address to ship to, and a merchant who configured nothing
    // resolves to no options and so gets neither key — a session byte-identical
    // to the one this handler built before shipping existed on it. Buy-now has
    // never collected an address, so declaring one unconditionally would put a
    // shipping form in front of every shopper on a store that charges none.
    // How the order reaches the buyer (AGL-3624): the webhook routes it.
    if (localPlan.kind === 'pickup' || localPlan.kind === 'local_delivery') {
      appendLocalFulfillmentMetadata(params, localPlan.metadata)
    }
    if (shippingPlan.options.length > 0) {
      CommerceModel.appendShippingAddressCollectionParams(
        params,
        shippingPlan.countries,
      )
      CommerceModel.appendCheckoutShippingParams(
        params,
        // Free shipping is a zeroed rate, never a coupon — see the cart's note
        // for why a session coupon cannot reach `shipping_options` at all.
        resolvedDiscount?.freeShipping === true
          ? shippingPlan.options.map((option) => ({
              ...option,
              amountCents: 0,
            }))
          : checkoutCurrency
            ? CommerceModel.shippingOptionsInCurrency(shippingPlan.options, shippingSettings, {
                code: checkoutCurrency.code,
                subtotalMinor: chargeListUnit * quantity,
                convert: (cents, fixed) =>
                  checkoutAmountMinor(checkoutCurrency as CheckoutCurrency, cents, fixed),
              })
            : shippingPlan.options,
        chargeCurrency,
        checkoutCurrency?.entry.pricesIncludeTax ? { taxBehavior: 'inclusive' } : {},
      )
    }
    // The payment methods the merchant switched off (AGL-3629). Exclusions
    // only: what stays on is whatever the platform's configuration offers for
    // this order, so a store on the defaults sends what it always sent, bar
    // the crypto opt-in. Works on the hosted page as well as the in-page one.
    const paymentMethodControls =
      CommerceModel.resolveStorefrontPaymentMethodControls(
        CommerceModel.normalizeStorefrontPaymentMethodSettings(
          storeSettings.get('paymentMethods'),
        ),
      )
    CommerceModel.appendStorefrontPaymentMethodParams(
      params,
      paymentMethodControls,
    )
    // The Payment Element (AGL-1944), and the LAST thing done to the params on
    // purpose. Everything above — price, coupon, tax, shipping, the Connect
    // destination, the fee, every metadata key the webhook reads — is computed
    // identically for both checkout paths, and this rewrite touches none of it:
    // it swaps the redirect's URL pair for `ui_mode` + `return_url` and stops.
    // A native session that priced differently from the hosted one would be the
    // under-collection AGL-1944 warns about, and the only defence that actually
    // holds is that there is nowhere for the two to diverge.
    //
    // Off unless the flag is on for this org AND a publishable key exists, so
    // the default remains the redirect — see `resolveNativeCheckoutMode`.
    const nativeMode = await resolveNativeCheckoutMode(
      String(ownerOrg?.org?.id ?? ''),
    )
    if (nativeMode.native) {
      applyNativeCheckoutParams(
        params,
        `${backUrl}${separator}order=success&session_id={CHECKOUT_SESSION_ID}`,
      )
    }
    // Apple Pay shows on a registered domain only (AGL-3629). Started beside
    // the session create rather than before it, inside a fixed budget, and
    // never throws: a sale does not wait on, or fail for, a registration.
    const domainRegistration = nativeMode.native
      ? ensureCheckoutDomain({
          pageUrl: backUrl,
          site: hostSnapshot.data?.() as SiteReturnHost | undefined,
          hostId,
          ...(direct ? { stripeAccount: String(accountId) } : {}),
        }).catch(() => null)
      : Promise.resolve(null)
    const response = await fetch(
      'https://api.stripe.com/v1/checkout/sessions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          // The half that costs real money (AGL-1697): Stripe replays the
          // existing session for a repeated key instead of opening a second
          // one — for subscription mode, instead of a second RECURRING
          // subscription — covering the window where the claim is written
          // but the response never arrives.
          // A tax service's answer can differ between two tries under one
          // key (it answered once and timed out once), so the key names the
          // tax it carries and a changed figure opens a new session rather
          // than a Stripe parameter mismatch (AGL-3631).
          ...stripeKeyHeader(
            engineTax.stamp ? `session-tax-${taxCents}-${engineTax.stamp.status}` : 'session',
          ),
          // Empty on the hosted path, so its request is byte-identical to the
          // one this handler sent before AGL-1944 (AGL-1944).
          ...nativeCheckoutStripeHeaders(nativeMode),
          ...sellerAccountHeader,
        },
        body: params.toString(),
      },
    )
    const session = (await response.json()) as {
      url?: string
      id?: string
      client_secret?: string
      error?: any
    }
    // `!session.url` was the liveness check, and a `ui_mode` session HAS no
    // url — so the check moves with the mode rather than staying behind and
    // reading every successful native session as a Stripe failure (AGL-1944).
    await domainRegistration
    const payload = response.ok
      ? readCheckoutSessionPayload(
          session,
          nativeMode,
          paymentMethodControls.wallets,
          direct ? String(accountId) : undefined,
        )
      : null
    if (!payload) {
      console.error('Stripe checkout error', session.error)
      // Nothing was sold — hand the key back so one flaky moment does not
      // lock this product out for the shopper.
      await releaseCouponSlot()
      await releaseStock()
      await claim.release()
      return res.status(502).json({ error: 'Checkout failed' })
    }
    // THE SESSION NOW EXISTS, SO THE SLOT BELONGS TO IT (AGL-2453). Past this
    // line the hold must survive: the shopper can still pay, and the webhook
    // settles against the reservation. A catch that released it here would
    // leave a paid order whose redemption is never counted — the same
    // over-redemption this fix closes, arriving through the release path.
    couponSlot = null
    // And so do the units (AGL-2356), for the stronger version of the same
    // reason: releasing here would hand the last unit to the next shopper while
    // this one still holds a payable session, which is the oversell itself.
    stockHold = null
    // The records on the line are the ones being bought now (AGL-4289).
    if (requestedExtensions.length) {
      await lockLineExtensions(hostId, [{ extensions: requestedExtensions }], String(session.id ?? ''))
    }
    // The shopper's advertising consent, for the order this session may
    // become (AGL-3694): the plugin that sends Conversions API events reports
    // the purchase only where it was granted. A no-op with no wire, with GPC,
    // or on a site that connected no vendor; it never fails the checkout.
    await recordAdvertisingOrderConsent({
      hostId,
      orderKey: String(session.id ?? ''),
      wire: body.adConsent,
      ...advertisingRequestFacts(req.headers as never),
    })
    await claim.record(200, payload)
    return res.status(200).json(payload)
  } catch (error) {
    console.error(error)
    // Release on the way out so a transient failure does not strand the key
    // (AGL-1691's rule).
    await releaseCouponSlot()
    await releaseStock()
    await claim?.release()
    return res.status(500).json({ error: 'Checkout failed' })
  }
}
