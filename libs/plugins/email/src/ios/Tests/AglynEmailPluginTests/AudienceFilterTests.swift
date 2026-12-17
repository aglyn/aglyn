// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import Foundation
import XCTest

@testable import AglynEmailPlugin

/// The console's own answers, recorded by `generate-native-contracts.mjs`.
private func cases(_ name: String) throws -> [(args: [Any], result: Any)] {
  var url = URL(fileURLWithPath: #filePath)
  for _ in 0..<7 { url.deleteLastPathComponent() }
  url.appendPathComponent("native/contracts/function-cases.generated.json")
  let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
  let function = (root?["functions"] as? [String: Any])?[name] as? [String: Any]
  let list = try XCTUnwrap(function?["cases"] as? [[String: Any]], "no cases for \(name)")
  return list.map { ($0["args"] as? [Any] ?? [], $0["result"] ?? NSNull()) }
}

/// Two plain values equal as JSON reads them: numbers by value, booleans apart from numbers.
private func same(_ a: Any?, _ b: Any?) -> Bool {
  switch (a, b) {
  case (nil, nil): return true
  case (let x as [String: Any], let y as [String: Any]):
    return x.count == y.count && x.allSatisfy { same($0.value, y[$0.key]) }
  case (let x as [Any], let y as [Any]):
    return x.count == y.count && zip(x, y).allSatisfy { same($0, $1) }
  case (let x as String, let y as String): return x == y
  default:
    guard let x = a as? NSNumber, let y = b as? NSNumber, audienceIsBool(x) == audienceIsBool(y) else { return false }
    return x.doubleValue == y.doubleValue
  }
}

private func json(_ value: Any) -> String {
  (try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])).map { String(decoding: $0, as: UTF8.self) } ?? "\(value)"
}

/// An audience's filters (AGL-4305): the stored rule replayed from the console, and the edit form's draft and sentences.
final class AudienceFilterTests: XCTestCase {
  func testNormalizeIsTheConsoles() throws {
    for (index, item) in try cases("normalizeDynamicListRule").enumerated() {
      let got = normalizeAudienceRule(item.args.first is NSNull ? nil : item.args.first)
      XCTAssertTrue(same(got, item.result), "case \(index): \(json(got)) != \(json(item.result))")
    }
  }

  func testIsEmptyIsTheConsoles() throws {
    for (index, item) in try cases("dynamicListRuleIsEmpty").enumerated() {
      XCTAssertEqual(audienceRuleIsEmpty(item.args.first as? [String: Any] ?? [:]), item.result as? Bool, "case \(index)")
    }
  }

  func testViewTranslationIsTheConsoles() throws {
    func clauses(_ raw: Any?) -> [AudienceViewClause] {
      (raw as? [[String: Any]] ?? []).map {
        AudienceViewClause(field: $0["field"] as? String ?? "", op: $0["op"] as? String ?? "", value: $0["value"] as? String ?? "")
      }
    }
    for (index, item) in try cases("dynamicListDimensionsForCrmView").enumerated() {
      let got = audienceViewTranslation(clauses(item.args.first))
      let want = item.result as? [String: Any] ?? [:]
      XCTAssertTrue(same(got.dimensions, want["dimensions"]), "case \(index): \(json(got.dimensions))")
      XCTAssertEqual(got.unsupported, clauses(want["unsupported"]), "case \(index)")
    }
    // A stored view is held to the clause shape first: trimmed, and a valued operator with no value dropped.
    XCTAssertEqual(
      audienceViewClauses([["field": " tags ", "op": "isAnyOf", "value": " a "], ["field": "tags", "op": "equals", "value": ""], ["op": "is"]]),
      [AudienceViewClause(field: "tags", op: "isAnyOf", value: "a")])
    XCTAssertTrue(audienceViewIsOffered([["field": "tags", "op": "isAnyOf", "value": "vip"]]))
    XCTAssertFalse(audienceViewIsOffered([["field": "name", "op": "contains", "value": "a"]]))
  }

