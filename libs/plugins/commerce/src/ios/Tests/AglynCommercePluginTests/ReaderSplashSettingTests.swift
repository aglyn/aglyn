// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation
import XCTest

@testable import AglynCommercePlugin

/// The reader start-up setting on Card readers (AGL-4305): the artwork check replays the console's own
/// `posReaderSplashArtworkProblem` from libs/native/contracts/function-cases.generated.json (the Kotlin plugin replays
/// the same file); the status reads as the console's `PosReaderSplashSetting` shows it.
final class ReaderSplashSettingTests: XCTestCase {
  private func cases(_ name: String) throws -> [JSONValue] {
    var url = URL(fileURLWithPath: #filePath)
    for _ in 0..<7 { url.deleteLastPathComponent() }
    let file = url.appendingPathComponent("native/contracts/function-cases.generated.json")
    let all = try XCTUnwrap(JSONValue.decode(Data(contentsOf: file)))
    guard case .array(let items)? = all["functions"]?[name]?["cases"] else { return [] }
    return items
  }

  private func int(_ value: JSONValue?) -> Int? {
    if case .number(let number)? = value { return Int(number) }
    return nil
  }

  func testTheArtworkCheckIsTheConsoles() throws {
    let items = try cases("posReaderSplashArtworkProblem")
    XCTAssertFalse(items.isEmpty)
    for item in items {
      guard case .array(let args)? = item["args"], let facts = args.first else { return XCTFail("no args") }
      let problem = readerSplashArtworkProblem(
        contentType: facts["contentType"]?.stringValue, bytes: int(facts["bytes"]),
        width: int(facts["width"]) ?? 0, height: int(facts["height"]) ?? 0)
      XCTAssertEqual(problem, item["result"]?.stringValue, "\(facts)")
    }
  }

  func testTheStatusReadsAsTheCardShowsIt() {
    let none = ReaderSplashStatus(.object([:]))
    XCTAssertFalse(none.available)
    XCTAssertEqual(none.effectiveChoice, "platform")

    let logo = ReaderSplashStatus(
      .object([
        "available": true, "effectiveChoice": "logo", "whiteLabel": false, "productName": "Aglyn",
        "logoUrl": "https://cdn.example/logo.png", "locationReady": true, "appliedAtMs": 1_700_000_000_000,
      ]))
    XCTAssertEqual(logo.preview(picked: nil), "https://cdn.example/logo.png")
    XCTAssertEqual(logo.footnote { _ in "then" }, "Sent to your readers then. Readers update within about ten minutes.")
    XCTAssertEqual(readerSplashSavedMessage(logo), "Saved. Your readers show it within about ten minutes.")

    let image = ReaderSplashStatus(
      .object([
        "available": true, "effectiveChoice": "image",
        "image": .object(["mediaScope": "org:o1", "mediaId": "m1", "url": "https://cdn.example/splash.png"]),
        "locationReady": false,
      ]))
    XCTAssertEqual(image.image, .init(mediaScope: "org:o1", mediaID: "m1", url: "https://cdn.example/splash.png"))
    XCTAssertEqual(image.preview(picked: nil), "https://cdn.example/splash.png")
    XCTAssertEqual(image.preview(picked: "https://cdn.example/new.png"), "https://cdn.example/new.png")
    XCTAssertEqual(image.footnote { _ in "" }, "Your readers show it once you add your first one.")
    XCTAssertEqual(readerSplashSavedMessage(image), "Saved. Your readers show it once you add one.")

    let platform = ReaderSplashStatus(.object(["available": true, "effectiveChoice": "platform", "locationReady": true]))
    XCTAssertNil(platform.preview(picked: "x"))
    XCTAssertEqual(platform.footnote { _ in "" }, "Readers update within about ten minutes of a change.")

    // A missing logo is already said by the notice above, so its problem is not repeated.
    let noLogo = ReaderSplashStatus(.object(["available": true, "effectiveChoice": "logo", "problem": "No logo"]))
    XCTAssertNil(noLogo.shownProblem)
    let failed = ReaderSplashStatus(.object(["available": true, "effectiveChoice": "image", "problem": "Stripe refused"]))
    XCTAssertEqual(failed.shownProblem, "Stripe refused")
  }
}
