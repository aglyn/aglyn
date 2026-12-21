package com.aglyn.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.aglyn.core.AglynConfig
import com.aglyn.core.AuthSession
import com.aglyn.core.ConsoleApiClient
import com.aglyn.core.FirestoreReader
import com.aglyn.core.WorkspaceStore
import com.aglyn.core.WorkspaceState
import com.aglyn.pluginhost.BesignerPaths
import com.aglyn.pluginhost.ConsoleScope
import com.aglyn.pluginhost.DeepLinks
import com.aglyn.pluginhost.NativeApp
import com.aglyn.pluginhost.NativeLinkTarget
import com.aglyn.pluginhost.NativeParams
import com.aglyn.pluginhost.NativePluginContext
import com.aglyn.pluginhost.NativePluginRegistry
import com.aglyn.pluginhost.NavArea
import com.aglyn.pluginhost.NavPath
import com.aglyn.pluginhost.NavPathLists
import com.aglyn.pluginhost.NavPathMode
import com.aglyn.pluginhost.NavPaths
import com.aglyn.pluginhost.NavShellPage
import com.aglyn.pluginhost.NavStep
import com.aglyn.pluginhost.scopedConsolePath

/** Everything a shell needs, built once per process by the platform entry point. */
class ShellServices(
  val app: NativeApp,
  val config: AglynConfig,
  val auth: AuthSession,
  val firestore: FirestoreReader,
  val api: ConsoleApiClient,
  val workspace: WorkspaceStore,
  /** Small per-install settings (the POS store this device sells for). */
  val prefs: com.aglyn.core.KeyValueStore,
  val registry: NativePluginRegistry,
  /**
   * Shows a Besigner page (a whole console path) in the authenticated web
   * view inside the app, the apps' only web content. [onConsoleLink] hears a
   * link from it to any other console page, which the shell opens natively.
   */
  val besigner: @Composable (path: String, onExit: () -> Unit, onConsoleLink: (String) -> Unit) -> Unit,
  /** Test credentials a debug build fills the sign-in form with; null in release. */
  val debugSignIn: Pair<String, String>? = null,
  /** The register's printers, card reader and scanner; in the Aglyn app, only the device's print sheet. */
  val peripherals: com.aglyn.hardware.Peripherals = com.aglyn.hardware.NoPeripherals,
  /** This install's push registration; desktop has none in v1. */
  val push: com.aglyn.core.PushRegistrar = com.aglyn.core.NoPush,
  /** Writes as the signed-in person, under the same rules as the console's own writes. */
  val writer: com.aglyn.core.FirestoreWriter = com.aglyn.core.NoFirestoreWrites,
  /**
   * Opens a page someone else hosts (Stripe Checkout, the Customer Portal)
   * in the platform's secure in-app browser: Custom Tabs on Android, the
   * system browser on desktop. Never a web view of ours.
   */
  val openHostedPage: (url: String) -> Unit = {},
  /** Remote images for every screen ([com.aglyn.ui.LocalImageLoader]). */
  val imageLoader: com.aglyn.ui.ImageLoader? = HttpImageLoader(com.aglyn.core.defaultHttpClient()),
  /** The device's photo, camera and file pickers ([com.aglyn.ui.LocalMediaPicker]); the entry point binds them. */
  val mediaPicker: com.aglyn.ui.MediaPicker? = null,
  /** Where an export goes ([com.aglyn.ui.LocalFileExporter]); the entry point binds it. */
  val fileExporter: com.aglyn.ui.FileExporter? = null,
  /**
   * How this platform signs in through the console (AGL-3816): Custom Tabs returning to the app's scheme on Android, the
   * system browser and a loopback listener on the desktop. Null hides single sign-on.
   */
  val consoleHandoff: com.aglyn.core.ConsoleHandoffTransport? = null,
  /**
   * Whether every sign-in and sign-up goes through the console: the Windows build against a project that enforces App Check,
   * which Compose Desktop cannot attest to (Zach, 2026-10-15).
   */
  val signInThroughConsoleOnly: Boolean = false,
  /** The Windows build's console-minted App Check (AGL-3816): seeded by the hand-off, dropped on sign-out. */
  val consoleAppCheck: com.aglyn.core.ConsoleMintedAppCheck? = null,
  /** The home-screen icon picker (Theme ▸ App icon): Android's launcher aliases in the Aglyn app; null where there is none. */
  val appIcons: AppIconSwitcher? = null,
  /** Whether the device has a network connection, for the title bar's Offline indicator (AGL-1056); desktop reads as online. */
  val connectivity: com.aglyn.core.Connectivity = com.aglyn.core.AlwaysOnline,
) {
  /** The signed-out screens and what a sign-up carries across them. */
  val authFlow = AuthFlow()

  /** What each workspace's plan includes (`/api/orgs/entitlements`), read once per workspace and shared. */
  val entitlements = com.aglyn.core.OrgEntitlementsCache(api)

  /** Every account signed in on this device (Add account), when the platform keeps more than one. */
  val accounts: com.aglyn.core.AccountSessions? get() = auth as? com.aglyn.core.AccountSessions

  /** What the person keeps on their account: pins, recent workspaces, starred, recents, workspace colors, the theme. */
  val accountPrefs: com.aglyn.core.AccountPreferencesStore by lazy {
    com.aglyn.core.AccountPreferencesStore(
      kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Default),
      auth, firestore, writer, prefs,
    )
  }

  /** The console routes and account writes every sign-up door makes. */
  val signUp: com.aglyn.core.SignUpService by lazy { com.aglyn.core.SignUpService(api, writer, firestore) }

  /** The signed-in person's invitations, joined on their own (AGL-4023): never an Accept step. */
  val inviteJoin: com.aglyn.core.InviteAutoJoin by lazy { com.aglyn.core.InviteAutoJoin(signUp) }

  /** Removes this install's device row, then signs out, so no push follows the person out. */
  suspend fun signOut() {
    (auth.state.value as? com.aglyn.core.AuthState.SignedIn)?.let { push.unregister(it.user.uid) }
    auth.signOut()
    consoleAppCheck?.clear()
    authFlow.reset()
    authFlow.pendingVerificationCode = null
  }
}

