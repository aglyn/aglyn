// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import SwiftUI

/// Which app a contribution shows in.
public enum AglynAppKind: String, Sendable, CaseIterable {
  case aglyn
  case pos
}

/// Where a POS contribution sits in the register.
public enum POSPlacement: String, Sendable {
  case register, tender, peripheral, menu
  /// A whole-screen mode a tablet can be set up as, with nobody signed in: the customer display and the self-service kiosk (AGL-3608, AGL-3623). The shell offers these at sign-in and is handed a context with no member.
  case device
}

/// The staff console's card zones a plugin may fill (the web's
/// CONSOLE_STAFF_WIDGET_SLOTS that hold cards). A staff widget gets its
/// zone's subject as params: staffSite `hostId` and `orgId`, staffOrg and
/// adminOrgDetail `orgId`, staffUser `uid`; staffOverview none.
public enum StaffZone: String, Sendable, CaseIterable {
  case staffOverview, adminOrgDetail, staffOrg, staffUser, staffSite
}

public enum WidgetSize: String, Sendable {
  /// Pairs two widgets on a row in a wide window; narrow windows stack everything.
  case half
  case full
}

/// How a console path is scoped when a plugin names it: under the picked
/// site, under the workspace, or whole (the Kotlin kit's `ConsoleScope`).
public enum ConsoleScope: Sendable {
  /// Prefixed with the picked site: `/{org}/hosts/{site}{path}`.
  case site
  /// Prefixed with the picked workspace: `/{org}{path}`.
  case org
  /// Opened as given.
  case absolute
}

/// What a plugin's screen, widget or action is given: the picked workspace
/// and site, the Firestore reader under the console's own rules, the console
/// API client, navigation, and the Besigner (the only web content the apps
/// show; every other console area is a native screen). `hostID` is nil until a site is picked; a
/// contribution that needs one says `requiresSite`.
/// One of the workspace's sites, as a workspace-wide screen names and picks them.
public struct NativeSiteRef: Hashable, Identifiable, Sendable {
  public let id: String
  public let name: String
  public let subdomain: String
  /// The person's role on it (`admin`, `editor`…).
  public let role: String

  public init(id: String, name: String, subdomain: String, role: String) {
    self.id = id
    self.name = name
    self.subdomain = subdomain
    self.role = role
  }
}

public struct NativePluginContext {
  public let uid: String
  public let orgID: String?
  public private(set) var hostID: String?
  /// The workspace's sites the person can open, for a workspace-wide screen: its site column, and the site a new
  /// record goes to. Empty where the shell gives none.
  public var sites: [NativeSiteRef] = []
  /// The signed-in person's own preferences on their account (`users/{uid}`): the site pins a sites list shows and
  /// changes. Nil where the shell gives none (a preview, a test).
  public var preferences: AccountPreferencesStore?
  /// The console's URL slugs for the same pick (`/{orgSlug}/hosts/{hostSlug}`).
  public let orgSlug: String?
  public private(set) var hostSlug: String?
  public let firestore: FirestoreReader
  public let api: ConsoleAPIClient
  /// Writes the console makes straight to Firestore (no route), made the
  /// same way under the same security rules, as the signed-in person.
  public let writer: FirestoreWriter
  /// The signed-in person's Aglyn staff standing; nil for everyone else.
  /// For what to show only: the `/api/admin` routes decide.
  public let staff: StaffStanding?
  /// The person's role on the picked site (`admin`, `editor`, `author` or
  /// `viewer`), as their membership row names it; nil without a site. A
  /// screen reads it only to grey out what the rules would refuse.
  public private(set) var siteRole: String?
  /// The person's role in the picked workspace (`owner`, `admin`, `editor`, `viewer`).
  public let orgRole: String?
  private let navigateAction: @MainActor (String, NativeParams) -> Void
  private let openBesignerAction: @MainActor (String) -> Void
  private let selectSiteAction: (@MainActor (String) -> Void)?
  private let backAction: (@MainActor () -> Void)?
  private let slotWidgetsAction: (@MainActor (String) -> [NativeWidget])?
  private let openLinkAction: (@MainActor (String) -> Void)?
  private let permissionAction: (@MainActor (String, String?) -> Bool)?

  public init(
    uid: String, orgID: String?, hostID: String?, orgSlug: String?, hostSlug: String?,
    firestore: FirestoreReader, api: ConsoleAPIClient, writer: FirestoreWriter = NoFirestoreWrites(),
    staff: StaffStanding? = nil,
    navigate: @escaping @MainActor (String, NativeParams) -> Void,
    openBesigner: @escaping @MainActor (String) -> Void,
    siteRole: String? = nil, orgRole: String? = nil,
    selectSite: (@MainActor (String) -> Void)? = nil,
    back: (@MainActor () -> Void)? = nil,
    slotWidgets: (@MainActor (String) -> [NativeWidget])? = nil,
    openLink: (@MainActor (String) -> Void)? = nil,
    permission: (@MainActor (String, String?) -> Bool)? = nil
  ) {
    self.uid = uid
    self.orgID = orgID
    self.hostID = hostID
    self.orgSlug = orgSlug
    self.hostSlug = hostSlug
    self.firestore = firestore
    self.api = api
    self.writer = writer
    self.staff = staff
    self.navigateAction = navigate
    self.openBesignerAction = openBesigner
    self.siteRole = siteRole
    self.orgRole = orgRole
    self.selectSiteAction = selectSite
    self.backAction = back
    self.slotWidgetsAction = slotWidgets
    self.openLinkAction = openLink
    self.permissionAction = permission
  }

