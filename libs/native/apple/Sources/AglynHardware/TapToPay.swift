// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import Foundation

/*
 * TAP TO PAY ON IPHONE, AS APPLE'S REVIEW ASKS FOR IT.
 *
 * Every rule here can be decided without the reader SDK, so it is tested in
 * this kit and the SDK binding (Aglyn POS's Stripe Terminal collector) only
 * reports what happened:
 *
 * - The checkout button is always there on an iPhone, at the top, named
 *   "Tap to Pay on iPhone" with Apple's symbol, and never greyed out. What a
 *   press does depends on the device's state (`tapToPayPress`): take the
 *   card, connect first, or say plainly why not.
 * - Tap to Pay on iPhone needs iOS 18 (Apple's merchant education is an
 *   iOS 18 API, so there are no screens of our own to keep in step).
 * - Apple's terms are accepted by EACH STORE: register cards are direct
 *   charges on the store's own Stripe account, so Apple links each store's
 *   merchant, with an Apple Account of that business. The store's owner and
 *   admins accept them, as can Aglyn staff (`tapToPayTermsPermitted`). Any
 *   other member never sees the terms and reads who can turn it on
 *   (`TapToPayNotice.termsNotAccepted`). A store Apple or Stripe refuses
 *   (blocked, invalid, deactivated) reads "contact support" (`notTurnedOn`).
 *
 * Tap to Pay on Android has rules of its own; this file is the iPhone's.
 */

public enum TapToPayIPhone {
  /// Apple's name for it, in full (never shortened, never with "Apple").
  public static let title = "Tap to Pay on iPhone"
  /// Apple's symbol for the checkout button (`wave.3.right.circle` or its filled form).
  public static let symbol = "wave.3.right.circle.fill"
  /// The iOS version Tap to Pay on iPhone is offered on.
  public static let minimumOSMajor = 18
  /// Apple's entitlement for it. Aglyn POS's iOS builds, Debug and Release, are signed with it (Apple granted publishing
  /// on 2026-12-02); the Mac build is not. A build signed without it, whatever the reason, never offers Tap to Pay on
  /// iPhone (`offered(entitlements:onPhone:)`).
  public static let entitlement = "com.apple.developer.proximity-reader.payment.acceptance"

  /// Whether this build offers it: on an iPhone, signed with Apple's entitlement.
  public static func offered(entitlements: SigningEntitlements = .current, onPhone: Bool) -> Bool {
    onPhone && entitlements.contains(entitlement)
  }
}

/// Why a press of the Tap to Pay on iPhone button cannot take the card yet, in the cashier's words.
public enum TapToPayNotice: Equatable, Sendable {
  /// iOS is older than Tap to Pay on iPhone needs.
  case needsUpdate
  /// Apple's terms are not accepted for this store yet. `canAccept`: this person may accept them (the store's owner, an
  /// admin, or Aglyn staff), so Set up shows them; anyone else is told who can.
  case termsNotAccepted(canAccept: Bool)
  /// Apple or Stripe refused this store (blocked, invalid or deactivated); a store member cannot fix it.
  case notTurnedOn
  /// The iPhone is still being set up to take cards (`progress` 0...1 when the SDK says).
  case preparing(progress: Double?)
  /// Anything else, already worded.
  case failed(String)

  public var title: String {
    switch self {
    case .needsUpdate: "Update iOS to use Tap to Pay on iPhone"
    case .termsNotAccepted, .notTurnedOn: "Tap to Pay on iPhone isn’t turned on yet"
    case .preparing: "Getting Tap to Pay on iPhone ready"
    case .failed: "Tap to Pay on iPhone"
    }
  }

  public var message: String {
    switch self {
    case .needsUpdate:
      "Tap to Pay on iPhone needs iOS \(TapToPayIPhone.minimumOSMajor) or later. Update in Settings › General › Software Update, or take this payment another way."
    case .termsNotAccepted(canAccept: false):
      "Ask the store’s owner or an admin to turn it on in Card readers. Take this payment another way for now."
    case .termsNotAccepted(canAccept: true):
      "Choose Set up Tap to Pay on iPhone in Card readers and accept Apple’s terms. Take this payment another way for now."
    case .notTurnedOn: "Contact support to turn it on. Take this payment another way for now."
    case .preparing:
      "This iPhone is being set up to take cards. It takes a moment the first time. Keep the app open; it is ready as soon as the bar fills."
    case .failed(let words): words
    }
  }
}

/// What a press of the Tap to Pay on iPhone button does.
public enum TapToPayPress: Equatable, Sendable {
  /// The reader is ready: take the card now.
  case collect
  /// Not connected yet: connect (the button then shows it getting ready), then take the card.
  case connect
  /// Say why not, and leave the other tenders to the cashier.
  case explain(TapToPayNotice)
}

/// The press, from the device's state. `osMajor` is the running iOS major version;
/// `progress` is the reader's setup progress while it installs its configuration.
///
/// Whether Apple's terms are accepted is Apple's answer, read through the SDK at each press (Apple 1.6): an earlier
/// "not turned on" never stops a press from connecting, so the SDK is asked again every time. What it answered last
/// may only shape what a screen shows (`DeviceReaderControls.tapToPayNotice`).
public func tapToPayPress(osMajor: Int, state: CardCollectorState, progress: Double?) -> TapToPayPress {
  if osMajor < TapToPayIPhone.minimumOSMajor { return .explain(.needsUpdate) }
  if let progress { return .explain(.preparing(progress: progress)) }
  switch state {
  case .connected(_, .tapToPay, _): return .collect
  case .connecting: return .explain(.preparing(progress: nil))
  default: return .connect
  }
}

