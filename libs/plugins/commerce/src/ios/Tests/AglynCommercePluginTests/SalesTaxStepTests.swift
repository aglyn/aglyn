// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynHardware
import Foundation
import XCTest

@testable import AglynCommercePlugin

/// A store that has not decided sales tax says so before the first sale (AGL-4061): the Card readers screen's "Sales
/// tax" row and the notice above Charge, from the server's one answer. Twin of Android's `SalesTaxStepTest`.
@MainActor
final class SalesTaxStepTests: XCTestCase {
  private func body(_ json: String) throws -> JSONValue? { try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8)) }

  func testTheReadersStatusCarriesTheTaxAnswerAndCardReadinessIgnoresIt() throws {
    let undecided = readTerminalReadiness(
      try body(
        #"{"available":true,"testMode":false,"merchantReady":true,"locationReady":true,"taxDecided":false,"canDecideTax":true}"#
      ))
    XCTAssertEqual(undecided.tax, SalesTaxStanding(decided: false, canDecide: true))
    XCTAssertTrue(undecided.ready, "sales tax never changes card readiness")
    let older = readTerminalReadiness(try body(#"{"available":true,"merchantReady":true,"locationReady":true}"#))
    XCTAssertNil(older.tax.decided, "an older console says nothing, and nothing is drawn")
    XCTAssertNil(SalesTaxRow(older.tax))
  }

  func testTheSalesTaxRow() {
    let ready = SalesTaxRow(SalesTaxStanding(decided: true, canDecide: false))
    XCTAssertEqual(ready?.chip, "Ready")
    XCTAssertEqual(ready?.tone, .success)
    XCTAssertNil(ready?.detail)
    XCTAssertEqual(ready?.decides, false)

    let owner = SalesTaxRow(SalesTaxStanding(decided: false, canDecide: true))
    XCTAssertEqual(owner?.chip, "Needed")
    XCTAssertEqual(owner?.tone, .warning)
    XCTAssertEqual(owner?.decides, true)
    XCTAssertEqual(owner?.detail, "Decide how this store handles sales tax before its first sale.")

    let cashier = SalesTaxRow(SalesTaxStanding(decided: false, canDecide: false))
    XCTAssertEqual(cashier?.decides, false)
    XCTAssertEqual(cashier?.detail, "Ask the store owner to set up sales tax.")
  }

  func testTheRegisterNotice() {
    XCTAssertNil(RegisterTaxNotice(SalesTaxStanding(decided: true, canDecide: true)))
    XCTAssertNil(RegisterTaxNotice(SalesTaxStanding(decided: nil, canDecide: true)))
    let owner = RegisterTaxNotice(SalesTaxStanding(decided: false, canDecide: true))
    XCTAssertEqual(owner?.decides, true)
    XCTAssertEqual(
      owner?.text,
      "This store has not set up sales tax yet, so the register can’t take a sale. Decide how it handles sales tax first.")
    let cashier = RegisterTaxNotice(SalesTaxStanding(decided: false, canDecide: false))
    XCTAssertEqual(cashier?.decides, false)
    XCTAssertEqual(
      cashier?.text,
      "This store has not set up sales tax yet, so the register can’t take a sale. Ask the store owner to set up sales tax.")
  }

  /// Decided, but the register refuses it in person (AGL-2145): Needed, in the server's refusal words, with the action
  /// for someone who may decide; Ready only when the register can sell.
  func testADecisionTheRegisterRefusesIsNotReady() throws {
    let refusal = "This store uses automatic tax, which the register can’t calculate for an in-person sale."
    let readiness = readTerminalReadiness(
      try body(#"{"available":true,"taxDecided":true,"canDecideTax":true,"taxRefusal":"\#(refusal)"}"#))
    XCTAssertEqual(readiness.tax, SalesTaxStanding(decided: true, canDecide: true, refusal: refusal))
    XCTAssertTrue(readiness.tax.needsDeciding)
    let row = SalesTaxRow(readiness.tax)
    XCTAssertEqual(row?.chip, "Needed")
    XCTAssertEqual(row?.detail, refusal)
    XCTAssertEqual(row?.decides, true)
    XCTAssertEqual(RegisterTaxNotice(readiness.tax), RegisterTaxNotice(SalesTaxStanding(decided: true, canDecide: true, refusal: refusal)))
    XCTAssertEqual(RegisterTaxNotice(readiness.tax)?.text, refusal)
    let cashier = RegisterTaxNotice(SalesTaxStanding(decided: true, canDecide: false, refusal: refusal))
    XCTAssertEqual(cashier?.decides, false)
    XCTAssertEqual(SalesTaxRow(SalesTaxStanding(decided: true, canDecide: false, refusal: refusal))?.decides, false)
    // A null refusal is a register that can sell.
    let ready = readTerminalReadiness(try body(#"{"taxDecided":true,"taxRefusal":null}"#))
    XCTAssertFalse(ready.tax.needsDeciding)
    XCTAssertEqual(SalesTaxRow(ready.tax)?.chip, "Ready")
    XCTAssertNil(RegisterTaxNotice(ready.tax))
  }

  func testTheRegisterContextCarriesTheTaxAnswer() throws {
    let context = readPosContext(
      try body(#"{"settings":{},"terminal":{"available":true},"taxDecided":false,"canDecideTax":false}"#))
    XCTAssertEqual(context.tax, SalesTaxStanding(decided: false, canDecide: false))
    let refused = readPosContext(
      try body(#"{"settings":{},"terminal":{},"taxDecided":true,"canDecideTax":false,"taxRefusal":"No address."}"#))
    XCTAssertEqual(refused.tax, SalesTaxStanding(decided: true, canDecide: false, refusal: "No address."))
    XCTAssertNil(readPosContext(try body(#"{"settings":{},"terminal":{}}"#)).tax.decided)
  }

  /// Answers the register context, undecided until `decided` is set.
  private final class Console: HTTPTransport, @unchecked Sendable {
    var decided = false
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
      let body = #"{"settings":{},"terminal":{"available":true},"taxDecided":\#(decided),"canDecideTax":true}"#
      return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
    }
  }

  private final class NoCatalog: FirestoreReader, @unchecked Sendable {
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

  func testTheNoticeStaysUntilTheStoreDecidesThenGoesByItself() async {
    let console = Console()
    let api = ConsoleAPIClient(
      origin: "https://console.test", getIDToken: { _ in "token" }, transport: console, sleep: { _ in }, maxAttempts: 1)
    let model = RegisterModel(
      hostID: "h1", reader: NoCatalog(), api: api, collector: nil,
      defaults: UserDefaults(suiteName: "tax-step-\(UUID().uuidString)")!)
    await model.loadContext()
    XCTAssertEqual(model.taxNotice?.decides, true)
    await model.recheckTax()
    XCTAssertNotNil(model.taxNotice, "still undecided: the notice stays")
    console.decided = true
    await model.recheckTax()
    XCTAssertNil(model.taxNotice)
  }
}