  /// Whether the person holds a catalog key here (`marketplace.payouts`), read live when a view's body asks: on this
  /// context's site, that site's verdict, else the workspace's. For what to show only: the routes and rules decide. A key
  /// is what a gate asks; a role is only a preset of keys.
  @MainActor public func can(_ key: String) -> Bool {
    if let permissionAction { return permissionAction(key, hostID) }
    return memberPermissions(ContractValues.shared.orgRoleGrants, member: nil, orgRole: orgRole)[key] == true
  }

  /// Whether the person holds a catalog key across the workspace, whichever site this context stands on.
  @MainActor public func canInWorkspace(_ key: String) -> Bool {
    if let permissionAction { return permissionAction(key, nil) }
    return memberPermissions(ContractValues.shared.orgRoleGrants, member: nil, orgRole: orgRole)[key] == true
  }

  /// The words a refusal shows for a key: the permission's name, never a role.
  public func refusal(_ key: String) -> String { permissionRefusalText(ContractValues.shared.orgRoleGrants, key: key) }

  /// The widgets other plugins put in a core page's named slot
  /// (`commerceSettings`, `hostAnalytics`), in order. A screen that hosts a
  /// slot draws these; core and the host never name the plugins that contribute.
  @MainActor public func slotWidgets(_ slot: String) -> [NativeWidget] {
    slotWidgetsAction?(slot) ?? []
  }

  /// The same context on one of the workspace's sites: a workspace-wide list acts on a row through its own site.
  public func onSite(_ hostID: String) -> NativePluginContext {
    var copy = self
    let site = sites.first { $0.id == hostID }
    copy.hostID = hostID
    copy.hostSlug = site.map { $0.subdomain.isEmpty ? $0.id : $0.subdomain }
    copy.siteRole = site?.role
    return copy
  }

  /// A site's name, from the workspace's list; its id when it is not there.
  public func siteName(_ hostID: String?) -> String {
    guard let hostID else { return "" }
    return sites.first { $0.id == hostID }?.name ?? hostID
  }

  /// Makes `hostID` the picked site, as the site switcher does.
  @MainActor public func selectSite(_ hostID: String) {
    selectSiteAction?(hostID)
  }

  /// Leaves the current screen, as the back button does.
  @MainActor public func back() {
    backAction?()
  }

  /// Opens a console link (`/acme/billing/settings`, a path a notice or a route answers) the way a notification's
  /// link opens: the native screen that claims it, else a Besigner page. Returns false where this context has no
  /// way to follow one.
  @MainActor @discardableResult
  public func openLink(_ link: String) -> Bool {
    guard let openLinkAction else { return false }
    openLinkAction(link)
    return true
  }

  /// Opens a registered screen by id.
  @MainActor public func navigate(_ screenID: String, _ params: NativeParams = [:]) {
    navigateAction(screenID, params)
  }

  /// Opens a Besigner page in the app's authenticated web view. Only a
  /// Besigner path opens (`DeepLinks.isBesignerPath`); anything else is
  /// refused, because console areas are native screens. Returns whether it opened.
  @MainActor @discardableResult
  public func openBesigner(_ path: String, scope: ConsoleScope = .site) -> Bool {
    let scoped = besignerPath(path, scope: scope)
    guard DeepLinks.isBesignerPath(scoped) else { return false }
    openBesignerAction(scoped)
    return true
  }

  /// A Besigner path under the picked scope.
  public func besignerPath(_ path: String, scope: ConsoleScope) -> String {
    let rest = path.hasPrefix("/") ? path : "/\(path)"
    switch scope {
    case .absolute: return rest
    case .org: return orgSlug.map { "/\($0)\(rest)" } ?? rest
    case .site:
      guard let orgSlug, let hostSlug else { return rest }
      return "/\(orgSlug)/hosts/\(hostSlug)\(rest)"
    }
  }
}

public typealias ScreenBuilder = @MainActor (NativePluginContext, NativeParams) -> AnyView
public typealias WidgetBuilder = @MainActor (NativePluginContext) -> AnyView
public typealias StaffWidgetBuilder = @MainActor (NativePluginContext, NativeParams) -> AnyView

public struct NativeScreen: Identifiable {
  public let pluginID: String
  public let id: String
  public let title: String
  public let requiresSite: Bool
  public let apps: Set<AglynAppKind>
  public let icon: String?
  public let placement: POSPlacement?
  /// Non-nil: a staff screen, listed only in the shell's Staff section and
  /// shown only to staff whose role this admits (empty admits every role).
  public var staffRoles: [String]? = nil
  /// A site screen that also draws the whole workspace when no site is picked.
  public var workspaceView = false
  public let make: ScreenBuilder

