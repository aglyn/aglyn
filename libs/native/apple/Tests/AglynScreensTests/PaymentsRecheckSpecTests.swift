// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynUI
import Foundation
import XCTest

@testable import AglynScreens

/// The Payments screen back from Stripe's set-up (AGL-4061): the set-up asks for the app's return and waits for it, and the
/// screen's `recheck` asks Stripe (`sync`) before reading readiness again, says what Stripe said in the same words as Card
/// readers, and asks again while Stripe checks. The Kotlin renderer's `PaymentsRecheckSpecTest` holds the same cases.
@MainActor
final class PaymentsRecheckSpecTests: XCTestCase {
  private final class NoDocs: FirestoreReader, @unchecked Sendable {
    @MainActor
    func listen(_ query: FirestoreQuery, _ onChange: @escaping @MainActor (Result<[FirestoreDocument], Error>) -> Void) -> FirestoreListening {
      onChange(.success([]))
      return NoListener()
    }

    @MainActor
    func listenDocument(_ path: [String], _ onChange: @escaping @MainActor (Result<FirestoreDocument?, Error>) -> Void) -> FirestoreListening {
      onChange(.success(nil))
      return NoListener()
    }

    func setDocument(_ path: [String], _ fields: [String: Any], merge: Bool) async throws {}
    func deleteDocument(_ path: [String]) async throws {}
  }

  /// The console as the screen reads it: the Nth sync answers `syncs[N]`, readiness follows what the last sync said.
  private final class Console: HTTPTransport, @unchecked Sendable {
    private let lock = NSLock()
    private let syncs: [String]
    private var synced = 0
    private var ready = false
    private(set) var calls: [String] = []

    init(_ syncs: [String]) { self.syncs = syncs }

