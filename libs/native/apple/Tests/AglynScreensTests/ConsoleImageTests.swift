// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation
import XCTest

@testable import AglynScreens

/// An `image` block with `"auth": "console"` (AGL-4305): its `src` is fetched from the console with the person's token,
/// and only a console path under `/api/` ever is; the staff Reader start-up screen shows each uploaded screen that way.
final class ConsoleImageTests: XCTestCase {
  func testOnlyAConsoleAPIPathIsFetched() throws {
    let request = try XCTUnwrap(ConsoleImageSource.request("/api/commerce/admin/reader-splash?preview=portrait-large&v=ab%2012"))
    XCTAssertEqual(request.path, "/api/commerce/admin/reader-splash")
    XCTAssertEqual(request.query.map(\.0), ["preview", "v"])
    XCTAssertEqual(request.query.map(\.1), ["portrait-large", "ab 12"])
    XCTAssertEqual(ConsoleImageSource.request(" /api/x ")?.path, "/api/x")
    for refused in ["https://evil.example/api/x", "//evil.example/api/x", "/x/api/y", "/api/../secret", "/api/x\\y", "api/x", ""] {
      XCTAssertNil(ConsoleImageSource.request(refused), refused)
    }
  }

  func testThePictureIsFetchedWithTheBearer() async throws {
    let transport = RecordingTransport(responses: [(200, "PNG")])
    let api = ConsoleAPIClient(origin: "http://localhost", getIDToken: { _ in "t" }, transport: transport)
    let data = try await ConsoleImageSource.load("/api/commerce/admin/reader-splash?preview=portrait-small", api: api)
    XCTAssertEqual(data, Data("PNG".utf8))
    let sent = try XCTUnwrap(transport.requests.first)
    XCTAssertEqual(sent.httpMethod, "GET")
    XCTAssertEqual(sent.value(forHTTPHeaderField: "Authorization"), "Bearer t")
    XCTAssertEqual(sent.url?.absoluteString, "http://localhost/api/commerce/admin/reader-splash?preview=portrait-small")
    let elsewhere = try await ConsoleImageSource.load("https://cdn.example/x.png", api: api)
    XCTAssertNil(elsewhere)
    XCTAssertEqual(transport.requests.count, 1)
  }

  func testTheStaffReaderStartUpScreenShowsEachUploadedScreen() throws {
    let file = ScreenSpecTests.screensDir.appendingPathComponent("../../plugins/commerce/src/android/screens/commerce-staff.screens.json")
      .standardizedFileURL
    let json = try XCTUnwrap(JSONValue.decode(Data(contentsOf: file)))
    let spec = try XCTUnwrap(json["screens"].array.compactMap(ScreenSpec.init).first { $0.id == "commerce.staffReaderSplash" })
    let images = spec.blocks.filter { $0.type == "image" }
    XCTAssertEqual(images.count, 2)
    XCTAssertTrue(images.allSatisfy { $0["auth"]?.stringValue == "console" })
    let data: JSONValue = [
      "data": [
        "splash": [
          "families": [
            ["id": "portrait-large", "label": "Touchscreen readers (S700 and S710)", "image": ["sha256": "abc"]],
            ["id": "portrait-small", "label": "Countertop reader (WisePOS E)", "image": .null],
          ]
        ]
      ]
    ]
    XCTAssertTrue(ScreenValues.condition(images[0].when, in: data))
    XCTAssertFalse(ScreenValues.condition(images[1].when, in: data))
    let request = try XCTUnwrap(ConsoleImageSource.request(ScreenValues.render(images[0]["src"]?.stringValue ?? "", in: data)))
    XCTAssertEqual(request.path, "/api/commerce/admin/reader-splash")
    XCTAssertEqual(request.query.map(\.1), ["portrait-large", "abc"])
    XCTAssertEqual(ScreenValues.render(images[0].title ?? "", in: data), "Touchscreen readers (S700 and S710)")
  }
}
