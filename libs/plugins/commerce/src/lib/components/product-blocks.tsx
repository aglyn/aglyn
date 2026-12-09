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

import * as Aglyn from '@aglyn/aglyn'
import { mdiTagOutline } from '@aglyn/shared-data-mdi'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Collapse from '@mui/material/Collapse'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import Skeleton from '@mui/material/Skeleton'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { BUNDLE_ID } from '../constants/bundle-common'
import * as CommerceModel from '../model'
import { generatePresetId } from '../utils/generate-preset-id'
import { CartFulfillmentChoice } from './cart-fulfillment'
import { CheckoutReturnNotice } from './checkout-return-notice'
import { HardwareTermsConsent, hardwareTermsAnswered } from './hardware-terms-consent'
import { ProductBuilderContext } from './product-builder-context'
import { productBuilderPicks } from './product-builder-mockup'
import {
  BuildBarContext,
  ProductPageContext,
  useProductPage,
  type ProductPageContextValue,
  type ProductPagePiece,
} from './product-page-context'
import { PRICE_COMING_SOON_LABEL, productPageQuotedNote } from './product-page-model'
import { useProductPageState, type ProductPageState } from './product-page-state'
import { storeImageSizing } from './store-image-sizing'
import { StorefrontPaymentElementFallback } from './storefront-payment-element-fallback'
import { toggleWishlist } from './wishlist'

/*
 * THE PRODUCT ELEMENT AND ITS PIECES.
 *
 * A product page built the way every other page is: a Product element that
 * says which product (one picked, or the one the page is for), and inside
 * it the pieces that draw it — name, price, pictures, choices, quantity, the
 * buttons, the request form for a free mockup — each its own element, to
 * place, move and style in the Besigner. What the canvas draws is what the
 * live page draws: the real product, read from the site being edited.
 *
 * Every piece reads the one state the Product holds (`ProductPageContext`),
 * so a pick in the choices moves the price, the total and the request form
 * at once. A piece placed outside a Product says so on the canvas and draws
 * nothing on the site. The ids are persisted in page documents: never rename.
 */

export const PRODUCT_ID: Aglyn.ComponentId = 'commerce-product'
export const PRODUCT_NAME_ID: Aglyn.ComponentId = 'product-name'
export const PRODUCT_PRICE_ID: Aglyn.ComponentId = 'product-price'
export const PRODUCT_GALLERY_ID: Aglyn.ComponentId = 'product-gallery'
export const PRODUCT_DESCRIPTION_ID: Aglyn.ComponentId = 'product-description'
export const PRODUCT_CHOICES_ID: Aglyn.ComponentId = 'product-choices'
export const PRODUCT_QUANTITY_ID: Aglyn.ComponentId = 'product-quantity'
export const PRODUCT_ADD_TO_CART_ID: Aglyn.ComponentId = 'product-add-to-cart'
export const PRODUCT_BUY_NOW_ID: Aglyn.ComponentId = 'product-buy-now'
export const PRODUCT_MOCKUP_BUTTON_ID: Aglyn.ComponentId = 'product-mockup-button'
export const PRODUCT_REQUEST_FORM_ID: Aglyn.ComponentId = 'product-request-form'
export const PRODUCT_BUILD_BAR_ID: Aglyn.ComponentId = 'product-build-bar'
export const PRODUCT_PICKS_ID: Aglyn.ComponentId = 'product-picks'
export const PRODUCT_NOTES_ID: Aglyn.ComponentId = 'product-notes'
export const PRODUCT_CHECKOUT_ID: Aglyn.ComponentId = 'product-checkout'
export const PRODUCT_SAVE_ID: Aglyn.ComponentId = 'product-save'
export const PRODUCT_DISCOUNT_CODE_ID: Aglyn.ComponentId = 'product-discount-code'
export const PRODUCT_BILLING_ID: Aglyn.ComponentId = 'product-billing'
export const PRODUCT_USE_DAY_ID: Aglyn.ComponentId = 'product-use-day'
export const PRODUCT_INFO_PANELS_ID: Aglyn.ComponentId = 'product-info-panels'

/** The free-mockup button's words when the site builder typed none. */
const MOCKUP_LABEL_DEFAULT = 'Get a free mockup'

const ProductChoiceCards = lazy(() => import('./product-choice-cards'))
const ProductAddOns = lazy(() => import('./product-add-ons'))
const QuantityStepper = lazy(() =>
  import('./product-builder-summary').then((module) => ({ default: module.QuantityStepper })),
)
const UseDayPicker = lazy(() => import('./use-day-picker'))
const ProductRestockNotify = lazy(() => import('./product-restock-notify'))
const ProductDetailPanels = lazy(() => import('./product-detail-panels'))
const StorefrontPaymentElement = lazy(() =>
  import('./storefront-payment-element').then((module) => ({
    default: module.StorefrontPaymentElement,
  })),
)

/** What every piece takes besides its own settings: the node's styles and attributes. */
type PieceProps<P> = P & { sx?: unknown; children?: ReactNode }

/** The node's styles, recomposed after the piece's own (the stack.ts pattern). */
function nodeSxOf(props: { sx?: unknown }): any[] {
  return Array.isArray(props.sx) ? props.sx : [props.sx]
}

/** The canvas has no live site: there a piece may say what it is for. */
function useOnCanvas(): boolean {
  return !Aglyn.useSite().hostId
}

/**
 * What a piece draws on the canvas where the live page shows nothing yet
 * (a note no pick has called for, a field this product does not ask): a
 * quiet line saying what appears there, so it can still be found and
 * styled. Nothing on the site.
 */
const CanvasHint = forwardRef<HTMLDivElement, { text: string; rest: Record<string, unknown>; sx: any[] }>(
  (props, ref) => {
    const { text, rest, sx } = props
    return (
      <Box
        ref={ref}
        {...rest}
        sx={[
          {
            border: 1,
            borderStyle: 'dashed',
            borderColor: 'divider',
            borderRadius: 1,
            px: 1.5,
            py: 1,
            typography: 'caption',
            color: 'text.secondary',
          },
          ...sx,
        ]}
      >
        {text}
      </Box>
    )
  },
)
CanvasHint.displayName = 'ProductCanvasHint'

/**
 * The piece's product page, or what it draws without one: outside a Product
 * it says so on the canvas and draws nothing on the site; while the product
 * loads, a placeholder of the piece's size.
 */
function usePiece(
  ref: React.ForwardedRef<HTMLDivElement>,
  props: { sx?: unknown },
  rest: Record<string, unknown>,
  name: string,
  skeleton?: { width?: string | number; height?: number },
): { ready: true; page: ProductPageContextValue; s: ProductPageState } | { ready: false; early: ReactNode } {
  const page = useProductPage()
  const canvas = useOnCanvas()
  const sx = nodeSxOf(props)
  if (!page) {
    return {
      ready: false,
      early: canvas ? <CanvasHint ref={ref} rest={rest} sx={sx} text={`${name}: place this inside a Product element.`} /> : null,
    }
  }
  const s = page.state
  if (s.loading) {
    return {
      ready: false,
      early: (
        <Skeleton
          ref={ref}
          {...rest}
          variant="rounded"
          width={skeleton?.width ?? '60%'}
          height={skeleton?.height ?? 24}
          sx={sx}
        />
      ),
    }
  }
  if (!s.resolved) return { ready: false, early: null }
  return { ready: true, page, s }
}

/** Says a piece is on the page for as long as it is, with its words. */
function useRegisterPiece(page: ProductPageContextValue | null, piece: ProductPagePiece, label?: string): void {
  const register = page?.register
  useEffect(() => (register ? register(piece, label) : undefined), [register, piece, label])
}

// ---------------------------------------------------------------------------
// The Product
// ---------------------------------------------------------------------------

export interface ProductProps {
  /** The product to show; empty is the product this page is for. */
  productId?: string
  /**
   * The product by its address name. Carried over from a Product detail
   * block converted to elements; the picker above wins when both are set.
   */
  slug?: string
  children?: ReactNode
}

/**
 * The Product element: which product, and the state every piece inside it
 * reads. It draws nothing of its own but what a page needs once: the
 * product's structured data, the notice after a checkout that did not go
 * through, and the checkout's questions where no Checkout piece is placed.
 */
