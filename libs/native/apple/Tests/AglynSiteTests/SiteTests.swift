// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynUI
import XCTest

@testable import AglynSite

/// The Kotlin `SiteTest`'s cases on the Swift port: the registration, the
/// console links it answers, the Pages hub's tree, and the Sites and media
/// library queries.
@MainActor
final class SiteTests: XCTestCase {
  /// A phone drops the sites row's "Edited" column, as a narrow Mac window does; the Mac and iPad keep it.
  func testSitesRowShowsEditedOnlyInWideChrome() {
    XCTAssertTrue(SiteRowColumns.showsEdited(wideChrome: true))
    XCTAssertFalse(SiteRowColumns.showsEdited(wideChrome: false))
  }

  private func registry() -> NativePluginRegistry {
    let registry = NativePluginRegistry()
    let result = NativePluginLoader.load(NativePlatformEntries.entries, into: registry)
    XCTAssertEqual(result.loaded, [sitePlatformID], "\(result.failed)")
    XCTAssertEqual(result.failed, [])
    return registry
  }

  /// The site platform registers exactly its rows of the generated link table (`NATIVE_DEEP_LINKS`, AGL-4305), the one
  /// table the Kotlin kit registers from too.
  func testThePlatformRegistersTheGeneratedLinkTable() {
    let registered = Set(registry().deepLinks.map { [$0.pluginID, $0.id, $0.path, $0.screen, $0.scope ?? ""] })
    let table = Set(
      ContractValues.shared.nativeDeepLinks.filter { $0.plugin == sitePlatformID }
        .map { [$0.plugin, $0.id, $0.path, $0.screen, $0.scope?.rawValue ?? ""] })
    XCTAssertEqual(registered, table)
  }

  private func doc(_ id: String, _ fields: [String: Any]) -> FirestoreDocument {
    FirestoreDocument(id: id, data: fields)
  }

  private func has(_ query: FirestoreQuery, _ path: String, _ op: ListQueryOp, _ value: Any?) -> Bool {
    query.filters.contains { constraint in
      guard constraint.path == path, constraint.op == op else { return false }
      switch value {
      case nil: return constraint.value is NSNull
      case let text as String: return constraint.value as? String == text
      case let flag as Bool: return constraint.value as? Bool == flag
      case let list as [String]: return (constraint.value as? [Any])?.compactMap { $0 as? String } == list
      default: return false
      }
    }
  }

  /// Create site says first what stops it, in the console's own words (`create-host-dialog`).
  func testCreateSiteSaysWhatStopsItAsTheConsole() {
    XCTAssertEqual(
      CreateSiteBlock.limit(3).message(buying: true),
      "Your plan includes 3 sites, and this workspace is using all of them. Upgrade or add extra sites from Billing.")
    XCTAssertEqual(
      CreateSiteBlock.limit(1).message(buying: true),
      "Your plan includes one site, and this workspace is using all of them. Upgrade or add extra sites from Billing.")
    // A store build (the owner's decision of 2026-11-19) does not send the reader to Billing to buy more.
    XCTAssertEqual(
      CreateSiteBlock.limit(3).message(buying: false), "Your plan includes 3 sites, and this workspace is using all of them.")
    XCTAssertEqual(
      CreateSiteBlock.role.message,
      "Your role does not include \"Create sites\" — ask an organization admin")
  }

  /// The plan's site limit is said before the click, counted as the console's create-site dialog counts it: the set
  /// entries of the org's `hosts` directory against `hostLimit`.
  func testTheSiteLimitCountsAsTheConsolesDialogDoes() {
    let three: [String: Any] = ["a": true, "b": true, "c": "host-c"]
    XCTAssertEqual(siteLimitBlock(limit: 3, directory: three), .limit(3))
    XCTAssertEqual(siteLimitBlock(limit: 1, directory: ["a": ["at": 1]]), .limit(1))
    // Removed sites (null, false) and empty entries do not count, as `filter(Boolean)` does not.
    XCTAssertNil(siteLimitBlock(limit: 3, directory: ["a": true, "b": NSNull(), "c": false, "d": 0, "e": ""]))
    XCTAssertNil(siteLimitBlock(limit: 3, directory: ["a": true, "b": true]))
    // No directory yet counts none.
    XCTAssertNil(siteLimitBlock(limit: 3, directory: [:]))
  }

  func testRegistersEveryDeclaredContribution() {
    let registry = registry()
    XCTAssertEqual(registry.screen("site.pages")?.requiresSite, true)
    XCTAssertEqual(registry.screen("site.sites")?.requiresSite, false)
    XCTAssertEqual(
      registry.quickActions(for: .aglyn).map(\.id), ["site.sites-open", "site.pages-open", "site.media-open"])
    XCTAssertTrue(registry.quickActions(for: .pos).isEmpty)
  }

