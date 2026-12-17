// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynPluginManifest
import AglynScreens
import XCTest

@testable import Aglyn

@MainActor
final class ShellTests: XCTestCase {
  func testTheManifestLoadsEveryPlugin() {
    let registry = NativePluginRegistry()
    let result = NativePluginLoader.load(NativePluginManifest.entries, into: registry)
    XCTAssertEqual(result.failed, [])
    // Every plugin the generated manifest names loads, whichever lands next.
    XCTAssertEqual(result.loaded.sorted(), NativePluginManifest.entries.map(\.id).sorted())
    XCTAssertNotNil(registry.screen("redirects.list"))
  }

  /// The app registers exactly the generated link table (`NATIVE_DEEP_LINKS`, AGL-4305), the one table the Kotlin kit
  /// registers from too and the console's link-coverage spec holds every console URL to; and the store and marketplace
  /// sections the sidebar already opened open from their links too.
  func testTheAppRegistersTheGeneratedLinkTable() {
    let registry = NativePluginRegistry()
    let entries = [CoreScreens.manifestEntry] + AppModel.platformEntries + NativePluginManifest.entries
    _ = NativePluginLoader.load(entries, into: registry)
    let loaded = Set(entries.map(\.id))
    let registered = Set(registry.deepLinks.map { [$0.pluginID, $0.id, $0.path, $0.screen, $0.scope ?? ""] })
    let table = Set(
      ContractValues.shared.nativeDeepLinks.filter { loaded.contains($0.plugin) }
        .map { [$0.plugin, $0.id, $0.path, $0.screen, $0.scope?.rawValue ?? ""] })
    XCTAssertEqual(registered, table)
    let site: NativeParams = ["orgSlug": "acme", "hostSlug": "shop"]
    XCTAssertEqual(registry.resolve("/acme/hosts/shop/products/promotions"), .screen("commerce.promotions", site))
    XCTAssertEqual(registry.resolve("/acme/hosts/shop/products/analytics"), .screen("commerce.sales", site))
    XCTAssertEqual(registry.resolve("/acme/accounting/activity"), .screen("accounting.activity", ["orgSlug": "acme"]))
    XCTAssertEqual(registry.resolve("/acme/marketplace/upload"), .screen("marketplace.publish", ["orgSlug": "acme"]))
    XCTAssertEqual(registry.resolve("/admin"), .screen("core.staff.overview", [:]))
    XCTAssertEqual(registry.resolve("/acme/hosts/shop/admin"), .screen("core.site.general", site))
  }

  func testTheRegistersOrdersZoneHoldsTheDeliveryQueueForThePosAppOnly() {
    let registry = NativePluginRegistry()
    _ = NativePluginLoader.load(NativePluginManifest.entries, into: registry)
    // The commerce plugin hosts the zone and the delivery-apps plugin fills it; neither names the other.
    XCTAssertEqual(registry.widgets(for: .pos, slot: "posOrders").map(\.id), ["delivery-apps.pos-orders"])
    XCTAssertTrue(registry.widgets(for: .aglyn, slot: "posOrders").isEmpty)
    XCTAssertFalse(registry.widgets(for: .pos).contains { $0.id == "delivery-apps.pos-orders" }, "and it is never a Home card")
  }

  func testThePlatformEntriesLoadBeforeThePlugins() {
    let registry = NativePluginRegistry()
    let result = NativePluginLoader.load(AppModel.platformEntries + NativePluginManifest.entries, into: registry)
    XCTAssertEqual(result.failed, [])
    XCTAssertEqual(result.loaded.first, "site")
    XCTAssertNotNil(registry.screen("site.pages"))
    XCTAssertEqual(registry.resolve("/acme/hosts/shop/screens"), .screen("site.pages", ["orgSlug": "acme", "hostSlug": "shop"]))
  }

  /// The in-app Besigner's own Assist edits the canvas; the title bar's ✦ steps aside while it shows (AGL-4057).
  func testTheBesignerOnScreenHidesTheAppsAILauncher() {
    let navigation = ShellNavigation()
    navigation.select(.plugin("forms.list"))
    XCTAssertFalse(navigation.besignerOnScreen)
    navigation.push(.besigner("/acme/hosts/shop/forms/contact/versions/v1/besigner"))
    XCTAssertTrue(navigation.besignerOnScreen)
    navigation.push(.screen("forms.detail", ["formId": "contact"]))
    XCTAssertFalse(navigation.besignerOnScreen, "a screen the editor opened natively sits on top")
    navigation.paths[navigation.section] = []
    XCTAssertFalse(navigation.besignerOnScreen)
  }