/** Where the shell is: a top-level destination plus a stack of pushed routes. */
sealed interface Route {
  data class Screen(val screenId: String, val params: NativeParams = emptyMap()) : Route
  /** The Besigner on a whole console path that [com.aglyn.pluginhost.BesignerPaths] accepts. */
  data class Besigner(val path: String) : Route
  /** The site's Analytics page. */
  data object Analytics : Route
  /**
   * A console page the app has no native screen for yet (AGL-4305): it says so over the nearest page that is, as the
   * Apple apps' `NotInAppView` does, never silently landing somewhere else and never opening the console page.
   */
  data class NotInApp(val path: String) : Route
  data object Switcher : Route
  data object NotificationSettings : Route
  /** Account ▸ Theme: appearance, theme, accent, density and the rest. */
  data object ThemeSettings : Route
  /** A plain web page (a live site, a preview, a docs or legal page) in the in-app browser screen. */
  data class Web(val url: String) : Route
  /** The one box's full results for a query ("See all results"), grouped, with filters. */
  data class SearchResults(val query: String) : Route
}

/**
 * The screen's KEY for Analytics and crash reports (AGL-4067): "site.pages", "besigner". Never a site, page or person
 * name, never a URL or a search.
 */
val Route.telemetryKey: String
  get() = when (this) {
    is Route.Screen -> screenId
    is Route.Besigner -> "besigner"
    Route.Analytics -> "analytics"
    is Route.NotInApp -> "not_in_app"
    Route.Switcher -> "switcher"
    Route.NotificationSettings -> "notification_settings"
    Route.ThemeSettings -> "theme_settings"
    is Route.Web -> "web"
    is Route.SearchResults -> "search_results"
  }

/** What the navigator shows, by key: the pushed screen on top, else the destination's screen ("home", "site.pages"). */
val ShellNavigator.telemetryKey: String
  get() = current?.telemetryKey ?: NavKeys.parse(top)?.first ?: top

/** Tells Telemetry which signed-out screen is on show, the screens no navigator holds. */
@Composable
internal fun ReportAuthScreen(state: com.aglyn.core.AuthState, landing: Boolean, supporting: Boolean) {
  val key = when {
    state is com.aglyn.core.AuthState.SignedOut -> "sign_in"
    state is com.aglyn.core.AuthState.SignedIn && landing -> "sign_in"
    state is com.aglyn.core.AuthState.SignedIn && !state.user.emailVerified && !supporting -> "verify_email"
    else -> null
  }
  androidx.compose.runtime.LaunchedEffect(key) { key?.let(com.aglyn.core.Telemetry::screen) }
}