  func testCaptureSourcesAreTheContracts() {
    XCTAssertEqual(Set(audienceCaptureSourceOrder), Set(ContractValues.shared.contactSourceLabels.keys))
    XCTAssertEqual(audienceCaptureSourceOptions().first?.label, ContractValues.shared.contactSourceLabels["form"])
    XCTAssertEqual(audienceSourceLabel("somethingElse"), "somethingElse")
  }

  /// A plugin's capture door reads as the plugin declared it, is offered after the core's, and a saved view that
  /// filters on it is offered as an audience, as the console's `labelContactSource` and `isKnownContactSource` do.
  func testAPluginsCaptureSourceReadsByItsLabelAndItsViewsAreOffered() {
    XCTAssertEqual(audienceSourceLabel("waiver"), "Waiver signed")
    XCTAssertEqual(audienceCaptureSourceOptions().last?.value, "waiver")
    XCTAssertEqual(audienceCaptureSourceOptions().last?.label, "Waiver signed")
    XCTAssertTrue(audienceViewIsOffered([["field": "source", "op": "isAnyOf", "value": "waiver"]]))
    XCTAssertFalse(audienceViewIsOffered([["field": "source", "op": "isAnyOf", "value": "nobody"]]))
  }

  private var filled: AudienceRuleDraft {
    var draft = AudienceRuleDraft()
    draft.tags = "vip, wholesale, "
    draft.createdAfter = "2026-01-01"
    draft.ltvAtLeast = "500"
    return draft
  }

  func testAllOfTheFiltersIsOneBlock() {
    let rule = audienceDraftToRule(filled)
    XCTAssertTrue(
      same(rule, ["sources": ["contacts"], "tags": ["vip", "wholesale"], "createdAfterMs": 1_767_225_600_000, "behavior": ["ltvCentsAtLeast": 50000]]),
      json(rule))
    XCTAssertTrue(rule["createdAfterMs"] is Int64, "a whole number is stored as an integer, as the web SDK stores it")
    XCTAssertEqual(
      describeAudienceRule(rule),
      ["Draws from contacts.", "Tagged any of: vip, wholesale.", "Created on or after 2026-01-01.", "Spent at least 500."])
  }

  func testNobodyMatchingIsOneNegatedClause() {
    var draft = filled
    draft.match = .none
    let rule = audienceDraftToRule(draft)
    XCTAssertEqual(rule["negate"] as? Bool, true)
    XCTAssertEqual(
      describeAudienceRule(rule),
      ["Draws from contacts.", "Excludes anyone matching all of: Tagged any of: vip, wholesale; Created on or after 2026-01-01; Spent at least 500."])
    // `none` over no filters writes no flag: it would exclude everyone.
    var empty = AudienceRuleDraft()
    empty.match = .none
    XCTAssertNil(audienceDraftToRule(empty)["negate"])
  }

  func testAnyOneOfTheFiltersIsABranchEach() {
    var draft = filled
    draft.match = .any
    let rule = audienceDraftToRule(draft)
    XCTAssertTrue(
      same(rule, ["sources": ["contacts"], "any": [["tags": ["vip", "wholesale"]], ["createdAfterMs": 1_767_225_600_000], ["behavior": ["ltvCentsAtLeast": 50000]]]]),
      json(rule))
    XCTAssertEqual(
      describeAudienceRule(rule),
      ["Draws from contacts.", "And at least one of these: tagged any of: vip, wholesale; or created on or after 2026-01-01; or spent at least 500."])
  }

  func testCustomConditionsReadAsTheConsoleReadsThem() {
    var draft = AudienceRuleDraft()
    draft.sources = []
    draft.custom = [
      AudienceCustomClause(key: "plan", op: "neq", value: .text("free")),
      AudienceCustomClause(key: "seats", op: "gt", value: .number(10)),
      AudienceCustomClause(key: "renewal", op: "unset"),
      // An unfinished row is not a condition until a value is typed.
      AudienceCustomClause(key: "x", op: "eq", value: .text("")),
    ]
    let rule = audienceDraftToRule(draft)
    XCTAssertEqual((rule["custom"] as? [Any])?.count, 3)
    XCTAssertEqual(
      describeAudienceRule(rule, names: AudienceRuleNames(fields: ["plan": "Plan"])),
      ["Draws from nothing, so it matches nobody.", "Plan is not free (a blank does not count).", "seats is more than 10.", "renewal is not set."])
    XCTAssertTrue(audienceRuleIsEmpty(rule))
  }

