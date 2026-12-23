package com.aglyn.plugins.marketplace

import com.aglyn.pluginhost.NativePluginRegistrar
import com.aglyn.pluginhost.ScreenLayout
import com.aglyn.pluginhost.StarterPickerZone
import com.aglyn.pluginhost.TemplateGalleryZone
import com.aglyn.screens.ScreenSpec
import com.aglyn.screens.SpecScreens

/**
 * The Marketplace plugin's native registration: the same ids its
 * `mobile.contributes` declares in plugins.config.json. The workspace's
 * Marketplace page (`/{org}/marketplace`): browse, a listing's page, the
 * installed plugins and the licenses; a quick action opens browse. Its spec screens
 * (screens/marketplace.screens.json) publish the site as a template, from Backup &
 * restore's `siteTemplate` zone, and present the Publisher Agreement that needs.
 */
fun registerMarketplaceNative(r: NativePluginRegistrar) {
  r.screen(MARKETPLACE_BROWSE_SCREEN, title = "Marketplace", icon = "storefront", layout = ScreenLayout.LIST_DETAIL) { context, params ->
    BrowseScreen(context, initialListingId = params["listing"])
  }
  r.screen(MARKETPLACE_LISTING_SCREEN, title = "Listing", icon = "storefront") { context, params ->
    val listingId = params["listing"] ?: params["listingId"]
    if (listingId == null) BrowseScreen(context) else ListingScreen(context, listingId)
  }
  // A publisher's page: who they are and what they have shared (`/marketplace/publisher/{handle}`, AGL-4305).
  r.screen(MARKETPLACE_PUBLISHER_SCREEN, title = "Publisher", icon = "account_box") { context, params -> PublisherScreen(context, params["publisher"].orEmpty()) }
  // The Design Studio, a marketplace plugin, in the apps (AGL-4305): a site's design templates
  // (`/{org}/hosts/{site}/design-studio`), and Open design and Download print pack under an order line that carries a
  // design (the console's `orderLine` zone).
  r.screen(MARKETPLACE_DESIGN_STUDIO_SCREEN, title = "Design Studio", requiresSite = true, icon = "palette") { context, _ -> DesignStudioScreen(context) }
  r.widget("marketplace.design-order-line", title = "Design", order = 10, requiresSite = true, slot = "orderLine") { context -> DesignOrderLineWidget(context) }
  r.screen(MARKETPLACE_INSTALLED_SCREEN, title = "Installed", requiresSite = true, icon = "extension") { context, _ -> InstalledScreen(context) }
  r.screen(MARKETPLACE_LICENCES_SCREEN, title = "Licenses", icon = "receipt") { context, _ -> LicencesScreen(context) }
  r.screen(MARKETPLACE_SELL_SCREEN, title = "Selling", icon = "storefront") { context, params -> SellScreen(context, params["section"]) }
  // A marketplace plugin's own settings, from its manifest, opened from its page in the workspace's plugins.
  r.screen(MARKETPLACE_PLUGIN_SETTINGS_SCREEN, title = "Plugin settings", icon = "settings") { context, params ->
    PluginSettingsScreen(context, params["listing"].orEmpty())
  }
  // The workspace's plugin pages hand the marketplace two slots (the console's `PluginWidgetSlot`): the plugins installed
  // from it, on the list, and one plugin's installation on its page.
  r.widget("marketplace.org-installs", title = "Installed from the marketplace", order = 10, slot = "orgPluginInstalls") { context ->
    OrgPluginInstallsCard(context)
  }
  r.widget("marketplace.plugin-installation", title = "Installation", order = 10, slot = "pluginInstallation") { context ->
    PluginInstallationCard(context)
  }
  // A site's page for one installed plugin hands the marketplace the connections its manifest declares (the console's
  // `sitePluginConnections` zone): connect, choose, sync and disconnect, for that site.
  r.widget("marketplace.site-connections", title = "Connections", order = 10, slot = "sitePluginConnections") { context ->
    SitePluginConnectionsCard(context)
  }
  // A site's component and layout pages offer Publish to marketplace only where a plugin fills this slot (the console's
  // `hostArtifactPublish` zone); the publish itself is this plugin's spec screens, so the widget draws nothing of its own.
  r.widget("marketplace.artifact-publish", title = "Publish to marketplace", order = 10, slot = "hostArtifactPublish") { _ -> }
  // The template gallery lists the marketplace's site templates through this slot (the console's `templateGallery` zone).
  r.widget("marketplace.template-gallery", title = "Marketplace templates", order = 10, slot = TemplateGalleryZone.SLOT) { context ->
    TemplateGalleryShelf(context)
  }
  // An installed template's row in the site's library says when the listing has a newer version (the console's
  // `templateInstallStatus` zone).
  r.widget("marketplace.template-install-status", title = "Update available", order = 10, slot = "templateInstallStatus") { context ->
    TemplateInstallStatusChip(context)
  }
  // Create site lists the marketplace's starters through this slot (the console's `hostStarterPicker` zone), and never names
  // the plugin that fills it.
  r.widget("marketplace.starter-picker", title = "Choose your starter", order = 10, slot = StarterPickerZone.SLOT) { context ->
    StarterPickerWidget(context)
  }
  r.quickAction("marketplace.open", title = "Marketplace", icon = "storefront", order = 60, screen = MARKETPLACE_BROWSE_SCREEN)
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
  SpecScreens.register(MarketplaceScreenJson.files.flatMap { ScreenSpec.parseFile(it) }, r)
}