  func testANavigationPushLandsOnTheSelectedSection() {
    let navigation = ShellNavigation()
    navigation.section = .notifications
    navigation.push(.screen("redirects.list", [:]))
    XCTAssertEqual(navigation.paths[.notifications], [.screen("redirects.list", [:])])
    navigation.select(.notifications)
    XCTAssertEqual(navigation.paths[.notifications], [])
  }

  /// A starred order keeps its Starred row selected while it is open, and screens pushed on it keep it; Back to Orders
  /// gives the selection back to the Orders row (the Mac sidebar kept the starred order highlighted).
  func testBackOverAStarredPlaceSelectsTheAreasRowAgain() {
    let navigation = ShellNavigation()
    let orders = ShellSection.plugin("commerce.orders")
    let order = Route.screen("commerce.order", ["orderId": "1041"])
    navigation.section = orders
    navigation.paths[orders] = [order]
    navigation.starKey = "order-1041"
    navigation.push(.screen("commerce.refund", ["orderId": "1041"]))
    XCTAssertEqual(navigation.starKey, "order-1041", "a screen over the starred order keeps it selected")
    navigation.paths[orders] = [order]
    XCTAssertEqual(navigation.starKey, "order-1041")
    navigation.paths[orders] = []
    XCTAssertNil(navigation.starKey, "Back to Orders selects the Orders row")
  }

  /// Opening a site, or going back to the whole workspace, starts every screen at its root: the workspace's search
  /// results pushed on its Home never show under the site's Home (P4).
  func testOpeningAScopeStartsItsScreensAtTheirRoots() {
    let navigation = ShellNavigation()
    navigation.enterWorkspace()
    navigation.push(.searchResults("ord"))
    navigation.select(.plugin("site.sites"))
    navigation.enterSite()
    XCTAssertEqual(navigation.section, .home)
    XCTAssertEqual(navigation.paths[.home] ?? [], [])
    navigation.push(.screen("commerce.order", ["orderId": "o-1"]))
    navigation.enterWorkspace()
    XCTAssertEqual(navigation.paths[.home] ?? [], [])
  }

  /// A workspace picked in the switcher from a pushed settings screen is open at once, from its Home: the phone's
  /// sites step only narrows it, and closing the sheet there must not leave the old workspace's screen in front.
  func testPickingAWorkspaceLeavesSettingsForItsHome() {
    let navigation = ShellNavigation()
    navigation.enter(.workspaceSettings, first: .plugin("core.team"))
    navigation.push(.screen("core.team.member", ["uid": "u-1"]))
    openPickedWorkspace("org-2", in: nil, navigation: navigation)
    XCTAssertEqual(navigation.mode, .main)
    XCTAssertEqual(navigation.section, .home)
    XCTAssertTrue(navigation.paths.values.allSatisfy(\.isEmpty))
  }

  /// Sidebar groups keep the state the person left them in (AGL-3996): with Website and Sell open, opening Products
  /// leaves Website open, and opening a place in a folded group opens that group only.
  func testOpeningAPlaceNeverFoldsAnotherGroup() throws {
    let list = resolveNavList(.site, enabledPluginIds: NativePluginManifest.entries.map(\.id), hostAdmin: true)
    let sell = try XCTUnwrap(list.groups.first { $0.id == "sell" })
    let products = try XCTUnwrap(sell.rows.first { $0.screen.contains("product") } ?? sell.rows.first)
    var groups = AglynSidebarGroups()
    groups.set(ShellScope.groupKey("website", in: list), open: true)
    groups.set(ShellScope.groupKey("sell", in: list), open: true)
    ShellScope.reveal(ShellSection.opening(products.screen, products.params), in: list, groups: &groups)
    XCTAssertTrue(groups.isOpen(ShellScope.groupKey("website", in: list)))
    XCTAssertTrue(groups.isOpen(ShellScope.groupKey("sell", in: list)))
    groups.set(ShellScope.groupKey("sell", in: list), open: false)
    ShellScope.reveal(ShellSection.opening(products.screen, products.params), in: list, groups: &groups)
    XCTAssertTrue(groups.isOpen(ShellScope.groupKey("sell", in: list)))
    XCTAssertTrue(groups.isOpen(ShellScope.groupKey("website", in: list)))
    XCTAssertFalse(groups.isOpen(ShellScope.groupKey("customers", in: list)))
  }