  func testEveryDimensionIsDescribedInTheConsolesOrder() {
    let rule = normalizeAudienceRule([
      "sources": ["contacts", "formSubmissions"], "segmentId": "s1", "viewId": "v1", "captureSources": ["form", "order"],
      "formNames": ["Contact us"], "campaignIds": ["c1"], "createdBeforeMs": 1_772_323_200_000,
      "behavior": ["ordersCountAtLeast": 3, "lastPurchaseWithinDays": 30, "noPurchaseForDays": 90],
      "engagement": ["openedWithinDays": 7, "clickedWithinDays": 14, "notOpenedForDays": 60, "notClickedForDays": 61],
      "inListIds": ["l1"], "notInListIds": ["l2"], "ownerUids": ["u1"], "lifecycleStages": ["customer"], "companyIds": ["co1"],
      "engagedWithinDays": 21,
    ])
    let names = AudienceRuleNames(
      lists: ["l1": "Regulars"], segments: ["s1": "VIPs"], views: ["v1": "Hot"], campaigns: ["c1": "Spring"], members: ["u1": "Dana"],
      companies: ["co1": "Acme"])
    XCTAssertEqual(
      describeAudienceRule(rule, names: names),
      [
        "Draws from contacts, form submissions.", "Reuses saved segment VIPs.", "Reuses saved view Hot.",
        "Captured by: \(audienceSourceLabel("form")), \(audienceSourceLabel("order")).", "Submitted any of: Contact us.",
        "Filed under any of these campaigns: Spring — contacts and form submissions only.", "Created before 2026-03-01.",
        "At least 3 orders.", "Bought within the last 30 days.", "Has bought nothing for 90 days.",
        "Opened one of your emails in the last 7 days.", "Clicked a link in one of your emails in the last 14 days.",
        "Has opened nothing for 60 days, or never opened anything.", "Has clicked nothing for 61 days, or never clicked anything.",
        "Already on: Regulars.", "Not on: l2.", "Owned by: Dana.", "In stage: \(audienceStageLabel("customer")).", "At company: Acme.",
        "Opened or clicked one of your campaigns in the last 21 days.",
      ])
  }

  func testAStoredRuleOpensAsTheUnionOfItsFilters() {
    let rule = normalizeAudienceRule([
      "sources": ["contacts"], "tags": ["vip"], "behavior": ["ltvCentsAtLeast": 1234],
      "any": [
        ["tags": ["vip", "gold"], "negate": true], ["custom": [["key": "plan", "op": "eq", "value": "pro"]]],
        ["custom": [["key": "plan", "op": "eq", "value": "pro"]], "createdAfterMs": 1_767_225_600_000],
      ],
    ])
    let draft = audienceRuleToDraft(rule)
    XCTAssertEqual(draft.match, .any)
    XCTAssertEqual(draft.tags, "vip, gold")
    XCTAssertEqual(draft.ltvAtLeast, "12.34")
    XCTAssertEqual(draft.createdAfter, "2026-01-01")
    XCTAssertEqual(draft.custom, [AudienceCustomClause(key: "plan", op: "eq", value: .text("pro"))])
    XCTAssertEqual(audienceRuleToDraft(normalizeAudienceRule(["sources": ["leads"], "negate": true, "tags": ["a"]])).match, .none)
  }

