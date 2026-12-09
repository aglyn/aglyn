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
  trackEvent,
  trackEventBeforeNavigation,
  type AnalyticsItem,
} from '@aglyn/aglyn/app-utils/analytics-events'
import { isPaymentsNotConfigured } from '@aglyn/aglyn/app-utils/payments-configured'
import { storefrontPaymentsNotConfiguredText } from '../constants/storefront-payments'
import * as CommerceModel from '../model'
import { mdiTagOutline } from '@aglyn/shared-data-mdi'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import MenuItem from '@mui/material/MenuItem'
import Skeleton from '@mui/material/Skeleton'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import {
  Children,
  Suspense,
  forwardRef,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { BUNDLE_ID } from '../constants/bundle-common'
import { generatePresetId } from '../utils/generate-preset-id'
import { useStorefrontPurchaseEvent } from '../utils/use-storefront-purchase-event'
import { addToCart } from '../utils/add-to-cart'
import { storeImageSizing } from './store-image-sizing'
import { CartFulfillmentChoice, useCartFulfillment } from './cart-fulfillment'
import {
  HardwareTermsConsent,
  hardwareTermsAnswered,
  NO_HARDWARE_TERMS_ANSWER,
  type HardwareTermsAnswer,
} from './hardware-terms-consent'
import { ID as PRODUCT_REVIEWS_ID } from './product-reviews'
import { ID as RELATED_PRODUCTS_ID } from './related-products'
import { readLocalWishlist, toggleWishlist } from './wishlist'
import { StorefrontPaymentElementFallback } from './storefront-payment-element-fallback'
import { CheckoutReturnNotice } from './checkout-return-notice'
import { useShopperCurrency } from './shopper-currency'
import { zonedDayKey } from '@aglyn/shared-util-timestamp/zoned-time'

/**
 * The Payment Element (AGL-1944), behind a lazy boundary rather than a plain
 * import. Stripe.js and its React wrapper are a large dependency, the flag is
 * OFF, and a static import would put the whole SDK into the bundle of every
 * product page on every published site to serve a code path no shopper reaches.
 * Split, it is fetched by the shoppers who actually get the in-page form.
 */
const StorefrontPaymentElement = lazy(() =>
  import('./storefront-payment-element').then((module) => ({
    default: module.StorefrontPaymentElement,
  })),
)

// Component ids are persisted in screen documents; never rename.
export const ID: Aglyn.ComponentId = 'product-detail'

export interface ProductDetailProps {
  /** Product slug; blank resolves from /products/{slug} in the URL. */
  slug?: string
  buyLabel?: string
  /** Hide the description block (design it separately with tokens). */
  hideDescription?: boolean
  /** Offer a discount/coupon code field before the buy button. */
  showCoupon?: boolean
  /**
   * A "Details" panel under the description: the facts the product record
   * holds — its kind (digital, service), the choices it comes in, the
   * selected variant's SKU, its tags. Never a fact the record does not hold.
   * Off by default, so a page that already places this block keeps its shape.
   */
  showDetails?: boolean
  /**
   * A "Shipping & returns" panel: how it is delivered (shipping priced at
   * checkout, or delivered digitally), and the store's own return window
   * when the store takes returns of this kind of product. Off by default.
   */
  showShipping?: boolean
  /**
   * How the shopper picks options and add-ons (AGL-4205): `menus`, the
   * drop-downs and check boxes every page had, or `cards`, the product
   * builder — a picture card per choice with its price and note, combos that
   * fold out what they include, and a running total. Absent reads as menus,
   * so no existing page changes shape.
   */
  choiceStyle?: 'menus' | 'cards'
  /** The free-mockup button's words (AGL-4205); "Get a free mockup" when blank. */
  mockupLabel?: string
  /**
   * What the site builder dropped into the block (AGL-4205): the request
   * form a free mockup opens. Shown only for a product that offers mockups.
   */
  children?: ReactNode
}

interface DetailVariant {
  id: string
  options?: Record<string, string>
  /** `null` while the product is listed before it has a price (AGL-3676). */
  priceUsd: number | null
  compareAtPriceUsd?: number
  /** The merchant's own price per currency (AGL-4248), major units. */
  fixedPrices?: Record<string, number>
  soldOut: boolean
  imageUrl?: string
  sku?: string
  /** The buyer may choose the day they will use it (AGL-4043). */
  asksUseDate?: true
  /** A short line on the variant's picture card (AGL-4205). */
  note?: string
}

/** What the page says where a variant with no price yet would show one (AGL-3676). */
const PRICE_COMING_SOON_LABEL = 'Price coming soon'

interface Detail {
  id: string
  name: string
  slug: string
  description?: string
  type?: CommerceModel.ProductType
  tags?: string[]
  mediaUrls: string[]
  /**
   * Each photo's version and pixel width, keyed by the stored value, read by
   * the server off its library document (`withProductImageFacts`).
   */
  mediaFacts?: Record<string, { version?: string; width?: number }>
  options: CommerceModel.ProductOption[]
  variants: DetailVariant[]
  /** Recurring billing (AGL-303); framing + buyer choice on the PDP. */
  subscription?: { interval: 'month' | 'year'; trialDays?: number }
  /** Buyer picks one-time or subscribe at the same price (AGL-545). */
  subscriptionOptional?: boolean
  /** The store's time zone, when a variant asks for a use day (AGL-4043). */
  useDayTimeZone?: string
  /**
   * The add-ons the page offers (AGL-4100): only groups shown on the
   * website ever arrive here.
   */
  modifierGroups?: CommerceModel.ProductModifierGroup[]
  /** The page offers "Get a free mockup" (AGL-4205). */
  mockupRequests?: true
  /** The store has paused online orders: prices show, nothing can be bought. */
  onlineOrdersPaused?: true
}

/**
 * The use-day picker (AGL-4043), in its own chunk: only a product whose
 * variant asks for a day downloads the date picker.
 */
const UseDayPicker = lazy(() => import('./use-day-picker'))

/**
 * The add-on pickers (AGL-4100), in their own chunk: only a product with
 * add-ons on the website downloads them.
 */
const ProductAddOns = lazy(() => import('./product-add-ons'))

/**
 * The picture cards (AGL-4205), in their own chunk: only a page set to show
 * its choices as cards downloads them.
 */
const ProductChoiceCards = lazy(() => import('./product-choice-cards'))

/**
 * The free mockup's button and the request form it opens (AGL-4205), in their
 * own chunk: only a product that offers one, or the canvas, downloads it.
 */
const ProductBuilderMockup = lazy(() => import('./product-builder-mockup'))

/**
 * The builder's sticky summary bar: total, every pick, quantity and the buy
 * buttons, in its own chunk: only a page that shows cards downloads it.
 */
const ProductBuilderSummary = lazy(() => import('./product-builder-summary'))

/** The free-mockup button's words when the site builder typed none (as the mockup chunk's default). */
const MOCKUP_LABEL_FALLBACK = 'Get a free mockup'

/** The back-in-stock alert, only on a sold-out variant (split out for AGL-4205). */
const ProductRestockNotify = lazy(() => import('./product-restock-notify'))

/** The Details and Shipping & returns folds (AGL-4205: split out), only where switched on. */
const ProductDetailPanels = lazy(() => import('./product-detail-panels'))


const SAMPLE: Detail = {
  id: 'sample',
  name: 'Sample product',
  slug: '#',
  description: 'Drop this block on your product page template.',
  mediaUrls: [],
  options: [{ name: 'Size', values: ['S', 'M', 'L'] }],
  variants: [
    { id: 'a', options: { Size: 'S' }, priceUsd: 29, soldOut: false },
    { id: 'b', options: { Size: 'M' }, priceUsd: 29, soldOut: false },
    { id: 'c', options: { Size: 'L' }, priceUsd: 32, soldOut: true },
  ],
}

/**
 * The GA4 `items` entry for one line of this product.
 *
 * `item_id` is the PRODUCT id and never the variant's, matching the
 * `view_item` above and the cart's lines below: GA joins the funnel on that
 * id, and a `begin_checkout` keyed on a variant would report a product nothing
 * else on the storefront had ever mentioned.
 *
 * `price` is the resolved variant's, which arrived from the server's product
 * payload — the same figure `checkout` prices the charge from, so the reported
 * value and the amount Stripe collects come from one source.
 */
function buyItem(
  product: Detail,
  variant: DetailVariant | undefined,
  quantity: number,
  /** What one unit costs with its add-ons (AGL-4100), when the page has some. */
  unitCents?: number,
): AnalyticsItem {
  return {
    item_id: product.id,
    item_name: product.name,
    price:
      unitCents !== undefined && typeof variant?.priceUsd === 'number'
        ? unitCents / 100
        : (variant?.priceUsd ?? undefined),
    quantity,
  }
}

/**
 * The page's add-ons for the variant picked (AGL-4100): whether every
 * required group is answered — the server's own check, run on the groups the
 * page was sent — and what the picks so far add to one unit, for the live
 * price. Display only; every sale door prices them again from the product.
 */
export function productPageAddOns(
  product: Pick<Detail, 'name' | 'modifierGroups'>,
  picks: readonly CommerceModel.ModifierSelection[],
  variantId: string | undefined,
): ProductPageAddOns {
  const groups = product.modifierGroups ?? []
  if (!groups.length) return { ready: true, extraCents: 0, quoted: [] }
  const source = { name: product.name, modifierGroups: groups }
  // Answered is answered with a quoted pick too: the free mockup carries it.
  const checked = CommerceModel.resolveLineModifiers(source, picks, variantId, { allowQuoted: true })
  // A quoted pick adds nothing: the running total leaves it out.
  const extraCents = CommerceModel.soldLineModifiers(source, picks, variantId).reduce(
    (sum, modifier) => sum + modifier.priceCents,
    0,
  )
  const quoted = CommerceModel.quotedPicks(groups, picks).map((option) => option.name)
  return checked.ok
    ? { ready: true, extraCents, quoted }
    : { ready: false, extraCents, quoted, ...(checked.error ? { error: checked.error } : {}) }
}

/**
 * The picture the builder shows for the picks: in a group set to show its
 * pick as the main picture, the picked choice's picture, the last such group
 * winning. Empty when none applies, and the variant's own picture shows.
 */
export function builderPreviewImage(
  groups: readonly CommerceModel.ProductModifierGroup[],
  picks: readonly CommerceModel.ModifierSelection[],
): string {
  let preview = ''
  for (const group of CommerceModel.shownModifierGroups(groups, picks)) {
    if (group.previewOnPick !== true) continue
    for (const option of group.options) {
      if (option.imageUrl && picks.some((pick) => pick.groupId === group.id && pick.optionId === option.id)) {
        preview = option.imageUrl
      }
    }
  }
  return preview
}

/** The address's prefixes for a build: `o.Size=10x10`, `a.<group>=<choice>.<choice>`. */
const BUILD_OPTION_PREFIX = 'o.'
const BUILD_ADD_ON_PREFIX = 'a.'

/**
 * The address with the build in it (the builder), so a link reopens the
 * same picks: each option as picked and each group's choices, by id. Other
 * parameters stay. A write-in's answer is never put in an address.
 */
export function builderSearch(
  search: string,
  selections: Readonly<Record<string, string>>,
  picks: readonly CommerceModel.ModifierSelection[],
  groups: readonly CommerceModel.ProductModifierGroup[],
): string {
  const params = new URLSearchParams(search)
  for (const key of [...params.keys()]) {
    if (key.startsWith(BUILD_OPTION_PREFIX) || key.startsWith(BUILD_ADD_ON_PREFIX)) params.delete(key)
  }
  for (const [name, value] of Object.entries(selections)) {
    if (value) params.set(`${BUILD_OPTION_PREFIX}${name}`, value)
  }
  for (const group of groups) {
    if (CommerceModel.modifierGroupIsWriteIn(group)) continue
    const ids = picks.filter((pick) => pick.groupId === group.id).map((pick) => pick.optionId)
    if (ids.length) params.set(`${BUILD_ADD_ON_PREFIX}${group.id}`, ids.join('.'))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

/**
 * The build an address names, kept to what the product offers: option
 * values it sells, choices its groups hold, no more per group than the
 * group takes, and no pick in a group its choices do not show.
 */
export function builderFromSearch(
  search: string,
  product: Pick<Detail, 'options' | 'modifierGroups'>,
): { selections: Record<string, string>; picks: CommerceModel.ModifierSelection[] } {
  const params = new URLSearchParams(search)
  const selections: Record<string, string> = {}
  for (const option of product.options ?? []) {
    const value = params.get(`${BUILD_OPTION_PREFIX}${option.name}`)
    if (value && (option.values ?? []).includes(value)) selections[option.name] = value
  }
  const groups = product.modifierGroups ?? []
  const picks: CommerceModel.ModifierSelection[] = []
  for (const group of groups) {
    if (CommerceModel.modifierGroupIsWriteIn(group)) continue
    const named = (params.get(`${BUILD_ADD_ON_PREFIX}${group.id}`) ?? '').split('.')
    const ids = group.options.map((option) => option.id).filter((id) => named.includes(id)).slice(0, group.max)
    for (const optionId of ids) picks.push({ groupId: group.id, optionId })
  }
  return { selections, picks: CommerceModel.withoutHiddenPicks(groups, picks) }
}

/** The page's add-ons as {@link productPageAddOns} reads them. */
export interface ProductPageAddOns {
  /** Every required group answered (a quoted pick answers it). */
  ready: boolean
  /** What the priced picks add to one unit; quoted picks add nothing. */
  extraCents: number
  /** The quoted picks' names: while any is picked the line cannot be bought, only sent for a mockup. */
  quoted: string[]
  error?: string
}

/**
 * What the page says while a quoted choice is picked: the shop prices it in
 * the quote, so the free mockup is the way on. The same words checkout uses.
 */
export function productPageQuotedNote(quoted: readonly string[], mockupLabel?: string): string {
  if (!quoted.length) return ''
  const names =
    quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`
  const verb = quoted.length === 1 ? 'is' : 'are'
  // Without a mockup to send, the note only says why the buttons are off.
  return mockupLabel === undefined
    ? `${names} ${verb} priced in your quote.`
    : `${names} ${verb} priced in your quote: use ${mockupLabel.trim() || 'Get a free mockup'}.`
}

/**
 * What the picks add to one unit in the shopper's currency (AGL-4248): each
 * add-on converted on its own, its fixed amount winning, as the cart and
 * checkout price it.
 */
export function productPageAddOnsMinor(
  product: Pick<Detail, 'name' | 'modifierGroups'>,
  picks: readonly CommerceModel.ModifierSelection[],
  variantId: string | undefined,
  amountMinor: (baseCents: number, fixedMinor?: Record<string, number>) => number,
): number {
  const groups = product.modifierGroups ?? []
  if (!groups.length) return 0
  return CommerceModel.soldLineModifiers({ modifierGroups: groups }, picks, variantId).reduce(
    (sum, modifier) => {
      const option = groups
        .find((group) => group.id === modifier.groupId)
        ?.options.find((entry) => entry.id === modifier.optionId)
      return sum + amountMinor(modifier.priceCents, option?.fixedPriceCents)
    },
    0,
  )
}

/** How one option is offered on the page. */
export interface OptionPresentation {
  name: string
  /** The values a shopper can actually get, in the option's own order. */
  values: string[]
  /**
   * `select` only when there is a real choice — two or more values that
   * variants carry; `text` for the one value every variant has ("Scent:
   * Lavender"); `hidden` for an option with no value at all.
   */
  mode: 'select' | 'text' | 'hidden'
}

/**
 * Which options are a CHOICE (AGL-3676 follow-up). A select with one entry —
 * or with entries no variant carries — is not a choice, and on a live store
 * it read as a broken control: an AI-built candle listed a "Scent" select
 * that offered nothing to pick. Decided from the variants, which are what is
 * sold: an option's values count only where a variant carries them, and only
 * when no variant names the option at all do its listed values stand in —
 * and then as a choice only when there are several variants to choose among.
 */
export function optionPresentation(
  options: readonly CommerceModel.ProductOption[],
  variants: ReadonlyArray<Pick<DetailVariant, 'options'>>,
): OptionPresentation[] {
  return options.map((option) => {
    const listed = [
      ...new Set(
        (option.values ?? []).map((value) => String(value).trim()).filter(Boolean),
      ),
    ]
    const carried = new Set(
      variants
        .map((variant) => variant.options?.[option.name])
        .filter(
          (value): value is string => typeof value === 'string' && value.trim() !== '',
        ),
    )
    const values = carried.size
      ? [
          ...listed.filter((value) => carried.has(value)),
          ...[...carried].filter((value) => !listed.includes(value)),
        ]
      : variants.length > 1 || listed.length === 1
        ? listed
        : []
    return {
      name: option.name,
      values,
      mode: values.length >= 2 ? 'select' : values.length === 1 ? 'text' : 'hidden',
    }
  })
}

/** The selections a page opens on: the first variant on sale, else the first. */
function initialSelections(
  product: Pick<Detail, 'variants'> | undefined,
): Record<string, string> {
  const first =
    product?.variants.find((variant) => !variant.soldOut) ?? product?.variants[0]
  return { ...(first?.options ?? {}) }
}

function slugFromLocation(): string {
  if (typeof window === 'undefined') return ''
  const match = window.location.pathname.match(/\/products\/([^/?#]+)/)
  return match ? decodeURIComponent(match[1]) : ''
}

/**
 * Product detail block (AGL-292): gallery, option pickers that resolve
 * the variant (price/media/stock follow), quantity, and a buy button
 * that charges through the server-priced checkout with the selected
 * variant. Resolves its product from the /products/{slug} URL unless a
 * slug prop pins it; sample data on the inert canvas.
 */
const ProductDetail = forwardRef<HTMLDivElement, ProductDetailProps>(
  (props, ref) => {
    const {
      slug: slugProp,
      buyLabel,
      hideDescription,
      showCoupon,
      showDetails,
      showShipping,
      choiceStyle,
      mockupLabel,
      children,
      ...rest
    } = props
    /** The product builder (AGL-4205): choices as picture cards. */
    const cards = choiceStyle === 'cards'
    // Node styles ride the renderer-merged sx; recompose (stack.ts pattern).
    const nodeSx = Array.isArray(props['sx']) ? props['sx'] : [props['sx']]
    const site = Aglyn.useSite()
    const siteFetch = Aglyn.useSiteFetch()
    const { hostId } = site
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
    const [addOns, setAddOns] = useState<CommerceModel.ModifierSelection[]>([])
    /** Each press of the summary bar's mockup button (cards): opens the request form. */
    const [mockupSignal, setMockupSignal] = useState(0)
    /** Why the cart refused the line, when it did. */
    const [addRefusal, setAddRefusal] = useState('')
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
    const template = Boolean(site.preview && hostId && !slugProp && !slugFromLocation())
    const [previewSlug, setPreviewSlug] = useState<string | null>(null)
    useEffect(() => {
      if (!template) return
      let active = true
      void import('./product-preview-slug')
        .then((module) => module.firstListedProductSlug(String(hostId)))
        .then((found) => active && setPreviewSlug(found))
      return () => {
        active = false
      }
    }, [template, hostId])
    const slug = slugProp || slugFromLocation() || previewSlug || ''

    useEffect(() => {
      if (hostId && resolvedId) {
        setWishlisted(readLocalWishlist(hostId).includes(resolvedId))
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hostId, detail])

    useEffect(() => {
      if (!hostId || !slug) return
      // Already delivered with the page (AGL-659) — refetching the identical
      // payload on hydrate would just be a wasted round trip per visitor.
      if (seededProduct && seededProduct.slug === slug) return
      let active = true
      void fetch(
        `/api/commerce/product?hostId=${encodeURIComponent(hostId)}` +
          `&slug=${encodeURIComponent(slug)}`,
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
            trackEvent('view_item', {
              items: [{ item_id: product.id, item_name: product.name }],
            })
            setSelections(initialSelections(product))
            setAddOns([])
          }
        })
        .catch(() => {
          if (active) setDetail('missing')
        })
      return () => {
        active = false
      }
    }, [hostId, slug])

    const resolvedId =
      hostId && detail && detail !== 'missing' ? detail.id : null
    // The template in Preview of a store with no listed product: the sample.
    const previewSample = template && previewSlug === ''
    const resolved: Detail | null = hostId && !previewSample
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
    const galleryColumnRef = useRef<HTMLDivElement | null>(null)
    const [stickyTop, setStickyTop] = useState(16)
    // Pinned (cards, wide screens): square, and short enough to leave room for the thumbnails.
    const pinnedWidth = cards
      ? { xs: '100%', md: `min(100%, calc(100vh - ${stickyTop + 96}px))` }
      : '100%'
    useEffect(() => {
      const column = galleryColumnRef.current
      if (!cards || !column) return
      let restore: () => void = () => undefined
      let gone = false
      let measure: () => void = () => undefined
      void import('./sticky-ancestors').then(({ releaseClippingAncestors, stickyTopOffset }) => {
        if (gone) return
        restore = releaseClippingAncestors(column)
        measure = () => setStickyTop(stickyTopOffset(column.ownerDocument))
        measure()
        window.addEventListener('resize', measure)
      })
      return () => {
        gone = true
        restore()
        window.removeEventListener('resize', measure)
      }
    }, [cards])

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

    // Add to cart (AGL-293) beside instant buy; badge refresh via event.
    const handleAddToCart = async () => {
      // A required add-on unanswered is refused here, before any request
      // (AGL-4100); the button says so too.
      if (!hostId || !resolved || !variant || !pageAddOns.ready || buyBlocked) return
      setAdded(false)
      setAddRefusal('')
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
        item: buyItem(resolved, variant, quantity, addOnGroups.length ? unitCents : undefined),
        onRefused: setAddRefusal,
      })
      if (ok) setAdded(true)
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

    if (hostId && !previewSample && detail === null) {
      return (
        <Box ref={ref} {...rest} sx={[{ display: 'flex', gap: 3 }, ...nodeSx]}>
          <Skeleton variant="rectangular" width={320} height={320} />
          <Box sx={{ flex: 1 }}>
            <Skeleton width="60%" height={36} />
            <Skeleton width="25%" />
            <Skeleton width="90%" />
          </Box>
        </Box>
      )
    }
    if (!resolved) {
      return (
        <Box ref={ref} {...rest} sx={[{ p: 3 }, ...nodeSx]}>
          <Typography variant="body2" color="text.secondary">
            {'Product not found.'}
          </Typography>
        </Box>
      )
    }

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
    // Deliberately NOT applied to `resolved.mediaUrls` wholesale: the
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
        hostId,
        version: value ? resolved.mediaFacts?.[value]?.version : undefined,
      })
    const photoWidth = (value: string | undefined) =>
      value ? resolved.mediaFacts?.[value]?.width : undefined
    const galleryValue =
      (activeImage !== null ? resolved.mediaUrls[activeImage] : undefined) ??
      // The builder: a pick set to show as the main picture shows what was built.
      ((cards && builderPreviewImage(resolved.modifierGroups ?? [], addOns)) || undefined) ??
      variant?.imageUrl ??
      resolved.mediaUrls[0]
    const galleryImage = photoSrc(galleryValue)
    const presentedOptions = optionPresentation(resolved.options, resolved.variants)

    // Subscription framing (AGL-545): subscription-only products price as
    // $X/mo|/yr with a "Subscribe" button; subscriptionOptional products
    // surface the one-time/subscribe toggle instead. Same price either way
    // — the server re-prices from the product doc regardless.
    const subscription = resolved.subscription
    const intervalSuffix = subscription?.interval === 'year' ? '/yr' : '/mo'
    const subscribing =
      Boolean(subscription) &&
      (!resolved.subscriptionOptional || billing === 'subscribe')
    // Listed before it has a price (AGL-3676): no price to show and nothing
    // to buy; every sale door would refuse it anyway.
    const priced = typeof variant?.priceUsd === 'number'
    // The add-ons are offered where they can be priced, and on a product that
    // offers a free mockup, whose request carries them (AGL-4205).
    // Live, the button shows only where the block holds a request form to
    // open; on the canvas the block shows the space to drop one in.
    const hasRequestForm = Children.toArray(children).length > 0
    const offersMockup = hostId
      ? resolved.mockupRequests === true && hasRequestForm
      : resolved.mockupRequests === true || hasRequestForm
    const showAddOns = addOnGroups.length > 0 && (priced || offersMockup)
    // Where the buy buttons are, while online orders are paused.
    const pausedNote = CommerceModel.onlineOrdersPausedNote(offersMockup ? (mockupLabel ?? '') : undefined)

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
            name: resolved.name,
            ...(resolved.description
              ? { description: resolved.description }
              : {}),
            ...(resolved.mediaUrls.length
              ? { image: resolved.mediaUrls }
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

    // The buy buttons, in the row under the choices, or in the builder's summary bar.
    const buyButtons = (
      <>
            {/* The cart bills once (AGL-4280): while this sale is a
            subscription, Subscribe is the only way to buy it. */}
        {subscribing ? null : (
          <Button
            variant="outlined"
            color="primary"
            size="large"
            disabled={!hostId || !priced || variant?.soldOut || !pageAddOns.ready || buyBlocked}
            onClick={handleAddToCart}
          >
            {added ? 'Added ✓' : 'Add to cart'}
          </Button>
        )}
        <Button
          variant="contained"
          color="primary"
          size="large"
          disabled={
            !hostId ||
            !priced ||
            status === 'sending' ||
            variant?.soldOut ||
            // A required add-on unanswered (AGL-4100).
            !pageAddOns.ready ||
            // A choice priced in the quote, or online orders paused: the
            // free mockup (or contacting the store) is the way on.
            buyBlocked ||
            // No payments on this deployment: the same 501 every time, so
            // the control latches off rather than inviting a retry that
            // cannot succeed (AGL-2019).
            status === 'unconfigured' ||
            // Asked but unanswered: the server would only refuse again.
            (fulfillment.method === 'shipping' && shipCountries !== null && !shipTo) ||
            (fulfillment.method === 'shipping' && askPostal && !shipPostal.trim()) ||
            !fulfillment.ready ||
            // Card reader hardware: both boxes ticked (AGL-4038).
            (hardwareTermsAsked && !hardwareTermsAnswered(hardwareTerms))
          }
          onClick={handleBuy}
          sx={{ flex: 1 }}
          // The builder's bar keeps this one beside the total on a phone.
          {...(cards && !quotedPicked ? { 'data-builder-primary': '' } : {})}
        >
          {variant?.soldOut
            ? 'Sold out'
            : status === 'sending'
              ? // "Redirecting" is a lie once the form opens in place, and
                // it is the shopper's only clue about what is about to
                // happen to their page (AGL-1944).
                nativeCheckout
                ? 'Opening…'
                : 'Redirecting…'
              : buyLabel || (subscribing ? 'Subscribe' : 'Buy now')}
        </Button>
      </>
    )

    return (
      <Box
        ref={ref}
        {...rest}
        sx={[
          {
            display: 'flex',
            gap: 3,
            flexDirection: { xs: 'column', md: 'row' },
          },
          ...nodeSx,
        ]}
      >
        <CheckoutReturnNotice hostId={hostId} siteFetch={siteFetch} />
        <Box
          ref={galleryColumnRef}
          sx={{
            flex: 1,
            minWidth: 0,
            // The builder (cards): the picture stays beside the steps on a wide screen.
            ...(cards
              ? { position: { md: 'sticky' }, top: { md: stickyTop }, alignSelf: { md: 'flex-start' } }
              : {}),
          }}
        >
          {galleryImage ? (
            <Box
              component="img"
              src={galleryImage}
              alt={resolved.name}
              // The resized copy, not the upload: the gallery sits beside the
              // buying column from `md`, and takes the row below it.
              {...storeImageSizing(
                galleryImage,
                '(min-width: 900px) 50vw, 100vw',
                photoWidth(galleryValue),
              )}
              // DELIBERATELY NOT DEFERRED (AGL-2486). This is the gallery
              // hero at the top of a product page — the one image on this
              // surface that really is the LCP candidate, and the browser
              // default here is already `eager`. Spreading
              // `DEFERRED_IMAGE_ATTRIBUTES` over it to "finish the job" is
              // the obvious next edit and it re-introduces the bug this
              // issue opened with: an LCP image not discovered until after
              // layout has run. The thumbnail strip below it IS deferred.
              //
              // No `fetchpriority` either, for the reason written out at
              // `image.tsx`: `high` is a claim about every other request in
              // flight, and a page whose real LCP is the product NAME would
              // pay for that claim.
              sx={{
                width: pinnedWidth,
                display: 'block',
                mx: 'auto',
                aspectRatio: '1 / 1',
                objectFit: 'cover',
                borderRadius: 1,
              }}
            />
          ) : (
            <Box
              sx={{
                width: pinnedWidth,
                mx: 'auto',
                aspectRatio: '1 / 1',
                bgcolor: 'action.hover',
                borderRadius: 1,
              }}
            />
          )}
          {resolved.mediaUrls.length > 1 ? (
            <Box sx={{ display: 'flex', gap: 1, mt: 1, flexWrap: 'wrap' }}>
              {resolved.mediaUrls.map((url, index) => (
                <Box
                  key={`${url}-${index}`}
                  component="img"
                  // Same resolver as the hero (AGL-1726) — a thumbnail is an
                  // `<img>` on the customer's page and leaks exactly as much.
                  src={photoSrc(url)}
                  {...storeImageSizing(photoSrc(url), '64px', photoWidth(url))}
                  alt=""
                  onClick={() => setActiveImage(index)}
                  sx={{
                    width: 64,
                    height: 64,
                    objectFit: 'cover',
                    borderRadius: 1,
                    cursor: 'pointer',
                    border: 2,
                    borderColor:
                      index === (activeImage ?? 0) ? 'primary.main' : 'transparent',
                  }}
                  // Deferred (AGL-2486): 56px thumbnails that exist to swap
                  // the hero above. They were fetching eagerly ALONGSIDE
                  // that hero, so a five-image gallery had the hero
                  // competing with four thumbnails nobody had asked for yet.
                  {...Aglyn.DEFERRED_IMAGE_ATTRIBUTES}
                />
              ))}
            </Box>
          ) : null}
        </Box>
        {structuredData ? (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: Aglyn.safeJsonLd(structuredData) }}
          />
        ) : null}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h4" component="h1" gutterBottom>
            {resolved.name}
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 2 }}>
            <Typography variant="h6">
              {/* The configured unit (AGL-4100): the variant and its add-ons, formatted. */}
              {priced
                ? `${shopper.format(shopperUnitMinor)}${subscribing ? intervalSuffix : ''}`
                : PRICE_COMING_SOON_LABEL}
            </Typography>
            {subscribing && subscription?.trialDays ? (
              <Typography variant="caption" color="text.secondary">
                {`${subscription.trialDays}-day free trial`}
              </Typography>
            ) : null}
            {variant?.compareAtPriceUsd ? (
              <>
                <Typography
                  variant="body1"
                  color="text.secondary"
                  sx={{ textDecoration: 'line-through' }}
                >
                  {shopper.formatVariant({ priceUsd: variant.compareAtPriceUsd })}
                </Typography>
                <Chip label="Sale" size="small" color="primary" />
              </>
            ) : null}
            {variant?.soldOut ? (
              <Chip label="Sold out" size="small" variant="outlined" />
            ) : null}
            <Button
              size="small"
              onClick={async () => {
                if (hostId && resolved.id !== 'sample') {
                  setWishlisted(await toggleWishlist(hostId, resolved.id, siteFetch))
                }
              }}
            >
              {wishlisted ? '♥ Saved' : '♡ Save'}
            </Button>
          </Box>
          {subscription && resolved.subscriptionOptional ? (
            <ToggleButtonGroup
              value={billing}
              exclusive
              size="small"
              onChange={(_event, value) => {
                if (value === 'once' || value === 'subscribe') {
                  setBilling(value)
                }
              }}
              sx={{ mb: 2 }}
            >
              <ToggleButton value="once">
                {priced ? `One-time ${shopper.format(shopperUnitMinor)}` : 'One-time'}
              </ToggleButton>
              <ToggleButton value="subscribe">
                {priced ? `Subscribe ${shopper.format(shopperUnitMinor)}${intervalSuffix}` : 'Subscribe'}
              </ToggleButton>
            </ToggleButtonGroup>
          ) : null}
          {cards ? (
            // The product builder (AGL-4205): every choice a picture card.
            <Suspense fallback={null}>
              <ProductChoiceCards
                options={presentedOptions.filter((option) => option.mode === 'select')}
                variants={resolved.variants}
                selections={variant?.options ?? selections}
                onSelect={(name, value) => {
                  setActiveImage(null)
                  setSelections((prev) => ({ ...(variant?.options ?? {}), ...prev, [name]: value }))
                }}
                groups={showAddOns ? addOnGroups : []}
                variantId={variant?.id}
                value={addOns}
                onChange={(next) => {
                  // A new pick shows its own picture, not the last thumbnail.
                  setActiveImage(null)
                  setAddOns(next)
                }}
                formatCents={shopper.formatBaseCents}
                formatAddOn={shopper.formatAddOn}
                formatVariant={shopper.formatVariant}
                unpricedLabel={PRICE_COMING_SOON_LABEL}
                disabled={Boolean(variant?.soldOut)}
              />
            </Suspense>
          ) : null}
          {presentedOptions.map((option) =>
            cards && option.mode === 'select' ? null : option.mode === 'hidden' ? null : option.mode === 'text' ? (
              <Typography
                key={option.name}
                variant="body2"
                color="text.secondary"
                sx={{ mb: 1.5 }}
              >
                {`${option.name}: ${option.values[0]}`}
              </Typography>
            ) : (
            <TextField
              key={option.name}
              label={option.name}
              value={
                option.values.includes(selections[option.name] ?? '')
                  ? selections[option.name]
                  : ''
              }
              onChange={(event) => {
                // A new variant shows its own photo, not the last thumbnail.
                setActiveImage(null)
                setSelections((prev) => ({
                  ...prev,
                  [option.name]: event.target.value,
                }))
              }}
              size="small"
              select
              fullWidth
              sx={{ mb: 1.5 }}
            >
              {option.values.map((value) => (
                <MenuItem key={value} value={value}>
                  {value}
                </MenuItem>
              ))}
            </TextField>
            ),
          )}
          {showAddOns && !cards ? (
            <Suspense fallback={null}>
              <ProductAddOns
                groups={addOnGroups}
                variantId={variant?.id}
                value={addOns}
                onChange={setAddOns}
                formatCents={shopper.formatBaseCents}
                formatAddOn={shopper.formatAddOn}
                disabled={Boolean(variant?.soldOut)}
              />
            </Suspense>
          ) : null}
          {showCoupon ? (
            <TextField
              label="Discount code"
              value={coupon}
              onChange={(event) => setCoupon(event.target.value)}
              size="small"
              sx={{ mb: 2, display: 'block' }}
            />
          ) : null}
          {!priced ? (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {'Not on sale yet — check back soon.'}
            </Typography>
          ) : null}
          {priced && variant?.asksUseDate && storeTodayKey ? (
            <Box sx={{ mb: 2 }}>
              <Suspense fallback={null}>
                <UseDayPicker
                  value={useDay}
                  onChange={setUseDay}
                  todayKey={storeTodayKey}
                  label="Day you will use it (optional)"
                  helperText="Leave it blank to use it the day you buy."
                />
              </Suspense>
            </Box>
          ) : null}
          {cards ? (
            // The builder's sticky bar: total, every pick, quantity and the buttons.
            priced || offersMockup ? (
              <Suspense fallback={null}>
                <ProductBuilderSummary
                  picks={{
                    options: variant?.options ?? selections,
                    optionOrder: presentedOptions.filter((option) => option.mode !== 'hidden').map((option) => option.name),
                    groups: showAddOns ? addOnGroups : [],
                    picks: addOns,
                  }}
                  total={priced ? shopper.format(shopperUnitMinor * quantity) : undefined}
                  quantity={quantity}
                  onQuantity={priced ? setQuantity : undefined}
                  quantityDisabled={Boolean(variant?.soldOut)}
                  note={
                    ordersPaused && priced
                      ? pausedNote
                      : !pageAddOns.ready && pageAddOns.error && !variant?.soldOut
                        ? pageAddOns.error
                        : quotedPicked
                          ? productPageQuotedNote(pageAddOns.quoted, offersMockup ? (mockupLabel ?? '') : undefined)
                          : undefined
                  }
                >
                  {priced ? buyButtons : null}
                  {offersMockup ? (
                    <Button
                      variant={priced && !buyBlocked ? 'text' : 'contained'}
                      color="primary"
                      size="large"
                      // The form opens under the bar and stays open.
                      aria-expanded={mockupSignal > 0}
                      onClick={() => setMockupSignal((count) => count + 1)}
                      sx={priced && !buyBlocked ? undefined : { flex: 1 }}
                      {...(priced && !buyBlocked ? {} : { 'data-builder-primary': '' })}
                    >
                      {mockupLabel?.trim() || MOCKUP_LABEL_FALLBACK}
                    </Button>
                  ) : null}
                </ProductBuilderSummary>
              </Suspense>
            ) : null
          ) : (
          <Box sx={{ display: priced ? 'flex' : 'none', gap: 1.5, alignItems: 'center', mb: 2 }}>
            <TextField
              label="Qty"
              value={quantity}
              onChange={(event) =>
                setQuantity(
                  Math.max(
                    1,
                    Math.min(CommerceModel.CART_MAX_QUANTITY, Math.round(Number(event.target.value)) || 1),
                  ),
                )
              }
              size="small"
              // Four digits fit (AGL-4205): a line goes up to 9,999.
              sx={{ width: (theme) => theme.spacing(12) }}
              slotProps={{ htmlInput: { inputMode: 'numeric' } }}
            />
            {buyButtons}
          </Box>
          )}
          {ordersPaused && priced && !cards ? (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }} role="status">
              {pausedNote}
            </Typography>
          ) : null}
          {/*
            The live price with add-ons (AGL-4100): one configured unit
            times the quantity, and what is still to choose.
          */}
          {addOnGroups.length && !cards && priced ? (
            <Box sx={{ mb: 2 }} aria-live="polite">
              <Typography variant="subtitle1" component="p">
                {quantity > 1
                  ? `Total for ${quantity}: ${shopper.format(shopperUnitMinor * quantity)}`
                  : `Total: ${shopper.format(shopperUnitMinor)}`}
              </Typography>
              {!pageAddOns.ready && pageAddOns.error && !variant?.soldOut ? (
                <Typography variant="body2" color="text.secondary">
                  {pageAddOns.error}
                </Typography>
              ) : quotedPicked ? (
                <Typography variant="body2" color="text.secondary">
                  {productPageQuotedNote(pageAddOns.quoted, offersMockup ? (mockupLabel ?? '') : undefined)}
                </Typography>
              ) : null}
            </Box>
          ) : null}
          {/*
            The free mockup (AGL-4205): on a product that offers one, the
            button opens what the site builder dropped into this block — a
            request form whose Product and options field reads the picks from
            the context below. On the canvas the form stays open to design.
          */}
          {offersMockup ? (
            <Suspense fallback={null}>
              <ProductBuilderMockup
                picks={{
                  product: resolved,
                  variant,
                  addOns,
                  quantity,
                  ready: pageAddOns.ready,
                  problem: pageAddOns.ready ? undefined : pageAddOns.error,
                  total: priced ? shopper.format(shopperUnitMinor * quantity) : undefined,
                }}
                label={mockupLabel}
                // A quoted pick, or paused online orders, makes the mockup the
                // main action, as on an unpriced product.
                priced={priced && !buyBlocked}
                canvas={!hostId}
                hasRequestForm={hasRequestForm}
                // The builder's bar carries the button.
                openSignal={cards ? mockupSignal : undefined}
              >
                {children}
              </ProductBuilderMockup>
            </Suspense>
          ) : null}
          {addRefusal ? (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {addRefusal}
            </Alert>
          ) : null}
          {nativeCheckout ? (
            <Suspense fallback={<StorefrontPaymentElementFallback />}>
              <StorefrontPaymentElement
                clientSecret={nativeCheckout.clientSecret}
                publishableKey={nativeCheckout.publishableKey}
                stripeAccount={nativeCheckout.stripeAccount}
                wallets={nativeCheckout.wallets}
                payLabel={buyLabel || (subscribing ? 'Subscribe' : 'Pay now')}
                // An expired or unloadable session is replaced, never
                // replayed: the old attempt key would hand back the dead one.
                onRestart={() => {
                  attemptKey.current = ''
                  setNativeCheckout(null)
                  void handleBuy()
                }}
                // Cancelling drops the form and leaves the session open —
                // deliberately. The shopper may come back to the same
                // attempt key, and an abandoned session is what the AGL-323
                // recovery emails are built on. Nothing is expired from the
                // browser: that is a write against the merchant's account.
                onCancel={() => setNativeCheckout(null)}
              />
            </Suspense>
          ) : null}
          {fulfillment.offered && priced ? (
            <Box sx={{ mb: 2 }}>
              <CartFulfillmentChoice
                state={fulfillment}
                formatCents={shopper.formatBaseCents}
              />
            </Box>
          ) : null}
          {shipCountries && fulfillment.method === 'shipping' && priced ? (
            <TextField
              select
              label="Ship to"
              value={shipTo}
              onChange={(event) => setShipTo(event.target.value)}
              size="small"
              fullWidth
              helperText="Shipping rates depend on where this is going"
              sx={{ mb: 2 }}
            >
              {shipCountries.map((code) => (
                <MenuItem key={code} value={code}>
                  {CommerceModel.CHECKOUT_SHIPPING_COUNTRY_NAMES[code] ?? code}
                </MenuItem>
              ))}
            </TextField>
          ) : null}
          {askPostal && fulfillment.method === 'shipping' && priced ? (
            <TextField
              label="Postal code"
              value={shipPostal}
              onChange={(event) => setShipPostal(event.target.value)}
              size="small"
              fullWidth
              helperText="Carrier rates depend on the postal code"
              slotProps={{ htmlInput: { autoComplete: 'shipping postal-code', maxLength: 12 } }}
              sx={{ mb: 2 }}
            />
          ) : null}
          {hardwareTermsAsked ? <HardwareTermsConsent answer={hardwareTerms} onChange={setHardwareTerms} /> : null}
          {status === 'ask' || status === 'unconfigured' ? (
            <Alert severity="info" sx={{ mb: 2 }}>
              {message}
            </Alert>
          ) : null}
          {status === 'error' ? (
            <Alert severity="error" sx={{ mb: 2 }}>
              {message || 'Checkout is unavailable right now.'}
            </Alert>
          ) : null}
          {variant?.soldOut && hostId ? (
            // The back-in-stock alert, only on a sold-out variant (its own chunk, AGL-4205).
            <Suspense fallback={null}>
              <ProductRestockNotify hostId={hostId} productId={resolved.id} siteFetch={siteFetch} />
            </Suspense>
          ) : null}
          {!hideDescription && resolved.description ? (
            <Typography
              variant="body1"
              color="text.secondary"
              sx={{ whiteSpace: 'pre-line' }}
            >
              {resolved.description}
            </Typography>
          ) : null}
          {/*
            The Details and Shipping & returns folds, off by default, in
            their own chunk (AGL-4205): a page that shows neither loads none.
          */}
          {showDetails || showShipping ? (
            <Suspense fallback={null}>
              <ProductDetailPanels
                product={resolved}
                variant={variant}
                presented={presentedOptions}
                returns={seededProduct?.id === resolved.id ? seededReturns : undefined}
                showDetails={Boolean(showDetails)}
                showShipping={Boolean(showShipping)}
              />
            </Suspense>
          ) : null}
        </Box>
      </Box>
    )
  },
)
ProductDetail.displayName = 'AglynProductDetail'

export const schema: Aglyn.ComponentSchema<ProductDetailProps> = {
  $id: ID,
  pluginId: BUNDLE_ID,
  displayName: 'Product detail',
  description: "One product's gallery, options and buy button.",
  category: Aglyn.ComponentCategory.COMMERCE,
  icon: { path: mdiTagOutline.path, sx: { color: '#2e7d32' } },
  // Not self-closing since AGL-4205: what is dropped in is the request form
  // "Get a free mockup" opens, shown only for a product that offers one.
  attributes: [
    {
      name: 'slug',
      label: 'Product slug',
      description:
        'Pin to one product; blank follows the /products/{slug} URL ' +
        '(product page template).',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      name: 'buyLabel',
      label: 'Buy button label',
      description: 'Defaults to "Buy now".',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      name: 'hideDescription',
      label: 'Hide description',
      description: 'Design the description separately with tokens.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      // Off by default, so no existing page changes shape on deploy. The cart
      // has carried this field all along and the product page had none, so a
      // shopper buying the same goods through Buy now had nowhere to enter a
      // code the merchant had advertised.
      name: 'showCoupon',
      label: 'Show discount code field',
      description: 'Lets a buyer enter a discount or coupon code before buying.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      // Off by default, so no existing page changes shape on deploy.
      name: 'showDetails',
      label: 'Show details panel',
      description:
        'A Details fold under the description with the facts the product ' +
        'holds: its options, SKU, tags, and whether it is digital or a service.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      name: 'showShipping',
      label: 'Show shipping & returns panel',
      description:
        'A Shipping & returns fold: shipping priced at checkout (or digital ' +
        'delivery), and your return window when your store takes returns.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      // AGL-4205. Absent reads as menus, so no existing page changes shape.
      name: 'choiceStyle',
      label: 'Show choices as',
      description:
        'Menus, or picture cards: a card per choice with its picture, price and note, and a running total.',
      component: Aglyn.FieldComponentType.SELECT,
      options: [
        { label: 'Menus', value: 'menus' },
        { label: 'Picture cards', value: 'cards' },
      ],
    },
    {
      name: 'mockupLabel',
      label: 'Free mockup button label',
      description:
        'Shown when the product offers a free mockup and this block holds a request form.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
  ],
}

export const presets: Aglyn.PresetSchema[] = [
  {
    $id: generatePresetId(ID),
    type: Aglyn.NodeType.PRESET,
    displayName: 'Product detail',
    pluginId: BUNDLE_ID,
    description: 'Gallery, variant picker, and buy button for one product',
    category: Aglyn.ComponentCategory.COMMERCE,
    icon: { path: mdiTagOutline.path, sx: { color: '#2e7d32' } },
    data: {
      $id: null,
      componentId: ID,
      pluginId: BUNDLE_ID,
      props: {},
    },
  },
  {
    // Product page (AGL-561): the commerce-standard PDP subtree —
    // breadcrumb, detail, related products, reviews — for the product
    // page template screen. `{{product.name}}` resolves there via the
    // site page resolver's token pass (AGL-292); node shapes follow
    // the Sections & Blocks convention (AGL-539) and reference only
    // persisted component ids.
    $id: generatePresetId(ID, 'page'),
    type: Aglyn.NodeType.PRESET,
    displayName: 'Product page',
    pluginId: BUNDLE_ID,
    description:
      'Breadcrumb, product detail, related products, and reviews',
    category: Aglyn.ComponentCategory.COMMERCE,
    icon: { path: mdiTagOutline.path, sx: { color: '#2e7d32' } },
    data: {
      $id: null,
      componentId: 'muiStack',
      pluginId: Aglyn.MUI_BUNDLE_ID,
      props: { spacing: 4 },
      // Styling on the node's own sx, never in props (AGL-1346): both
      // records render, but only `node.sx` is the one the Styles panel can
      // read, edit or clear.
      sx: { paddingTop: 2, paddingBottom: 2 },
      nodes: [
        {
          $id: null,
          componentId: 'muiStack',
          pluginId: Aglyn.MUI_BUNDLE_ID,
          props: { direction: 'row', spacing: 1 },
          sx: { alignItems: 'center' },
          nodes: [
            {
              $id: null,
              componentId: 'muiScreenLink',
              pluginId: Aglyn.MUI_BUNDLE_ID,
              props: { children: 'Shop', size: 'small', color: 'inherit' },
            },
            {
              $id: null,
              componentId: 'muiTypography',
              pluginId: Aglyn.MUI_BUNDLE_ID,
              props: { variant: 'body2', children: '/ {{product.name}}' },
            },
          ],
        },
        {
          $id: null,
          componentId: ID,
          pluginId: BUNDLE_ID,
          props: {},
        },
        {
          $id: null,
          componentId: RELATED_PRODUCTS_ID,
          pluginId: BUNDLE_ID,
          props: {},
        },
        {
          $id: null,
          componentId: PRODUCT_REVIEWS_ID,
          pluginId: BUNDLE_ID,
          props: {},
        },
      ],
    },
  },
]

export default ProductDetail
