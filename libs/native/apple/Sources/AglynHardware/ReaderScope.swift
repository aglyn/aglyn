// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import Foundation

/*
 * WHOSE READER IT IS (AGL-4061).
 *
 * A device reader's connection belongs to one signed-in person selling for one
 * store: it was made with that store's connection token, under that store's
 * Stripe account and Terminal Location, and Apple's Tap to Pay terms were
 * accepted for that store. The reader SDK is a process-wide singleton, so
 * nothing ends the connection by itself when the person signs out, switches
 * store or switches account. These rules say when it must be let go, and what
 * the Tap to Pay on iPhone row of Card readers may say, so a store never reads
 * Ready on another store's connection.
 */

/// The signed-in person and the store this device sells for. Either nil when there is none (signed out, no store
/// picked yet).
public struct ReaderScope: Equatable, Hashable, Sendable {
  public let uid: String?
  public let hostID: String?

  public init(uid: String?, hostID: String?) {
    self.uid = uid
    self.hostID = hostID
  }
}

/// Whether the device reader is let go (disconnected, the SDK's cached connection token cleared, every per-store Tap to
/// Pay state forgotten) when the scope moves from `current` to `next`. The first scope the app reports (`current` nil)
/// lets nothing go: no other person or store has used the reader since launch. After that, any change of person or of
/// store does: signing out, Switch store, another account.
public func readerScopeResets(from current: ReaderScope?, to next: ReaderScope) -> Bool {
  guard let current else { return false }
  return current != next
}

/// Whether a reader connected for the store is let go because the store's payments are not ready: nothing can be charged
/// on it, and the Stripe account it was connected under no longer stands. Unknown (`paymentsReady` nil) keeps it.
public func deviceReaderLetGoForPayments(connected: Bool, paymentsReady: Bool?) -> Bool {
  connected && paymentsReady == false
}

/// What the Tap to Pay on iPhone row of Card readers shows.
public enum TapToPayRow: Equatable, Sendable {
  /// Connected, and the store's payments are ready.
  case ready
  /// Being set up to take cards, `progress` 0...1.
  case preparing(progress: Double)
  /// Connected or being set up, but the store's payments are not read yet.
  case checking
  /// The store's payments are not ready: "Not available until payments are set up."
  case needsPayments
  /// Set up Tap to Pay on iPhone; `enabled` once the store is ready for card readers.
  case setUp(enabled: Bool)
}

/// The Tap to Pay on iPhone row, from the reader and the SAME store's payments. It never reads Ready while that store's
/// payments are not ready, or not yet known, whatever the reader says. `paymentsReady` is the store's merchant
/// readiness (nil while it loads); `storeReady` is the whole store's card reader readiness (payments, address, offered).
public func tapToPayRow(connected: Bool, progress: Double?, paymentsReady: Bool?, storeReady: Bool) -> TapToPayRow {
  guard let paymentsReady else { return connected || progress != nil ? .checking : .setUp(enabled: false) }
  guard paymentsReady else { return .needsPayments }
  if connected { return .ready }
  if let progress { return .preparing(progress: progress) }
  return .setUp(enabled: storeReady)
}
