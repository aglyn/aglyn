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

import { advertisingConsentField } from '@aglyn/aglyn/app-utils/advertising-consent'
import * as Aglyn from '@aglyn/aglyn'
import {
  buildBeginCheckoutParams,
  buildViewCartParams,
  trackEvent,
  trackEventBeforeNavigation,
  type AnalyticsItem,
} from '@aglyn/aglyn/app-utils/analytics-events'
import { isPaymentsNotConfigured } from '@aglyn/aglyn/app-utils/payments-configured'
import { storefrontPaymentsNotConfiguredText } from '../constants/storefront-payments'
import * as CommerceModel from '../model'
// From the pure module, not the model barrel: through the barrel the name
// resolves via `commerce-check-in.ts`, and that re-export alone makes the
// check-in window, the POS helpers and the receipt eager (check:plugin-budgets).
import { checkInDayLabel } from '../model/commerce-check-in-product'
import { mdiCartOutline } from '@aglyn/shared-data-mdi'
import Alert from '@mui/material/Alert'
import Badge from '@mui/material/Badge'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import CircularProgress from '@mui/material/CircularProgress'
import Drawer from '@mui/material/Drawer'
import FormControlLabel from '@mui/material/FormControlLabel'
import IconButton from '@mui/material/IconButton'
import MenuItem from '@mui/material/MenuItem'
import SvgIcon from '@mui/material/SvgIcon'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { StorefrontPaymentElementFallback } from './storefront-payment-element-fallback'
import { CheckoutReturnNotice } from './checkout-return-notice'
import { CartExtras, useCartExtras } from './cart-extras'
import { CartFulfillmentChoice, useCartFulfillment } from './cart-fulfillment'
import {
  HardwareTermsConsent,
  hardwareTermsAnswered,
  NO_HARDWARE_TERMS_ANSWER,
  type HardwareTermsAnswer,
} from './hardware-terms-consent'

/**
 * The Payment Element (AGL-1944), lazily. Stripe.js and its React wrapper are
 * a large dependency and the flag is OFF, so a static import would ship the
 * whole SDK in the bundle of every page carrying a cart — which is most pages
 * on a storefront — to serve a path no shopper currently reaches.
 */
const StorefrontPaymentElement = lazy(() =>
  import('./storefront-payment-element').then((module) => ({
    default: module.StorefrontPaymentElement,
  })),
)
import { BUNDLE_ID } from '../constants/bundle-common'
import { CART_UPDATED_EVENT } from '../constants/cart-events'
import { generatePresetId } from '../utils/generate-preset-id'
import { useStorefrontPurchaseEvent } from '../utils/use-storefront-purchase-event'
import { useShopperCurrency, type ShopperCurrency } from './shopper-currency'
import { storeImageSizing } from './store-image-sizing'

// Component ids are persisted in screen documents; never rename.
export const ID: Aglyn.ComponentId = 'cart'

/** Blocks dispatch this after mutating the cart so badges refresh. */
export { CART_UPDATED_EVENT }

export interface CartProps {
  /** 'button' = app-bar icon + drawer; 'inline' = full cart in place. */
  variant?: 'button' | 'inline'
  checkoutLabel?: string
  /** Show the coupon-code field above checkout. */
  showCoupon?: boolean
  emptyText?: string
}

interface CartLineView {
  productId: string
  variantId?: string
  /** The day the shopper chose to use a check-in item (AGL-4043). */
  useDayKey?: string
  /** The add-ons chosen with it (AGL-4100), ids only: part of the line's identity. */
  modifiers?: CommerceModel.ModifierSelection[]
  /** Records other plugins keep about the line (AGL-4289): part of its identity. */
  extensions?: CommerceModel.CartLineExtension[]
  /** What those records show: a design's summary and picture. */
  details?: CommerceModel.LineExtensionView[]
  quantity: number
  name: string
  variantLabel?: string
  unitAmountCents: number
  imageUrl?: string
  unavailable?: boolean
  /** What to do about an unavailable line, when the server can say (AGL-4100). */
  problem?: string
}

interface CartView {
  lines: CartLineView[]
  count: number
  subtotalCents: number
  /** The cart holds card reader hardware the platform's own store sells (AGL-4038). */
  hardwareTerms?: boolean
  /**
   * Checkout will need to know where this cart is going (AGL-1721), so the
   * cart asks with its other fields instead of after the first press.
   */
  needsShippingCountry?: boolean
  shippingCountries?: string[]
  /**
   * The currency every amount is in (AGL-4248), when the cart was read in
   * the shopper's: what checkout will charge. Absent: the store currency.
   */
  currency?: string
}

/**
 * Where the stored cart is: still being read, read, or unreadable. The cart is
 * fetched, and until the first answer lands there is nothing to say about it:
 * rendering "Your cart is empty." for that time told a shopper with two items
 * in it that they had none.
 */
type CartLoad = 'loading' | 'loaded' | 'failed'

/**
 * The stored cart's read: one URL for the preload hint and the fetch, so the
 * browser hands the fetch the response it already has. A shopper seeing
 * another currency than the store's (AGL-4248) reads it priced in theirs.
 */
