package com.aglyn.plugins.outreach

import com.aglyn.pluginhost.NativePluginRegistrar
import com.aglyn.pluginhost.WidgetSize

/**
 * The Outreach plugin's native registration: the same ids its
 * `mobile.contributes` declares in plugins.config.json. Sequences (internal
 * only), Mailboxes and Compliance, a Home card that draws itself only where
 * the console shows the Outreach tab, and the console's Outreach links.
 * There is no quick action: an always-on tile would show Sequences where the
 * console does not.
 */
fun registerOutreachNative(r: NativePluginRegistrar) {
  for (section in OutreachSection.entries) {
    r.screen(section.screen, title = section.label, requiresSite = false, icon = section.icon) { context, params ->
      OutreachHubScreen(context, section, params["sequence"] ?: params["id"])
    }
  }
  // One person in a sequence, as a link to `/outreach/sequences/{id}/enrollments/{eid}` opens it (AGL-4305).
  r.screen(OUTREACH_ENROLLMENT_SCREEN, title = "Enrollment", requiresSite = false, icon = "person") { context, params ->
    OutreachEnrollmentScreen(context, params["sequence"].orEmpty(), params["enrollment"].orEmpty())
  }
  // "Reply in thread from <mailbox>" in a contact's or a lead's header, as the console's `crmRecordEmailActions` zone has it.
  r.widget("outreach.record-reply", title = "Reply in thread", order = 10, slot = CRM_RECORD_EMAIL_ACTIONS_ZONE) { context -> OutreachRecordReplyWidget(context) }
  r.widget("outreach.glance", title = "Sequences", order = 76, size = WidgetSize.HALF) { context -> OutreachGlanceWidget(context) }
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
}