  func testOpensTheConsolesPagesSitesAndMediaNatively() {
    let registry = registry()
    XCTAssertEqual(
      registry.resolve("https://app.aglyn.com/acme/hosts/shop/screens"),
      .screen("site.pages", ["orgSlug": "acme", "hostSlug": "shop"]))
    XCTAssertEqual(
      registry.resolve("/acme/hosts/shop/screens/p1/versions/v1/view"),
      .screen("site.pages", ["orgSlug": "acme", "hostSlug": "shop", "screenId": "p1", "versionId": "v1"]))
    XCTAssertEqual(registry.resolve("/acme/hosts"), .screen("site.sites", ["orgSlug": "acme"]))
    // One page's own address opens Pages on that page (AGL-4215); `/screens/list` stays the list.
    XCTAssertEqual(
      registry.resolve("/acme/hosts/shop/screens/p1"), .screen("site.pages", ["orgSlug": "acme", "hostSlug": "shop", "screenId": "p1"]))
    XCTAssertEqual(registry.resolve("/acme/hosts/shop/screens/list"), .screen("site.pages", ["orgSlug": "acme", "hostSlug": "shop"]))
    XCTAssertEqual(registry.resolve("/acme/media"), .screen("site.media", ["orgSlug": "acme"]))
    XCTAssertEqual(
      registry.resolve("/acme/hosts/shop/media"), .screen("site.media", ["orgSlug": "acme", "hostSlug": "shop"]))
    // The Besigner itself still opens in the web view.
    XCTAssertEqual(
      registry.resolve("/acme/hosts/shop/screens/p1/versions/v1/besigner"),
      .besigner("/acme/hosts/shop/screens/p1/versions/v1/besigner"))
  }

  func testTheBesignerOpensUnderThePickedSite() {
    var opened: [String] = []
    let context = NativePluginContext(
      uid: "u", orgID: "o", hostID: "h", orgSlug: "acme", hostSlug: "shop", firestore: NullReader(),
      api: ConsoleAPIClient(origin: "https://console.test") { _ in nil }, navigate: { _, _ in },
      openBesigner: { opened.append($0) })
    XCTAssertTrue(context.openBesigner(DeepLinks.besignerScreen("p1", versionID: "v1"), scope: .site))
    XCTAssertEqual(opened, ["/acme/hosts/shop/screens/p1/versions/v1/besigner"])
    XCTAssertNil(context.siteRole)
  }

  func testBuildsTheHubTreeInSiblingOrderWithLiveAddresses() {
    let pages = [
      PageNode(doc("home", ["displayName": "Home", "slug": "/", "order": 0])),
      PageNode(doc("blog", ["displayName": "Blog", "slug": "blog", "order": 2])),
      PageNode(doc("post", ["displayName": "Post", "slug": "post", "parentId": "blog"])),
      PageNode(doc("folder", ["displayName": "Legal", "kind": "group", "order": 1])),
      PageNode(doc("terms", ["displayName": "Terms", "slug": "terms", "parentId": "folder"])),
      PageNode(doc("orphan", ["displayName": "Orphan", "parentId": "missing", "order": 3])),
      PageNode(doc("gone", ["displayName": "Gone", "deletedAt": Date(timeIntervalSince1970: 1)])),
      PageNode(doc("mail", ["displayName": "Mail", "kind": "email"])),
    ].compactMap { $0 }
    XCTAssertEqual(pages.count, 6)
    let routing = SiteRouting(routes: ["home": "/", "post": "blog/post", "terms": "terms"], subdomain: "shop")
    let tree = pageTree(pages, routing: routing)
    XCTAssertEqual(tree.map(\.page.id), ["home", "folder", "terms", "blog", "post", "orphan"])
    XCTAssertEqual(tree.map(\.depth), [0, 0, 1, 0, 1, 0])
    XCTAssertEqual(tree.first { $0.page.id == "post" }?.livePath, "/blog/post")
    XCTAssertEqual(tree.first?.home, true)
    XCTAssertEqual(tree.first { $0.page.id == "folder" }?.childCount, 1)
    XCTAssertEqual(pageStatus(tree.first { $0.page.id == "blog" }!).label, "Draft")
    XCTAssertEqual(pageStatus(tree.first { $0.page.id == "folder" }!).label, "Group")
    XCTAssertEqual(pageStatus(tree.first { $0.page.id == "post" }!), PageStatus(label: "Published", live: true))
    XCTAssertEqual(livePageURL(routing, livePath: "/blog/post"), "https://shop.aglyn.app/blog/post")
    // From a local console the live page is on the local tenant, never production (AGL-4086).
    XCTAssertEqual(
      livePageURL(routing, livePath: "/blog/post", consoleOrigin: "http://localhost:4610"),
      "http://localhost:4500/blog/post?tenantHost=shop")
    XCTAssertEqual(movableParents(pages, pageID: "blog").map(\.id).sorted(), ["folder", "home", "orphan", "terms"])
  }

  func testACycleStillShowsEveryPageOnce() {
    let pages = [
      PageNode(doc("a", ["displayName": "A", "parentId": "b"])),
      PageNode(doc("b", ["displayName": "B", "parentId": "a"])),
    ].compactMap { $0 }
    XCTAssertEqual(Set(pageTree(pages, routing: SiteRouting()).map(\.page.id)), ["a", "b"])
  }

  func testASiteRowShowsItsCustomDomainElseThePlatformAddress() {
    let custom = SiteRow(doc("s1", ["displayName": "Acme", "subdomain": "acme", "cname": "acme.example"]))
    XCTAssertEqual(custom.shownAddress, "acme.example")
    let platform = SiteRow(doc("s2", ["displayName": "Acme", "subdomain": "acme"]))
    XCTAssertEqual(platform.shownAddress, HostStatus.siteAddress("acme"))
    // A row mirrored before it carried `cname`: the host document's own custom domain wins once it is read.
    XCTAssertEqual(platform.shownAddress(hostCname: "acme.example"), "acme.example")
    XCTAssertEqual(platform.shownAddress(hostCname: " "), HostStatus.siteAddress("acme"))
    XCTAssertEqual(custom.shownAddress(hostCname: nil), "acme.example")
  }

