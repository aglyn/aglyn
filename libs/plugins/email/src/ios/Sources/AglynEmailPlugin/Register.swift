// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynPluginHost
import AglynScreens
import AglynUI
import SwiftUI

/// Registers the ids `plugins.config.json` declares under the plugin's
/// `mobile.contributes`: each section of the console's Emails page as a
/// screen (messages and their composer, templates, audiences and their
/// members, topics, sending, consent groups and suppressions), one template's,
/// topic's and sending domain's own pages, quick actions, and the console's
/// Emails links.
@MainActor
public func registerEmailNative(_ r: NativePluginRegistrar) {
  for section in EmailSection.allCases {
    r.screen(section.screen, title: section == .messages ? "Emails" : section.label, requiresSite: true, workspaceView: true, icon: section.symbol) { ctx, params in
      EmailHubScreen(
        context: ctx, section: section, initial: params["message"] ?? params["list"] ?? params["id"], composeCampaign: params["campaign"],
        startNew: params["new"] == "1", startEditing: params["edit"] != nil, site: params["hostId"])
    }
  }
  // The console's pages under the sections (AGL-4305): one template, one topic, one sending domain. A template is one
  // site's screen; opened from the workspace's page it names its site (`hostId`).
  r.screen("email.template", title: "Email template", requiresSite: true, workspaceView: true, icon: "envelope.open") { ctx, params in
    let site = ctx.hostID == nil ? params["hostId"].map { ctx.onSite($0) } ?? ctx : ctx
    if site.hostID == nil {
      AglynEmptyState("Pick a site", systemImage: "globe", message: "A template is one site's design. Open it from that site's Emails page.")
    } else {
      EmailTemplateScreen(context: site, screenID: params["id"] ?? "")
    }
  }
  r.screen("email.topic", title: "Topic", requiresSite: true, workspaceView: true, icon: "tag") { ctx, params in
    EmailTopicScreen(context: ctx, topicID: params["id"] ?? "")
  }
  r.screen("email.sending-domain", title: "Sending domain", requiresSite: true, workspaceView: true, icon: "paperplane") { ctx, params in
    SendingDomainScreen(context: ctx.hostID == nil ? params["hostId"].map { ctx.onSite($0) } ?? ctx : ctx, domain: (params["domain"] ?? "").removingPercentEncoding ?? params["domain"] ?? "")
  }
  r.quickAction("email.open", title: "Emails", icon: "envelope", order: 64, screen: EmailSection.messages.screen, requiresSite: true)
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
  // The import wizard's steps for a list's members: whether the file may change contacts already held, and the statement of permission.
  SpecScreens.register(ScreenCatalog.load(from: .module), into: r)
}
