// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynPluginHost

/// Registers the ids `plugins.config.json` declares under the plugin's `mobile.contributes`: the Phone hub's four
/// sections (Inbox, Calls, Setup, Settings), one conversation, and the console's `/business-phone` links. Workspace
/// screens: the number belongs to the workspace, so none needs a site picked.
@MainActor
public func registerBusinessPhoneNative(_ r: NativePluginRegistrar) {
  for section in PhoneSection.allCases {
    r.screen(section.screen, title: section.label, requiresSite: false, icon: section.symbol) { ctx, params in
      PhoneHubScreen(context: ctx, section: section, initialThread: params["thread"])
    }
  }
  r.screen(phoneConversationScreen, title: "Conversation", requiresSite: false, icon: "bubble.left.and.bubble.right") { ctx, params in
    PhoneConversationScreen(context: ctx, threadID: params["thread"] ?? "")
  }
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
}
