// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynHardware
import AglynPluginHost
import AglynUI
import AuthenticationServices
import SwiftUI
#if canImport(UIKit)
  import UIKit
#endif

let posReadersRoute = "/api/commerce/pos-readers"

/// One run of Card readers' payments re-checks, and whether the app is in the foreground: the run starts again when the
/// app comes back, and ends when it leaves.
private struct PaymentsRecheckRun: Equatable {
  let run: Int
  let foreground: Bool
}

/// A smart reader as the readers route lists it.
struct PosReaderRow: Equatable, Identifiable {
  let id: String
  let label: String
  let registerID: String?
  let deviceType: String?
  let serialNumber: String?
  let status: String
  let livemode: Bool
  var online: Bool { status == "online" }
}

/// What the readers route answers for a site.
struct PosReadersList: Equatable {
  let available: Bool
  let testMode: Bool
  let locationReady: Bool
  let readers: [PosReaderRow]
}

/// The address a store's card readers are used at, as the readers route takes it.
struct ReaderAddress: Equatable {
  var line1 = ""
  var city = ""
  var state = ""
  var postalCode = ""
  var country = "US"

  var json: JSONValue {
    .object([
      "line1": .string(line1.trimmingCharacters(in: .whitespaces)),
      "city": .string(city.trimmingCharacters(in: .whitespaces)),
      "state": .string(state.trimmingCharacters(in: .whitespaces)),
      "postalCode": .string(postalCode.trimmingCharacters(in: .whitespaces)),
      "country": .string(country.trimmingCharacters(in: .whitespaces).uppercased()),
    ])
  }
}

/// Why an address cannot be sent yet, or nil. The route checks again.
func checkReaderAddress(_ address: ReaderAddress) -> String? {
  if [address.line1, address.city, address.postalCode].contains(where: { $0.trimmingCharacters(in: .whitespaces).isEmpty }) {
    return "Enter the street, city and postal code."
  }
  if address.country.trimmingCharacters(in: .whitespaces).range(of: "^[A-Za-z]{2}$", options: .regularExpression) == nil {
    return "Enter the two-letter country code, such as US."
  }
  return nil
}

/// Why a pairing cannot be sent yet, or nil. The route checks again.
func checkReaderPairing(code: String, address: ReaderAddress?) -> String? {
  if code.trimmingCharacters(in: .whitespaces).range(of: "^[A-Za-z0-9-]{3,64}$", options: .regularExpression) == nil {
    return "Enter the code the reader shows on its screen."
  }
  if let address { return checkReaderAddress(address) }
  return nil
}

/// The permission the console asks to give the store its reader address (with a smart reader's pairing): setting up POS devices.
let readerAddressPermission = posHardwareDevicesKey

/// Whether the "Store address for card readers" row offers its address form: only while the store has none, and only
/// to someone who may set up the store's POS devices. Everyone else reads the row's sentence.
func offersReaderAddress(locationReady: Bool, maySetUpDevices: Bool) -> Bool { !locationReady && maySetUpDevices }

/// What a failed setup step says: the route's own words for a refusal, else to check the connection.
func setupFailureMessage(_ error: Error) -> String {
  (error as? ConsoleAPIError).flatMap { $0.status == 0 ? nil : $0.message }
    ?? "That did not go through. Check the connection and try again."
}

/// The site's smart readers, through the route the console's POS devices card calls, under the same staff gate.
struct SmartReadersAPI {
  let api: ConsoleAPIClient
  let hostID: String

  func list(refresh: Bool = false) async throws -> PosReadersList {
    readPosReadersList(
      try await api.request(
        posReadersRoute, method: .post,
        body: ["hostId": .string(hostID), "action": "list", "refresh": .bool(refresh)]))
  }

  func pair(code: String, label: String, registerID: String?, address: ReaderAddress?) async throws {
    var body: [String: JSONValue] = [
      "hostId": .string(hostID), "action": "register",
      "registrationCode": .string(code.trimmingCharacters(in: .whitespaces)),
      "label": .string(label.trimmingCharacters(in: .whitespaces)),
    ]
    if let registerID, !registerID.isEmpty { body["registerId"] = .string(registerID) }
    if let address { body["address"] = address.json }
    _ = try await api.request(posReadersRoute, method: .post, body: .object(body))
  }

  /// Renames a reader, or moves it to another register ("" is any register).
  func update(readerID: String, label: String? = nil, registerID: String? = nil) async throws {
    var body: [String: JSONValue] = ["hostId": .string(hostID), "action": "update", "readerId": .string(readerID)]
    if let label { body["label"] = .string(label.trimmingCharacters(in: .whitespaces)) }
    if let registerID { body["registerId"] = .string(registerID) }
    _ = try await api.request(posReadersRoute, method: .post, body: .object(body))
  }

