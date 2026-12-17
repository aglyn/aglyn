// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

// The console's `ClientBuildScreen` (AGL-3958) on the Apple platforms: the steps in one column, the answered ones
// summed up in a line, the one being answered open. ClientBuild.swift holds the words, rules and routes; the Kotlin
// kit's ClientBuildScreen.kt draws the same.

/// Build for a client, staff only: the screen says so to anyone else, and the route refuses them.
struct ClientBuildScreen: View {
  let context: NativePluginContext

  var body: some View {
    if context.staff == nil {
      AglynNotice("Building a site for a client is for the platform team.", tone: .info)
        .padding(AglynSpace.two)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .accessibilityIdentifier("client-build-staff-only")
    } else if let orgID = context.orgID {
      ClientBuildFlow(context: context, api: ClientBuildAPI(api: context.api, orgID: orgID), orgID: orgID)
    } else {
      ProgressView("Loading the build…").frame(maxWidth: .infinity, maxHeight: .infinity)
    }
  }
}

@MainActor
@Observable
final class ClientBuildModel {
  var loaded = false
  var loadError: String?
  var capabilities = ClientBuildCapabilities()
  var record: ClientBuildRecord?
  var step: ClientBuildStep = .details
  var intake = ClientBuildIntake()
  var showErrors = false
  var busy = false
  var notice: String?
  /// The photo link made on this screen, by site: its address is answered once and never stored.
  var freshLinks: [String: FreshPhotoLink] = [:]

  func load(_ api: ClientBuildAPI) async {
    do {
      let (stored, capabilities) = try await api.load()
      record = stored
      if let stored { intake = stored.intake }
      step = clientBuildResumeStep(stored)
      self.capabilities = capabilities
    } catch {
      loadError = (error as? ConsoleAPIError)?.message ?? "The build could not be loaded."
    }
    loaded = true
  }

  /// Saves the patch; the saved record, or nil with the route's words said.
  func save(_ api: ClientBuildAPI, _ patch: [String: Any?]) async -> ClientBuildRecord? {
    busy = true
    defer { busy = false }
    do {
      let saved = try await api.save(patch)
      record = saved
      return saved
    } catch {
      notice = (error as? ConsoleAPIError)?.message ?? "The build could not be saved"
      return nil
    }
  }
}

struct ClientBuildFlow: View {
  let context: NativePluginContext
  let api: ClientBuildAPI
  let orgID: String
  @State private var model = ClientBuildModel()
  @State private var org = ObservedDocument()

  private var orgName: String? { org.document?.string("name") }

  var body: some View {
    Group {
      if !model.loaded {
        ProgressView("Loading the build…").frame(maxWidth: .infinity, maxHeight: .infinity)
      } else {
        Form {
          Section {
            VStack(alignment: .leading, spacing: AglynSpace.half) {
              HStack(spacing: AglynSpace.one) {
                Text("Build for a client").font(AglynFont.title2)
                StatusChip("Staff", tone: .info)
              }
              Text(
                orgName.map { "\($0): the details, a domain, their photos, the site, then the preview to their phone." }
                  ?? "The details, a domain, their photos, the site, then the preview to their phone."
              )
              .font(AglynFont.subheadline).foregroundStyle(.secondary)
            }
            if let loadError = model.loadError { AglynNotice(loadError, tone: .warning) }
            if let notice = model.notice { AglynNotice(notice, tone: .warning) { model.notice = nil } }
          }
          ForEach(Array(ClientBuildStep.allCases.enumerated()), id: \.element) { index, step in
            stepSection(step, index: index)
          }
        }
        .formStyle(.aglynGrouped)
      }
    }
    .aglynScreenTitle("Build for a client")
    .task { await model.load(api) }
    .onAppear { org.start(context.firestore, ["orgs", orgID]) }
  }

  @ViewBuilder
  private func stepSection(_ step: ClientBuildStep, index: Int) -> some View {
    let active = ClientBuildStep.allCases.firstIndex(of: model.step) ?? 0
    let done = index < active
    Section {
      if step == model.step { content(step) }
    } header: {
      Button {
        model.step = step
      } label: {
        HStack(alignment: .firstTextBaseline, spacing: AglynSpace.one) {
          Image(systemName: done ? "checkmark.circle.fill" : "\(index + 1).circle\(step == model.step ? ".fill" : "")")
            .foregroundStyle(done || step == model.step ? AglynColor.tint : .secondary)
          VStack(alignment: .leading, spacing: 2) {
            Text(step.label).font(AglynFont.strongSubheadline).foregroundStyle(.primary)
            if done, let summary = clientBuildStepSummary(step, record: model.record) {
              Text(summary).font(AglynFont.caption).foregroundStyle(.secondary).textCase(nil)
            }
          }
        }
      }
      .buttonStyle(.plain)
      // A finished step opens again, but the build itself: its outcome is what the record says.
      .disabled(!(done && step != .build))
      .accessibilityIdentifier("client-build-step-\(step.rawValue)")
    }
  }

