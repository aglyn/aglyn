// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynPluginHost
import AglynScreens

/// Registers the ids `plugins.config.json` declares under the plugin's
/// `mobile.contributes`: each section of the console's Emails page as a
/// screen (messages and their composer, templates opening the Besigner,
/// audiences and their members, topics, sending and suppressions), quick
/// actions, and the console's Emails links.
@MainActor
public func registerEmailNative(_ r: NativePluginRegistrar) {
  for section in EmailSection.allCases {
    r.screen(section.screen, title: section == .messages ? "Emails" : section.label, requiresSite: true, workspaceView: true, icon: section.symbol) { ctx, params in
      EmailHubScreen(context: ctx, section: section, initial: params["message"] ?? params["list"] ?? params["id"], composeCampaign: params["campaign"], startNew: params["new"] == "1")
    }
  }
  r.quickAction("email.open", title: "Emails", icon: "envelope", order: 64, screen: EmailSection.messages.screen, requiresSite: true)
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
  // The import wizard's steps for a list's members: whether the file may change contacts already held, and the statement of permission.
  SpecScreens.register(ScreenCatalog.load(from: .module), into: r)
}
