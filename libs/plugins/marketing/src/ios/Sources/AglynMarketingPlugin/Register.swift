// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynPluginHost
import AglynScreens

/// Registers the ids `plugins.config.json` declares under the plugin's
/// `mobile.contributes`: each section of the console's Marketing page
/// (overview, campaigns, conversions, overlays, A/B testing) as a screen, a
/// quick action, and the console's Marketing links, including the Inbox's
/// Campaigns section.
@MainActor
public func registerMarketingNative(_ r: NativePluginRegistrar) {
  // The staff screens (spec): the staff pages' read-only Email campaigns cards.
  SpecScreens.register(marketingScreenSpecs(), into: r)
  for section in MarketingSection.allCases {
    r.screen(section.screen, title: section == .overview ? "Marketing" : section.label, requiresSite: true, workspaceView: true, icon: section.symbol) { ctx, params in
      if section == .conversions, let campaign = params["campaign"], let orgID = ctx.orgID, let hostID = ctx.hostID {
        ConversionsSection(context: ctx, actions: MarketingActions(context: ctx, orgID: orgID, hostID: hostID), campaignID: campaign)
          .navigationTitle("Conversions")
          .aglynScreenTitle("Conversions")
      } else {
        MarketingHubScreen(context: ctx, section: section, initial: params["campaign"] ?? params["id"])
      }
    }
  }
  // The site dashboard's "Last campaign" card (the console's `email-campaign-glance`).
  r.widget("marketing.last-campaign", title: "Last campaign", order: 80, size: .half, requiresSite: true) { LastCampaignCard(context: $0) }
  r.quickAction("marketing.open", title: "Marketing", icon: "megaphone", order: 66, screen: MarketingSection.overview.screen, requiresSite: true)
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
}

/// The plugin's spec screens (Resources/marketing.screens.json): the staff pages' read-only cards.
func marketingScreenSpecs() -> [ScreenSpec] { ScreenCatalog.load(from: .module) }