  /// Decision 5: a white-label workspace's brand color is the accent while you are in it (switch-off-able), never a
  /// picked or logo-derived color, never a brand color the workspace is not white-label for; your own accent wins.
  func testOnlyAWhiteLabelBrandBecomesTheAccent() {
    let theme = ContractValues.shared.defaultAppTheme
    var mine = theme
    mine.accent = "#E040FB"
    let brand = resolveWorkspaceColor(picked: nil, brandColor: "#0F7B6C", logoColor: nil, useWorkspaceBrand: true)
    let brandOff = resolveWorkspaceColor(picked: nil, brandColor: "#0F7B6C", logoColor: nil, useWorkspaceBrand: false)
    let picked = resolveWorkspaceColor(picked: "#FF6D00", brandColor: "#0F7B6C", logoColor: nil, useWorkspaceBrand: true)
    let logo = resolveWorkspaceColor(picked: nil, brandColor: nil, logoColor: "#123456", useWorkspaceBrand: true)
    XCTAssertEqual(ThemeApplier.accent(theme, workspace: brand, whiteLabel: true), "#0F7B6C")
    XCTAssertNil(ThemeApplier.accent(theme, workspace: brand, whiteLabel: false))
    XCTAssertNil(ThemeApplier.accent(theme, workspace: brandOff, whiteLabel: true))
    XCTAssertNil(ThemeApplier.accent(theme, workspace: picked, whiteLabel: true))
    XCTAssertNil(ThemeApplier.accent(theme, workspace: logo, whiteLabel: true))
    XCTAssertEqual(ThemeApplier.accent(mine, workspace: brand, whiteLabel: true), "#E040FB")
  }

  /// Firebase Auth's app-delegate proxy hands the APNs device token only to a delegate class that implements the
  /// callback itself, and SwiftUI's forwards it to `PushAppDelegate`: with the proxy on, the token never reaches `PushCenter`.
  /// The built app's own Info.plist, from its bundle. Both apps' source plists are checked by the SwiftPM
  /// `AppConfigTests`: a hosted app test that read them from the checkout under ~/Documents raised the system's
  /// Documents-folder prompt on the Mac and hung the run.
  func testBothAppsKeepFirebasesAppDelegateProxyOff() {
    XCTAssertEqual(Bundle.main.object(forInfoDictionaryKey: "FirebaseAppDelegateProxyEnabled") as? Bool, false)
  }

  /// The account menu's Staff console row (AGL-3667, the console's user menu) is offered to a staff token only, and its
  /// list holds every staff screen, each of which this app has.
  func testOnlyAStaffTokenIsOfferedTheStaffConsole() {
    let staff = TokenClaims(["staff": .bool(true)])
    XCTAssertTrue(StaffConsole.offered(staff))
    XCTAssertFalse(StaffConsole.offered(TokenClaims()))
    XCTAssertFalse(StaffConsole.offered(TokenClaims(["staff": .bool(false)])))
    XCTAssertFalse(StaffConsole.offered(TokenClaims(["staffRole": .string("super")])), "a role without the claim is not staff")
    XCTAssertTrue(AppModel.staffNavGroups(for: TokenClaims()).isEmpty)

    let registry = NativePluginRegistry()
    _ = NativePluginLoader.load(
      [CoreScreens.manifestEntry] + AppModel.platformEntries + NativePluginManifest.entries, into: registry)
    let rows = AppModel.staffNavGroups(for: staff).flatMap(\.rows)
    XCTAssertEqual(rows.map(\.screen), ScreenCatalog.shared.group("staff").map(\.id))
    for screen in ["core.staff.overview", "core.staff.orgs", "core.staff.users", "core.staff.support"] {
      XCTAssertTrue(rows.contains { $0.screen == screen }, "the staff list holds \(screen)")
    }
    for row in rows { XCTAssertNotNil(registry.screen(row.screen), "\(row.screen) is not registered") }
  }