  func testADraftSurvivesASaveAndReopen() {
    var draft = filled
    draft.sources = ["contacts", "leads"]
    draft.segmentID = "s1"
    draft.captureSources = ["form"]
    draft.campaignIDs = ["c1"]
    draft.ordersCountAtLeast = "2"
    draft.notClickedForDays = "30"
    draft.inListIDs = ["l1"]
    draft.ownerUIDs = ["u1"]
    draft.lifecycleStages = ["lead"]
    draft.companyIDs = ["co1"]
    draft.engagedWithinDays = "14"
    draft.custom = [AudienceCustomClause(key: "seats", op: "lt", value: .number(5)), AudienceCustomClause(key: "vip", op: "eq", value: .bool(true))]
    var expected = draft
    expected.tags = "vip, wholesale"
    XCTAssertEqual(audienceRuleToDraft(audienceDraftToRule(draft)), expected)
  }

  func testFoundPeopleReadsTheRoutesAnswer() {
    let found = FoundPeople([
      "matched": 240, "truncated": true, "complete": false, "emails": ["a@x.test", "b@x.test"],
      "verdicts": [
        ["input": "a@x.test", "refusal": nil, "requiresAttestation": true, "summary": "No opt-in on record"],
        ["input": "b@x.test", "refusal": "suppressed", "requiresAttestation": false, "summary": "On the suppression list"],
      ],
      "optedIn": 0, "needAttestation": 1, "refused": 1,
    ])
    XCTAssertEqual(found.refusals, ["b@x.test — On the suppression list"])
    XCTAssertEqual(found.enrollable, 1)
    XCTAssertEqual(
      foundPeopleText(found),
      "\(240.formatted()) people match — this batch covers the first 2. Add them, then search again for the rest. The search stopped at its read budget, so this is at least that many rather than exactly."
    )
    XCTAssertEqual(foundConsentText(found), "1 with no opt-in on record · 1 cannot be added at all")
    XCTAssertEqual(foundPeopleText(FoundPeople(["matched": 1, "complete": true])), "1 person matches")
    XCTAssertTrue(FoundPeople(nil).complete)
  }

  func testTheAddsWords() {
    XCTAssertEqual(
      attestationText(1),
      "I have permission to send marketing email to the 1 person above with no opt-in on record. This is recorded against my account, with the date.")
    XCTAssertTrue(attestationText(3).contains("the 3 people above"))
    XCTAssertEqual(addedPeopleText(1), "One person added")
    XCTAssertEqual(addedPeopleText(0), "0 people added")
    XCTAssertEqual(
      notAddedLines(["results": [["input": "a@x.test", "enrolled": true], ["input": "b@x.test", "enrolled": false, "error": "Suppressed."]]]),
      ["b@x.test — not added. Suppressed."])
  }

  // MARK: An audience's page (AGL-4305)

  /// A workspace audience's people are worked as the page's site, the reader's choice, the list's own site while the
  /// workspace has it, else the only site; never an empty site when one can be named.
  func testTheEnrollSiteFollowsTheConsolesOrder() {
    XCTAssertEqual(audienceEnrollHostID(pageHostID: "a", chosen: "b", listHostID: "c", sites: ["a", "b", "c"]), "a")
    XCTAssertEqual(audienceEnrollHostID(pageHostID: nil, chosen: "b", listHostID: "c", sites: ["a", "b", "c"]), "b")
    XCTAssertEqual(audienceEnrollHostID(pageHostID: nil, chosen: "", listHostID: "c", sites: ["a", "b", "c"]), "c")
    XCTAssertEqual(audienceEnrollHostID(pageHostID: nil, chosen: "", listHostID: "gone", sites: ["a", "b"]), "")
    XCTAssertEqual(audienceEnrollHostID(pageHostID: nil, chosen: "", listHostID: nil, sites: ["only"]), "only")
    XCTAssertEqual(audienceEnrollHostID(pageHostID: "", chosen: "", listHostID: nil, sites: ["a", "b"]), "")
  }

  func testTheSubscriberCountReadsAsTheConsolesCard() {
    XCTAssertEqual(subscriberCountText(nil), "Counting subscribers…")
    XCTAssertEqual(subscriberCountText(0), "0 subscribers")
    XCTAssertEqual(subscriberCountText(1), "1 subscriber")
    XCTAssertEqual(subscriberCountText(1234), "1,234 subscribers")
  }
}
