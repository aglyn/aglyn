package com.aglyn.plugins.email

import com.aglyn.pluginhost.NativePluginRegistrar
import com.aglyn.screens.ScreenSpec
import com.aglyn.screens.SpecScreens

/**
 * The Email plugin's native registration: the same ids its
 * `mobile.contributes` declares in plugins.config.json. Each section of the
 * console's Emails page is a screen (messages and their composer, templates,
 * audiences and their members, topics, sending, consent groups and
 * suppressions), as are one template's, topic's and sending domain's own
 * pages; a quick action opens Emails, and the console's Emails links open the
 * same screens.
 */
fun registerEmailNative(r: NativePluginRegistrar) {
  for (section in EmailSection.entries) {
    r.screen(section.screen, title = if (section == EmailSection.MESSAGES) "Emails" else section.label, requiresSite = false, icon = section.icon) { context, params ->
      EmailHubScreen(
        context, section, params["message"] ?: params["list"] ?: params["id"], params["campaign"], composeNew = params["new"] == "1",
        startEditing = params["edit"] != null, site = params["hostId"],
      )
    }
  }
  // The console's pages under the sections (AGL-4305): one template, one topic, one sending domain. A template is one
  // site's screen; opened from the workspace's page it names its site (`hostId`).
  r.screen("email.template", title = "Email template", requiresSite = false, icon = "drafts") { context, params ->
    val site = context.onLinkedSite(params["hostId"])
    if (site.hostId == null) {
      com.aglyn.ui.EmptyState("Pick a site", body = "A template is one site's design. Open it from that site's Emails page.", icon = com.aglyn.ui.AglynIcons.named("language"))
    } else {
      EmailTemplateScreen(site, params["id"].orEmpty())
    }
  }
  r.screen("email.topic", title = "Topic", requiresSite = false, icon = "tag") { context, params -> EmailTopicScreen(context, params["id"].orEmpty()) }
  r.screen("email.sending-domain", title = "Sending domain", requiresSite = false, icon = "send") { context, params ->
    SendingDomainScreen(context.onLinkedSite(params["hostId"]), params["domain"].orEmpty())
  }
  r.quickAction("email.open", "Emails", "mail", 64, requiresSite = true, screen = EmailSection.MESSAGES.screen)
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
  // The import wizard's steps for a list's members: whether the file may change contacts already held, and the statement of permission.
  SpecScreens.register(EmailScreenJson.files.flatMap { ScreenSpec.parseFile(it) }, r)
}