  /// On iPad and the Mac the Staff console row opens the staff list as the sidebar's mode, on its first row; on a phone
  /// its list is pushed over the screen you are on, so Back returns there. Its header leads back to the everyday list.
  func testTheStaffConsoleOpensTheStaffListAndLeadsBack() {
    let wide = ShellNavigation()
    wide.select(.plugin("commerce.orders"))
    StaffConsole.open(wide, first: .plugin("core.staff.overview"))
    XCTAssertEqual(wide.mode, .admin)
    XCTAssertEqual(wide.section, .plugin("core.staff.overview"))
    wide.leaveMode()
    XCTAssertEqual(wide.mode, .main)
    XCTAssertEqual(wide.section, .home)

    let phone = ShellNavigation()
    phone.compact = true
    phone.select(.plugin("commerce.orders"))
    phone.push(.screen("commerce.order", ["order": "o-1041"]))
    StaffConsole.open(phone, first: .plugin("core.staff.overview"))
    XCTAssertEqual(phone.mode, .admin)
    XCTAssertEqual(phone.section, .plugin("commerce.orders"), "the staff list opens where you are")
    XCTAssertEqual(phone.paths[.plugin("commerce.orders")], [.screen("commerce.order", ["order": "o-1041"]), .modeList])
    // Back (the stack's pop) returns to the order it was opened over.
    phone.paths[.plugin("commerce.orders")]?.removeLast()
    XCTAssertEqual(phone.paths[.plugin("commerce.orders")], [.screen("commerce.order", ["order": "o-1041"])])

    // The header's way back leads to the everyday list, from Home.
    StaffConsole.open(phone, first: .plugin("core.staff.overview"))
    phone.push(.screen("core.staff.orgs", [:]))
    phone.leaveMode()
    XCTAssertEqual(phone.mode, .main)
    XCTAssertEqual(phone.section, .home)
  }

  /// Opened from a settings list (Workspace settings pushed on Home), the staff list takes that list's place: one list in
  /// one mode at a time, so Back never shows the settings rows drawn as the staff list.
  func testTheStaffConsoleTakesASettingsListsPlaceOnAPhone() {
    let phone = ShellNavigation()
    phone.compact = true
    phone.mode = .workspaceSettings
    phone.section = .home
    phone.push(.modeList)
    phone.push(.screen("core.team", [:]))
    StaffConsole.open(phone, first: .plugin("core.staff.overview"))
    XCTAssertEqual(phone.mode, .admin)
    XCTAssertEqual(phone.paths[.home], [.modeList])
  }

  /// A phone's account sheet and the rail's tile open the same place: the switcher on its workspace step.
  func testAllWorkspacesOpensTheSwitcherOnItsWorkspaceStep() {
    let phone = ShellNavigation()
    phone.compact = true
    phone.select(.plugin("commerce.orders"))
    AllWorkspaces.open(phone)
    XCTAssertEqual(phone.picker, .workspace)
    XCTAssertEqual(phone.section, .plugin("commerce.orders"), "nothing on screen changes until a workspace is picked")
    XCTAssertEqual(AllWorkspaces.title, "All workspaces")
  }

  /// Every row the nav manifest lists opens a screen this app has (AGL-3945): a row with none would be a dead end.
  func testEveryManifestRowOpensAScreenTheAppHas() {
    let registry = NativePluginRegistry()
    let result = NativePluginLoader.load(
      [CoreScreens.manifestEntry] + AppModel.platformEntries + NativePluginManifest.entries, into: registry)
    XCTAssertEqual(result.failed, [])
    for list in NativeNav.manifest.lists {
      for row in list.groups.flatMap(\.rows) where !row.screen.hasPrefix("shell.") {
        XCTAssertNotNil(registry.screen(row.screen), "\(list.id.rawValue).\(row.id) opens \(row.screen), which is not registered")
        for section in row.sections ?? [] {
          XCTAssertNotNil(registry.screen(section.screen), "\(row.id) section \(section.id) opens \(section.screen)")
        }
      }
    }
  }

  /// On a phone, every section of every sectioned row is one chip from the row (AGL-3993): a Home tile pushes the area
  /// with its chips, and each chip swaps it in place, so Components, Layouts, Templates and Content are all at depth 1.
  func testEverySectionedRowReachesEachSectionFromAHomeTile() {
    var checked = 0
    for list in NativeNav.manifest.lists {
      for row in list.groups.flatMap(\.rows) where (row.sections?.count ?? 0) > 1 {
        let navigation = ShellNavigation()
        navigation.select(.home)
        navigation.pushArea(ShellSection.opening(row.screen, row.params))
        XCTAssertEqual(navigation.paths[.home], [.area(row.screen, row.params ?? [:])], "\(list.id.rawValue).\(row.id)")
        for section in row.sections ?? [] {
          navigation.swapArea(ShellSection.opening(section.screen, section.params))
          XCTAssertEqual(
            navigation.paths[.home], [.area(section.screen, section.params ?? [:])],
            "\(list.id.rawValue).\(row.id) section \(section.id) is not one chip from its row")
          checked += 1
        }
        XCTAssertEqual(navigation.section, .home, "a chip never leaves the Home tab")
      }
    }
    // Pages' five (Components, Layouts, Templates, Content), Orders', Products' and Inbox's, at the least.
    XCTAssertGreaterThanOrEqual(checked, 14)
  }