  @ViewBuilder
  private func content(_ step: ClientBuildStep) -> some View {
    switch step {
    case .details: ClientBuildDetailsStep(model: model, api: api)
    case .domain: ClientBuildDomainStepView(model: model, api: api)
    case .photos: ClientBuildPhotosStep(context: context, model: model, api: api)
    case .build:
      if let hostID = model.record?.hostID { ClientBuildBuildStep(model: model, api: api, hostID: hostID) }
    case .send:
      if let record = model.record, let hostID = record.hostID {
        ClientBuildSendStep(context: context, model: model, api: api, orgID: orgID, orgName: orgName, record: record, hostID: hostID)
      }
    }
  }
}

// MARK: Business details

struct ClientBuildDetailsStep: View {
  @Bindable var model: ClientBuildModel
  let api: ClientBuildAPI

  var body: some View {
    let errors = clientBuildIntakeErrors(model.intake)
    ForEach(ClientBuildField.allCases, id: \.self) { field in
      VStack(alignment: .leading, spacing: AglynSpace.half) {
        TextField(
          field.required ? "\(field.label) *" : field.label,
          text: Binding(get: { model.intake[field] }, set: { model.intake[field] = String($0.prefix(field.limit)) }),
          prompt: field.placeholder.map { Text($0) }, axis: field.multiline ? .vertical : .horizontal
        )
        .lineLimit(field.multiline ? 4...10 : 1...1)
        #if os(iOS)
          .keyboardType(field == .phone ? .phonePad : field == .email ? .emailAddress : .default)
          .textInputAutocapitalization(field == .email ? .never : .sentences)
        #endif
        .accessibilityIdentifier("client-build-\(field.rawValue)")
        if model.showErrors, let error = errors[field] {
          Text(error).font(AglynFont.caption).foregroundStyle(AglynColor.error)
        } else if field.multiline {
          Text("\(clientBuildCount(model.intake[field].count)) / \(clientBuildCount(field.limit))")
            .font(AglynFont.caption).foregroundStyle(.secondary)
        }
      }
    }
    Text("The preview goes to the phone by text and to the email. The site shows them as how to get in touch.")
      .font(AglynFont.caption).foregroundStyle(.secondary)
    HStack {
      Spacer()
      Button(model.busy ? "Saving…" : "Continue") {
        model.showErrors = true
        guard errors.isEmpty else { return }
        Task { if await model.save(api, ["intake": model.intake.json]) != nil { model.step = .domain } }
      }
      .buttonStyle(.aglynProminent)
      .disabled(model.busy)
      .accessibilityIdentifier("client-build-details-continue")
    }
  }
}

// MARK: Domain

/// The Domain step (`ClientBuildDomainStep`): search, the free address, or one they have. Nothing is bought here.
struct ClientBuildDomainStepView: View {
  @Bindable var model: ClientBuildModel
  let api: ClientBuildAPI
  @State private var mode = "free"
  @State private var query = ""
  @State private var search: ClientBuildDomainSearch?
  @State private var searching = false
  @State private var picked: ClientBuildDomainResult?
  @State private var own = ""
  @State private var ownTouched = false
  /// A provider that answered "not set up here" takes the search away.
  @State private var searchGone = false
  @State private var seeded = false

  private var canSearch: Bool { model.capabilities.domainSearch && !searchGone }

  private var answer: ClientBuildDomain? {
    switch mode {
    case "free": return .free
    case "own": return normalizeClientBuildDomainName(own).map { .own(name: $0) }
    default: return picked.map { .register(name: $0.name, firstYearUsd: $0.firstYearUsd, renewalUsd: $0.renewalUsd) }
    }
  }

