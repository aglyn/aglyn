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
import { useProductPageState } from './product-page-state'
import { convertProductDetailToElements } from './product-blocks'
import { PRICE_COMING_SOON_LABEL, productPageQuotedNote } from './product-page-model'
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


// The model moved to its own module so the Product element's pieces share it;
// these names stay importable from here.
export {
  builderFromSearch,
  builderPreviewImage,
  builderSearch,
  optionPresentation,
  productPageAddOns,
  productPageAddOnsMinor,
  productPageQuotedNote,
  type OptionPresentation,
  type ProductPageAddOns,
} from './product-page-model'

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
    const state = useProductPageState({
      slug: slugProp,
      cards,
      hasRequestForm: Children.toArray(children).length > 0,
    })
    const {
      site,
      siteFetch,
      hostId,
      shopper,
      seededProduct,
      seededReturns,
      detail,
      selections,
      setSelections,
      quantity,
      setQuantity,
      addOns,
      setAddOns,
      mockupSignal,
      setMockupSignal,
      addRefusal,
      useDay,
      setUseDay,
      coupon,
      setCoupon,
      activeImage,
      setActiveImage,
      status,
      message,
      hardwareTerms,
      setHardwareTerms,
      hardwareTermsAsked,
      shipTo,
      setShipTo,
      shipCountries,
      shipPostal,
      setShipPostal,
      askPostal,
      added,
      wishlisted,
      setWishlisted,
      billing,
      setBilling,
      nativeCheckout,
      setNativeCheckout,
      template,
      slug,
      resolved,
      variant,
      addOnGroups,
      pageAddOns,
      quotedPicked,
      ordersPaused,
      buyBlocked,
      shopperUnitMinor,
      galleryColumnRef,
      stickyTop,
      pinnedWidth,
      storeTodayKey,
      handleAddToCart,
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
    } = state

    if (state.loading) {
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


    // Where the buy buttons are, while online orders are paused.
    const pausedNote = CommerceModel.onlineOrdersPausedNote(offersMockup ? (mockupLabel ?? '') : undefined)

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
          // Grows from its label's width, never shrinks below it (see the build bar).
          sx={{ flex: '1 1 auto' }}
          // The builder's bar keeps this one beside the total on a phone,
          // while it can buy: with a quoted pick or online orders paused,
          // the mockup button is the main one instead (one main button).
          {...(cards && !buyBlocked ? { 'data-builder-primary': '' } : {})}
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
                      sx={priced && !buyBlocked ? undefined : { flex: '1 1 auto' }}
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
  // One block that draws the whole page: "Convert to elements" replaces it
  // with a Product and its pieces, each selectable and styleable.
  convertTo: {
    label: 'Convert to elements',
    build: (node) => convertProductDetailToElements(node),
  },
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