  func testPlansTheSitesListOnTheMembersOwnRows() {
    let query = sitesQuery(uid: "u", orgID: "org1", search: "dem", domain: .connected, limit: 31)
    XCTAssertEqual(query.path, "users/u/hostMemberships")
    XCTAssertEqual(query.limit, 31)
    XCTAssertTrue(has(query, "orgId", .equal, "org1"))
    XCTAssertTrue(has(query, "hasCustomDomain", .equal, true))
    XCTAssertTrue(has(query, "searchTokens", .arrayContains, "dem"))
    let plain = sitesQuery(uid: "u", orgID: "org1", search: " ", domain: .all, limit: 31)
    XCTAssertEqual(plain.filters.count, 1)
    XCTAssertEqual(plain.order.first?.field, "nameLower")
    XCTAssertEqual(suggestSubdomain("My New Site!"), "my-new-site")
    XCTAssertEqual(suggestSubdomain("  ---Café & Bar---  "), "caf-bar")
    XCTAssertEqual(suggestSubdomain(String(repeating: "ab ", count: 20)).count, 29)
    XCTAssertTrue(isValidSubdomain("my-new-site"))
    XCTAssertFalse(isValidSubdomain("ab"))
    XCTAssertFalse(isValidSubdomain("-site"))
    XCTAssertEqual(cleanSubdomainInput("My Site_2!"), "mysite2")
  }

  /// The console's Created range: one condition on `createdAt`, and under it the list runs newest first.
  func testTheCreatedFilterRangesOverCreatedNewestFirst() {
    XCTAssertEqual(SiteCreatedFilter.operators, ["is", "after", "onOrAfter", "before", "onOrBefore"])
    let created = SiteCreatedFilter(op: "onOrAfter", day: "2026-11-01")
    let query = sitesQuery(uid: "u", orgID: "org1", search: "", domain: .all, created: created, limit: 31)
    XCTAssertTrue(query.filters.contains { $0.path == "createdAt" && $0.op == .greaterThanOrEqual })
    XCTAssertEqual(query.order.first?.field, "createdAt")
    XCTAssertEqual(query.order.first?.descending, true)
    XCTAssertTrue(created.label.hasPrefix("Created on or after "))
    XCTAssertFalse(
      sitesPlan(orgID: "org1", search: "", domain: .all, created: SiteCreatedFilter(op: "is", day: "soon")).refused.isEmpty,
      "a day that is not a day is refused, as the console says")
  }

  /// Pinned sites lead the unfiltered list in the order pinned, from the window or their own rows; a search or a filter
  /// keeps the query's order.
  func testPinnedSitesLeadTheUnfilteredList() {
    let rows = ["a", "b", "c"].map { SiteRow(doc($0, ["displayName": $0.uppercased()])) }
    let far = SiteRow(doc("z", ["displayName": "Z"]))
    XCTAssertEqual(sitesShown(rows, pinned: ["c", "z", "gone"], pinnedRows: [far], filtering: false).map(\.id), ["c", "z", "a", "b"])
    XCTAssertEqual(sitesShown(rows, pinned: ["c"], pinnedRows: [], filtering: true).map(\.id), ["a", "b", "c"])
    XCTAssertEqual(sitesShown([], pinned: ["c"], pinnedRows: [far], filtering: false).map(\.id), [])
  }

  func testCreatesTheSiteWithTheStarterInTheChosenStyle() {
    XCTAssertEqual(
      createSiteBody(orgID: "org1", name: "  My Shop ", subdomain: " MyShop ", style: "trades"),
      // The console's "Create the starter site"; without it the server may leave the site empty for a guided start the app does not have.
      ["displayName": "My Shop", "subdomain": "myshop", "orgId": "org1", "start": "starter", "style": "trades", "preview": false])
    // "Start in preview" (AGL-4086) rides the same request.
    XCTAssertEqual(
      createSiteBody(orgID: "org1", name: "Shop", subdomain: "shop", style: "trades", preview: true)["preview"], .bool(true))
    XCTAssertFalse(sitePreviewStartsOn("starter"))
    XCTAssertTrue(sitePreviewStartsOn("import"))
  }

  /// The plugins' questions (AGL-4061) ride the create as the console sends them: `answers`, by plugin, only when there
  /// is one.
  func testCreateSiteSendsThePluginsAnswersOnlyWhenThereAreAny() {
    XCTAssertNil(createSiteBody(orgID: "org1", name: "Shop", subdomain: "shop", style: "trades")["answers"])
    XCTAssertNil(createSiteBody(orgID: "org1", name: "Shop", subdomain: "shop", style: "trades", answers: [:])["answers"])
    XCTAssertEqual(
      createSiteBody(orgID: "org1", name: "Shop", subdomain: "shop", style: "trades", answers: ["commerce": ["choice": "none"]])[
        "answers"], ["commerce": ["choice": "none"]])
    XCTAssertEqual(
      createSiteBody(orgID: "org1", name: "Shop", subdomain: "shop", starter: "l1", answers: ["commerce": ["choice": "stripe"]])[
        "answers"], ["commerce": ["choice": "stripe"]])
    XCTAssertEqual(CreateQuestionsZone.slot, "hostCreateQuestions")
  }