  func remove(readerID: String) async throws {
    _ = try await api.request(
      posReadersRoute, method: .post,
      body: ["hostId": .string(hostID), "action": "remove", "readerId": .string(readerID)])
  }
}

/// The register's card readers: whether this store can take cards at all,
/// this device's own reader (Tap to Pay on iPhone or a Bluetooth reader,
/// through the Stripe Terminal SDK, on iPhone and iPad: find, connect,
/// battery, software updates, disconnect), and the smart readers on the
/// counter, paired, renamed, moved and removed here as in the console's POS
/// devices card (`commerce/pos-readers`).
struct CardReadersScreen: View {
  let context: NativePluginContext
  /// Opened by the Tap to Pay on iPhone announcement's "Enable now": Set up Tap to Pay on iPhone starts on arrival.
  var startTapToPaySetUp = false
  @State private var readiness: Load<TerminalReadiness> = .loading
  @State private var list: PosReadersList?
  @State private var registers: [PosRegister] = []
  @State private var refresh = 0
  @State private var splashState = ReaderSplashState()
  @State private var pairing = false
  @State private var renaming: PosReaderRow?
  @State private var removing: PosReaderRow?
  @State private var smartError: String?
  @State private var collector = DeviceCardCollector.make()
  /// Payments setup on this iPhone: in progress, its words when it could not start, and the Tap to Pay offer after it.
  @State private var settingUpPayments = false
  @State private var paymentsSetupError: String?
  @State private var offerTapToPay = false
  @State private var addingAddress = false
  /// Back from Stripe (AGL-4061): what Stripe said last, whether it is being asked again now, and the run that asks.
  @State private var paymentsStatus: PaymentsSetupStatus?
  @State private var checkingPayments = false
  @State private var paymentsRecheck = 0
  /// A run of re-checks is going (it may be waiting between asks), and whether the last one ran out while Stripe was
  /// still checking.
  @State private var paymentsRechecking = false
  @State private var paymentsWaitedOut = false
  @State private var offerTapToPayWhenReady = false
  /// The Taxes screen was opened from the "Sales tax" row: read the store again on the way back (AGL-4061).
  @State private var decidingTax = false
  @Environment(\.webAuthenticationSession) private var webAuthentication
  @Environment(\.scenePhase) private var scenePhase

  private var hostID: String { context.hostID ?? "" }
  private var smart: SmartReadersAPI { SmartReadersAPI(api: context.api, hostID: hostID) }

