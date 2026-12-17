// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import Foundation
import XCTest

@testable import AglynEmailPlugin

/// The console's own answers, recorded by `generate-native-contracts.mjs`.
private func functionCases(_ name: String) throws -> [(args: [Any], result: Any)] {
  var url = URL(fileURLWithPath: #filePath)
  for _ in 0..<7 { url.deleteLastPathComponent() }
  url.appendPathComponent("native/contracts/function-cases.generated.json")
  let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
  let function = (root?["functions"] as? [String: Any])?[name] as? [String: Any]
  let cases = try XCTUnwrap(function?["cases"] as? [[String: Any]], "no cases for \(name)")
  return cases.map { ($0["args"] as? [Any] ?? [], $0["result"] ?? NSNull()) }
}

/// The emails detail pages (AGL-4305): a template's report replayed from the console, and the rest of their models.
final class EmailDetailTests: XCTestCase {
  func testTemplateReportIsTheConsoles() throws {
    for (index, item) in try functionCases("templateReport").enumerated() {
      let campaigns = (item.args.first as? [[String: Any]] ?? []).map { raw in
        TemplateMessage(
          id: raw["campaignId"] as? String ?? "", subject: raw["subject"] as? String ?? "", status: raw["status"] as? String ?? "",
          audience: raw["audience"] as? String ?? "", listID: raw["listId"] as? String, listName: raw["listName"] as? String,
          stats: raw["stats"] as? [String: Any],
          sentAt: (raw["sentAtMs"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }, sortAt: nil, campaignID: nil)
      }
      let got = templateReport(campaigns, truncated: item.args.count > 1 && item.args[1] as? Bool == true)
      let want = item.result as! [String: Any]
      func int(_ key: String) -> Int? { (want[key] as? NSNumber)?.intValue }
      XCTAssertEqual(got.sentEmails, int("sentCampaigns"), "case \(index)")
      XCTAssertEqual(got.totalEmails, int("totalCampaigns"), "case \(index)")
      XCTAssertEqual(got.recipients, int("recipients"), "case \(index)")
      XCTAssertEqual(got.sent, int("sent"), "case \(index)")
      XCTAssertEqual(got.delivered, int("delivered"), "case \(index)")
      XCTAssertEqual(got.uniqueOpens, int("uniqueOpens"), "case \(index)")
      XCTAssertEqual(got.uniqueClicks, int("uniqueClicks"), "case \(index)")
      XCTAssertEqual(got.opens, int("opens"), "case \(index)")
      XCTAssertEqual(got.bounced, int("bounced"), "case \(index)")
      XCTAssertEqual(got.complained, int("complained"), "case \(index)")
      XCTAssertEqual(got.unsubscribes, int("unsubscribes"), "case \(index)")
      XCTAssertEqual(got.caveats.map(\.id), (want["caveats"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }, "case \(index)")
      XCTAssertEqual(got.caveats.map(\.message), (want["caveats"] as? [[String: Any]] ?? []).compactMap { $0["message"] as? String }, "case \(index)")
      let rates = want["rates"] as? [String: Any] ?? [:]
      for key in ["delivery", "open", "click", "clickToOpen", "bounce", "complaint", "unsubscribe"] {
        let rate = got.rates[key] ?? nil
        guard let expected = rates[key] as? [String: Any] else {
          XCTAssertNil(rate, "case \(index) \(key)")
          continue
        }
        XCTAssertEqual(rate?.value ?? -1, (expected["value"] as? NSNumber)?.doubleValue ?? -2, accuracy: 1e-9, "case \(index) \(key)")
        XCTAssertEqual(rate?.denominatorLabel, expected["denominatorLabel"] as? String, "case \(index) \(key)")
      }
      let audiences = want["audiences"] as? [[String: Any]] ?? []
      XCTAssertEqual(got.audiences.map(\.id), audiences.compactMap { $0["id"] as? String }, "case \(index)")
      XCTAssertEqual(got.audiences.map(\.label), audiences.compactMap { $0["label"] as? String }, "case \(index)")
      XCTAssertEqual(got.audiences.map(\.emails), audiences.compactMap { ($0["campaigns"] as? NSNumber)?.intValue }, "case \(index)")
      XCTAssertEqual(got.audiences.map(\.addressed), audiences.compactMap { ($0["addressed"] as? NSNumber)?.intValue }, "case \(index)")
    }
  }

  func testASendTimeIsWhenItWentOutAndAHeldSendHasNone() {
    XCTAssertEqual(emailSendTime(["sentAt": 2000, "sendAtMs": 1000]), Date(timeIntervalSince1970: 2))
    XCTAssertEqual(emailSendTime(["sendAtMs": 1000]), Date(timeIntervalSince1970: 1))
    XCTAssertNil(emailSendTime(["status": "scheduled", "sendAtMs": 1000, "staffReview": ["state": "held"]]))
  }

  func testProvenanceSaysWhereAnInstalledTemplateCameFrom() {
    XCTAssertNil(templateProvenanceNote(["displayName": "Mine"]))
    let offered = templateProvenanceNote(["installedFrom": ["listingId": "l1", "version": "2", "standing": "listed"]])
    XCTAssertEqual(offered?.warn, false)
    XCTAssertTrue(offered?.note.hasPrefix("Installed from a marketplace listing version 2. Its content is versioned") == true)
    XCTAssertEqual(templateProvenanceNote(["installedFrom": ["listingId": "l1", "standing": "revoked"]])?.warn, true)
    XCTAssertTrue(templateProvenanceNote(["source": ["listingId": "l1"]])?.note.contains("has not been checked here") == true)
  }

  func testASendingDomainSaysWhatItsStateMeans() {
    XCTAssertEqual(describeSendingDomain(status: "verified", pendingProvider: nil, issueError: nil, missing: nil).label, "Verified")
    XCTAssertTrue(describeSendingDomain(status: "failed", pendingProvider: nil, issueError: nil, missing: ["TXT:x"]).text.contains("TXT:x"))
    XCTAssertEqual(describeSendingDomain(status: "requested", pendingProvider: true, issueError: "at-capacity", missing: nil).label, "Waiting for room")
    XCTAssertEqual(describeSendingDomain(status: "requested", pendingProvider: true, issueError: nil, missing: nil).label, "Waiting on a signing key")
    XCTAssertEqual(describeSendingDomain(status: "requested", pendingProvider: true, issueError: "boom", missing: nil).label, "Key request failed")
    XCTAssertTrue(sendingDomainRemovalText(domain: "a.com", selected: "b.com", platformDomain: nil).hasPrefix("The claim and the signing key are dropped"))
    XCTAssertTrue(sendingDomainRemovalText(domain: "a.com", selected: "a.com", platformDomain: "a.com").contains("back to the shared address"))
    let record = SendingDomainRecord(
      .object([
        "domain": .string("a.com"), "status": .string("records-issued"),
        "records": .array([.object(["type": .string("TXT"), "name": .string("a.com"), "value": .string("v=spf1"), "purpose": .string("spf")])]),
      ]))
    XCTAssertEqual(record?.records.first?.purposeLabel, "Authorization")
    XCTAssertEqual(record?.state.label, "Publish the records")
  }

  func testConsentGroupsAreTheOnesASendHonors() {
    let org: [String: Any] = [
      "hosts": ["h1": true, "h2": true, "h3": true, "h4": true],
      "consentGroups": [
        "brand": ["name": "Brand", "hostIds": ["h2", "h1"]],
        "solo": ["name": "Solo", "hostIds": ["h3"]],
        "h4": ["name": "A site's id", "hostIds": ["h3", "h4"]],
      ],
    ]
    XCTAssertEqual(consentGroups(org), [ConsentGroupRow(id: "brand", name: "Brand", hostIDs: ["h1", "h2"])])
    XCTAssertEqual(unusableConsentGroupCount(org), 2)
    XCTAssertEqual(consentGroupDisclosure(name: "Brand", sites: 2), "You'll receive marketing email from Brand, which covers 2 sites.")
    XCTAssertNil(consentGroupChange(org))
  }

  @MainActor
  func testOpensTheConsolesEmailsPagesNatively() {
    let registry = NativePluginRegistry()
    let result = NativePluginLoader.load(
      [
        NativePluginManifestEntry(
          id: "email",
          contributes: [
            "screens": EmailSection.allCases.map(\.screen) + [
              "email.template", "email.topic", "email.sending-domain", "email.import.existing", "email.import.consent", "email.list.transfer",
            ],
            "quickActions": ["email.open"],
            "deepLinks": [
              "email.page", "email.messages-page", "email.templates-page", "email.audiences-page", "email.topics-page",
              "email.sending-page", "email.suppressions-page", "email.message-page", "email.list-page",
              "email.message-edit-page", "email.list-edit-page", "email.template-page", "email.topic-page",
              "email.sending-domain-page", "email.consent-groups-page", "email.site-suppressions-page",
            ],
          ], register: registerEmailNative)
      ], into: registry)
    XCTAssertEqual(result.failed, [])
    XCTAssertNotNil(registry.screen("email.consent-groups"))
    XCTAssertEqual(
      registry.resolve("https://app.aglyn.com/acme/hosts/shop/emails/templates/t1"),
      .screen("email.template", ["orgSlug": "acme", "hostSlug": "shop", "id": "t1"]))
    XCTAssertEqual(
      registry.resolve("https://app.aglyn.com/acme/emails/suppressions/shop"),
      .screen("email.suppressions", ["orgSlug": "acme", "hostId": "shop"]))
    XCTAssertEqual(
      registry.resolve("https://app.aglyn.com/acme/hosts/shop/emails/audiences/l1/edit"),
      .screen("email.audiences", ["orgSlug": "acme", "hostSlug": "shop", "list": "l1", "edit": "edit"]))
  }
}
