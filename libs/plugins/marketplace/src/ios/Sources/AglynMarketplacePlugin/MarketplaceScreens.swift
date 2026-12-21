// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynUI
import Observation
import SwiftUI

/// Installing asks the workspace's key and, on the site in hand, the site's (`marketplace-site-permissions.ts`), as the routes do.
@MainActor private func canInstall(_ context: NativePluginContext) -> Bool {
  context.can(installPluginsKey) && context.can(siteInstallKey)
}

/// The marketplace's sections, as the console's hub tabs them.
struct SectionTabs: View {
  let context: NativePluginContext
  let current: String

  var body: some View {
    Picker("Section", selection: Binding(get: { current }, set: { if $0 != current { context.navigate($0) } })) {
      Text("Browse all").tag(marketplaceBrowseScreen)
      Text("Installed").tag(marketplaceInstalledScreen)
      Text("Licenses").tag(marketplaceLicencesScreen)
      Text("Publish").tag(marketplacePublishScreen)
      Text("Selling").tag(marketplaceSellScreen)
    }
    .pickerStyle(.segmented)
    .labelsHidden()
    .accessibilityIdentifier("marketplace-sections")
  }
}

// MARK: Browse

/// Browse: the listings the workspace may see, by category, search and order, the picked one beside the list on wide
/// windows with its details, versions, reviews and install.
struct BrowseScreen: View {
  let context: NativePluginContext
  var initialListingID: String?
  /// A publisher's page (AGL-4305): their card in place of the sections, and only what they have shared.
  var publisher: PublisherProfile? = nil

  @State private var list = LiveQueryList(pageSize: browsePageSize) { ListingRow($0) }
  /// The marketplace home's two shelves (AGL-3945): the newest and the most installed.
  @State private var newest = LiveQueryList(pageSize: 8) { ListingRow($0) }
  @State private var popular = LiveQueryList(pageSize: 8) { ListingRow($0) }
  @State private var search = ""
  @State private var category: String?
  @State private var sort = BrowseSort.newest
  @State private var selection: String?
  @State private var pushed: String?
  #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
  #endif

  private var isWide: Bool {
    #if os(iOS)
      sizeClass == .regular
    #else
      true
    #endif
  }

  var body: some View {
    WideLayoutReader { wide in
      if wide {
        // The sections span the window over both columns, so the browse list keeps its column to itself.
        VStack(spacing: 0) {
          if let publisher {
            PublisherCard(context: context, profile: publisher).aglynContentEdges().padding(.vertical, AglynSpace.one)
          } else {
            SectionTabs(context: context, current: marketplaceBrowseScreen)
              .frame(maxWidth: 640, alignment: .leading)
              .aglynContentEdges().padding(.vertical, AglynSpace.one)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
          Divider()
          AglynListDetailColumns(listWidth: 400, showsDetail: !(list.ready && list.rows.isEmpty)) {
            shelf(selectable: true)
          } detail: {
            if let selection {
              ListingDetail(context: context, listingID: selection).id(selection)
            } else {
              AglynSelectionPlaceholder("No listing selected", systemImage: "storefront")
            }
          }
        }
        .aglynListColumn()
      } else {
        shelf(selectable: false)
      }
    }
    .navigationTitle(publisher?.title ?? "Marketplace")
    .aglynScreenTitle(publisher?.title ?? "Marketplace")
    .aglynPushDestination(item: $pushed) { id in ListingDetail(context: context, listingID: id).navigationTitle("Listing") }
    .aglynSearchable(text: $search, prompt: "Search the marketplace")
    .task(id: "\(search)|\(category ?? "")|\(sort.rawValue)|\(context.orgID ?? "")|\(publisher?.id ?? "-")") {
      // The search waits for a pause in the typing, as the console's does.
      if !search.isEmpty { try? await Task.sleep(nanoseconds: 300_000_000) }
      if Task.isCancelled { return }
      let orgID = context.orgID
      let (category, search, sort, publisherID) = (category, search, sort, publisher?.id)
      list.show(context.firestore) { limit in
        browseQuery(viewerOrgID: orgID, category: category, search: search, sort: sort, publisherID: publisherID, limit: limit)
      }
    }
    .task {
      if let initialListingID {
        selection = initialListingID
        if !isWide { pushed = initialListingID }
      }
    }
    .task(id: context.orgID) {
      // A publisher's page is their grid alone, with no home shelves.
      if publisher != nil { return }
      let orgID = context.orgID
      newest.show(context.firestore) { browseQuery(viewerOrgID: orgID, category: nil, search: "", sort: .newest, limit: $0) }
      popular.show(context.firestore) { browseQuery(viewerOrgID: orgID, category: nil, search: "", sort: .installed, limit: $0) }
    }
    .onDisappear {
      list.stop()
      newest.stop()
      popular.stop()
    }
  }

  @ViewBuilder
  private func shelf(selectable: Bool) -> some View {
    VStack(spacing: 0) {
      if !selectable {
        if let publisher {
          PublisherCard(context: context, profile: publisher).aglynContentEdges().padding(.vertical, AglynSpace.one)
        } else {
          SectionTabs(context: context, current: marketplaceBrowseScreen)
            .aglynContentEdges().padding(.vertical, AglynSpace.one)
        }
      }
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: AglynSpace.one) {
          AglynChoiceChip("All", selected: category == nil) { category = nil }
          ForEach(ContractValues.shared.listingCategories, id: \.self) { name in
            AglynChoiceChip(name.prefix(1).uppercased() + name.dropFirst(), selected: category == name) { category = name }
          }
          Menu {
            Picker("Order", selection: $sort) {
              ForEach(BrowseSort.allCases) { Text($0.label).tag($0) }
            }
          } label: {
            Label(sort.label, systemImage: "arrow.up.arrow.down")
          }
          .fixedSize()
          .help("Order the listings")
          .accessibilityIdentifier("marketplace-sort")
        }
        .aglynContentEdges()
        .padding(.vertical, AglynSpace.one)
      }
      // The home: New and Popular as preview cards, while nothing is searched or picked.
      if publisher == nil && search.isEmpty && category == nil && (!newest.rows.isEmpty || !popular.rows.isEmpty) {
        VStack(alignment: .leading, spacing: AglynSpace.one) {
          shelfRow("New", newest.rows)
          shelfRow("Popular", popular.rows)
          Text("All listings").font(AglynFont.headline).aglynContentEdges().padding(.top, AglynSpace.one)
        }
        .accessibilityIdentifier("marketplace-home")
      }
      content(selectable: selectable)
    }
    .aglynListColumn()
    .background(AglynGround())
  }

  @ViewBuilder
  private func shelfRow(_ title: String, _ rows: [ListingRow]) -> some View {
    if !rows.isEmpty {
      VStack(alignment: .leading, spacing: 6) {
        Text(title).font(AglynFont.headline).aglynContentEdges()
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: AglynSpace.oneAndHalf) {
            ForEach(rows) { row in
              ListingCard(row: row) {
                if isWide { selection = row.id } else { pushed = row.id }
              }
            }
          }
          .aglynContentEdges()
        }
      }
    }
  }

  @ViewBuilder
  private func content(selectable: Bool) -> some View {
    if !list.ready {
      List { SkeletonRows(count: 6) }.aglynListBackground()
    } else if let failure = list.failure {
      AglynEmptyState("Could not load the marketplace", systemImage: "exclamationmark.triangle", message: failure)
    } else if list.rows.isEmpty {
      AglynEmptyState("Nothing matches", systemImage: "storefront", message: "Try another search or category.")
    } else if selectable {
      List { rows(selectable: true) }
        .sensoryFeedback(.selection, trigger: selection)
        .aglynSelectableListStyle().aglynSelectionKeys(list.rows.map(\.id), selection: $selection)
        .accessibilityIdentifier("listings")
    } else {
      List { rows(selectable: false) }
        .aglynListBackground()
        .accessibilityIdentifier("listings")
    }
  }

  @ViewBuilder
  private func rows(selectable: Bool) -> some View {
    ForEach(list.rows) { row in
      Group {
        if selectable {
          ListingListRow(row: row).aglynSelectableRow(row.id, selection: $selection)
        } else {
          Button { pushed = row.id } label: {
            HStack {
              ListingListRow(row: row)
              Image(systemName: "chevron.right").font(AglynFont.caption.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
            }
          }
          .buttonStyle(.aglynRow)
        }
      }
      .aglynListRow()
      .accessibilityIdentifier("listing-\(row.id)")
    }
    if list.hasMore { AglynLoadMoreRow("Show more listings") { list.loadMore() } }
  }
}