  var body: some View {
    Form {
      Section("This store") {
        switch readiness {
        case .loading:
          SkeletonRows(count: 3)
        case .failed(let message):
          AglynNotice(message, tone: .error)
          Button("Try again") { refresh += 1 }
        case .ready(let value):
          check("Card payments offered here", value.available, value.testMode ? "Test mode: no real cards are charged." : nil)
          let payments = PaymentsSetupLine(
            merchantReady: value.merchantReady, status: paymentsStatus, checking: checkingPayments,
            waitedOut: paymentsWaitedOut)
          AglynRow(
            "Payments set up", subtitle: payments.detail,
            systemImage: value.merchantReady ? "checkmark.circle" : "exclamationmark.triangle"
          ) {
            StatusChip(payments.chip, tone: payments.tone)
          }
          .accessibilityIdentifier("payments-status")
          if payments.offersCheckAgain {
            Button {
              paymentsRecheck += 1
            } label: {
              AglynRow("Check again", systemImage: "arrow.clockwise")
            }
            .buttonStyle(.aglynRow)
            .disabled(paymentsRechecking)
            .accessibilityIdentifier("payments-check-again")
          }
          if payments.offersSetUp {
            Button {
              Task { await setUpPayments() }
            } label: {
              AglynRow(
                "Set up payments", subtitle: "With Stripe, on this device. Only the store’s owner can do this.",
                systemImage: "creditcard.fill")
            }
            .buttonStyle(.aglynRow)
            .disabled(settingUpPayments)
            .accessibilityIdentifier("payments-set-up")
            if let paymentsSetupError { AglynNotice(paymentsSetupError, tone: .error) }
          }
          if offersReaderAddress(locationReady: value.locationReady, maySetUpDevices: context.can(readerAddressPermission)) {
            check("Store address for card readers", false, "Add the address card readers are used at.")
            // Its own row, as Set up payments above: a phone has no room for a button beside the sentence.
            Button {
              addingAddress = true
            } label: {
              AglynRow("Add address", systemImage: "mappin.and.ellipse")
            }
            .buttonStyle(.aglynRow)
            .accessibilityIdentifier("reader-address-add")
          } else {
            check(
              "Store address for card readers", value.locationReady,
              value.locationReady ? nil : "Pair a smart reader below with the store's address, or add it in the console's register settings.")
          }
          // Whether the store has decided sales tax (AGL-4061): beside the payments rows, read from the same answer,
          // and never part of card readiness.
          if let tax = SalesTaxRow(value.tax) {
            // The whole sentence: a refusal says what the owner has to change, and two lines cut it before it does.
            AglynRow(
              "Sales tax", subtitle: tax.detail, systemImage: tax.ready ? "checkmark.circle" : "exclamationmark.triangle",
              subtitleLines: nil
            ) {
              StatusChip(tax.chip, tone: tax.tone)
            }
            .accessibilityIdentifier("sales-tax-status")
            if tax.decides {
              Button {
                decidingTax = true
                context.navigate(commerceTaxScreen)
              } label: {
                AglynRow(decideSalesTaxLabel, systemImage: "percent")
              }
              .buttonStyle(.aglynRow)
              .accessibilityIdentifier("sales-tax-decide")
            }
          }
        }
      }
      if let collector, let controls = collector.deviceReaders {
        if collector.kinds.contains(.tapToPay) {
          TapToPaySection(
            collector: collector, controls: controls, hostID: hostID,
            sessions: CommerceTerminalConnection(api: context.api), ready: readiness.value?.ready == true,
            paymentsReady: readiness.value?.merchantReady, startSetUp: startTapToPaySetUp)
        }
        DeviceReaderSection(
          collector: collector, controls: controls, hostID: hostID,
          sessions: CommerceTerminalConnection(api: context.api), ready: readiness.value?.ready == true)
      } else {
        Section("This device") {
          AglynRow(
            "Smart readers and QR payments",
            subtitle: "This device has no card reader of its own. Take cards on a smart reader below, with Enter card manually, or by Card (QR).",
            systemImage: "wave.3.right")
        }
      }
      smartSection
      // What the smart readers show while idle (the console card's `PosReaderSplashSetting`); nothing where readers are
      // not offered.
      ReaderSplashSection(context: context, hostID: hostID, state: splashState)
    }
    .formStyle(.grouped)
    .navigationTitle("Card readers")
    .refreshable { refresh += 1 }
    .task(id: context.mayAcceptTapToPayTerms) {
      collector?.deviceReaders?.permitTapToPayTerms(context.mayAcceptTapToPayTerms)
    }
    .tapToPayEducationAfterTerms(collector)
    .sheet(isPresented: $offerTapToPay) {
      TapToPayEnableSheet {
        offerTapToPay = false
        Task {
          await PosCardNotifier.askPermission()
          _ = await collector?.connect(hostID: hostID, kind: .tapToPay, sessions: CommerceTerminalConnection(api: context.api))
        }
      } notNow: {
        offerTapToPay = false
      }
    }
    .task(id: refresh) {
      async let splash: Void = splashState.load(context.api, hostID: hostID)
      await load(fresh: refresh > 0)
      await splash
    }
    // A reader still connected while this store's payments are not ready is let go (AGL-4061): nothing can be charged
    // on it, and the Stripe account it was connected under no longer stands.
    .task(id: readiness.value?.merchantReady) {
      if deviceReaderLetGoForPayments(
        connected: collector?.state.isConnected == true, paymentsReady: readiness.value?.merchantReady)
      {
        await collector?.deviceReaders?.letGo()
      }
    }
    // Stripe's answer, asked again whenever the owner may have just finished its form, and for as long as Stripe is
    // still checking while the screen is on view in the foreground: leaving the screen or the app ends it, and coming
    // back to the app starts it again.
    .task(id: PaymentsRecheckRun(run: paymentsRecheck, foreground: scenePhase == .active)) {
      if paymentsRecheck > 0, scenePhase == .active { await recheckPayments() }
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active, !settingUpPayments, readiness.value?.merchantReady == false { paymentsRecheck += 1 }
      // Sales tax may have been decided elsewhere meanwhile.
      if phase == .active, readiness.value?.tax.needsDeciding == true { refresh += 1 }
    }
    .onAppear {
      guard decidingTax else { return }
      decidingTax = false
      refresh += 1
    }
    .task { await loadRegisters() }
    .sheet(isPresented: $pairing) {
      PairReaderSheet(
        api: smart, registers: registers, needsAddress: readiness.value?.locationReady == false
      ) {
        pairing = false
        refresh += 1
      }
    }
    .sheet(isPresented: $addingAddress) {
      ReaderAddressSheet { address in
        let connection = CommerceTerminalConnection(api: context.api)
        try await saveReaderAddress(
          address, save: { _ = try await connection.registerLocation(hostID: hostID, address: $0) },
          controls: collector?.deviceReaders, hostID: hostID, sessions: connection)
      } done: {
        addingAddress = false
        refresh += 1
      }
    }
    .sheet(item: $renaming) { reader in
      RenameReaderSheet(api: smart, reader: reader) {
        renaming = nil
        refresh += 1
      }
    }
    .confirmationDialog(
      "Remove \(removing?.label ?? "this reader")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      titleVisibility: .visible
    ) {
      Button("Remove reader", role: .destructive) {
        guard let reader = removing else { return }
        Task { await act { try await smart.remove(readerID: reader.id) } }
      }
    } message: {
      Text("The reader is unpaired from this store. Pair it again with a new code to use it.")
    }
  }

