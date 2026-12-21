// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynHardware
import AglynPluginHost
import Foundation
import XCTest

@testable import AglynCommercePlugin

/// An iPhone's own reader: Tap to Pay on iPhone and a Bluetooth reader, with a scripted connect.
@MainActor
private final class FakeIPhoneReader: CardCollector, DeviceReaderControls {
  var state: CardCollectorState = .disconnected
  let kinds: [CardCollectorKind] = [.tapToPay, .bluetooth]
  var discovery: ReaderDiscovery = .idle
  var connectedReader: DeviceReader?
  var update: ReaderUpdate?
  var tapToPayNotice: TapToPayNotice?
  var tapToPayTermsJustAccepted = false
  /// What a Tap to Pay connect ends in: nil connects, a notice fails with it.
  var connectFails: TapToPayNotice?
  private(set) var permitted: Bool?
  private(set) var connects: [CardCollectorKind] = []
  private(set) var warmUps = 0
  private(set) var storeChanges: [String] = []

  func connect(hostID: String, kind: CardCollectorKind, sessions: CardReaderSessionSource) async -> CardCollectorState {
    connects.append(kind)
    if let connectFails {
      tapToPayNotice = connectFails
      state = .disconnected
    } else {
      tapToPayNotice = nil
      state = .connected(label: kind == .tapToPay ? "Tap to Pay on iPhone" : "Stripe Reader M2", kind: kind, testMode: true)
    }
    return state
  }
  func disconnect() async { state = .disconnected }
  func collect(_ request: CardCollectRequest) async -> CardCollectOutcome { .canceled(paymentIntentID: request.paymentIntentID) }
  func cancel() async {}
  func discover(_ kind: CardCollectorKind, hostID: String, sessions: CardReaderSessionSource) async {}
  func cancelDiscovery() async {}
  func connect(to reader: DeviceReader, hostID: String, sessions: CardReaderSessionSource) async -> Bool { false }
  func forget() async {}
  func installUpdate() async {}
  func reconnectRemembered(hostID: String, sessions: CardReaderSessionSource) async {}
  func warmUp(hostID: String, sessions: CardReaderSessionSource) async { warmUps += 1 }
  func storeSetupChanged(hostID: String, sessions: CardReaderSessionSource) async { storeChanges.append(hostID) }
  func permitTapToPayTerms(_ permitted: Bool) { self.permitted = permitted }
  func clearTapToPayTermsJustAccepted() { tapToPayTermsJustAccepted = false }
}

private final class NoDocuments: FirestoreReader, @unchecked Sendable {
  private final class Nothing: FirestoreListening { func remove() {} }

  @MainActor
  func listen(_ query: FirestoreQuery, _ onChange: @escaping @MainActor (Result<[FirestoreDocument], Error>) -> Void)
    -> FirestoreListening
  { Nothing() }

  @MainActor
  func listenDocument(_ path: [String], _ onChange: @escaping @MainActor (Result<FirestoreDocument?, Error>) -> Void)
    -> FirestoreListening
  { Nothing() }

  func setDocument(_ path: [String], _ fields: [String: Any], merge: Bool) async throws {}
  func deleteDocument(_ path: [String]) async throws {}
}

/// A card reader that declines every card.
@MainActor
private final class DecliningReader: CardReaderService {
  let id = "device"
  let label = "Tap to Pay on iPhone"
  let kind = CardReaderKind.device
  let prompt: String? = nil
  func charge(
    _ deps: TenderDeps, amountCents: Int, tipCents: Int, attemptKey: String,
    onWaiting: @escaping @MainActor (String?) -> Void
  ) async -> TenderOutcome {
    onWaiting("pay1")
    return .failed("The card was declined.", nil)
  }
  func cancel(_ deps: TenderDeps, paymentID: String?) async {}
}

@MainActor
final class PosTapToPayTests: XCTestCase {
  private struct NoSession: CardReaderSessionSource {
    func session(hostID: String) async throws -> CardReaderSession { throw CancellationError() }
  }