function cartReadUrl(hostId: string, currency?: string): string {
  return (
    `/api/commerce/cart?hostId=${encodeURIComponent(hostId)}` +
    (currency ? `&currency=${encodeURIComponent(currency)}` : '')
  )
}

/** The currency a cart read or write asks for: only one other than the store's. */
function cartCurrencyParam(shopper: ShopperCurrency): string | undefined {
  return shopper.foreign ? shopper.code : undefined
}

/**
 * Starts the cart page's read while the HTML is still arriving (AGL-4047).
 *
 * The read is a client fetch, and a client effect runs only once the whole
 * page has hydrated: on aglyn.com/cart that was 0.5–4.3 s after the HTML
 * landed, and the cart's own request (0.3–0.75 s) only started then.
 * Rendered on the server, this hint has the browser make the same request as
 * soon as it parses the page, so when the cart mounts its fetch is answered
 * from the response already in hand. `crossOrigin="anonymous"` is what lets a
 * `fetch()` with its defaults (cors, same-origin cookies) match it; without it
 * the browser would read the cart twice.
 *
 * The cart page only: a badge in a header is on every page of the store and
 * has nothing on screen waiting for its count.
 */
function CartReadPreload({ hostId }: { hostId: string }) {
  return (
    <link rel="preload" as="fetch" href={cartReadUrl(hostId)} crossOrigin="anonymous" />
  )
}

/**
 * The cart's lines as GA4 `items`.
 *
 * One mapping for every event this file sends — `view_cart` and both
 * `begin_checkout` branches — because the `item_id` is what joins them into a
 * single per-product funnel with the `view_item` and `add_to_cart` the product
 * blocks send. Three hand-written copies of the same map are three chances for
 * one step to start reporting a variant id, or a name, or a different price
 * basis, and a funnel whose steps disagree about the product silently reports
 * a drop that never happened.
 */
function cartAnalyticsItems(cart: CartView | null): AnalyticsItem[] {
  return (cart?.lines ?? []).map((line) => ({
    item_id: line.productId,
    item_name: line.name,
    price: line.unitAmountCents / 100,
    quantity: line.quantity,
  }))
}

