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
import { Suspense, forwardRef, lazy, type ComponentType } from 'react'
import { BUNDLE_ID } from '../constants/bundle-common'
import { generatePresetId } from '../utils/generate-preset-id'
import type {
  ProductBuildBarProps,
  ProductButtonProps,
  ProductChoicesProps,
  ProductGalleryProps,
  ProductInfoPanelsProps,
  ProductNameProps,
  ProductPriceProps,
  ProductProps,
  ProductQuantityProps,
} from './product-blocks-view'
import { MOCKUP_LABEL_DEFAULT } from './product-page-model'

/*
 * The Product element and its pieces: ids, schemas, presets and "Convert to
 * elements". What they draw lives in `product-blocks-view.tsx`, its own
 * chunk, so a site with no product page never downloads it.
 * The ids are persisted in page documents: never rename.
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

type ViewName =
  | 'Product'
  | 'ProductName'
  | 'ProductPrice'
  | 'ProductGallery'
  | 'ProductDescription'
  | 'ProductChoices'
  | 'ProductQuantity'
  | 'ProductAddToCart'
  | 'ProductBuyNow'
  | 'ProductMockupButton'
  | 'ProductRequestForm'
  | 'ProductBuildBar'
  | 'ProductPicks'
  | 'ProductNotes'
  | 'ProductCheckout'
  | 'ProductSave'
  | 'ProductDiscountCode'
  | 'ProductBilling'
  | 'ProductUseDay'
  | 'ProductInfoPanels'

/** One piece, drawn from the views chunk once a page that has it renders. */
function lazyPiece(name: ViewName): ComponentType<any> {
  const View = lazy(() =>
    import('./product-blocks-view').then((module) => ({ default: module[name] as ComponentType<any> })),
  )
  const Piece = forwardRef<unknown, Record<string, unknown>>((props, ref) => (
    <Suspense fallback={null}>
      <View ref={ref} {...props} />
    </Suspense>
  ))
  Piece.displayName = name
  return Piece
}

const Product = lazyPiece('Product')
const ProductName = lazyPiece('ProductName')
const ProductPrice = lazyPiece('ProductPrice')
const ProductGallery = lazyPiece('ProductGallery')
const ProductDescription = lazyPiece('ProductDescription')
const ProductChoices = lazyPiece('ProductChoices')
const ProductQuantity = lazyPiece('ProductQuantity')
const ProductAddToCart = lazyPiece('ProductAddToCart')
const ProductBuyNow = lazyPiece('ProductBuyNow')
const ProductMockupButton = lazyPiece('ProductMockupButton')
const ProductRequestForm = lazyPiece('ProductRequestForm')
const ProductBuildBar = lazyPiece('ProductBuildBar')
const ProductPicks = lazyPiece('ProductPicks')
const ProductNotes = lazyPiece('ProductNotes')
const ProductCheckout = lazyPiece('ProductCheckout')
const ProductSave = lazyPiece('ProductSave')
const ProductDiscountCode = lazyPiece('ProductDiscountCode')
const ProductBilling = lazyPiece('ProductBilling')
const ProductUseDay = lazyPiece('ProductUseDay')
const ProductInfoPanels = lazyPiece('ProductInfoPanels')

// ---------------------------------------------------------------------------
// Schemas and presets
// ---------------------------------------------------------------------------

const ICON = { path: mdiTagOutline.path, sx: { color: 'success.main' } }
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
      {
        name: 'pictureFit',
        label: 'Card pictures',
        description: 'Fill each card’s frame with its picture (some of it may be cut off), or show the whole picture on a light tint, such as a whole jersey or sign.',
        component: Aglyn.FieldComponentType.SELECT,
        options: [
          { value: 'cover', label: 'Fill the frame' },
          { value: 'contain', label: 'Show the whole picture' },
        ],
      },
      {
        name: 'showPrices',
        label: 'Show prices on cards',
        description: 'A price on each option’s card. Turn it off when every choice costs the same and the price shows elsewhere; a choice that costs more still says how much.',
        component: Aglyn.FieldComponentType.SWITCH,
        initialValue: true,
      },
      {
        name: 'groupByFirstWord',
        label: 'Group by first word',
        description: 'For choices named like “Nova Black Out” and “Strike Sapphire”: a button for each first word (Nova, Strike) over the cards of the one picked, each card named by the rest (Black Out).',
        component: Aglyn.FieldComponentType.SWITCH,
        initialValue: false,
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