    func clear() { lock.withLock { calls = [] } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
      let body = String(data: request.httpBody ?? Data(), encoding: .utf8) ?? ""
      let path = request.url?.path() ?? ""
      let answer: String = lock.withLock {
        if path.hasSuffix("/api/commerce/connect"), body.contains("\"sync\":true") {
          calls.append("sync")
          let next = syncs[min(synced, syncs.count - 1)]
          synced += 1
          ready = next.contains("\"chargesEnabled\":true")
          return next
        }
        if path.hasSuffix("/api/commerce/quote") {
          calls.append("readiness")
          return "{\"state\":\"\(ready ? "ready" : "charges-disabled")\"}"
        }
        return "{}"
      }
      return (Data(answer.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
    }
  }

  /// The waits a recheck asked for, and what the screen said at each.
  private final class Recorder: @unchecked Sendable {
    private(set) var waits: [Double] = []
    private(set) var seen: [[String]] = []
    func record(_ wait: Double, _ shown: [String]) {
      waits.append(wait)
      seen.append(shown)
    }
  }

  private func spec() throws -> ScreenSpec {
    let file = ScreenSpecTests.screensDir.appendingPathComponent("../../plugins/commerce/src/android/screens/commerce-store.screens.json")
      .standardizedFileURL
    let json = try XCTUnwrap(JSONValue.decode(Data(contentsOf: file)))
    return try XCTUnwrap(json["screens"].array.compactMap(ScreenSpec.init).first { $0.id == "commerce.payments" })
  }

  private func model(_ console: Console, role: String = "owner") throws -> ScreenModel {
    let api = ConsoleAPIClient(origin: "http://localhost", getIDToken: { _ in "t" }, transport: console, sleep: { _ in })
    let context: JSONValue = [
      "org": ["owner": .bool(role == "owner"), "role": .string(role)], "site": ["id": "h1"], "user": ["uid": "u1"],
      "app": ["returnTo": "app"], "params": [:], "data": [:],
    ]
    return ScreenModel(spec: try spec(), context: context, api: api, reader: NoDocs())
  }

  private func chips(_ model: ScreenModel) -> [String] {
    let rows = model.spec.raw["blocks"].array.first { $0["id"]?.stringValue == "account" }?["rows"].array ?? []
    return rows.filter { ScreenValues.condition($0["when"]?.stringValue, in: model.context) }.compactMap { $0["value"]?.stringValue }
  }

  private func shown(_ model: ScreenModel) -> [String] {
    model.spec.blocks.filter { ScreenValues.condition($0.when, in: model.context) }.map(\.id)
  }

  private func setup(_ model: ScreenModel) throws -> ActionSpec {
    let connect = try XCTUnwrap(model.spec.raw["blocks"].array.first { $0["id"]?.stringValue == "connect" })
    return try XCTUnwrap(connect["items"].array.compactMap(ActionSpec.init).first { $0.id == "setup" })
  }

  func testTheSetUpAsksForTheAppsReturnAndWaitsForIt() throws {
    let model = try model(Console(["{}"]))
    let setup = try setup(model)
    XCTAssertTrue(setup.appReturn)
    XCTAssertEqual(setup.openURL, "url")
    XCTAssertEqual(ScreenValues.resolveBody(try XCTUnwrap(setup.body), in: model.context), ["hostId": "h1", "returnTo": "app"])
    XCTAssertTrue(hostedPageAsksRefresh(URL(string: "aglyn://payments/setup?connect=refresh")))
    XCTAssertFalse(hostedPageAsksRefresh(URL(string: "aglyn://payments/setup?connect=done")))
    XCTAssertFalse(hostedPageAsksRefresh(nil))
    XCTAssertEqual(appReturnRefreshes, 2)
  }

  private func actionsShown(_ model: ScreenModel, _ block: String) -> [String] {
    let items = model.spec.raw["blocks"].array.first { $0["id"]?.stringValue == block }?["items"].array ?? []
    return items.compactMap(ActionSpec.init).filter { ScreenValues.condition($0.when, in: model.context) }.map(\.id)
  }

  private func seeded(_ data: JSONValue) throws -> ScreenModel {
    let model = try model(Console(["{}"]))
    model.seed(data)
    return model
  }

  func testLoadingAsksStripeNothingButAStoreWithAnAccountNotReadyAsksOnceAsItOpens() async throws {
    let console = Console(["{}"])
    let model = try model(console)
    await model.load()
    XCTAssertEqual(console.calls, ["readiness"])
    XCTAssertEqual(chips(model), ["Not set up"])
    XCTAssertFalse(model.rechecking)
    // The screen's open: the stored answer may be older than Stripe's, so Stripe is asked once.
    XCTAssertTrue(model.recheckOnOpen)
    console.clear()
    await model.recheck { _ in XCTFail("Stripe said nothing worth asking again about") }
    XCTAssertEqual(console.calls, ["sync", "readiness"])
    // No account yet, a store that is ready, or someone other than the owner: nothing is asked.
    XCTAssertFalse(try seeded(["readiness": ["state": "not-connected"]]).recheckOnOpen)
    XCTAssertFalse(try seeded(["readiness": ["state": "ready"]]).recheckOnOpen)
    let admin = try self.model(Console(["{}"]), role: "admin")
    await admin.load()
    XCTAssertFalse(admin.recheckOnOpen)
  }

  private static let stillChecking = #"{"chargesEnabled":false,"detailsSubmitted":true,"verifying":true,"needsDetails":false}"#

  func testALongWaitKeepsAskingPastTheFastStartUntilStripeSaysReady() async throws {
    let console = Console(
      Array(repeating: Self.stillChecking, count: 8) + [#"{"chargesEnabled":true,"detailsSubmitted":true,"verifying":false,"needsDetails":false}"#])
    let model = try model(console)
    await model.load()
    let waits = Recorder()
    await model.recheck { wait in await MainActor.run { waits.record(wait, []) } }
    XCTAssertEqual(waits.waits, [3, 6, 12, 24, 48, 30, 30, 30])
    XCTAssertEqual(chips(model), ["Charges enabled"])
    XCTAssertFalse(model.recheckWaitedOut)
  }

  func testAtTheCeilingTheRunStopsAndTheRowSaysStripeIsStillCheckingWithCheckAgain() async throws {
    let console = Console([Self.stillChecking])
    let model = try model(console)
    await model.load()
    console.clear()
    let waits = Recorder()
    await model.recheck { wait in await MainActor.run { waits.record(wait, []) } }
    let planned = try XCTUnwrap(model.spec.recheck).waits
    XCTAssertEqual(waits.waits, planned)
    XCTAssertEqual(Array(planned.prefix(5)), [3, 6, 12, 24, 48])
    XCTAssertTrue(planned.dropFirst(5).allSatisfy { $0 == 30 })
    XCTAssertLessThanOrEqual(planned.reduce(0, +), 900)
    XCTAssertGreaterThan(planned.reduce(0, +) + 30, 900)
    XCTAssertEqual(console.calls.filter { $0 == "sync" }.count, planned.count + 1)
    // Never "Checking…" once nothing is asking: Pending, Stripe's sentence, and Check again.
    XCTAssertTrue(model.recheckWaitedOut)
    XCTAssertEqual(chips(model), ["Pending"])
    XCTAssertTrue(shown(model).contains("stripePending"))
    XCTAssertFalse(shown(model).contains("stripeChecking"))
    XCTAssertEqual(
      model.spec.blocks.first { $0.id == "stripePending" }?.raw["text"]?.stringValue,
      "Stripe is still checking your details. Check again in a few minutes.")
    XCTAssertEqual(actionsShown(model, "connect"), ["recheck"])
    let connect = try XCTUnwrap(model.spec.raw["blocks"].array.first { $0["id"]?.stringValue == "connect" })
    XCTAssertTrue(try XCTUnwrap(connect["items"].array.compactMap(ActionSpec.init).first { $0.id == "recheck" }).recheck)
    // Check again starts a fresh run, which says Checking… while it asks.
    let seen = Recorder()
    await model.recheck { wait in
      let first = await MainActor.run { () -> Bool in
        let first = seen.seen.isEmpty
        if first { seen.record(wait, self.chips(model)) }
        return first
      }
      if !first { throw CancellationError() }
    }
    XCTAssertEqual(seen.seen.first, ["Checking…"])
    XCTAssertFalse(model.recheckWaitedOut)
  }

  func testLeavingTheScreenEndsTheRun() async throws {
    let console = Console([Self.stillChecking])
    let model = try model(console)
    await model.load()
    console.clear()
    let waits = Recorder()
    await model.recheck { wait in
      let count = await MainActor.run { () -> Int in
        waits.record(wait, [])
        return waits.waits.count
      }
      if count > 6 { throw CancellationError() }
    }
    XCTAssertEqual(console.calls.filter { $0 == "sync" }.count, 7)
    XCTAssertFalse(model.rechecking)
    XCTAssertFalse(model.recheckWaitedOut)
  }

  func testARecheckAsksStripeFirstThenReadsReadinessAndAsksAgainWhileStripeChecks() async throws {
    let checking = #"{"chargesEnabled":false,"detailsSubmitted":true,"verifying":true,"needsDetails":false}"#
    let console = Console([checking, checking, #"{"chargesEnabled":true,"detailsSubmitted":true,"verifying":false,"needsDetails":false}"#])
    let model = try model(console)
    await model.load()
    console.clear()
    let waits = Recorder()
    await model.recheck { wait in
      await MainActor.run {
        waits.record(wait, self.chips(model) + self.shown(model).filter { $0 == "stripeChecking" || $0 == "stripeNeedsDetails" })
      }
    }
    XCTAssertEqual(console.calls, ["sync", "readiness", "sync", "readiness", "sync", "readiness"])
    XCTAssertEqual(waits.waits, [3, 6])
    XCTAssertEqual(waits.seen.first, ["Checking…", "stripeChecking"])
    XCTAssertEqual(chips(model), ["Charges enabled"])
    XCTAssertFalse(model.rechecking)
  }

  func testStripeAskingForMoreSaysSoAndOffersTheSetUpAgain() async throws {
    let console = Console([#"{"chargesEnabled":false,"detailsSubmitted":true,"verifying":false,"needsDetails":true}"#])
    let model = try model(console)
    await model.load()
    await model.recheck { _ in XCTFail("no second ask while Stripe waits on the owner") }
    XCTAssertEqual(chips(model), ["Not set up"])
    XCTAssertTrue(shown(model).contains("stripeNeedsDetails"))
    let text = { (id: String) in model.spec.blocks.first { $0.id == id }?.raw["text"]?.stringValue }
    XCTAssertEqual(text("stripeNeedsDetails"), "Stripe needs a few more details. Continue with Set up payments.")
    XCTAssertEqual(text("stripeChecking"), "Stripe is checking your details. This usually takes a minute.")
    XCTAssertTrue(ScreenValues.condition(try setup(model).when, in: model.context))
  }

  func testOnlyTheOwnerOfAStoreNotReadyIsRechecked() async throws {
    let console = Console(["{}"])
    let admin = try model(console, role: "admin")
    await admin.load()
    console.clear()
    await admin.recheck { _ in }
    XCTAssertEqual(console.calls, [])
    XCTAssertEqual(admin.spec.recheck?.delays, [3, 6, 12, 24, 48])
    XCTAssertEqual(admin.spec.recheck?.every, 30)
    XCTAssertEqual(admin.spec.recheck?.within, 900)
  }
}
