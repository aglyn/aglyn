package com.aglyn.plugins.commerce

import com.aglyn.pluginhost.NativeApp
import com.aglyn.pluginhost.NativePluginRegistrar
import com.aglyn.pluginhost.PosPlacement
import com.aglyn.pluginhost.ScreenLayout
import com.aglyn.pluginhost.WidgetSize
import com.aglyn.screens.ScreenSpec
import com.aglyn.screens.SpecScreens
import com.aglyn.plugins.commerce.orders.COMMERCE_ORDERS_SCREEN
import com.aglyn.plugins.commerce.orders.COMMERCE_ORDER_SCREEN
import com.aglyn.plugins.commerce.orders.OrdersScreen
import com.aglyn.plugins.commerce.orders.COMMERCE_QUOTES_SCREEN
import com.aglyn.plugins.commerce.orders.COMMERCE_QUOTE_SCREEN
import com.aglyn.plugins.commerce.orders.QuoteScreen
import com.aglyn.plugins.commerce.orders.QuotesScreen
import com.aglyn.plugins.commerce.orders.OrdersToShipWidget
import com.aglyn.plugins.commerce.orders.OrdersNeedsYouWidget
import com.aglyn.plugins.commerce.orders.orderFilterOf
import com.aglyn.plugins.commerce.products.COMMERCE_PRODUCTS_SCREEN
import com.aglyn.plugins.commerce.products.COMMERCE_PRODUCT_MEDIA_SCREEN
import com.aglyn.plugins.commerce.products.COMMERCE_PRODUCT_SCREEN
import com.aglyn.plugins.commerce.products.COMMERCE_SCAN_SCREEN
import com.aglyn.plugins.commerce.products.ProductMediaScreen
import com.aglyn.plugins.commerce.products.ProductsScreen
import com.aglyn.plugins.commerce.products.ScanScreen
import com.aglyn.plugins.commerce.sales.COMMERCE_SALES_SCREEN
import com.aglyn.plugins.commerce.sales.SalesScreen
import com.aglyn.plugins.commerce.sales.GlanceWidget
import com.aglyn.plugins.commerce.sales.SalesTrendWidget
import com.aglyn.plugins.commerce.sales.TodaySalesWidget
import com.aglyn.plugins.commerce.pos.COMMERCE_DISPLAY_SCREEN
import com.aglyn.plugins.commerce.pos.COMMERCE_KIOSK_SCREEN
import com.aglyn.plugins.commerce.pos.COMMERCE_HARDWARE_SCREEN
import com.aglyn.plugins.commerce.pos.CardReadersScreen
import com.aglyn.plugins.commerce.pos.PosHardwareScreen
import com.aglyn.plugins.commerce.pos.PosCustomerDisplayScreen
import com.aglyn.plugins.commerce.pos.PosKioskScreen
import com.aglyn.plugins.commerce.pos.RegisterScreen

const val COMMERCE_REGISTER_SCREEN = "commerce.register"
const val COMMERCE_CARD_READERS_SCREEN = "commerce.card-readers"

/**
 * The Commerce plugin's native registration: the same ids its
 * `mobile.contributes` declares in plugins.config.json.
 *
 * Aglyn POS: the register (item grid, basket, checkout and receipt) and
 * the card readers panel. Bookings taken at the counter are the Bookings
 * plugin's own POS screen.
 *
 * Aglyn: the site's orders natively (list beside the picked order, ship,
 * deliver, refund, cancel, resend the receipt), an Orders tab, the
 * orders-to-ship Home card and its quick action; Sales with its Today and
 * Last 7 days Home cards; Products (the catalog beside a product's variants,
 * prices, codes and stock), its tab, and Scan stock by camera or typed code.
 * New product, Edit and Adjust stock save through commerce's product routes.
 */
