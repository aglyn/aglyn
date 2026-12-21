// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

#if os(iOS) && canImport(StripeTerminal)
  import AglynHardware
  import CoreLocation
  import Foundation
  import Observation
  import StripeTerminal
  import UIKit

  /*
   * THIS DEVICE'S READER, THROUGH THE STRIPE TERMINAL SDK.
   *
   * Tap to Pay on iPhone, or a Bluetooth reader (Stripe M2, WisePad 3) near
   * the iPhone or iPad. The collect sequence and every word the cashier reads
   * live in AglynHardware (`collectCardPayment`, tested with a fake); this
   * file only binds the SDK to it. Aglyn POS alone links the SDK, and only on
   * iPhone and iPad: it publishes this collector as `DeviceCardReaders.shared`
   * at launch, and the commerce plugin's register, readers screen and kiosk
   * (and a booking paid at the counter) see only `CardCollector` and
   * `DeviceReaderControls`. The Aglyn app links no card reader SDK.
   *
   * Nothing is asked of the person until they choose to connect a reader on
   * the readers screen: location (card networks require it for in-person
   * payments) is asked then, and Bluetooth by the SDK as it scans. Opening the
   * register only reconnects the reader connected last time, and only when
   * those permissions were already given.
   *
   * Connection tokens come from `commerce/pos-terminal-connection-token` for
   * the site's Terminal Location. In test mode the SDK's simulated readers
   * answer, so the register is exercised without hardware; Tap to Pay on
   * iPhone is the exception on a physical iPhone, which uses its real reader
   * in test mode too (`tapToPayDiscoversSimulatedReader`), so Apple's own
   * screens appear in a development build. Card-present
   * payments settle on the platform account: the connection never sets
   * `onBehalfOf`, and the server's intent alone decides where money goes.
   *
   * WITH NO CONNECTION (AGL-4039) a Bluetooth reader still takes cards: the
   * app creates the intent itself (`OfflineTerminalPort`, the sequence in
   * AglynHardware) and the SDK stores the card until a connection returns,
   * then forwards it and tells `OfflineDelegate`, which writes the outcome to
   * the device's forward ledger for the register. The site's Location and
   * merchant name are remembered per site, so the SDK can start and the
   * reader can reconnect while the console cannot be reached.
   */

  /// No connection token to hand the SDK, or no reader where one was expected.
  private enum ReaderSetupError: Error, LocalizedError {
    case notSetUp
    var errorDescription: String? { "Card readers are not set up for this store yet." }
  }

  /// The SDK asks for a connection token whenever it needs one; the site's
  /// session source mints it. The first token of a site is the one the setup
  /// already fetched, so it is not minted twice.
  private final class TerminalTokens: NSObject, ConnectionTokenProvider, @unchecked Sendable {
    var hostID: String?
    var sessions: CardReaderSessionSource?
    var prefetched: String?

    func fetchConnectionToken(_ completion: @escaping ConnectionTokenCompletionBlock) {
      if let token = prefetched {
        prefetched = nil
        return completion(token, nil)
      }
      guard let hostID, let sessions else {
        return completion(nil, ReaderSetupError.notSetUp as NSError)
      }
      Task {
        do {
          completion(try await sessions.session(hostID: hostID).secret, nil)
        } catch {
          completion(nil, error as NSError)
        }
      }
    }
  }

  /// Location, asked for when the person connects a reader and answered by the system prompt.
  @MainActor
  private final class LocationAsk: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var waiting: [CheckedContinuation<CLAuthorizationStatus, Never>] = []

    override init() {
      super.init()
      manager.delegate = self
    }

    var status: CLAuthorizationStatus { manager.authorizationStatus }

    var allowed: Bool { status == .authorizedWhenInUse || status == .authorizedAlways }

    func request() async -> CLAuthorizationStatus {
      guard status == .notDetermined else { return status }
      return await withCheckedContinuation { continuation in
        waiting.append(continuation)
        if waiting.count == 1 { manager.requestWhenInUseAuthorization() }
      }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
      let status = manager.authorizationStatus
      guard status != .notDetermined else { return }
      Task { @MainActor in
        let answered = self.waiting
        self.waiting = []
        for continuation in answered { continuation.resume(returning: status) }
      }
    }
  }

  /// The SDK's delegate callbacks, handed to the collector on the main actor.
  private final class TerminalEvents: NSObject, DiscoveryDelegate, TapToPayReaderDelegate, MobileReaderDelegate,
    OfflineDelegate, @unchecked Sendable
  {
    weak var collector: StripeTerminalCollector?
    var onDiscovered: (([Reader]) -> Void)?

    private func send(_ body: @escaping @MainActor (StripeTerminalCollector) -> Void) {
      Task { @MainActor [weak collector] in if let collector { body(collector) } }
    }

    func terminal(_ terminal: Terminal, didUpdateDiscoveredReaders readers: [Reader]) {
      let handler = onDiscovered
      Task { @MainActor in handler?(readers) }
    }

    func reader(_ reader: Reader, didDisconnect reason: DisconnectReason) {
      send { $0.didDisconnect() }
    }

    func reader(_ reader: Reader, didStartReconnect cancelable: Cancelable, disconnectReason: DisconnectReason) {
      send { $0.didStartReconnect() }
    }

    func readerDidSucceedReconnect(_ reader: Reader) {
      send { $0.didConnect(reader) }
    }

    func readerDidFailReconnect(_ reader: Reader) {
      send { $0.didDisconnect() }
    }

    func reader(_ reader: Reader, didRequestReaderInput inputOptions: ReaderInputOptions) {
      // The ways the reader takes the card right now: a large tap can ask for the chip instead (AGL-4039).
      var ways: [String] = []
      if inputOptions.contains(.tapCard) { ways.append("TAP") }
      if inputOptions.contains(.insertCard) { ways.append("INSERT") }
      if inputOptions.contains(.swipeCard) { ways.append("SWIPE") }
      let words = readerInputPrompt(ways)
      send { $0.prompt = words }
    }

    func reader(_ reader: Reader, didRequestReaderDisplayMessage displayMessage: ReaderDisplayMessage) {
      let words = readerPrompt(Self.displayName(displayMessage))
      send { $0.prompt = words }
    }

    func reader(_ reader: Reader, didStartInstallingUpdate update: ReaderSoftwareUpdate, cancelable: Cancelable?) {
      let offered = readerUpdate(update)
      send { $0.updateStarted(offered) }
    }

    func reader(_ reader: Reader, didReportReaderSoftwareUpdateProgress progress: Float) {
      send { $0.updateProgress(Double(progress)) }
    }

    func reader(_ reader: Reader, didFinishInstallingUpdate update: ReaderSoftwareUpdate?, error: Error?) {
      let failed = error.map { friendlyConnectError(code: terminalError($0).code, message: $0.localizedDescription) }
      send { $0.updateFinished(reader, failed: failed) }
    }

    func reader(_ reader: Reader, didReportAvailableUpdate update: ReaderSoftwareUpdate) {
      let offered = readerUpdate(update)
      send { $0.update = offered }
    }

    func reader(_ reader: Reader, didReportBatteryLevel batteryLevel: Float, status: BatteryStatus, isCharging: Bool) {
      send { $0.batteryChanged(Double(batteryLevel), charging: isCharging) }
    }

    /// Apple's Tap to Pay on iPhone terms were accepted on this device: Apple's education follows (Apple 4.2).
    func tapToPayReaderDidAcceptTermsOfService(_ reader: Reader) {
      send { $0.termsAccepted() }
    }

    // MARK: OfflineDelegate (AGL-4039)

    func terminal(_ terminal: Terminal, didChange offlineStatus: OfflineStatus) {}

    func terminal(_ terminal: Terminal, didForwardPaymentIntent intent: PaymentIntent, error: Error?) {
      let forward = offlineForward(intent, error: error)
      send { $0.forwarded(forward) }
    }

    func terminal(_ terminal: Terminal, didReportForwardingError error: Error) {
      // A forward that failed without naming its payment is retried by the SDK; nothing to record.
    }

    static func displayName(_ message: ReaderDisplayMessage) -> String {
      switch message {
      case .retryCard: "RETRY_CARD"
      case .insertCard: "INSERT_CARD"
      case .insertOrSwipeCard: "INSERT_OR_SWIPE_CARD"
      case .swipeCard: "SWIPE_CARD"
      case .removeCard: "REMOVE_CARD"
      case .multipleContactlessCardsDetected: "MULTIPLE_CONTACTLESS_CARDS_DETECTED"
      case .tryAnotherReadMethod: "TRY_ANOTHER_READ_METHOD"
      case .tryAnotherCard: "TRY_ANOTHER_CARD"
      case .cardRemovedTooEarly: "CARD_REMOVED_TOO_EARLY"
      @unknown default: ""
      }
    }
  }

  /// The SDK's error codes the shared words know, by their names in the
  /// Kotlin kit; anything else keeps its number.
  /// What the SDK's forward of a stored card became, for the register's ledger.
  private func offlineForward(_ intent: PaymentIntent, error: Error?) -> OfflineCardForward? {
    guard let saleKey = intent.metadata?["saleKey"], !saleKey.isEmpty else { return nil }
    let status = intent.stripeId == nil ? nil : terminalIntent(intent).status
    let present = intent.latestCharge?.paymentMethodDetails?.cardPresent
    let stored = intent.offlineDetails?.cardPresentDetails
    return OfflineCardForward(
      saleKey: saleKey, paymentIntentID: intent.stripeId,
      status: offlineForwardStatus(intentID: intent.stripeId, status: error == nil ? status : "requires_payment_method"),
      message: error.map { terminalError($0).apiMessage ?? $0.localizedDescription },
      brand: present?.brand ?? stored?.brand, last4: present?.last4 ?? stored?.last4)
  }

  /// The reader's intent as the offline sequence reads it.
  private func offlineIntent(_ intent: PaymentIntent) -> OfflineTerminalIntent {
    let present = intent.latestCharge?.paymentMethodDetails?.cardPresent
    let stored = intent.offlineDetails?.cardPresentDetails
    return OfflineTerminalIntent(
      id: intent.stripeId, status: terminalIntent(intent).status, amountCents: Int(intent.amount),
      storedOffline: intent.offlineDetails?.requiresUpload == true, saleKey: intent.metadata?["saleKey"],
      brand: present?.brand ?? stored?.brand, last4: present?.last4 ?? stored?.last4)
  }

  /// What the reader needs of a site to start with no connection: its Location, name and mode, as last seen online.
  private struct RememberedSite: Codable {
    let locationID: String
    let merchantName: String
    let testMode: Bool
  }

  private let terminalErrorNames: [Int: String] = [
    1100: "NOT_CONNECTED_TO_READER", 2020: "CANCELED", 2320: "BLUETOOTH_DISABLED",
    2321: "BLUETOOTH_ACCESS_DENIED", 2330: "BLUETOOTH_SCAN_TIMED_OUT", 3010: "READER_BUSY",
    3850: "UNSUPPORTED_READER_VERSION", 4020: "READER_CONNECTED_TO_ANOTHER_DEVICE",
    6000: "DECLINED_BY_STRIPE_API", 6500: "DECLINED_BY_READER",
    // Cards taken offline (AGL-4039): worded by AglynHardware's `offlineCardErrorMessage`, never the SDK's own text.
    2860: "OFFLINE_PAYMENTS_DATABASE_TOO_LARGE", 2890: "AMOUNT_EXCEEDS_MAX_OFFLINE_AMOUNT", 3971: "TAP_TO_PAY_READER_OFFLINE_MODE_NOT_ALLOWED",
    6901: "INTERAC_NOT_SUPPORTED_OFFLINE", 6902: "OFFLINE_AND_CARD_EXPIRED", 6903: "OFFLINE_TRANSACTION_DECLINED",
    6905: "ONLINE_PIN_NOT_SUPPORTED_OFFLINE", 10106: "NOT_CONNECTED_TO_INTERNET_AND_OFFLINE_BEHAVIOR_REQUIRE_ONLINE",
    // No answer in time, from the reader or the network: told as a timeout (AglynHardware's `cardCollectTimedOut`, Apple 5.9).
    2830: "CARD_READ_TIMED_OUT", 9000: "NOT_CONNECTED_TO_INTERNET", 9010: "REQUEST_TIMED_OUT", 9040: "NETWORK_ERROR",
    9041: "TAP_TO_PAY_INTERNAL_NETWORK_ERROR",
    // Tap to Pay on iPhone: worded by AglynHardware's `tapToPayNotice`.
    2910: "UNSUPPORTED_MOBILE_DEVICE_CONFIGURATION", 2920: "PASSCODE_NOT_ENABLED",
    2960: "TAP_TO_PAY_READER_TOS_ACCEPTANCE_REQUIRES_ICLOUD_SIGN_IN", 2970: "TAP_TO_PAY_READER_TOS_ACCEPTANCE_CANCELED",
    3100: "NFC_DISABLED", 3905: "TAP_TO_PAY_READER_REQUEST_INTERRUPTED", 3910: "TAP_TO_PAY_READER_FAILED_TO_PREPARE",
    3920: "TAP_TO_PAY_READER_DEVICE_BANNED", 3930: "TAP_TO_PAY_READER_TOS_NOT_YET_ACCEPTED",
    3940: "TAP_TO_PAY_READER_TOS_ACCEPTANCE_FAILED", 3950: "TAP_TO_PAY_READER_MERCHANT_BLOCKED",
    3960: "TAP_TO_PAY_READER_INVALID_MERCHANT", 3970: "TAP_TO_PAY_READER_ACCOUNT_DEACTIVATED",
  ]

  private func terminalError(_ error: Error, intent: PaymentIntent? = nil) -> TerminalError {
    let ns = error as NSError
    let confirm = error as? ConfirmPaymentIntentError
    return TerminalError(
      code: terminalErrorNames[ns.code] ?? terminalCancelAndTimeoutErrorNames[ns.code] ?? "ERROR_\(ns.code)",
      message: ns.localizedDescription,
      declineCode: confirm?.declineCode ?? confirm?.apiError?.declineCode,
      apiMessage: confirm?.apiError?.message,
      intent: (confirm?.paymentIntent ?? intent).map(terminalIntent))
  }

  private func terminalIntent(_ intent: PaymentIntent) -> TerminalIntent {
    let status =
      switch intent.status {
      case .requiresPaymentMethod: "requires_payment_method"
      case .requiresConfirmation: "requires_confirmation"
      case .requiresAction: "requires_action"
      case .requiresCapture: "requires_capture"
      case .processing: "processing"
      case .canceled: "canceled"
      case .succeeded: "succeeded"
      case .requiresReauthorization: "requires_reauthorization"
      @unknown default: "unknown"
      }
    return TerminalIntent(
      id: intent.stripeId ?? "", status: status, amountCents: Int(intent.amount),
      tipCents: intent.amountTip?.intValue ?? 0)
  }

  private func deviceTypeName(_ type: DeviceType) -> String {
    switch type {
    case .stripeM2: "STRIPE_M2"
    case .wisePad3: "WISEPAD_3"
    case .chipper2X: "CHIPPER_2X"
    case .tapToPay: "TAP_TO_PAY_DEVICE"
    default: Terminal.stringFromDeviceType(type)
    }
  }

  private func readerKind(_ type: DeviceType) -> CardCollectorKind? {
    switch type {
    case .tapToPay: .tapToPay
    case .stripeM2, .wisePad3, .chipper2X: .bluetooth
    default: nil
    }
  }

  private func readerUpdate(_ update: ReaderSoftwareUpdate) -> ReaderUpdate {
    ReaderUpdate(
      required: updateIsDue(requiredAt: update.requiredAt), version: update.deviceSoftwareVersion,
      duration: ReaderSoftwareUpdate.string(from: update.durationEstimate))
  }

  /// The SDK reader as the screens see it.
  private func deviceReader(_ reader: Reader) -> DeviceReader {
    let kind = readerKind(reader.deviceType) ?? .bluetooth
    let type = deviceTypeName(reader.deviceType)
    return DeviceReader(
      id: readerID(reader),
      label: deviceReaderLabel(
        kind: kind, deviceType: type, label: reader.label, serial: reader.serialNumber, simulated: reader.simulated),
      kind: kind, simulated: reader.simulated, batteryLevel: reader.batteryLevel?.doubleValue,
      charging: reader.isCharging?.boolValue ?? false, deviceType: type, softwareVersion: reader.deviceSoftwareVersion)
  }

  private func readerID(_ reader: Reader) -> String {
    reader.serialNumber.isEmpty ? (reader.stripeId ?? deviceTypeName(reader.deviceType)) : reader.serialNumber
  }

  @MainActor
  @Observable
  final class StripeTerminalCollector: CardCollector, DeviceReaderControls, TerminalPaymentPort, OfflineCardCollector,
    OfflineTerminalPort
  {
    static let shared = StripeTerminalCollector()

    private(set) var state: CardCollectorState = .disconnected
    fileprivate(set) var prompt: String?
    /// The card was read and the payment is being confirmed (Apple 5.8): the register's card step shows it processing.
    private(set) var processing = false
    let kinds: [CardCollectorKind]
    private(set) var discovery: ReaderDiscovery = .idle
    private(set) var connectedReader: DeviceReader?
    fileprivate(set) var update: ReaderUpdate?
    /// Why Tap to Pay on iPhone could not connect last time, for what a screen shows. Never decides whether the SDK is
    /// asked again: every press and every warm-up connects afresh, and Apple answers through the SDK (Apple 1.6).
    private(set) var tapToPayNotice: TapToPayNotice?
    /// Apple's terms were just accepted here; the register shows Apple's education, then clears it.
    private(set) var tapToPayTermsJustAccepted = false
    /// Whether this person may accept Apple's terms (`tapToPayTermsPermitted`: the store's owner and admins, and Aglyn
    /// staff); a warm-up never shows them.
    @ObservationIgnored private var termsPermitted = false
    /// A warm-up is under way: a second one (the register's `start` and its context load both ask) waits for none and
    /// does nothing, so only one silent connect can be in flight.
    @ObservationIgnored private var warming = false
    /// Counts Apple's terms accepted on this device, so a connect knows whether they were accepted during it.
    @ObservationIgnored private var termsAcceptances = 0
    /// The kind being connected, so Tap to Pay's setup reads as its own and not as a reader update.
    @ObservationIgnored private var connectingKind: CardCollectorKind?
    private var osMajor: Int { ProcessInfo.processInfo.operatingSystemVersion.majorVersion }
    /// Tap to Pay on iPhone through the SDK's simulated reader: on the Simulator, or when a debug build asks with
    /// `-AglynSimulatedReader YES`, in test mode only. A physical iPhone uses its real reader (Apple's screens).
    private var tapToPaySimulated: Bool {
      #if targetEnvironment(simulator)
        let onSimulator = true
      #else
        let onSimulator = false
      #endif
      #if DEBUG
        let asked = UserDefaults.standard.bool(forKey: "AglynSimulatedReader")
      #else
        let asked = false
      #endif
      return tapToPayDiscoversSimulatedReader(testMode: testMode, onSimulator: onSimulator, askedForSimulated: asked)
    }

    @ObservationIgnored private let tokens = TerminalTokens()
    @ObservationIgnored private let events = TerminalEvents()
    @ObservationIgnored private let location = LocationAsk()
    @ObservationIgnored private let defaults = UserDefaults.standard
    /// The site the SDK's tokens are for, and what its session said.
    @ObservationIgnored private var siteID: String?
    @ObservationIgnored private var locationID: String?
    @ObservationIgnored private var merchantName = "Store"
    @ObservationIgnored private var testMode = false
    @ObservationIgnored private var deviceType: String?
    @ObservationIgnored private var intent: PaymentIntent?
    /// The intent of the card being taken offline (AGL-4039).
    @ObservationIgnored private var offlinePayment: PaymentIntent?
    @ObservationIgnored var onOfflineForward: (() -> Void)?
    @ObservationIgnored private let forwards = OfflineCardForwardLedger()
    @ObservationIgnored private var inFlight: Cancelable?
    /// Discovered SDK readers by id, so a pick maps back to the SDK object.
    @ObservationIgnored private var found: [String: Reader] = [:]
    @ObservationIgnored private var discovering: Cancelable?
    /// Bumped by each new discovery or connect, so a stale discovery's end does not overwrite a newer state.
    @ObservationIgnored private var generation = 0
    /// The signed-in person and store last reported (`follow`); nil until the app reports one.
    @ObservationIgnored private var scope: ReaderScope?
    /// Bumped each time the reader is let go, so a connect still under way for the previous person or store never lands.
    @ObservationIgnored private var scopeEpoch = 0

    private static let rememberedKind = "aglyn.pos.reader.kind"
    private static let rememberedReader = "aglyn.pos.reader.id"

    private init() {
      // Tap to Pay is on iPhone only; an iPad takes cards on a Bluetooth reader. And only in a build signed with Apple's
      // Tap to Pay entitlement (every iPhone build, Debug and Release, since Apple's publishing grant): a build signed
      // without it shows no option that can only fail.
      kinds =
        TapToPayIPhone.offered(onPhone: UIDevice.current.userInterfaceIdiom == .phone) ? [.tapToPay, .bluetooth] : [.bluetooth]
      events.collector = self
    }

    // MARK: Setup

    /// Points the SDK at `hostID` (initializing it once). False, with the
    /// state or the discovery saying why, when location is refused or the site
    /// is not set up for card readers. `ask` false never prompts.
    private func prepare(hostID: String, sessions: CardReaderSessionSource, ask: Bool) async -> Bool {
      if !location.allowed {
        guard ask else { return false }
        let answer = await location.request()
        if answer != .authorizedWhenInUse && answer != .authorizedAlways {
          discovery = .failed(readerLocationRefused)
          return false
        }
      }
      if siteID != hostID {
        await leaveOtherStore(hostID)
        siteID = hostID
        locationID = nil
      }
      tokens.hostID = hostID
      tokens.sessions = sessions
      if locationID == nil {
        do {
          let session = try await sessions.session(hostID: hostID)
          locationID = session.locationID
          merchantName = session.merchantDisplayName
          testMode = session.testMode
          tokens.prefetched = session.secret
          remember(site: hostID, RememberedSite(locationID: session.locationID, merchantName: session.merchantDisplayName, testMode: session.testMode))
        } catch let lost as CardReaderSetupError where lost.code == .unreachable {
          // No connection: start from what this site's reader last saw online, so a card can be stored (AGL-4039).
          guard let known = rememberedSite(hostID) else {
            state = .unavailable("Card readers are not set up for this store yet.")
            if ask { discovery = .failed("Connect once so the card reader can get ready to work offline.") }
            return false
          }
          locationID = known.locationID
          merchantName = known.merchantName
          testMode = known.testMode
        } catch {
          let words =
            (error as? CardReaderSetupError)?.message ?? (error as? LocalizedError)?.errorDescription
            ?? "Card readers are not set up for this store yet."
          state = .unavailable(words)
          if ask { discovery = .failed(words) }
          return false
        }
      }
      if !Terminal.isInitialized() {
        Terminal.initWithTokenProvider(tokens, delegate: nil, offlineDelegate: events, logLevel: .none)
      }
      // The simulated reader stores cards offline only when asked to (test mode).
      if testMode { Terminal.shared.simulatorConfiguration.offlineEnabled = true }
      if case .unavailable = state { state = .disconnected }
      return true
    }

    // MARK: DeviceReaderControls

    func discover(_ kind: CardCollectorKind, hostID: String, sessions: CardReaderSessionSource) async {
      guard kinds.contains(kind) else {
        discovery = .failed("This device cannot use that card reader.")
        return
      }
      if kind == .tapToPay, osMajor < TapToPayIPhone.minimumOSMajor {
        tapToPayNotice = .needsUpdate
        discovery = .failed(TapToPayNotice.needsUpdate.message)
        return
      }
      guard await prepare(hostID: hostID, sessions: sessions, ask: true) else { return }
      _ = await scan(kind, stopWhen: kind == .tapToPay ? { _ in true } : { _ in false })
    }

    /// Scans for `kind` and lists what it finds; ends at the SDK's timeout,
    /// on Stop, or as soon as `stopWhen` picks a reader. Returns the readers found.
    @discardableResult
    private func scan(_ kind: CardCollectorKind, stopWhen: @escaping (Reader) -> Bool) async -> [Reader] {
      await cancelDiscovery()
      generation += 1
      let mine = generation
      found = [:]
      discovery = .searching(kind, [])
      let config: DiscoveryConfiguration
      do {
        config =
          kind == .tapToPay
          ? try TapToPayDiscoveryConfigurationBuilder().setSimulated(tapToPaySimulated).build()
          : try BluetoothScanDiscoveryConfigurationBuilder().setSimulated(testMode).setTimeout(30).build()
      } catch {
        discovery = .failed(friendlyDiscoveryError(code: terminalError(error).code, message: error.localizedDescription))
        return []
      }
      let error: Error? = await withCheckedContinuation { continuation in
        events.onDiscovered = { [weak self] readers in
          guard let self, self.generation == mine else { return }
          let usable = readers.filter { readerKind($0.deviceType) == kind }
          for reader in usable { self.found[readerID(reader)] = reader }
          self.discovery = .searching(kind, usable.map(deviceReader))
          if usable.contains(where: stopWhen), let pending = self.discovering, !pending.completed {
            pending.cancel { _ in }
          }
        }
        discovering = Terminal.shared.discoverReaders(config, delegate: events) { error in
          Task { @MainActor in continuation.resume(returning: error) }
        }
      }
      // A newer discovery or connect took over: what it finds is its own, never this one's.
      guard generation == mine else { return [] }
      discovering = nil
      let list = Array(found.values)
      let code = error.map { terminalError($0).code } ?? ""
      if let error, code != "CANCELED", !(code == "BLUETOOTH_SCAN_TIMED_OUT" && !list.isEmpty) {
        discovery = .failed(friendlyDiscoveryError(code: code, message: error.localizedDescription))
      } else {
        discovery = .found(kind, list.map(deviceReader).sorted { $0.label < $1.label })
      }
      return list
    }

    func cancelDiscovery() async {
      guard let pending = discovering else { return }
      discovering = nil
      guard !pending.completed else { return }
      await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
        pending.cancel { _ in continuation.resume() }
      }
    }

    @discardableResult
    func connect(to reader: DeviceReader, hostID: String, sessions: CardReaderSessionSource) async -> Bool {
      guard await prepare(hostID: hostID, sessions: sessions, ask: true) else { return false }
      guard let sdkReader = found[reader.id] else {
        discovery = .failed("Find the reader again, then connect.")
        return false
      }
      return await connectSDK(sdkReader, kind: reader.kind, silent: false)
    }

    /// Connects `reader`. `silent` (a warm-up) never shows Apple's terms; a person's press shows them when they may
    /// accept them. Passed per call, never kept on the collector, so a warm-up under way cannot take the terms away from
    /// a press. A Tap to Pay connect whose terms were accepted during it and then failed as not ready yet is tried once
    /// more (`tapToPayRetriesAfterTerms`) when `retry`.
    private func connectSDK(_ reader: Reader, kind: CardCollectorKind, silent: Bool, retry: Bool = true) async -> Bool {
      guard let locationID else { return false }
      generation += 1
      let mine = generation
      let acceptancesBefore = termsAcceptances
      let epoch = scopeEpoch
      await cancelDiscovery()
      state = .connecting(kind == .tapToPay ? "Getting \(TapToPayIPhone.title) ready…" : "Connecting \(deviceReader(reader).label)…")
      connectingKind = kind
      defer { connectingKind = nil }
      do {
        let config: ConnectionConfiguration
        if kind == .tapToPay {
          // The store's owner and admins (and Aglyn staff) accept Apple's terms on a press; anyone else, or a warm-up,
          // never sees them.
          config = try TapToPayConnectionConfigurationBuilder(delegate: events, locationId: locationID)
            .setMerchantDisplayName(merchantName)
            .setTosAcceptancePermitted(termsPermitted && !silent)
            .build()
        } else {
          // A simulated Bluetooth reader stays at its own mock location.
          let builder = BluetoothConnectionConfigurationBuilder(
            delegate: events, locationId: reader.simulated ? (reader.locationId ?? locationID) : locationID)
          #if DEBUG
            // `-AglynSimulateReaderUpdate available|required` offers the simulated reader an update to install.
            switch UserDefaults.standard.string(forKey: "AglynSimulateReaderUpdate") {
            case "available": _ = builder.setTestReaderUpdate(.available(.firmware))
            case "required": _ = builder.setTestReaderUpdate(.required(.firmware))
            default: break
            }
          #endif
          config = try builder.build()
        }
        let connected = try await connectReader(reader, config)
        // The person or the store changed while it connected: the connection is the previous store's, never this one's.
        guard epoch == scopeEpoch else {
          await disconnectSDK()
          clearCachedCredentials()
          return false
        }
        if kind == .tapToPay { tapToPayNotice = nil }
        didConnect(connected)
        defaults.set(kind.rawValue, forKey: Self.rememberedKind)
        defaults.set(readerID(connected), forKey: Self.rememberedReader)
        discovery = .idle
        return true
      } catch {
        // A newer connect (a press after a warm-up, or the other way round) owns the state now: this one's failure is not
        // what the screen shows.
        guard generation == mine else { return false }
        // The reader was let go meanwhile: this failure belongs to the previous person or store.
        guard epoch == scopeEpoch else { return false }
        state = .disconnected
        let code = terminalError(error).code
        if kind == .tapToPay, retry {
          // Apple's acceptance reaches the collector as its own main-actor hop; let it land before it is counted.
          await Task.yield()
          if generation == mine,
            tapToPayRetriesAfterTerms(code: code, termsJustAccepted: termsAcceptances != acceptancesBefore)
          {
            state = .connecting("Getting \(TapToPayIPhone.title) ready…")
            if let again = await scan(.tapToPay, stopWhen: { _ in true }).first {
              return await connectSDK(again, kind: .tapToPay, silent: silent, retry: false)
            }
            if generation != mine + 1 { return false }
            state = .disconnected
          }
        }
        let notice = kind == .tapToPay ? noticeForTapToPay(code: code, termsPermitted: termsPermitted) : nil
        let words = notice?.message ?? friendlyConnectError(code: code, message: (error as NSError).localizedDescription)
        if kind == .tapToPay { tapToPayNotice = notice ?? .failed(words) }
        discovery = .failed(words)
        return false
      }
    }

    func forget() async {
      defaults.removeObject(forKey: Self.rememberedKind)
      defaults.removeObject(forKey: Self.rememberedReader)
      await disconnect()
    }

    func installUpdate() async {
      guard Terminal.isInitialized(), Terminal.shared.connectedReader != nil else { return }
      update = ReaderUpdate(progress: 0, required: update?.required ?? false, version: update?.version)
      Terminal.shared.installAvailableUpdate()
    }

    /// Gets the reader ready when the app opens or comes back to the front (Apple 1.5): the reader connected last
    /// time, else Tap to Pay on iPhone on an iPhone that can take it. Silent: no permission and no terms are asked for.
    /// Whether the terms are accepted is asked of Apple at every warm-up, whatever it answered before (Apple 1.6).
    /// One warm-up at a time: the guard holds through its awaits (the store's session, the scan), where the state alone
    /// does not show it under way. A press meanwhile wins: the warm-up's scan comes back empty and it does not connect.
    func warmUp(hostID: String, sessions: CardReaderSessionSource) async {
      await leaveOtherStore(hostID)
      guard !state.isConnected, !isConnecting, discovering == nil, !warming else { return }
      warming = true
      defer { warming = false }
      if defaults.string(forKey: Self.rememberedKind) != nil {
        await reconnectRemembered(hostID: hostID, sessions: sessions)
        return
      }
      guard kinds.contains(.tapToPay), osMajor >= TapToPayIPhone.minimumOSMajor, location.allowed else { return }
      guard await prepare(hostID: hostID, sessions: sessions, ask: false), !pressUnderWay else { return }
      if let first = await scan(.tapToPay, stopWhen: { _ in true }).first, !isConnecting, !state.isConnected {
        _ = await connectSDK(first, kind: .tapToPay, silent: true)
      }
      if !state.isConnected, !isConnecting { discovery = .idle }
    }

    func permitTapToPayTerms(_ permitted: Bool) { termsPermitted = permitted }

    private var isConnecting: Bool {
      if case .connecting = state { return true }
      return false
    }

    /// A press (or a search) started while a warm-up waited on the store's session: the warm-up leaves it alone rather
    /// than cancel its search.
    private var pressUnderWay: Bool { isConnecting || state.isConnected || discovering != nil }

    func storeSetupChanged(hostID: String, sessions: CardReaderSessionSource) async {
      await leaveOtherStore(hostID)
      guard !state.isConnected else { return }
      if case .failed = discovery { discovery = .idle }
      // The store's session is read again (a failed read left no location), and a reader that was unavailable for want
      // of the address becomes ready to set up.
      if siteID == hostID { locationID = nil }
      _ = await prepare(hostID: hostID, sessions: sessions, ask: false)
    }

    func clearTapToPayTermsJustAccepted() { tapToPayTermsJustAccepted = false }

    fileprivate func termsAccepted() {
      termsAcceptances += 1
      tapToPayTermsJustAccepted = true
      tapToPayNotice = nil
    }

    func reconnectRemembered(hostID: String, sessions: CardReaderSessionSource) async {
      await leaveOtherStore(hostID)
      guard !state.isConnected, location.allowed,
        let raw = defaults.string(forKey: Self.rememberedKind), let kind = CardCollectorKind(rawValue: raw),
        kinds.contains(kind)
      else { return }
      guard await prepare(hostID: hostID, sessions: sessions, ask: false), !pressUnderWay else { return }
      let remembered = defaults.string(forKey: Self.rememberedReader)
      let readers = await scan(kind) { kind == .tapToPay || readerID($0) == remembered }
      guard let match = readers.first(where: { kind == .tapToPay || readerID($0) == remembered }) else {
        if !isConnecting { discovery = .idle }
        return
      }
      // A press that started meanwhile owns the connect.
      guard !isConnecting, !state.isConnected else { return }
      _ = await connectSDK(match, kind: kind, silent: true)
      if !state.isConnected, !isConnecting { discovery = .idle }
    }

    // MARK: CardCollector

    /// Connects the first reader of `kind` discovery finds (the kiosk's one-button setup).
    @discardableResult
    func connect(hostID: String, kind: CardCollectorKind, sessions: CardReaderSessionSource) async
      -> CardCollectorState
    {
      guard kinds.contains(kind) else {
        state = .unavailable("This device cannot use that card reader.")
        return state
      }
      await leaveOtherStore(hostID)
      if siteID == hostID, state.isConnected { return state }
      if kind == .tapToPay, osMajor < TapToPayIPhone.minimumOSMajor {
        tapToPayNotice = .needsUpdate
        return state
      }
      // This press's answer is Apple's, read now through the SDK, never the last one kept here (Apple 1.6).
      if kind == .tapToPay { tapToPayNotice = nil }
      guard await prepare(hostID: hostID, sessions: sessions, ask: true) else {
        if case .failed(let words) = discovery, !state.isConnected { state = .unavailable(words) }
        return state
      }
      state = .connecting(kind == .tapToPay ? "Getting \(TapToPayIPhone.title) ready…" : "Looking for card readers…")
      guard let first = await scan(kind, stopWhen: { _ in true }).first else {
        if case .failed(let words) = discovery { state = .unavailable(words) } else { state = .disconnected }
        return state
      }
      if !(await connectSDK(first, kind: kind, silent: false)), case .failed(let words) = discovery {
        state = .unavailable(words)
      }
      return state
    }

    private func connectReader(_ reader: Reader, _ config: ConnectionConfiguration) async throws -> Reader {
      try await withCheckedThrowingContinuation { continuation in
        Terminal.shared.connectReader(reader, connectionConfig: config) { connected, error in
          if let connected { continuation.resume(returning: connected) } else {
            continuation.resume(throwing: error ?? ReaderSetupError.notSetUp)
          }
        }
      }
    }

    func disconnect() async {
      await cancelDiscovery()
      await disconnectSDK()
      didDisconnect()
    }

    private func disconnectSDK() async {
      guard Terminal.isInitialized(), Terminal.shared.connectedReader != nil else { return }
      await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
        Terminal.shared.disconnectReader { _ in continuation.resume() }
      }
    }

    /// The SDK's cached connection token and reader sessions, cleared so the next connect asks the next store for its
    /// own (SDK 6: `clearCachedCredentials() -> Result`; it fails while a reader is connected, so disconnect first).
    private func clearCachedCredentials() {
      guard Terminal.isInitialized() else { return }
      if case .failure(let error) = Terminal.shared.clearCachedCredentials() {
        #if DEBUG
          print("Aglyn: reader credentials not cleared: \(error as NSError)")
        #endif
      }
    }

    // MARK: Whose reader it is (AGL-4061)

    func follow(_ next: ReaderScope) async {
      let previous = scope
      scope = next
      guard readerScopeResets(from: previous, to: next) else { return }
      await letGo()
    }

    /// The SDK reader is a singleton, so a connection made for one store survives a sign-out, a Switch store or another
    /// account unless it is let go here: disconnected, its cached connection token cleared, and every per-store state
    /// forgotten. Whether this person may accept Apple's terms is not: each screen sets it again for its own store.
    func letGo() async {
      scopeEpoch += 1
      generation += 1
      await cancel()
      await cancelDiscovery()
      await disconnectSDK()
      clearCachedCredentials()
      siteID = nil
      locationID = nil
      merchantName = "Store"
      testMode = false
      tokens.hostID = nil
      tokens.sessions = nil
      tokens.prefetched = nil
      found = [:]
      intent = nil
      offlinePayment = nil
      didDisconnect()
      state = .disconnected
      discovery = .idle
      tapToPayNotice = nil
      tapToPayTermsJustAccepted = false
    }

    /// A call for another store than the one the reader was readied for lets the reader go first, whatever its state:
    /// a warm-up or a press never finds the previous store's connection and calls it this store's.
    private func leaveOtherStore(_ hostID: String) async {
      guard let siteID, siteID != hostID else { return }
      await letGo()
    }

    // MARK: SDK events

    private func remember(site hostID: String, _ site: RememberedSite) {
      if let data = try? JSONEncoder().encode(site) { defaults.set(data, forKey: "aglyn.pos.reader.site.\(hostID)") }
    }

    private func rememberedSite(_ hostID: String) -> RememberedSite? {
      guard let data = defaults.data(forKey: "aglyn.pos.reader.site.\(hostID)") else { return nil }
      return try? JSONDecoder().decode(RememberedSite.self, from: data)
    }

    fileprivate func forwarded(_ forward: OfflineCardForward?) {
      guard let forward else { return }
      forwards.record(forward)
      onOfflineForward?()
    }

    fileprivate func didConnect(_ reader: Reader) {
      let device = deviceReader(reader)
      connectedReader = device
      deviceType = device.deviceType
      state = .connected(label: device.label, kind: device.kind, testMode: reader.simulated || !reader.livemode)
      update = reader.availableUpdate.map(readerUpdate)
    }

    fileprivate func didStartReconnect() {
      state = .connecting("Reconnecting \(connectedReader?.label ?? "the card reader")…")
    }

    fileprivate func didDisconnect() {
      if state.isConnected || { if case .connecting = state { return true } else { return false } }() {
        state = .disconnected
      }
      connectedReader = nil
      deviceType = nil
      prompt = nil
      update = nil
    }

    fileprivate func batteryChanged(_ level: Double, charging: Bool) {
      connectedReader?.batteryLevel = level
      connectedReader?.charging = charging
    }

    fileprivate func updateStarted(_ offered: ReaderUpdate) {
      update = ReaderUpdate(progress: 0, required: offered.required, version: offered.version, duration: offered.duration)
      prompt =
        connectingKind == .tapToPay
        ? TapToPayNotice.preparing(progress: 0).title + "…" : "Updating the card reader. Keep it close and charged."
    }

    fileprivate func updateProgress(_ progress: Double) {
      var next = update ?? ReaderUpdate()
      next.progress = progress
      update = next
      let percent = Int((progress * 100).rounded())
      prompt =
        connectingKind == .tapToPay
        ? "\(TapToPayNotice.preparing(progress: progress).title): \(percent)%." : "Updating the card reader: \(percent)%."
    }

    fileprivate func updateFinished(_ reader: Reader, failed: String?) {
      prompt = nil
      if let failed {
        update = ReaderUpdate(required: update?.required ?? false, version: update?.version)
        discovery = .failed(failed)
      } else {
        update = nil
        connectedReader?.softwareVersion = reader.deviceSoftwareVersion
      }
    }

    // MARK: Payments

    func collect(_ request: CardCollectRequest) async -> CardCollectOutcome {
      prompt = nil
      processing = false
      defer {
        prompt = nil
        processing = false
        intent = nil
        inFlight = nil
      }
      // Once the SDK's collect answers, the card was read: processing until the confirm answers (Apple 5.8).
      return await collectCardPayment(self, request, readerDeviceType: state.isConnected ? deviceType : nil) {
        self.prompt = nil
        self.processing = true
      }
    }

    func cancel() async {
      guard let inFlight, !inFlight.completed else { return }
      await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
        inFlight.cancel { _ in continuation.resume() }
      }
    }

    // MARK: OfflineCardCollector (AGL-4039)

    var offlineCardUnavailableReason: String? {
      guard case .connected(_, let kind, _) = state else { return "Connect the card reader to take cards offline." }
      if kind == .tapToPay {
        return "Tap to Pay cannot take cards offline on this phone. Connect a Bluetooth card reader, or take cash."
      }
      return nil
    }

    func collectOffline(_ request: OfflineCardRequest) async -> OfflineCardOutcome {
      prompt = nil
      defer {
        prompt = nil
        offlinePayment = nil
        inFlight = nil
      }
      return await collectOfflineCardPayment(self, request, readerDeviceType: state.isConnected ? deviceType : nil)
    }

    func registerConnectivityChanged(online: Bool) {
      #if DEBUG
        // `-AglynMirrorOfflineToStripe YES`: a simulated reader goes offline with the register, so store and forward
        // can be driven on a simulator whose Mac still reaches Stripe.
        guard testMode, UserDefaults.standard.bool(forKey: "AglynMirrorOfflineToStripe"), Terminal.isInitialized() else { return }
        guard
          let config = try? SimulatedOfflineModeConfigurationBuilder()
            .setSdkOfflineMode(online ? .disabled : .offlineImmediate)
            .build()
        else { return }
        try? Terminal.shared.setSimulatedOfflineModeConfiguration(config)
      #endif
    }

    // MARK: OfflineTerminalPort

    func create(_ request: OfflineCardRequest) async -> Result<OfflineTerminalIntent, TerminalError> {
      let params: PaymentIntentParameters
      let config: CreateConfiguration
      do {
        let builder = PaymentIntentParametersBuilder(amount: UInt(request.amountCents), currency: request.currency)
          .setCaptureMethod(.manual)
          .setMetadata(request.metadata)
        // A store on its own Stripe account (AGL-4219): no Connect parameters at all. The SDK makes the intent on the
        // account its connection token was minted on, which is the store's (Stripe's Terminal direct-charges guide).
        if request.account == nil { builder.setTransferDataDestination(request.destination) }
        params = try builder.build()
        // The store's limits once more at the SDK: above them the card must be taken online.
        let held = Terminal.shared.offlineStatus.sdk.paymentAmountsByCurrency[request.currency]?.intValue ?? 0
        let behavior: OfflineBehavior = offlineCardRequiresOnline(request, sdkStoredCents: held) ? .requireOnline : .preferOnline
        config = try CreateConfigurationBuilder().setOfflineBehavior(behavior).build()
      } catch {
        return .failure(terminalError(error))
      }
      return await withCheckedContinuation { continuation in
        Terminal.shared.createPaymentIntent(params, createConfig: config) { created, error in
          Task { @MainActor in
            if let created {
              self.offlinePayment = created
              continuation.resume(returning: .success(offlineIntent(created)))
            } else {
              continuation.resume(returning: .failure(terminalError(error ?? ReaderSetupError.notSetUp)))
            }
          }
        }
      }
    }

    func collect(saleKey: String) async -> Result<OfflineTerminalIntent, TerminalError> {
      guard let payment = offlinePayment else { return .failure(TerminalError(code: "INTENT_NOT_CREATED")) }
      let config: CollectPaymentIntentConfiguration
      do {
        config = try CollectPaymentIntentConfigurationBuilder().setSkipTipping(true).build()
      } catch {
        return .failure(terminalError(error))
      }
      return await withCheckedContinuation { continuation in
        inFlight = Terminal.shared.collectPaymentMethod(payment, collectConfig: config) { collected, error in
          Task { @MainActor in
            if let collected {
              self.offlinePayment = collected
              continuation.resume(returning: .success(offlineIntent(collected)))
            } else {
              continuation.resume(returning: .failure(terminalError(error ?? ReaderSetupError.notSetUp)))
            }
          }
        }
      }
    }

    func confirm(saleKey: String) async -> Result<OfflineTerminalIntent, TerminalError> {
      guard let payment = offlinePayment else { return .failure(TerminalError(code: "INTENT_NOT_CREATED")) }
      inFlight = nil
      return await withCheckedContinuation { continuation in
        _ = Terminal.shared.confirmPaymentIntent(payment) { confirmed, error in
          Task { @MainActor in
            if let confirmed {
              continuation.resume(returning: .success(offlineIntent(confirmed)))
            } else {
              continuation.resume(returning: .failure(terminalError(error ?? ReaderSetupError.notSetUp)))
            }
          }
        }
      }
    }

    // MARK: TerminalPaymentPort

    func retrieve(clientSecret: String) async -> Result<TerminalIntent, TerminalError> {
      await withCheckedContinuation { continuation in
        Terminal.shared.retrievePaymentIntent(clientSecret: clientSecret) { intent, error in
          Task { @MainActor in
            if let intent {
              self.intent = intent
              continuation.resume(returning: .success(terminalIntent(intent)))
            } else {
              continuation.resume(returning: .failure(terminalError(error ?? ReaderSetupError.notSetUp)))
            }
          }
        }
      }
    }

    func collect(intentID: String, skipTipping: Bool) async -> Result<TerminalIntent, TerminalError> {
      guard let intent, intent.stripeId == intentID else {
        return .failure(TerminalError(code: "INTENT_NOT_RETRIEVED"))
      }
      #if DEBUG
        // `-AglynSimulateCardTimeout YES`: a simulated reader's card read times out, so the timed-out outcome (Apple 5.9)
        // can be driven on a simulator, where no real card read can time out.
        if connectedReader?.simulated == true, UserDefaults.standard.bool(forKey: "AglynSimulateCardTimeout") {
          return .failure(TerminalError(code: "CARD_READ_TIMED_OUT", message: "Reading a card timed out."))
        }
      #endif
      let config: CollectPaymentIntentConfiguration
      do {
        config = try CollectPaymentIntentConfigurationBuilder().setSkipTipping(skipTipping).build()
      } catch {
        return .failure(terminalError(error))
      }
      return await withCheckedContinuation { continuation in
        inFlight = Terminal.shared.collectPaymentMethod(intent, collectConfig: config) { collected, error in
          Task { @MainActor in
            if let collected {
              self.intent = collected
              continuation.resume(returning: .success(terminalIntent(collected)))
            } else {
              continuation.resume(returning: .failure(terminalError(error ?? ReaderSetupError.notSetUp)))
            }
          }
        }
      }
    }

    func confirm(intentID: String) async -> Result<TerminalIntent, TerminalError> {
      guard let intent, intent.stripeId == intentID else {
        return .failure(TerminalError(code: "INTENT_NOT_RETRIEVED"))
      }
      inFlight = nil
      #if DEBUG
        // `-AglynSimulateProcessingSeconds <n>`: a simulated reader holds the processing step (Apple 5.8) for n seconds
        // before it confirms, so the step can be seen and recorded on a simulator, where the confirm answers at once.
        let hold = UserDefaults.standard.integer(forKey: "AglynSimulateProcessingSeconds")
        if connectedReader?.simulated == true, hold > 0 { try? await Task.sleep(for: .seconds(min(hold, 30))) }
      #endif
      return await withCheckedContinuation { continuation in
        _ = Terminal.shared.confirmPaymentIntent(intent) { confirmed, error in
          Task { @MainActor in
            if let confirmed {
              continuation.resume(returning: .success(terminalIntent(confirmed)))
            } else {
              continuation.resume(
                returning: .failure(terminalError(error ?? ReaderSetupError.notSetUp, intent: intent)))
            }
          }
        }
      }
    }
  }

  /// AglynHardware's `tapToPayNotice(code:)`, under a name the collector's own `tapToPayNotice` property does not shadow.
  private func noticeForTapToPay(code: String, termsPermitted: Bool) -> TapToPayNotice? {
    tapToPayNotice(code: code, termsPermitted: termsPermitted)
  }
#endif
