import AglynCore
import Foundation
import XCTest

@testable import AglynEmailPlugin

/// The editor's port against what the console's own functions compute: `consent-group-native-fixture.json`, which
/// `consent-group-native-fixture.spec.ts` recomputes from `consent-group-editing.ts`, `consent-group-review.ts` and
/// `classifyConsentGroupsFailure`.
final class ConsentGroupEditingTests: XCTestCase {
  private static let fixture: [String: Any] = {
    let url = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .appendingPathComponent("lib/components/consent-group-native-fixture.json")
    let data = try! Data(contentsOf: url)
    return try! JSONSerialization.jsonObject(with: data) as! [String: Any]
  }()

  private var current: [ConsentGroupRow] {
    (Self.fixture["current"] as! [[String: Any]]).map {
      ConsentGroupRow(id: $0["id"] as! String, name: $0["name"] as! String, hostIDs: $0["hostIds"] as! [String])
    }
  }
  private var names: [String: String] { Self.fixture["names"] as! [String: String] }
  /// Decoded, not converted: `jsonValue` drops a null, and a participant's `lines: null` is what the review reads.
  private var preview: JSONValue {
    let data = try! JSONSerialization.data(withJSONObject: Self.fixture["preview"]!)
    return try! JSONDecoder().decode(JSONValue.self, from: data)
  }

  private func draft(_ raw: [String: Any]) -> ConsentGroupDraft {
    ConsentGroupDraft(
      mode: ConsentGroupEditMode(rawValue: raw["mode"] as! String)!, groupID: raw["groupId"] as? String,
      name: raw["name"] as! String, hostIDs: raw["hostIds"] as! [String])
  }

  private func reviewJSON(_ review: ConsentGroupReview) -> [String: Any] {
    [
      "title": review.title, "confirmLabel": review.confirmLabel,
      "sections": review.sections.map { section -> [String: Any] in
        [
          "id": section.id, "heading": section.heading as Any? ?? NSNull(),
          "items": section.items.map { ["id": $0.id, "text": $0.text, "tone": $0.warning ? "warning" : "info"] },
        ]
      },
    ]
  }

  private func assertSame(_ actual: Any, _ expected: Any, _ label: String, file: StaticString = #filePath, line: UInt = #line) {
    let a = try! JSONSerialization.data(withJSONObject: ["v": actual], options: [.sortedKeys])
    let b = try! JSONSerialization.data(withJSONObject: ["v": expected], options: [.sortedKeys])
    XCTAssertEqual(String(data: a, encoding: .utf8), String(data: b, encoding: .utf8), label, file: file, line: line)
  }

  func testDraftChangesDeclarationsAndErrors() {
    for raw in Self.fixture["cases"] as! [[String: Any]] {
      let draft = draft(raw["draft"] as! [String: Any])
      let expected = raw["change"] as! [String: Any]
      let change = describeConsentGroupDraft(current, draft)
      var actual: [String: Any] = [
        "kind": change.kind.rawValue, "name": change.name, "hostIds": change.hostIDs,
        "previousHostIds": change.previousHostIDs, "renamed": change.renamed, "added": change.added,
        "movedIn": change.movedIn.map { ["hostId": $0.hostID, "fromGroupId": $0.fromGroupID, "fromName": $0.fromName] },
        "removed": change.removed, "unselected": change.unselected,
        "donors": change.donors.map {
          ["groupId": $0.groupID, "name": $0.name, "losing": $0.losing, "remaining": $0.remaining, "dissolves": $0.dissolves, "absorbed": $0.absorbed]
        },
        "tooFewSites": change.tooFewSites, "empty": change.empty,
        "groupId": change.groupID as Any? ?? NSNull(), "previousName": change.previousName as Any? ?? NSNull(),
      ]
      if expected["previousName"] == nil { actual["previousName"] = nil }
      assertSame(actual, expected, "change \(draft)")

      let built = buildConsentGroupDeclaration(current, draft)
      var declaration: [String: Any] = [
        "groups": built.groups.map { entry -> [String: Any] in
          var fields: [String: Any] = ["name": entry.name, "hostIds": entry.hostIDs]
          if let id = entry.id { fields["id"] = id }
          return fields
        }
      ]
      declaration["editedIndex"] = built.editedIndex as Any? ?? NSNull()
      assertSame(declaration, raw["declaration"]!, "declaration \(draft)")

      let errors = validateConsentGroupDraft(current, draft)
      var errorFields: [String: Any] = [:]
      if let name = errors.name { errorFields["name"] = name }
      if let sites = errors.sites { errorFields["sites"] = sites }
      assertSame(errorFields, raw["errors"]!, "errors \(draft)")

      let siteName = { (id: String) in self.names[id] ?? id }
      assertSame(
        reviewJSON(describeConsentGroupReview(change: change, preview: preview, siteName: siteName, awaitsConfirmation: true)),
        raw["review"]!, "review \(draft)")
      assertSame(
        reviewJSON(describeConsentGroupReview(change: change, preview: nil, siteName: siteName, awaitsConfirmation: false)),
        raw["reviewNoPreview"]!, "review without a preview \(draft)")
    }
  }