/**
 * The platform's own content screens (sites, pages, media, setup…), which are
 * core rather than a plugin's: loaded before the generated plugin manifest,
 * through the same registrar and declaration check.
 */
val PLATFORM_ENTRIES: List<com.aglyn.pluginhost.NativePluginManifestEntry> = listOf(com.aglyn.site.SitePlatformEntry, com.aglyn.screens.CoreScreens.manifestEntry)

/** The site's Pages screen, which the site registration (libs/native/kotlin/site) contributes. */
const val SITE_PAGES_SCREEN_ID = "site.pages"

/** What the desktop's menu bar can ask of the shell. */
enum class ShellCommand {
  FIND, SWITCH_WORKSPACE, SWITCH_SITE, SETTINGS, TOGGLE_SIDEBAR, TOGGLE_RAIL, ADD_ACCOUNT, SHORTCUTS, AI_PANEL, HELP_DOCS,
  HOME, NOTIFICATIONS, BACK, NEW_TAB, CLOSE_TAB, REOPEN_TAB, TAB_OVERVIEW,
  PIN_1, PIN_2, PIN_3, PIN_4, PIN_5,
}

class ShellNavigator(initialTop: String = HOME) {
  var top by mutableStateOf(initialTop)
  val stack = mutableStateListOf<Route>()

  /** A command from outside the shell's own controls (the desktop's menu bar), handled once by the shell. */
  var command by mutableStateOf<ShellCommand?>(null)

  /** The account the shell last showed: a different one starts at Home. */
  internal var shownUid: String? = null

  /** A link waiting for the workspace and site it belongs to to come on screen (`openLink`), with where that is. */
  internal var deferredLink by mutableStateOf<Pair<String, LinkScope>?>(null)

  /** A Starred or Recent item waiting, as a link does, for its workspace and site to come on screen (`openPlace`). */
  internal var deferredPlace by mutableStateOf<Pair<com.aglyn.contracts.AccountItemRef, LinkScope>?>(null)

  val current: Route? get() = stack.lastOrNull()

  /**
   * The saved-state key of every place on the way to [current]: the destination, then each pushed screen by its depth and
   * route, so the same screen pushed twice holds two states and a popped one leaves its key behind.
   */
  val keys: List<String> get() = listOf(baseKey(top)) + stack.mapIndexed { depth, route -> "${baseKey(top)}/$depth:$route" }

  /** The saved-state key of what is showing. */
  val currentKey: String get() = keys.last()

  /** One place in the history: a destination, with the sidebar's settings mode it was opened in (null: the everyday list). */
  data class HistoryPlace(val key: String, val mode: com.aglyn.contracts.NativeNavListId? = null)

  /**
   * The sidebar's settings mode, which each place in the history keeps and Back and Forward set again (AGL-3996): the
   * shell hands in its chrome's. Without it a place keeps its destination only.
   */
  var settingsMode: kotlin.reflect.KMutableProperty0<com.aglyn.contracts.NativeNavListId?>? = null

  /** The places visited, for the title bar's back and forward (Mac, iPad, tablets and desktop). */
  private var history by mutableStateOf(com.aglyn.pluginhost.NavHistory.of(HistoryPlace(initialTop)))
  val canGoBackInHistory: Boolean get() = history.canGoBack
  val canGoForwardInHistory: Boolean get() = history.canGoForward

  fun select(key: String) {
    top = key
    stack.clear()
    history = history.record(HistoryPlace(key, settingsMode?.get()))
  }

  /** The place before this one in the history, as the title bar's back arrow goes: its destination and its mode. */
  fun historyBack() {
    if (!canGoBackInHistory) return
    history = history.back()
    go(history.current)
  }

  fun historyForward() {
    if (!canGoForwardInHistory) return
    history = history.forward()
    go(history.current)
  }

  private fun go(place: HistoryPlace) {
    settingsMode?.set(place.mode)
    top = place.key
    stack.clear()
  }

  fun push(route: Route) {
    stack.add(route)
  }

  /**
   * Opens a plain web page in the in-app browser screen, pushed over what is showing: the whole screen on a phone, the main
   * area beside the navigation on anything wider. Every page the shell opens comes through here, so this is where a
   * new-tab request will branch once the shell has tabs.
   */
  fun openWeb(url: String) = push(Route.Web(url))