/// A listing as a preview card on the marketplace home: its picture, name, type, rating and price, and Get or Buy,
/// which opens the listing where it installs.
private struct ListingCard: View {
  let row: ListingRow
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      VStack(alignment: .leading, spacing: 6) {
        AglynRemoteImage(row.imageURL.flatMap(URL.init(string:)), systemImage: row.artifactType == "plugin" ? "puzzlepiece.extension" : "square.grid.2x2")
          .frame(width: 180, height: 104)
          .clipShape(RoundedRectangle(cornerRadius: AglynRadius.card, style: .continuous))
        Text(row.name).font(AglynFont.strongSubheadline).lineLimit(1)
        Text([artifactLabel(row.artifactType), ratingLabel(row)].joined(separator: " · ")).font(AglynFont.caption)
          .foregroundStyle(.secondary).lineLimit(1)
        HStack {
          StatusChip(priceLabel(row.priceUSD), tone: row.paid ? .info : .success)
          Spacer()
          if let action = listingCardAction(paid: row.paid) {
            Text(action).font(AglynFont.button).foregroundStyle(AglynColor.tint)
          }
        }
      }
      .frame(width: 180, alignment: .leading)
      .padding(10)
      .aglynCardSurface()
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("listing-card-\(row.id)")
  }
}

private struct ListingListRow: View {
  let row: ListingRow

  var body: some View {
    AglynRow(
      row.name,
      subtitle: [artifactLabel(row.artifactType), row.category, ratingLabel(row), "\(row.installCount) installs"].compactMap { $0 }.joined(separator: " · "),
      systemImage: row.artifactType == "plugin" ? "puzzlepiece.extension" : "square.grid.2x2"
    ) {
      StatusChip(priceLabel(row.priceUSD), tone: row.paid ? .info : .success)
    }
  }
}

// MARK: A listing

/// One listing on its own, as a link to `/{org}/marketplace/{listingId}` opens it.
struct ListingScreen: View {
  let context: NativePluginContext
  let listingID: String

  var body: some View { ListingDetail(context: context, listingID: listingID) }
}

private enum ListingSheet: Identifiable {
  case install(InstallTarget?)
  case uninstall(InstallTarget)
  case review
  case report
  /// Reporting someone else's review: its reviewer's uid and name.
  case reportReview(uid: String, name: String)
  /// The update review of a copied listing (AGL-1018), before anything is written.
  case updateReview

  var id: String {
    switch self {
    case .install(let scope): "install-\(scope?.rawValue ?? "")"
    case .uninstall(let scope): "uninstall-\(scope.rawValue)"
    case .review: "review"
    case .report: "report"
    case .reportReview(let uid, _): "report-review-\(uid)"
    case .updateReview: "update-review"
    }
  }
}

private struct ListingDetail: View {
  let context: NativePluginContext
  let listingID: String
  @State private var listing = ObservedDocument()
  @State private var hostPin = ObservedDocument()
  @State private var orgPin = ObservedDocument()
  /// This site's copy of a component or layout listing (`hosts/{h}/components` stamped with the listing), and the site itself
  /// for a theme, whose copy is the site's own theme (AGL-1020).
  @State private var copies = LiveQuery()
  @State private var site = ObservedDocument()
  @State private var runner = PluginActionRunner()
  @State private var sheet: ListingSheet?
  @State private var editing: SellerListing?
  @State private var editRunner = ActionRunner()

  /// Listings are the workspace's (`profileId` is the org id), so the owner is a workspace comparison, as the console's is.
  private var owned: SellerListing? {
    guard let doc = listing.document, let orgID = context.orgID, doc.string("profileId") == orgID else { return nil }
    return SellerListing(doc)
  }

  var body: some View {
    Group {
      if !listing.ready {
        List { SkeletonRows(count: 6) }.aglynListBackground()
      } else if listing.failed {
        AglynEmptyState("Could not load this listing", systemImage: "exclamationmark.triangle", message: "Check the connection and try again.")
      } else if let doc = listing.document.map(ListingRow.init), !doc.deleted, !doc.workspaceLocked {
        ListingBody(
          context: context, listing: doc, document: listing.document?.data, hostPin: hostPin.document, orgPin: orgPin.document,
          pinsPhase: pinsPhase(doc), copy: copyState(doc), runner: runner
        ) { sheet = $0 }
      } else {
        AglynEmptyState("This listing does not exist", systemImage: "storefront", message: "It may have been removed.")
      }
    }
    .sheet(item: $sheet) { sheet in
      if let doc = listing.document.map(ListingRow.init) {
        ListingSheets(
          context: context, listing: doc, sheet: sheet, state: installState(doc), runner: runner, reopen: { self.sheet = $0 }
        ) { self.sheet = nil }
      }
    }
    .sheet(item: $editing) { listing in
      if let orgID = context.orgID {
        EditListingSheet(context: context, listing: listing, runner: editRunner, api: SellerAPI(api: context.api, orgID: orgID)) { editing = nil }
      }
    }
    .aglynScreenToolbar(id: "listing") {
      // The owner's actions on the listing itself: a plugin ships a new version from here, and any listing is edited here.
      if let owned {
        if owned.isPlugin {
          Button {
            context.navigate("marketplace.publishPlugin", ["listing": owned.id])
          } label: {
            Label("Publish new version", systemImage: "square.and.arrow.up")
          }
          .disabled(!context.can(publishKey))
          .help(context.can(publishKey) ? "" : context.refusal(publishKey))
          .accessibilityIdentifier("listing-publish-version")
        }
        Button {
          editRunner.clear()
          editing = owned
        } label: {
          Label("Edit listing", systemImage: "pencil")
        }
        .disabled(!context.can(manageListingsKey))
        .help(context.can(manageListingsKey) ? "" : context.refusal(manageListingsKey))
        .accessibilityIdentifier("listing-edit")
      }
    }
    .task(id: "\(listingID)-\(context.hostID ?? "")-\(context.orgID ?? "")") {
      listing.start(context.firestore, [listingsCollection, listingID])
      if let hostID = context.hostID {
        hostPin.start(context.firestore, ["hosts", hostID, "installs", listingID])
        site.start(context.firestore, ["hosts", hostID])
        await copies.bind(
          context.firestore,
          FirestoreQuery(["hosts", hostID, "components"], equals: [("marketplace.listingId", listingID)], limit: 10))
      }
      if let orgID = context.orgID { orgPin.start(context.firestore, ["orgs", orgID, "installs", listingID]) }
    }
    .onDisappear {
      listing.stop()
      site.stop()
      hostPin.stop()
      orgPin.stop()
    }
  }