  var body: some View {
    Picker("The website's domain", selection: $mode) {
      Text("Use the free address for now").tag("free")
      if canSearch { Text("Find a domain to buy").tag("register") }
      Text("They already have a domain").tag("own")
    }
    .pickerStyle(.inline)
    .labelsHidden()
    .accessibilityIdentifier("client-build-domain-mode")
    .onAppear(perform: seed)
    switch mode {
    case "free":
      Text("The site goes live on its free address. A domain can be added any time from Setup.")
        .font(AglynFont.subheadline).foregroundStyle(.secondary)
    case "register" where canSearch:
      HStack {
        TextField("Search for a domain", text: $query)
          .autocorrectionDisabled()
          #if os(iOS)
            .textInputAutocapitalization(.never)
            .keyboardType(.URL)
          #endif
          .accessibilityIdentifier("client-build-domain-search")
        if searching { ProgressView().accessibilityLabel("Searching…") }
      }
      .task(id: query) { await runSearch() }
      switch search {
      case .failed(let message): AglynNotice(message, tone: .warning)
      case .results(let results) where results.isEmpty:
        Text("No names found. Try another word.").font(AglynFont.subheadline).foregroundStyle(.secondary)
      case .results(let results):
        ForEach(results) { result in
          AglynRow(
            result.name,
            subtitle: result.available
              ? domainPriceText(firstYearUsd: result.firstYearUsd, renewalUsd: result.renewalUsd) : "Not available"
          ) {
            if result.available {
              if picked?.name == result.name {
                Button("Picked") { picked = result }.buttonStyle(.aglynProminent).accessibilityLabel("Pick \(result.name)")
              } else {
                Button("Pick") { picked = result }.buttonStyle(.aglynSecondary).accessibilityLabel("Pick \(result.name)")
              }
            } else {
              StatusChip("Taken")
            }
          }
          .accessibilityIdentifier("client-build-domain-\(result.name)")
        }
      default: EmptyView()
      }
      if let picked {
        AglynNotice(
          "\(picked.name): \(domainPriceText(firstYearUsd: picked.firstYearUsd, renewalUsd: picked.renewalUsd)).", tone: .success)
      }
      Text(
        "Nothing is bought here. The owner buys the domain on their own phone after they subscribe, from the hand-off link, with their own details."
      )
      .font(AglynFont.caption).foregroundStyle(.secondary)
    case "own":
      VStack(alignment: .leading, spacing: AglynSpace.half) {
        TextField("Their domain", text: $own, prompt: Text("example.com"))
          .autocorrectionDisabled()
          #if os(iOS)
            .textInputAutocapitalization(.never)
            .keyboardType(.URL)
          #endif
          .onSubmit { ownTouched = true }
          .accessibilityIdentifier("client-build-domain-own")
        if ownTouched && normalizeClientBuildDomainName(own) == nil {
          Text("Type a domain like example.com").font(AglynFont.caption).foregroundStyle(AglynColor.error)
        }
      }
      Text(
        "Connecting it needs the owner's login at their domain provider. Do it with them on their phone, or give them the records from Setup → Domain."
      )
      .font(AglynFont.caption).foregroundStyle(.secondary)
    default: EmptyView()
    }
    HStack {
      Button("Back") { model.step = .details }.disabled(model.busy)
      Spacer()
      Button(model.busy ? "Saving…" : "Continue") {
        ownTouched = true
        guard let answer else { return }
        Task { if await model.save(api, ["domain": answer.json]) != nil { model.step = .photos } }
      }
      .buttonStyle(.aglynProminent)
      .disabled(model.busy || answer == nil)
      .accessibilityIdentifier("client-build-domain-continue")
    }
  }

  private func seed() {
    guard !seeded else { return }
    seeded = true
    let value = model.record?.domain
    mode = value?.choice ?? "free"
    if case .register(let name, let first, let renewal) = value {
      query = name
      picked = ClientBuildDomainResult(name: name, available: true, firstYearUsd: first, renewalUsd: renewal)
    } else {
      query = clientBuildSlugQuery(model.intake.businessName)
    }
    if case .own(let name) = value { own = name }
  }

  private func runSearch() async {
    guard mode == "register", canSearch else { return }
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard trimmed.count >= 2 else {
      search = nil
      return
    }
    searching = true
    defer { searching = false }
    try? await Task.sleep(for: .seconds(clientBuildDomainSearchDelaySeconds))
    if Task.isCancelled { return }
    let outcome = await api.searchDomains(trimmed)
    if Task.isCancelled { return }
    if outcome == .unavailable {
      searchGone = true
      mode = "free"
      return
    }
    search = outcome
  }
}

// MARK: Site and photos

