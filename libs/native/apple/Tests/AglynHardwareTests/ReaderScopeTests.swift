// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import XCTest

@testable import AglynHardware

/// Whose reader it is (AGL-4061): a reader connected for one person and store is let go when either changes, and Card
/// readers never reads Tap to Pay on iPhone as Ready while the same store's payments are not ready.
final class ReaderScopeTests: XCTestCase {
  private let storeA = ReaderScope(uid: "owner-a", hostID: "store-a")

  func testTheFirstScopeAfterLaunchLetsNothingGo() {
    XCTAssertFalse(readerScopeResets(from: nil, to: storeA))
    XCTAssertFalse(readerScopeResets(from: nil, to: ReaderScope(uid: nil, hostID: nil)))
  }

  func testTheSameScopeKeepsTheReader() {
    XCTAssertFalse(readerScopeResets(from: storeA, to: ReaderScope(uid: "owner-a", hostID: "store-a")))
  }

  func testSigningOutLetsTheReaderGo() {
    XCTAssertTrue(readerScopeResets(from: storeA, to: ReaderScope(uid: nil, hostID: nil)))
  }

  func testAnotherPersonLetsTheReaderGo() {
    XCTAssertTrue(readerScopeResets(from: storeA, to: ReaderScope(uid: "owner-b", hostID: nil)))
    XCTAssertTrue(readerScopeResets(from: storeA, to: ReaderScope(uid: "owner-b", hostID: "store-a")))
  }

  func testSwitchingStoreLetsTheReaderGo() {
    XCTAssertTrue(readerScopeResets(from: storeA, to: ReaderScope(uid: "owner-a", hostID: "store-b")))
    XCTAssertTrue(readerScopeResets(from: storeA, to: ReaderScope(uid: "owner-a", hostID: nil)))
  }

  func testAStoreWhosePaymentsAreNotReadyLetsItsConnectionGo() {
    XCTAssertTrue(deviceReaderLetGoForPayments(connected: true, paymentsReady: false))
    XCTAssertFalse(deviceReaderLetGoForPayments(connected: true, paymentsReady: true))
    XCTAssertFalse(deviceReaderLetGoForPayments(connected: true, paymentsReady: nil))
    XCTAssertFalse(deviceReaderLetGoForPayments(connected: false, paymentsReady: false))
  }

  func testTapToPayNeverReadsReadyWhileTheStoresPaymentsAreNotReady() {
    // The recording: still connected on store A's account, store B's payments Needed.
    XCTAssertEqual(tapToPayRow(connected: true, progress: nil, paymentsReady: false, storeReady: false), .needsPayments)
    XCTAssertEqual(tapToPayRow(connected: false, progress: 0.4, paymentsReady: false, storeReady: false), .needsPayments)
    XCTAssertEqual(tapToPayRow(connected: false, progress: nil, paymentsReady: false, storeReady: false), .needsPayments)
    for connected in [true, false] {
      for progress in [nil, 0.5] as [Double?] {
        for storeReady in [true, false] {
          XCTAssertNotEqual(
            tapToPayRow(connected: connected, progress: progress, paymentsReady: false, storeReady: storeReady), .ready)
          XCTAssertNotEqual(
            tapToPayRow(connected: connected, progress: progress, paymentsReady: nil, storeReady: storeReady), .ready)
        }
      }
    }
  }

  func testTapToPayRowOnceThePaymentsAreKnown() {
    XCTAssertEqual(tapToPayRow(connected: true, progress: nil, paymentsReady: true, storeReady: true), .ready)
    XCTAssertEqual(
      tapToPayRow(connected: false, progress: 0.25, paymentsReady: true, storeReady: true), .preparing(progress: 0.25))
    XCTAssertEqual(tapToPayRow(connected: false, progress: nil, paymentsReady: true, storeReady: true), .setUp(enabled: true))
    // Payments ready, but no address for card readers yet: Set up stays, not pressable.
    XCTAssertEqual(
      tapToPayRow(connected: false, progress: nil, paymentsReady: true, storeReady: false), .setUp(enabled: false))
  }

  func testTapToPayRowWhileThePaymentsLoad() {
    XCTAssertEqual(tapToPayRow(connected: true, progress: nil, paymentsReady: nil, storeReady: false), .checking)
    XCTAssertEqual(tapToPayRow(connected: false, progress: 0.1, paymentsReady: nil, storeReady: false), .checking)
    XCTAssertEqual(
      tapToPayRow(connected: false, progress: nil, paymentsReady: nil, storeReady: false), .setUp(enabled: false))
  }
}