  /// Whether the Install card may state anything yet (AGL-4047): "Install" rests on ABSENT pins, so it waits for the
  /// workspace pin's and this site's pin's server answers, and a pin that could not be read is said as a failure.
  private func pinsPhase(_ listing: ListingRow) -> String {
    guard listing.artifactType == "plugin" else { return "ready" }
    let sitePins: String
    if context.hostID == nil {
      sitePins = "answered"
    } else if hostPin.failed {
      sitePins = "failed"
    } else {
      sitePins = hostPin.document == nil && (!hostPin.ready || hostPin.fromCache) ? "loading" : "answered"
    }
    return installPictureReadPhase(orgPinPending: false, orgPin: context.orgID == nil ? nil : InstallPinRead(orgPin), sitePins: sitePins)
  }

  /// A copied listing's install on this site, as the console's listing page reads it: the component or layout copy stamped
  /// with the listing, or the site's theme when the site runs this listing's theme. Nil for anything else, or none.
  private func copyState(_ listing: ListingRow) -> (state: String, installed: String?)? {
    let installed: [String: Any]?
    switch listing.artifactType {
    case "component", "layout":
      guard case .ready(let docs) = copies.state else { return nil }
      installed = docs.first { $0.data["deletedAt"] == nil || $0.data["deletedAt"] is NSNull }?.data
    case "theme":
      let stamp = site.document?.data["themeInstalledFrom"] as? [String: Any]
      installed = stamp?["listingId"] as? String == listing.id ? ["installedFrom": stamp ?? [:]] : nil
    default:
      return nil
    }
    guard let installed else { return nil }
    return copyUpdateState(installed: installed, latestVersion: listing.latestVersion, artifactType: listing.artifactType)
  }

  private func installState(_ listing: ListingRow) -> PluginInstallState {
    func version(_ doc: FirestoreDocument?) -> String? {
      guard let value = doc?.data["version"] else { return nil }
      if let text = value as? String { return text }
      return (value as? NSNumber).map { jsNumberString($0.doubleValue) }
    }
    return resolvePluginInstallState(
      latestVersion: listing.offeredVersion, hostPinVersion: version(hostPin.document), hostPinned: hostPin.document != nil,
      orgPinVersion: version(orgPin.document), orgPinned: orgPin.document != nil)
  }
}

private struct ListingBody: View {
  let context: NativePluginContext
  let listing: ListingRow
  /// The listing document's fields, which the publisher's Verified card reads.
  let document: [String: Any]?
  let hostPin: FirestoreDocument?
  let orgPin: FirestoreDocument?
  /// "loading", "error" or "ready": whether the pins have answered (AGL-4047).
  let pinsPhase: String
  /// This site's copy of a component, layout or theme listing, and how it stands against the listing (AGL-1018).
  var copy: (state: String, installed: String?)? = nil
  let runner: PluginActionRunner
  let open: (ListingSheet) -> Void
  @State private var versions: [ListingVersion]?
  @State private var reviews = LiveQuery()
  @State private var publisher = ObservedDocument()
  /// The publisher's OAuth app for each connection the plugin declares (AGL-4196), read for the listing's own workspace only.
  @State private var credentials = ListingConnectionCredentialsModel()
  /// The person's own live purchases, every workspace: what decides Buy (AGL-2331, AGL-4049).
  @State private var purchases = LiveQuery()
  /// The person's own member document in the publishing workspace: a member of it is refused by the sale (AGL-3365).
  @State private var publisherMembership = ObservedDocument()
  /// Paying for this listing, in place under Buy (AGL-4049).
  @State private var pay: MarketplacePay?
  /// How the last purchase ended.
  @State private var payNotice: (text: String, tone: AglynTone)?
  @Environment(\.webAuthenticationSession) private var webAuthentication

  private var state: PluginInstallState {
    func version(_ doc: FirestoreDocument?) -> String? {
      guard let value = doc?.data["version"] else { return nil }
      if let text = value as? String { return text }
      return (value as? NSNumber).map { jsNumberString($0.doubleValue) }
    }
    return resolvePluginInstallState(
      latestVersion: listing.offeredVersion, hostPinVersion: version(hostPin), hostPinned: hostPin != nil, orgPinVersion: version(orgPin), orgPinned: orgPin != nil)
  }

  private var api: MarketplaceAPI { MarketplaceAPI(api: context.api) }
  private var credentialsAPI: PluginConnectionCredentialsAPI { PluginConnectionCredentialsAPI(api: context.api, listingID: listing.id) }
  private var plugin: Bool { listing.artifactType == "plugin" }
  private var mine: Bool { listing.profileID != nil && listing.profileID == context.orgID }
  private var installable: Bool { canInstall(context) && context.hostID != nil }
  private var handle: String? { publisher.document.flatMap { $0.string("handle") ?? $0.string("displayName") } }
  private var purchaseRows: [LicenceRow] { purchases.state.value?.map(LicenceRow.init) ?? [] }
  private var purchased: Bool { hasOrgLicence(purchaseRows, listingID: listing.id, orgID: context.orgID, uid: context.uid) }
  private var heldElsewhere: Bool { licensedElsewhere(purchaseRows, listingID: listing.id, orgID: context.orgID, uid: context.uid) }
  /// Whether Buy stands where Install would (`mustBuy`); it waits for the purchases to answer, so it never flashes.
  private func buying(_ state: PluginInstallState) -> Bool {
    purchases.state.value != nil
      && mustBuy(priceUSD: listing.priceUSD, purchased: purchased, ownWorkspace: mine, installed: state.installedVersion != nil)
  }
  private var buyBlocked: Bool { publisherMembership.document != nil && !mine }
  private var canBuy: Bool { context.orgID != nil && context.can(buyPermissionKey(listing.artifactType)) }