struct ClientBuildPhotosStep: View {
  let context: NativePluginContext
  @Bindable var model: ClientBuildModel
  let api: ClientBuildAPI
  @State private var name = ""
  @State private var subdomain = ""
  @State private var edited = false
  @State private var check = ClientBuildAddressCheck.idle
  @State private var showErrors = false
  @State private var creating = false
  @State private var seeded = false

  var body: some View {
    if let hostID = model.record?.hostID {
      ClientBuildPhotoLinkPanel(context: context, model: model, hostID: hostID)
    } else {
      createSite
    }
  }

  private var usable: Bool {
    !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && isValidSubdomain(subdomain)
      && { if case .taken = check { return false } else { return true } }()
  }

  private var addressHelp: (String, Bool)? {
    if !subdomain.isEmpty && !isValidSubdomain(subdomain) { return ("3–30 chars: lowercase letters, digits, dashes", true) }
    if case .taken(let message, _) = check { return (message, true) }
    if showErrors && subdomain.isEmpty { return ("Choose an address for your site", true) }
    if check == .checking { return ("Checking the address…", false) }
    if check == .available { return ("\(subdomain).\(HostStatus.defaultTenantApex) is available", false) }
    return nil
  }

  @ViewBuilder
  private var createSite: some View {
    Text("The site is made now, on the comped plan, so the owner’s photos can go into it before the AI builds it.")
      .font(AglynFont.subheadline).foregroundStyle(.secondary)
      .onAppear {
        guard !seeded else { return }
        seeded = true
        let given = model.intake.businessName
        if name.isEmpty { name = given }
        if subdomain.isEmpty { subdomain = suggestSubdomain(given) }
      }
    VStack(alignment: .leading, spacing: AglynSpace.half) {
      TextField(
        "Site name",
        text: Binding(get: { name }, set: { next in
          name = next
          if !edited { subdomain = suggestSubdomain(next) }
        })
      )
      .accessibilityIdentifier("client-build-site-name")
      if showErrors && name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Text("Name your site").font(AglynFont.caption).foregroundStyle(AglynColor.error)
      }
    }
    VStack(alignment: .leading, spacing: AglynSpace.half) {
      LabeledContent {
        HStack(spacing: 2) {
          TextField("Subdomain", text: Binding(get: { subdomain }, set: { edited = true; subdomain = $0.lowercased() }))
            .labelsHidden()
            .autocorrectionDisabled()
            #if os(iOS)
              .textInputAutocapitalization(.never)
              .keyboardType(.URL)
            #endif
            .multilineTextAlignment(.trailing)
            .accessibilityIdentifier("client-build-subdomain")
          Text(".\(HostStatus.defaultTenantApex)").foregroundStyle(.secondary)
        }
      } label: {
        Text("Subdomain")
      }
      .task(id: subdomain) { await checkAddress() }
      if let (help, error) = addressHelp {
        Text(help).font(AglynFont.caption).foregroundStyle(error ? AglynColor.error : .secondary)
      }
      if case .taken(_, let suggestions) = check, !suggestions.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: AglynSpace.one) {
            Text("Available:").font(AglynFont.caption).foregroundStyle(.secondary)
            ForEach(suggestions, id: \.self) { candidate in
              Button(candidate) {
                edited = true
                subdomain = candidate
              }
              .buttonStyle(.aglynSecondary)
            }
          }
        }
      }
    }
    HStack {
      Button("Back") { model.step = .domain }.disabled(creating || model.busy)
      Spacer()
      Button(creating || model.busy ? "Creating…" : "Create the site") { create() }
        .buttonStyle(.aglynProminent)
        .disabled(creating || model.busy || !usable)
        .accessibilityIdentifier("client-build-create-site")
    }
  }

  private func checkAddress() async {
    guard isValidSubdomain(subdomain) else {
      check = .idle
      return
    }
    check = .checking
    try? await Task.sleep(for: .seconds(clientBuildAddressCheckDelaySeconds))
    if Task.isCancelled { return }
    let answer = await api.checkAddress(subdomain)
    if !Task.isCancelled { check = answer }
  }

  private func create() {
    showErrors = true
    guard !creating, usable else { return }
    creating = true
    let (name, subdomain) = (name.trimmingCharacters(in: .whitespacesAndNewlines), subdomain)
    Task {
      defer { creating = false }
      do {
        switch try await api.createSite(name: name, subdomain: subdomain) {
        case .created(let hostID, _):
          _ = await model.save(api, ["hostId": hostID])
        case .refused(let message, let suggestions):
          check = .taken(message: message, suggestions: suggestions)
        case .pickRefused(let refused):
          model.notice = refused.message
        }
      } catch {
        model.notice = (error as? ConsoleAPIError)?.message ?? "The site could not be created"
      }
    }
  }
}

