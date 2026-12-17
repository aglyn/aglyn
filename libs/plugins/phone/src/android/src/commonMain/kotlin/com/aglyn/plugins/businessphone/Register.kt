package com.aglyn.plugins.businessphone

import com.aglyn.pluginhost.NativePluginRegistrar

/**
 * The Business phone plugin's native registration: the same ids its `mobile.contributes` declares in
 * plugins.config.json. The Phone hub's four sections (Inbox, Calls, Setup, Settings), one conversation, and the
 * console's `/business-phone` links. Workspace screens: the number belongs to the workspace, so none needs a site.
 */
fun registerBusinessPhoneNative(r: NativePluginRegistrar) {
  for (section in PhoneSection.entries) {
    r.screen(section.screen, title = section.label, requiresSite = false, icon = section.icon) { context, params ->
      PhoneHubScreen(context, section, params["thread"])
    }
  }
  r.screen(PHONE_CONVERSATION_SCREEN, title = "Conversation", requiresSite = false, icon = "forum") { context, params ->
    PhoneConversationScreen(context, params["thread"].orEmpty())
  }
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
}