  @ViewBuilder private var smartSection: some View {
    Section {
      if list == nil, case .loading = readiness {
        SkeletonRows(count: 2)
      } else if let readers = list?.readers, !readers.isEmpty {
        ForEach(readers) { reader in smartRow(reader) }
      } else {
        Text("No smart reader is paired with this store yet. A WisePOS E or S700 shows a code to pair it with.")
          .foregroundStyle(.secondary)
      }
      if let smartError { AglynNotice(smartError, tone: .error) { self.smartError = nil } }
    } header: {
      AglynSectionHeader("Smart readers") {
        Button("Pair a reader", systemImage: "plus") {
          smartError = nil
          pairing = true
        }
        .disabled(readiness.value?.available != true)
        .accessibilityIdentifier("pair-reader")
      }
    }
  }

  private func smartRow(_ reader: PosReaderRow) -> some View {
    let register = registers.first { $0.id == reader.registerID }?.name ?? "Any register"
    return AglynRow(
      reader.label, subtitle: "\(register) · \(reader.livemode ? "Live" : "Test mode")", systemImage: "creditcard.and.123"
    ) {
      HStack(spacing: AglynSpace.one) {
        StatusChip(reader.online ? "Online" : "Offline", tone: reader.online ? .success : .neutral)
        Menu {
          Button("Rename", systemImage: "pencil") { renaming = reader }
          if !registers.isEmpty {
            Picker(
              "Register",
              selection: Binding(
                get: { reader.registerID ?? "" },
                set: { next in Task { await act { try await smart.update(readerID: reader.id, registerID: next) } } })
            ) {
              Text("Any register").tag("")
              ForEach(registers) { Text($0.name).tag($0.id) }
            }
          }
          Button("Remove", systemImage: "trash", role: .destructive) { removing = reader }
        } label: {
          Image(systemName: "ellipsis.circle").accessibilityLabel("\(reader.label) actions")
        }
        // The ellipsis is the menu's affordance; the Mac's extra chevron beside it doubled it.
        .menuIndicator(.hidden)
        .accessibilityIdentifier("reader-actions-\(reader.id)")
      }
    }
    .accessibilityIdentifier("reader-\(reader.id)")
  }

  private func check(_ title: String, _ ok: Bool, _ detail: String?) -> some View {
    AglynRow(title, subtitle: detail, systemImage: ok ? "checkmark.circle" : "exclamationmark.triangle") {
      StatusChip(ok ? "Ready" : "Needed", tone: ok ? .success : .warning)
    }
  }

  private func act(_ call: () async throws -> Void) async {
    smartError = nil
    do {
      try await call()
      removing = nil
      refresh += 1
    } catch {
      smartError =
        (error as? ConsoleAPIError).flatMap { $0.status == 0 ? nil : $0.message }
        ?? "That did not go through. Check the connection and try again."
    }
  }

  /// Payments setup from this device (Apple 2.1 to 2.3): Stripe's hosted onboarding through the console's own route,
  /// in the secure browser, which closes by itself when Stripe is done (AGL-4061). An expired link continues with a
  /// fresh one. Back here, however the browser closed, the store is checked again with Stripe, and once it is ready
  /// Tap to Pay on iPhone is offered (Apple 3.4).
  private func setUpPayments() async {
    guard !settingUpPayments else { return }
    settingUpPayments = true
    paymentsSetupError = nil
    defer { settingUpPayments = false }
    let setup = PaymentsSetupAPI(api: context.api, hostID: hostID)
    do {
      var fresh = 0
      while let page = try await setup.appSetupPage() {
        let back = await webAuthentication.openHostedPage(page)
        guard paymentsSetupReturn(back) == .refresh, fresh < paymentsSetupRefreshLimit else { break }
        fresh += 1
      }
    } catch {
      paymentsSetupError =
        (error as? ConsoleAPIError).flatMap { $0.status == 0 ? nil : $0.message }
        ?? "Payments setup could not start. Check the connection and try again."
      return
    }
    offerTapToPayWhenReady = true
    paymentsRecheck += 1
  }

