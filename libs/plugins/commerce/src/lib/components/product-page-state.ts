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
'use client'

import { advertisingConsentField } from '@aglyn/aglyn/app-utils/advertising-consent'
import * as Aglyn from '@aglyn/aglyn'
import {
  buildBeginCheckoutParams,
  trackEvent,
  trackEventBeforeNavigation,
} from '@aglyn/aglyn/app-utils/analytics-events'
import { isPaymentsNotConfigured } from '@aglyn/aglyn/app-utils/payments-configured'
import { zonedDayKey } from '@aglyn/shared-util-timestamp/zoned-time'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { storefrontPaymentsNotConfiguredText } from '../constants/storefront-payments'
import * as CommerceModel from '../model'
import { addToCart } from '../utils/add-to-cart'
import { useStorefrontPurchaseEvent } from '../utils/use-storefront-purchase-event'
import { useCartFulfillment } from './cart-fulfillment'
import { NO_HARDWARE_TERMS_ANSWER, type HardwareTermsAnswer } from './hardware-terms-consent'
import {
  builderFromSearch,
  builderPreviewImage,
  builderSearch,
  buyItem,
  choicesByName,
  initialSelections,
  optionPresentation,
  productPageAddOns,
  productPageAddOnsMinor,
  SAMPLE,
  slugFromLocation,
  type Detail,
  type DetailVariant,
} from './product-page-model'
import { readLocalWishlist } from './wishlist'
import { useShopperCurrency } from './shopper-currency'

/*
 * ONE PRODUCT PAGE'S STATE: the product, what the shopper has picked, the
 * price those picks come to, and the two ways to buy. Held once, by the
 * Product detail block or by the Product element, and read by every piece
 * that draws a part of it (the name, the price, the choices, the buttons),
 * so the pieces can be placed and styled one by one in the Besigner.
 *
 * On the canvas there is no live site, but the site being edited is passed
 * down read-only (`readHostId`): the pieces draw the real product the page
 * will show. Nothing on the canvas can buy: every write still needs the live
 * `hostId`.
 */

export interface ProductPageStateInput {
  /** A product pinned by its address name (the Product detail block's setting). */
  slug?: string
  /** A product picked by id (the Product element's setting). */
  productId?: string
  /** The builder: choices as picture cards, the build kept in the address. */
  cards: boolean
  /** The page holds a request form for the free mockup. */
  hasRequestForm: boolean
}

