// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation
import XCTest

@testable import AglynCommercePlugin

/// Answers every request with one status and body, and keeps what was sent.
private final class Answers: HTTPTransport, @unchecked Sendable {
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

  func sent(_ index: Int = 0) -> [String: Any]? {
    let request = lock.withLock { requests[index] }
    return (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data())) as? [String: Any]
  }
}

/// Coming back from Stripe's payments setup (AGL-4061).
final class PaymentsSetupStatusTests: XCTestCase {
  private func setup(_ transport: Answers) -> PaymentsSetupAPI {
    PaymentsSetupAPI(
      api: ConsoleAPIClient(
        origin: "https://console.test", getIDToken: { _ in "token" }, transport: transport, sleep: { _ in }, maxAttempts: 1),
      hostID: "h1")
  }

  func testTheAppAsksForStripesPageThatHandsBackToTheApp() async throws {
    let transport = Answers(200, #"{"accountId":"acct_1","chargesEnabled":false,"url":"https://connect.stripe.com/setup/e/abc"}"#)
    let page = try await setup(transport).appSetupPage()
    XCTAssertEqual(page?.absoluteString, "https://connect.stripe.com/setup/e/abc")
    XCTAssertEqual(transport.requests.first?.url?.path(), "/api/commerce/connect")
    XCTAssertEqual(transport.sent()?["hostId"] as? String, "h1")
    XCTAssertEqual(transport.sent()?["returnTo"] as? String, "app")
  }

  func testAStatusCheckAsksForSyncAndReadsWhatStripeSaid() async throws {
    let transport = Answers(
      200, #"{"accountId":"acct_1","chargesEnabled":false,"needsDetails":false,"detailsSubmitted":true,"verifying":true}"#)
    let status = try await setup(transport).sync()
    XCTAssertEqual(transport.sent()?["sync"] as? Bool, true)
    XCTAssertNil(transport.sent()?["returnTo"])
    XCTAssertEqual(status, PaymentsSetupStatus(detailsSubmitted: true, verifying: true))
    XCTAssertTrue(status.stripeChecking)
  }

  func testOnlyTheOwnersStatusCheckIsAnswered() async {
    do {
      _ = try await setup(Answers(403, #"{"error":"Only the organization owner can set up payments"}"#)).sync()
      XCTFail("a refusal is thrown")
    } catch {
      XCTAssertEqual((error as? ConsoleAPIError)?.status, 403)
    }
  }

  func testTheReturnRouteSaysDoneOrRefreshAndAClosedBrowserSaysNothing() {
    XCTAssertEqual(paymentsSetupReturn(URL(string: "aglyn://payments/setup?connect=done")), .done)
    XCTAssertEqual(paymentsSetupReturn(URL(string: "aglyn://payments/setup?connect=refresh")), .refresh)
    XCTAssertEqual(paymentsSetupReturn(URL(string: "aglyn://payments/setup?connect=anything")), .done)
    XCTAssertNil(paymentsSetupReturn(nil))
    XCTAssertNil(paymentsSetupReturn(URL(string: "aglyn://auth/handoff?code=x")))
    XCTAssertNil(paymentsSetupReturn(URL(string: "https://console.test/payments/setup?connect=refresh")))
  }

  func testStillCheckingOnlyWhileStripeDecidesOnDetailsAlreadySent() {
    XCTAssertFalse(PaymentsSetupStatus().stripeChecking)
    XCTAssertTrue(PaymentsSetupStatus(detailsSubmitted: true).stripeChecking)
    XCTAssertFalse(PaymentsSetupStatus(needsDetails: true, detailsSubmitted: true, verifying: true).stripeChecking)
    XCTAssertFalse(PaymentsSetupStatus(chargesEnabled: true, detailsSubmitted: true).stripeChecking)
  }

  func testTheRechecksWaitLongerEachTimeForAboutAMinuteAndAHalf() {
    XCTAssertEqual(paymentsRecheckDelays, paymentsRecheckDelays.sorted())
    let total = paymentsRecheckDelays.reduce(Duration.zero, +)
    XCTAssertGreaterThanOrEqual(total, .seconds(60))
    XCTAssertLessThanOrEqual(total, .seconds(120))
  }

  func testAfterTheFastStartTheRechecksKeepAskingEveryThirtySecondsForUpToFifteenMinutes() {
    let waits = paymentsRecheckWaits()
    XCTAssertEqual(Array(waits.prefix(paymentsRecheckDelays.count)), paymentsRecheckDelays)
    XCTAssertGreaterThan(waits.count, paymentsRecheckDelays.count)
    XCTAssertTrue(waits.dropFirst(paymentsRecheckDelays.count).allSatisfy { $0 == .seconds(30) })
    let total = waits.reduce(Duration.zero, +)
    XCTAssertLessThanOrEqual(total, .seconds(15 * 60))
    XCTAssertGreaterThan(total + .seconds(30), .seconds(15 * 60))
    XCTAssertEqual(paymentsRecheckWaits(fast: [.seconds(3)], every: .seconds(5), ceiling: .seconds(14)), [.seconds(3), .seconds(5), .seconds(5)])
  }

  /// One run of re-checks against a Stripe that answers `answers` in turn (the last one again after that).
  @MainActor
  private final class Run {
    var answers: [Result<PaymentsSetupStatus, Error>]
    var calls: [String] = []
    var waits: [Duration] = []
    var shown: [Bool] = []
    var status: PaymentsSetupStatus?
    var cancelAfter: Int?

    init(_ answers: [Result<PaymentsSetupStatus, Error>]) { self.answers = answers }

    func go(waits planned: [Duration] = paymentsRecheckWaits()) async -> PaymentsRecheckEnd {
      var synced = 0
      return await recheckPayments(
        sync: {
          self.calls.append("sync")
          let answer = self.answers[min(synced, self.answers.count - 1)]
          synced += 1
          return try answer.get()
        },
        readiness: {
          self.calls.append("readiness")
          return TerminalReadiness(
            available: true, testMode: true, merchantReady: self.status?.chargesEnabled == true, locationReady: true,
            merchantAccount: true)
        },
        onChecking: { self.shown.append($0) },
        onStatus: { self.status = $0 },
        onReadiness: { _ in },
        waits: planned,
        sleep: { wait in
          if let stop = self.cancelAfter, self.waits.count >= stop { throw CancellationError() }
          self.waits.append(wait)
        })
    }
  }

  private static let stillChecking = PaymentsSetupStatus(detailsSubmitted: true, verifying: true)

  @MainActor
  func testALongWaitKeepsAskingPastTheFastStartUntilStripeSaysReady() async {
    let run = Run(Array(repeating: .success(Self.stillChecking), count: 8) + [.success(PaymentsSetupStatus(chargesEnabled: true, detailsSubmitted: true))])
    let end = await run.go()
    XCTAssertEqual(end, .ready)
    XCTAssertEqual(run.calls.filter { $0 == "sync" }.count, 9)
    XCTAssertEqual(run.waits, paymentsRecheckDelays + [.seconds(30), .seconds(30), .seconds(30)])
    XCTAssertEqual(run.shown.last, false)
  }

  @MainActor
  func testAtTheCeilingTheRunStopsAndTheRowSaysStripeIsStillCheckingWithCheckAgain() async {
    let run = Run([.success(Self.stillChecking)])
    let end = await run.go()
    XCTAssertEqual(end, .waitedOut)
    XCTAssertEqual(run.waits, paymentsRecheckWaits())
    XCTAssertEqual(run.calls.filter { $0 == "sync" }.count, paymentsRecheckWaits().count + 1)

    let row = PaymentsSetupLine(merchantReady: false, status: run.status, checking: false, waitedOut: true)
    XCTAssertEqual(row.chip, "Pending")
    XCTAssertEqual(row.detail, "Stripe is still checking your details. Check again in a few minutes.")
    XCTAssertTrue(row.offersCheckAgain)
    XCTAssertFalse(row.offersSetUp)
    // Check again asks at once, and says so.
    let asking = PaymentsSetupLine(merchantReady: false, status: run.status, checking: true, waitedOut: true)
    XCTAssertEqual(asking.chip, "Checking…")
    XCTAssertFalse(asking.offersCheckAgain)
  }

  @MainActor
  func testLeavingTheScreenEndsTheRun() async {
    let run = Run([.success(Self.stillChecking)])
    run.cancelAfter = 6
    let end = await run.go()
    XCTAssertEqual(end, .cancelled)
    XCTAssertEqual(run.calls.filter { $0 == "sync" }.count, 7)
    XCTAssertEqual(run.shown.last, false)
  }

  @MainActor
  func testADroppedCheckKeepsWaitingOnWhatStripeSaidLast() async {
    let run = Run([.success(Self.stillChecking), .failure(URLError(.notConnectedToInternet)), .success(PaymentsSetupStatus(chargesEnabled: true))])
    let end = await run.go()
    XCTAssertEqual(end, .ready)
    XCTAssertEqual(run.calls.filter { $0 == "sync" }.count, 3)
  }

  @MainActor
  func testStripeAnsweringAnythingButStillCheckingEndsTheRunAtOnce() async {
    let run = Run([.success(PaymentsSetupStatus(needsDetails: true, detailsSubmitted: true))])
    let end = await run.go()
    XCTAssertEqual(end, .answered)
    XCTAssertEqual(run.waits, [])
    // Only the owner may ask: anyone else's run ends after the one refused ask.
    let other = Run([.failure(ConsoleAPIError(status: 403, message: "Only the organization owner can set up payments"))])
    let otherEnd = await other.go()
    XCTAssertEqual(otherEnd, .answered)
    XCTAssertEqual(other.calls, ["sync", "readiness"])
  }

  func testOpeningCardReadersAsksStripeOnlyForAStoreNotReadyThatHasAnAccount() async throws {
    let transport = Answers(200, #"{"available":true,"testMode":true,"merchantReady":false,"merchantAccount":true,"locationReady":true}"#)
    let api = ConsoleAPIClient(
      origin: "https://console.test", getIDToken: { _ in "token" }, transport: transport, sleep: { _ in }, maxAttempts: 1)
    let readiness = try await CommerceTerminalConnection(api: api).readiness(hostID: "h1")
    XCTAssertTrue(readiness.merchantAccount)
    XCTAssertTrue(readiness.asksStripeOnOpen)
    XCTAssertFalse(
      TerminalReadiness(available: true, testMode: true, merchantReady: true, locationReady: true, merchantAccount: true)
        .asksStripeOnOpen)
    XCTAssertFalse(
      TerminalReadiness(available: true, testMode: true, merchantReady: false, locationReady: true, merchantAccount: false)
        .asksStripeOnOpen)
  }

  func testThePaymentsRowSaysWhatIsTrue() {
    let ready = PaymentsSetupLine(merchantReady: true, status: nil, checking: true)
    XCTAssertEqual(ready.chip, "Ready")
    XCTAssertFalse(ready.offersSetUp)

    let asking = PaymentsSetupLine(merchantReady: false, status: nil, checking: true)
    XCTAssertEqual(asking.chip, "Checking…")
    XCTAssertFalse(asking.offersSetUp)

    let stripeChecking = PaymentsSetupLine(
      merchantReady: false, status: PaymentsSetupStatus(detailsSubmitted: true, verifying: true), checking: false)
    XCTAssertEqual(stripeChecking.chip, "Checking…")
    XCTAssertEqual(stripeChecking.detail, "Stripe is checking your details. This usually takes a minute.")
    XCTAssertFalse(stripeChecking.offersSetUp)

    let due = PaymentsSetupLine(
      merchantReady: false, status: PaymentsSetupStatus(needsDetails: true, detailsSubmitted: true), checking: true)
    XCTAssertEqual(due.chip, "Needed")
    XCTAssertEqual(due.detail, "Stripe needs a few more details. Continue with Set up payments.")
    XCTAssertTrue(due.offersSetUp)

    let notStarted = PaymentsSetupLine(merchantReady: false, status: nil, checking: false)
    XCTAssertEqual(notStarted.chip, "Needed")
    XCTAssertEqual(notStarted.detail, "Finish payments setup to take cards.")
    XCTAssertTrue(notStarted.offersSetUp)
  }
}