  /// Asks Stripe for the store's account now (so readiness never waits on Stripe's webhook), then reads readiness
  /// again; while Stripe is still checking details already sent, keeps asking (`recheckPayments`) until it answers or
  /// the waits run out, when the row says Stripe is still checking and offers Check again.
  private func recheckPayments() async {
    let setup = PaymentsSetupAPI(api: context.api, hostID: hostID)
    let connection = CommerceTerminalConnection(api: context.api)
    paymentsRechecking = true
    paymentsWaitedOut = false
    defer { paymentsRechecking = false }
    let end = await AglynCommercePlugin.recheckPayments(
      // The owner's check; anyone else is refused, and readiness is still read.
      sync: { try await setup.sync() },
      readiness: { try await connection.readiness(hostID: hostID) },
      onChecking: { checkingPayments = $0 },
      onStatus: { paymentsStatus = $0 },
      onReadiness: { readiness = .ready($0) })
    switch end {
    case .ready: offerTapToPayIfReady()
    case .waitedOut: paymentsWaitedOut = true
    case .answered, .cancelled: break
    }
  }

  private func offerTapToPayIfReady() {
    guard offerTapToPayWhenReady else { return }
    offerTapToPayWhenReady = false
    if collector?.kinds.contains(.tapToPay) == true, collector?.state.isConnected != true { offerTapToPay = true }
  }

  private func load(fresh: Bool) async {
    if readiness.value == nil { readiness = .loading }
    do {
      let value = try await CommerceTerminalConnection(api: context.api).readiness(hostID: hostID)
      // Not ready, with a Stripe account: what was stored may be older than what Stripe says now, so Stripe is asked
      // once (the row says Checking… meanwhile, never a stale Needed), and kept asking while it is still checking.
      if value.asksStripeOnOpen, !paymentsRechecking, !settingUpPayments, scenePhase == .active {
        checkingPayments = true
        paymentsRecheck += 1
      }
      readiness = .ready(value)
    } catch {
      let message =
        (error as? CardReaderSetupError)?.message
        ?? ((error as? ConsoleAPIError).flatMap { $0.status == 0 ? nil : $0.message })
        ?? "Card readers could not be checked. Check the connection and try again."
      readiness = .failed(message)
    }
    list = try? await smart.list(refresh: fresh)
  }

  private func loadRegisters() async {
    let all: [PosRegister] = await withCheckedContinuation { continuation in
      var listening: FirestoreListening?
      var answered = false
      listening = context.firestore.listen(registersQuery(hostID)) { result in
        guard !answered else { return }
        answered = true
        listening?.remove()
        continuation.resume(returning: (try? result.get())?.map(posRegister) ?? [])
      }
    }
    registers = sortRegisters(all)
  }
}

/// This device's own reader: Tap to Pay on this iPhone, or a Bluetooth reader
/// near it. Find, pick, connect, then battery, software updates and
/// disconnect. Location is asked for only when the cashier connects one.
private struct DeviceReaderSection: View {
  let collector: CardCollector
  let controls: DeviceReaderControls
  let hostID: String
  let sessions: CardReaderSessionSource
  let ready: Bool
  @State private var busy = false
  @Environment(\.openURL) private var openURL

