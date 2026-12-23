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
import * as CommerceModel from '../model'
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
import { MOCKUP_LABEL_DEFAULT, PRICE_COMING_SOON_LABEL, productPageQuotedNote } from './product-page-model'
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
 *
 * This file is the views, in their own chunk: `product-blocks.tsx` holds the
 * ids, schemas, presets and the conversion, which load with the plugin, and
 * draws each piece from here only on a page that has one.
 */


/** The free-mockup button's words when the site builder typed none. */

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
  // In state, not a ref object: the effect runs again whenever the column itself changes.
  const [column, setColumn] = useState<HTMLDivElement | null>(null)
  const [stickyTop, setStickyTop] = useState(16)
  // Pinned: a page card that clips with `overflow: hidden` would stop the
  // picture sticking, so those ancestors are switched to `clip` while it is here.
  useEffect(() => {
    if (!pinned || !column) return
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
  }, [pinned, column])
  const setRefs = useCallback(
    (element: HTMLDivElement | null) => {
      setColumn(element)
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
  /** Cards: fill each picture's frame (`cover`, the default) or show the whole picture (`contain`). */
  pictureFit?: 'cover' | 'contain'
  /** Cards: a price on each option's card; on unless false. */
  showPrices?: boolean
  /** Cards: a button per first word of the names ("Nova", "Strike"), each card named by the rest. */
  groupByFirstWord?: boolean
}

/** Whether a step's name is the one asked for, ignoring case and spaces. */
function sameStep(name: string, wanted: string): boolean {
  const clean = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ')
  return clean(name) === clean(wanted)
}

export const ProductChoices = forwardRef<HTMLDivElement, PieceProps<ProductChoicesProps>>((props, ref) => {
  const { style, only, numbered, pictureFit, showPrices, groupByFirstWord, sx: _sx, children: _children, ...rest } = props
  const piece = usePiece(ref, props, rest, 'Choices', { width: '100%', height: 160 })
  const canvas = useOnCanvas()
  if ('early' in piece) return <>{piece.early}</>
  const { s } = piece
  const wanted = String(only ?? '').trim()
  const options = s.presentedOptions.filter((option) => !wanted || sameStep(option.name, wanted))
  // Every group, so a step on its own still knows the picks it depends on.
  const allGroups = s.showAddOns ? s.addOnGroups : []
  const groups = allGroups.filter((group) => !wanted || sameStep(group.name, wanted))
  const onlyGroupIds = wanted ? groups.map((group) => group.id) : undefined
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
  // A step on its own whose choice is not picked yet takes no room on the page.
  if (!choosable.length && !fixed.length && !groups.some((group) => CommerceModel.modifierGroupShown(group, allGroups, s.addOns))) {
    return canvas ? (
      <CanvasHint ref={ref} rest={rest} sx={sx} text={`Choices: “${groups[0].name}” shows once the choice it goes with is picked.`} />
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
                groups={allGroups}
                onlyGroupIds={onlyGroupIds}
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
            groups={allGroups}
            onlyGroupIds={onlyGroupIds}
            variantId={s.variant?.id}
            value={s.addOns}
            onChange={(next) => {
              s.setActiveImage(null)
              s.setAddOns(next)
            }}
            formatCents={s.shopper.formatBaseCents}
            formatAddOn={s.shopper.formatAddOn}
            formatVariant={s.shopper.formatVariant}
            unpricedLabel={PRICE_COMING_SOON_LABEL}
            disabled={disabled}
            steps={numbered !== false}
            pictureFit={pictureFit === 'contain' ? 'contain' : 'cover'}
            showPrices={showPrices !== false}
            groupByFirstWord={groupByFirstWord === true}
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
      sx={[{ whiteSpace: 'nowrap', flex: '1 1 auto' }, ...nodeSxOf(props)]}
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
      sx={[{ whiteSpace: 'nowrap' }, main ? { flex: '1 1 auto' } : {}, ...nodeSxOf(props)]}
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
          // A button is never narrower than its label: sized from the label
          // (not from 0), one that does not fit beside the others moves to
          // the next row and fills it, whatever the width or the count.
          '& .MuiButton-root': { flexBasis: 'auto' },
          [theme.breakpoints.down('sm')]: {
            // Square at the screen's edge on a phone, as a bar.
            mx: -2,
            borderRadius: 0,
            py: 1,
            rowGap: 0.5,
            // The total keeps its width: a main button that does not fit beside it goes under it.
            '& [data-builder-head]': { order: -2, flex: '1 1 0', minWidth: 'auto' },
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