function CartLines(props: {
  hostId: string
  cart: CartView | null
  load: CartLoad
  showCoupon?: boolean
  checkoutLabel?: string
  emptyText?: string
  onMutate: (body: Record<string, unknown>) => Promise<void>
}) {
  const { hostId, cart, load, showCoupon, checkoutLabel, emptyText, onMutate } =
    props
  const siteFetch = Aglyn.useSiteFetch()
  const shopper = useShopperCurrency()
  // The lines and subtotal print in the currency the server priced them in;
  // the extras and delivery fees are store amounts, shown converted.
  const money = (cents: number) => shopper.formatIn(cents, cart?.currency)
  const feeMoney =
    cart?.currency && cart.currency !== shopper.code
      ? (cents: number) => shopper.formatIn(cents, cart.currency)
      : shopper.formatBaseCents
  const [coupon, setCoupon] = useState('')
  const [email, setEmail] = useState('')
  const [optIn, setOptIn] = useState(false)
  const [giftCard, setGiftCard] = useState('')
  // A rewards or referral code (AGL-3640), asked only where the store takes one.
  const [creditCode, setCreditCode] = useState('')
  // Where the parcel is going (AGL-1721). Asked ONLY when the server says it
  // cannot price shipping without it — a merchant with one zone, one
  // rest-of-world zone, or no shipping at all never sees this field, which is
  // the common configuration. `null` is "not asked", so the field appearing is
  // itself the server's answer rather than a guess made here.
  const [shipTo, setShipTo] = useState('')
  const [shipCountries, setShipCountries] = useState<string[] | null>(null)
  // The cart itself can say so before any press, and then the field is shown
  // from the start with the others; a checkout answer still wins.
  const askedCountries =
    shipCountries ??
    (cart?.needsShippingCountry
      ? cart.shippingCountries?.length
        ? cart.shippingCountries
        : [...CommerceModel.CHECKOUT_SHIPPING_COUNTRIES]
      : null)
  // Live carrier rates price by postal code (AGL-3612): asked only when the
  // store prices that way and the server says so.
  const [shipPostal, setShipPostal] = useState('')
  const [askPostal, setAskPostal] = useState(false)
  // `paused` is its own state, not an `error` with gentler words (AGL-1511):
  // the two need different severities, and a shopper told in red that
  // checkout failed does not read the sentence explaining it did not. `ask` is
  // the same argument again: being asked for a destination is not a failure.
  // `unconfigured` is the third instance (AGL-2019): a store with no Stripe key
  // answers 501, and before this that fell through to the error tail below and
  // rendered RED. It is also the only one of the five that is TERMINAL — the
  // others can succeed on a retry, this one cannot until the operator acts, so
  // it latches the buy control off instead of inviting another click.
  const [status, setStatus] = useState<
    'idle' | 'sending' | 'error' | 'paused' | 'ask' | 'unconfigured'
  >('idle')
  const [message, setMessage] = useState('')
  // The notice is about the destination ("Choose where you're shipping to.",
  // a country not served, a postal code), so answering it clears it.
  const [messageForShipping, setMessageForShipping] = useState(false)
  const answerShipping = () => {
    if (!messageForShipping) return
    setMessageForShipping(false)
    setMessage('')
    setStatus('idle')
  }
  // The terms of sale and business use, for card reader hardware (AGL-4038):
  // asked when the cart says it holds some, or when a checkout was refused
  // for want of them.
  const [hardwareTerms, setHardwareTerms] = useState<HardwareTermsAnswer>(NO_HARDWARE_TERMS_ANSWER)
  const [hardwareTermsAsked, setHardwareTermsAsked] = useState(false)
  /**
   * The in-page checkout session (AGL-1944). Null unless the server chose
   * native mode, which needs both the release flag and a publishable key.
   */
  const [nativeCheckout, setNativeCheckout] = useState<{
    clientSecret: string
    publishableKey: string
    /** The seller's account for a direct-charge session. */
    stripeAccount?: string
    /** The wallets the merchant hid (AGL-3629). */
    wallets?: CommerceModel.StorefrontCheckoutWallets
  } | null>(null)
  /**
   * In-progress quantity edits, keyed by line, as the raw field text
   * (AGL-1772). The field used to POST /api/commerce/cart on every
   * keystroke — typing "100" was three Firestore writes, and clearing the
   * field to retype passed through `""` → 0, which is the REMOVE path, so a
   * select-all-and-retype could delete the line mid-edit (and the response
   * replacing `cart` state then fought the input).
   *
   * The repo convention for quantity inputs is local state committed on an
   * explicit settle — the PDP's Qty field (product-detail.tsx) holds
   * `useState` and sends nothing until the buy click, and besigner
   * attributes commit on blur. So: keystrokes only edit the draft; blur or
   * Enter commits ONE write; an empty or unparsable draft is a pending
   * state that reverts to the server's quantity, never a 0-as-remove. A
   * genuine remove still works both ways — the ✕ button, and typing an
   * actual 0 then leaving the field.
   */
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>(
    {},
  )
  const lineKey = (line: CartLineView) => CommerceModel.cartLineKey(line)
  const commitQuantity = (line: CartLineView) => {
    const key = lineKey(line)
    const draft = quantityDrafts[key]
    if (draft === undefined) return
    // Drops the draft, but only if it is still THIS one — a keystroke that
    // lands while the write is in flight starts a new edit, and clearing it
    // here would erase what the shopper is typing.
    const settle = () =>
      setQuantityDrafts((drafts) => {
        if (drafts[key] !== draft) return drafts
        const { [key]: _settled, ...rest } = drafts
        return rest
      })
    // `Number('')` is 0 — exactly the misreading that turned a cleared
    // field into a remove. Empty means "no answer": show the server's
    // quantity again and write nothing. NaN (letters) reverts the same way.
    if (draft.trim() === '') return settle()
    const parsed = Math.round(Number(draft))
    if (!Number.isFinite(parsed)) return settle()
    const quantity = Math.max(0, parsed)
    // A settled value equal to the server's is not an edit.
    if (quantity === line.quantity) return settle()
    // The draft keeps rendering until the response lands, so the field does
    // not flash the superseded quantity during the round-trip; the server's
    // answer (via the replaced `cart`) takes over when it arrives.
    void onMutate({
      action: 'set',
      productId: line.productId,
      variantId: line.variantId,
      ...(line.useDayKey ? { useDayKey: line.useDayKey } : {}),
      ...(line.modifiers?.length ? { modifiers: line.modifiers } : {}),
      ...(line.extensions?.length ? { extensions: line.extensions } : {}),
      quantity,
    }).finally(settle)
  }

  /**
   * Idempotency key for ONE checkout attempt (AGL-1697).
   *
   * Minted lazily on the first checkout click, retired whenever the attempt
   * changes shape — different lines, codes, email or destination are a
   * different checkout. Keyed off a CONTENT signature of the lines rather
   * than the `cart` object, whose identity changes on every refetch: retiring
   * on identity would hand a genuine retry a fresh key, which is exactly the
   * double-session this exists to prevent.
   */
  const attemptKey = useRef('')
  const cartSignature = useMemo(
    () =>
      JSON.stringify(
        (cart?.lines ?? []).map((line) => [
          line.productId,
          line.variantId ?? '',
          line.useDayKey ?? '',
          // Different add-ons are a different basket (AGL-4100).
          CommerceModel.modifierSelectionKey(line.modifiers),
          // A different design is a different basket (AGL-4289).
          CommerceModel.lineExtensionKey(line.extensions),
          line.quantity,
        ]),
      ),
    [cart],
  )
  // Optional lines another plugin offers (AGL-3635), asked while the cart is shown.
  const extras = useCartExtras(hostId, cartSignature)
  const extrasSignature = extras.chosenIds.join(',')
  // Shipped, picked up, or the store's own delivery (AGL-3624).
  const fulfillment = useCartFulfillment(hostId, cartSignature)
  useEffect(() => {
    attemptKey.current = ''
  }, [cartSignature, email, coupon, giftCard, creditCode, shipTo, shipPostal, extrasSignature, fulfillment.signature, shopper.code])

  const handleCheckout = useCallback(async () => {
    if (status === 'sending') return
    setStatus('sending')
    setMessage('')
    setMessageForShipping(false)
    if (!attemptKey.current) {
      attemptKey.current =
        globalThis.crypto?.randomUUID?.() ??
        `${Date.now()}-${Math.random().toString(36).slice(2)}`
    }
    try {
      const response = await siteFetch('/api/commerce/cart-checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Stable across a retry of THIS attempt (AGL-1697), so a
          // double-click cannot spawn a second session from one cart.
          'Idempotency-Key': attemptKey.current,
        },
        body: JSON.stringify({
          hostId,
          ...(email.trim() ? { email: email.trim() } : {}),
          ...(optIn ? { marketingOptIn: true } : {}),
          ...(coupon.trim() ? { couponCode: coupon.trim() } : {}),
          ...(giftCard.trim() ? { giftCardCode: giftCard.trim() } : {}),
          ...(creditCode.trim() && extras.credits.length ? { creditCode: creditCode.trim() } : {}),
          // A request, never an instruction: the server resolves the rates
          // for this country AND restricts the session's collectable
          // addresses to it, so declaring one cannot buy a cheaper zone's
          // rate than the address the shopper then enters (AGL-1721).
          ...(shipTo && !fulfillment.request ? { shippingCountry: shipTo } : {}),
          ...(shipPostal.trim() && !fulfillment.request ? { shippingPostalCode: shipPostal.trim() } : {}),
          // Which offers, never their price: the server asks the provider again.
          ...(extras.chosenIds.length ? { extras: extras.chosenIds } : {}),
          // The buyer's answers, never trusted for what the cart holds: the
          // server reads the products and refuses hardware without both.
          ...(cart?.hardwareTerms || hardwareTermsAsked ? { hardwareTerms } : {}),
          // Where and when, never the fee: the server decides it again.
          ...(fulfillment.request ? { fulfillment: fulfillment.request } : {}),
          // The visitor's advertising consent and the vendors' browser ids, only
          // where that consent grants advertising (AGL-3694); absent otherwise.
          ...advertisingConsentField(hostId),
          // The currency the shopper sees (AGL-4248), a request like the
          // rest: the server charges in it only where the store sells in it.
          ...(shopper.ready ? { currency: shopper.code } : {}),
        }),
      })
      const payload = await response.json().catch(() => ({}))
      // In-page payment (AGL-1944). Checked BEFORE the redirect branch: a
      // native session carries a client secret and no url, and if a server ever
      // sent both, navigating away would silently discard the form.
      //
      // `begin_checkout` is reported on BOTH paths, and from the same place, so
      // the GA4 funnel does not develop a hole the day the flag flips — a
      // storefront whose `begin_checkout` count halved would look like a
      // conversion collapse rather than a checkout that stopped redirecting.
      if (response.ok && payload?.clientSecret && payload?.publishableKey) {
        trackEvent(
          'begin_checkout',
          buildBeginCheckoutParams({
            value: (cart?.subtotalCents ?? 0) / 100,
            items: cartAnalyticsItems(cart),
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
        // GA4 checkout funnel (AGL-1561, converted by AGL-1591). This used to
        // call `window.gtag` raw with `value`/`currency` only, so the same
        // event name arrived from this surface and from the console's plan
        // checkout in two different shapes — and this half carried no `items`,
        // which is the field GA4's ecommerce funnel is actually built on.
        //
        // The item ids are the PRODUCT ids `view_item` and `add_to_cart`
        // already send, so the three now join into one per-product funnel.
        // `value` is stated rather than derived because the cart subtotal is
        // authoritative after a coupon or gift card, which the line prices
        // below are not. No `billing_interval`: a storefront cart is not a
        // subscription.
        //
        // AWAITED before the redirect (AGL-1580). This surface registers no
        // transport, so delivery is a synchronous `window.gtag` call and the
        // await resolves immediately — a storefront checkout is not slowed by
        // one microtask. It is written this way anyway because the property
        // that makes it safe is invisible from here: the day this bundle grows
        // an async transport, or a host registers one for it, the bare call
        // would start losing the event on exactly the branch that navigates,
        // and nothing at this call site would look different.
        await trackEventBeforeNavigation(
          'begin_checkout',
          buildBeginCheckoutParams({
            value: (cart?.subtotalCents ?? 0) / 100,
            items: cartAnalyticsItems(cart),
          }),
        )
        window.location.assign(payload.url)
        return
      }
      // A read-only lockdown answers 423 with the visitor pause copy
      // (AGL-1511). Rendering `payload.error` here would print the wire
      // token "locked" at a shopper, and the `severity="error"` styling
      // would tell them their payment failed — the one thing this copy
      // exists to never say. So the refusal is parsed and shown as a calm
      // notice instead.
      const paused = Aglyn.parseLockdownRefusal(response.status, payload)
      if (paused) {
        setMessage(Aglyn.lockdownRefusalText(paused))
        setStatus('paused')
        return
      }
      // A store that never had payments configured (AGL-2019). The server's
      // own words are NOT rendered here even though they are safe today:
      // this is a visitor-facing surface, the 501 bodies differ between the
      // cart and buy-now doors, and one of them could grow a variable name
      // without anyone thinking about who reads it.
      // An offer the shopper ticked changed or went away (AGL-3635): show
      // what is offered now and let them decide again.
      if (payload?.extrasChanged) {
        extras.reload()
        setMessage(String(payload?.error ?? ''))
        setStatus('error')
        return
      }
      // Card reader hardware needs the terms of sale ticked (AGL-4038): show
      // the boxes with the server's sentence.
      if (payload?.needsHardwareTerms) {
        setHardwareTermsAsked(true)
        setMessage(String(payload?.error ?? ''))
        setStatus('ask')
        return
      }
      // The pickup location or delivery time went away while the cart was
      // open (AGL-3624): ask again and let the shopper choose.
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
      // The merchant's rates differ by destination, so the server will not
      // price this cart until it knows one (AGL-1721). Reveal the field and
      // let the shopper answer; a store that never sends this never shows it.
      if (payload?.needsShippingCountry) {
        if (payload?.needsShippingPostalCode) setAskPostal(true)
        setShipCountries(
          (payload.shippingCountries as string[] | undefined)?.length
            ? (payload.shippingCountries as string[])
            : [...CommerceModel.CHECKOUT_SHIPPING_COUNTRIES],
        )
        setMessage(String(payload?.error ?? ''))
        setMessageForShipping(true)
        // An unserved destination is a real refusal and reads as one; being
        // asked the first time is not.
        setStatus(shipTo ? 'error' : 'ask')
        return
      }
      setMessage(String(payload?.error ?? ''))
      setStatus('error')
    } catch {
      setStatus('error')
    }
    // `cart` is a dependency because the payload above reads it: without it
    // the handler closes over whichever cart was current when it was created,
    // and a checkout started after a quantity change would report the OLD
    // subtotal and the OLD lines. The pre-AGL-1591 raw call had the same bug
    // in the `value` alone, where a wrong number is indistinguishable from a
    // right one.
  }, [hostId, cart, coupon, email, optIn, giftCard, creditCode, shipTo, shipPostal, status, siteFetch, extras.chosenIds, extras.reload, extras.credits.length, fulfillment.request, fulfillment.reload, hardwareTerms, hardwareTermsAsked, shopper.ready, shopper.code])

  if (!cart && load === 'loading') {
    return (
      <Box
        role="status"
        aria-busy="true"
        sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 2 }}
      >
        <CircularProgress size={18} />
        <Typography variant="body2" color="text.secondary">
          {'Loading your cart…'}
        </Typography>
      </Box>
    )
  }
  if (!cart && load === 'failed') {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
        {'Your cart could not be loaded. Refresh the page to try again.'}
      </Typography>
    )
  }
  if (!cart || cart.lines.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
        {emptyText || 'Your cart is empty.'}
      </Typography>
    )
  }
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, p: 2 }}>
      {cart.lines.map((line) => {
        // AGL-1726: resolve BEFORE the guard, never inside the `src`. A
        // stored value can be truthy and still resolve to nothing (a
        // malformed `media:` reference), and testing the raw string would
        // turn "no image" into an `<img>` with no `src` — a broken-image
        // icon where the placeholder belongs.
        const imageUrl = Aglyn.siteRelativeMediaSrc(line.imageUrl, { hostId })
        return (
        <Box
          key={lineKey(line)}
          sx={{ display: 'flex', gap: 1.5, alignItems: 'center' }}
        >
          {imageUrl ? (
            <Box
              component="img"
              src={imageUrl}
              {...storeImageSizing(imageUrl, '48px')}
              alt=""
              sx={{
                width: 48,
                height: 48,
                objectFit: 'cover',
                borderRadius: 1,
              }}
              // Deferred (AGL-2486). A 48px cart-line thumbnail is the
              // clearest case of the set: it can never be the LCP, and a
              // cart is usually below the fold or inside a panel.
              {...Aglyn.DEFERRED_IMAGE_ATTRIBUTES}
            />
          ) : (
            <Box
              sx={{
                width: 48,
                height: 48,
                bgcolor: 'action.hover',
                borderRadius: 1,
              }}
            />
          )}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" noWrap>
              {line.name}
            </Typography>
            {/* The choices wrap on their own line, so a long set (sizes, a name to print) is read in full. */}
            {line.variantLabel ? (
              <Typography
                variant="caption"
                color="text.secondary"
                component="div"
                sx={{ overflowWrap: 'anywhere' }}
              >
                {line.variantLabel}
              </Typography>
            ) : null}
            {line.useDayKey ? (
              <Typography variant="caption" color="text.secondary" component="div">
                {`For ${checkInDayLabel(line.useDayKey)}`}
              </Typography>
            ) : null}
            {/* The shopper's design and other records on the line (AGL-4289). */}
            {(line.details ?? []).map((detail, detailIndex) => (
              <Typography
                key={detailIndex}
                variant="caption"
                color="text.secondary"
                component="div"
                sx={{ overflowWrap: 'anywhere' }}
              >
                {detail.summary.length ? `${detail.title}: ${detail.summary.join(', ')}` : detail.title}
              </Typography>
            ))}
            <Typography variant="caption" color="text.secondary">
              {line.unavailable
                ? (line.problem ?? 'No longer available')
                : money(line.unitAmountCents)}
            </Typography>
          </Box>
          <TextField
            value={quantityDrafts[lineKey(line)] ?? line.quantity}
            onChange={(event) =>
              setQuantityDrafts((drafts) => ({
                ...drafts,
                [lineKey(line)]: event.target.value,
              }))
            }
            onBlur={() => commitQuantity(line)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commitQuantity(line)
            }}
            size="small"
            // Four digits fit (AGL-4205): a line goes up to 9,999.
            sx={{ width: (theme) => theme.spacing(10) }}
            slotProps={{ htmlInput: { inputMode: 'numeric' } }}
          />
          <Button
            size="small"
            color="error"
            onClick={() =>
              void onMutate({
                action: 'remove',
                productId: line.productId,
                variantId: line.variantId,
                ...(line.useDayKey ? { useDayKey: line.useDayKey } : {}),
                ...(line.modifiers?.length ? { modifiers: line.modifiers } : {}),
                ...(line.extensions?.length ? { extensions: line.extensions } : {}),
              })
            }
          >
            {'✕'}
          </Button>
        </Box>
        )
      })}
      <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
        <Typography variant="subtitle2">{'Subtotal'}</Typography>
        <Typography variant="subtitle2">{money(cart.subtotalCents)}</Typography>
      </Box>
      <CartExtras
        offers={extras.offers}
        chosen={extras.chosen}
        onToggle={extras.toggle}
        formatCents={feeMoney}
      />
      <CartFulfillmentChoice state={fulfillment} formatCents={feeMoney} />
      <Typography variant="caption" color="text.secondary">
        {fulfillment.method === 'shipping'
          ? 'Shipping and taxes are calculated at checkout.'
          : 'Taxes are calculated at checkout.'}
      </Typography>
      <TextField
        label="Email"
        type="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        size="small"
        helperText="For your receipt and order updates"
      />
      <FormControlLabel
        control={
          <Checkbox
            size="small"
            checked={optIn}
            onChange={(event) => setOptIn(event.target.checked)}
          />
        }
        label={
          <Typography variant="caption">
            {'Email me news and offers'}
          </Typography>
        }
      />
      {showCoupon ? (
        <>
          <TextField
            label="Coupon code"
            value={coupon}
            onChange={(event) => setCoupon(event.target.value)}
            size="small"
          />
          <TextField
            label="Gift card"
            value={giftCard}
            onChange={(event) => setGiftCard(event.target.value)}
            size="small"
            placeholder="GC-…"
          />
        </>
      ) : null}
      {extras.credits.length ? (
        // Drawn wherever the store takes a code, coupon field or not: a
        // member was emailed theirs and comes here to spend it (AGL-3640).
        <TextField
          label={`${extras.credits[0].label} code`}
          value={creditCode}
          onChange={(event) => setCreditCode(event.target.value)}
          size="small"
          slotProps={{ htmlInput: { 'data-testid': 'cart-credit-code' } }}
        />
      ) : null}
      {askedCountries && fulfillment.method === 'shipping' ? (
        <TextField
          select
          required
          label="Ship to"
          value={shipTo}
          onChange={(event) => {
            setShipTo(event.target.value)
            answerShipping()
          }}
          size="small"
          helperText="Shipping rates depend on where this is going"
        >
          {askedCountries.map((code) => (
            <MenuItem key={code} value={code}>
              {CommerceModel.CHECKOUT_SHIPPING_COUNTRY_NAMES[code] ?? code}
            </MenuItem>
          ))}
        </TextField>
      ) : null}
      {askPostal && fulfillment.method === 'shipping' ? (
        <TextField
          label="Postal code"
          value={shipPostal}
          onChange={(event) => {
            setShipPostal(event.target.value)
            answerShipping()
          }}
          size="small"
          helperText="Carrier rates depend on the postal code"
          slotProps={{ htmlInput: { autoComplete: 'shipping postal-code', maxLength: 12 } }}
        />
      ) : null}
      {cart.hardwareTerms || hardwareTermsAsked ? (
        <HardwareTermsConsent answer={hardwareTerms} onChange={setHardwareTerms} />
      ) : null}
      {status === 'paused' || status === 'ask' || status === 'unconfigured' ? (
        <Alert severity="info">{message}</Alert>
      ) : null}
      {status === 'error' ? (
        <Alert severity="error">
          {message || 'Checkout is unavailable right now.'}
        </Alert>
      ) : null}
      <Button
        variant="contained"
        color="primary"
        disabled={
          status === 'sending' ||
          cart.lines.every((line) => line.unavailable) ||
          // No payments on this deployment: every further click gets the same
          // 501, so the control latches off rather than inviting a retry that
          // cannot succeed (AGL-2019).
          status === 'unconfigured' ||
          // Asked but unanswered: the server would only refuse again.
          (fulfillment.method === 'shipping' && askedCountries !== null && !shipTo) ||
          (fulfillment.method === 'shipping' && askPostal && !shipPostal.trim()) ||
          // Pickup needs a location, delivery a zone and a time (AGL-3624).
          !fulfillment.ready ||
          // Card reader hardware: both boxes ticked (AGL-4038).
          ((Boolean(cart.hardwareTerms) || hardwareTermsAsked) && !hardwareTermsAnswered(hardwareTerms))
        }
        onClick={handleCheckout}
      >
        {status === 'sending'
          ? // "Redirecting" stops being true the moment the form opens in
            // place (AGL-1944).
            nativeCheckout
            ? 'Opening…'
            : 'Redirecting…'
          : checkoutLabel || 'Checkout'}
      </Button>
      {nativeCheckout ? (
        <Suspense fallback={<StorefrontPaymentElementFallback />}>
          <StorefrontPaymentElement
            clientSecret={nativeCheckout.clientSecret}
            publishableKey={nativeCheckout.publishableKey}
            stripeAccount={nativeCheckout.stripeAccount}
            wallets={nativeCheckout.wallets}
            payLabel={checkoutLabel || 'Pay now'}
            defaultEmail={email}
            // An expired or unloadable session is replaced, never replayed:
            // the old attempt key would hand back the dead session.
            onRestart={() => {
              attemptKey.current = ''
              setNativeCheckout(null)
              void handleCheckout()
            }}
            // The session is left open on cancel, deliberately: it is what the
            // AGL-323 abandoned-cart recovery emails are built on, and expiring
            // it would be a write against the merchant's Stripe account made
            // from a browser.
            onCancel={() => setNativeCheckout(null)}
          />
        </Suspense>
      ) : null}
    </Box>
  )
}