export const Product = forwardRef<HTMLDivElement, PieceProps<ProductProps>>((props, ref) => {
  const { productId, slug, children, sx: _sx, ...rest } = props
  const sx = nodeSxOf(props)
  const canvas = useOnCanvas()
  const [counts, setCounts] = useState<Partial<Record<ProductPagePiece, number>>>({})
  const [labels, setLabels] = useState<{ buy?: string; mockup?: string }>({})
  const [mockupSignal, setMockupSignal] = useState(0)
  const state = useProductPageState({
    slug: String(slug ?? '').trim() && !String(productId ?? '').trim() ? String(slug).trim() : undefined,
    productId: String(productId ?? '').trim() || undefined,
    // The builder's habits on every Product: the picks kept in the address,
    // and a pick's picture shown as the main one.
    cards: true,
    hasRequestForm: (counts['request-form'] ?? 0) > 0,
  })
  const register = useCallback((piece: ProductPagePiece, label?: string) => {
    setCounts((was) => ({ ...was, [piece]: (was[piece] ?? 0) + 1 }))
    if (label !== undefined && (piece === 'buy' || piece === 'mockup')) {
      setLabels((was) => ({ ...was, [piece]: label }))
    }
    return () => setCounts((was) => ({ ...was, [piece]: Math.max(0, (was[piece] ?? 1) - 1) }))
  }, [])
  const openMockup = useCallback(() => setMockupSignal((count) => count + 1), [])
  const value = useMemo<ProductPageContextValue>(
    () => ({
      state,
      hasRequestForm: (counts['request-form'] ?? 0) > 0,
      mockupSignal,
      openMockup,
      labels,
      register,
    }),
    [state, counts, mockupSignal, openMockup, labels, register],
  )
  const empty = !children || (Array.isArray(children) && children.length === 0)
  return (
    <Box ref={ref} {...rest} sx={sx}>
      {state.hostId ? <CheckoutReturnNotice hostId={state.hostId} siteFetch={state.siteFetch} /> : null}
      {state.structuredData ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: Aglyn.safeJsonLd(state.structuredData) }}
        />
      ) : null}
      {!state.loading && !state.resolved ? (
        <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
          {'Product not found.'}
        </Typography>
      ) : (
        <ProductPageContext.Provider value={value}>
          {empty && canvas ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>
              {'Add the product’s pieces here: its name, price, pictures, choices and buttons.'}
            </Typography>
          ) : (
            children
          )}
          {/* The checkout's questions belong somewhere even when no Checkout piece is placed. */}
          {(counts.checkout ?? 0) === 0 && !canvas ? <ProductCheckoutBody s={state} labels={labels} /> : null}
        </ProductPageContext.Provider>
      )}
    </Box>
  )
})
Product.displayName = 'AglynProduct'

// ---------------------------------------------------------------------------
// Name, price, save, description
// ---------------------------------------------------------------------------

export interface ProductNameProps {
  variant?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
}

export const ProductName = forwardRef<HTMLDivElement, PieceProps<ProductNameProps>>((props, ref) => {
  const { variant, sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref, props, rest, 'Product name', { height: 40 })
  if ('early' in piece) return <>{piece.early}</>
  return (
    <Typography ref={ref} {...rest} variant={variant || 'h4'} component="h1" sx={nodeSxOf(props)}>
      {piece.s.view.name}
    </Typography>
  )
})
ProductName.displayName = 'AglynProductName'

export interface ProductPriceProps {
  /** `price`: one unit with its picks; `total`: the picks times the quantity. */
  show?: 'price' | 'total'
}

