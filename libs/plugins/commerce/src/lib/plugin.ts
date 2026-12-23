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
import { lazy } from 'react'
const PosConsolePage = lazy(() => import('./components/console/pos-page.component'))
/** The customer display (AGL-3608): loads only on the public page that shows it. */
const PosDisplayPage = lazy(() => import('./components/console/pos-display-page.component'))
const PosKioskPage = lazy(() => import('./components/console/pos-kiosk-page.component'))
const PosHardwareTermsPage = lazy(() => import('./components/console/pos-hardware-terms-page.component'))
const PosHardwareTermsSignPage = lazy(() => import('./components/console/pos-hardware-terms-sign-page.component'))
/** Staff → Hardware orders (AGL-4038): loads only on its staff page. */
const PosHardwareOrdersStaffPage = lazy(
  () => import('./components/console/pos-hardware-orders-staff-page.component'),
)
/** Staff → Reader start-up screen (AGL-4048): loads only on its staff page. */
const PosReaderSplashStaffPage = lazy(
  () => import('./components/console/pos-reader-splash-staff-page.component'),
)
const CommerceGlanceCard = lazy(
  () => import('./components/console/commerce-glance-card.component'),
)
const NewestSiteUsersCard = lazy(
  () => import('./components/console/newest-site-users-card.component'),
)
const SiteMemberPurchases = lazy(
  () => import('./components/console/site-member-purchases.component'),
)
/** "Do you charge sales tax?" in Create site (AGL-4061): loads only with that dialog. */
// Apps linked through the WooCommerce connector, on the store's
// Integrations page (`server/woo/woo-connections.ts`).
const WooConnectionsCard = lazy(() => import('./components/console/woo-connections-card.component'))
const NewStoreTaxQuestion = lazy(
  () => import('./components/console/new-store-tax-question.component'),
)
import {
  COMMERCE_CONSOLE_SECTIONS,
  COMMERCE_RETIRED_SECTIONS,
} from './components/commerce-console-sections'
import { BUNDLE_ID } from './constants/bundle-common'
import { COMMERCE_PERMISSIONS } from './model/plugin-permissions'
import { registerCommerceRecordLists } from './model/commerce-record-lists'
import { registerCommerceRecordRoutes } from './model/commerce-record-routes'
import { registerCommerceZones } from './components/console/product-zones'
import { registerCommerceOrderZones } from './components/console/order-zones'
import { registerCommerceReturnZones } from './components/console/return-zones'
import { registerCommerceStoreZones } from './components/console/store-zones'
import { registerCommercePosZones } from './components/console/pos-zones'
import { registerCommerceTransferUi } from './transfer/register-transfer-ui'
import { registerProductCatalogService } from './components/console/product-catalog-service'
import { COMMERCE_SEARCH_SOURCES } from './model/commerce-search-sources'
import { COMMERCE_CONFIG_SCHEMA } from './plugin-config'

/** Code-split: the Products console page only loads when opened. */
const CommerceConsolePage = lazy(() => import('./components/commerce-console-page'))
/** "Start a quote" on a quote request in the Inbox and on a contact in the CRM (AGL-4098). */
const QuoteStartFromRequest = lazy(() => import('./components/console/quote-start.component'))
const QuoteStartFromContact = lazy(() =>
  import('./components/console/quote-start.component').then((module) => ({ default: module.QuoteStartFromContact })),
)

/**
 * Console half (AGL-395): registers the Products nav item in the
 * ConsoleExtension registry so the commerce console surface is owned by the
 * plugin, like events and email. The page body still lives in the console
 * app (`/[hostId]/products`): its product editor depends on the app's media
 * browser, which transitively pulls in the org/session context, so a full
 * body relocation needs a plugin-consumable media-picker context first —
 * tracked as follow-up. The nav item omits a `Component`, so the shell's
 * nav renders the link and the existing named route serves the page.
 */