/**
 * Cart block (AGL-293): 'button' renders a badge icon + slide-out
 * drawer for app bars; 'inline' renders the full cart for a cart page.
 * Lines live server-side (cookie cart); every mutation re-resolves
 * prices. Other blocks broadcast CART_UPDATED_EVENT to refresh badges.
 */
const Cart = forwardRef<HTMLDivElement, CartProps>((props, ref) => {
  const { variant, checkoutLabel, showCoupon, emptyText, ...rest } = props
  // Node styles ride the renderer-merged sx; recompose (stack.ts pattern).
  const nodeSx = Array.isArray(props['sx']) ? props['sx'] : [props['sx']]
  const { hostId } = Aglyn.useSite()
  const siteFetch = Aglyn.useSiteFetch()
  const shopper = useShopperCurrency()
  const currencyParam = cartCurrencyParam(shopper)
  const [cart, setCart] = useState<CartView | null>(null)
  const [load, setLoad] = useState<CartLoad>('loading')
  const [open, setOpen] = useState(false)

  // Closes the merchant's ecommerce funnel (AGL-1641). Stripe returns a cart
  // checkout to the page it started on — this one — so the `purchase` that
  // `begin_checkout` above has never had a counterpart to is reported here.
  // No-ops on every ordinary render: the hook returns immediately unless the
  // URL carries `?order=success&session_id=…`.
  useStorefrontPurchaseEvent(hostId, siteFetch)

  const refresh = useCallback(async () => {
    if (!hostId) return
    try {
      const response = await fetch(cartReadUrl(hostId, currencyParam))
      if (response.ok) {
        setCart(await response.json())
        setLoad('loaded')
      } else {
        setLoad((current) => (current === 'loaded' ? current : 'failed'))
      }
    } catch {
      // Badge silently stays stale offline; a cart never read says so.
      setLoad((current) => (current === 'loaded' ? current : 'failed'))
    }
  }, [hostId, currencyParam])

  useEffect(() => {
    void refresh()
    const handler = () => void refresh()
    window.addEventListener(CART_UPDATED_EVENT, handler)
    return () => window.removeEventListener(CART_UPDATED_EVENT, handler)
  }, [refresh])

  /**
   * Has THIS opening of the cart already been reported? A drawer that is
   * closed and reopened is a second view; a re-render, a badge refresh or a
   * quantity edit inside an already-open drawer is not.
   */
  const viewReported = useRef(false)

  /**
   * `view_cart` — the funnel step between `add_to_cart` and `begin_checkout`.
   *
   * Fired on the cart being SEEN, which is why it hangs off `open` rather off
   * mount: the button variant renders a badge on every page of a storefront,
   * and reporting a view there would have made "opened the cart" a synonym for
   * "loaded a page" and the checkout rate a fraction of pageviews.
   *
   * Deferred until the lines have actually arrived. The cart is fetched, so a
   * drawer opened while that request is in flight has nothing to describe yet
   * — reporting then would send an empty `items` and a zero `value` for a cart
   * that in fact had both. An empty cart never reports at all: there is no
   * view of nothing, and counting it would put every idle badge click into the
   * denominator of the checkout rate.
   */
  useEffect(() => {
    const onScreen = variant === 'inline' || open
    if (!onScreen) {
      viewReported.current = false
      return
    }
    if (viewReported.current || !cart || cart.lines.length === 0) return
    viewReported.current = true
    trackEvent(
      'view_cart',
      buildViewCartParams({
        // The server's subtotal, so this and the `begin_checkout` the same
        // cart sends describe one cart at one size.
        value: cart.subtotalCents / 100,
        items: cartAnalyticsItems(cart),
      }),
    )
  }, [variant, open, cart])

  const mutate = useCallback(
    async (body: Record<string, unknown>) => {
      if (!hostId) return
      const response = await siteFetch('/api/commerce/cart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostId, ...body, ...(currencyParam ? { currency: currencyParam } : {}) }),
      })
      if (response.ok) {
        setCart(await response.json())
        window.dispatchEvent(new Event(CART_UPDATED_EVENT))
      }
    },
    [hostId, siteFetch, currencyParam],
  )

  if (!hostId) {
    return (
      <Box
        ref={ref}
        {...rest}
        sx={[
          {
            p: variant === 'inline' ? 3 : 1,
            border: '1px dashed',
            borderColor: 'divider',
            borderRadius: 1,
            color: 'text.secondary',
            fontSize: 13,
            fontFamily: 'system-ui, sans-serif',
            display: 'inline-block',
          },
          ...nodeSx,
        ]}
      >
        {variant === 'inline' ? 'Cart — lines render here' : '🛒 Cart'}
      </Box>
    )
  }

  if (variant === 'inline') {
    return (
      <Box ref={ref} {...rest}>
        <CartReadPreload hostId={hostId} />
        <CheckoutReturnNotice hostId={hostId} siteFetch={siteFetch} />
        <CartLines
          hostId={hostId}
          cart={cart}
          load={load}
          showCoupon={showCoupon}
          checkoutLabel={checkoutLabel}
          emptyText={emptyText}
          onMutate={mutate}
        />
      </Box>
    )
  }

  return (
    <Box ref={ref} {...rest} sx={[{ display: 'inline-flex' }, ...nodeSx]}>
      <CheckoutReturnNotice hostId={hostId} siteFetch={siteFetch} />
      {/* Inherits the color around it, as the header's other icons do:
          the default gray vanished on a dark photo and ignored a header's
          own color (AGL-4200). */}
      <IconButton aria-label="Cart" color="inherit" onClick={() => setOpen(true)}>
        <Badge badgeContent={cart?.count ?? 0} color="primary">
          <SvgIcon>
            <path d={mdiCartOutline.path} />
          </SvgIcon>
        </Badge>
      </IconButton>
      <Drawer anchor="right" open={open} onClose={() => setOpen(false)}>
        <Box sx={{ width: { xs: '85vw', sm: 380 } }}>
          <Typography variant="h6" sx={{ p: 2, pb: 0 }}>
            {'Your cart'}
          </Typography>
          <CartLines
            hostId={hostId}
            cart={cart}
            load={load}
            showCoupon={showCoupon}
            checkoutLabel={checkoutLabel}
            emptyText={emptyText}
            onMutate={mutate}
          />
        </Box>
      </Drawer>
    </Box>
  )
})
Cart.displayName = 'AglynCart'