  /// A saved store address has this device's reader read the store again (its notice that asked for the address goes);
  /// one that was not saved leaves the reader as it was.
  func testASavedAddressHasThisDevicesReaderReadTheStoreAgain() async {
    let reader = FakeIPhoneReader()
    let address = ReaderAddress(line1: "100 Main St", city: "Austin", state: "TX", postalCode: "78701", country: "US")
    var saved: [ReaderAddress] = []
    try? await saveReaderAddress(address, save: { saved.append($0) }, controls: reader, hostID: "h1", sessions: NoSession())
    XCTAssertEqual(saved, [address])
    XCTAssertEqual(reader.storeChanges, ["h1"])
    struct Refused: Error {}
    let other = FakeIPhoneReader()
    do {
      try await saveReaderAddress(address, save: { _ in throw Refused() }, controls: other, hostID: "h1", sessions: NoSession())
      XCTFail("the save failed")
    } catch {}
    XCTAssertEqual(other.storeChanges, [])
  }

  private func register(_ reader: FakeIPhoneReader) -> RegisterModel {
    let api = ConsoleAPIClient(origin: "https://console.test", getIDToken: { _ in "token" }, sleep: { _ in }, maxAttempts: 1)
    return RegisterModel(hostID: "h1", reader: NoDocuments(), api: api, collector: reader)
  }

  private var osMajor: Int { ProcessInfo.processInfo.operatingSystemVersion.majorVersion }

  func testAnIPhoneOffersTheButtonAndTapToPayIsNeverASecondReaderRow() {
    let reader = FakeIPhoneReader()
    let model = register(reader)
    XCTAssertTrue(model.offersTapToPay)
    reader.state = .connected(label: "Tap to Pay on iPhone", kind: .tapToPay, testMode: true)
    XCTAssertTrue(model.deviceIsTapToPay)
    XCTAssertTrue(model.readers.isEmpty, "the pinned button is Tap to Pay's only way in")
    reader.state = .connected(label: "Stripe Reader M2", kind: .bluetooth, testMode: true)
    XCTAssertEqual(model.readers.map(\.label), ["Stripe Reader M2"])
  }

  func testAPressConnectsTapToPayFirstThenItIsReady() async throws {
    try XCTSkipIf(osMajor < TapToPayIPhone.minimumOSMajor, "the host OS is older than Tap to Pay on iPhone needs")
    let reader = FakeIPhoneReader()
    let model = register(reader)
    XCTAssertEqual(model.tapToPayPressNow, .connect)
    let notice = await model.readyTapToPay()
    XCTAssertNil(notice)
    XCTAssertEqual(reader.connects, [.tapToPay])
    XCTAssertEqual(model.tapToPayPressNow, .collect)
  }

  func testWithTheStoreRefusedThePressSaysContactSupport() async throws {
    try XCTSkipIf(osMajor < TapToPayIPhone.minimumOSMajor, "the host OS is older than Tap to Pay on iPhone needs")
    let reader = FakeIPhoneReader()
    reader.connectFails = .notTurnedOn
    let model = register(reader)
    let notice = await model.readyTapToPay()
    XCTAssertEqual(notice, .notTurnedOn)
    XCTAssertEqual(notice?.message, "Contact support to turn it on. Take this payment another way for now.")
  }

  /// Apple 3.8.1: a member who may not accept Apple's terms is told who can turn it on.
  func testWithTermsNotYetAcceptedThePressSaysAskTheOwnerOrAnAdmin() async throws {
    try XCTSkipIf(osMajor < TapToPayIPhone.minimumOSMajor, "the host OS is older than Tap to Pay on iPhone needs")
    let reader = FakeIPhoneReader()
    reader.connectFails = .termsNotAccepted(canAccept: false)
    let model = register(reader)
    let notice = await model.readyTapToPay()
    XCTAssertEqual(
      notice?.message,
      "Ask the store’s owner or an admin to turn it on in Card readers. Take this payment another way for now.")
  }

  /// Apple 1.6: whether the terms are accepted is Apple's answer, asked through the SDK at every press. A refusal kept
  /// from the last press never stops the next one from asking; once Apple says yes, the press takes the card.
  func testEveryPressAsksTheSDKAgainAfterARefusal() async throws {
    try XCTSkipIf(osMajor < TapToPayIPhone.minimumOSMajor, "the host OS is older than Tap to Pay on iPhone needs")
    let reader = FakeIPhoneReader()
    reader.connectFails = .notTurnedOn
    let model = register(reader)
    _ = await model.readyTapToPay()
    XCTAssertEqual(model.tapToPayPressNow, .connect, "the refusal kept here does not decide the next press")
    _ = await model.readyTapToPay()
    XCTAssertEqual(reader.connects, [.tapToPay, .tapToPay], "asked again")
    reader.connectFails = nil
    let notice = await model.readyTapToPay()
    XCTAssertNil(notice)
    XCTAssertEqual(model.tapToPayPressNow, .collect)
  }

