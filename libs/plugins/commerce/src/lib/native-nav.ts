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

import {
  type NativeNavContribution,
  type NativeNavCreateContribution,
  type NativeNavElsewhere,
  nativeNavHubSection,
  nativeNavIcon,
  nativeNavRef,
} from '@aglyn/aglyn/app-utils/native-nav'
import type { NativeLinkRoute } from '@aglyn/aglyn/app-utils/native-links'

/**
 * Orders and Products in the native apps' navigation (AGL-3943): the rows this plugin
 * adds to the manifest the shells draw, placed into the core's lists by
 * `order` (`assembleNativeNav`, `generate:native-contracts`). Labels are the
 * console's words, held by `apps/console/specs/native-nav-manifest.spec.ts`.
 *
 * Imports only the core's plain nav module, so the native contracts read it.
 */

export const NATIVE_NAV_ROWS: readonly NativeNavContribution[] = [
  {
    list: 'site',
    group: 'sell',
    row: {
      id: 'orders',
      label: 'Orders',
      icon: nativeNavIcon('bag', 'shopping_bag'),
      screen: 'commerce.orders',
      pluginId: 'commerce',
      order: 10,
      sections: [
        nativeNavHubSection('host', '/products', 'orders', 'Orders', 'commerce.orders'),
        nativeNavHubSection('host', '/products', 'subscriptions', 'Subscriptions', 'commerce.subscriptions'),
        nativeNavHubSection('host', '/products', 'returns', 'Returns', 'commerce.returns'),
        nativeNavHubSection('host', '/products', 'reservations', 'Reservations', 'commerce.reservations'),
      ],
      docs: '/commerce-and-bookings/commerce/overview',
      console: nativeNavRef('hostPluginSection', '/products/orders'),
    },
  },
  {
    list: 'site',
    group: 'sell',
    row: {
      id: 'products',
      label: 'Products',
      icon: nativeNavIcon('tag', 'sell'),
      screen: 'commerce.products',
      pluginId: 'commerce',
      order: 20,
      keywords: ['catalog', 'stock', 'inventory'],
      sections: [
        nativeNavHubSection('host', '/products', 'catalog', 'Catalog', 'commerce.products'),
        nativeNavHubSection('host', '/products', 'promotions', 'Promotions', 'commerce.promotions'),
        nativeNavHubSection('host', '/products', 'analytics', 'Analytics', 'commerce.sales'),
        // The console's Settings group (`COMMERCE_CONSOLE_SECTIONS`): each page's own
        // settings, then the zone where other plugins' cards for that page land.
        // Point of sale: natively its hardware shop and the readers waiting to be set up
        // (AGL-4038); the registers and POS devices live in the POS app.
        nativeNavHubSection('host', '/products', 'payments', 'Payments', 'commerce.settingsPayments'),
        nativeNavHubSection('host', '/products', 'checkout', 'Checkout', 'commerce.settingsCheckout'),
        nativeNavHubSection('host', '/products', 'taxes', 'Taxes', 'commerce.settingsTaxes'),
        nativeNavHubSection('host', '/products', 'shipping', 'Shipping & delivery', 'commerce.settingsShipping'),
        nativeNavHubSection('host', '/products', 'notifications', 'Notifications', 'commerce.settingsNotifications'),
        nativeNavHubSection('host', '/products', 'pos', 'Point of sale', 'commerce.hardware'),
        nativeNavHubSection('host', '/products', 'channels', 'Sales channels', 'commerce.settingsChannels'),
        nativeNavHubSection('host', '/products', 'integrations', 'Integrations', 'commerce.settings'),
      ],
      actions: [
        {
          id: 'scan',
          label: 'Scan stock',
          icon: nativeNavIcon('barcode.viewfinder', 'qr_code_scanner'),
          screen: 'commerce.scan',
        },
        {
          id: 'newProduct',
          label: 'New product',
          icon: nativeNavIcon('plus', 'add'),
          screen: 'commerce.product',
          params: { new: '1' },
        },
      ],
      docs: '/commerce-and-bookings/commerce/overview',
      console: nativeNavRef('hostPluginTab', '/products'),
    },
  },
]

