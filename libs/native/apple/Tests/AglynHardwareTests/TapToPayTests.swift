// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import XCTest

@testable import AglynHardware

/// Tap to Pay on iPhone as Apple's review asks for it: the button's press, who may accept Apple's terms, and the words.
final class TapToPayTests: XCTestCase {
  private let ready = CardCollectorState.connected(label: "Tap to Pay on iPhone", kind: .tapToPay, testMode: true)

  func testTheButtonIsNamedAndDrawnTheWayAppleAsks() {
    XCTAssertEqual(TapToPayIPhone.title, "Tap to Pay on iPhone")
    XCTAssertTrue(["wave.3.right.circle", "wave.3.right.circle.fill"].contains(TapToPayIPhone.symbol))
    XCTAssertEqual(TapToPayIPhone.minimumOSMajor, 18)
  }

  func testAPressTakesTheCardOnceReadyAndConnectsFirstOtherwise() {
    XCTAssertEqual(tapToPayPress(osMajor: 18, state: ready, progress: nil), .collect)
    XCTAssertEqual(tapToPayPress(osMajor: 26, state: .disconnected, progress: nil), .connect)
    // A Bluetooth reader being connected is not Tap to Pay: the press connects Tap to Pay.
    XCTAssertEqual(
      tapToPayPress(
        osMajor: 18, state: .connected(label: "Stripe Reader M2", kind: .bluetooth, testMode: true), progress: nil),
      .connect)
  }

  func testAPressWhileTheIPhoneIsBeingSetUpSaysSoWithItsProgress() {
    XCTAssertEqual(
      tapToPayPress(osMajor: 18, state: .disconnected, progress: 0.4),
      .explain(.preparing(progress: 0.4)))
    XCTAssertEqual(
      tapToPayPress(osMajor: 18, state: .connecting("Starting Tap to Pay…"), progress: nil),
      .explain(.preparing(progress: nil)))
  }

  func testOnOlderIOSThePressAsksForAnUpdateAndNeverGreysOut() {
    XCTAssertEqual(tapToPayPress(osMajor: 17, state: ready, progress: nil), .explain(.needsUpdate))
    XCTAssertTrue(TapToPayNotice.needsUpdate.message.contains("iOS 18"))
  }

  /// Apple 1.6: whether the terms are accepted is Apple's answer at each press. A press after "not turned on" (or any
  /// other failure) connects again, so the SDK is asked afresh; no earlier answer is kept to stop it.
  func testEveryPressAsksTheSDKAgainWhateverItAnsweredLastTime() {
    XCTAssertEqual(tapToPayPress(osMajor: 18, state: .disconnected, progress: nil), .connect)
    XCTAssertEqual(tapToPayPress(osMajor: 18, state: .unavailable("Tap to Pay on iPhone isn’t turned on yet"), progress: nil), .connect)
  }

  /// A physical iPhone in test mode takes Tap to Pay on its real reader (Apple's screens appear); the Simulator, or a
  /// debug build that asks for it, takes the SDK's simulated one; live mode never does.
  func testOnlyTheSimulatorOrAnExplicitAskUsesTheSimulatedReader() {
    XCTAssertFalse(tapToPayDiscoversSimulatedReader(testMode: true, onSimulator: false, askedForSimulated: false))
    XCTAssertTrue(tapToPayDiscoversSimulatedReader(testMode: true, onSimulator: true, askedForSimulated: false))
    XCTAssertTrue(tapToPayDiscoversSimulatedReader(testMode: true, onSimulator: false, askedForSimulated: true))
    XCTAssertFalse(tapToPayDiscoversSimulatedReader(testMode: false, onSimulator: true, askedForSimulated: true))
  }

  /// Cards are charged on each store's own Stripe account, so each store accepts Apple's terms: its owner and admins
  /// (who may manage its payment methods), and Aglyn staff. No other member may.
  func testTheStoresOwnerAndAdminsAndAglynStaffMayAcceptApplesTerms() {
    XCTAssertTrue(tapToPayTermsPermitted(isStaff: false, mayManagePaymentMethods: true))
    XCTAssertTrue(tapToPayTermsPermitted(isStaff: true, mayManagePaymentMethods: false))
    XCTAssertTrue(tapToPayTermsPermitted(isStaff: true, mayManagePaymentMethods: true))
    XCTAssertFalse(tapToPayTermsPermitted(isStaff: false, mayManagePaymentMethods: false))
  }