  var body: some View {
    Section {
      switch ownState {
      case .connected(let label, let kind, let testMode):
        AglynRow(
          label,
          subtitle: [
            testMode ? "Ready · test mode" : "Ready",
            readerBatteryText(controls.connectedReader?.batteryLevel, charging: controls.connectedReader?.charging ?? false),
            controls.connectedReader?.softwareVersion.map { "Software \($0)" },
          ].compactMap { $0 }.joined(separator: " · "),
          systemImage: kind == .tapToPay ? "wave.3.right" : "creditcard.and.123"
        ) {
          StatusChip("Connected", tone: .success)
        }
        .accessibilityIdentifier("device-reader-connected")
        updateRow
        Button("Disconnect", role: .destructive) { run { await controls.forget() } }
          .disabled(busy || controls.update?.progress != nil)
          .accessibilityIdentifier("device-reader-disconnect")
      case .connecting(let what):
        AglynRow(what, subtitle: "Keep the reader on and close by.", systemImage: "wave.3.right") { ProgressView() }
      case .unavailable, .disconnected:
        if case .unavailable(let reason) = collector.state {
          AglynNotice(reason, tone: .warning)
        }
        ForEach(collector.kinds.filter { $0 != .tapToPay }, id: \.self) { kind in
          Button {
            // Not `run`: a search lasts until Stop or its timeout, and the readers it
            // lists must be connectable meanwhile (connecting ends the search).
            Task { await controls.discover(kind, hostID: hostID, sessions: sessions) }
          } label: {
            AglynRow(
              kind == .tapToPay ? "Set up Tap to Pay on iPhone" : "Find Bluetooth readers",
              subtitle: DeviceCardCollector.detail(kind),
              systemImage: kind == .tapToPay ? "wave.3.right" : "antenna.radiowaves.left.and.right")
          }
          .buttonStyle(.aglynRow)
          .disabled(busy || isSearching || !ready)
          .accessibilityIdentifier(kind == .tapToPay ? "device-reader-tap-to-pay" : "device-reader-bluetooth")
        }
      }
      discoveryRows
    } header: {
      Text("This device")
    } footer: {
      if !collector.state.isConnected {
        Text("Aglyn POS asks for location when you connect a reader (card networks require the location of in-person payments), and for Bluetooth when it looks for one.")
      }
    }
  }

  private var isSearching: Bool {
    if case .searching = controls.discovery { return true }
    return false
  }

  /// The reader state this section shows: Tap to Pay on iPhone has a section of its own.
  private var ownState: CardCollectorState {
    switch collector.state {
    case .connected(_, .tapToPay, _): .disconnected
    case .connecting where isTapToPayConnecting: .disconnected
    default: collector.state
    }
  }

  private var isTapToPayConnecting: Bool {
    if case .searching(.tapToPay, _) = controls.discovery { return true }
    if case .connecting(let words) = collector.state { return words.contains(TapToPayIPhone.title) }
    return false
  }

  @ViewBuilder private var updateRow: some View {
    if let update = controls.update {
      if let progress = update.progress {
        VStack(alignment: .leading, spacing: AglynSpace.one) {
          Text("Updating the reader… keep it on and nearby.").font(AglynFont.subheadline)
          ProgressView(value: progress)
        }
        .accessibilityIdentifier("device-reader-updating")
      } else {
        AglynNotice(
          (update.required
            ? "This reader needs a software update before its next payment."
            : "A software update is ready for this reader.")
            + (update.duration.map { " It takes \($0)." } ?? ""),
          tone: update.required ? .warning : .info, actionTitle: "Install update"
        ) {
          run { await controls.installUpdate() }
        }
        .accessibilityIdentifier("device-reader-update")
      }
    }
  }

  @ViewBuilder private var discoveryRows: some View {
    switch controls.discovery {
    case .idle:
      EmptyView()
    // Tap to Pay on iPhone's own search and failures show in its section.
    case .searching(.tapToPay, _), .found(.tapToPay, _):
      EmptyView()
    case .failed(let message) where message == controls.tapToPayNotice?.message:
      EmptyView()
    case .failed(let message):
      AglynNotice(message, tone: .error)
      if message == readerLocationRefused {
        Button("Open Settings") { openSettings() }
      }
    case .searching(let kind, let readers):
      HStack(spacing: AglynSpace.one) {
        ProgressView()
        Text(kind == .tapToPay ? "Starting Tap to Pay…" : "Looking for card readers…").foregroundStyle(.secondary)
        Spacer()
        Button("Stop looking") { Task { await controls.cancelDiscovery() } }.buttonStyle(.borderless)
      }
      choices(readers)
    case .found(let kind, let readers):
      if readers.isEmpty {
        Text(
          kind == .tapToPay
            ? "Tap to Pay is not available on this iPhone."
            : "No card reader answered. Turn the reader on, keep it close and try again."
        )
        .foregroundStyle(.secondary)
      }
      choices(readers)
    }
  }

  private func choices(_ readers: [DeviceReader]) -> some View {
    ForEach(readers) { reader in
      AglynRow(
        reader.label,
        subtitle: ([reader.kind == .tapToPay ? "This iPhone" : "Bluetooth"] + [readerBatteryText(reader.batteryLevel)].compactMap { $0 })
          .joined(separator: " · "),
        systemImage: reader.kind == .tapToPay ? "wave.3.right" : "creditcard.and.123"
      ) {
        Button("Connect") { run { await controls.connect(to: reader, hostID: hostID, sessions: sessions) } }
          .buttonStyle(.aglynProminent)
          .disabled(busy)
          .accessibilityIdentifier("device-reader-connect-\(reader.id)")
      }
    }
  }

  private func run(_ work: @escaping () async -> Void) {
    guard !busy else { return }
    busy = true
    Task {
      await work()
      busy = false
    }
  }

