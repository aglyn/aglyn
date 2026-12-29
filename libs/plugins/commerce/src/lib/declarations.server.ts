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

// The seam from its own module, not the plugin-manager barrel: boot needs the
// registry and nothing else, and the barrel reaches the client contexts.
import { registerOperatorAlerts } from '@aglyn/aglyn/plugin-manager/operator-alerts'
import { registerPluginEventHandler } from '@aglyn/aglyn/plugin-manager/plugin-events'
import {
  registerPluginRecordIndex,
  type PluginRecordIndex,
} from '@aglyn/aglyn/plugin-manager/plugin-record-index'
import {
  registerPluginShipmentRecords,
  type PluginShipmentRecords,
} from '@aglyn/aglyn/plugin-manager/plugin-shipment-records'
import {
  registerPluginLocalDeliveryRecords,
  type PluginLocalDeliveryRecords,
} from '@aglyn/aglyn/plugin-manager/plugin-local-deliveries'
import {
  registerPluginProductCatalog,
  type PluginProductCatalog,
} from '@aglyn/aglyn/plugin-manager/plugin-product-catalog'
import {
  registerPluginSiteSearchSource,
  type PluginSiteSearchSource,
} from '@aglyn/aglyn/plugin-manager/plugin-site-search'
import {
  registerPluginSiteOffer,
  type PluginSiteOfferSource,
} from '@aglyn/aglyn/plugin-manager/plugin-site-offers'
import {
  registerPluginStockLevels,
  type PluginStockLevels,
} from '@aglyn/aglyn/plugin-manager/plugin-stock-levels'
import {
  registerPluginChannelOrders,
  type PluginChannelOrders,
} from '@aglyn/aglyn/plugin-manager/plugin-channel-orders'
import {
  registerPluginProductWriter,
  type PluginProductWriter,
} from '@aglyn/aglyn/plugin-manager/plugin-product-writer'
import { registerPluginSiteAccountReader } from '@aglyn/aglyn/plugin-manager/plugin-site-accounts'
import {
  registerPluginSiteChatTool,
  registerPluginSiteChatVisitorReader,
} from '@aglyn/aglyn/plugin-manager/plugin-site-chat-tools'
import { BUNDLE_ID } from './constants/bundle-common'
import { COMMERCE_SITE_CHAT_TOOLS } from './site-chat-tool-definitions'
import { COMMERCE_OPERATOR_ALERTS } from './constants/operator-alerts'
import { registerCommerceEventTriggers } from './server/order-event-triggers'

/**
 * The commerce plugin's server declarations: the light registrations core
 * reads at boot, before any surface loads — among them its orders as a label
 * buyer reads and writes them, through core's `core.shipment-records`.
 *
 * Its operator alerts (AGL-3377), so Staff → Operator alerts lists them and
 * staff can switch them before the first one is ever raised; and the indexes
 * of its products and categories, so another plugin reads them without
 * reaching for this plugin's collections.
 */
export function registerCommerceServerDeclarations(): void {
  registerOperatorAlerts(COMMERCE_OPERATOR_ALERTS, { pluginId: BUNDLE_ID })
  // Its order and return events (AGL-3611), and each as a workflow trigger.
  registerCommerceEventTriggers()
  // Products and categories, as another plugin reads them (AGL-3080). The
  // readers and the Admin SDK arrive with the first read, not with the boot.
  registerPluginRecordIndex('product', lazyIndex('productRecordIndex'), { pluginId: BUNDLE_ID })
  registerPluginRecordIndex('productCategory', lazyIndex('productCategoryRecordIndex'), {
    pluginId: BUNDLE_ID,
  })
  // Orders, as a label buyer reads and writes them (AGL-3612): read the
  // lines and the address, write a shipment, record tracking. The module and
  // the Admin SDK load with the first call.
  registerPluginShipmentRecords(lazyShipmentRecords, { pluginId: BUNDLE_ID })
  // Local deliveries, as a courier plugin reads and writes them (AGL-3695):
  // the drop's two ends, and the courier's run and the step it brings.
  registerPluginLocalDeliveryRecords(lazyLocalDeliveries, { pluginId: BUNDLE_ID })
  // A site's domains as Stripe payment method domains (AGL-3629), so Apple
  // Pay and the other wallets show on the merchant's own domain. The Stripe
  // calls arrive with the first event, not with the boot.
  registerPluginEventHandler(
    'host.domain.attached',
    async (payload) =>
      (await import('./server/payment-method-domains')).onHostDomainAttached(payload),
    { pluginId: BUNDLE_ID },
  )
  registerPluginEventHandler(
    'host.domain.released',
    async (payload) =>
      (await import('./server/payment-method-domains')).onHostDomainReleased(payload),
    { pluginId: BUNDLE_ID },
  )
  // A logo saved on the workspace's profile or brand reaches its stores'
  // card readers now (AGL-4048), once the save has answered; the
  // `pos-reader-splash-refresh` beat stays the backstop. The drawing and the
  // Stripe calls arrive with the first event, not with the boot.
  registerPluginEventHandler(
    'org.logo.changed',
    async (payload) => {
      await (await import('./server/pos-reader-splash')).onOrgLogoChanged(payload)
    },
    { pluginId: BUNDLE_ID },
  )
  // The store's catalog, as a shopping-channel feed reads it (AGL-3637).
  registerPluginProductCatalog(lazyCatalog, { pluginId: BUNDLE_ID })
  // The store's products in the site's own search page: what the storefront
  // lists, linked to each product's page. The reads load with the first search.
  registerPluginSiteSearchSource(lazySiteSearch, { pluginId: BUNDLE_ID })
  // Its stays (cabins, hookups, tent sites) beside them (AGL-4252), each
  // linked to the page its owner named for it.
  registerPluginSiteSearchSource(lazyStaysSearch, { pluginId: BUNDLE_ID })
  // A product as another plugin's button sells it (AGL-4252): an events
  // calendar's "Get tickets" puts it in the cart, with the event's day as its
  // use day when the product asks for one.
  registerPluginSiteOffer('product', lazyProductOffer, { pluginId: BUNDLE_ID })
  // Counts another warehouse keeps, applied as a stock-take (AGL-3634): a
  // fulfillment network says how many it can ship and the products say so.
  registerPluginStockLevels(lazyStockLevels, { pluginId: BUNDLE_ID })
  // Products another plugin brings from a source of its own (AGL-3641),
  // written through the store's own rules.
  registerPluginProductWriter(lazyProductWriter, { pluginId: BUNDLE_ID })
  // Orders a marketplace sold (AGL-3638), recorded as this plugin's own:
  // numbered, their units off the same shelf in the same write, announced.
  registerPluginChannelOrders(lazyChannelOrders, { pluginId: BUNDLE_ID })
  // The store's tools for the AI chat on its site (AGL-4250): product
  // details, a stay's dates, and the add-to-cart and reservation cards the
  // visitor confirms; and a signed-in member's first name for its greeting.
  // Definitions only at boot; the reads load with the first call.
  for (const definition of COMMERCE_SITE_CHAT_TOOLS) {
    registerPluginSiteChatTool(
      {
        ...definition,
        run: async (request) =>
          (await import('./server/site-chat-tools')).runCommerceSiteChatTool(definition.name, request),
      },
      { pluginId: BUNDLE_ID },
    )
  }
  registerPluginSiteChatVisitorReader(
    {
      readVisitor: async (request) =>
        (await import('./server/site-chat-visitor')).commerceSiteChatVisitor.readVisitor(request),
    },
    { pluginId: BUNDLE_ID },
  )
  // Which account a visitor is signed in to (AGL-4346), so what another
  // plugin keeps for them (a saved design) follows them to any device.
  registerPluginSiteAccountReader(
    {
      readAccount: async (request) =>
        (await import('./server/site-account-reader')).commerceSiteAccountReader.readAccount(request),
    },
    { pluginId: BUNDLE_ID },
  )
}