/** The console's POS tab is the register app's, not a row of this one. */
export const NATIVE_NAV_ELSEWHERE: readonly NativeNavElsewhere[] = [
  { console: nativeNavRef('hostPluginTab', '/pos'), where: 'The POS app' },
]

/** A product ("Add product" on Catalog) and a draft order ("Draft order" on Orders). */
export const NATIVE_NAV_CREATE: readonly NativeNavCreateContribution[] = [
  {
    scope: 'site',
    item: {
      id: 'product',
      label: 'Product',
      icon: nativeNavIcon('tag', 'sell'),
      screen: 'commerce.product',
      params: { new: '1' },
      pluginId: 'commerce',
      planFeature: 'commerce',
      order: 20,
      console: nativeNavRef('hostPluginSection', '/products/catalog'),
    },
  },
  {
    scope: 'site',
    item: {
      id: 'draftOrder',
      label: 'Draft order',
      icon: nativeNavIcon('link.badge.plus', 'link'),
      screen: 'commerce.orders',
      params: { new: '1' },
      pluginId: 'commerce',
      planFeature: 'commerce',
      order: 30,
      console: nativeNavRef('hostPluginSection', '/products/orders'),
    },
  },
]

/**
 * The console paths this plugin's screens answer in the apps (AGL-4305): both apps register exactly these from the
 * generated table (`NATIVE_DEEP_LINKS`), and `apps/console/specs/native-link-coverage.spec.ts` holds every console URL to
 * it. Each id is one `mobile.contributes.deepLinks` names in plugins.config.json.
 */
export const NATIVE_NAV_LINKS: readonly NativeLinkRoute[] = [
  { plugin: 'commerce', id: 'commerce.orders-page', path: '/products/orders', screen: 'commerce.orders' },
  { plugin: 'commerce', id: 'commerce.products-page', path: '/products', screen: 'commerce.products' },
  { plugin: 'commerce', id: 'commerce.catalog-page', path: '/products/catalog', screen: 'commerce.products' },
  { plugin: 'commerce', id: 'commerce.product-link', path: '/products/catalog?product=:productId', screen: 'commerce.product' },
  { plugin: 'commerce', id: 'commerce.order-link', path: '/products/orders?order=:orderId', screen: 'commerce.order' },
  { plugin: 'commerce', id: 'commerce.quote-link', path: '/products/orders?quote=:quote', screen: 'commerce.quote' },
  { plugin: 'commerce', id: 'commerce.returns-page', path: '/products/returns', screen: 'commerce.returns' },
  { plugin: 'commerce', id: 'commerce.return-link', path: '/products/returns?return=:returnId', screen: 'commerce.return' },
  { plugin: 'commerce', id: 'commerce.shipping-page', path: '/products/shipping', screen: 'commerce.settingsShipping' },
  { plugin: 'commerce', id: 'commerce.pos-page', path: '/products/pos', screen: 'commerce.hardware' },
  { plugin: 'commerce', id: 'commerce.tap-to-pay-link', path: '/products/pos?setUp=:setUp', screen: 'commerce.card-readers' },
  { plugin: 'commerce', id: 'commerce.notifications-page', path: '/products/notifications', screen: 'commerce.settingsNotifications' },
  // The store's analytics section is the Sales screen the Products row's Analytics section opens (AGL-4305).
  { plugin: 'commerce', id: 'commerce.analytics-page', path: '/products/analytics', screen: 'commerce.sales' },
  // The retired `settings` section, which the console sends to Payments (`COMMERCE_RETIRED_SECTIONS`, AGL-4305).
  { plugin: 'commerce', id: 'commerce.retired-settings-page', path: '/products/settings', screen: 'commerce.settingsPayments' },
]