  var body: some View {
    let state = state
    let targets = installTargets(listing.artifactType)
    let offered = listing.offeredVersion
    List {
      if let error = runner.error { Section { AglynNotice(error, tone: .error) } }
      if let notice = runner.notice { Section { AglynNotice(notice, tone: .success) { runner.clear() } } }
      if let payNotice {
        Section { AglynNotice(payNotice.text, tone: payNotice.tone) { self.payNotice = nil }.accessibilityIdentifier("marketplace-pay-outcome") }
      }
      Section {
        HStack(spacing: AglynSpace.two) {
          AglynRemoteImage(
            mediaPreviewURL(listing.imageURL, origin: context.api.origin, hostID: nil, width: 160),
            systemImage: plugin ? "puzzlepiece.extension" : "square.grid.2x2")
            .frame(width: 64, height: 64)
            .clipShape(RoundedRectangle(cornerRadius: AglynRadius.control, style: .continuous))
            .accessibilityHidden(true)
          VStack(alignment: .leading, spacing: 2) {
            Text(listing.name).font(AglynFont.title).accessibilityAddTraits(.isHeader)
            Text([artifactLabel(listing.artifactType), handle.map { "@\($0)" }, offered.map { "v\($0)" }].compactMap { $0 }.joined(separator: " · "))
              .font(AglynFont.caption).foregroundStyle(.secondary)
          }
          Spacer()
          Menu {
            Button { open(.review) } label: { Label("Rate and review", systemImage: "star") }.disabled(mine)
            Button { open(.report) } label: { Label("Report this listing", systemImage: "exclamationmark.triangle") }
          } label: {
            Image(systemName: "ellipsis.circle").accessibilityLabel("More")
          }
        }
        FlowChips(chips: chips(state))
        // You own one, just not here (AGL-2331): said before the money moves, so a second charge never reads as a double one.
        if buying(state), heldElsewhere {
          AglynNotice("You already own this in another workspace. A license covers one organization, so this one needs its own.", tone: .info)
        }
        // The lookup ran short: "not purchased" is an absence from a window, so a window that stopped early says so.
        if buying(state), purchaseRows.count >= purchaseLookupCeiling {
          AglynNotice(
            "Checked against the first \(purchaseLookupCeiling) of your purchases, ordered by id; you have more. If you already own or installed this, it may not be reflected here — check your receipts before buying again.",
            tone: .warning)
        }
        if pinsPhase == "loading" {
          HStack(spacing: AglynSpace.one) {
            ProgressView().controlSize(.small)
            Text("Loading where it is installed…").font(AglynFont.caption).foregroundStyle(.secondary)
          }
          .accessibilityIdentifier("listing-pins-loading")
        } else if pinsPhase == "error" {
          AglynNotice("Could not load where this plugin is installed. Go back and open it again.", tone: .warning)
        } else {
          actions(state, targets, offered)
        }
        if plugin, offered == nil { AglynNotice("No reviewed version yet: it can be installed once one passes review.", tone: .warning) }
        if !installable { AglynNotice(
            canInstall(context)
              ? "Open one of your sites to install this."
              : context.refusal(context.can(installPluginsKey) ? siteInstallKey : installPluginsKey),
            tone: .neutral) }
      }
      Section {
        HStack(spacing: AglynSpace.one) {
          AglynFigureTile(
            "Rating", value: listing.ratingCount > 0 && listing.ratingAverage != nil ? jsNumberString(listing.ratingAverage!) + " ★" : "—",
            caption: listing.ratingCount > 0 ? "\(listing.ratingCount) ratings" : "Not yet rated")
          AglynFigureTile("Installs", value: "\(listing.activeInstalls ?? listing.installCount)", caption: "\(listing.installCount) all time")
        }
      }
      if mine, plugin, let document {
        ListingVerificationSection(context: context, listingID: listing.id, listing: document)
      }
      if mine, plugin {
        ListingConnectionCredentialsSections(context: context, model: credentials, api: credentialsAPI)
      }
      // The listing's Publisher card: their name, linked to their page (AGL-869), and their handle.
      if let profileID = listing.profileID {
        let profile = publisher.document.map { PublisherProfile(id: $0.id, data: $0.data) }
        Section("Publisher") {
          Button {
            context.navigate(marketplacePublisherScreen, ["publisher": profile?.handle ?? profileID])
          } label: {
            AglynRow(profile?.displayName ?? profile?.handle.map { "@\($0)" } ?? "…", subtitle: profile?.handle.map { "@\($0)" }, systemImage: "person.crop.square")
          }
          .buttonStyle(.aglynRow)
          .accessibilityIdentifier("listing-publisher")
        }
      }
      if !listing.description.isEmpty { Section("About") { Text(listing.description) } }
      if let readme = listing.readme { Section("Read me") { Text(String(readme.prefix(4000))).font(AglynFont.body) } }
      Section("Versions") {
        if let versions {
          if versions.isEmpty { Text("No published versions yet.").foregroundStyle(.secondary) }
          ForEach(versions) { version in
            AglynRow(
              "v\(version.version)",
              subtitle: [
                version.publishedAtMs.map { "Published " + relativeTime(Date(timeIntervalSince1970: $0 / 1000)) }, version.activeInstalls.map { "\($0) active" },
                version.changelog,
              ].compactMap { $0 }.joined(separator: " · "), systemImage: "clock.arrow.circlepath")
          }
        } else {
          SkeletonRows(count: 2)
        }
      }
      Section {
        reviewRows
      } header: {
        HStack {
          Text("Reviews")
          Spacer()
          if !mine { Button("Write a review") { open(.review) }.textCase(nil) }
        }
      }
      Section("Details") {
        AglynDetailRow("License", value: listing.license)
        AglynDetailRow("Homepage", value: listing.homepageURL)
        AglynDetailRow("Source", value: listing.repositoryURL)
        AglynDetailRow("Listing id", value: listing.id)
      }
    }
    .aglynListBackground()
    .accessibilityIdentifier("listing-detail")
    .task(id: listing.id) {
      if mine, plugin { await credentials.load(credentialsAPI) }
      versions = await api.versions(listingID: listing.id)
      await reviews.bind(
        context.firestore, FirestoreQuery([listingsCollection, listing.id, "reviews"], order: [.init("__name__")], limit: 100))
    }
    .task(id: listing.profileID) {
      if let profileID = listing.profileID { publisher.start(context.firestore, ["publisherProfiles", profileID]) }
      // Their OWN member document, which the rules let anyone read of themselves: it says nothing of the publisher's roster.
      if let profileID = listing.profileID, !mine, listing.paid, !context.uid.isEmpty {
        publisherMembership.start(context.firestore, ["orgs", profileID, "members", context.uid])
      }
    }
    .task(id: context.uid) {
      if !context.uid.isEmpty, listing.paid, !mine { purchases.start(context.firestore, listingPurchasesQuery(uid: context.uid)) }
    }
    .onDisappear {
      purchases.stop()
      publisherMembership.stop()
    }
  }

