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