  /// Terms not yet accepted say who can turn it on; only a store Apple or Stripe refused says contact support.
  func testTermsNotYetAcceptedSayWhoCanTurnItOnAndARefusedStoreSaysContactSupport() {
    XCTAssertEqual(tapToPayNotice(code: "TAP_TO_PAY_READER_TOS_NOT_YET_ACCEPTED"), .termsNotAccepted(canAccept: false))
    XCTAssertEqual(
      tapToPayNotice(code: "TAP_TO_PAY_READER_TOS_NOT_YET_ACCEPTED", termsPermitted: true), .termsNotAccepted(canAccept: true))
    XCTAssertEqual(
      TapToPayNotice.termsNotAccepted(canAccept: false).message,
      "Ask the store’s owner or an admin to turn it on in Card readers. Take this payment another way for now.")
    XCTAssertEqual(
      TapToPayNotice.termsNotAccepted(canAccept: true).message,
      "Choose Set up Tap to Pay on iPhone in Card readers and accept Apple’s terms. Take this payment another way for now.")
    XCTAssertEqual(TapToPayNotice.termsNotAccepted(canAccept: false).title, "Tap to Pay on iPhone isn’t turned on yet")
    for code in [
      "TAP_TO_PAY_READER_MERCHANT_BLOCKED", "TAP_TO_PAY_READER_INVALID_MERCHANT", "TAP_TO_PAY_READER_ACCOUNT_DEACTIVATED",
    ] {
      XCTAssertEqual(tapToPayNotice(code: code), .notTurnedOn, code)
      XCTAssertEqual(tapToPayNotice(code: code, termsPermitted: true), .notTurnedOn, code)
    }
    XCTAssertEqual(TapToPayNotice.notTurnedOn.title, "Tap to Pay on iPhone isn’t turned on yet")
    XCTAssertEqual(TapToPayNotice.notTurnedOn.message, "Contact support to turn it on. Take this payment another way for now.")
    XCTAssertEqual(
      friendlyConnectError(code: "TAP_TO_PAY_READER_TOS_NOT_YET_ACCEPTED", message: "SDK words"),
      TapToPayNotice.termsNotAccepted(canAccept: false).message)
    XCTAssertEqual(
      friendlyConnectError(code: "TAP_TO_PAY_READER_MERCHANT_BLOCKED", message: "SDK words"), TapToPayNotice.notTurnedOn.message)
    XCTAssertNil(tapToPayNotice(code: "BLUETOOTH_DISABLED"))
  }

  /// A connect is tried once more on its own only when Apple's terms were accepted during it and it then failed as not
  /// ready yet; a refused store, or a failure with no acceptance, is never retried.
  func testOnlyAConnectWhoseTermsWereJustAcceptedIsRetried() {
    for code in [
      "TAP_TO_PAY_READER_TOS_NOT_YET_ACCEPTED", "TAP_TO_PAY_READER_FAILED_TO_PREPARE", "TAP_TO_PAY_READER_REQUEST_INTERRUPTED",
    ] {
      XCTAssertTrue(tapToPayRetriesAfterTerms(code: code, termsJustAccepted: true), code)
      XCTAssertFalse(tapToPayRetriesAfterTerms(code: code, termsJustAccepted: false), code)
    }
    for code in [
      "TAP_TO_PAY_READER_MERCHANT_BLOCKED", "TAP_TO_PAY_READER_INVALID_MERCHANT", "TAP_TO_PAY_READER_TOS_ACCEPTANCE_CANCELED",
      "PASSCODE_NOT_ENABLED",
    ] {
      XCTAssertFalse(tapToPayRetriesAfterTerms(code: code, termsJustAccepted: true), code)
    }
  }

  func testAnOldIOSIsAskedToUpdateNotCalledTheWrongIPhone() {
    XCTAssertEqual(
      friendlyDiscoveryError(code: "TAP_TO_PAY_UNSUPPORTED_OS_VERSION", message: nil), TapToPayNotice.needsUpdate.message)
    XCTAssertTrue(
      friendlyDiscoveryError(code: "TAP_TO_PAY_UNSUPPORTED_DEVICE", message: nil).contains("iPhone XS or later"))
  }

  func testACardNotApprovedWhileAwayIsNotified() {
    let note = CardNotApprovedNotification(amount: "$24.79", place: "Front counter")
    XCTAssertEqual(note.title, "Card not approved")
    XCTAssertEqual(note.body, "$24.79 at Front counter was not charged. Open the sale to take the payment another way.")
    XCTAssertEqual(
      CardNotApprovedNotification(amount: "$5.00", place: nil).body,
      "$5.00 was not charged. Open the sale to take the payment another way.")
  }
}