  /// Opens payment for this listing under its Buy button; the outcome is said where the page says its notices.
  private func startBuying() {
    guard let orgID = context.orgID else { return }
    payNotice = nil
    let model = pay ?? MarketplacePay(api: MarketplacePayAPI(api: context.api, orgID: orgID, hostID: context.hostID))
    let session = webAuthentication
    model.openPage = { url in await session.openHostedPage(url) }
    let name = listing.name
    let firestore = context.firestore
    let uid = context.uid
    let purchases = purchases
    model.onFinish = { outcome in
      if let notice = payOutcomeNotice(outcome, name: name) {
        payNotice = (notice.text, notice.tone.aglynTone)
      }
      // The licence is read again once a purchase ends, rather than waiting on the open listener: on the iPad simulator
      // the listener did not deliver the new purchase until the page was opened again.
      if outcome == .paid || outcome == .owned { purchases.start(firestore, listingPurchasesQuery(uid: uid)) }
    }
    pay = model
    Task { await model.buy(listingID: listing.id, name: name) }
  }

  private func chips(_ state: PluginInstallState) -> [(String, AglynTone)] {
    var chips: [(String, AglynTone)] = [(priceLabel(listing.priceUSD), listing.paid ? .info : .success)]
    if listing.verified { chips.append(("Verified publisher", .success)) }
    if listing.reviewed { chips.append(("Reviewed", .success)) }
    if listing.visibility == "private" { chips.append(("Private", .neutral)) }
    for name in listing.categories.isEmpty ? [listing.category].compactMap({ $0 }) : listing.categories { chips.append((name, .neutral)) }
    if let installed = state.installedVersion {
      chips.append(("Installed (v\(installed))" + (state.scope == .org ? " · Org-wide" : ""), .success))
      if state.shadowed { chips.append(("Org-wide (shadowed)", .warning)) }
    }
    return chips
  }

  @ViewBuilder
  private func actions(_ state: PluginInstallState, _ targets: [InstallTarget], _ offered: String?) -> some View {
    if plugin, state.installedVersion != nil {
      if state.updateAvailable, let offered {
        Button("Update to v\(offered)") { open(.install(state.scope)) }
          .buttonStyle(.aglynProminent).disabled(!installable || runner.busy).accessibilityIdentifier("listing-update")
      }
      Button(state.scope == .org ? "Remove from the workspace" : "Remove from this site", role: .destructive) { open(.uninstall(state.scope ?? .host)) }
        .disabled(!installable || runner.busy).accessibilityIdentifier("listing-uninstall")
    } else if buying(state), !StoreBilling.buying {
      // A store build takes no payment to Aglyn (the owner's decision of 2026-11-19): a paid listing says it is paid (its
      // chip) and shows the store line where Buy would be.
      AglynStoreBillingLine()
    } else if buying(state) {
      Button {
        startBuying()
      } label: {
        Label(buyLabel(priceUSD: listing.priceUSD, licensedElsewhere: heldElsewhere), systemImage: "bag")
      }
      .buttonStyle(.aglynProminent)
      .disabled(!canBuy || buyBlocked || runner.busy || pay?.open == true || pay?.busy == true)
      .help(canBuy ? "" : context.refusal(buyPermissionKey(listing.artifactType)))
      .accessibilityIdentifier("listing-buy")
      if buyBlocked {
        AglynNotice(publisherMemberBuyReason(publisher.document?.string("displayName") ?? handle), tone: .neutral)
      } else if !canBuy {
        AglynNotice(context.orgID == nil ? "Open one of your workspaces to buy this." : context.refusal(buyPermissionKey(listing.artifactType)), tone: .neutral)
      }
      if let pay { MarketplacePayPanel(context: context, pay: pay) }
    } else if let copy {
      // A copy the site may have edited is never re-installed over: pressing this reviews the update and writes nothing.
      Button(copyInstallLabel(state: copy.state, installedVersion: copy.installed, offeredVersion: offered)) { open(.updateReview) }
        .buttonStyle(.aglynProminent)
        .disabled(!installable || runner.busy || copy.state == "current")
        .accessibilityIdentifier("listing-update-review")
    } else {
      Button {
        open(.install(targets.contains(.host) ? .host : targets.first))
      } label: {
        Label(targets.contains(.host) ? "Install on this site" : "Install", systemImage: "arrow.down.circle")
      }
      .buttonStyle(.aglynProminent)
      .disabled(!installable || runner.busy || (plugin && offered == nil))
      .accessibilityIdentifier("listing-install")
      if targets.contains(.org), targets.contains(.host) {
        Button("Install for every site") { open(.install(.org)) }.disabled(!installable || runner.busy || offered == nil)
      }
    }
  }

  @ViewBuilder
  private var reviewRows: some View {
    switch reviews.state {
    case .loading: SkeletonRows(count: 2)
    case .failed: Text("Reviews could not be loaded.").foregroundStyle(.secondary)
    case .ready(let docs):
      let rows = docs.compactMap(ReviewRow.init).sorted { ($0.updatedAtMs ?? 0) > ($1.updatedAtMs ?? 0) }
      if rows.isEmpty { Text("No reviews yet.").foregroundStyle(.secondary) }
      ForEach(rows) { review in
        AglynRow(
          review.name + (review.rating.map { " · " + String(repeating: "★", count: min(max($0, 0), 5)) } ?? ""),
          subtitle: [review.comment, review.verifiedInstaller ? "Verified installer" : nil, review.updatedAtMs.map { relativeTime(Date(timeIntervalSince1970: $0 / 1000)) }]
            .compactMap { $0 }.joined(separator: " · "),
          systemImage: "person"
        ) {
          if review.uid == context.uid {
            Button("Delete") { runner.run(success: "Your review was removed.") { try await api.deleteReview(listingID: listing.id) } }.buttonStyle(.borderless)
          } else {
            // Not on your own review: the queue is for what someone else wrote.
            Button("Report") { open(.reportReview(uid: review.uid, name: review.name)) }
              .buttonStyle(.borderless)
              .accessibilityIdentifier("review-report-\(review.uid)")
          }
        }
      }
    }
  }
}

/// A wrapping row of status chips.
private struct FlowChips: View {
  let chips: [(String, AglynTone)]

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack { ForEach(Array(chips.enumerated()), id: \.offset) { _, chip in StatusChip(chip.0, tone: chip.1) } }
    }
  }
}

private struct ListingSheets: View {
  let context: NativePluginContext
  let listing: ListingRow
  let sheet: ListingSheet
  let state: PluginInstallState
  let runner: PluginActionRunner
  /// Opens another sheet in this one's place: the update review, when the install route refuses an edited copy.
  var reopen: (ListingSheet) -> Void = { _ in }
  let close: () -> Void
  @State private var rating = 0
  @State private var comment = ""
  @State private var reason = ""
  /// "Install to" (AGL-4047): a workspace plugin install runs on every site, or on every site but some.
  @State private var installTo: ScopeSharingChoice? = .all