/** The state of one product page; see the module note. */
export function useProductPageState(input: ProductPageStateInput) {
  const { slug: slugProp, productId: productIdProp, cards, hasRequestForm } = input
    const site = Aglyn.useSite()
    const siteFetch = Aglyn.useSiteFetch()
    const { hostId } = site
    // The site whose products this page reads: the live site's, or on the
    // canvas the one being edited (read-only), so the canvas draws the real
    // product the page will show. `hostId` alone still means a live page
    // that can sell.
    const dataHostId = hostId || site.readHostId || ''
    // Prices in the shopper's currency (AGL-4248), once the store answers;
    // the cached page and its structured data stay in the store currency.
    const shopper = useShopperCurrency()

    // The single-product ("buy now") path returns the shopper to this page
    // rather than to the cart, so the PDP is the second of the two surfaces
    // that has to be able to report `purchase` (AGL-1641). Both mount points
    // share one guard, so a page carrying a cart AND a PDP still sends one.
    useStorefrontPurchaseEvent(hostId, siteFetch)
    // Seeded from the server-resolved page data (AGL-659) so the PDP renders
    // its real content in the SSR HTML. Starting at null meant the server
    // emitted a <Skeleton> and the crawler got a product page with no
    // product in it. Absent in the besigner/preview, where the effect below
    // still fetches — so this is an optimisation, not a new requirement.
    const seededCommerce = (
      site.pageData as
        | { commerce?: { product?: Detail; returns?: { windowDays: number } } }
        | undefined
    )?.commerce
    const seededProduct = seededCommerce?.product
    // The store's return window, seeded with the built-in product page only
    // when the store takes returns of this product's kind.
    const seededReturns = seededCommerce?.returns
    const [detail, setDetail] = useState<Detail | null | 'missing'>(
      seededProduct ?? null,
    )
    // Opened on the first variant on sale. A seeded page skips the fetch that
    // used to set this, so it opened with nothing selected — an empty select.
    const [selections, setSelections] = useState<Record<string, string>>(() =>
      initialSelections(seededProduct),
    )
    const [quantity, setQuantity] = useState(1)
    /** The add-ons picked (AGL-4100), ids only. */
    // The choices marked "Picked to start" are picked when the page opens (AGL-4335).
    const [addOns, setAddOns] = useState<CommerceModel.ModifierSelection[]>(() =>
      CommerceModel.startingModifierPicks(seededProduct?.modifierGroups as CommerceModel.ProductModifierGroup[] | undefined),
    )
    /** Each press of the summary bar's mockup button (cards): opens the request form. */
    const [mockupSignal, setMockupSignal] = useState(0)
    /** Why the cart refused the line, when it did. */
    const [addRefusal, setAddRefusal] = useState('')
    /**
     * The elements inside this Product that attach a record to the line
     * (AGL-4289): a design, say. Each is asked for its reference when the
     * shopper adds or buys; see {@link LineExtensionSource}.
     */
    const extensionSources = useRef(new Map<string, LineExtensionSource>())
    const registerExtensionSource = useCallback((source: LineExtensionSource) => {
      const key = `${source.pluginId}:${Math.random().toString(36).slice(2)}`
      extensionSources.current.set(key, source)
      return () => {
        extensionSources.current.delete(key)
      }
    }, [])
    /**
     * Each source's reference, in turn. Resolves `null` and says why when one
     * refuses (a design not finished, a save that failed), so nothing is
     * added without the record the shopper made.
     */
    const collectExtensions = async (): Promise<CommerceModel.CartLineExtension[] | null> => {
      const collected: CommerceModel.CartLineExtension[] = []
      for (const source of extensionSources.current.values()) {
        try {
          const reference = await source.prepare()
          if (reference) collected.push(reference)
        } catch (error) {
          setAddRefusal(error instanceof Error && error.message ? error.message : 'Finish your design first.')
          return null
        }
      }
      return CommerceModel.lineExtensionsFrom(collected)
    }
    /**
     * The day the buyer chose to use a pass (AGL-4043), `YYYY-MM-DD` on the
     * store's calendar; '' is the day they buy, which is also the default.
     */
    const [useDay, setUseDay] = useState('')
    /** A discount or coupon code typed on the product page. */
    const [coupon, setCoupon] = useState('')
    // A thumbnail the shopper picked; null follows the variant's own photo.
    const [activeImage, setActiveImage] = useState<number | null>(null)
    /** The canvas's builder sample (AGL-4205), loaded only there, only for picture cards. */
    const [sampleBuilder, setSampleBuilder] = useState<Detail | null>(null)
    useEffect(() => {
      // The live page never needs it; the canvas keeps it for a page with no product yet.
      if (hostId || !cards || sampleBuilder) return
      let active = true
      void import('./product-builder-sample').then((module) => {
        if (active) setSampleBuilder(module.SAMPLE_BUILDER as Detail)
      })
      return () => {
        active = false
      }
    }, [hostId, cards, sampleBuilder])
    // `unconfigured` is not an `error` with softer words (AGL-2019). A store
    // with no Stripe key answers 501, and rendering that at `severity="error"`
    // tells a shopper their payment failed when nothing was ever attempted —
    // the same distinction `ask` already makes, and the same one the cart's
    // 423 lockdown branch makes. It is the terminal one: it latches Buy off,
    // because every further click gets the identical refusal.
    const [status, setStatus] = useState<
      'idle' | 'sending' | 'error' | 'ask' | 'unconfigured'
    >('idle')
    const [message, setMessage] = useState('')
    // The terms of sale and business use, once a checkout of card reader
    // hardware asked for them (AGL-4038).
    const [hardwareTerms, setHardwareTerms] = useState<HardwareTermsAnswer>(NO_HARDWARE_TERMS_ANSWER)
    const [hardwareTermsAsked, setHardwareTermsAsked] = useState(false)
    // Buy-now's half of AGL-1721: asked only when the server refuses to price
    // shipping without a destination, so a digital product, a subscription, or
    // a merchant whose rates are the same everywhere never shows it. `null` is
    // "not asked" — the field appearing is the server's answer, not a guess.
    const [shipTo, setShipTo] = useState('')
    const [shipCountries, setShipCountries] = useState<string[] | null>(null)
    // Live carrier rates price by postal code (AGL-3612): asked only when the
    // store prices that way and the server says so.
    const [shipPostal, setShipPostal] = useState('')
    const [askPostal, setAskPostal] = useState(false)
    const [added, setAdded] = useState(false)
    const [wishlisted, setWishlisted] = useState(false)
    // Buyer-chosen billing (AGL-545): only meaningful when the product
    // is subscriptionOptional; defaults to a one-time purchase.
    const [billing, setBilling] = useState<CommerceModel.CheckoutBillingChoice>(
      'once',
    )
    /**
     * The in-page checkout session (AGL-1944), null on every store until the
     * flag AND a publishable key say otherwise. A `clientSecret` is Stripe's
     * instruction to the browser; holding it says nothing about money having
     * moved, and nothing in this component ever claims it has.
     */
    const [nativeCheckout, setNativeCheckout] = useState<{
      clientSecret: string
      publishableKey: string
      /** The seller's account for a direct-charge session. */
      stripeAccount?: string
      /** The wallets the merchant hid (AGL-3629). */
      wallets?: CommerceModel.StorefrontCheckoutWallets
    } | null>(null)

    // A product-page template in Preview (AGL-4211): no product pinned and no
    // `/products/{slug}` address, so it shows the store's first listed product
    // (the sample when it lists none). The lookup is its own chunk.
    const template = Boolean(
      dataHostId && (site.preview || !hostId) && !slugProp && !productIdProp && !(hostId ? slugFromLocation() : ''),
    )
    const [previewSlug, setPreviewSlug] = useState<string | null>(null)
    useEffect(() => {
      if (!template) return
      let active = true
      void import('./product-preview-slug')
        .then((module) => module.firstListedProductSlug(String(dataHostId)))
        .then((found) => active && setPreviewSlug(found))
      return () => {
        active = false
      }
    }, [template, dataHostId])
    const slug = slugProp || (hostId ? slugFromLocation() : '') || previewSlug || ''

    useEffect(() => {
      if (hostId && resolvedId) {
        setWishlisted(readLocalWishlist(hostId).includes(resolvedId))
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hostId, detail])

    useEffect(() => {
      // A picked product (the Product element) wins over the page's address.
      const byId = !slugProp && productIdProp ? productIdProp : ''
      if (!dataHostId || (!slug && !byId)) return
      // Already delivered with the page (AGL-659) — refetching the identical
      // payload on hydrate would just be a wasted round trip per visitor.
      if (seededProduct && (byId ? seededProduct.id === byId : seededProduct.slug === slug)) return
      let active = true
      void fetch(
        `/api/commerce/product?hostId=${encodeURIComponent(dataHostId)}` +
          (byId ? `&productId=${encodeURIComponent(byId)}` : `&slug=${encodeURIComponent(slug)}`),
      )
        .then((response) => (response.ok ? response.json() : null))
        .then((payload) => {
          if (!active) return
          const product = payload?.product as Detail | undefined
          setDetail(product ?? 'missing')
          if (product) {
            // GA4 ecommerce mirror (AGL-327), through the shared taxonomy
            // since AGL-1591 rather than raw gtag — same consent gate, same
            // sanitizer, and the name is now checked by the compiler.
            // Only a live page reports it: the canvas is not a shopper.
            if (hostId) trackEvent('view_item', {
              items: [{ item_id: product.id, item_name: product.name }],
            })
            setSelections(initialSelections(product))
            setAddOns(
              CommerceModel.startingModifierPicks(product.modifierGroups as CommerceModel.ProductModifierGroup[] | undefined),
            )
          }
        })
        .catch(() => {
          if (active) setDetail('missing')
        })
      return () => {
        active = false
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dataHostId, hostId, slug, productIdProp])

    const resolvedId =
      hostId && detail && detail !== 'missing' ? detail.id : null
    // The template in Preview of a store with no listed product: the sample.
    const previewSample = template && previewSlug === ''
    const resolved: Detail | null = dataHostId && !previewSample
      ? detail === 'missing'
        ? null
        : detail
      : cards
        ? (sampleBuilder ?? SAMPLE)
        : SAMPLE

    const variant = useMemo(() => {
      if (!resolved) return undefined
      return (
        CommerceModel.findVariant(
          { variants: resolved.variants as any },
          selections,
        ) as DetailVariant | undefined
      ) ?? resolved.variants[0]
    }, [resolved, selections])

    // The add-ons picked, checked and priced on this variant (AGL-4100).
    const addOnGroups = resolved?.modifierGroups ?? []
    const pageAddOns = resolved
      ? productPageAddOns(resolved, addOns, variant?.id)
      : { ready: true, extraCents: 0, quoted: [] as string[] }
    // A quoted pick (priced in the quote): the line is sent for a mockup, never bought at $0.
    const quotedPicked = pageAddOns.quoted.length > 0
    // The store has paused online orders: everything shows, nothing is bought.
    // The free mockup, where offered, becomes the way on, as for a quoted pick.
    const ordersPaused = resolved?.onlineOrdersPaused === true
    const buyBlocked = quotedPicked || ordersPaused
    const unitCents =
      typeof variant?.priceUsd === 'number'
        ? Math.round(variant.priceUsd * 100) + pageAddOns.extraCents
        : 0
    // The same unit in the shopper's currency, as the cart and checkout price it.
    const shopperUnitMinor =
      resolved && typeof variant?.priceUsd === 'number'
        ? shopper.variantMinor(variant) +
          productPageAddOnsMinor(resolved, addOns, variant.id, shopper.amountMinor)
        : 0
    const addOnsKey = CommerceModel.modifierSelectionKey(addOns)

    // The builder's picture column stays in view while the steps scroll
    // (cards, wide screens), clear of a header that stays on screen. A
    // page card that clips with `overflow: hidden` would stop it (and the
    // build bar) from sticking, so those ancestors are switched to `clip`
    // for as long as the builder is on the page.
    // A callback ref held in state, not a ref object: the column is not there
    // on the first render (the page shows a skeleton while the product
    // loads), and the effect below must run again when it arrives.
    const [galleryColumn, galleryColumnRef] = useState<HTMLDivElement | null>(null)
    const [stickyTop, setStickyTop] = useState(16)
    // Pinned (cards, wide screens): square, and short enough to leave room for the thumbnails.
    const pinnedWidth = cards
      ? { xs: '100%', md: `min(100%, calc(100vh - ${stickyTop + 96}px))` }
      : '100%'
    useEffect(() => {
      const column = galleryColumn
      if (!cards || !column) return
      let restore: () => void = () => undefined
      let unwatch: () => void = () => undefined
      let gone = false
      void import('./sticky-ancestors').then(({ releaseClippingAncestors, watchStickyTopOffset }) => {
        if (gone) return
        restore = releaseClippingAncestors(column)
        unwatch = watchStickyTopOffset(column.ownerDocument, setStickyTop)
      })
      return () => {
        gone = true
        restore()
        unwatch()
      }
    }, [cards, galleryColumn])

    // The builder keeps the build in the address (cards): a shared link
    // reopens it. Read once per product, then written on every pick.
    const builderReadFor = useRef<string | null>(null)
    useEffect(() => {
      if (!cards || !hostId || !resolved || resolved.id === 'sample' || typeof window === 'undefined') return
      if (builderReadFor.current !== resolved.id) {
        builderReadFor.current = resolved.id
        const named = builderFromSearch(window.location.search, resolved)
        if (Object.keys(named.selections).length) setSelections((prev) => ({ ...prev, ...named.selections }))
        if (named.picks.length) setAddOns(named.picks)
        return
      }
      const next = builderSearch(window.location.search, variant?.options ?? selections, addOns, resolved.modifierGroups ?? [])
      if (next !== window.location.search && (next || window.location.search)) {
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${next}${window.location.hash}`)
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cards, hostId, resolved?.id, variant?.id, addOnsKey])

    // The day to send with this variant: only when it asks for one and the
    // buyer chose a day (AGL-4043).
    const chosenUseDay = variant?.asksUseDate && useDay ? useDay : ''
    // Today on the store's calendar, the first day the picker offers.
    const storeTodayKey = resolved?.useDayTimeZone
      ? zonedDayKey(Date.now(), resolved.useDayTimeZone)
      : ''

    // "Added" is about the line that was added (AGL-4344): once any part of it
    // changes, the button offers to add what is on the page now. A change made
    // while the add was on its way counts too.
    const lineKey = JSON.stringify([resolved?.id, variant?.id, quantity, addOnsKey, chosenUseDay])
    const lineKeyNow = useRef(lineKey)
    lineKeyNow.current = lineKey
    const extensionChanges = useRef(0)
    useEffect(() => {
      setAdded(false)
    }, [lineKey])
    const noteExtensionChange = useCallback(() => {
      extensionChanges.current += 1
      setAdded(false)
    }, [])
    /** Picks this product's choices by name, for a piece reopening what it saved (AGL-4346). */
    const choosing = useRef({ resolved, addOns })
    choosing.current = { resolved, addOns }
    const chooseByName = useCallback((choices: Readonly<Record<string, string | readonly string[]>>) => {
      const now = choosing.current
      if (!now.resolved) return
      const named = choicesByName(choices, now.resolved, now.addOns)
      if (Object.keys(named.selections).length) setSelections((prev) => ({ ...prev, ...named.selections }))
      setAddOns(named.picks)
    }, [])

    // Add to cart (AGL-293) beside instant buy; badge refresh via event.
    const handleAddToCart = async () => {
      // A required add-on unanswered is refused here, before any request
      // (AGL-4100); the button says so too.
      if (!hostId || !resolved || !variant || !pageAddOns.ready || buyBlocked) return
      setAdded(false)
      setAddRefusal('')
      const asked = lineKeyNow.current
      const askedChanges = extensionChanges.current
      const extensions = await collectExtensions()
      if (!extensions) return
      // Priced (AGL-1591's shape, completed): the resolved variant's price
      // and the chosen quantity both come from the server's product payload,
      // so GA4's "value added to cart" is a real number. The funnel step
      // (AGL-3605) and the badge refresh ride the same shared helper the
      // product grid's quick add uses.
      const ok = await addToCart({
        hostId,
        siteFetch,
        productId: resolved.id,
        variantId: variant.id,
        quantity,
        ...(chosenUseDay ? { useDayKey: chosenUseDay } : {}),
        ...(addOns.length ? { modifiers: addOns } : {}),
        ...(extensions.length ? { extensions } : {}),
        item: buyItem(resolved, variant, quantity, addOnGroups.length ? unitCents : undefined),
        onRefused: setAddRefusal,
      })
      if (ok && lineKeyNow.current === asked && extensionChanges.current === askedChanges) setAdded(true)
    }

    /**
     * Idempotency key for ONE buy-now attempt (AGL-1697).
     *
     * Minted lazily on the first buy click, retired whenever the purchase
     * changes shape — a different product, variant, quantity, billing choice
     * or destination is a different attempt. A retry of THIS attempt presents
     * the same key, so the server replays the original session instead of
     * opening a second one (for a subscription product, a second RECURRING
     * subscription).
     */
    // Pickup or the store's own delivery (AGL-3624), for a one-time sale; the
    // server offers nothing for a product with nothing physical to collect.
    const fulfillment = useCartFulfillment(
      hostId,
      resolved?.id ?? '[]',
      resolved &&
        variant &&
        !(resolved.subscription && (!resolved.subscriptionOptional || billing === 'subscribe'))
        ? {
            productId: resolved.id,
            variantId: variant.id,
            quantity,
            ...(addOns.length ? { modifiers: addOns } : {}),
          }
        : null,
    )
    const attemptKey = useRef('')
    useEffect(() => {
      attemptKey.current = ''
      // `coupon` is in here because it CHANGES THE PRICE. Without it a shopper
      // who buys, comes back, types a code and buys again presents the same
      // key, and the server replays the original full-price session — a quoted
      // number that is not the number charged, which is the whole defect class
      // this path has been cleared of.
      // `addOnsKey` too: different add-ons are a different price (AGL-4100).
    }, [resolved?.id, variant?.id, quantity, billing, shipTo, shipPostal, coupon, fulfillment.signature, chosenUseDay, addOnsKey])

    const handleBuy = async () => {
      if (!hostId || !resolved || !variant || status === 'sending' || !pageAddOns.ready || buyBlocked) return
      setStatus('sending')
      setMessage('')
      const buyExtensions = await collectExtensions()
      if (!buyExtensions) {
        setStatus('idle')
        return
      }
      if (!attemptKey.current) {
        attemptKey.current =
          globalThis.crypto?.randomUUID?.() ??
          `${Date.now()}-${Math.random().toString(36).slice(2)}`
      }
      try {
        const response = await siteFetch('/api/commerce/checkout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': attemptKey.current,
          },
          body: JSON.stringify({
            hostId,
            productId: resolved.id,
            variantId: variant.id,
            quantity,
            // The day the buyer will use it (AGL-4043); the server checks it
            // against the product and the store's calendar.
            ...(chosenUseDay ? { useDayKey: chosenUseDay } : {}),
            // The add-ons picked (AGL-4100), ids only: the server checks every
            // required one is answered and prices them from the product.
            ...(addOns.length ? { modifiers: addOns } : {}),
            // The line's records (AGL-4289), references only.
            ...(buyExtensions.length ? { extensions: buyExtensions } : {}),
            // Billing choice (AGL-545): the server re-validates against
            // the product doc, so this is a request, not an instruction.
            ...(resolved.subscriptionOptional ? { billing } : {}),
            // Likewise a request (AGL-1721): the server resolves this
            // country's rates AND restricts the session to addresses in it,
            // so naming a cheap zone here cannot ship a parcel anywhere else.
            ...(shipTo && !fulfillment.request ? { shippingCountry: shipTo } : {}),
            ...(shipPostal.trim() && !fulfillment.request ? { shippingPostalCode: shipPostal.trim() } : {}),
            // Where and when, never the fee (AGL-3624).
            ...(fulfillment.request ? { fulfillment: fulfillment.request } : {}),
            // The currency the shopper sees (AGL-4248), a request: the server
            // charges in it only where the store sells in it.
            ...(shopper.ready ? { currency: shopper.code } : {}),
            // The server resolves this against the discounts hub first and the
            // legacy coupons second, and refuses a code it cannot apply with a
            // reason — never a silent full-price charge.
            ...(coupon.trim() ? { couponCode: coupon.trim() } : {}),
            // The buyer's answers for card reader hardware (AGL-4038), once asked.
            ...(hardwareTermsAsked ? { hardwareTerms } : {}),
            // The visitor's advertising consent and the vendors' browser ids, only
            // where that consent grants advertising (AGL-3694); absent otherwise.
            ...advertisingConsentField(hostId),
          }),
        })
        const payload = await response.json().catch(() => ({}))
        // In-page payment (AGL-1944). A native session returns a client secret
        // and NO url — the two are mutually exclusive by construction, so the
        // redirect branch below is unreachable in native mode and vice versa.
        // Checked FIRST so a server that somehow sent both cannot silently
        // navigate the shopper away from the form we just decided to show.
        if (response.ok && payload?.clientSecret && payload?.publishableKey) {
          // Buy-now's `begin_checkout`. The cart path has reported this since
          // AGL-1591 and this one never did, so a storefront whose shoppers
          // skip the cart showed `view_item` → `add_to_cart` → nothing →
          // `purchase`: GA4's shopping funnel put every single-product sale in
          // the "abandoned checkout" bucket, and the merchant's checkout rate
          // read as a collapse rather than as an unmeasured path.
          //
          // Reported on BOTH branches, and from the same place, for the reason
          // the cart states: a count that halved the day the in-page payment
          // flag flipped would look like a conversion collapse.
          trackEvent(
            'begin_checkout',
            buildBeginCheckoutParams({
              items: [buyItem(resolved, variant, quantity, addOnGroups.length ? unitCents : undefined)],
            }),
          )
          setNativeCheckout({
            clientSecret: String(payload.clientSecret),
            publishableKey: String(payload.publishableKey),
            ...(payload.stripeAccount
              ? { stripeAccount: String(payload.stripeAccount) }
              : {}),
            wallets: CommerceModel.readStorefrontCheckoutWallets(payload.wallets),
          })
          setStatus('idle')
          return
        }
        if (response.ok && payload?.url) {
          // Awaited before the redirect (AGL-1580), for the reason spelled out
          // on the cart's matching branch: delivery here is a synchronous
          // `window.gtag` call today and the await costs nothing, but the
          // property that makes a bare call safe is invisible from this file.
          await trackEventBeforeNavigation(
            'begin_checkout',
            buildBeginCheckoutParams({
              items: [buyItem(resolved, variant, quantity, addOnGroups.length ? unitCents : undefined)],
            }),
          )
          window.location.assign(payload.url)
          return
        }
        // Card reader hardware needs the terms of sale ticked (AGL-4038).
        if (payload?.needsHardwareTerms) {
          setHardwareTermsAsked(true)
          setMessage(String(payload?.error ?? ''))
          setStatus('ask')
          return
        }
        // Buy-now's half of AGL-2019. The server's own 501 wording is not
        // rendered to a visitor; this surface is public.
        if (payload?.fulfillmentChanged) {
          fulfillment.reload()
          setMessage(String(payload?.error ?? ''))
          setStatus('error')
          return
        }
        if (isPaymentsNotConfigured(response.status)) {
          setMessage(storefrontPaymentsNotConfiguredText())
          setStatus('unconfigured')
          return
        }
        if (payload?.needsShippingCountry) {
          if (payload?.needsShippingPostalCode) setAskPostal(true)
          setShipCountries(
            (payload.shippingCountries as string[] | undefined)?.length
              ? (payload.shippingCountries as string[])
              : [...CommerceModel.CHECKOUT_SHIPPING_COUNTRIES],
          )
          setMessage(String(payload?.error ?? ''))
          // An unserved destination is a refusal and reads as one; being
          // asked the first time is not.
          setStatus(shipTo ? 'error' : 'ask')
          return
        }
        setMessage(String(payload?.error ?? ''))
        setStatus('error')
      } catch {
        setStatus('error')
      }
    }

    // Loading: a product is on its way (a live page, or the canvas reading it).
    const loading = Boolean(dataHostId && !previewSample && detail === null)
    // What the pieces draw from, once the product is here; the sample until then.
    const view: Detail = resolved ?? SAMPLE
    // Every rendered `<img src>` on this page goes through
    // `siteRelativeMediaSrc` (AGL-1726). Commerce called NO resolver at all,
    // which cost it two things at once: a `media:` reference — writable via
    // the resources API and the CSV importer — would have reached an `<img>`
    // as the literal string, and a stored absolute
    // `https://{subdomain}.aglyn.app/api/media/cdn/…` stayed absolute, so a
    // white-label storefront on the customer's own domain served product
    // photos naming OUR platform, cross-origin, in page source and in every
    // visitor's request. Production carried exactly one such document; the
    // resolver fixes it at READ time, so no backfill stands between the
    // defect and the fix.
    //
    // Deliberately NOT applied to `view.mediaUrls` wholesale: the
    // schema.org `image` array below is read out of band by a crawler, where
    // an absolute URL is the point. That one wants `absoluteMediaSrc` with
    // the site's own origin, which is the tenant page's job (AGL-1725).
    //
    // Each photo also takes its library document's version (AGL-3485), read
    // by the server into `mediaFacts`, so the URL is the one the browser
    // keeps for a year rather than asking again every minute; and its width,
    // so the `srcSet` stops at the photo's real size.
    const photoSrc = (value: string | undefined) =>
      Aglyn.siteRelativeMediaSrc(value, {
        hostId: dataHostId || undefined,
        version: value ? view.mediaFacts?.[value]?.version : undefined,
      })
    const photoWidth = (value: string | undefined) =>
      value ? view.mediaFacts?.[value]?.width : undefined
    const galleryValue =
      (activeImage !== null ? view.mediaUrls[activeImage] : undefined) ??
      // The builder: a pick set to show as the main picture shows what was built.
      ((cards && builderPreviewImage(view.modifierGroups ?? [], addOns)) || undefined) ??
      variant?.imageUrl ??
      view.mediaUrls[0]
    const galleryImage = photoSrc(galleryValue)
    const presentedOptions = optionPresentation(view.options, view.variants)

    // Subscription framing (AGL-545): subscription-only products price as
    // $X/mo|/yr with a "Subscribe" button; subscriptionOptional products
    // surface the one-time/subscribe toggle instead. Same price either way
    // — the server re-prices from the product doc regardless.
    const subscription = view.subscription
    const intervalSuffix = subscription?.interval === 'year' ? '/yr' : '/mo'
    const subscribing =
      Boolean(subscription) &&
      (!view.subscriptionOptional || billing === 'subscribe')
    // Listed before it has a price (AGL-3676): no price to show and nothing
    // to buy; every sale door would refuse it anyway.
    const priced = typeof variant?.priceUsd === 'number'
    // The add-ons are offered where they can be priced, and on a product that
    // offers a free mockup, whose request carries them (AGL-4205).
    // Live, the button shows only where the block holds a request form to
    // open; on the canvas the block shows the space to drop one in.
    const offersMockup = hostId
      ? view.mockupRequests === true && hasRequestForm
      : view.mockupRequests === true || hasRequestForm
    const showAddOns = addOnGroups.length > 0 && (priced || offersMockup)

    // schema.org Product/Offer (AGL-299). Kept ONLY for the case where this
    // block renders without server-seeded page data — the besigner preview,
    // or a page whose resolver didn't supply it. When the tenant page seeds
    // us it emits the same Product node server-side (AGL-660), and two
    // Product nodes for one item is worse than one, so we stand down.
    const structuredData =
      hostId && resolvedId && !seededProduct
        ? {
            '@context': 'https://schema.org',
            '@type': 'Product',
            name: view.name,
            ...(view.description
              ? { description: view.description }
              : {}),
            ...(view.mediaUrls.length
              ? { image: view.mediaUrls }
              : {}),
            // No offer without a price: a price of 0 would read as free.
            ...(priced
              ? {
                  offers: {
                    '@type': 'Offer',
                    priceCurrency: 'USD',
                    price: String(variant?.priceUsd),
                    availability: variant?.soldOut
                      ? 'https://schema.org/OutOfStock'
                      : 'https://schema.org/InStock',
                  },
                }
              : {}),
          }
        : null

    return {
    site,
    siteFetch,
    hostId,
    shopper,
    seededCommerce,
    seededProduct,
    seededReturns,
    detail,
    setDetail,
    selections,
    setSelections,
    quantity,
    setQuantity,
    addOns,
    setAddOns,
    mockupSignal,
    setMockupSignal,
    addRefusal,
    setAddRefusal,
    useDay,
    setUseDay,
    coupon,
    setCoupon,
    activeImage,
    setActiveImage,
    sampleBuilder,
    setSampleBuilder,
    status,
    setStatus,
    message,
    setMessage,
    hardwareTerms,
    setHardwareTerms,
    hardwareTermsAsked,
    setHardwareTermsAsked,
    shipTo,
    setShipTo,
    shipCountries,
    setShipCountries,
    shipPostal,
    setShipPostal,
    askPostal,
    setAskPostal,
    added,
    setAdded,
    wishlisted,
    setWishlisted,
    billing,
    setBilling,
    nativeCheckout,
    setNativeCheckout,
    template,
    previewSlug,
    setPreviewSlug,
    slug,
    resolvedId,
    previewSample,
    resolved,
    variant,
    addOnGroups,
    pageAddOns,
    quotedPicked,
    ordersPaused,
    buyBlocked,
    unitCents,
    shopperUnitMinor,
    addOnsKey,
    galleryColumnRef,
    stickyTop,
    setStickyTop,
    pinnedWidth,
    builderReadFor,
    chosenUseDay,
    storeTodayKey,
    handleAddToCart,
    registerExtensionSource,
    noteExtensionChange,
    chooseByName,
    fulfillment,
    attemptKey,
    handleBuy,
    photoSrc,
    photoWidth,
    galleryValue,
    galleryImage,
    presentedOptions,
    subscription,
    intervalSuffix,
    subscribing,
    priced,
    hasRequestForm,
    offersMockup,
    showAddOns,
    structuredData,
    dataHostId,
    loading,
    view
    }
}

export type ProductPageState = ReturnType<typeof useProductPageState>

/**
 * An element inside a Product that attaches a record to the line it buys
 * (AGL-4289). `prepare` runs when the shopper presses Add to cart or Buy now:
 * it saves what it must and answers the reference, `null` for nothing to
 * attach, or throws an Error whose message the shopper reads ("Add a name").
 */
export interface LineExtensionSource {
  pluginId: string
  prepare: () => Promise<CommerceModel.CartLineExtension | null>
}