  /// A section a phone has no tab for opens on the Home tab as an area with its chips, never as its bare screen
  /// (AGL-3993, AGL-4006: the phone has no Menu tab).
  func testASectionWithNoTabOpensOnHomeAsAnArea() {
    let navigation = ShellNavigation()
    navigation.openOnHome(.plugin("site.content"))
    XCTAssertEqual(navigation.section, .home)
    XCTAssertEqual(navigation.paths[.home], [.area("site.content", [:])])
    navigation.openOnHome(.place("site.setup", ["section": "seo"]))
    XCTAssertEqual(navigation.paths[.home]?.last, .area("site.setup", ["section": "seo"]))
    navigation.openOnHome(.analytics)
    XCTAssertEqual(navigation.paths[.home]?.last, .analytics)
  }

  /// From a tab's root (a phone's Orders tab), a chip pushes its section once; the tab's own section returns to the root.
  func testAChipOnATabsRootPushesItsSectionOnceAndComesBack() {
    let navigation = ShellNavigation()
    navigation.select(.plugin("commerce.orders"))
    navigation.swapArea(.plugin("commerce.returns"))
    XCTAssertEqual(navigation.paths[.plugin("commerce.orders")], [.area("commerce.returns", [:])])
    navigation.swapArea(.plugin("commerce.reservations"))
    XCTAssertEqual(navigation.paths[.plugin("commerce.orders")], [.area("commerce.reservations", [:])])
    navigation.swapArea(.plugin("commerce.orders"))
    XCTAssertEqual(navigation.paths[.plugin("commerce.orders")], [])
    XCTAssertEqual(navigation.section, .plugin("commerce.orders"))
  }

  /// Back and Forward walk the sections opened, and a new place drops what was ahead.
  func testHistoryGoesBackAndForward() {
    let navigation = ShellNavigation()
    navigation.select(.plugin("commerce.orders"))
    navigation.select(.plugin("site.pages"))
    navigation.goBack()
    XCTAssertEqual(navigation.section, .plugin("commerce.orders"))
    navigation.goForward()
    XCTAssertEqual(navigation.section, .plugin("site.pages"))
    navigation.goBack()
    navigation.select(.analytics)
    XCTAssertFalse(navigation.canGoForward)
  }

  /// Sell › Orders, then Starred › Order 1041 (the order opened over Orders, the section on screen): Back returns to
  /// Orders, not to the place before Orders, and Forward reopens the order (the Mac drive of 2026-11-14).
  func testBackFromAStarredOrderOpenedOverOrdersReturnsToOrders() {
    let navigation = ShellNavigation()
    let orders = ShellSection.plugin("commerce.orders")
    let order = Route.screen("commerce.order", ["orderId": "o-1041"])
    navigation.select(.plugin("site.pages"))
    navigation.select(orders)
    navigation.land(orders, stack: [order])
    XCTAssertEqual(navigation.paths[orders], [order])

    navigation.goBack()
    XCTAssertEqual(navigation.section, orders)
    XCTAssertEqual(navigation.paths[orders], [], "Back shows the Orders list")
    navigation.goBack()
    XCTAssertEqual(navigation.section, .plugin("site.pages"))
    navigation.goForward()
    navigation.goForward()
    XCTAssertEqual(navigation.section, orders)
    XCTAssertEqual(navigation.paths[orders], [order], "Forward reopens the order")

    // The same place opened again is not a new one.
    navigation.land(orders, stack: [order])
    XCTAssertFalse(navigation.canGoForward)
    navigation.goBack()
    XCTAssertEqual(navigation.paths[orders], [])
  }