  /// Apple 1.6 for the warm-up too: a refusal last time never stops the next warm-up from asking.
  func testAWarmUpAsksAgainAfterARefusal() async {
    let reader = FakeIPhoneReader()
    reader.tapToPayNotice = .notTurnedOn
    let model = register(reader)
    await model.warmUpReader()
    await model.warmUpReader()
    XCTAssertEqual(reader.warmUps, 2)
  }

  func testAPressWhileTheIPhoneIsBeingSetUpShowsItsProgress() throws {
    try XCTSkipIf(osMajor < TapToPayIPhone.minimumOSMajor, "the host OS is older than Tap to Pay on iPhone needs")
    let reader = FakeIPhoneReader()
    reader.state = .connecting("Getting Tap to Pay on iPhone ready…")
    reader.update = ReaderUpdate(progress: 0.4)
    let model = register(reader)
    XCTAssertEqual(model.tapToPayPressNow, .explain(.preparing(progress: 0.4)))
  }

  func testTheRegisterPassesWhoMayAcceptApplesTermsToThisDevice() {
    let reader = FakeIPhoneReader()
    let model = register(reader)
    model.permitTapToPayTerms(false)
    XCTAssertEqual(reader.permitted, false)
    model.permitTapToPayTerms(true)
    XCTAssertEqual(reader.permitted, true)
  }

  /// The store's owner and admins hold "Manage payment methods" and may accept Apple's terms; Aglyn staff may too; a
  /// member without it may not.
  func testTheStoresOwnerAndAdminsAndAglynStaffMayAcceptApplesTerms() {
    XCTAssertEqual(tapToPayTermsPermission, "commerce.paymentMethods")
    XCTAssertTrue(pluginContext(held: [tapToPayTermsPermission]).mayAcceptTapToPayTerms)
    XCTAssertFalse(pluginContext(held: ["managePos", "posSell", "posDevices"]).mayAcceptTapToPayTerms)
    XCTAssertTrue(pluginContext(held: [], staff: StaffStanding(role: "support")).mayAcceptTapToPayTerms)
  }

  private func pluginContext(held: Set<String>, staff: StaffStanding? = nil) -> NativePluginContext {
    let api = ConsoleAPIClient(origin: "https://console.test", getIDToken: { _ in "token" }, sleep: { _ in }, maxAttempts: 1)
    return NativePluginContext(
      uid: "u1", orgID: "o1", hostID: "h1", orgSlug: "org", hostSlug: "site", firestore: NoDocuments(), api: api,
      staff: staff, navigate: { _, _ in }, openBesigner: { _ in }, permission: { key, _ in held.contains(key) })
  }

  func testTheRegisterWarmsTheReaderUpWithoutAsking() async {
    let reader = FakeIPhoneReader()
    let model = register(reader)
    await model.warmUpReader()
    XCTAssertEqual(reader.warmUps, 1)
    reader.state = .connected(label: "Tap to Pay on iPhone", kind: .tapToPay, testMode: true)
    await model.warmUpReader()
    XCTAssertEqual(reader.warmUps, 1, "a ready reader is left alone")
    reader.state = .connecting("Getting Tap to Pay on iPhone ready…")
    await model.warmUpReader()
    XCTAssertEqual(reader.warmUps, 1, "one already getting ready is left alone")
  }

  /// Apple 1.5: the warm-up starts the moment the register has a store, before its first read of the console answers.
  func testTheRegisterStartsTheWarmUpAtOnce() async {
    let reader = FakeIPhoneReader()
    // The console never answers here: the warm-up does not wait for it.
    let api = ConsoleAPIClient(
      origin: "https://console.test", getIDToken: { _ in "token" }, transport: OneAnswer(503, "{}"), sleep: { _ in },
      maxAttempts: 1)
    let model = RegisterModel(hostID: "h1", reader: NoDocuments(), api: api, collector: reader)
    model.start()
    for _ in 0..<50 where reader.warmUps == 0 { try? await Task.sleep(for: .milliseconds(10)) }
    XCTAssertGreaterThanOrEqual(reader.warmUps, 1)
    model.stop()
  }