  /** True when something was popped; false at a top-level destination. */
  fun back(): Boolean = if (stack.isEmpty()) false else { stack.removeAt(stack.lastIndex); true }

  companion object {
    const val HOME = "home"
    const val MORE = "more"
    /** The phone's Menu tab: the scope's grouped list, as the sidebar shows it. */
    const val MENU = "menu"
    const val NOTIFICATIONS = "notifications"
    const val SETTINGS = "settings"
    fun screenKey(screenId: String) = "screen:$screenId"
    private fun baseKey(top: String) = "top:$top"
    /** A pushed screen's key, which is dropped when the screen is popped (a destination's is kept). */
    fun isPushedKey(key: String) = key.contains('/')
  }
}

/**
 * The context a device screen is handed: nobody is signed in, so it holds no member, no workspace and no site, and
 * calls the console anonymously with its own pairing token. [leave] returns the tablet to sign-in.
 */
internal class DeviceContext(
  private val services: ShellServices,
  private val leave: () -> Unit,
) : NativePluginContext {
  override val uid: String = ""
  override val orgId: String? = null
  override val hostId: String? = null
  override val orgSlug: String? = null
  override val hostSlug: String? = null
  override val firestore get() = services.firestore
  override val api get() = services.api
  override val deviceStore get() = services.prefs

  // This tablet's own card reader, for a kiosk's Tap to Pay. A device screen holds no site, so nothing here is scoped to one.
  override val peripherals get() = services.peripherals

  override fun navigate(screenId: String, params: NativeParams) = Unit

  override fun back() = leave()

  override fun openBesigner(path: String, scope: ConsoleScope): Boolean = false
}

