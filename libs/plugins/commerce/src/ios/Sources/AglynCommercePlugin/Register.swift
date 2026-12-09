// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynHardware
import AglynPluginHost
import AglynScreens
import AglynUI
import SwiftUI

public let commerceRegisterScreen = "commerce.register"
public let commerceCardReadersScreen = "commerce.card-readers"

public let commerceOrdersScreen = "commerce.orders"
public let commerceOrderScreen = "commerce.order"
public let commerceProductsScreen = "commerce.products"
public let commerceProductScreen = "commerce.product"
public let commerceProductMediaScreen = "commerce.productMedia"
public let commerceScanScreen = "commerce.scan"
public let commerceSalesScreen = "commerce.sales"
public let commerceSettingsScreen = "commerce.settings"

/// The Commerce plugin's native registration: the same ids its
/// `mobile.contributes` declares in plugins.config.json (the Android
/// registrar names the same ones).
///
/// Aglyn POS: the register (item grid, basket, checkout and receipt) and the
/// card readers screen.
///
/// Aglyn: the store, natively: orders (list, detail, fulfill, deliver,
/// cancel), products (list, detail, New product, Edit and Adjust stock
/// through commerce's product routes), a barcode scan that finds a product,
/// and sales (today, the week); Home's to-ship and sales cards, and the
/// ship-orders, new-product and scan quick actions.
@MainActor
public func registerCommerceNative(_ r: NativePluginRegistrar) {
  r.screen(
    commerceRegisterScreen, title: "Register", requiresSite: true, apps: [.pos], icon: "dollarsign.circle",
    placement: .register
  ) { context, _ in
    RegisterGate(context: context)
  }
  r.screen(
    commerceCardReadersScreen, title: "Card readers", requiresSite: true, apps: [.pos], icon: "creditcard",
    placement: .menu
  ) { context, params in
    CardReadersScreen(context: context, startTapToPaySetUp: TapToPaySetUpScreen.startsSetUp(params))
  }
  // Where the Tap to Pay on iPhone announcement's "Enable now" goes, from the register or Settings › Help.
  TapToPaySetUpScreen.id = commerceCardReadersScreen
  // The console's Hardware card and Card readers to set up (AGL-4038): buying card readers for this store, in both
  // apps (the POS menu; the Aglyn app's Store › Settings). Physical goods paid on Stripe's page, never in-app purchase.
  r.screen(
    commerceHardwareScreen, title: "Hardware", requiresSite: true, apps: [.aglyn, .pos], icon: "shippingbox",
    placement: .menu
  ) { context, _ in
    PosHardwareScreen(context: context)
  }

  // A tablet set up as the screen facing the customer: no one signs in; a register's code pairs it.
  r.screen(
    commerceDisplayScreen, title: "Customer display", requiresSite: false, apps: [.pos], icon: "rectangle.on.rectangle",
    placement: .device
  ) { context, _ in
    PosCustomerDisplayScreen(context: context)
  }
  // A tablet customers order from: no one signs in; a register's kiosk code pairs it.
  r.screen(
    commerceKioskScreen, title: "Self-service kiosk", requiresSite: false, apps: [.pos], icon: "cart.badge.plus",
    placement: .device
  ) { context, _ in
    PosKioskScreen(context: context)
  }
  // Commerce settings, and the commerceSettings zone other plugins' cards sit in:
  // a spec screen drawn by AglynScreens (Resources/commerce.screens.json).
  SpecScreens.register(ScreenCatalog.load(from: .module), into: r)

  // Orders heads its own list column on the Mac and iPad (Figma Orders 13:483).
  AglynListColumnHead.register(commerceOrdersScreen)
  r.screen(commerceOrdersScreen, title: "Orders", requiresSite: true, icon: "bag") { context, params in
    OrdersScreen(
      context: context, initialFilter: params["filter"].flatMap(OrderFilter.init(rawValue:)) ?? .all,
      startNew: params["new"] == "1")
  }
  r.screen(commerceOrderScreen, title: "Order", requiresSite: true, icon: "bag") { context, params in
    OrderScreen(context: context, orderID: params["orderId"] ?? "")
  }
  // Quotes (AGL-4093): the console's Quotes card on the Orders page, and one quote read-only.
  r.screen(commerceQuotesScreen, title: "Quotes", requiresSite: true, icon: "doc.text") { context, _ in
    QuotesScreen(context: context)
  }
  r.screen(commerceQuoteScreen, title: "Quote", requiresSite: true, icon: "doc.text") { context, params in
    QuoteScreen(context: context, quoteID: params["quote"] ?? "")
  }
  r.screen(commerceProductsScreen, title: "Products", requiresSite: true, icon: "shippingbox") { context, _ in
    ProductsScreen(context: context)
  }
  // A product's images and, for a digital product, its downloads and members videos.
  r.screen(commerceProductMediaScreen, title: "Images and files", requiresSite: true, icon: "photo.on.rectangle") { context, params in
    ProductMediaScreen(context: context, productID: params["productId"] ?? "")
  }
  r.screen(commerceProductScreen, title: "Product", requiresSite: true, icon: "shippingbox") { context, params in
    if params["new"] == "1" {
      ProductsScreen(context: context, startNew: true)
    } else {
      ProductScreen(context: context, productID: params["productId"] ?? "")
    }
  }
  r.screen(commerceScanScreen, title: "Scan", requiresSite: true, icon: "barcode.viewfinder") { context, _ in
    ScanScreen(context: context)
  }
  r.screen(commerceSalesScreen, title: "Sales", requiresSite: true, icon: "chart.bar") { context, _ in
    SalesScreen(context: context)
  }
  r.deepLink("commerce.orders-page", path: "/products/orders", screen: commerceOrdersScreen)
  r.deepLink("commerce.products-page", path: "/products", screen: commerceProductsScreen)
  // The Products page's own address (its Catalog section, where the sidebar and every "Edit product" link land) and one
  // product on it (`?product=`, the site's edit bar and the page and order links).
  r.deepLink("commerce.catalog-page", path: "/products/catalog", screen: commerceProductsScreen)
  r.deepLink("commerce.product-link", path: "/products/catalog?product=:productId", screen: commerceProductScreen)
  // The console's own addresses for one order or quote (`?order=`, the Orders card and order notices; `?quote=`) and for
  // the store pages the app has a screen for: returns, one return, shipping and customer notifications (AGL-4215).
  r.deepLink("commerce.order-link", path: "/products/orders?order=:orderId", screen: commerceOrderScreen)
  r.deepLink("commerce.quote-link", path: "/products/orders?quote=:quote", screen: commerceQuoteScreen)
  r.deepLink("commerce.returns-page", path: "/products/returns", screen: "commerce.returns")
  r.deepLink("commerce.return-link", path: "/products/returns?return=:returnId", screen: "commerce.return")
  r.deepLink("commerce.shipping-page", path: "/products/shipping", screen: "commerce.settingsShipping")
  // Products › Point of sale, and the hardware emails' `#pos-hardware` (AGL-4038): the Hardware screen.
  r.deepLink("commerce.pos-page", path: "/products/pos", screen: commerceHardwareScreen)
  // The Tap to Pay on iPhone launch push and email (AGL-4061): Card readers, starting Set up Tap to Pay on iPhone when
  // `setUp=tapToPay` (`TapToPaySetUpScreen.params`). Aglyn POS only: the Aglyn app has no Card readers screen.
  r.deepLink("commerce.tap-to-pay-link", path: "/products/pos?setUp=:setUp", screen: commerceCardReadersScreen)
  r.deepLink("commerce.notifications-page", path: "/products/notifications", screen: "commerce.settingsNotifications")

  r.tab("commerce.orders-tab", title: "Orders", icon: "bag", screen: commerceOrdersScreen, order: 100)
  r.tab("commerce.products-tab", title: "Products", icon: "shippingbox", screen: commerceProductsScreen, order: 110)
  r.widget("commerce.needs-you", title: "Needs you", order: 10, requiresSite: true, slot: "homeNeedsYou") { context in
    OrdersNeedsYouWidget(context: context)
  }
  // Start a quote (AGL-4098), in the Inbox's and the CRM's zones, as the console registers them.
  r.widget("commerce.quote-from-request", title: "Start a quote", order: 10, slot: inboxSubmissionActionsZone) { context in
    QuoteStartFromRequestWidget(context: context)
  }
  r.widget("commerce.quote-from-contact", title: "Start a quote", order: 10, slot: crmRecordActionsZone) { context in
    QuoteStartFromContactWidget(context: context)
  }
  // "Do you charge sales tax?" in Create site (AGL-4061), as the console's `hostCreateQuestions` zone asks it.
  r.widget("commerce.new-store-tax", title: "Sales tax", order: 10, slot: CreateQuestionsZone.slot) { _ in
    NewStoreTaxQuestionWidget()
  }
  r.widget("commerce.to-ship", title: "To ship", order: 90, size: .half, requiresSite: true) { context in
    OrdersToShipWidget(context: context)
  }
  r.widget("commerce.today", title: "Today", order: 100, size: .half, requiresSite: true) { context in
    SalesTodayWidget(context: context)
  }
  r.widget("commerce.sales-trend", title: "Last 7 days", order: 110, size: .full, requiresSite: true) { context in
    SalesTrendWidget(context: context)
  }
  r.widget("commerce.glance", title: "At a glance", order: 120, size: .full, requiresSite: true) { context in
    GlanceWidget(context: context)
  }
  // The console's "Newest site users" (registered there under the `accounts` switch, which ships inside commerce).
  r.widget("commerce.newest-site-users", title: "Newest site users", order: 130, size: .half, requiresSite: true) { context in
    NewestSiteUsersCard(context: context)
  }
  r.quickAction(
    "commerce.orders-to-ship", title: "Ship orders", icon: "shippingbox", order: 100, screen: commerceOrdersScreen,
    params: ["filter": OrderFilter.unfulfilled.rawValue], requiresSite: true)
  r.quickAction(
    "commerce.new-product", title: "New product", icon: "plus.square", order: 110, screen: commerceProductScreen,
    params: ["new": "1"], requiresSite: true)
  r.quickAction(
    "commerce.scan", title: "Scan stock", icon: "barcode.viewfinder", order: 120, screen: commerceScanScreen,
    requiresSite: true)
}