  func testADeclinedCardKeepsItsReceiptAndTellsTheCashierWhenAway() async {
    let api = ScriptedSaleAPI()
    let opened = PosOpenedSale(
      orderID: "o1", subtotalCents: 1000, discountCents: 0, taxCents: 80, totalCents: 1080, dueCents: 1080, stockWarnings: [])
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    var told: [String] = []
    checkout.onCardNotApproved = { told.append($0) }
    await checkout.payCard(DecliningReader())
    XCTAssertEqual(told, ["$10.80"])
    let declined = try? XCTUnwrap(checkout.declined)
    XCTAssertEqual(declined?.amountCents, 1080)
    let receipt = declined?.receipt(store: "Juniper Street Bakery", money: { posMoney($0, currency: "usd") }) ?? ""
    XCTAssertTrue(receipt.hasPrefix("Juniper Street Bakery\n"))
    XCTAssertTrue(receipt.contains("Card payment not approved"))
    XCTAssertTrue(receipt.contains("Amount: $10.80"))
    XCTAssertTrue(receipt.hasSuffix("Nothing was charged."))
  }

  /// Apple 5.12: the background task a card payment runs under is ended exactly once, whether the payment's outcome
  /// was handled first or the system's time ran out first.
  func testACardPaymentsBackgroundTaskIsEndedOnce() {
    var ended: [Int] = []
    var expire: (@MainActor @Sendable () -> Void)?
    let hold = PosBackgroundHold("Card payment", begin: { name, expired in
      XCTAssertEqual(name, "Card payment")
      expire = expired
      return 7
    }, end: { ended.append($0) })
    XCTAssertTrue(hold.isHeld)
    hold.end()
    hold.end()
    XCTAssertEqual(ended, [7])
    expire?()
    XCTAssertEqual(ended, [7], "an expiry after the outcome ends nothing more")

    ended = []
    let expiring = PosBackgroundHold("Card payment", begin: { _, expired in
      expire = expired
      return 8
    }, end: { ended.append($0) })
    expire?()
    XCTAssertFalse(expiring.isHeld)
    expiring.end()
    XCTAssertEqual(ended, [8], "the outcome after an expiry ends nothing more")

    ended = []
    let refused = PosBackgroundHold("Card payment", begin: { _, _ in nil }, end: { ended.append($0) })
    XCTAssertFalse(refused.isHeld)
    refused.end()
    XCTAssertEqual(ended, [], "no task was begun, so none is ended")
  }

  func testAPaymentRunsUnderTheHoldAndAnswersItsResult() async {
    let answer = await PosBackgroundHold.during("Card payment") { 42 }
    XCTAssertEqual(answer, 42)
  }

  /// The permission prompt goes through one seam, which the set-up and the Tap to Pay press both call.
  func testThePermissionIsAskedThroughItsSeam() async {
    let real = PosCardNotifier.ask
    defer { PosCardNotifier.ask = real }
    var asked = 0
    PosCardNotifier.ask = { asked += 1 }
    await PosCardNotifier.askPermission()
    XCTAssertEqual(asked, 1)
  }

  func testADeclinedCardShowsAsNotPaidUntilTheCashierTakesThePaymentAnotherWay() async {
    let api = ScriptedSaleAPI()
    let opened = PosOpenedSale(
      orderID: "o1", subtotalCents: 1000, discountCents: 0, taxCents: 80, totalCents: 1080, dueCents: 1080, stockWarnings: [])
    let checkout = Checkout(api: api, opened: opened, settings: PosRegisterSettings(), sleep: { _ in })
    await checkout.payCard(DecliningReader())
    XCTAssertTrue(checkout.showsDeclined)
    XCTAssertNil(checkout.notice, "the declined card's own notice replaces the processor's words")
    XCTAssertEqual(
      checkout.declined?.notice,
      "Card declined. Nothing was charged. Send the customer a receipt, or take the payment another way.")
    checkout.takePaymentAnotherWay()
    XCTAssertFalse(checkout.showsDeclined)
    XCTAssertNil(checkout.declined)
  }