  private func openSettings() {
    #if canImport(UIKit)
      if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    #endif
  }
}

/// Pairs a smart reader the merchant bought: the code its screen shows, a
/// name, the register it serves, and the store's address when the site has
/// no reader location yet.
struct PairReaderSheet: View {
  let api: SmartReadersAPI
  let registers: [PosRegister]
  let needsAddress: Bool
  let done: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var code = ""
  @State private var label = ""
  @State private var registerID = ""
  @State private var address = ReaderAddress()
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("Pairing code", text: $code)
            .autocorrectionDisabled()
            #if os(iOS)
              .textInputAutocapitalization(.never)
            #endif
            .accessibilityIdentifier("reader-code")
          TextField("Name, like Front counter", text: $label).accessibilityIdentifier("reader-name")
          if !registers.isEmpty {
            Picker("Register", selection: $registerID) {
              Text("Any register").tag("")
              ForEach(registers) { Text($0.name).tag($0.id) }
            }
          }
        } footer: {
          Text("On the reader, open Settings and choose Generate pairing code, then type the code it shows.")
        }
        if needsAddress { ReaderAddressFields(address: $address) }
        if let error { Section { AglynNotice(error, tone: .error) } }
      }
      .formStyle(.grouped)
      .navigationTitle("Pair a reader")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Pair") { Task { await pair() } }
            .accessibilityIdentifier("reader-pair-confirm")
            .disabled(checkReaderPairing(code: code, address: needsAddress ? address : nil) != nil || busy)
        }
      }
    }
  }

  private func pair() async {
    busy = true
    error = nil
    do {
      try await api.pair(code: code, label: label, registerID: registerID, address: needsAddress ? address : nil)
      done()
    } catch {
      self.error = (error as? ConsoleAPIError)?.message ?? "The reader could not be paired. Try again."
    }
    busy = false
  }
}

/// The address fields the pairing and the store's address share.
struct ReaderAddressFields: View {
  @Binding var address: ReaderAddress

  var body: some View {
    Section {
      TextField("Street", text: $address.line1).accessibilityIdentifier("reader-street")
      TextField("City", text: $address.city).accessibilityIdentifier("reader-city")
      TextField("State", text: $address.state).accessibilityIdentifier("reader-state")
      TextField("Postal code", text: $address.postalCode).accessibilityIdentifier("reader-postal")
      TextField("Country", text: $address.country).accessibilityIdentifier("reader-country")
    } header: {
      Text("Where the reader is used")
    } footer: {
      Text("Stripe sets card readers up for this address's country.")
    }
  }
}

/// The store's reader address on its own, for a store that takes cards on Tap to Pay or a Bluetooth reader and pairs
/// no smart reader: the same fields and checks as the pairing's address, saved as the store's Terminal Location.
/// Saves the store's reader address, then has this device's reader read the store again, so its notice that asked for
/// the address goes at once rather than at the next Find or Set up press.
@MainActor
func saveReaderAddress(
  _ address: ReaderAddress, save: (ReaderAddress) async throws -> Void, controls: DeviceReaderControls?, hostID: String,
  sessions: CardReaderSessionSource
) async throws {
  try await save(address)
  await controls?.storeSetupChanged(hostID: hostID, sessions: sessions)
}

struct ReaderAddressSheet: View {
  let save: (ReaderAddress) async throws -> Void
  let done: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var address = ReaderAddress()
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        ReaderAddressFields(address: $address)
        if let error { Section { AglynNotice(error, tone: .error) } }
      }
      .formStyle(.grouped)
      .navigationTitle("Add address")
      #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") { Task { await submit() } }
            .accessibilityIdentifier("reader-address-save")
            .disabled(checkReaderAddress(address) != nil || busy)
        }
      }
    }
  }

  private func submit() async {
    busy = true
    error = nil
    do {
      try await save(address)
      done()
    } catch {
      self.error = setupFailureMessage(error)
    }
    busy = false
  }
}

/// Renames a smart reader, as the console's Rename does.
struct RenameReaderSheet: View {
  let api: SmartReadersAPI
  let reader: PosReaderRow
  let done: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var label = ""
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        TextField("Name", text: $label)
        if let error { AglynNotice(error, tone: .error) }
      }
      .formStyle(.grouped)
      .navigationTitle("Rename reader")
      .onAppear { label = reader.label }
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save") {
            Task {
              busy = true
              do {
                try await api.update(readerID: reader.id, label: label)
                done()
              } catch {
                self.error = (error as? ConsoleAPIError)?.message ?? "The reader could not be renamed. Try again."
              }
              busy = false
            }
          }
          .disabled(label.trimmingCharacters(in: .whitespaces).isEmpty || busy)
        }
      }
    }
  }
}