  private var api: MarketplaceAPI { MarketplaceAPI(api: context.api) }

  private func choosing(_ scope: InstallTarget?) -> Bool {
    scope == .org && listing.artifactType == "plugin" && !state.updateAvailable
  }
  private var exceptHostIDs: [String] {
    if case .allExcept(let ids) = installTo { return ids }
    return []
  }
  private var installToProblem: String? {
    if case .allExcept(let ids) = installTo, ids.isEmpty { return "Choose at least one site to leave out, or choose All sites." }
    return nil
  }

  var body: some View {
    switch sheet {
    case .install(let scope):
      AglynActionSheet(
        state.updateAvailable ? "Update \(listing.name)?" : (scope == .org ? "Install \(listing.name) for every site?" : "Install \(listing.name)?"),
        message: installBody(scope), confirmLabel: state.updateAvailable ? "Update" : "Install",
        confirmEnabled: !choosing(scope) || installToProblem == nil, busy: runner.busy, error: runner.error,
        onCancel: { runner.error = nil; close() },
        onConfirm: {
          guard let hostID = context.hostID else { return }
          let except = choosing(scope) ? exceptHostIDs : []
          runner.run {
            do {
              let outcome = try await api.install(listing, hostID: hostID, scope: scope, exceptHostIDs: except)
              runner.notice = outcome.message + (outcome.warning.map { " \($0)" } ?? "")
              close()
            } catch let error as ConsoleAPIError where error.body?["diverged"]?.boolValue == true {
              // The site's copy was edited: hand it to the review rather than re-installing over it (AGL-1034).
              reopen(.updateReview)
            }
          }
        }
      ) {
        if choosing(scope) {
          SiteSharingField(
            "Install to", value: $installTo, sites: context.sites.map { SharingSite(id: $0.id, name: $0.name) }, sitesReady: true,
            modes: [.all, .allExcept], problem: installToProblem,
            modeDetails: [
              .all: "Every site, including sites you add later.",
              .allExcept: "Every site but the ones you leave out, including sites you add later.",
            ]
          )
          .accessibilityIdentifier("listing-install-to")
          if case .allExcept = installTo {
            Text(
              "Each site you leave out has the plugin switched off, with the same switch as its own Admin › Plugins page. Leaving a site out takes “\(orgPermissionLabel(ContractValues.shared.orgRoleGrants, key: "site.manage"))” there, and anyone holding it, which the site’s admins do by default, can turn the plugin back on for that site."
            )
            .font(AglynFont.caption).foregroundStyle(.secondary)
          }
        }
      }
    case .uninstall(let scope):
      AglynActionSheet(
        "Remove \(listing.name)?",
        message: scope == .org ? "It stops running on every site that uses the workspace's install." : "It stops running on this site.",
        confirmLabel: "Remove", destructive: true, busy: runner.busy, error: runner.error,
        onCancel: { runner.error = nil; close() },
        onConfirm: {
          guard let hostID = context.hostID else { return }
          runner.run(success: "Removed \"\(listing.name)\".", onDone: close) { try await api.uninstall(listingID: listing.id, hostID: hostID, scope: scope) }
        }
      ) { EmptyView() }
    case .updateReview:
      ArtifactUpdateSheet(context: context, listing: listing, runner: runner, installCopy: { reopen(.install(.host)) }, close: close)
    case .review:
      AglynActionSheet(
        "Review \(listing.name)", message: "A rating needs an installed copy; a comment alone does not.", confirmLabel: "Post",
        confirmEnabled: rating > 0 || !comment.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, busy: runner.busy, error: runner.error,
        onCancel: { runner.error = nil; close() },
        onConfirm: {
          runner.run(success: "Thanks — your review is posted.", onDone: close) {
            try await api.review(listingID: listing.id, rating: rating > 0 ? rating : nil, comment: comment)
          }
        }
      ) {
        Picker("Rating", selection: $rating) {
          Text("No rating").tag(0)
          ForEach(1...5, id: \.self) { Text(String(repeating: "★", count: $0)).tag($0) }
        }
        TextField("Comment", text: Binding(get: { comment }, set: { comment = String($0.prefix(2000)) }), axis: .vertical).lineLimit(3...8)
          .accessibilityIdentifier("review-comment")
      }
    case .report:
      reportSheet(label: listing.name, noun: "listing", reviewUID: nil)
    case .reportReview(let uid, let name):
      reportSheet(label: "this review by \(name)", noun: "review", reviewUID: uid)
    }
  }

  /// The console's report dialog, for a listing or a review.
  private func reportSheet(label: String, noun: String, reviewUID: String?) -> some View {
    AglynActionSheet(
      "Report \(label)",
      message: "Tell us what is wrong with this \(noun). A staff member reads every report. Reporting again updates your report rather than adding another one.",
      confirmLabel: "Send report", confirmEnabled: !reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, busy: runner.busy,
      error: runner.error,
      onCancel: { runner.error = nil; close() },
      onConfirm: {
        runner.run(success: "Thanks — staff will review this report", onDone: close) {
          try await api.report(listingID: listing.id, reason: reason, reviewUID: reviewUID)
        }
      }
    ) {
      TextField("Reason", text: Binding(get: { reason }, set: { reason = String($0.prefix(maxReportReasonLength)) }), axis: .vertical).lineLimit(3...8)
        .accessibilityIdentifier("report-reason")
    }
  }

  private func installBody(_ scope: InstallTarget?) -> String? {
    if listing.artifactType == "theme" { return "It replaces this site's theme. Setup → Theme has a way back." }
    if choosing(scope), !exceptHostIDs.isEmpty {
      let names = exceptHostIDs.map { id in context.sites.first { $0.id == id }?.name ?? id }
      return "This will be installed to every site except \(names.joined(separator: ", ")), including sites added later."
    }
    if scope == .org { return "Every site in the workspace gets it, except a site with its own install of it." }
    if listing.artifactType == "plugin" { return "It runs on this site's pages once installed." }
    return marketplaceLandingMessage(listing.artifactType, listing.name).map { "Once installed: \($0)" }
  }
}

// MARK: Installed

/// The plugins installed on the picked site and for the whole workspace, with update and remove.
struct InstalledScreen: View {
  let context: NativePluginContext
  @State private var sitePins = LiveQuery()
  @State private var orgPins = LiveQuery()
  @State private var runner = PluginActionRunner()
  @State private var removing: InstallPinRow?