/// Whether Tap to Pay on iPhone discovery asks the SDK for its simulated reader. Only in Stripe test mode, and only where
/// no real reader can answer (the Simulator) or a debug build asked for it (`-AglynSimulatedReader YES`). A physical
/// iPhone uses its real reader in test mode too, so Apple's own screens (its terms, the tap screen) appear: a
/// development build can then be filmed for Apple's review. In test mode Stripe declines a real card or wallet; only
/// Stripe's physical test cards approve.
public func tapToPayDiscoversSimulatedReader(testMode: Bool, onSimulator: Bool, askedForSimulated: Bool) -> Bool {
  testMode && (onSimulator || askedForSimulated)
}

/// Whether this person may accept Apple's Tap to Pay on iPhone terms for the store being sold from. Cards are charged
/// on the store's own Stripe account, so the store accepts Apple's terms itself: whoever may turn the store's payment
/// methods on and off (`mayManagePaymentMethods`: its owner and admins), and Aglyn staff. Any other member is never
/// shown them.
public func tapToPayTermsPermitted(isStaff: Bool, mayManagePaymentMethods: Bool) -> Bool {
  isStaff || mayManagePaymentMethods
}

/// Whether a Tap to Pay on iPhone connect that failed with `code` is tried once more on its own: only when Apple's terms
/// were accepted during that same connect and the failure says the terms are not accepted yet, or that the reader
/// could not get ready or was interrupted. Nothing else is retried, and never more than once.
public func tapToPayRetriesAfterTerms(code: String, termsJustAccepted: Bool) -> Bool {
  guard termsJustAccepted else { return false }
  switch code.uppercased() {
  case "TAP_TO_PAY_READER_TOS_NOT_YET_ACCEPTED", "TAP_TO_PAY_READER_FAILED_TO_PREPARE",
    "TAP_TO_PAY_READER_REQUEST_INTERRUPTED":
    return true
  default: return false
  }
}

/// The notice for an SDK error code met while connecting Tap to Pay on iPhone, or nil for one that is not its own.
/// `termsPermitted`: whether this person may accept Apple's terms (`tapToPayTermsPermitted`).
public func tapToPayNotice(code: String, termsPermitted: Bool = false) -> TapToPayNotice? {
  switch code.uppercased() {
  case "TAP_TO_PAY_UNSUPPORTED_OS_VERSION": .needsUpdate
  case "TAP_TO_PAY_READER_TOS_NOT_YET_ACCEPTED": .termsNotAccepted(canAccept: termsPermitted)
  case "TAP_TO_PAY_READER_MERCHANT_BLOCKED", "TAP_TO_PAY_READER_INVALID_MERCHANT",
    "TAP_TO_PAY_READER_ACCOUNT_DEACTIVATED":
    .notTurnedOn
  case "TAP_TO_PAY_READER_TOS_ACCEPTANCE_CANCELED":
    .failed("Apple’s terms were not accepted, so Tap to Pay on iPhone is still off.")
  case "TAP_TO_PAY_READER_TOS_ACCEPTANCE_REQUIRES_ICLOUD_SIGN_IN":
    .failed("Sign in to iCloud in Settings to accept Apple’s terms for Tap to Pay on iPhone.")
  case "TAP_TO_PAY_READER_TOS_ACCEPTANCE_FAILED":
    .failed("Apple’s terms could not be accepted with this Apple Account. Try again.")
  case "TAP_TO_PAY_READER_FAILED_TO_PREPARE", "TAP_TO_PAY_READER_REQUEST_INTERRUPTED":
    .failed("Tap to Pay on iPhone could not get ready. Keep the app open and try again.")
  case "PASSCODE_NOT_ENABLED": .failed("Set a passcode on this iPhone to use Tap to Pay on iPhone.")
  case "NFC_DISABLED": .failed("Turn on NFC for this iPhone to use Tap to Pay on iPhone.")
  case "TAP_TO_PAY_READER_DEVICE_BANNED", "TAP_TO_PAY_DEVICE_TAMPERED":
    .failed("This iPhone failed a security check and cannot take Tap to Pay on iPhone.")
  case "UNSUPPORTED_MOBILE_DEVICE_CONFIGURATION", "TAP_TO_PAY_UNSUPPORTED_DEVICE":
    .failed("This iPhone cannot take Tap to Pay on iPhone. It needs an iPhone XS or later on the latest iOS.")
  default: nil
  }
}

/// A local notification for a card that was not approved while the app was
/// not on screen (Apple 5.12), or a card taken offline that the bank declined
/// once it was sent.
public struct CardNotApprovedNotification: Equatable, Sendable {
  public let title: String
  public let body: String

  public init(amount: String, place: String?) {
    title = "Card not approved"
    let at = place.map { " at \($0)" } ?? ""
    body = "\(amount)\(at) was not charged. Open the sale to take the payment another way."
  }
}
