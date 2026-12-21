// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import XCTest

@testable import AglynCommercePlugin

/// "Do you charge sales tax?" in the app's Create site (AGL-4061): the console's question, validation and answer, word
/// for word (`commerce-tax-step.ts`, `new-store-tax-question.component.tsx`).
final class NewStoreTaxQuestionTests: XCTestCase {
  func testTheWordsAreTheConsoles() {
    XCTAssertEqual(NewStoreTaxCopy.question, "Do you charge sales tax?")
    XCTAssertEqual(NewStoreTaxChoice.allCases.map(NewStoreTaxCopy.title), ["No", "A fixed rate", "Stripe Tax"])
    // The register refuses Stripe Tax in person (AGL-2145), and the answer says so.
    XCTAssertTrue(NewStoreTaxCopy.stripeHelp.hasSuffix("The register can’t calculate it for an in-person sale."))
  }

  func testNoAndStripeTaxAreSentAsChosen() {
    XCTAssertEqual(NewStoreTaxAnswer(choice: .none).json, ["choice": "none"])
    XCTAssertEqual(NewStoreTaxAnswer(choice: .stripe).json, ["choice": "stripe"])
  }

  func testAFixedRateIsSentOnlyOnceItCanBeSaved() {
    var answer = NewStoreTaxAnswer(choice: .manual)
    XCTAssertEqual(answer.problem, "Enter a rate above 0 and up to 100, like 8.25.")
    XCTAssertNil(answer.json)
    answer.pct = "825"
    XCTAssertEqual(answer.problem, "Enter a rate above 0 and up to 100, like 8.25.")
    answer.pct = "8.25"
    XCTAssertEqual(answer.problem, "Enter the two-letter country code, like US.")
    answer.country = "us"
    answer.state = "T-X"
    XCTAssertEqual(answer.problem, "Enter the state code, like TX, or leave it blank.")
    answer.state = " tx "
    XCTAssertNil(answer.problem)
    XCTAssertEqual(answer.json, ["choice": "manual", "pct": "8.25", "country": "US", "state": "TX"])
  }
}