  var body: some View {
    Group {
      if let hostID = context.hostID {
        content(hostID)
      } else {
        AglynEmptyState("Pick a site to see its plugins", systemImage: "puzzlepiece.extension")
      }
    }
    .navigationTitle("Installed")
    .aglynScreenTitle("Installed")
    .sheet(item: $removing) { pin in
      AglynActionSheet(
        "Remove \(pin.name)?",
        message: pin.scope == .org ? "It stops running on every site that uses the workspace's install." : "It stops running on this site.",
        confirmLabel: "Remove", destructive: true, busy: runner.busy, error: runner.error,
        onCancel: { runner.error = nil; removing = nil },
        onConfirm: {
          guard let hostID = context.hostID else { return }
          runner.run(success: "Removed \"\(pin.name)\".", onDone: { removing = nil }) {
            try await MarketplaceAPI(api: context.api).uninstall(listingID: pin.listingID, hostID: hostID, scope: pin.scope)
          }
        }
      ) { EmptyView() }
    }
  }

  @ViewBuilder
  private func content(_ hostID: String) -> some View {
    let site = sitePins.state.value.map { $0.map { InstallPinRow($0, scope: .host) } }
    let org = orgPins.state.value.map { $0.map { InstallPinRow($0, scope: .org) } }
    VStack(spacing: 0) {
      SectionTabs(context: context, current: marketplaceInstalledScreen).aglynContentEdges().padding(.vertical, AglynSpace.one)
      if removing == nil {
        if let notice = runner.notice { AglynNotice(notice, tone: .success) { runner.clear() }.aglynContentEdges() }
        if let error = runner.error { AglynNotice(error, tone: .error) { runner.clear() }.aglynContentEdges() }
      }
      if let site, let org {
        if site.isEmpty && org.isEmpty {
          AglynEmptyState("No plugins installed", systemImage: "puzzlepiece.extension", message: "Browse the marketplace to add one to this site or the whole workspace.")
        } else {
          let shadowed = Set(site.map(\.listingID))
          List {
            ForEach(site + org) { pin in
              Button { context.navigate(marketplaceListingScreen, ["listing": pin.listingID]) } label: {
                AglynRow(
                  pin.name,
                  subtitle: [
                    pin.version.map { "v\($0)" }, pin.scope == .org ? "Every site" : "This site",
                    pin.scope == .org && shadowed.contains(pin.listingID) ? "this site has its own install" : nil,
                  ].compactMap { $0 }.joined(separator: " · "), systemImage: "puzzlepiece.extension"
                ) {
                  Menu {
                    Button { context.navigate(marketplaceListingScreen, ["listing": pin.listingID]) } label: { Label("Details", systemImage: "info.circle") }
                    Button(role: .destructive) { removing = pin } label: { Label("Remove", systemImage: "trash") }
                      .disabled(!canInstall(context))
                  } label: {
                    Image(systemName: "ellipsis.circle").accessibilityLabel("More for \(pin.name)")
                  }
                }
              }
              .buttonStyle(.plain)
              .aglynListRow()
              .accessibilityIdentifier("pin-\(pin.listingID)")
            }
          }
          .aglynListBackground()
          .accessibilityIdentifier("installed-list")
        }
      } else {
        List { SkeletonRows(count: 4) }.aglynListBackground()
      }
    }
    .background(AglynGround())
    .task(id: "\(hostID)-\(context.orgID ?? "")") {
      sitePins.start(context.firestore, FirestoreQuery(["hosts", hostID, "installs"], limit: 50))
      if let orgID = context.orgID {
        orgPins.start(context.firestore, FirestoreQuery(["orgs", orgID, "installs"], limit: 50))
      }
    }
    .onDisappear {
      sitePins.stop()
      orgPins.stop()
    }
  }
}

// MARK: Licenses

/// The console's Licenses: what this workspace holds (who on the team bought each and what it cost before tax), and the
/// signed-in person's own receipts across every workspace they belong to, with the workspace each license landed in.
struct LicencesScreen: View {
  let context: NativePluginContext
  @State private var held = LiveQuery()
  @State private var mine = LiveQuery()
  @State private var licensedTo: String?
  @State private var listingNames: [String: String] = [:]
  @State private var orgNames: [String: String] = [:]

  var body: some View {
    Group {
      if let orgID = context.orgID {
        content(orgID)
      } else {
        AglynEmptyState("Pick a workspace to see its licenses", systemImage: "doc.text")
      }
    }
    .navigationTitle("Licenses")
    .aglynScreenTitle("Licenses")
  }

  private func name(_ licence: LicenceRow) -> String { listingNames[licence.listingID] ?? licence.listingID }

  private func row(_ licence: LicenceRow, detail: String) -> some View {
    Button { context.navigate(marketplaceListingScreen, ["listing": licence.listingID]) } label: {
      AglynRow(
        name(licence), subtitle: [detail, "Paid " + dollars(Double(licence.paidCents)), licence.createdAt.map { relativeTime($0) }].compactMap { $0 }
          .joined(separator: " · "), systemImage: "doc.text")
    }
    .buttonStyle(.aglynRow)
  }

  @ViewBuilder
  private func content(_ orgID: String) -> some View {
    let heldRows = held.state.value.map { $0.map(LicenceRow.init) }
    let mineRows = mine.state.value.map { $0.map(LicenceRow.init) }
    VStack(spacing: 0) {
      SectionTabs(context: context, current: marketplaceLicencesScreen).aglynContentEdges().padding(.vertical, AglynSpace.one)
      List {
        Section {
          AglynNotice(
            "A marketplace purchase licenses one organization. Any member with install permission can install what this workspace owns — and a second workspace needs its own license.",
            tone: .info)
        }
        Section {
          if case .failed = held.state {
            Text("This workspace’s licenses could not be loaded. Check the connection and try again.").foregroundStyle(.secondary)
          } else if let heldRows {
            if heldRows.isEmpty {
              VStack(alignment: .leading, spacing: AglynSpace.half) {
                Text("This workspace holds no licenses").font(AglynFont.headline)
                Text("Anything bought for this workspace shows up here, whoever on the team paid for it.").foregroundStyle(.secondary)
              }
            } else {
              ForEach(heldRows) { licence in row(licence, detail: "Bought by " + boughtByLabel(licence, uid: context.uid)).aglynListRow() }
            }
          } else {
            SkeletonRows(count: 3)
          }
        } header: {
          Text("This workspace")
        } footer: {
          Text("Installable by any member with install permission, whoever on the team bought it")
        }
        .accessibilityIdentifier("licences-held")
        Section {
          if case .failed = mine.state {
            Text("Your purchases could not be loaded. Check the connection and try again.").foregroundStyle(.secondary)
          } else if let mineRows {
            if mineRows.isEmpty && licensedTo == nil {
              VStack(alignment: .leading, spacing: AglynSpace.half) {
                Text("You have not bought anything yet").font(AglynFont.headline)
                Text("Your own marketplace receipts appear here, across every workspace you belong to.").foregroundStyle(.secondary)
              }
            } else {
              Picker("Licensed to", selection: $licensedTo) {
                Text("Any workspace").tag(String?.none)
                Text("This workspace").tag(Optional(orgID))
                ForEach(orgNames.filter { $0.key != orgID }.sorted { $0.value.lowercased() < $1.value.lowercased() }, id: \.key) { entry in
                  Text(entry.value).tag(Optional(entry.key))
                }
                Text("Every workspace you belong to").tag(Optional(everyWorkspace))
              }
              .accessibilityIdentifier("licences-licensed-to")
              if mineRows.isEmpty { Text("None of your purchases is licensed there.").foregroundStyle(.secondary) }
              ForEach(mineRows) { licence in
                row(licence, detail: "Licensed to " + licensedToLabel(licence, orgID: orgID, names: orgNames)).aglynListRow()
              }
            }
          } else {
            SkeletonRows(count: 3)
          }
        } header: {
          Text("Bought by you")
        } footer: {
          Text("Your own receipts, and which workspace each license landed in")
        }
        .accessibilityIdentifier("licences-mine")
      }
      .aglynListBackground()
      .accessibilityIdentifier("licences-list")
    }
    .background(AglynGround())
    .task(id: orgID) { held.start(context.firestore, licencesQuery(orgID: orgID)) }
    .task(id: licensedTo ?? "") { mine.start(context.firestore, boughtByYouQuery(uid: context.uid, licensedTo: licensedTo)) }
    .task(id: ((heldRows ?? []) + (mineRows ?? [])).map(\.listingID)) {
      let ids = Set(((heldRows ?? []) + (mineRows ?? [])).map(\.listingID).filter { !$0.isEmpty }).subtracting(listingNames.keys)
      for id in ids.sorted() {
        if let doc = try? await context.firestore.readOnce([listingsCollection, id]) { listingNames[id] = doc.string("displayName") ?? id }
      }
    }
    .task(id: (mineRows ?? []).compactMap(\.buyerOrgID)) {
      // The workspace names the person already sees in the switcher; a workspace they have left stays its id.
      for id in Set((mineRows ?? []).compactMap(\.buyerOrgID)).subtracting(orgNames.keys).sorted() {
        if let doc = try? await context.firestore.readOnce(["orgs", id]), let name = doc.string("name") { orgNames[id] = name }
      }
    }
    .onDisappear {
      held.stop()
      mine.stop()
    }
  }
}