/// The photo link's QR, made once per site on this screen, and how many photos it has brought in.
struct ClientBuildPhotoLinkPanel: View {
  let context: NativePluginContext
  @Bindable var model: ClientBuildModel
  let hostID: String
  @State private var received = 0
  @State private var making = false
  @State private var error: String?

  private var links: PhotoLinksAPI { PhotoLinksAPI(api: context.api, hostID: hostID) }

  var body: some View {
    Text(
      "The owner scans this with their phone camera and picks their photos. No sign-in. The AI puts their photos on the site before any stock photo."
    )
    .font(AglynFont.subheadline).foregroundStyle(.secondary)
    if let link = model.freshLinks[hostID] {
      PhotoLinkCode(url: link.url, caption: "Works for 7 days. Photos land in the site’s media library.")
    } else if let error {
      AglynNotice(error, tone: .warning, actionTitle: "Try again") { Task { await make() } }
    } else {
      ProgressView().accessibilityLabel("Making the photo link…").frame(maxWidth: .infinity)
    }
    AglynNotice(
      received > 0 ? "\(received) \(received == 1 ? "photo" : "photos") received." : "Waiting for photos. This updates on its own.",
      tone: received > 0 ? .success : .info
    )
    .accessibilityIdentifier("client-build-photos-received")
    if model.freshLinks[hostID] != nil {
      Button {
        Task { await make() }
      } label: {
        Label("New code", systemImage: "qrcode")
      }
      .buttonStyle(.aglynSecondary)
      .disabled(making)
      .accessibilityIdentifier("client-build-new-code")
    }
    HStack {
      Button("Back") { model.step = .domain }
      Spacer()
      Button(received > 0 ? "Continue" : "Continue without photos") { model.step = .build }
        .buttonStyle(.aglynProminent)
        .accessibilityIdentifier("client-build-photos-continue")
    }
    .task(id: hostID) {
      // One link per site, made the first time the step is shown; then the count, every 5 seconds while it is open.
      if model.freshLinks[hostID] == nil { await make() }
      while !Task.isCancelled {
        if let rows = try? await links.list() { received = rows.reduce(0) { $0 + $1.uploads } }
        try? await Task.sleep(for: .seconds(clientBuildPhotoPollSeconds))
      }
    }
  }

  private func make() async {
    making = true
    error = nil
    defer { making = false }
    do {
      model.freshLinks[hostID] = try await links.create()
    } catch {
      self.error = (error as? ConsoleAPIError)?.message ?? "The photo link could not be made."
    }
  }
}

// MARK: The build

/// The build step. The guided AI start (the console's `hostFirstRun` zone) does not open in the app, so the step offers
/// what the console offers beside it: the starter site, the published Home page and layout every new site is born with.
struct ClientBuildBuildStep: View {
  @Bindable var model: ClientBuildModel
  let api: ClientBuildAPI
  let hostID: String
  @State private var starting = false
  @State private var starterError: String?

  var body: some View {
    AglynNotice(
      "The guided AI start does not open in the app. Give the site the starter here, or run the guided start on the web console.",
      tone: .info
    )
    .accessibilityIdentifier("client-build-guided-start-web")
    if let starterError {
      AglynNotice(starterError, tone: .warning, actionTitle: starting ? nil : "Try again") { giveStarter() }
    }
    HStack {
      Button("Back") { model.step = .photos }.disabled(starting)
      Spacer()
      Button(starting ? "Adding the starter…" : "Use the starter site") { giveStarter() }
        .buttonStyle(.aglynProminent)
        .disabled(starting)
        .accessibilityIdentifier("client-build-use-starter")
    }
  }

  /// Recorded only once the starter exists (written now, or already there from an earlier try).
  private func giveStarter() {
    guard !starting else { return }
    starting = true
    starterError = nil
    Task {
      defer { starting = false }
      if await api.requestStarter(hostID: hostID) == .failed {
        starterError = "The starter site could not be added. Try again."
        return
      }
      if await model.save(api, ["starter": true]) == nil {
        starterError = "The starter site was added, but the build could not be saved. Try again."
        return
      }
      model.step = .send
    }
  }
}

// MARK: The preview and the hand-off