  func testADeclinedCardIsNamedByItsBrandAndLastFour() {
    let payment = PosSalePayment(
      id: "p1", method: "card_present", amountCents: 2479, tipCents: 0, status: "failed", cardBrand: "visa", last4: "4242",
      changeCents: 0, readerID: nil, failureMessage: "Your card was declined.")
    XCTAssertEqual(declinedCardLabel(payment), "Visa •••• 4242")
    let card = DeclinedCard(amountCents: 2479, readerLabel: "Tap to Pay on iPhone", message: "x", at: Date(), cardLabel: "Visa •••• 4242")
    XCTAssertEqual(
      card.notice,
      "Card declined: Visa •••• 4242. Nothing was charged. Send the customer a receipt, or take the payment another way.")
    XCTAssertTrue(card.receipt(store: "S", money: { posMoney($0, currency: "usd") }).contains("Card: Visa •••• 4242"))
    XCTAssertNil(declinedCardLabel(nil))
  }
}

/// Answers every request with one status and body, and keeps what was sent.
private final class OneAnswer: HTTPTransport, @unchecked Sendable {
  private let lock = NSLock()
  private(set) var requests: [URLRequest] = []
  let status: Int
  let body: String
  init(_ status: Int, _ body: String) {
    self.status = status
    self.body = body
  }

  func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
    lock.withLock { requests.append(request) }
    return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
  }
}

final class PaymentsSetupTests: XCTestCase {
  private func setup(_ transport: OneAnswer) -> PaymentsSetupAPI {
    PaymentsSetupAPI(
      api: ConsoleAPIClient(
        origin: "https://console.test", getIDToken: { _ in "token" }, transport: transport, sleep: { _ in }, maxAttempts: 1),
      hostID: "h1")
  }

  func testTheConsolesOwnRouteHandsBackStripesOnboardingPage() async throws {
    let transport = OneAnswer(200, #"{"accountId":"acct_1","chargesEnabled":false,"url":"https://connect.stripe.com/setup/e/acct_1/abc"}"#)
    let page = try await setup(transport).appSetupPage()
    XCTAssertEqual(page?.absoluteString, "https://connect.stripe.com/setup/e/acct_1/abc")
    let request = try XCTUnwrap(transport.requests.first)
    XCTAssertEqual(request.url?.path(), "/api/commerce/connect")
    XCTAssertEqual(request.httpMethod, "POST")
    let sent = (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data())) as? [String: Any]
    XCTAssertEqual(sent?["hostId"] as? String, "h1")
  }

  func testPaymentsAlreadySetUpOpenNoPage() async throws {
    let page = try await setup(OneAnswer(200, #"{"accountId":"acct_1","chargesEnabled":true}"#)).appSetupPage()
    XCTAssertNil(page)
  }

  func testSomeoneOtherThanTheOwnerReadsTheRoutesOwnWords() async {
    do {
      _ = try await setup(OneAnswer(403, #"{"error":"Only the organization owner can set up payments"}"#)).appSetupPage()
      XCTFail("a refusal is thrown")
    } catch {
      XCTAssertEqual((error as? ConsoleAPIError)?.message, "Only the organization owner can set up payments")
    }
  }
}

@MainActor
final class TapToPayAnnouncementRegisterTests: XCTestCase {
  func testABasketIsASaleInProgress() {
    let api = ConsoleAPIClient(origin: "https://console.test", getIDToken: { _ in "token" }, sleep: { _ in }, maxAttempts: 1)
    let model = RegisterModel(hostID: "h1", reader: NoDocuments(), api: api, collector: FakeIPhoneReader())
    XCTAssertFalse(model.saleInProgress)
    let mug = PosItem(
      id: "p1", name: "Mug", imageURL: nil,
      variants: [PosVariant(id: "default", label: nil, unitCents: 2400, sku: nil, barcode: nil, inventory: 5)], categoryIDs: [],
      modifierGroups: [], quickKey: false, fromCents: 2400, toCents: 2400)
    XCTAssertTrue(model.add(mug, mug.variants[0]))
    XCTAssertTrue(model.saleInProgress)
    model.clearCart()
    XCTAssertFalse(model.saleInProgress)
  }
}