/** Outside orders, with the Admin SDK and the model arriving on the first call. */
const loadChannelOrders = async () => (await import('./server/channel-orders')).commerceChannelOrders

const lazyChannelOrders: PluginChannelOrders = {
  importOrder: async (order) => (await loadChannelOrders()).importOrder(order),
  cancelOrder: async (request) => (await loadChannelOrders()).cancelOrder(request),
  recordFees: async (request) => (await loadChannelOrders()).recordFees(request),
}

/** Stock counts, with the Admin SDK and the model arriving on the first call. */
const lazyStockLevels: PluginStockLevels = {
  setAvailable: async (request) => (await import('./server/stock-levels')).commerceStockLevels.setAvailable(request),
}

/** The writer, with the Admin SDK and the model arriving on the first write. */
const lazyProductWriter: PluginProductWriter = {
  upsertSourced: async (write) => (await import('./server/product-writer')).commerceProductWriter.upsertSourced(write),
}

const loadShipmentRecords = async () =>
  (await import('./server/shipment-records')).commerceShipmentRecords

const lazyShipmentRecords: PluginShipmentRecords = {
  read: async (hostId, recordId) => (await loadShipmentRecords()).read(hostId, recordId),
  recordShipment: async (write) => (await loadShipmentRecords()).recordShipment(write),
  recordTracking: async (update) => (await loadShipmentRecords()).recordTracking(update),
  shipFromAddresses: async (hostId) => (await loadShipmentRecords()).shipFromAddresses(hostId),
}

const loadLocalDeliveries = async () =>
  (await import('./server/local-delivery-records')).commerceLocalDeliveryRecords

const lazyLocalDeliveries: PluginLocalDeliveryRecords = {
  read: async (hostId, recordId) => (await loadLocalDeliveries()).read(hostId, recordId),
  recordCourier: async (write) => (await loadLocalDeliveries()).recordCourier(write),
}

/** The catalog, with the Admin SDK and the model arriving on the first read. */
const lazyCatalog: PluginProductCatalog = {
  store: async (hostId) => (await import('./server/product-catalog')).productCatalog.store(hostId),
  page: async (request) => (await import('./server/product-catalog')).productCatalog.page(request),
}

/** Site search, with the Admin SDK and the model arriving on the first search. */
const lazySiteSearch: PluginSiteSearchSource = {
  key: 'products',
  label: 'Products',
  items: async (request) => (await import('./server/site-search')).commerceSiteSearch.items(request),
}

type IndexName = 'productRecordIndex' | 'productCategoryRecordIndex'

function lazyIndex(name: IndexName): PluginRecordIndex {
  const load = async () => (await import('./server/product-record-index'))[name]
  return {
    list: async (request) => (await load()).list(request),
    get: async (request) => (await load()).get(request),
  }
}

/** Stays in site search, with the reads arriving on the first search. */
const lazyStaysSearch: PluginSiteSearchSource = {
  key: 'stays',
  label: 'Stays',
  items: async (request) =>
    (await import('./server/stays-site-search')).commerceStaysSiteSearch.items(request),
}

/** A product's offer, with the read arriving on the first ask. */
const lazyProductOffer: PluginSiteOfferSource = {
  resolve: async (request) =>
    (await import('./server/site-offers')).commerceProductSiteOffer.resolve(request),
}
