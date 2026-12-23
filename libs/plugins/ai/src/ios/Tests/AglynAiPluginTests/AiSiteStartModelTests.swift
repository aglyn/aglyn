// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import Foundation
import XCTest

@testable import AglynAiPlugin

/// The guided start a client build opens replays the console's own answers (`ai-site-start.ts`,
/// `ai-site-start-steps.ts`, `ai-site-details.ts`, `ai-site-kinds.ts`, `ai-site-job.ts`) from `functionCases` in
/// libs/native/contracts/function-cases.generated.json; the Kotlin plugin replays the same file.
final class AiSiteStartModelTests: XCTestCase {
  private func cases(_ name: String) throws -> [JSONValue] {
    var url = URL(fileURLWithPath: #filePath)
    for _ in 0..<7 { url.deleteLastPathComponent() }
    let file = url.appendingPathComponent("native/contracts/function-cases.generated.json")
    let all = try XCTUnwrap(JSONValue.decode(Data(contentsOf: file)))
    let list = try XCTUnwrap(all["functions"]?[name]?["cases"]?.arrayValue)
    XCTAssertFalse(list.isEmpty, name)
    return list
  }

  private func args(_ item: JSONValue) -> [JSONValue] { item["args"]?.arrayValue ?? [] }

  private func intake(_ json: JSONValue) -> HostFirstRunIntake {
    func f(_ key: String) -> String { json[key]?.stringValue ?? "" }
    return HostFirstRunIntake(
      businessName: f("businessName"), whatTheyDo: f("whatTheyDo"), towns: f("towns"), phone: f("phone"), email: f("email"),
      hours: f("hours"), ownerWords: f("ownerWords"))
  }

  private let answerKeys: Set<String> = [
    "siteType", "audience", "example", "style", "kind", "pages", "submissions", "welcomeEmail", "inspiration", "starterLook",
  ]

  private func answers(_ json: JSONValue) -> AiSiteStartAnswers {
    var answers = AiSiteStartAnswers()
    answers.siteType = json["siteType"]?.stringValue ?? ""
    answers.audience = json["audience"]?.stringValue ?? ""
    answers.example = json["example"]?.stringValue
    answers.style = json["style"]?.stringValue
    answers.kind = json["kind"]?.stringValue
    answers.pages = Int(json["pages"]?.numberValue ?? 5)
    answers.submissions = json["submissions"]?.stringValue ?? "inbox"
    answers.welcomeEmail = json["welcomeEmail"]?.boolValue ?? true
    if case .object(let fields) = json {
      for (key, value) in fields where !answerKeys.contains(key) { answers[extra: key] = value.stringValue ?? "" }
    }
    return answers
  }

  private func answersJSON(_ answers: AiSiteStartAnswers) -> JSONValue {
    var fields: [String: JSONValue] = [
      "siteType": .string(answers.siteType), "audience": .string(answers.audience),
      "example": answers.example.map(JSONValue.string) ?? .null, "style": answers.style.map(JSONValue.string) ?? .null,
      "kind": answers.kind.map(JSONValue.string) ?? .null, "pages": .number(Double(answers.pages)),
      "submissions": .string(answers.submissions), "welcomeEmail": .bool(answers.welcomeEmail),
    ]
    for key in aiSiteStartExtraKeys { fields[key] = .string(answers[extra: key]) }
    return .object(fields)
  }

  private func range(_ json: JSONValue?) -> AiCreditRange {
    AiCreditRange(
      likely: Int(json?["likely"]?.numberValue ?? -1), p90: Int(json?["p90"]?.numberValue ?? -1),
      ceiling: Int(json?["ceiling"]?.numberValue ?? -1))
  }

  func testAnswersFromAClientBuildMatchTheConsole() throws {
    for item in try cases("aiSiteStartAnswersFromClientBuild") {
      guard case .object(var expected)? = item["result"] else { return XCTFail("no result") }
      expected["inspiration"] = nil
      expected["starterLook"] = nil
      XCTAssertEqual(answersJSON(aiSiteStartAnswersFromClientBuild(intake(args(item)[0]))), .object(expected), "\(item)")
    }
  }

  func testTheClientBriefNoteAndInputsMatchTheConsole() throws {
    for item in try cases("aiSiteStartClientBrief") {
      XCTAssertEqual(aiSiteStartClientBrief(intake(args(item)[0])), item["result"]?.stringValue)
    }
    for item in try cases("aiSiteStartClientNote") {
      XCTAssertEqual(aiSiteStartClientNote(intake(args(item)[0])), item["result"]?.stringValue)
    }
    for item in try cases("aiSiteStartClientInputs") {
      let given = args(item).count > 1 && args(item)[1] != .null ? answers(args(item)[1]) : nil
      XCTAssertEqual(.object(aiSiteStartClientInputs(intake(args(item)[0]), answers: given)), item["result"], "\(item)")
    }
  }

  func testInputsAndTheKindOfSiteMatchTheConsole() throws {
    for item in try cases("aiSiteStartInputs") {
      XCTAssertEqual(.object(aiSiteStartInputs(answers(args(item)[0]))), item["result"], "\(args(item)[0])")
    }
  }

  func testBriefRefusalAndStepErrorsMatchTheConsole() throws {
    for item in try cases("aiSiteStartBrief") {
      XCTAssertEqual(aiSiteStartBrief(answers(args(item)[0])), item["result"]?.stringValue, "\(item)")
    }
    for item in try cases("aiSiteStartRefusal") {
      let pages = args(item)[0]["pages"]?.numberValue ?? 5
      if pages.rounded() != pages { continue }  // A page count is a whole number natively.
      let freeTaste = args(item).count > 1 ? args(item)[1]["freeTaste"]?.boolValue ?? false : false
      XCTAssertEqual(aiSiteStartRefusal(answers(args(item)[0]), freeTaste: freeTaste), item["result"]?.stringValue, "\(item)")
    }
    for item in try cases("aiSiteStartStepErrors") {
      let step = try XCTUnwrap(AiSiteStartStep(rawValue: args(item)[0].stringValue ?? ""))
      let freeTaste = args(item).count > 2 ? args(item)[2]["freeTaste"]?.boolValue ?? false : false
      let got = aiSiteStartStepErrors(step, answers(args(item)[1]), freeTaste: freeTaste).map {
        JSONValue.object(["code": .string($0.problem.code), "field": .string($0.field), "message": .string($0.problem.message)])
      }
      XCTAssertEqual(.array(got), item["result"], "\(item)")
    }
  }

  func testDetailsMatchTheConsole() throws {
    for item in try cases("aiSiteHoursSentence") {
      XCTAssertEqual(aiSiteHoursSentence(args(item)[0].stringValue ?? ""), item["result"]?.stringValue, "\(item)")
    }
    for item in try cases("aiSiteSocialLinks") {
      let expected = item["result"]?.arrayValue?.map { $0.stringValue ?? "" }
      XCTAssertEqual(aiSiteSocialLinks(args(item)[0].stringValue ?? ""), expected, "\(item)")
    }
  }

  func testCreditRangesMatchTheConsole() throws {
    for item in try cases("aiSiteCreditRange") {
      let options = args(item).count > 1 ? args(item)[1] : .null
      let got = aiSiteCreditRange(
        Int(args(item)[0].numberValue ?? 0), welcomeEmail: options["welcomeEmail"]?.boolValue ?? false,
        siteKind: options["siteKind"]?.stringValue)
      XCTAssertEqual(got, range(item["result"]), "\(item)")
    }
    for item in try cases("aiFreeSiteCreditRange") {
      let options = args(item).count > 1 ? args(item)[1] : .null
      XCTAssertEqual(
        aiFreeSiteCreditRange(Int(args(item)[0].numberValue ?? 0), siteKind: options["siteKind"]?.stringValue), range(item["result"]),
        "\(item)")
    }
    for item in try cases("aiCreditRangeText") {
      XCTAssertEqual(aiCreditRangeText(range(args(item)[0])), item["result"]?.stringValue, "\(item)")
    }
  }

  func testTheJobBodyCarriesTheBriefAndAutoConfirm() {
    let intake = HostFirstRunIntake(businessName: "Harbor Plumbing", whatTheyDo: "Emergency plumbing", towns: "Austin")
    let body = aiSiteStartJobBody(orgID: "org1", hostID: "host1", answers: aiSiteStartAnswersFromClientBuild(intake), intake: intake)
    XCTAssertEqual(body["kind"]?.stringValue, "site")
    XCTAssertEqual(body["inputs"]?["autoConfirm"]?.boolValue, true)
    XCTAssertEqual(body["inputs"]?["businessName"]?.stringValue, "Harbor Plumbing")
    XCTAssertEqual(body["inputs"]?["city"]?.stringValue, "Austin")
    XCTAssertTrue(body["brief"]?.stringValue?.hasSuffix("The business is called Harbor Plumbing. It serves Austin.") ?? false)
  }
}