export const schema: Aglyn.ComponentSchema<CartProps> = {
  $id: ID,
  pluginId: BUNDLE_ID,
  displayName: 'Cart',
  description:
    'The shopping cart — a badge icon with a slide-out drawer, or the full cart page.',
  category: Aglyn.ComponentCategory.COMMERCE,
  icon: { path: mdiCartOutline.path, sx: { color: '#2e7d32' } },
  flags: { selfClosing: Aglyn.FEATURE_FLAG.ENABLED },
  attributes: [
    {
      name: 'variant',
      label: 'Style',
      description: 'Icon-with-drawer for app bars, or the full inline cart.',
      component: Aglyn.FieldComponentType.SELECT,
      options: [
        { value: 'button', label: 'Icon + drawer' },
        { value: 'inline', label: 'Inline (cart page)' },
      ],
    },
    {
      name: 'checkoutLabel',
      label: 'Checkout label',
      description: 'Defaults to "Checkout".',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      // The PROP KEY stays `showCoupon` — it is persisted in every saved page
      // that uses this component, and renaming it would blank the control on
      // all of them. Only what the merchant reads changes.
      name: 'showCoupon',
      // ONE CONTROL, TWO FEATURES, AND IT ONLY NAMED ONE. This checkbox gates
      // the gift-card field as well as the coupon field, so a merchant who
      // wanted gift cards had no reason to look here — gift cards are only
      // redeemable in the cart, and this is the switch that shows the box.
      // A control named for one feature that also gates another is how a
      // shipped feature stays invisible.
      label: 'Show coupon and gift card fields',
      description:
        'One checkbox for both. Coupon codes and gift cards are managed on ' +
        'the Products page.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      name: 'emptyText',
      label: 'Empty text',
      description: 'Copy when the cart is empty.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
  ],
}

export const presets: Aglyn.PresetSchema[] = [
  {
    $id: generatePresetId(ID, 'button'),
    type: Aglyn.NodeType.PRESET,
    displayName: 'Cart button',
    pluginId: BUNDLE_ID,
    description: 'Badge icon with a slide-out cart drawer',
    category: Aglyn.ComponentCategory.COMMERCE,
    icon: { path: mdiCartOutline.path, sx: { color: '#2e7d32' } },
    data: {
      $id: null,
      componentId: ID,
      pluginId: BUNDLE_ID,
      props: { variant: 'button' },
    },
  },
  {
    $id: generatePresetId(ID, 'inline'),
    type: Aglyn.NodeType.PRESET,
    displayName: 'Cart page',
    pluginId: BUNDLE_ID,
    description:
      'Full cart with quantities, coupon, gift card, and checkout',
    category: Aglyn.ComponentCategory.COMMERCE,
    icon: { path: mdiCartOutline.path, sx: { color: '#2e7d32' } },
    data: {
      $id: null,
      componentId: ID,
      pluginId: BUNDLE_ID,
      props: { variant: 'inline', showCoupon: true },
    },
  },
]

export default Cart