fun registerCommerceNative(r: NativePluginRegistrar) {
  r.screen(
    COMMERCE_REGISTER_SCREEN,
    title = "Register",
    requiresSite = true,
    apps = setOf(NativeApp.POS),
    icon = "point_of_sale",
    placement = PosPlacement.REGISTER,
  ) { context, _ -> RegisterScreen(context) }
  r.screen(
    COMMERCE_CARD_READERS_SCREEN,
    title = "Card readers",
    requiresSite = true,
    apps = setOf(NativeApp.POS),
    icon = "credit_card",
    placement = PosPlacement.MENU,
  ) { context, _ -> CardReadersScreen(context) }
  // The console's Hardware card and Card readers to set up (AGL-4038): buying card readers for this store, in both
  // apps (the POS menu; the Aglyn app's Store › Settings). Physical goods paid on Stripe's page, never in-app purchase.
  r.screen(
    COMMERCE_HARDWARE_SCREEN,
    title = "Hardware",
    requiresSite = true,
    apps = setOf(NativeApp.AGLYN, NativeApp.POS),
    icon = "local_shipping",
    placement = PosPlacement.MENU,
  ) { context, _ -> PosHardwareScreen(context) }

  // A tablet set up as the screen facing the customer: no one signs in; a register's code pairs it.
  r.screen(
    COMMERCE_DISPLAY_SCREEN,
    title = "Customer display",
    requiresSite = false,
    apps = setOf(NativeApp.POS),
    icon = "tablet",
    placement = PosPlacement.DEVICE,
  ) { context, _ -> PosCustomerDisplayScreen(context) }

  // A tablet customers order from: no one signs in; a register's kiosk code pairs it.
  r.screen(
    COMMERCE_KIOSK_SCREEN,
    title = "Self-service kiosk",
    requiresSite = false,
    apps = setOf(NativeApp.POS),
    icon = "shopping_cart",
    placement = PosPlacement.DEVICE,
  ) { context, _ -> PosKioskScreen(context) }
  // Commerce settings, and the commerceSettings zone other plugins' cards sit in:
  // a spec screen drawn by :native-screens (screens/commerce.screens.json).
  SpecScreens.register(CommerceScreenJson.files.flatMap { ScreenSpec.parseFile(it) }, r)

  r.screen(COMMERCE_ORDERS_SCREEN, title = "Orders", requiresSite = true, icon = "receipt", layout = ScreenLayout.LIST_DETAIL) { context, params ->
    OrdersScreen(context, initialOrderId = params["order"], startNew = params["new"] == "1", initialFilter = orderFilterOf(params["filter"]))
  }
  r.screen(COMMERCE_ORDER_SCREEN, title = "Order", requiresSite = true, icon = "receipt", layout = ScreenLayout.LIST_DETAIL) { context, params ->
    OrdersScreen(context, initialOrderId = params["order"] ?: params["orderId"])
  }
  // Quotes (AGL-4093): the console's Quotes card on the Orders page, and one quote read-only.
  r.screen(COMMERCE_QUOTES_SCREEN, title = "Quotes", requiresSite = true, icon = "request_quote") { context, _ -> QuotesScreen(context) }
  r.screen(COMMERCE_QUOTE_SCREEN, title = "Quote", requiresSite = true, icon = "request_quote") { context, params -> QuoteScreen(context, params["quote"].orEmpty()) }
  r.screen(COMMERCE_PRODUCTS_SCREEN, title = "Products", requiresSite = true, icon = "inventory", layout = ScreenLayout.LIST_DETAIL) { context, params ->
    ProductsScreen(context, initialProductId = params["product"])
  }
  r.screen(COMMERCE_PRODUCT_SCREEN, title = "Product", requiresSite = true, icon = "inventory", layout = ScreenLayout.LIST_DETAIL) { context, params ->
    ProductsScreen(context, initialProductId = params["product"] ?: params["productId"], startNew = params["new"] == "1")
  }
  // A product's images and, for a digital product, its downloads and members videos.
  r.screen(COMMERCE_PRODUCT_MEDIA_SCREEN, title = "Images and files", requiresSite = true, icon = "photo_library") { context, params ->
    ProductMediaScreen(context, params["productId"].orEmpty())
  }
  r.screen(COMMERCE_SCAN_SCREEN, title = "Scan stock", requiresSite = true, icon = "qr_code_scanner") { context, _ -> ScanScreen(context) }
  r.screen(COMMERCE_SALES_SCREEN, title = "Sales", requiresSite = true, icon = "insights") { context, _ -> SalesScreen(context) }
  r.deepLink("commerce.orders-page", path = "/products/orders", screen = "commerce.orders")
  r.deepLink("commerce.products-page", path = "/products", screen = "commerce.products")
  // The Products page's own address (its Catalog section, where the sidebar and every "Edit product" link land) and one
  // product on it (`?product=`, the site's edit bar and the page and order links).
  r.deepLink("commerce.catalog-page", path = "/products/catalog", screen = "commerce.products")
  r.deepLink("commerce.product-link", path = "/products/catalog?product=:productId", screen = COMMERCE_PRODUCT_SCREEN)
  // The console's own addresses for one order or quote (`?order=`, the Orders card and order notices; `?quote=`) and for
  // the store pages the app has a screen for: returns, one return, shipping and customer notifications (AGL-4215).
  r.deepLink("commerce.order-link", path = "/products/orders?order=:orderId", screen = COMMERCE_ORDER_SCREEN)
  r.deepLink("commerce.quote-link", path = "/products/orders?quote=:quote", screen = COMMERCE_QUOTE_SCREEN)
  r.deepLink("commerce.returns-page", path = "/products/returns", screen = "commerce.returns")
  r.deepLink("commerce.return-link", path = "/products/returns?return=:returnId", screen = "commerce.return")
  r.deepLink("commerce.shipping-page", path = "/products/shipping", screen = "commerce.settingsShipping")
  // Products › Point of sale, and the hardware emails' `#pos-hardware` (AGL-4038): the Hardware screen.
  r.deepLink("commerce.pos-page", path = "/products/pos", screen = COMMERCE_HARDWARE_SCREEN)
  // The Tap to Pay on iPhone launch link (AGL-4061), registered here too so both apps resolve the same declared links:
  // Card readers. The launch push is never sent to Android.
  r.deepLink("commerce.tap-to-pay-link", path = "/products/pos?setUp=:setUp", screen = COMMERCE_CARD_READERS_SCREEN)
  r.deepLink("commerce.notifications-page", path = "/products/notifications", screen = "commerce.settingsNotifications")

  r.tab("commerce.orders-tab", title = "Orders", icon = "receipt", screen = COMMERCE_ORDERS_SCREEN, order = 100)
  r.tab("commerce.products-tab", title = "Products", icon = "inventory", screen = COMMERCE_PRODUCTS_SCREEN, order = 110)
  r.widget("commerce.today", title = "Today", order = 80, size = WidgetSize.HALF, requiresSite = true) { context -> TodaySalesWidget(context) }
  r.widget("commerce.sales-trend", title = "Last 7 days", order = 110, size = WidgetSize.FULL, requiresSite = true) { context -> SalesTrendWidget(context) }
  r.widget("commerce.to-ship", title = "To ship", order = 90, size = WidgetSize.HALF, requiresSite = true) { context -> OrdersToShipWidget(context) }
  r.widget("commerce.needs-you", title = "Needs you", order = 10, requiresSite = true, slot = "homeNeedsYou") { context -> OrdersNeedsYouWidget(context) }
  // Start a quote (AGL-4098), in the Inbox's and the CRM's zones, as the console registers them.
  r.widget("commerce.quote-from-request", title = "Start a quote", order = 10, slot = com.aglyn.plugins.commerce.orders.INBOX_SUBMISSION_ACTIONS_ZONE) { context ->
    com.aglyn.plugins.commerce.orders.QuoteStartFromRequestWidget(context)
  }
  r.widget("commerce.quote-from-contact", title = "Start a quote", order = 10, slot = com.aglyn.plugins.commerce.orders.CRM_RECORD_ACTIONS_ZONE) { context ->
    com.aglyn.plugins.commerce.orders.QuoteStartFromContactWidget(context)
  }
  // "Do you charge sales tax?" in Create site (AGL-4061), as the console's `hostCreateQuestions` zone asks it.
  r.widget("commerce.new-store-tax", title = "Sales tax", order = 10, slot = com.aglyn.pluginhost.CreateQuestionsZone.SLOT) { _ ->
    NewStoreTaxQuestionWidget()
  }
  r.widget("commerce.glance", title = "At a glance", order = 120, size = WidgetSize.FULL, requiresSite = true) { context -> GlanceWidget(context) }
  // The console's "Newest site users" (registered there under the `accounts` switch, which ships inside commerce).
  r.widget("commerce.newest-site-users", title = "Newest site users", order = 130, size = WidgetSize.HALF, requiresSite = true) { context -> NewestSiteUsersCard(context) }
  r.quickAction("commerce.orders-to-ship", "Ship orders", "local_shipping", 100, requiresSite = true, screen = COMMERCE_ORDERS_SCREEN)
  r.quickAction("commerce.new-product", "New product", "add", 110, requiresSite = true, screen = COMMERCE_PRODUCT_SCREEN, params = mapOf("new" to "1"))
  r.quickAction("commerce.scan", "Scan stock", "qr_code_scanner", 120, requiresSite = true, screen = COMMERCE_SCAN_SCREEN)
}