export const ProductPrice = forwardRef<HTMLDivElement, PieceProps<ProductPriceProps>>((props, ref) => {
  const { show, sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref, props, rest, 'Price', { width: 120, height: 32 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  const sx = nodeSxOf(props)
  if (show === 'total') {
    const total = s.priced ? s.shopper.format(s.shopperUnitMinor * s.quantity) : ''
    return (
      <Typography
        ref={ref}
        {...rest}
        variant="h6"
        component="p"
        aria-live="polite"
        data-builder-head=""
        sx={[{ lineHeight: 1.3, flex: '1 1 auto' }, ...sx]}
      >
        {total ? (s.quantity > 1 ? `Total for ${s.quantity}: ${total}` : `Total: ${total}`) : 'Your build'}
      </Typography>
    )
  }
  return (
    <Box ref={ref} {...rest} sx={[{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }, ...sx]}>
      <Typography variant="h6" component="p">
        {s.priced
          ? `${s.shopper.format(s.shopperUnitMinor)}${s.subscribing ? s.intervalSuffix : ''}`
          : PRICE_COMING_SOON_LABEL}
      </Typography>
      {s.subscribing && s.subscription?.trialDays ? (
        <Typography variant="caption" color="text.secondary">
          {`${s.subscription.trialDays}-day free trial`}
        </Typography>
      ) : null}
      {s.variant?.compareAtPriceUsd ? (
        <>
          <Typography variant="body1" color="text.secondary" sx={{ textDecoration: 'line-through' }}>
            {s.shopper.formatVariant({ priceUsd: s.variant.compareAtPriceUsd })}
          </Typography>
          <Chip label="Sale" size="small" color="primary" />
        </>
      ) : null}
      {s.variant?.soldOut ? <Chip label="Sold out" size="small" variant="outlined" /> : null}
    </Box>
  )
})
ProductPrice.displayName = 'AglynProductPrice'

export interface ProductSaveProps {
  label?: string
}

export const ProductSave = forwardRef<HTMLButtonElement, PieceProps<ProductSaveProps>>((props, ref) => {
  const { label, sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref as any, props, rest, 'Save button', { width: 72, height: 30 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  const words = String(label ?? '').trim() || 'Save'
  return (
    <Button
      ref={ref}
      {...rest}
      size="small"
      sx={nodeSxOf(props)}
      onClick={async () => {
        if (s.hostId && s.view.id !== 'sample') {
          s.setWishlisted(await toggleWishlist(s.hostId, s.view.id, s.siteFetch))
        }
      }}
    >
      {s.wishlisted ? `♥ ${words === 'Save' ? 'Saved' : words}` : `♡ ${words}`}
    </Button>
  )
})
ProductSave.displayName = 'AglynProductSave'

export const ProductDescription = forwardRef<HTMLDivElement, PieceProps<object>>((props, ref) => {
  const { sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref, props, rest, 'Description', { width: '90%', height: 60 })
  const canvas = useOnCanvas()
  if ('early' in piece) return <>{piece.early}</>
  const text = piece.s.view.description
  if (!text) {
    return canvas ? (
      <CanvasHint ref={ref} rest={rest} sx={nodeSxOf(props)} text="Description: this product has none yet." />
    ) : null
  }
  return (
    <Typography
      ref={ref}
      {...rest}
      variant="body1"
      color="text.secondary"
      sx={[{ whiteSpace: 'pre-line' }, ...nodeSxOf(props)]}
    >
      {text}
    </Typography>
  )
})
ProductDescription.displayName = 'AglynProductDescription'

// ---------------------------------------------------------------------------
// Gallery
// ---------------------------------------------------------------------------

export interface ProductGalleryProps {
  /** On a wide screen the picture stays in view while the page scrolls beside it. */
  pinned?: boolean
  /** The row of small pictures under the main one; on unless false. */
  thumbnails?: boolean
}

export const ProductGallery = forwardRef<HTMLDivElement, PieceProps<ProductGalleryProps>>((props, ref) => {
  const { pinned, thumbnails, sx: _sx, children: _children, ...rest } = props
  const columnRef = useRef<HTMLDivElement | null>(null)
  const [stickyTop, setStickyTop] = useState(16)
  const page = useProductPage()
  const ready = Boolean(page?.state.resolved)
  // Pinned: a page card that clips with `overflow: hidden` would stop the
  // picture sticking, so those ancestors are switched to `clip` while it is here.
  useEffect(() => {
    const column = columnRef.current
    if (!pinned || !column) return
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
  }, [pinned, ready])
  const setRefs = useCallback(
    (element: HTMLDivElement | null) => {
      columnRef.current = element
      if (typeof ref === 'function') ref(element)
      else if (ref) ref.current = element
    },
    [ref],
  )
  const piece = usePiece(ref, props, rest, 'Pictures', { width: '100%', height: 320 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  const width = pinned ? { xs: '100%', md: `min(100%, calc(100vh - ${stickyTop + 96}px))` } : '100%'
  return (
    <Box
      ref={setRefs}
      {...rest}
      sx={[
        { minWidth: 0 },
        pinned ? { position: { md: 'sticky' }, top: { md: stickyTop }, alignSelf: { md: 'flex-start' } } : {},
        ...nodeSxOf(props),
      ]}
    >
      {s.galleryImage ? (
        <Box
          component="img"
          src={s.galleryImage}
          alt={s.view.name}
          // The gallery hero is the page's likely LCP image: never deferred (AGL-2486).
          {...storeImageSizing(s.galleryImage, '(min-width: 900px) 50vw, 100vw', s.photoWidth(s.galleryValue))}
          sx={{ width, display: 'block', mx: 'auto', aspectRatio: '1 / 1', objectFit: 'cover', borderRadius: 1 }}
        />
      ) : (
        <Box sx={{ width, mx: 'auto', aspectRatio: '1 / 1', bgcolor: 'action.hover', borderRadius: 1 }} />
      )}
      {thumbnails !== false && s.view.mediaUrls.length > 1 ? (
        <Box sx={{ display: 'flex', gap: 1, mt: 1, flexWrap: 'wrap' }}>
          {s.view.mediaUrls.map((url, index) => (
            <Box
              key={`${url}-${index}`}
              component="img"
              src={s.photoSrc(url)}
              {...storeImageSizing(s.photoSrc(url), '64px', s.photoWidth(url))}
              alt=""
              onClick={() => s.setActiveImage(index)}
              sx={{
                width: 64,
                height: 64,
                objectFit: 'cover',
                borderRadius: 1,
                cursor: 'pointer',
                border: 2,
                borderColor: index === (s.activeImage ?? 0) ? 'primary.main' : 'transparent',
              }}
              {...Aglyn.DEFERRED_IMAGE_ATTRIBUTES}
            />
          ))}
        </Box>
      ) : null}
    </Box>
  )
})
ProductGallery.displayName = 'AglynProductGallery'

// ---------------------------------------------------------------------------
// Choices
// ---------------------------------------------------------------------------

export interface ProductChoicesProps {
  /** `cards`: a picture card per choice (the builder); `menus`: drop-downs and check boxes. */
  style?: 'cards' | 'menus'
  /**
   * Only one step: the name of one option ("Size") or add-on group
   * ("Add-ons"). Empty shows every choice, so the steps can also be split
   * across several Choices elements.
   */
  only?: string
  /** Number the steps and show the row of steps above them (cards); on unless false. */
  numbered?: boolean
}

/** Whether a step's name is the one asked for, ignoring case and spaces. */
function sameStep(name: string, wanted: string): boolean {
  const clean = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ')
  return clean(name) === clean(wanted)
}

export const ProductChoices = forwardRef<HTMLDivElement, PieceProps<ProductChoicesProps>>((props, ref) => {
  const { style, only, numbered, sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref, props, rest, 'Choices', { width: '100%', height: 160 })
  const canvas = useOnCanvas()
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  const wanted = String(only ?? '').trim()
  const options = s.presentedOptions.filter((option) => !wanted || sameStep(option.name, wanted))
  const groups = (s.showAddOns ? s.addOnGroups : []).filter((group) => !wanted || sameStep(group.name, wanted))
  const choosable = options.filter((option) => option.mode === 'select')
  const fixed = options.filter((option) => option.mode === 'text')
  const sx = nodeSxOf(props)
  if (!choosable.length && !fixed.length && !groups.length) {
    return canvas ? (
      <CanvasHint
        ref={ref}
        rest={rest}
        sx={sx}
        text={wanted ? `Choices: this product has no step named “${wanted}”.` : 'Choices: this product has none to make.'}
      />
    ) : null
  }
  const disabled = Boolean(s.variant?.soldOut)
  const onSelect = (name: string, value: string) => {
    s.setActiveImage(null)
    s.setSelections((prev) => ({ ...(s.variant?.options ?? {}), ...prev, [name]: value }))
  }
  return (
    <Box ref={ref} {...rest} sx={sx}>
      {fixed.map((option) => (
        <Typography key={option.name} variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {`${option.name}: ${option.values[0]}`}
        </Typography>
      ))}
      <Suspense fallback={null}>
        {style === 'menus' ? (
          <>
            {choosable.map((option) => (
              <TextField
                key={option.name}
                label={option.name}
                value={option.values.includes(s.selections[option.name] ?? '') ? s.selections[option.name] : ''}
                onChange={(event) => {
                  s.setActiveImage(null)
                  s.setSelections((prev) => ({ ...prev, [option.name]: event.target.value }))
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
            ))}
            {groups.length ? (
              <ProductAddOns
                groups={groups}
                variantId={s.variant?.id}
                value={s.addOns}
                onChange={s.setAddOns}
                formatCents={s.shopper.formatBaseCents}
                formatAddOn={s.shopper.formatAddOn}
                disabled={disabled}
              />
            ) : null}
          </>
        ) : (
          <ProductChoiceCards
            options={choosable}
            variants={s.view.variants}
            selections={s.variant?.options ?? s.selections}
            onSelect={onSelect}
            groups={groups}
            variantId={s.variant?.id}
            value={s.addOns}
            onChange={(next) => {
              // A pick in one step keeps the picks of the steps shown elsewhere.
              const others = wanted
                ? s.addOns.filter((pick) => !groups.some((group) => group.id === pick.groupId))
                : []
              s.setActiveImage(null)
              s.setAddOns([...others, ...next])
            }}
            formatCents={s.shopper.formatBaseCents}
            formatAddOn={s.shopper.formatAddOn}
            formatVariant={s.shopper.formatVariant}
            unpricedLabel={PRICE_COMING_SOON_LABEL}
            disabled={disabled}
            steps={numbered !== false}
          />
        )}
      </Suspense>
    </Box>
  )
})
ProductChoices.displayName = 'AglynProductChoices'

// ---------------------------------------------------------------------------
// Quantity and the buttons
// ---------------------------------------------------------------------------

export interface ProductQuantityProps {
  /** `stepper`: − 1 +; `field`: a number box. */
  style?: 'stepper' | 'field'
}

export const ProductQuantity = forwardRef<HTMLDivElement, PieceProps<ProductQuantityProps>>((props, ref) => {
  const { style, sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref, props, rest, 'Quantity', { width: 120, height: 40 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  // Nothing to buy yet: no quantity to ask.
  if (!s.priced) return null
  const sx = nodeSxOf(props)
  const set = (next: number) =>
    s.setQuantity(Math.max(1, Math.min(CommerceModel.CART_MAX_QUANTITY, Math.round(next) || 1)))
  return (
    <Box ref={ref} {...rest} data-builder-more="" sx={[{ display: 'flex' }, ...sx]}>
      {style === 'field' ? (
        <TextField
          label="Qty"
          value={s.quantity}
          onChange={(event) => set(Number(event.target.value))}
          size="small"
          // Four digits fit (AGL-4205): a line goes up to 9,999.
          sx={{ width: (theme) => theme.spacing(12) }}
          slotProps={{ htmlInput: { inputMode: 'numeric' } }}
        />
      ) : (
        <Suspense fallback={null}>
          <QuantityStepper value={s.quantity} onChange={set} disabled={Boolean(s.variant?.soldOut)} />
        </Suspense>
      )}
    </Box>
  )
})
ProductQuantity.displayName = 'AglynProductQuantity'

export interface ProductButtonProps {
  label?: string
}

export const ProductAddToCart = forwardRef<HTMLButtonElement, PieceProps<ProductButtonProps>>((props, ref) => {
  const { label, sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref as any, props, rest, 'Add to cart', { width: 140, height: 42 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  // The cart bills once (AGL-4280): a subscription is bought with Subscribe only.
  if (!s.priced || s.subscribing) return null
  return (
    <Button
      ref={ref}
      {...rest}
      variant="outlined"
      color="primary"
      size="large"
      data-builder-more=""
      disabled={!s.hostId || s.variant?.soldOut || !s.pageAddOns.ready || s.buyBlocked}
      onClick={s.handleAddToCart}
      sx={[{ whiteSpace: 'nowrap' }, ...nodeSxOf(props)]}
    >
      {s.added ? 'Added ✓' : String(label ?? '').trim() || 'Add to cart'}
    </Button>
  )
})
ProductAddToCart.displayName = 'AglynProductAddToCart'

/** Whether Buy now can be pressed: every answer the server would ask for is in. */
function buyDisabled(s: ProductPageState): boolean {
  return (
    !s.hostId ||
    !s.priced ||
    s.status === 'sending' ||
    Boolean(s.variant?.soldOut) ||
    !s.pageAddOns.ready ||
    // A choice priced in the quote, or online orders paused.
    s.buyBlocked ||
    s.status === 'unconfigured' ||
    (s.fulfillment.method === 'shipping' && s.shipCountries !== null && !s.shipTo) ||
    (s.fulfillment.method === 'shipping' && s.askPostal && !s.shipPostal.trim()) ||
    !s.fulfillment.ready ||
    (s.hardwareTermsAsked && !hardwareTermsAnswered(s.hardwareTerms))
  )
}

export const ProductBuyNow = forwardRef<HTMLButtonElement, PieceProps<ProductButtonProps>>((props, ref) => {
  const { label, sx: _sx, children: _children, ...rest } = props
  const page = useProductPage()
  const words = String(label ?? '').trim()
  useRegisterPiece(page, 'buy', words)
  const piece = usePiece(ref as any, props, rest, 'Buy now', { width: 160, height: 42 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  if (!s.priced) return null
  return (
    <Button
      ref={ref}
      {...rest}
      variant="contained"
      color="primary"
      size="large"
      disabled={buyDisabled(s)}
      onClick={s.handleBuy}
      // The build bar keeps the main button beside the total on a phone.
      {...(!s.buyBlocked ? { 'data-builder-primary': '' } : { 'data-builder-more': '' })}
      sx={[{ whiteSpace: 'nowrap', flex: 1 }, ...nodeSxOf(props)]}
    >
      {s.variant?.soldOut
        ? 'Sold out'
        : s.status === 'sending'
          ? s.nativeCheckout
            ? 'Opening…'
            : 'Redirecting…'
          : words || (s.subscribing ? 'Subscribe' : 'Buy now')}
    </Button>
  )
})
ProductBuyNow.displayName = 'AglynProductBuyNow'

export const ProductMockupButton = forwardRef<HTMLButtonElement, PieceProps<ProductButtonProps>>((props, ref) => {
  const { label, sx: _sx, children: _children, ...rest } = props
  const page = useProductPage()
  const canvas = useOnCanvas()
  const words = String(label ?? '').trim()
  useRegisterPiece(page, 'mockup', words)
  const piece = usePiece(ref as any, props, rest, 'Free mockup button', { width: 180, height: 42 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  const offered = canvas ? s.view.mockupRequests === true || page!.hasRequestForm : s.offersMockup
  if (!offered) {
    return canvas ? (
      <CanvasHint
        ref={ref as any}
        rest={rest}
        sx={nodeSxOf(props)}
        text="Free mockup button: shows for a product that offers mockups, with a request form placed."
      />
    ) : null
  }
  // A priced product's button sits beside Buy now; otherwise (no price, a
  // quoted pick, online orders paused) it is the main action.
  const main = !s.priced || s.buyBlocked
  return (
    <Button
      ref={ref}
      {...rest}
      variant={main ? 'contained' : 'text'}
      color="primary"
      size="large"
      aria-expanded={page!.mockupSignal > 0}
      onClick={page!.openMockup}
      {...(main ? { 'data-builder-primary': '' } : { 'data-builder-more': '' })}
      sx={[{ whiteSpace: 'nowrap' }, main ? { flex: 1 } : {}, ...nodeSxOf(props)]}
    >
      {words || MOCKUP_LABEL_DEFAULT}
    </Button>
  )
})
ProductMockupButton.displayName = 'AglynProductMockupButton'

// ---------------------------------------------------------------------------
// The request form
// ---------------------------------------------------------------------------

/**
 * Where the free mockup's request form goes: the form placed inside it
 * opens when a shopper presses "Get a free mockup", and its Product and
 * options field reads the picks. On the canvas it stays open to design.
 */
export const ProductRequestForm = forwardRef<HTMLDivElement, PieceProps<object>>((props, ref) => {
  const { sx: _sx, children, ...rest } = props
  const page = useProductPage()
  const canvas = useOnCanvas()
  useRegisterPiece(page, 'request-form')
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const signal = page?.mockupSignal ?? 0
  useEffect(() => {
    if (!signal) return
    setOpen(true)
    // After it has opened, so it is where the page scrolls to.
    window.setTimeout(() => boxRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }), 50)
  }, [signal])
  const setRefs = useCallback(
    (element: HTMLDivElement | null) => {
      boxRef.current = element
      if (typeof ref === 'function') ref(element)
      else if (ref) ref.current = element
    },
    [ref],
  )
  const piece = usePiece(ref, props, rest, 'Request form', { width: '100%', height: 120 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  if (!canvas && !s.offersMockup) return null
  const empty = !children || (Array.isArray(children) && children.length === 0)
  const picks = productBuilderPicks({
    product: s.view,
    variant: s.variant,
    addOns: s.addOns,
    quantity: s.quantity,
    ready: s.pageAddOns.ready,
    problem: s.pageAddOns.ready ? undefined : s.pageAddOns.error,
    total: s.priced ? s.shopper.format(s.shopperUnitMinor * s.quantity) : undefined,
  })
  return (
    <Collapse in={open || canvas} ref={setRefs} {...rest} sx={[{ scrollMarginTop: 80 }, ...nodeSxOf(props)]}>
      <ProductBuilderContext.Provider value={picks}>
        {empty ? (
          <Typography variant="body2" color="text.secondary">
            {'Drop a request form here: a form with a Product and options field, the contact fields and a ' +
              'File upload for artwork. It opens with the shopper’s picks when they press Get a free mockup.'}
          </Typography>
        ) : (
          children
        )}
      </ProductBuilderContext.Provider>
    </Collapse>
  )
})
ProductRequestForm.displayName = 'AglynProductRequestForm'

// ---------------------------------------------------------------------------
// The build bar, the picks, the notes
// ---------------------------------------------------------------------------

export interface ProductBuildBarProps {
  /** Stays at the bottom of the screen while the shopper works down the steps; on unless false. */
  sticky?: boolean
}

/**
 * A bar for the total, the picks and the buttons placed in it. On a phone it
 * is one row (the total beside the main button) and the rest opens from the
 * picks toggle, so the bar never covers the steps.
 */
export const ProductBuildBar = forwardRef<HTMLDivElement, PieceProps<ProductBuildBarProps>>((props, ref) => {
  const { sticky, sx: _sx, children, ...rest } = props
  const [open, setOpen] = useState(false)
  const bar = useMemo(() => ({ open, setOpen }), [open])
  const piece = usePiece(ref, props, rest, 'Build bar', { width: '100%', height: 72 })
  const canvas = useOnCanvas()
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  if (!canvas && !s.priced && !s.offersMockup) return null
  return (
    <Paper
      ref={ref}
      {...rest}
      elevation={6}
      component="section"
      aria-label="Your build"
      data-open={open ? 'true' : 'false'}
      sx={[
        (theme) => ({
          ...(sticky !== false ? { position: 'sticky', bottom: 0, zIndex: 2 } : {}),
          px: 2,
          py: 1.5,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          columnGap: 1,
          rowGap: 1,
          borderRadius: 1,
          [theme.breakpoints.down('sm')]: {
            // Square at the screen's edge on a phone, as a bar.
            mx: -2,
            borderRadius: 0,
            py: 1,
            rowGap: 0.5,
            '& [data-builder-head]': { order: -2, flex: '1 1 0' },
            '& [data-builder-primary]': { order: -1, flex: 'none', minHeight: 40, px: 2, py: 0.75 },
            // Closed: the total, the picks toggle and the main button.
            '&[data-open="false"] [data-builder-more]': { display: 'none' },
          },
        }),
        ...nodeSxOf(props),
      ]}
    >
      <BuildBarContext.Provider value={bar}>{children}</BuildBarContext.Provider>
    </Paper>
  )
})
ProductBuildBar.displayName = 'AglynProductBuildBar'

/** "3 picks ▾" and the list of every pick so far, in step order. */
export const ProductPicks = forwardRef<HTMLDivElement, PieceProps<{ label?: string }>>((props, ref) => {
  const { label, sx: _sx, children: _children, ...rest } = props
  const bar = useContext(BuildBarContext)
  const [ownOpen, setOwnOpen] = useState(false)
  const listId = useId()
  const piece = usePiece(ref, props, rest, 'Your picks', { width: 100, height: 28 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  const open = bar ? bar.open : ownOpen
  const setOpen = bar ? bar.setOpen : setOwnOpen
  const lines = builderLines(s)
  const words = String(label ?? '').trim() || (lines.length ? `${lines.length} pick${lines.length === 1 ? '' : 's'}` : 'More')
  return (
    <Box ref={ref} {...rest} sx={[{ flexBasis: '100%', minWidth: 0 }, ...nodeSxOf(props)]}>
      <Button
        size="small"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(!open)}
        sx={{ minWidth: 0, px: 0.5, ml: -0.5 }}
      >
        {`${words} ${open ? '▴' : '▾'}`}
      </Button>
      <Collapse in={open} id={listId}>
        <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.25 }}>
          {lines.map((line) => (
            <Box key={line.label} sx={{ display: 'contents' }}>
              <Typography component="dt" variant="body2" color="text.secondary">
                {line.label}
              </Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0 }}>
                {line.quoted ? `${line.value} (priced in your quote)` : line.value}
              </Typography>
            </Box>
          ))}
        </Box>
      </Collapse>
    </Box>
  )
})
ProductPicks.displayName = 'AglynProductPicks'

/** Every pick in step order, as the build bar lists it. */
function builderLines(s: ProductPageState): Array<{ label: string; value: string; quoted?: boolean }> {
  const lines: Array<{ label: string; value: string; quoted?: boolean }> = []
  const options = s.variant?.options ?? s.selections
  for (const option of s.presentedOptions) {
    if (option.mode !== 'hidden' && options[option.name]) lines.push({ label: option.name, value: options[option.name] })
  }
  const groups = s.showAddOns ? s.addOnGroups : []
  for (const group of CommerceModel.shownModifierGroups(groups, s.addOns)) {
    if (CommerceModel.modifierGroupIsWriteIn(group)) {
      const text = CommerceModel.cleanWriteIn(s.addOns.find((pick) => pick.groupId === group.id)?.text, group)
      if (text) lines.push({ label: group.name, value: text })
      continue
    }
    const chosen = group.options.filter((option) =>
      s.addOns.some((pick) => pick.groupId === group.id && pick.optionId === option.id),
    )
    if (!chosen.length) continue
    lines.push({
      label: group.name,
      value: chosen.map((option) => option.name).join(', '),
      ...(chosen.some(CommerceModel.modifierOptionIsQuoted) ? { quoted: true } : {}),
    })
  }
  return lines
}

/** What the page says about the picks: what is still to choose, or why the buttons are off. */
export const ProductNotes = forwardRef<HTMLDivElement, PieceProps<object>>((props, ref) => {
  const { sx: _sx, children: _children, ...rest } = props
  const page = useProductPage()
  const canvas = useOnCanvas()
  const piece = usePiece(ref, props, rest, 'Notes', { width: '50%', height: 20 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  const offersMockup = canvas ? s.view.mockupRequests === true || page!.hasRequestForm : s.offersMockup
  const note = !s.priced
    ? 'Not on sale yet — check back soon.'
    : s.ordersPaused
      ? CommerceModel.onlineOrdersPausedNote(offersMockup ? (page!.labels.mockup ?? '') : undefined)
      : !s.pageAddOns.ready && s.pageAddOns.error && !s.variant?.soldOut
      ? s.pageAddOns.error
      : s.quotedPicked
        ? productPageQuotedNote(s.pageAddOns.quoted, offersMockup ? (page!.labels.mockup ?? '') : undefined)
        : ''
  if (!note) {
    return canvas ? (
      <CanvasHint ref={ref} rest={rest} sx={nodeSxOf(props)} text="Notes: what is still to choose shows here." />
    ) : null
  }
  return (
    <Typography
      ref={ref}
      {...rest}
      variant="body2"
      color="text.secondary"
      aria-live="polite"
      sx={[{ flexBasis: '100%', minWidth: 0 }, ...nodeSxOf(props)]}
    >
      {note}
    </Typography>
  )
})
ProductNotes.displayName = 'AglynProductNotes'

// ---------------------------------------------------------------------------
// Checkout's questions, discount code, billing, use day, info panels
// ---------------------------------------------------------------------------

/** What checkout may ask or say: delivery, the destination, the terms, a refusal, the payment form. */
function ProductCheckoutBody(props: { s: ProductPageState; labels: { buy?: string } }) {
  const { s, labels } = props
  return (
    <>
      {s.addRefusal ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {s.addRefusal}
        </Alert>
      ) : null}
      {s.nativeCheckout ? (
        <Suspense fallback={<StorefrontPaymentElementFallback />}>
          <StorefrontPaymentElement
            clientSecret={s.nativeCheckout.clientSecret}
            publishableKey={s.nativeCheckout.publishableKey}
            stripeAccount={s.nativeCheckout.stripeAccount}
            wallets={s.nativeCheckout.wallets}
            payLabel={labels.buy || (s.subscribing ? 'Subscribe' : 'Pay now')}
            // An expired session is replaced, never replayed.
            onRestart={() => {
              s.attemptKey.current = ''
              s.setNativeCheckout(null)
              void s.handleBuy()
            }}
            onCancel={() => s.setNativeCheckout(null)}
          />
        </Suspense>
      ) : null}
      {s.fulfillment.offered && s.priced ? (
        <Box sx={{ mb: 2 }}>
          <CartFulfillmentChoice state={s.fulfillment} formatCents={s.shopper.formatBaseCents} />
        </Box>
      ) : null}
      {s.shipCountries && s.fulfillment.method === 'shipping' && s.priced ? (
        <TextField
          select
          label="Ship to"
          value={s.shipTo}
          onChange={(event) => s.setShipTo(event.target.value)}
          size="small"
          fullWidth
          helperText="Shipping rates depend on where this is going"
          sx={{ mb: 2 }}
        >
          {s.shipCountries.map((code) => (
            <MenuItem key={code} value={code}>
              {CommerceModel.CHECKOUT_SHIPPING_COUNTRY_NAMES[code] ?? code}
            </MenuItem>
          ))}
        </TextField>
      ) : null}
      {s.askPostal && s.fulfillment.method === 'shipping' && s.priced ? (
        <TextField
          label="Postal code"
          value={s.shipPostal}
          onChange={(event) => s.setShipPostal(event.target.value)}
          size="small"
          fullWidth
          helperText="Carrier rates depend on the postal code"
          slotProps={{ htmlInput: { autoComplete: 'shipping postal-code', maxLength: 12 } }}
          sx={{ mb: 2 }}
        />
      ) : null}
      {s.hardwareTermsAsked ? <HardwareTermsConsent answer={s.hardwareTerms} onChange={s.setHardwareTerms} /> : null}
      {s.status === 'ask' || s.status === 'unconfigured' ? (
        <Alert severity="info" sx={{ mb: 2 }}>
          {s.message}
        </Alert>
      ) : null}
      {s.status === 'error' ? (
        <Alert severity="error" sx={{ mb: 2 }}>
          {s.message || 'Checkout is unavailable right now.'}
        </Alert>
      ) : null}
      {s.variant?.soldOut && s.hostId ? (
        <Suspense fallback={null}>
          <ProductRestockNotify hostId={s.hostId} productId={s.view.id} siteFetch={s.siteFetch} />
        </Suspense>
      ) : null}
    </>
  )
}

/**
 * Where checkout's questions appear when it has any: pickup or delivery, the
 * destination, the terms for card reader hardware, a refusal, the payment
 * form, and the back-in-stock alert on a sold-out choice.
 */
export const ProductCheckout = forwardRef<HTMLDivElement, PieceProps<object>>((props, ref) => {
  const { sx: _sx, children: _children, ...rest } = props
  const page = useProductPage()
  const canvas = useOnCanvas()
  useRegisterPiece(page, 'checkout')
  const piece = usePiece(ref, props, rest, 'Checkout questions', { width: '100%', height: 24 })
  if ('early' in piece) return <>{piece.early}</>
  if (canvas) {
    return (
      <CanvasHint
        ref={ref}
        rest={rest}
        sx={nodeSxOf(props)}
        text="Checkout questions: delivery, where it ships and the payment form open here when a shopper buys."
      />
    )
  }
  return (
    <Box ref={ref} {...rest} sx={nodeSxOf(props)}>
      <ProductCheckoutBody s={piece.s} labels={page!.labels} />
    </Box>
  )
})
ProductCheckout.displayName = 'AglynProductCheckout'

export const ProductDiscountCode = forwardRef<HTMLDivElement, PieceProps<{ label?: string }>>((props, ref) => {
  const { label, sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref, props, rest, 'Discount code', { width: 220, height: 40 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  return (
    <TextField
      ref={ref}
      {...rest}
      label={String(label ?? '').trim() || 'Discount code'}
      value={s.coupon}
      onChange={(event) => s.setCoupon(event.target.value)}
      size="small"
      sx={[{ display: 'block' }, ...nodeSxOf(props)]}
    />
  )
})
ProductDiscountCode.displayName = 'AglynProductDiscountCode'

export const ProductBilling = forwardRef<HTMLDivElement, PieceProps<object>>((props, ref) => {
  const { sx: _sx, children: _children, ...rest } = props
  const canvas = useOnCanvas()
  const piece = usePiece(ref, props, rest, 'One-time or subscribe', { width: 240, height: 36 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  if (!s.subscription || !s.view.subscriptionOptional) {
    return canvas ? (
      <CanvasHint
        ref={ref}
        rest={rest}
        sx={nodeSxOf(props)}
        text="One-time or subscribe: shows for a product a shopper may subscribe to."
      />
    ) : null
  }
  return (
    <ToggleButtonGroup
      ref={ref}
      {...rest}
      value={s.billing}
      exclusive
      size="small"
      onChange={(_event, value) => {
        if (value === 'once' || value === 'subscribe') s.setBilling(value)
      }}
      sx={nodeSxOf(props)}
    >
      <ToggleButton value="once">{s.priced ? `One-time ${s.shopper.format(s.shopperUnitMinor)}` : 'One-time'}</ToggleButton>
      <ToggleButton value="subscribe">
        {s.priced ? `Subscribe ${s.shopper.format(s.shopperUnitMinor)}${s.intervalSuffix}` : 'Subscribe'}
      </ToggleButton>
    </ToggleButtonGroup>
  )
})
ProductBilling.displayName = 'AglynProductBilling'

export const ProductUseDay = forwardRef<HTMLDivElement, PieceProps<{ label?: string }>>((props, ref) => {
  const { label, sx: _sx, children: _children, ...rest } = props
  const canvas = useOnCanvas()
  const piece = usePiece(ref, props, rest, 'Day of use', { width: 220, height: 40 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  if (!s.priced || !s.variant?.asksUseDate || !s.storeTodayKey) {
    return canvas ? (
      <CanvasHint
        ref={ref}
        rest={rest}
        sx={nodeSxOf(props)}
        text="Day of use: shows for a pass the shopper may date."
      />
    ) : null
  }
  return (
    <Box ref={ref} {...rest} sx={nodeSxOf(props)}>
      <Suspense fallback={null}>
        <UseDayPicker
          value={s.useDay}
          onChange={s.setUseDay}
          todayKey={s.storeTodayKey}
          label={String(label ?? '').trim() || 'Day you will use it (optional)'}
          helperText="Leave it blank to use it the day you buy."
        />
      </Suspense>
    </Box>
  )
})
ProductUseDay.displayName = 'AglynProductUseDay'

export interface ProductInfoPanelsProps {
  /** Which folds: the facts the product holds, how it ships, or both. */
  show?: 'both' | 'details' | 'shipping'
}

export const ProductInfoPanels = forwardRef<HTMLDivElement, PieceProps<ProductInfoPanelsProps>>((props, ref) => {
  const { show, sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref, props, rest, 'Details and shipping', { width: '100%', height: 48 })
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  return (
    <Box ref={ref} {...rest} sx={nodeSxOf(props)}>
      <Suspense fallback={null}>
        <ProductDetailPanels
          product={s.view}
          variant={s.variant}
          presented={s.presentedOptions}
          returns={s.seededProduct?.id === s.view.id ? s.seededReturns : undefined}
          showDetails={show !== 'shipping'}
          showShipping={show !== 'details'}
        />
      </Suspense>
    </Box>
  )
})
ProductInfoPanels.displayName = 'AglynProductInfoPanels'

// ---------------------------------------------------------------------------
// Schemas and presets
// ---------------------------------------------------------------------------

const ICON = { path: mdiTagOutline.path, sx: { color: '#2e7d32' } }
const CATEGORY = Aglyn.ComponentCategory.COMMERCE

function pieceSchema<P>(
  id: Aglyn.ComponentId,
  displayName: string,
  description: string,
  attributes: Aglyn.ComponentSchema<P>['attributes'] = [],
  selfClosing = true,
): Aglyn.ComponentSchema<P> {
  return {
    $id: id,
    pluginId: BUNDLE_ID,
    displayName,
    description,
    category: CATEGORY,
    icon: ICON,
    ...(selfClosing ? { flags: { selfClosing: Aglyn.FEATURE_FLAG.ENABLED } } : {}),
    attributes,
  }
}

function piecePreset(id: Aglyn.ComponentId, displayName: string, description: string, props: object = {}): Aglyn.PresetSchema {
  return {
    $id: generatePresetId(id),
    type: Aglyn.NodeType.PRESET,
    displayName,
    pluginId: BUNDLE_ID,
    description,
    category: CATEGORY,
    icon: ICON,
    data: { $id: null, componentId: id, pluginId: BUNDLE_ID, props },
  }
}

const LABEL_ATTRIBUTE = (fallback: string) => ({
  name: 'label',
  label: 'Words on the button',
  description: `“${fallback}” when empty.`,
  component: Aglyn.FieldComponentType.TEXT_FIELD,
})

/** A node in the nested shape the Besigner pastes and the presets use. */
export type ProductNode = Aglyn.ConvertibleNode

const piece = (componentId: string, props: Record<string, unknown> = {}, sx?: Record<string, unknown>): ProductNode => ({
  $id: null,
  componentId,
  pluginId: BUNDLE_ID,
  props,
  ...(sx ? { sx } : {}),
})
const mui = (componentId: string, props: Record<string, unknown>, nodes: ProductNode[], sx?: Record<string, unknown>): ProductNode => ({
  $id: null,
  componentId,
  pluginId: Aglyn.MUI_BUNDLE_ID,
  props,
  ...(sx ? { sx } : {}),
  nodes,
})

/** What a Product detail block holds, as the conversion reads it. */
export interface ProductDetailSettings {
  slug?: string
  buyLabel?: string
  hideDescription?: boolean
  showCoupon?: boolean
  showDetails?: boolean
  showShipping?: boolean
  choiceStyle?: 'menus' | 'cards'
  mockupLabel?: string
}

/**
 * A Product and its pieces, laid out as the Product detail block draws
 * them: the pictures beside the buying column on a wide screen, under it on
 * a phone. The block's settings carry over to the pieces they belong to, and
 * what was placed in the block (the request form) goes into the Request form.
 */
export function productElementsTree(
  settings: ProductDetailSettings,
  requestForm: ProductNode[] = [],
  productId?: string,
): ProductNode {
  const cards = settings.choiceStyle === 'cards'
  const slug = String(settings.slug ?? '').trim()
  const label = (text?: string) => (String(text ?? '').trim() ? { label: String(text).trim() } : {})
  const buying: ProductNode[] = [
    piece(PRODUCT_NAME_ID),
    mui('muiStack', { direction: 'row', spacing: 1 }, [piece(PRODUCT_PRICE_ID), piece(PRODUCT_SAVE_ID)], {
      alignItems: 'center',
      flexWrap: 'wrap',
      marginBottom: 2,
    }),
    piece(PRODUCT_BILLING_ID, {}, { marginBottom: 2 }),
    piece(PRODUCT_CHOICES_ID, { style: cards ? 'cards' : 'menus' }),
    ...(settings.showCoupon ? [piece(PRODUCT_DISCOUNT_CODE_ID, {}, { marginBottom: 2 })] : []),
    piece(PRODUCT_USE_DAY_ID, {}, { marginBottom: 2 }),
    ...(cards
      ? [
          piece(PRODUCT_BUILD_BAR_ID, {}, { marginBottom: 2 }),
        ]
      : [
          mui(
            'muiStack',
            { direction: 'row', spacing: 1.5 },
            [
              piece(PRODUCT_QUANTITY_ID, { style: 'field' }),
              piece(PRODUCT_ADD_TO_CART_ID),
              piece(PRODUCT_BUY_NOW_ID, label(settings.buyLabel)),
            ],
            { alignItems: 'center', marginBottom: 2 },
          ),
          piece(PRODUCT_NOTES_ID, {}, { marginBottom: 2 }),
          piece(PRODUCT_MOCKUP_BUTTON_ID, label(settings.mockupLabel), { marginBottom: 2 }),
        ]),
    {
      ...piece(PRODUCT_REQUEST_FORM_ID, {}, { marginBottom: 2 }),
      nodes: requestForm,
    },
    piece(PRODUCT_CHECKOUT_ID),
    ...(settings.hideDescription ? [] : [piece(PRODUCT_DESCRIPTION_ID)]),
    ...(settings.showDetails || settings.showShipping
      ? [
          piece(PRODUCT_INFO_PANELS_ID, {
            show: settings.showDetails && settings.showShipping ? 'both' : settings.showDetails ? 'details' : 'shipping',
          }),
        ]
      : []),
  ]
  if (cards) {
    const bar = buying.find((node) => node.componentId === PRODUCT_BUILD_BAR_ID)!
    bar.nodes = [
      piece(PRODUCT_PRICE_ID, { show: 'total' }),
      piece(PRODUCT_PICKS_ID),
      piece(PRODUCT_NOTES_ID),
      piece(PRODUCT_QUANTITY_ID),
      piece(PRODUCT_ADD_TO_CART_ID),
      piece(PRODUCT_BUY_NOW_ID, label(settings.buyLabel)),
      piece(PRODUCT_MOCKUP_BUTTON_ID, label(settings.mockupLabel)),
    ]
  }
  return {
    $id: null,
    componentId: PRODUCT_ID,
    pluginId: BUNDLE_ID,
    props: {
      ...(productId ? { productId } : {}),
      ...(slug && !productId ? { slug } : {}),
    },
    nodes: [
      mui('muiGrid', { container: true, spacing: 4 }, [
        mui('muiGrid', { size: 'xs:12 md:6' }, [piece(PRODUCT_GALLERY_ID, cards ? { pinned: true } : {})]),
        mui('muiGrid', { size: 'xs:12 md:6' }, buying, { minWidth: 0 }),
      ]),
    ],
  }
}

/**
 * The Besigner's "Convert to elements" for a Product detail block: the same
 * page as a Product and its pieces, keeping the block's own styles and
 * position, so each piece can be picked and styled.
 */
export function convertProductDetailToElements(node: ProductNode): ProductNode {
  const props = (node.props ?? {}) as ProductDetailSettings & { sx?: Record<string, unknown> }
  const { sx: propsSx, ...settings } = props
  const tree = productElementsTree(settings, node.nodes ?? [])
  // Styling goes on the node's own sx, the one the Styles panel edits (AGL-1346).
  const sx = propsSx || node.sx ? { ...(propsSx ?? {}), ...(node.sx ?? {}) } : undefined
  return { ...tree, $id: node.$id ?? null, ...(sx ? { sx } : {}) }
}

export const presets: Aglyn.PresetSchema[] = [
  {
    $id: generatePresetId(PRODUCT_ID, 'page'),
    type: Aglyn.NodeType.PRESET,
    displayName: 'Product (all pieces)',
    pluginId: BUNDLE_ID,
    description: 'A product with its pictures, name, price, choices and buttons, each its own element',
    category: CATEGORY,
    icon: ICON,
    data: productElementsTree({}) as any,
  },
  {
    $id: generatePresetId(PRODUCT_ID, 'builder'),
    type: Aglyn.NodeType.PRESET,
    displayName: 'Product builder (all pieces)',
    pluginId: BUNDLE_ID,
    description: 'Choices as picture cards, a running total in a bar, and a free mockup request',
    category: CATEGORY,
    icon: ICON,
    data: productElementsTree({ choiceStyle: 'cards' }) as any,
  },
  piecePreset(PRODUCT_ID, 'Product', 'An empty Product: add its pieces inside'),
]

const productSchema: Aglyn.ComponentSchema<ProductProps> = {
  $id: PRODUCT_ID,
  pluginId: BUNDLE_ID,
  displayName: 'Product',
  description:
    'One product and the pieces that show it. Pick the product here; the name, price, pictures, choices and buttons inside it show that product.',
  category: CATEGORY,
  icon: ICON,
  attributes: [
    {
      name: 'productId',
      label: 'Product',
      description: 'The product to show. Leave it empty on your product page template: it shows the product the page is for.',
      component: Aglyn.FieldComponentType.PRODUCT_SELECT,
    },
  ],
}

/** Every piece's schema and preset, for the Commerce bundle. */
export const PRODUCT_BLOCKS: Aglyn.FeatureBundleEntry[] = [
  { component: Product as any, schema: productSchema, presets },
  {
    component: ProductName as any,
    schema: pieceSchema<ProductNameProps>(PRODUCT_NAME_ID, 'Product name', 'The product’s name, as a heading.', [
      {
        name: 'variant',
        label: 'Text size',
        description: 'Heading 4 when empty.',
        component: Aglyn.FieldComponentType.SELECT,
        options: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((value) => ({ value, label: `Heading ${value.slice(1)}` })),
      },
    ]),
    presets: [piecePreset(PRODUCT_NAME_ID, 'Product name', 'The product’s name')],
  },
  {
    component: ProductPrice as any,
    schema: pieceSchema<ProductPriceProps>(PRODUCT_PRICE_ID, 'Price', 'The price of one, with the picks so far, or the total.', [
      {
        name: 'show',
        label: 'Show',
        description: 'The price of one, or the total for the quantity (“Total: $388.00”).',
        component: Aglyn.FieldComponentType.SELECT,
        options: [
          { value: 'price', label: 'Price of one' },
          { value: 'total', label: 'Total' },
        ],
      },
    ]),
    presets: [
      piecePreset(PRODUCT_PRICE_ID, 'Price', 'The product’s price'),
      { ...piecePreset(PRODUCT_PRICE_ID, 'Total', 'The running total', { show: 'total' }), $id: generatePresetId(PRODUCT_PRICE_ID, 'total') },
    ],
  },
  {
    component: ProductGallery as any,
    schema: pieceSchema<ProductGalleryProps>(PRODUCT_GALLERY_ID, 'Product pictures', 'The main picture and the row of small ones; a pick with its own picture shows it.', [
      {
        name: 'pinned',
        label: 'Stay in view while scrolling',
        description: 'On a wide screen the picture stays beside the choices as the page scrolls.',
        component: Aglyn.FieldComponentType.SWITCH,
      },
      {
        name: 'thumbnails',
        label: 'Show small pictures',
        description: 'The row of small pictures under the main one.',
        component: Aglyn.FieldComponentType.SWITCH,
        initialValue: true,
      },
    ]),
    presets: [piecePreset(PRODUCT_GALLERY_ID, 'Product pictures', 'The product’s pictures')],
  },
  {
    component: ProductDescription as any,
    schema: pieceSchema(PRODUCT_DESCRIPTION_ID, 'Product description', 'The product’s description.'),
    presets: [piecePreset(PRODUCT_DESCRIPTION_ID, 'Product description', 'The product’s description')],
  },
  {
    component: ProductChoices as any,
    schema: pieceSchema<ProductChoicesProps>(PRODUCT_CHOICES_ID, 'Choices', 'The product’s options and add-ons: picture cards in numbered steps, or menus.', [
      {
        name: 'style',
        label: 'Show choices as',
        description: 'Picture cards (a card per choice with its picture, price and note), or menus.',
        component: Aglyn.FieldComponentType.SELECT,
        options: [
          { value: 'cards', label: 'Picture cards' },
          { value: 'menus', label: 'Menus' },
        ],
      },
      {
        name: 'only',
        label: 'Only this step',
        description: 'The name of one option or add-on group, such as “Size”, to place its step on its own. Empty shows every step.',
        component: Aglyn.FieldComponentType.TEXT_FIELD,
      },
      {
        name: 'numbered',
        label: 'Number the steps',
        description: 'Numbers each step and shows the row of steps above them.',
        component: Aglyn.FieldComponentType.SWITCH,
        initialValue: true,
      },
    ]),
    presets: [piecePreset(PRODUCT_CHOICES_ID, 'Choices', 'The product’s options and add-ons', { style: 'cards' })],
  },
  {
    component: ProductQuantity as any,
    schema: pieceSchema<ProductQuantityProps>(PRODUCT_QUANTITY_ID, 'Quantity', 'How many the shopper buys.', [
      {
        name: 'style',
        label: 'Look',
        description: 'A − 1 + stepper, or a number box.',
        component: Aglyn.FieldComponentType.SELECT,
        options: [
          { value: 'stepper', label: 'Stepper' },
          { value: 'field', label: 'Number box' },
        ],
      },
    ]),
    presets: [piecePreset(PRODUCT_QUANTITY_ID, 'Quantity', 'How many to buy')],
  },
  {
    component: ProductAddToCart as any,
    schema: pieceSchema<ProductButtonProps>(PRODUCT_ADD_TO_CART_ID, 'Add to cart button', 'Adds the product with its picks to the cart.', [
      LABEL_ATTRIBUTE('Add to cart'),
    ]),
    presets: [piecePreset(PRODUCT_ADD_TO_CART_ID, 'Add to cart button', 'Adds the product to the cart')],
  },
  {
    component: ProductBuyNow as any,
    schema: pieceSchema<ProductButtonProps>(PRODUCT_BUY_NOW_ID, 'Buy now button', 'Goes straight to checkout with the product and its picks.', [
      LABEL_ATTRIBUTE('Buy now'),
    ]),
    presets: [piecePreset(PRODUCT_BUY_NOW_ID, 'Buy now button', 'Goes straight to checkout')],
  },
  {
    component: ProductMockupButton as any,
    schema: pieceSchema<ProductButtonProps>(
      PRODUCT_MOCKUP_BUTTON_ID,
      'Free mockup button',
      'Opens the request form with the shopper’s picks. Shows for a product that offers free mockups.',
      [LABEL_ATTRIBUTE(MOCKUP_LABEL_DEFAULT)],
    ),
    presets: [piecePreset(PRODUCT_MOCKUP_BUTTON_ID, 'Free mockup button', 'Opens the request form')],
  },
  {
    component: ProductRequestForm as any,
    schema: pieceSchema(
      PRODUCT_REQUEST_FORM_ID,
      'Request form',
      'Holds the form the free mockup button opens. Put a form inside with a Product and options field: it arrives with the shopper’s picks.',
      [],
      false,
    ),
    presets: [piecePreset(PRODUCT_REQUEST_FORM_ID, 'Request form', 'Where the free mockup’s form goes')],
  },
  {
    component: ProductBuildBar as any,
    schema: pieceSchema<ProductBuildBarProps>(
      PRODUCT_BUILD_BAR_ID,
      'Build bar',
      'A bar for the total, the picks and the buttons placed in it, that stays at the bottom of the screen.',
      [
        {
          name: 'sticky',
          label: 'Stay at the bottom while scrolling',
          description: 'The bar stays in view while the shopper works down the steps.',
          component: Aglyn.FieldComponentType.SWITCH,
          initialValue: true,
        },
      ],
      false,
    ),
    presets: [piecePreset(PRODUCT_BUILD_BAR_ID, 'Build bar', 'Total, picks and buttons in a bar')],
  },
  {
    component: ProductPicks as any,
    schema: pieceSchema(PRODUCT_PICKS_ID, 'Your picks', 'A toggle that lists every pick so far.', [
      {
        name: 'label',
        label: 'Words on the toggle',
        description: '“3 picks” when empty.',
        component: Aglyn.FieldComponentType.TEXT_FIELD,
      },
    ]),
    presets: [piecePreset(PRODUCT_PICKS_ID, 'Your picks', 'Every pick so far')],
  },
  {
    component: ProductNotes as any,
    schema: pieceSchema(PRODUCT_NOTES_ID, 'Notes', 'What is still to choose, or why the buttons are off.'),
    presets: [piecePreset(PRODUCT_NOTES_ID, 'Notes', 'What is still to choose')],
  },
  {
    component: ProductCheckout as any,
    schema: pieceSchema(PRODUCT_CHECKOUT_ID, 'Checkout questions', 'Where delivery, the destination and the payment form open when a shopper buys.'),
    presets: [piecePreset(PRODUCT_CHECKOUT_ID, 'Checkout questions', 'Delivery, destination and payment')],
  },
  {
    component: ProductSave as any,
    schema: pieceSchema(PRODUCT_SAVE_ID, 'Save button', 'Saves the product to the shopper’s list.', [LABEL_ATTRIBUTE('Save')]),
    presets: [piecePreset(PRODUCT_SAVE_ID, 'Save button', 'Save to the shopper’s list')],
  },
  {
    component: ProductDiscountCode as any,
    schema: pieceSchema(PRODUCT_DISCOUNT_CODE_ID, 'Discount code', 'A field for a discount or coupon code before buying.', [
      {
        name: 'label',
        label: 'Label',
        description: '“Discount code” when empty.',
        component: Aglyn.FieldComponentType.TEXT_FIELD,
      },
    ]),
    presets: [piecePreset(PRODUCT_DISCOUNT_CODE_ID, 'Discount code', 'A discount code field')],
  },
  {
    component: ProductBilling as any,
    schema: pieceSchema(PRODUCT_BILLING_ID, 'One-time or subscribe', 'For a product a shopper may subscribe to: buy once or subscribe.'),
    presets: [piecePreset(PRODUCT_BILLING_ID, 'One-time or subscribe', 'Buy once or subscribe')],
  },
  {
    component: ProductUseDay as any,
    schema: pieceSchema(PRODUCT_USE_DAY_ID, 'Day of use', 'For a pass: the day the shopper will use it.', [
      {
        name: 'label',
        label: 'Label',
        description: '“Day you will use it (optional)” when empty.',
        component: Aglyn.FieldComponentType.TEXT_FIELD,
      },
    ]),
    presets: [piecePreset(PRODUCT_USE_DAY_ID, 'Day of use', 'The day a pass is used')],
  },
  {
    component: ProductInfoPanels as any,
    schema: pieceSchema<ProductInfoPanelsProps>(PRODUCT_INFO_PANELS_ID, 'Details and shipping', 'Folds with the facts the product holds and how it ships.', [
      {
        name: 'show',
        label: 'Show',
        description: 'Both folds, or one.',
        component: Aglyn.FieldComponentType.SELECT,
        options: [
          { value: 'both', label: 'Details and shipping' },
          { value: 'details', label: 'Details' },
          { value: 'shipping', label: 'Shipping & returns' },
        ],
      },
    ]),
    presets: [piecePreset(PRODUCT_INFO_PANELS_ID, 'Details and shipping', 'Product facts and shipping')],
  },
]
