// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynPluginHost
import AglynScreens
import SwiftUI

/// The Marketplace plugin's native registration: the same ids its `mobile.contributes` declares in plugins.config.json (the
/// Kotlin registrar names the same ones). The workspace's Marketplace page (`/{org}/marketplace`): browse, a listing's
/// page, the installed plugins and the licenses; a quick action opens browse.
@MainActor
public func registerMarketplaceNative(_ r: NativePluginRegistrar) {
  r.screen(marketplaceBrowseScreen, title: "Marketplace", icon: "storefront") { context, params in
    BrowseScreen(context: context, initialListingID: params["listing"])
  }
  r.screen(marketplaceListingScreen, title: "Listing", icon: "storefront") { context, params in
    if let listingID = params["listing"] ?? params["listingId"] {
      ListingScreen(context: context, listingID: listingID)
    } else {
      BrowseScreen(context: context)
    }
  }
  // A publisher's page: who they are and what they have shared (`/marketplace/publisher/{handle}`, AGL-4305).
  r.screen(marketplacePublisherScreen, title: "Publisher", icon: "person.crop.square") { context, params in
    PublisherScreen(context: context, segment: params["publisher"] ?? "")
  }
  r.screen(marketplaceInstalledScreen, title: "Installed", requiresSite: true, icon: "puzzlepiece.extension") { context, _ in
    InstalledScreen(context: context)
  }
  r.screen(marketplaceLicencesScreen, title: "Licenses", icon: "doc.text") { context, _ in LicencesScreen(context: context) }
  r.screen(marketplaceSellScreen, title: "Selling", icon: "storefront") { context, params in
    SellScreen(context: context, initialSection: params["section"])
  }
  // A marketplace plugin's own settings, from its manifest, opened from its page in the workspace's plugins.
  r.screen(marketplacePluginSettingsScreen, title: "Plugin settings", icon: "gearshape") { context, params in
    PluginSettingsScreen(context: context, listingID: params["listing"] ?? "")
  }
  // The workspace's plugin pages hand the marketplace two slots (the console's `PluginWidgetSlot`): the plugins installed
  // from it, on the list, and one plugin's installation on its page.
  r.widget("marketplace.org-installs", title: "Installed from the marketplace", order: 10, slot: "orgPluginInstalls") {
    OrgPluginInstallsCard(context: $0)
  }
  r.widget("marketplace.plugin-installation", title: "Installation", order: 10, slot: "pluginInstallation") {
    PluginInstallationCard(context: $0)
  }
  // A site's page for one installed plugin hands the marketplace the connections its manifest declares (the console's
  // `sitePluginConnections` zone): connect, choose, sync and disconnect, for that site.
  r.widget("marketplace.site-connections", title: "Connections", order: 10, slot: "sitePluginConnections") {
    SitePluginConnectionsCard(context: $0)
  }
  // A site's component and layout pages offer Publish to marketplace only where a plugin fills this slot (the console's
  // `hostArtifactPublish` zone); the publish itself is this plugin's spec screens, so the widget draws nothing of its own.
  r.widget("marketplace.artifact-publish", title: "Publish to marketplace", order: 10, slot: "hostArtifactPublish") { _ in EmptyView() }
  // The template gallery lists the marketplace's site templates through this slot (the console's `templateGallery` zone).
  r.widget("marketplace.template-gallery", title: "Marketplace templates", order: 10, slot: TemplateGalleryZone.slot) {
    TemplateGalleryShelf(context: $0)
  }
  // An installed template's row in the site's library says when the listing has a newer version (the console's
  // `templateInstallStatus` zone).
  r.widget("marketplace.template-install-status", title: "Update available", order: 10, slot: "templateInstallStatus") {
    TemplateInstallStatusChip(context: $0)
  }
  // Create site lists the marketplace's starters through this slot (the console's `hostStarterPicker` zone), and never
  // names the plugin that fills it.
  r.widget("marketplace.starter-picker", title: "Choose your starter", order: 10, slot: StarterPickerZone.slot) {
    StarterPickerWidget(context: $0)
  }
  // The Design Studio, a marketplace plugin, in the apps (AGL-4305): a site's design templates
  // (`/{org}/hosts/{site}/design-studio`), and Open design and Download print pack under an order line that carries a
  // design (the console's `orderLine` zone).
  r.screen(marketplaceDesignStudioScreen, title: "Design Studio", requiresSite: true, icon: "paintpalette") { context, _ in
    DesignStudioScreen(context: context)
  }
  r.widget("marketplace.design-order-line", title: "Design", order: 10, requiresSite: true, slot: "orderLine") {
    DesignOrderLineWidget(context: $0)
  }
  r.quickAction("marketplace.open", title: "Marketplace", icon: "storefront", order: 60, screen: marketplaceBrowseScreen)
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
  // Publishing the site as a template, from Backup & restore's `siteTemplate` zone, and the Publisher Agreement it needs.
  SpecScreens.register(ScreenCatalog.load(from: .module), into: r)
}