export function registerCommerceConsole(): void {
  // Where a product is read, for surfaces outside this plugin (AGL-3080).
  registerCommerceRecordRoutes()
  registerCommerceRecordLists()
  // The zones its product editor, products hub and CSV import dialog host,
  // with the props each hands a widget (AGL-2916, AGL-3080).
  registerCommerceZones()
  // …and the order dialog's two (AGL-3611), where a shipping plugin's widget
  // buys a label and records the shipment through the dialog's own route.
  registerCommerceOrderZones()
  // …and the return dialog's (AGL-3611), where a shipping plugin's widget
  // buys the buyer a return label and attaches it through this plugin's route.
  registerCommerceReturnZones()
  // The orders list's bulk actions and the store's Settings (AGL-3612).
  registerCommerceStoreZones()
  // The register's orders from other channels — a delivery app's (AGL-3644).
  registerCommercePosZones()
  // Its import and export resources' names and the products wizard's own
  // step (AGL-3531); the server halves register from the console's server
  // declarations.
  registerCommerceTransferUi()
  // The products another plugin's console page picks from (AGL-4291).
  registerProductCatalogService()
  // Plugin-declared permissions (AGL-435): tier defaults ride every
  // resolved role set; custom roles override key-by-key.
  Aglyn.registerPluginPermissions(COMMERCE_PERMISSIONS)
  // Register discount ceiling (AGL-2161) — the generic settings card renders
  // it from this schema, so there is no bespoke UI to keep in sync.
  Aglyn.registerPluginConfigSchema(COMMERCE_CONFIG_SCHEMA)
  Aglyn.registerConsoleExtension({
    pluginId: BUNDLE_ID,
    displayName: 'Commerce',
    searchSources: COMMERCE_SEARCH_SOURCES,
    // The screen a register turns toward its customer (AGL-3608), at
    // `/kiosk/commerce/pos-display`. No staff session: the device proves
    // itself with the display token it got by pairing, and
    // `server/pos-display.ts` refuses every read without one.
    // Every workspace's orders from the POS hardware shop (AGL-4038), where
    // staff record Stripe's order id and the tracking, move each order on,
    // and cancel or refund one that has not shipped. The staff area loads
    // this registrar through commerce's `staff` surface.
    staffPages: [
      {
        id: 'hardware-orders',
        label: 'Hardware orders',
        header: { title: 'Hardware Orders', docsTopic: 'posHardware' },
        Component: PosHardwareOrdersStaffPage,
      },
      // The platform's default card reader start-up screen (AGL-4048), which
      // every store that has not picked its own logo or image shows.
      {
        id: 'reader-start-up-screen',
        label: 'Reader start-up screen',
        header: { title: 'Reader Start-up Screen', docsTopic: 'posHardware' },
        Component: PosReaderSplashStaffPage,
      },
    ],
    publicPages: [
      { path: '/pos-display', title: 'Customer display', Component: PosDisplayPage },
      // The self-service kiosk (AGL-3623), paired the same way with a kiosk
      // code; `server/pos-kiosk.ts` refuses every call without its token.
      { path: '/pos-kiosk', title: 'Self-service kiosk', Component: PosKioskPage },
      // The terms of sale for a card reader sold at the platform's register
      // (AGL-4038): on its customer display, by the display's own token
      // (`server/pos-display.ts`), and the printable booth sign, which holds
      // only the published terms' address and summary.
      { path: '/hardware-terms', title: 'Terms of sale', Component: PosHardwareTermsPage },
      { path: '/hardware-terms-sign', title: 'Terms of sale sign', Component: PosHardwareTermsSignPage },
    ],
    // Dashboard/analytics glance card (AGL-419): rendered through the
    // shell's 'commerceGlance' widget slot.
    widgets: [
      {
        slot: 'commerceGlance',
        widgetId: 'commerce-glance',
        title: 'Commerce',
        Component: CommerceGlanceCard,
      },
      // What a site user bought — lifetime total, orders and subscriptions —
      // in their drawer on the site's Users page: the orders and
      // subscriptions are this plugin's.
      {
        slot: Aglyn.CONSOLE_WIDGET_SLOTS.siteMember,
        widgetId: 'commerce-site-member-purchases',
        title: 'Purchases',
        Component: SiteMemberPurchases,
      },
      // Start a quote from a quote request, among an open submission's
      // actions in the Inbox, and from a contact, in its header in the CRM
      // (AGL-4098). Each zone is its host's; neither host imports this plugin.
      {
        slot: 'inboxSubmissionActions',
        widgetId: 'commerce-quote-from-request',
        title: 'Start a quote',
        Component: QuoteStartFromRequest,
      },
      {
        slot: 'crmRecordActions',
        widgetId: 'commerce-quote-from-contact',
        title: 'Start a quote',
        Component: QuoteStartFromContact,
      },
      // "Do you charge sales tax?" among Create site's fields (AGL-4061),
      // asked before the site exists, so the store is decided before its
      // first sale. It hands its answer to the dialog and writes nothing; the
      // create applies it (`declarations.console-server.ts`). Creating a site
      // is the create's permission, as the starter picker's.
      // The apps linked to the store through their WooCommerce connector,
      // with Disconnect, on the store's Integrations page. Draws nothing
      // until an app is linked.
      {
        slot: 'hostSettings',
        widgetId: 'commerce-woo-connections',
        title: 'Connected store apps',
        Component: WooConnectionsCard,
      },
      {
        slot: 'hostCreateQuestions',
        widgetId: 'commerce-new-store-tax',
        permission: 'hosts.create',
        Component: NewStoreTaxQuestion,
      },
    ],
    navItems: [
      {
        label: 'Products',
        href: '/products',
        icon: { path: mdiStorefrontOutline.path },
        // Sections as ROUTES (AGL-2501): `/products/orders` and friends are
        // real URLs the shell resolves and gates, so the page mounts the one
        // being read instead of subscribing all six.
        sections: COMMERCE_CONSOLE_SECTIONS,
        // `/products/settings` was split into a page per setting (AGL-3713);
        // links to it open the first of them.
        retiredSections: COMMERCE_RETIRED_SECTIONS,
        header: {
          title: 'Products',
          icon: { path: mdiStorefrontOutline.path },
          // The overview, not `catalog`: this surface is the whole commerce
          // console — Catalog, Orders, Promotions and Reservations.
          docsTopic: 'commerce',
        },
        Component: CommerceConsolePage,
      },
      {
        // POS register (AGL-312/419): relocated from the app's /pos route —
        // the generic [pluginSlug] shell now serves it at the same URL.
        label: 'POS',
        href: '/pos',
        /*
         * WHO may open the register, declared on THIS nav item rather than on
         * the extension.
         *
         * A key here narrows one surface; a key on the extension would gate
         * every surface it registers, and Products is the sibling — a catalog
         * anyone who works on the site may open. The register is the one that
         * takes money and lists checked-in guests by name, so the two
         * genuinely have different answers and only this one is narrowed.
         *
         * `managePos` rather than a dotted catalog key because it is the key
         * the sale itself is refused by: `server/pos-order.ts` resolves the
         * member's permission map and returns 403 unless `managePos` holds.
         * The shell answers this declaration out of that same resolved map, so
         * the console offers a register exactly to the people the route will
         * accept a sale from — the gate and its server twin cannot disagree,
         * because they are reading one value.
         *
         * `pos-order.ts` stays the enforcement point regardless. This decides
         * whether the surface is built at all, which is the part a check
         * inside the page cannot do: by the time the page can refuse itself it
         * has mounted and its product, register, location and reservation
         * listeners are already open.
         */
        permission: 'managePos',
        icon: { path: mdiStorefrontOutline.path },
        header: { title: 'Point of Sale', docsTopic: 'pos' },
        Component: PosConsolePage,
      },
    ],
  })
  /*
   * The USER ACCOUNTS half, registered under its own id.
   *
   * `accounts` is a switch rather than a bundle: the member blocks and every
   * `membership/*` handler ship inside this package, which is why the id
   * carries no loader manifest entry of its own. A second extension is how a
   * card about visitor accounts is gated on the switch that decides whether
   * the site serves them — `listConsoleWidgets` filters by the workspace's
   * effective plugin ids, and `accounts` is default-OFF per site.
   *
   * A separate call rather than more widgets on the commerce extension: the
   * registry is keyed by `pluginId` and that key IS the gate, so folding this
   * card in above would have kept the dashboard defect it fixes — `Newest
   * site users` on a site whose /signin returns 404.
   */
  Aglyn.registerConsoleExtension({
    pluginId: Aglyn.ACCOUNTS_PLUGIN_ID,
    displayName: 'User Accounts',
    widgets: [
      {
        slot: Aglyn.CONSOLE_WIDGET_SLOTS.hostDashboard,
        widgetId: 'accounts-newest-site-users',
        title: 'Newest site users',
        Component: NewestSiteUsersCard,
      },
    ],
  })
}

export * from './site'
