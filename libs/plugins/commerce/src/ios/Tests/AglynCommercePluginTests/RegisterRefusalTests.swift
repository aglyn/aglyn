// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynHardware
import Foundation
import XCTest

@testable import AglynCommercePlugin

/// A sale the route refuses to open says why, in its own words, and stays until the cashier closes it (AGL-4061): a
/// store that has not set up sales tax showed a small note that went by itself before it could be read.
@MainActor
final class RegisterRefusalTests: XCTestCase {
  /// Answers every request with one status and body.
  private final class Refuses: HTTPTransport, @unchecked Sendable {
    let status: Int
    let body: String
    init(_ status: Int, _ body: String) {
      self.status = status
      self.body = body
    }
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
      (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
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

  private static let taxUndecided =
    "This store has not set up sales tax yet, so we can’t take the order. The store owner can fix this in Products → Taxes."

  private func register(_ transport: Refuses) -> RegisterModel {
    let api = ConsoleAPIClient(
      origin: "https://console.test", getIDToken: { _ in "token" }, transport: transport, sleep: { _ in }, maxAttempts: 1)
    let model = RegisterModel(
      hostID: "h1", reader: NoCatalog(), api: api, collector: nil,
      defaults: UserDefaults(suiteName: "refusal-\(UUID().uuidString)")!)
    model.selectRegister(PosRegister(id: "r1", name: "Front", locationID: nil))
    let variant = PosVariant(id: "default", label: nil, unitCents: 500, sku: nil, barcode: nil, inventory: 5)
    let item = PosItem(
      id: "p1", name: "Trail pass", imageURL: nil, variants: [variant], categoryIDs: [], modifierGroups: [],
      quickKey: false, fromCents: 500, toCents: 500)
    XCTAssertTrue(model.add(item, variant))
    return model
  }

  func testARefusedSaleSaysTheRoutesWordsAndStaysUntilClosed() async {
    let body = "{\"error\":\"\(Self.taxUndecided)\"}"
    let model = register(Refuses(409, body))
    await model.charge()
    XCTAssertNil(model.checkout)
    XCTAssertEqual(model.toast?.message, Self.taxUndecided)
    XCTAssertEqual(model.toast?.tone, .error)
    XCTAssertEqual(model.toast?.staysUntilDismissed, true)
  }

  func testANoteThatPassesStillGoesByItself() {
    XCTAssertFalse(CheckoutNotice(tone: .warning, message: "Low stock: Mug").staysUntilDismissed)
  }
}