// MARK: A publisher's page (AGL-4305)

/// `/marketplace/publisher/{handle}`, the console's `PublisherProfilePage`: the publisher found by handle (or, for an
/// old link, by profile id), a renamed handle followed to its new one, then their card over the browse grid filtered to
/// what they have shared. A workspace with no site is told to add one, as the console does.
struct PublisherScreen: View {
  let context: NativePluginContext
  let segment: String
  @State private var current = ""
  @State private var byHandle = LiveQuery()
  @State private var byID = ObservedDocument()
  @State private var tombstone = ObservedDocument()

  private var profile: PublisherProfile? {
    if case .ready(let docs) = byHandle.state, let doc = docs.first { return PublisherProfile(id: doc.id, data: doc.data) }
    return byID.document.map { PublisherProfile(id: $0.id, data: $0.data) }
  }

  private var answered: Bool {
    if case .loading = byHandle.state { return false }
    return byID.ready && tombstone.ready
  }

  var body: some View {
    Group {
      if !answered && profile == nil {
        List { SkeletonRows(count: 6) }.aglynListBackground()
      } else if context.hostID == nil && context.sites.isEmpty {
        VStack(spacing: 0) {
          PublisherCard(context: context, profile: profile ?? PublisherProfile(id: "", data: [:]))
            .aglynContentEdges().padding(.vertical, AglynSpace.one)
          AglynNotice("Add a site to your organization to browse and install marketplace items.", tone: .info)
            .aglynContentEdges()
          Spacer()
        }
      } else {
        BrowseScreen(context: context, publisher: profile ?? PublisherProfile(id: "", data: [:])).id(profile?.id ?? "")
      }
    }
    .task(id: current.isEmpty ? segment : current) {
      let key = current.isEmpty ? segment : current
      let wanted = key.isEmpty ? "-missing-" : key
      byHandle.start(context.firestore, FirestoreQuery(["publisherProfiles"], equals: [("handle", wanted)], limit: 1))
      byID.start(context.firestore, ["publisherProfiles", wanted])
      tombstone.start(context.firestore, ["publisherHandles", wanted])
    }
    .onChange(of: answered) { _, done in
      // A handle that moved: its tombstone names the new one, and the page follows it.
      guard done, profile == nil, let moved = tombstone.document?.string("movedTo"), !moved.isEmpty else { return }
      if moved != (current.isEmpty ? segment : current) { current = moved }
    }
    .onDisappear {
      byHandle.stop()
      byID.stop()
      tombstone.stop()
    }
  }
}

/// The publisher's card: logo (or initial), `@handle`, bio (or the console's line), and their contact links.
struct PublisherCard: View {
  let context: NativePluginContext
  let profile: PublisherProfile
  @Environment(\.openURL) private var openURL

  var body: some View {
    HStack(alignment: .top, spacing: AglynSpace.two) {
      AglynRemoteImage(mediaPreviewURL(profile.avatarURL, origin: context.api.origin, hostID: nil, width: 128), systemImage: "person.crop.square")
        .overlay {
          if profile.avatarURL == nil {
            Text(String(profile.title.prefix(1)).uppercased()).font(AglynFont.title).foregroundStyle(.secondary)
          }
        }
        .frame(width: 64, height: 64)
        .clipShape(RoundedRectangle(cornerRadius: AglynRadius.control, style: .continuous))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 4) {
        Text(profile.title).font(AglynFont.headline).accessibilityAddTraits(.isHeader)
        if let handle = profile.handle { Text("@\(handle)").font(AglynFont.body).foregroundStyle(.secondary) }
        if let bio = profile.bio {
          Text(bio).font(AglynFont.body)
        } else {
          Text("Everything this publisher has shared to the marketplace.").font(AglynFont.body).foregroundStyle(.secondary)
        }
        if profile.supportEmail != nil || !profile.links.isEmpty {
          HStack(spacing: AglynSpace.one) {
            if let email = profile.supportEmail, let url = URL(string: "mailto:\(email)") {
              Button { openURL(url) } label: { Image(systemName: "envelope") }
                .buttonStyle(.borderless)
                .help("Support: \(email)")
                .accessibilityLabel("Email support at \(email)")
            }
            ForEach(profile.links) { link in
              Button { if let url = URL(string: link.url) { openURL(url) } } label: { Image(systemName: publisherLinkSymbol(link.key)) }
                .buttonStyle(.borderless)
                .help(link.label)
                .accessibilityLabel(link.label)
                .accessibilityIdentifier("publisher-link-\(link.key)")
            }
          }
          .padding(.top, 2)
        }
      }
      Spacer(minLength: 0)
    }
    .accessibilityIdentifier("publisher-card")
  }
}

private func publisherLinkSymbol(_ key: String) -> String {
  switch key {
  case "website": "globe"
  case "supportUrl": "lifepreserver"
  case "githubUrl": "chevron.left.forwardslash.chevron.right"
  case "xUrl": "at"
  default: "link"
  }
}