internal class ShellPluginContext(
  override val uid: String,
  private val workspace: WorkspaceState,
  private val services: ShellServices,
  private val navigator: ShellNavigator,
  private val topLevelScreens: Set<String>,
  /**
   * The Aglyn shell's chrome, whose sidebar mode a link sets: a link then opens on its whole path (AGL-4059). Aglyn POS,
   * which has no areas, passes none and a link opens its screen over what is on screen.
   */
  private val chrome: NavChromeState? = null,
) : NativePluginContext {
  /** The staff list's rows, for staff (the shell sets them once it has read the claims). */
  var staffRows: List<NavItem> = emptyList()

  override val orgId get() = workspace.org?.id
  override val hostId get() = workspace.site?.id
  override val orgSlug get() = workspace.org?.slug
  override val hostSlug get() = workspace.site?.subdomain?.ifEmpty { null }
  override val firestore get() = services.firestore
  override val api get() = services.api
  override val writer get() = services.writer
  override val peripherals get() = services.peripherals
  override val deviceStore get() = services.prefs
  override val siteRole get() = workspace.site?.role
  override val orgRole get() = workspace.org?.role
  override val accountPrefs get() = services.accountPrefs

  override suspend fun isStaff() = com.aglyn.core.TokenClaims.fromIdToken(runCatching { services.auth.idToken(false) }.getOrNull()).isStaff

  override fun slotWidgets(slot: String) = services.registry.widgets(services.app, slot)

  override fun selectSite(hostId: String) = services.workspace.selectSite(hostId)

  override fun back() {
    navigator.back()
  }

  override fun navigate(screenId: String, params: NativeParams) {
    if (screenId == NavKeys.HOME_SCREEN) {
      navigator.select(ShellNavigator.HOME)
    } else if (screenId in topLevelScreens && params.isEmpty()) {
      navigator.select(ShellNavigator.screenKey(screenId))
    } else {
      navigator.push(Route.Screen(screenId, params))
    }
  }

  override fun openBesigner(path: String, scope: ConsoleScope): Boolean {
    val whole = scopedConsolePath(path, scope, orgSlug, hostSlug)
    if (!BesignerPaths.isBesignerPath(whole)) return false
    navigator.push(Route.Besigner(whole))
    return true
  }

  /**
   * A link from a notification, an App Link or the Besigner: a plugin's native
   * screen, the Besigner, or (for a console page nothing answers natively yet)
   * Home. Never a console page.
   */
  fun showNotifications() = navigator.select(ShellNavigator.NOTIFICATIONS)

  /** The workspace a notification is about, by name, when the person holds it. */
  fun workspaceName(row: FeedNotification): String? {
    val org = row.orgId?.let { id -> workspace.orgs.firstOrNull { it.id == id } }
    val site = row.hostId?.let { id -> workspace.sites.firstOrNull { it.id == id } }
    return listOfNotNull(org?.name, site?.name).joinToString(" · ").ifEmpty { null }
  }

  /**
   * Follows a notification: first onto the workspace and site it is about
   * (a booking at another site opens that site's bookings), then its link.
   */
  fun openNotification(row: FeedNotification) {
    val orgId = row.orgId ?: workspace.sites.firstOrNull { it.id == row.hostId }?.orgId
    // The link in the form the console follows it (`normalizeNotificationLink`): a stored `/hosts` is the workspace's
    // Sites, not a workspace called "hosts" (AGL-4215).
    val site = row.hostId?.let { id -> workspace.sites.firstOrNull { it.id == id } }
    val link = DeepLinks.notificationLink(
      row.link, workspace.orgs.firstOrNull { it.id == orgId }?.slug, row.hostId, site?.subdomain?.ifEmpty { null },
    )
    if (orgId == null) {
      if (link != null) openLink(link)
      return
    }
    // A notice about the whole workspace whose link is the workspace's own page opens on the whole workspace (AGL-4059).
    val scope = notificationScope(orgId, row.hostId, link, workspace)
    if (link == null) {
      if (!linkScopeSettled(scope, workspace)) services.workspace.select(scope.orgId, scope.hostId)
      return
    }
    openIn(scope, link)
  }

  /**
   * Opens a link where it belongs: a link naming another workspace or site the person holds switches there first and
   * opens once that workspace is on screen (`settleDeferredLink`), so its screen reads that site, not the one before.
   */
  override fun openLink(link: String): Boolean {
    val scope = linkScopeOf(link, workspace) ?: return openHere(link)
    openIn(scope, link)
    return true
  }

  private fun openIn(scope: LinkScope, link: String) {
    // A workspace the person no longer holds cannot come on screen; the link opens where they are.
    if (linkScopeSettled(scope, workspace) || workspace.orgs.none { it.id == scope.orgId }) {
      openHere(link)
      return
    }
    navigator.deferredPlace = null
    navigator.deferredLink = link to scope
    pickLinkScope(scope, workspace, services.workspace)
  }

  /** Called as the workspace changes: picks the next step toward a deferred link's site, and opens the link once there. */
  fun settleDeferredLink() {
    settleDeferredPlace()
    val (link, scope) = navigator.deferredLink ?: return
    if (!workspace.ready) return
    if (linkScopeSettled(scope, workspace)) {
      navigator.deferredLink = null
      openHere(link)
      return
    }
    pickLinkScope(scope, workspace, services.workspace)
  }

  private fun openHere(link: String): Boolean {
    val chrome = chrome ?: return openOverWhatIsShown(link)
    // A workspace's own page has already left the site for the whole workspace (`LinkScope.whole`), so the workspace's
    // Media shows the workspace's library.
    val (_, path) = NavPaths.link(link, services.registry.deepLinks(), navPathLists(), workspace.site != null) ?: return false
    go(path, chrome)
    return true
  }

  /**
   * Opens a Starred or Recent item, or a search row's place, on the same path a link to it opens (AGL-4059): its
   * workspace and site first (by the caller), then its mode, area and each level over it.
   */
  fun openPlace(item: com.aglyn.contracts.AccountItemRef) {
    // An item with no site is the whole workspace's: it leaves a site on screen for the workspace (AGL-4059).
    val scope = placeScope(item)
    // Another workspace or site comes on screen first, and the place opens once it has: put on screen before, its
    // mode and pushes were dropped as the switch settled (a setting opened outside Site settings, a record lost).
    if (!linkScopeSettled(scope, workspace) && workspace.orgs.any { it.id == item.orgId }) {
      navigator.deferredLink = null
      navigator.deferredPlace = item to scope
      pickLinkScope(scope, workspace, services.workspace)
      return
    }
    openPlaceHere(item)
  }

  private fun openPlaceHere(item: com.aglyn.contracts.AccountItemRef) {
    val chrome = chrome ?: return navigator.select(NavKeys.of(item.screen, item.params))
    go(NavPaths.place(item, services.registry.deepLinks(), navPathLists()), chrome)
  }

  /** As `settleDeferredLink`, for a deferred Starred or Recent item. */
  private fun settleDeferredPlace() {
    val (item, scope) = navigator.deferredPlace ?: return
    if (!workspace.ready) return
    if (linkScopeSettled(scope, workspace)) {
      navigator.deferredPlace = null
      openPlaceHere(item)
      return
    }
    pickLinkScope(scope, workspace, services.workspace)
  }

  /** The lists a place is looked up in: the manifest's rows this build has a screen for, and the staff list for staff. */
  private fun navPathLists(): NavPathLists {
    val staff = staffRows.takeIf { it.isNotEmpty() }?.let { rows ->
      com.aglyn.contracts.ResolvedNavList(
        listOf(com.aglyn.contracts.NativeNavGroup(foldable = false, id = "staff", rows = rows.map { row ->
          com.aglyn.contracts.NativeNavRow(
            console = com.aglyn.contracts.NativeNavConsoleRef(row.rowId, com.aglyn.contracts.NativeNavConsoleSurface.NATIVE_ONLY),
            icon = com.aglyn.contracts.NativeNavIcon(android = row.icon, apple = ""), id = row.rowId, label = row.label, screen = row.screen,
          )
        })),
        STAFF_MODE,
      )
    }
    return NavPaths.lists(staff = staff) { services.registry.screen(it) != null }
  }

  /**
   * Puts a resolved path on screen: the sidebar's mode, the area as the destination, then each level pushed over it. A
   * phone opens an area as its Home tile does (the area as the destination, a setting's under its mode's Menu), so the
   * same holds there; a page with no native screen yet says so over its area (AGL-4305).
   */
  private fun go(path: NavPath, chrome: NavChromeState) {
    chrome.settingsMode = when (path.mode) {
      NavPathMode.MAIN -> null
      NavPathMode.WORKSPACE_SETTINGS -> com.aglyn.contracts.NativeNavListId.WORKSPACE_SETTINGS
      NavPathMode.SITE_SETTINGS -> com.aglyn.contracts.NativeNavListId.SITE_SETTINGS
      NavPathMode.STAFF -> STAFF_MODE
    }
    when (val area = path.area) {
      is NavArea.Shell -> when (area.page) {
        NavShellPage.HOME -> navigator.select(ShellNavigator.HOME)
        NavShellPage.NOTIFICATIONS -> navigator.select(ShellNavigator.NOTIFICATIONS)
        NavShellPage.NOTIFICATION_SETTINGS -> {
          navigator.select(ShellNavigator.SETTINGS)
          navigator.push(Route.NotificationSettings)
        }
      }
      is NavArea.Row -> navigator.select(NavKeys.of(area.screen, area.params))
    }
    for (step in path.pushed) {
      when (step) {
        is NavStep.Screen -> navigator.push(if (step.screen == NavKeys.ANALYTICS_SCREEN) Route.Analytics else Route.Screen(step.screen, step.params))
        is NavStep.Besigner -> navigator.push(Route.Besigner(step.path))
        is NavStep.Unavailable -> navigator.push(Route.NotInApp(step.path))
      }
    }
  }

  /** Aglyn POS: a link's screen over what is on screen, or the shell's nearest answer. */
  private fun openOverWhatIsShown(link: String): Boolean {
    when (val target = DeepLinks.resolve(withAiJobPath(link), services.registry.deepLinks())) {
      is NativeLinkTarget.Screen -> navigator.push(Route.Screen(target.screen, target.params))
      is NativeLinkTarget.Besigner -> navigator.push(Route.Besigner(target.path))
      is NativeLinkTarget.Unmatched -> nativeFor(target.path)
      null -> return false
    }
    return true
  }

  /** The shell's own native answer to a console page no plugin claims. */
  private fun nativeFor(path: String) {
    val rest = DeepLinks.splitConsoleScope(path.substringBefore('?')).rest
    when {
      rest == "/screens" || rest.startsWith("/screens/") -> navigator.push(Route.Screen(SITE_PAGES_SCREEN_ID))
      rest == "/analytics" || rest.startsWith("/analytics/") -> navigator.push(Route.Analytics)
      rest.startsWith("/manage/notifications/settings") -> {
        navigator.select(ShellNavigator.SETTINGS)
        navigator.push(Route.NotificationSettings)
      }
      rest.startsWith("/notifications") || rest.startsWith("/manage/notifications") -> navigator.select(ShellNavigator.NOTIFICATIONS)
      rest.startsWith("/settings") -> navigator.select(ShellNavigator.SETTINGS)
      else -> navigator.select(ShellNavigator.HOME)
    }
  }
}