  /// Whether this screen needs a site picked before it can open, where the context names none.
  public var needsSite: Bool { requiresSite && !workspaceView }

  /// Whether `staff` may open this screen.
  public func admits(_ staff: StaffStanding?) -> Bool {
    guard let roles = staffRoles else { return true }
    guard let staff else { return false }
    return roles.isEmpty || staff.gate(roles).admitted
  }
}

public struct NativeTab: Identifiable {
  public let pluginID: String
  public let id: String
  public let title: String
  /// An SF Symbol name.
  public let icon: String
  /// The screen the tab opens at its root.
  public let screen: String
  /// Lower first. The shell's own Home is 0 and More is 1000.
  public let order: Int
  public let apps: Set<AglynAppKind>
}

public struct NativeWidget: Identifiable {
  public let pluginID: String
  public let id: String
  public let title: String
  public let icon: String?
  public let order: Int
  public let size: WidgetSize
  public let requiresSite: Bool
  public let apps: Set<AglynAppKind>
  /// Non-nil: a staff card in that zone, never on Home.
  public var staffZone: StaffZone? = nil
  /// The staff roles that see the card; nil is every staff role.
  public var staffRoles: [String]? = nil
  /// A core page's slot it renders in instead of Home, the native twin of
  /// the console's `PluginWidgetSlot` (`hostAnalytics` is the Analytics page's).
  public var slot: String? = nil
  public let make: WidgetBuilder
  public var makeStaff: StaffWidgetBuilder? = nil

  /// Whether `staff` sees this staff card.
  public func admits(_ staff: StaffStanding?) -> Bool {
    guard staffZone != nil else { return true }
    guard let staff else { return false }
    guard let roles = staffRoles, !roles.isEmpty else { return true }
    return staff.gate(roles).admitted
  }
}

public struct NativeQuickAction: Identifiable {
  public let pluginID: String
  public let id: String
  public let title: String
  public let icon: String
  public let order: Int
  public let requiresSite: Bool
  /// The native screen it opens.
  public let screen: String
  public let params: NativeParams
  public let apps: Set<AglynAppKind>
}

public struct NativeDeepLink: Identifiable, DeepLinkRoute {
  public let pluginID: String
  public let id: String
  /// A console path pattern, e.g. `/redirects/:redirectId`; the org/site prefix is stripped before matching.
  public let path: String
  public let screen: String
  /// The console scope it is preferred in when another link answers the same path (`DeepLinkRoute.scope`).
  public var scope: String? = nil
}

public enum NativeContributionKind: String, CaseIterable, Sendable {
  case screens, tabs, widgets, quickActions, deepLinks
}

/// A plugin's declared contributions, as `plugins.config.json` states them
/// under `mobile.contributes`: the ids it registers, by kind.
public struct NativeContributionDeclaration: Sendable, Equatable {
  public var screens: [String]
  public var tabs: [String]
  public var widgets: [String]
  public var quickActions: [String]
  public var deepLinks: [String]

  public init(
    screens: [String] = [], tabs: [String] = [], widgets: [String] = [],
    quickActions: [String] = [], deepLinks: [String] = []
  ) {
    self.screens = screens
    self.tabs = tabs
    self.widgets = widgets
    self.quickActions = quickActions
    self.deepLinks = deepLinks
  }

  public func ids(_ kind: NativeContributionKind) -> [String] {
    switch kind {
    case .screens: screens
    case .tabs: tabs
    case .widgets: widgets
    case .quickActions: quickActions
    case .deepLinks: deepLinks
    }
  }
}

/// One plugin as the generated native manifest names it.
public struct NativePluginManifestEntry {
  public let id: String
  public let contributes: NativeContributionDeclaration
  public let register: @MainActor (NativePluginRegistrar) -> Void

  public init(
    id: String, contributes: NativeContributionDeclaration,
    register: @escaping @MainActor (NativePluginRegistrar) -> Void
  ) {
    self.id = id
    self.contributes = contributes
    self.register = register
  }

  /// The generated manifest's shape: declared ids keyed by kind (`"screens"`, `"widgets"`, …).
  public init(
    id: String, contributes: [String: [String]],
    register: @escaping @MainActor (NativePluginRegistrar) -> Void
  ) {
    self.init(
      id: id,
      contributes: NativeContributionDeclaration(
        screens: contributes["screens"] ?? [], tabs: contributes["tabs"] ?? [],
        widgets: contributes["widgets"] ?? [], quickActions: contributes["quickActions"] ?? [],
        deepLinks: contributes["deepLinks"] ?? []),
      register: register)
  }
}

extension EnvironmentValues {
  /// The params of the core page's zone a slot widget is drawn in (a plugin's page names the plugin: `pluginId`), the
  /// native twin of the props the console's `PluginWidgetSlot` hands the widget it draws.
  @Entry public var aglynSlotParams: NativeParams = [:]
}