struct ClientBuildSendStep: View {
  let context: NativePluginContext
  @Bindable var model: ClientBuildModel
  let api: ClientBuildAPI
  let orgID: String
  let orgName: String?
  let record: ClientBuildRecord
  let hostID: String
  @Environment(\.openURL) private var openURL
  @State private var site = ObservedDocument()
  @State private var sending = false
  @State private var outcome: ClientBuildPreviewOutcome?
  @State private var handingOff = false
  @State private var handoffNotice: String?

  private var published: Bool { HostStatus.publishedScreenCount(site.document?.data) > 0 }
  private var previewURL: String? {
    HostStatus.siteAddress(site.document?.string("subdomain") ?? record.host).map { "https://\($0)" }
  }

  var body: some View {
    let channels = clientBuildChannels(record.intake, model.capabilities)
    let blocked = clientBuildSendBlocked(published: published, channels: channels)
    Group {
      if published {
        VStack(alignment: .leading, spacing: AglynSpace.half) {
          AglynNotice("The site is published.", tone: .success)
          if let previewURL {
            Text(previewURL.replacingOccurrences(of: "https://", with: "")).font(AglynFont.caption).textSelection(.enabled)
          }
        }
      } else {
        VStack(alignment: .leading, spacing: AglynSpace.one) {
          ProgressView().progressViewStyle(.linear).accessibilityLabel("Building the site…")
          Text("Building the site. This updates on its own when it is published.")
            .font(AglynFont.subheadline).foregroundStyle(.secondary)
        }
      }
    }
    .accessibilityIdentifier("client-build-site-state")
    if !record.intake.phone.isEmpty && !model.capabilities.text {
      Text("Texting is not set up in this deployment, so the preview goes by email only.")
        .font(AglynFont.caption).foregroundStyle(.secondary)
    }
    HStack(spacing: AglynSpace.one) {
      Button {
        send()
      } label: {
        Label(
          clientBuildSendLabel(sending: sending, sentBefore: record.previewSentAt != nil, channels: channels),
          systemImage: "paperplane")
      }
      .buttonStyle(.aglynProminent)
      .disabled(sending || blocked != nil)
      .accessibilityIdentifier("client-build-send-preview")
      if let previewURL, published, let url = URL(string: previewURL) {
        Button {
          openURL(url)
        } label: {
          Label("Open the site", systemImage: "arrow.up.right.square")
        }
        .buttonStyle(.aglynSecondary)
      }
    }
    if let blocked, published {
      Text(blocked).font(AglynFont.caption).foregroundStyle(.secondary)
    }
    if let outcome {
      AglynNotice(
        clientBuildPreviewOutcomeText(outcome, phone: record.intake.phone, email: record.intake.email),
        tone: outcome.sent ? .success : .warning)
    }
    if let address = clientBuildSiteAddress(record.domain, liveURL: previewURL) {
      Text("It will live at \(address).").font(AglynFont.body)
    }
    VStack(alignment: .leading, spacing: AglynSpace.oneAndHalf) {
      Divider()
      Text("Hand off").font(AglynFont.strongSubheadline)
      Text(clientBuildHandoffSummary(record.intent)).font(AglynFont.subheadline).foregroundStyle(.secondary)
      if let handoffNotice { AglynNotice(handoffNotice, tone: .success) { self.handoffNotice = nil } }
      Button("Hand off") { handingOff = true }
        .buttonStyle(.aglynSecondary)
        .accessibilityIdentifier("client-build-hand-off")
    }
    .onAppear { site.start(context.firestore, ["hosts", hostID]) }
    .sheet(isPresented: $handingOff) {
      // The domain line is for the site the build made, named as the owner knows it.
      let siteName = record.intake.businessName.isEmpty ? (record.host ?? hostID) : record.intake.businessName
      ClientBuildHandoffSheet(
        api: context.api, orgID: orgID, orgName: orgName, intent: record.intent, site: (hostID, siteName)
      ) { sent in
        handoffNotice = sent
        handingOff = false
      } cancel: {
        handingOff = false
      }
    }
  }

  private func send() {
    sending = true
    Task {
      defer { sending = false }
      do {
        let result = try await api.sendPreview()
        outcome = result
        if result.sent, var current = model.record {
          current.previewSentAt = Date.now.timeIntervalSince1970 * 1000
          model.record = current
        }
      } catch {
        model.notice = (error as? ConsoleAPIError)?.message ?? "The preview could not be sent"
      }
    }
  }
}