/// Tap to Pay on iPhone, in a section of its own (Apple 3.6, 3.9.1, 4.3): whether it is ready, its setup progress,
/// setting it up outside checkout, and Apple's own guide to taking payments at any time.
private struct TapToPaySection: View {
  let collector: CardCollector
  let controls: DeviceReaderControls
  let hostID: String
  let sessions: CardReaderSessionSource
  let ready: Bool
  /// The store's payments (its Stripe account) are ready; nil while they load. Tap to Pay never reads Ready without.
  let paymentsReady: Bool?
  /// Start the setup as soon as the store is ready, as a press of Set up Tap to Pay on iPhone does (the announcement's
  /// "Enable now").
  var startSetUp = false
  @State private var busy = false
  @State private var startedSetUp = false
  @State private var guideError: String?

  private var connected: Bool {
    if case .connected(_, .tapToPay, _) = collector.state { return true }
    return false
  }

  private var progress: Double? {
    guard case .connecting(let words) = collector.state, words.contains(TapToPayIPhone.title) else { return nil }
    return controls.update?.progress ?? 0
  }

  /// What the row shows: never Ready while this store's payments are not ready (`tapToPayRow`).
  private var row: TapToPayRow {
    tapToPayRow(connected: connected, progress: progress, paymentsReady: paymentsReady, storeReady: ready)
  }

  var body: some View {
    Section {
      switch row {
      case .ready:
        AglynRow(
          TapToPayIPhone.title, subtitle: "Customers tap a card or phone on this iPhone.",
          systemImage: TapToPayIPhone.symbol
        ) {
          StatusChip("Ready", tone: .success)
        }
        .accessibilityIdentifier("tap-to-pay-ready")
      case .preparing(let progress):
        AglynRow(
          TapToPayIPhone.title, subtitle: "Setting up this iPhone to take cards…", systemImage: TapToPayIPhone.symbol
        ) {
          StatusChip("\(Int((progress * 100).rounded()))%", tone: .info)
        }
        ProgressView(value: progress)
          .accessibilityIdentifier("tap-to-pay-preparing")
      case .checking:
        AglynRow(TapToPayIPhone.title, subtitle: DeviceCardCollector.detail(.tapToPay), systemImage: TapToPayIPhone.symbol) {
          StatusChip("Checking…", tone: .info)
        }
        .accessibilityIdentifier("tap-to-pay-checking")
      case .needsPayments:
        AglynRow(
          TapToPayIPhone.title, subtitle: "Not available until payments are set up.", systemImage: TapToPayIPhone.symbol)
          .accessibilityIdentifier("tap-to-pay-needs-payments")
      case .setUp(let enabled):
        if let notice = controls.tapToPayNotice {
          AglynNotice(notice.message, tone: .warning)
        }
        Button {
          setUp()
        } label: {
          AglynRow(
            "Set up \(TapToPayIPhone.title)", subtitle: DeviceCardCollector.detail(.tapToPay),
            systemImage: TapToPayIPhone.symbol)
        }
        .buttonStyle(.aglynRow)
        .disabled(busy || !enabled)
        .accessibilityIdentifier("device-reader-tap-to-pay")
      }
      #if os(iOS) && canImport(ProximityReader)
        Button {
          Task { guideError = await TapToPayEducation.present() }
        } label: {
          AglynRow("How to accept payments", subtitle: "Cards, phones and watches, and PIN entry", systemImage: "book")
        }
        .buttonStyle(.aglynRow)
        .accessibilityIdentifier("tap-to-pay-education")
        if let guideError { AglynNotice(guideError, tone: .error) }
      #endif
    } header: {
      Text(TapToPayIPhone.title)
    } footer: {
      Text(
        row == .ready
          ? "Apple’s own guide opens from How to accept payments. \(TapToPayIPhone.title) needs iOS \(TapToPayIPhone.minimumOSMajor) or later."
          : "\(TapToPayIPhone.title) is ready to take cards as soon as setup finishes. Keep the app open.")
    }
    .task(id: ready) {
      guard startSetUp, ready, !startedSetUp, !connected, progress == nil else { return }
      startedSetUp = true
      setUp()
    }
  }

  private func setUp() {
    guard !busy else { return }
    busy = true
    Task {
      // Asked here, well before a sale: whether the app may say when a card was not approved while it was away.
      await PosCardNotifier.askPermission()
      _ = await collector.connect(hostID: hostID, kind: .tapToPay, sessions: sessions)
      busy = false
    }
  }
}