  /// An order opened from its row is a place over Orders too: Back returns to the list, and the head's crumb back to
  /// Orders is Back to it, so Forward reopens the order.
  func testBackFromAPushedScreenReturnsToTheListUnderIt() {
    let navigation = ShellNavigation()
    let orders = ShellSection.plugin("commerce.orders")
    let order = Route.screen("commerce.order", ["orderId": "o-1041"])
    navigation.select(orders)
    navigation.push(order)
    navigation.goBack()
    XCTAssertEqual(navigation.section, orders)
    XCTAssertEqual(navigation.paths[orders], [])
    navigation.goForward()
    XCTAssertEqual(navigation.paths[orders], [order])
    navigation.paths[orders] = []
    XCTAssertTrue(navigation.canGoForward, "the crumb back to Orders is Back")
    navigation.goBack()
    XCTAssertEqual(navigation.section, .home)
    // Another section and back again keeps the screen open over it.
    navigation.goForward()
    navigation.goForward()
    navigation.select(.analytics)
    navigation.goBack()
    XCTAssertEqual(navigation.paths[orders], [order])
  }

  /// Back out of Workspace settings, or out of the whole workspace, returns to the sidebar's mode and scope the place
  /// was opened in, not the screen alone over the list in use now (AGL-3996).
  func testHistoryPutsBackTheSidebarsModeAndScope() {
    let navigation = ShellNavigation()
    var picked: [String] = []
    navigation.openSite = { hostID in
      picked.append(hostID)
      return true
    }
    navigation.inSite = true
    navigation.siteInScope = "s1"
    navigation.select(.plugin("commerce.orders"))
    navigation.enterWorkspace()
    navigation.enter(.workspaceSettings, first: .plugin("core.team"))

    navigation.goBack()
    XCTAssertEqual(navigation.section, .home)
    XCTAssertEqual(navigation.mode, .main)
    XCTAssertFalse(navigation.inSite)
    navigation.goBack()
    XCTAssertEqual(navigation.section, .plugin("commerce.orders"))
    XCTAssertTrue(navigation.inSite)
    XCTAssertEqual(picked, [], "the site in scope is the place's own")
    navigation.goForward()
    navigation.goForward()
    XCTAssertEqual(navigation.section, .plugin("core.team"))
    XCTAssertEqual(navigation.mode, .workspaceSettings)

    // Another site, then Back to the place in the first one: that site is picked again.
    navigation.leaveMode()
    navigation.siteInScope = "s2"
    navigation.enterSite()
    navigation.goBack()
    navigation.goBack()
    navigation.goBack()
    navigation.goBack()
    XCTAssertEqual(navigation.section, .plugin("commerce.orders"))
    XCTAssertEqual(picked, ["s1"])
    XCTAssertEqual(navigation.siteInScope, "s1")
  }

  /// Over the Besigner, Back and ⌘[ press the editor's own back control; elsewhere they walk the history (AGL-4056).
  func testBackOverTheBesignerPressesTheEditorsOwnBack() {
    let navigation = ShellNavigation()
    navigation.select(.plugin("forms.forms"))
    navigation.push(.besigner("/acme/hosts/shop/forms/f1/versions/v1/besigner"))
    var pressed = 0
    navigation.besignerBack = { pressed += 1 }
    XCTAssertTrue(navigation.canGoBackOrLeave)
    navigation.back()
    XCTAssertEqual(pressed, 1)
    // The window's history is untouched: a form's Besigner no longer lands on the site's Home.
    XCTAssertEqual(navigation.section, .plugin("forms.forms"))
    navigation.paths[navigation.section] = []
    navigation.back()
    XCTAssertEqual(pressed, 1)
    XCTAssertEqual(navigation.section, .home)
  }

  /// Focus mode: the Besigner folds the rail and the sidebar, the rail toggle brings both back, and leaving restores
  /// them as they were without remembering the fold for the next launch (AGL-4056).
  func testTheBesignerFocusModeFoldsAndRestoresTheColumns() {
    let key = "aglyn.shell.railHidden"
    let stored = UserDefaults.standard.object(forKey: key)
    defer { UserDefaults.standard.set(stored, forKey: key) }
    UserDefaults.standard.set(false, forKey: key)
    let navigation = ShellNavigation()
    navigation.enterBesignerFocus()
    XCTAssertTrue(navigation.railHidden)
    XCTAssertTrue(navigation.sidebarHidden)
    XCTAssertFalse(UserDefaults.standard.bool(forKey: key), "the fold is not the person's own choice")
    navigation.railHidden = false
    navigation.followRailInBesignerFocus()
    XCTAssertFalse(navigation.sidebarHidden)
    navigation.railHidden = true
    navigation.followRailInBesignerFocus()
    XCTAssertTrue(navigation.sidebarHidden)
    navigation.leaveBesignerFocus()
    XCTAssertFalse(navigation.railHidden)
    XCTAssertFalse(navigation.sidebarHidden)
  }
}