  /// `6 of 10 sites · Pro plan` beside Create site, as the console's `describeSiteAllowance` says it.
  func testTheSiteAllowanceReadsAsTheConsoleSaysIt() {
    XCTAssertEqual(describeSiteAllowance(used: 6, limit: 10, planLabel: "Pro", ready: true), "6 of 10 sites · Pro plan")
    XCTAssertEqual(describeSiteAllowance(used: 1, limit: 1, planLabel: "Free", ready: true), "1 of 1 site · Free plan")
    XCTAssertEqual(describeSiteAllowance(used: 4, limit: .infinity, planLabel: "Custom", ready: true), "4 of Unlimited sites · Custom plan")
    XCTAssertEqual(describeSiteAllowance(used: 4, limit: -1, planLabel: "Pro", ready: true), "4 of Unlimited sites · Pro plan")
    XCTAssertEqual(describeSiteAllowance(used: 1, limit: nil, planLabel: "Pro", ready: true), "1 site · Pro plan")
    XCTAssertNil(describeSiteAllowance(used: 0, limit: 1, planLabel: "Free", ready: false), "a placeholder never reads as a count")
    XCTAssertNil(describeSiteAllowance(used: 0, limit: 1, planLabel: nil, ready: true))
    XCTAssertEqual(SiteAllowancePlan(["plan": "pro", "quotas": ["hostLimit": 10]]), SiteAllowancePlan(planLabel: "Pro", hostLimit: 10))
    XCTAssertEqual(SiteAllowancePlan(["plan": "enterprise", "quotas": ["hostLimit": .null]])?.hostLimit, .infinity)
  }

  func testCreateSiteWaitsForAStyleThePersonPicked() {
    XCTAssertFalse(canCreateSite(name: "My Shop", subdomain: "my-shop", style: nil))
    XCTAssertTrue(canCreateSite(name: "My Shop", subdomain: "my-shop", style: "trades"))
    // "Pick for me" is the AI start's card: the route refuses it for the starter site.
    XCTAssertFalse(canCreateSite(name: "My Shop", subdomain: "my-shop", style: "auto"))
    XCTAssertFalse(canCreateSite(name: "My Shop", subdomain: "my-shop", style: "nope"))
    // The other two still count.
    XCTAssertFalse(canCreateSite(name: "  ", subdomain: "my-shop", style: "trades"))
    XCTAssertFalse(canCreateSite(name: "My Shop", subdomain: "ab", style: "trades"))
  }

  func testCreatesTheSiteFromAPickedStarterWithNoStyle() {
    XCTAssertEqual(
      createSiteBody(orgID: "org1", name: "  My Shop ", subdomain: " MyShop ", starter: "l1"),
      // The console's "Choose your starter": the listing, and no style, since the starter brings its own look.
      [
        "displayName": "My Shop", "subdomain": "myshop", "orgId": "org1", "start": "starter", "starter": ["listingId": "l1"],
        "preview": false,
      ])
  }

  func testCreateSiteWaitsForAStarterItCanCreateFromHere() {
    let starter = SiteStarterSummary(listingID: "l1", displayName: "Bakery")
    // Nothing is picked for anyone.
    XCTAssertFalse(canCreateSite(name: "My Shop", subdomain: "my-shop", pick: nil))
    XCTAssertTrue(canCreateSite(name: "My Shop", subdomain: "my-shop", pick: starter))
    XCTAssertFalse(canCreateSite(name: "  ", subdomain: "my-shop", pick: starter))
    XCTAssertFalse(canCreateSite(name: "My Shop", subdomain: "ab", pick: starter))
    // A price not paid waits to be bought on the web; one the workspace owns creates at once.
    let paid = SiteStarterSummary(listingID: "l2", displayName: "Studio", priceUsd: 12)
    XCTAssertFalse(canCreateSite(name: "My Shop", subdomain: "my-shop", pick: paid))
    XCTAssertTrue(canCreateSite(name: "My Shop", subdomain: "my-shop", pick: paid.owned(true)))
    XCTAssertFalse(canCreateSite(name: "My Shop", subdomain: "my-shop", pick: paid.owned(true), owned: false))
    // An AI starter goes on to its questions, which the app does not ask, so it never creates an empty site from here.
    let ai = SiteStarterSummary(listingID: "l3", displayName: "AI", mode: .ai)
    XCTAssertFalse(canCreateSite(name: "My Shop", subdomain: "my-shop", pick: ai))
  }

  func testSaysWhatAPickNeedsNextWhereItStaysInView() {
    // A free base starter needs nothing said.
    XCTAssertNil(siteStarterPickNote(nil))
    XCTAssertNil(siteStarterPickNote(SiteStarterSummary(listingID: "l1", displayName: "Bakery")))
    let paid = SiteStarterSummary(listingID: "l2", displayName: "Studio", priceUsd: 12)
    XCTAssertEqual(
      siteStarterPickNote(paid, buying: true),
      SiteStarterPickNote(message: "Studio costs $12. Buy it on the web, then create your site from it.", webAction: "Buy on the web"))
    XCTAssertEqual(
      siteStarterPickNote(paid.owned(true), buying: true),
      SiteStarterPickNote(message: "You own this starter. Create your site from it whenever you are ready.", webAction: nil))
    XCTAssertEqual(
      siteStarterPickNote(SiteStarterSummary(listingID: "l3", displayName: "AI", mode: .ai), buying: true)?.webAction, "Continue on the web")
    // A paid AI starter is bought before its questions.
    XCTAssertEqual(
      siteStarterPickNote(SiteStarterSummary(listingID: "l4", displayName: "AI", priceUsd: 9, mode: .ai), buying: true)?.webAction, "Buy on the web")
    // A store build (the owner's decision of 2026-11-19): a paid pick is said to be paid, with no price and no web action.
    XCTAssertEqual(
      siteStarterPickNote(paid, buying: false), SiteStarterPickNote(message: "Studio is a paid starter.", webAction: nil, storeLine: true))
    XCTAssertEqual(siteStarterPickNote(paid.owned(true), buying: false)?.storeLine, false)
  }

