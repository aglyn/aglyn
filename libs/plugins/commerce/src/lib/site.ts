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
import { mdiStorefrontOutline } from '@aglyn/shared-data-mdi'
import * as Account from './components/account'
import * as Cart from './components/cart'
import * as CurrencySelector from './components/currency-selector'
import * as Gate from './components/gate'
import * as GatedVideo from './components/gated-video'
import * as MemberFeed from './components/member-feed'
import * as MemberRecovery from './components/member-recovery'
import * as MemberSignin from './components/member-signin'
import * as MemberSignup from './components/member-signup'
import * as NewsletterSignup from './components/newsletter-signup'
import * as OrderStatus from './components/order-status'
import * as ProductDetail from './components/product-detail'
import { PRODUCT_BLOCKS } from './components/product-blocks'
import * as ReservationWidget from './components/reservation-widget'
import * as ProductGrid from './components/product-grid'
import * as ProductReviews from './components/product-reviews'
import * as QuotePage from './components/quote-page'
import * as ProductOptionsField from './components/product-options-field'
import * as RelatedProducts from './components/related-products'
import * as ReturnRequest from './components/return-request'
import * as Wishlist from './components/wishlist'
import { BUNDLE_ID } from './constants/bundle-common'
import { registerStorefrontProductService } from './components/storefront-product-service'
import { registerCommerceEmbedHandoff } from './embed-handoff'

/**
 * Commerce UI feature plugin (AGL-290): the storefront component set,
 * built on the feature-plugin pattern (AGL-277) — depends on the mui
 * bundle for primitives/theming and registers alongside it in the
 * besigner and the tenant renderer. Components join `COMMERCE_BUNDLE`
 * as they land (PLP AGL-291, PDP AGL-292, cart AGL-293, …); ids are
 * persisted in screen docs and never renamed.
 */
export const COMMERCE_BUNDLE: Aglyn.FeatureBundleEntry[] = [
  {
    component: ProductGrid.default,
    schema: ProductGrid.schema,
    presets: ProductGrid.presets,
  },
  {
    component: ProductDetail.default,
    schema: ProductDetail.schema,
    presets: ProductDetail.presets,
  },
  // A product page built from separate elements (12/2026): the Product and
  // its pieces, each selectable and styleable on the canvas.
  ...PRODUCT_BLOCKS,
  {
    component: Cart.default,
    schema: Cart.schema,
    presets: Cart.presets,
  },
  {
    component: Account.default,
    schema: Account.schema,
    presets: Account.presets,
  },
  {
    component: Wishlist.default,
    schema: Wishlist.schema,
    presets: Wishlist.presets,
  },
  {
    component: NewsletterSignup.default,
    schema: NewsletterSignup.schema,
    presets: NewsletterSignup.presets,
  },
  {
    component: Gate.default,
    schema: Gate.schema,
    presets: Gate.presets,
  },
  {
    component: GatedVideo.default,
    schema: GatedVideo.schema,
    presets: GatedVideo.presets,
  },
  {
    component: MemberFeed.default,
    schema: MemberFeed.schema,
    presets: MemberFeed.presets,
  },
  {
    component: MemberRecovery.default,
    schema: MemberRecovery.schema,
    presets: MemberRecovery.presets,
  },
  {
    component: MemberSignin.default,
    schema: MemberSignin.schema,
    presets: MemberSignin.presets,
  },
  {
    component: MemberSignup.default,
    schema: MemberSignup.schema,
    presets: MemberSignup.presets,
  },
  {
    component: ReservationWidget.default,
    schema: ReservationWidget.schema,
    presets: ReservationWidget.presets,
  },
  {
    component: ProductReviews.default,
    schema: ProductReviews.schema,
    presets: ProductReviews.presets,
  },
  {
    component: RelatedProducts.default,
    schema: RelatedProducts.schema,
    presets: RelatedProducts.presets,
  },
  {
    component: OrderStatus.default,
    schema: OrderStatus.schema,
    presets: OrderStatus.presets,
  },
  {
    component: ReturnRequest.default,
    schema: ReturnRequest.schema,
    presets: ReturnRequest.presets,
  },
  {
    component: QuotePage.default,
    schema: QuotePage.schema,
    presets: QuotePage.presets,
  },
  {
    // A form field (AGL-4098): a product and its options, for a quote
    // request. Its picker is a chunk of its own.
    component: ProductOptionsField.default,
    schema: ProductOptionsField.schema,
    presets: ProductOptionsField.presets,
  },
  {
    // Shoppers pick the currency prices show in (AGL-4248); hidden on a
    // store that sells in one currency.
    component: CurrencySelector.default,
    schema: CurrencySelector.schema,
    presets: CurrencySelector.presets,
  },
]

export function registerCommercePlugin(): void {
  // The canvas half only. The console registers the console half through its
  // own `console` surface, and a published page must never load console code
  // (AGL-3116): this runs on every page that places one of these elements.
  // The embed hand-off's `cart.add` is registered first and on every call:
  // the registry keeps the first one, and a page whose only element is an
  // embed loads this entry for that action alone.
  registerCommerceEmbedHandoff()
  // Elements of other plugins placed inside a Product read it and attach
  // their records to its line through this service (AGL-4289).
  registerStorefrontProductService()
  if (Aglyn.plugins.getDependency(BUNDLE_ID)) return
  Aglyn.plugins.addDependency(
    Aglyn.defineUiFeatureBundle(
      {
        bundleId: BUNDLE_ID,
        displayName: 'Commerce',
        description: 'Storefront blocks: product grids, detail, cart',
        icon: { path: mdiStorefrontOutline.path },
        components: COMMERCE_BUNDLE,
      },
      Aglyn.components,
    ),
  )
}
