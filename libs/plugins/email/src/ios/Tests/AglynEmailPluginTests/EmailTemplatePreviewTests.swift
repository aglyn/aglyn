// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation
import XCTest

@testable import AglynEmailPlugin

/// A template's preview (AGL-4305): the route's answer read as the console's preview reads it, and a web view that
/// goes nowhere.
final class EmailTemplatePreviewTests: XCTestCase {
  func testReadsADrawnTemplate() {
    let answer = EmailTemplatePreviewAnswer(
      .object([
        "html": .string("<html>hi</html>"), "subject": .string("Spring sale"), "productBlocks": .number(2),
        "componentsFailed": .bool(true),
      ]))
    XCTAssertEqual(answer.html, "<html>hi</html>")
    XCTAssertEqual(answer.subjectLine, "Subject: Spring sale")
    XCTAssertEqual(answer.notes.count, 3)
    XCTAssertTrue(answer.notes[1].text.hasPrefix("2 product blocks are not drawn here"))
    XCTAssertTrue(answer.notes[2].warn)
  }

  func testNothingToDrawIsEmpty() {
    let answer = EmailTemplatePreviewAnswer(.object(["html": .null, "subject": .string("")]))
    XCTAssertNil(answer.html)
    XCTAssertEqual(answer.subjectLine, "This template carries no subject line of its own — each email supplies one.")
    XCTAssertEqual(answer.notes.count, 1)
  }

  func testOneProductBlockIsSingular() {
    let answer = EmailTemplatePreviewAnswer(.object(["html": .string("x"), "productBlocks": .number(1)]))
    XCTAssertTrue(answer.notes[1].text.hasPrefix("1 product block is not drawn here"))
  }

  func testOnlyTheInitialBlankLoadNavigates() {
    XCTAssertTrue(emailPreviewAllowsNavigation(URL(string: "about:blank"), initialLoadStarted: false))
    XCTAssertTrue(emailPreviewAllowsNavigation(nil, initialLoadStarted: false))
    XCTAssertFalse(emailPreviewAllowsNavigation(URL(string: "about:blank"), initialLoadStarted: true))
    XCTAssertFalse(emailPreviewAllowsNavigation(URL(string: "https://example.com/"), initialLoadStarted: false))
    XCTAssertFalse(emailPreviewAllowsNavigation(URL(string: "https://example.com/"), initialLoadStarted: true))
  }
}