  func testRefusalsSortLikeTheConsole() {
    for raw in Self.fixture["failures"] as! [[String: Any]] {
      let expected = raw["failure"] as! [String: Any]
      let failure = classifyConsentGroupsFailure(
        status: raw["status"] as! Int, body: raw["body"].flatMap { $0 is NSNull ? nil : jsonValue($0) }, action: raw["action"] as! String)
      XCTAssertEqual(failure.message, expected["message"] as? String, "\(raw)")
      switch failure {
      case .invalid(_, let errors):
        XCTAssertEqual(expected["kind"] as? String, "invalid")
        XCTAssertEqual(errors.count, (expected["errors"] as? [Any])?.count)
      case .stale(_, let current):
        XCTAssertEqual(expected["kind"] as? String, "stale")
        XCTAssertEqual(current == nil, expected["current"] is NSNull)
      case .inFlight(_, let changeID):
        XCTAssertEqual(expected["kind"] as? String, "in-flight")
        XCTAssertEqual(changeID, expected["changeId"] as? String)
      case .tookEffect: XCTAssertEqual(expected["kind"] as? String, "took-effect")
      case .locked: XCTAssertEqual(expected["kind"] as? String, "locked")
      case .refused(let status, _):
        XCTAssertEqual(expected["kind"] as? String, "refused")
        XCTAssertEqual(status, expected["status"] as? Int)
      }
    }
  }

  func testIssueMessagesNameTheSite() {
    XCTAssertEqual(
      consentGroupIssueMessage(ConsentGroupIssue(code: "site-in-two-groups", groupIndex: 0, hostID: "h1"), siteName: { _ in "Bakery" }),
      "Bakery can be in only one consent group.")
    XCTAssertEqual(
      consentGroupIssueMessage(ConsentGroupIssue(code: "something-new", groupIndex: nil, hostID: nil)),
      "This change can’t be made as it stands. Check the name and sites and try again.")
  }

  func testContinueWaitsForTheGapTheLeaseAndTheSweep() {
    XCTAssertEqual(nextConsentGroupContinue(nowMs: 10_000, lastCallMs: 9_000, leaseUntilMs: nil, phase: "carry", declaredAtMs: nil), 12_000)
    XCTAssertEqual(nextConsentGroupContinue(nowMs: 10_000, lastCallMs: 0, leaseUntilMs: 20_000, phase: "carry", declaredAtMs: nil), 21_000)
    XCTAssertEqual(nextConsentGroupContinue(nowMs: 10_000, lastCallMs: 0, leaseUntilMs: nil, phase: "sweep", declaredAtMs: 5_000), 365_000)
  }

  func testJobReadsDefensively() {
    let job = ConsentGroupJobView(["phase": "rehome", "lease": ["untilMs": 42], "stalled": true, "lastError": ["message": "Boom"], "failures": 3])
    XCTAssertEqual(job.phase, "rehome")
    XCTAssertEqual(job.leaseUntilMs, 42)
    XCTAssertTrue(job.stalled)
    XCTAssertEqual(job.lastError, "Boom")
    XCTAssertFalse(job.finished)
    XCTAssertTrue(ConsentGroupJobView(["phase": "canceled"]).finished)
    XCTAssertFalse(ConsentGroupJobView(nil).finished)
  }
}
