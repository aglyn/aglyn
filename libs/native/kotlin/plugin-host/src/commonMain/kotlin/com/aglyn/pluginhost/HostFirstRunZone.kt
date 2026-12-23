package com.aglyn.pluginhost

import androidx.compose.runtime.staticCompositionLocalOf

/**
 * What a client build's intake says about the business (the console's `ClientBuildIntake`), as the `hostFirstRun` zone
 * hands it over: the page that hosts the zone never names the plugin that reads it, and the plugin never imports the page.
 */
data class HostFirstRunIntake(
  val businessName: String = "",
  val whatTheyDo: String = "",
  val towns: String = "",
  val phone: String = "",
  val email: String = "",
  val hours: String = "",
  val ownerWords: String = "",
)

/**
 * A site staff are building for a client (the console's `ConsoleClientBuildStart`): the intake that answers the
 * questions, where the started job goes, and whether the widget is on screen.
 */
class HostFirstRunClientBuild(
  val intake: HostFirstRunIntake,
  /** The job the start began, by id: the build records it and follows it to the preview. */
  val onStarted: (String) -> Unit,
  /** Whether the widget is on screen. `false` (the route did not admit the workspace) closes it, and the page says why. */
  val ready: (Boolean) -> Unit,
)

/**
 * What a page hands the widgets in its `hostFirstRun` zone (the console's `ConsoleHostFirstRunZoneProps`): the site, the
 * starter as the way past the widget, and how to close it. The native twin of the console's `PluginWidgetSlot` with
 * those props; today only Build for a client hosts it.
 *
 * The console's shell leaves a widget out of a zone when the workspace lacks its plan feature or the reader its
 * permission, so a page knows before anything opens whether there is something to open. The apps' zones list every
 * registered widget, so the page first draws the zone closed ([open] false): each widget then draws nothing and only
 * answers [available], from the same gates. Opened, it draws itself.
 */
class HostFirstRunZone(
  val orgId: String,
  val orgSlug: String?,
  val hostId: String,
  /** The site's address name (its subdomain), as the console's `host` prop. */
  val host: String?,
  /** Closed: the widget answers [available] and draws nothing. Open: it draws itself. */
  val open: Boolean,
  /** Whether the widget may be offered here: its plan feature and the reader's permission, as the console's shell gates it. */
  val available: (Boolean) -> Unit,
  /** The starter site instead, in the style given (the zone's `startBlank`). */
  val startBlank: (String?) -> Unit,
  /** Closes the widget without the starter (the zone's `leave`). */
  val leave: () -> Unit,
  val clientBuild: HostFirstRunClientBuild?,
) {
  companion object {
    /** The zone's name, the console's. */
    const val SLOT = "hostFirstRun"
  }
}

/** The `hostFirstRun` zone, while one of its widgets is drawn; null anywhere else. */
val LocalHostFirstRunZone = staticCompositionLocalOf<HostFirstRunZone?> { null }