  func testAPaidPickOpensTheConsolesCreateSiteOnThatPick() {
    XCTAssertEqual(
      siteCreateWebURL(origin: "https://app.aglyn.com/", orgSlug: "acme", listingID: "fp-starter-trades-base")?.absoluteString,
      "https://app.aglyn.com/acme/hosts?create=site&starter=fp-starter-trades-base")
    XCTAssertNil(siteCreateWebURL(origin: "https://app.aglyn.com", orgSlug: nil, listingID: "l1"))
    XCTAssertNil(siteCreateWebURL(origin: "https://app.aglyn.com", orgSlug: "acme", listingID: "not a listing"))
  }

  func testACreateThatRefusesThePickSaysSoAndNotTheName() async throws {
    func answer(_ status: Int, _ body: String) async throws -> CreateSiteResult {
      let transport = FontsTransport()
      transport.answers["/api/hosts/create"] = (status, body)
      let api = ConsoleAPIClient(origin: "https://console.test", getIDToken: { _ in "t" }, transport: transport, sleep: { _ in }, maxAttempts: 1)
      return try await createSite(api, orgID: "o1", name: "Shop", subdomain: "shop", start: .starter(listingID: "l1"))
    }
    let price = try await answer(402, #"{"error":"Buy it first","code":"purchase_required","listingId":"l1","priceUsd":12}"#)
    XCTAssertEqual(price, .pickRefused(SiteStarterPickRefused(keep: true, purchase: true, message: "Buy it first")))
    let gone = try await answer(404, #"{"error":"That starter is gone","listingId":"l1"}"#)
    XCTAssertEqual(gone, .pickRefused(SiteStarterPickRefused(keep: false, purchase: false, message: "That starter is gone")))
    let taken = try await answer(409, #"{"error":"That subdomain is taken","suggestions":["shop-2"]}"#)
    XCTAssertEqual(taken, .refused(message: "That subdomain is taken", suggestions: ["shop-2"]))
  }

  /// Replays derived-values.generated.json's `siteStarters`: what the console decides about a pick.
  func testDecidesAboutAPickAsTheConsole() throws {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("contracts/derived-values.generated.json")
    let root = try XCTUnwrap(JSONValue.decode(try Data(contentsOf: url)))
    let starters = try XCTUnwrap(root["siteStarters"])
    let blocks = starters["blockCases"]?.arrayValue ?? []
    XCTAssertFalse(blocks.isEmpty)
    for entry in blocks {
      let pick = entry["pick"].flatMap { row -> SiteStarterSummary? in
        guard row != JSONValue.null else { return nil }
        return SiteStarterSummary(
          listingID: "l", displayName: "", priceUsd: row["priceUsd"]?.numberValue ?? 0,
          owned: { if case .bool(let owned)? = row["owned"] { owned } else { nil } }())
      }
      let owned: Bool? = { if case .bool(let owned)? = entry["owned"] { owned } else { nil } }()
      XCTAssertEqual(siteStarterPickBlock(pick, owned: owned)?.rawValue, entry["block"]?.stringValue, "\(entry)")
    }
    let refusals = starters["refusalCases"]?.arrayValue ?? []
    XCTAssertFalse(refusals.isEmpty)
    for entry in refusals {
      let refused = entry["refused"]
      let expected = refused == nil || refused == JSONValue.null
        ? nil
        : SiteStarterPickRefused(
          keep: refused?["keep"] == JSONValue.bool(true), purchase: refused?["purchase"] == JSONValue.bool(true),
          message: refused?["message"]?.stringValue ?? "")
      XCTAssertEqual(
        readSiteStarterPickRefusal(
          status: Int(entry["status"]?.numberValue ?? 0), payload: entry["payload"], listingID: entry["listingId"]?.stringValue ?? ""),
        expected, "\(entry)")
    }
    for entry in starters["returnCases"]?.arrayValue ?? [] {
      let expected: [[String]]? = entry["params"]?.arrayValue?.map { pair in pair.arrayValue?.compactMap { $0.stringValue } ?? [] }
      XCTAssertEqual(siteCreateReturnQuery(listingID: entry["listingId"]?.stringValue ?? "")?.map { [$0.0, $0.1] }, expected, "\(entry)")
    }
  }

  func testOffersEveryStyleWithAPictureAnAppCanRead() {
    XCTAssertEqual(SiteStyles.all.count, 21)
    XCTAssertEqual(SiteStyles.all.first?.id, "business")
    XCTAssertEqual(SiteStyles.all.first?.name, "Business & services")
    XCTAssertEqual(SiteStyles.all.last?.id, "coming-soon")
    for style in SiteStyles.all {
      // Under the public media path: `/_static` answers URLSession with a bot challenge it cannot solve.
      XCTAssertEqual(
        mediaPreviewURL(style.preview, origin: "https://app.aglyn.com", hostID: nil, width: 480)?.absoluteString,
        "https://app.aglyn.com/api/media/cdn/site-styles/\(style.id).webp?w=480")
    }
  }

  private func file(_ name: String, _ type: String = "image/png", size: Int = 16) -> PickedFile {
    PickedFile(name: name, mimeType: type, data: Data(repeating: 1, count: size))
  }

  func testReadsWhatTheLogoFieldsTakeAsTheConsole() {
    XCTAssertEqual(siteBrandFileType(name: "mark.SVG", mimeType: "", slot: "logo"), "image/svg+xml")
    XCTAssertEqual(siteBrandFileType(name: "icon.ico", mimeType: "application/octet-stream", slot: "favicon"), "image/x-icon")
    XCTAssertNil(siteBrandFileType(name: "notes.txt", mimeType: "", slot: "logo"))
    XCTAssertEqual(siteBrandFileType(name: "photo.jpg", mimeType: "image/jpg", slot: "logo"), "image/jpeg")
    XCTAssertNil(siteBrandFileRefusal(file("logo.png"), slot: "logo"))
    XCTAssertEqual(siteBrandFileRefusal(file("logo.tiff", "image/tiff"), slot: "logo"), "Use a PNG, JPEG, WebP or SVG file.")
    XCTAssertEqual(siteBrandFileRefusal(file("icon.ico", "image/x-icon"), slot: "logo"), "Use a PNG, JPEG, WebP or SVG file.")
    XCTAssertEqual(siteBrandFileRefusal(file("icon.bmp", "image/bmp"), slot: "favicon"), "Use a PNG, JPEG, WebP, SVG or ICO file.")
    XCTAssertEqual(siteBrandFileRefusal(file("big.png", size: 16 * 1024 * 1024), slot: "logo"), "That file is over 15 MB.")
    XCTAssertEqual(siteBrandFileRefusal(file("empty.png", size: 0), slot: "logo"), "That file is empty.")
    XCTAssertEqual(SiteBrandFiles.hint, "Square, at least 512 px, the logo filling about 80% with a little space around it.")
  }

  private func saveBrand(
    _ files: [String: PickedFile], refuse: [String] = [], saveFails: Bool = false
  ) async -> (outcome: SiteBrandSaveOutcome, uploaded: [String], writes: [SiteBrandFields]) {
    var uploaded: [String] = []
    var writes: [SiteBrandFields] = []
    let outcome = await saveSiteBrandFiles(files) { chosen, _ in
      if refuse.contains(chosen.name) { throw ConsoleAPIError(status: 413, message: "Storage limit reached", body: nil) }
      uploaded.append(chosen.name)
      return "media:\(chosen.name)"
    } save: { fields in
      if saveFails { throw ConsoleAPIError(status: 403, message: "Save failed", body: nil) }
      writes.append(fields)
    }
    return (outcome, uploaded, writes)
  }

  func testSavesWhatTheSheetHeldAsTheConsole() async {
    let none = await saveBrand([:])
    XCTAssertEqual(none.outcome, SiteBrandSaveOutcome(saved: nil, missed: []))
    XCTAssertEqual(none.writes, [])
    // A logo, and the favicon left blank: the same asset, not a second copy.
    let logo = await saveBrand(["logo": file("logo.png")])
    XCTAssertEqual(logo.uploaded, ["logo.png"])
    XCTAssertEqual(logo.writes, [SiteBrandFields(logoURL: "media:logo.png", favicon: "media:logo.png")])
    // One at a time, in field order; a favicon of its own wins, a dark logo sits beside it.
    let all = await saveBrand(["favicon": file("icon.png"), "logoDark": file("dark.png"), "logo": file("logo.png")])
    XCTAssertEqual(all.uploaded, ["logo.png", "dark.png", "icon.png"])
    XCTAssertEqual(
      all.writes, [SiteBrandFields(logoURL: "media:logo.png", logoDarkURL: "media:dark.png", favicon: "media:icon.png")])
    // A favicon alone writes no logo fields.
    let favicon = await saveBrand(["favicon": file("icon.png")])
    XCTAssertEqual(favicon.writes, [SiteBrandFields(favicon: "media:icon.png")])
  }

  func testAFileThatDoesNotMakeItNeverStopsTheRest() async {
    let dark = await saveBrand(["logo": file("logo.png"), "logoDark": file("dark.png")], refuse: ["dark.png"])
    XCTAssertEqual(dark.outcome.missed, ["logoDark"])
    XCTAssertEqual(dark.writes, [SiteBrandFields(logoURL: "media:logo.png", favicon: "media:logo.png")])
    let icon = await saveBrand(["logo": file("logo.png"), "favicon": file("icon.png")], refuse: ["icon.png"])
    XCTAssertEqual(icon.outcome.missed, ["favicon"])
    XCTAssertEqual(icon.writes, [SiteBrandFields(logoURL: "media:logo.png", favicon: "media:logo.png")])
    let logo = await saveBrand(["logo": file("logo.png")], refuse: ["logo.png"])
    XCTAssertEqual(logo.outcome, SiteBrandSaveOutcome(saved: nil, missed: ["logo"]))
    XCTAssertEqual(logo.writes, [])
    // A write that fails names every file it carried.
    let failed = await saveBrand(["logo": file("logo.png"), "favicon": file("icon.png")], saveFails: true)
    XCTAssertEqual(failed.outcome, SiteBrandSaveOutcome(saved: nil, missed: ["logo", "favicon"]))
    let answered = await saveSiteBrandFiles(["logo": file("logo.png")]) { _, _ in nil } save: { _ in }
    XCTAssertEqual(answered, SiteBrandSaveOutcome(saved: nil, missed: ["logo"]))
  }

  /// Replays derived-values.generated.json's `siteBrand.noticeCases`: the console's own sentence.
  func testSaysWhatDidNotMakeItAsTheConsole() throws {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("contracts/derived-values.generated.json")
    let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
    let cases = try XCTUnwrap((root["siteBrand"] as? [String: Any])?["noticeCases"] as? [[String: Any]])
    XCTAssertFalse(cases.isEmpty)
    for entry in cases {
      XCTAssertEqual(siteBrandMissedNotice(entry["missed"] as? [String] ?? []), entry["notice"] as? String)
    }
  }

  func testPlansTheLibraryQueryAsTheConsoleDoes() {
    let site = mediaQuery(
      scope: .site(hostID: "h"), folder: .one("f1"), scopeTokens: nil, type: "image", sort: .name,
      search: "Hero-banner")
    XCTAssertEqual(site.path, "hosts/h/media")
    XCTAssertTrue(has(site, "folderId", .equal, "f1"))
    XCTAssertTrue(has(site, "kind", .equal, "image"))
    XCTAssertTrue(has(site, "nameTokens", .arrayContains, "hero"))
    XCTAssertEqual(site.order.map(\.field), ["nameLower"])
    XCTAssertEqual(site.order.first?.descending, false)
    // A reader limited to some sites: the scope is the array clause, and search is "starts with".
    let scoped = mediaQuery(
      scope: .org(orgID: "o", forHostID: "h"), folder: .root, scopeTokens: ["org", "host:h"], type: nil,
      sort: .newest, search: "Hero")
    XCTAssertEqual(scoped.path, "orgs/o/media")
    XCTAssertTrue(has(scoped, "visibleTo", .arrayContainsAny, ["org", "host:h"]))
    XCTAssertTrue(has(scoped, "folderId", .equal, nil))
    XCTAssertFalse(scoped.filters.contains { $0.path == "nameTokens" })
    // A prefix range must lead the order (the contract's rule), so the name orders it, ascending.
    XCTAssertEqual(scoped.order.first?.field, "nameLower")
    XCTAssertEqual(scoped.order.first?.descending, false)
  }

  func testPlansTheLibraryFiltersAsTheConsoleDoes() {
    let filters = MediaFilters(
      orientation: "landscape", alt: "false", tag: " Hero ", minMegabytes: "1", maxMegabytes: "2.5")
    XCTAssertEqual(filters.count, 5)
    XCTAssertEqual(MediaFilters().count, 0)
    let site = mediaQuery(
      scope: .site(hostID: "h"), folder: .all, scopeTokens: nil, type: "image", sort: .newest, search: "",
      filters: filters)
    XCTAssertTrue(has(site, "orientation", .equal, "landscape"))
    XCTAssertTrue(has(site, "hasAlt", .equal, false))
    // Tags are stored trimmed and lower-cased, so the one asked for is too.
    XCTAssertTrue(has(site, "tags", .arrayContains, "hero"))
    // The size is typed in megabytes and stored in bytes.
    func size(_ op: ListQueryOp) -> Double? {
      site.filters.first { $0.path == "sizeBytes" && $0.op == op }.flatMap { ($0.value as? NSNumber)?.doubleValue }
    }
    XCTAssertEqual(size(.greaterThanOrEqual), 1_048_576)
    XCTAssertEqual(size(.lessThanOrEqual), 2_621_440)
    // A reader limited to some sites has no Tags filter: the scope holds the query's one array clause.
    let scoped = mediaQuery(
      scope: .org(orgID: "o", forHostID: "h"), folder: .all, scopeTokens: ["org", "host:h"], type: nil,
      sort: .newest, search: "", filters: filters)
    XCTAssertFalse(scoped.filters.contains { $0.path == "tags" })
    // A blank box asks nothing, and a megabyte box takes digits and one point.
    XCTAssertEqual(MediaFilters(tag: "  ", minMegabytes: " ").clauses(scoped: false), [])
    XCTAssertEqual(megabytesInput("1a2.5.7"), "12.57")
    // The day a file was uploaded and who uploaded it: a range on the creation time, and an equality.
    let dated = mediaQuery(
      scope: .site(hostID: "h"), folder: .all, scopeTokens: nil, type: nil, sort: .newest, search: "",
      filters: MediaFilters(uploadedAfter: "2026-03-14", uploadedBefore: "2026-03-15", uploadedBy: "u1"))
    XCTAssertEqual(MediaFilters(uploadedAfter: "2026-03-14", uploadedBefore: "2026-03-15", uploadedBy: "u1").count, 3)
    XCTAssertTrue(has(dated, "uploadedBy", .equal, "u1"))
    XCTAssertTrue(dated.filters.contains { $0.path == "createdAt" && $0.op == .greaterThanOrEqual })
    XCTAssertTrue(dated.filters.contains { $0.path == "createdAt" && $0.op == .lessThan })
    // A search and a tag are both array clauses, which one query cannot hold: the plan says which it left out.
    let notices = mediaPlanNotices(
      mediaPlan(
        folder: .all, scopeTokens: nil, type: nil, sort: .newest, search: "hero",
        filters: MediaFilters(tag: "sunset")))
    XCTAssertFalse(notices.isEmpty, "\(notices)")
  }

  func testWritesTheScopeIntoEveryMediaRoute() {
    let client = ConsoleAPIClient(origin: "https://console.test") { _ in "t" }
    let org = MediaAPI(api: client, scope: .org(orgID: "o", forHostID: "h"))
    XCTAssertEqual(
      org.body(["action": "create-folder", "name": "Covers", "parentId": nil]),
      ["orgId": "o", "forHostId": "h", "action": "create-folder", "name": "Covers", "parentId": nil])
    let site = MediaAPI(api: client, scope: .site(hostID: "h"))
    XCTAssertEqual(site.body(["mediaId": "m1", "tags": ["a", "b"]]), ["hostId": "h", "mediaId": "m1", "tags": ["a", "b"]])
    XCTAssertEqual(MediaScope.org(orgID: "o", forHostID: nil).cdnScope, "org:o")
  }

  func testChoosesAFileTheWayTheConsolesPickerStoresIt() throws {
    func file(_ id: String, _ fields: [String: Any] = [:]) throws -> MediaItem {
      try XCTUnwrap(
        MediaItem(doc(id, ["fileName": "\(id).jpg", "contentType": "image/jpeg"].merging(fields) { _, new in new })))
    }
    // A site's own file: its reference.
    XCTAssertEqual(
      ChosenMedia(item: try file("m1", ["cdnPath": "/api/media/cdn/h/m1"]), scope: .site(hostID: "h")).reference,
      "media:h/m1")
    // A workspace file shared with only some sites is requested through the form that names this site; an org-wide one is not.
    let restricted = try file("m2", ["cdnPath": "/api/media/cdn/org:o1/m2", "visibleTo": ["host:h"]])
    XCTAssertEqual(
      ChosenMedia(item: restricted, scope: .org(orgID: "o1", forHostID: "h")).reference, "media:org:o1:h/m2")
    let wide = try file("m3", ["cdnPath": "/api/media/cdn/org:o1/m3", "visibleTo": ["org"]])
    XCTAssertEqual(ChosenMedia(item: wide, scope: .org(orgID: "o1", forHostID: "h")).reference, "media:org:o1/m3")
    // No CDN path: the Storage address names the asset; any other address is kept.
    let storage = "https://firebasestorage.googleapis.com/v0/b/bucket/o/hosts%2Fh%2Fmedia%2Fm4?alt=media"
    XCTAssertEqual(ChosenMedia(item: try file("m4", ["url": storage]), scope: .site(hostID: "h")).reference, "media:h/m4")
    XCTAssertEqual(
      ChosenMedia(item: try file("m5", ["url": "https://elsewhere.test/p.png"]), scope: .site(hostID: "h")).reference,
      "https://elsewhere.test/p.png")
    // A film's measured length, in whole seconds.
    XCTAssertEqual(try file("m6", ["video": ["durationMs": 63_400, "width": 1920, "height": 1080]]).videoSeconds, 63)
    XCTAssertNil(try file("m7").videoSeconds)
    // A film's captured poster frame is recorded on its document; without one, its poster address is no picture.
    XCTAssertTrue(try file("m8", ["poster": ["width": 640]]).hasPoster)
    XCTAssertFalse(try file("m9").hasPoster)
  }

  func testReadsAFileAndBuildsItsAddresses() throws {
    let item = try XCTUnwrap(
      MediaItem(
        doc(
          "m1",
          [
            "fileName": "hero.jpg", "contentType": "image/jpeg", "sizeBytes": 2_621_440,
            "cdnPath": "/api/media/cdn/h/m1",
          ])))
    XCTAssertEqual(item.kind, "image")
    XCTAssertEqual(item.src(origin: "https://console.test/"), "https://console.test/api/media/cdn/h/m1")
    XCTAssertEqual(item.thumbnail(origin: "https://console.test"), "https://console.test/api/media/cdn/h/m1?w=320")
    XCTAssertEqual(formatBytes(item.sizeBytes), "2.5 MB")
    XCTAssertEqual(formatBytes(4_194_304), "4 MB")
    XCTAssertEqual(formatBytes(839_680), "820 KB")
    XCTAssertEqual(formatBytes(12), "12 B")
    XCTAssertNil(MediaItem(doc("m2", ["deletedAt": Date(timeIntervalSince1970: 1)])))
    let folders = [
      MediaFolder(id: "a", name: "Blog", parentID: nil, order: nil),
      MediaFolder(id: "b", name: "Covers", parentID: "a", order: 1),
    ]
    let byID = Dictionary(uniqueKeysWithValues: folders.map { ($0.id, $0) })
    XCTAssertEqual(folderPath(folders[1], byID: byID), "Blog / Covers")
    XCTAssertEqual(sortedFolders(folders).map(\.id), ["b", "a"])
  }

  func testAMemberLimitedToSomeSitesReadsTheLibraryThroughTheirTokens() {
    XCTAssertNil(OrgAccess.libraryScope(doc("u", ["role": "owner"])))
    XCTAssertNil(OrgAccess.libraryScope(doc("u", ["role": "editor"])))
    XCTAssertEqual(
      OrgAccess.libraryScope(doc("u", ["role": "editor", "hostAccess": ["h1": "editor"]])), ["org", "host:h1"])
    XCTAssertEqual(
      OrgAccess.libraryScope(doc("u", ["role": "viewer", "allHosts": false, "scopeTokens": ["org", "host:x"]])),
      ["org", "host:x"])
  }
}

/// A reader with nothing in it, for contexts the tests build.
final class NullReader: FirestoreReader, @unchecked Sendable {
  func listen(_ query: FirestoreQuery, _ onChange: @escaping @MainActor (Result<[FirestoreDocument], Error>) -> Void)
    -> FirestoreListening
  { NoListener() }
  func listenDocument(
    _ path: [String], _ onChange: @escaping @MainActor (Result<FirestoreDocument?, Error>) -> Void
  ) -> FirestoreListening { NoListener() }
  func setDocument(_ path: [String], _ fields: [String: Any], merge: Bool) async throws {}
  func deleteDocument(_ path: [String]) async throws {}
}
