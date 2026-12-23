// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation
import XCTest

@testable import AglynBusinessPhonePlugin

private func functionCases(_ name: String) throws -> [(args: [Any], result: Any)] {
  var url = URL(fileURLWithPath: #filePath)
  for _ in 0..<7 { url.deleteLastPathComponent() }
  url.appendPathComponent("native/contracts/function-cases.generated.json")
  let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
  let function = (root?["functions"] as? [String: Any])?[name] as? [String: Any]
  let cases = try XCTUnwrap(function?["cases"] as? [[String: Any]], "no cases for \(name)")
  return cases.map { ($0["args"] as? [Any] ?? [], $0["result"] ?? NSNull()) }
}

private func json(_ value: Any) -> JSONValue? { jsonValue(value) }

final class PhoneTests: XCTestCase {
  /// A number reads as the console's `formatPhoneForDisplay` reads it.
  func testFormatPhoneForDisplayIsTheConsoles() throws {
    let cases = try functionCases("formatPhoneForDisplay")
    XCTAssertFalse(cases.isEmpty)
    for (index, item) in cases.enumerated() {
      XCTAssertEqual(formatPhoneForDisplay(item.args[0] as! String), item.result as? String, "case \(index)")
    }
  }

  /// Saved replies fill as the console's `fillPhoneTemplate` fills them, spacing and leftovers included.
  func testFillPhoneTemplateIsTheConsoles() throws {
    let cases = try functionCases("fillPhoneTemplate")
    XCTAssertFalse(cases.isEmpty)
    for (index, item) in cases.enumerated() {
      let links = item.args[1] as? [String: Any] ?? [:]
      let got = fillPhoneTemplate(
        item.args[0] as! String, siteLink: links["siteLink"] as? String, businessName: links["businessName"] as? String)
      XCTAssertEqual(got, item.result as? String, "case \(index)")
    }
  }

  /// The registration's "Still needed" list is the console's, field for field and in its order.
  func testMissingComplianceFieldsIsTheConsoles() throws {
    let cases = try functionCases("missingComplianceFields")
    XCTAssertFalse(cases.isEmpty)
    for (index, item) in cases.enumerated() {
      let form = PhoneComplianceForm(json(item.args[0]))
      XCTAssertEqual(missingComplianceFields(form), item.result as? [String], "case \(index)")
    }
  }

  /// A call reads as the console's `describeCallForTimeline` reads it.
  func testDescribeCallIsTheConsoles() throws {
    let cases = try functionCases("describeCallForTimeline")
    XCTAssertFalse(cases.isEmpty)
    for (index, item) in cases.enumerated() {
      XCTAssertEqual(describeCallForTimeline(PhoneCall(json(item.args[0]))), item.result as? String, "case \(index)")
    }
  }

  func testFormatPhoneTime() {
    let utc = TimeZone(identifier: "UTC")!
    // Friday 2026-12-11 14:40 UTC.
    let now = 1_797_000_000_000.0
    let at = 1_796_993_640_000.0
    XCTAssertEqual(formatPhoneTime(0, nowMs: now, timeZone: utc), "")
    XCTAssertEqual(formatPhoneTime(at, nowMs: at + 60_000, timeZone: utc), formatPhoneTime(at, nowMs: at, timeZone: utc))
    let day = 24 * 60 * 60 * 1000.0
    let today = formatPhoneTime(at, nowMs: at + 1000, timeZone: utc)
    XCTAssertTrue(today.hasSuffix("AM") || today.hasSuffix("PM"), today)
    XCTAssertFalse(today.contains(" 0"), today)
    let lastWeek = formatPhoneTime(at - 2 * day, nowMs: at, timeZone: utc)
    XCTAssertEqual(lastWeek.split(separator: " ").count, 3, lastWeek)
    XCTAssertTrue(lastWeek.hasSuffix(today), "\(lastWeek) vs \(today)")
    XCTAssertEqual(formatPhoneTime(at - 30 * day, nowMs: at, timeZone: utc).split(separator: " ").count, 2)
    // Fixed instants: 2026-11-03 09:05 UTC reads "Nov 3" a month on; "9:05 AM" the same day.
    let nov3 = 1_793_696_700_000.0
    XCTAssertEqual(formatPhoneTime(nov3, nowMs: nov3 + 30 * day, timeZone: utc), "Nov 3")
    XCTAssertEqual(formatPhoneTime(nov3, nowMs: nov3 + 60_000, timeZone: utc), "9:05 AM")
    XCTAssertEqual(formatPhoneTime(nov3, nowMs: nov3 + 2 * day, timeZone: utc), "Tue 9:05 AM")
  }

  func testStatusWords() {
    XCTAssertEqual(phoneStatusWord("delivered"), "Delivered")
    XCTAssertEqual(phoneStatusWord("failed"), "Not delivered")
    XCTAssertEqual(phoneStatusWord("undelivered"), "Not delivered")
    XCTAssertEqual(phoneStatusWord("queued"), "Sending")
    XCTAssertEqual(phoneStatusWord("sent"), "Sent")
    XCTAssertEqual(phoneStatusWord("received"), "Sent")
    XCTAssertEqual(
      phoneComplianceStatusWords,
      [
        "draft": "Not sent yet", "submitted": "Sent to the carriers", "in-review": "Carriers are reviewing it",
        "approved": "Approved: texts deliver", "rejected": "Not approved",
      ])
    XCTAssertEqual(phonePortStatusWord("submitted"), "requested")
    XCTAssertEqual(phonePortStatusWord("in-progress"), "in progress")
    XCTAssertEqual(phonePortStatusWord("completed"), "completed")
  }

  func testClock() {
    XCTAssertEqual(toClock(9 * 60), "09:00")
    XCTAssertEqual(toClock(17 * 60 + 30), "17:30")
    XCTAssertEqual(toClock(0), "00:00")
    XCTAssertEqual(toClock(1440), "00:00")
    XCTAssertEqual(fromClock("09:00"), 540)
    XCTAssertEqual(fromClock("17:30"), 1050)
    XCTAssertEqual(fromClock(""), 0)
    XCTAssertEqual(fromClock("9"), 540)
    XCTAssertEqual(fromClock("ab:cd"), 0)
    for minute in stride(from: 0, to: 1440, by: 15) { XCTAssertEqual(fromClock(toClock(minute)), minute) }
  }

  func testMessageLineAndCallWords() {
    let outbound = PhoneMessage(json(["id": "m1", "direction": "outbound", "body": "Hi", "status": "delivered", "atMs": 0, "byName": "Sam"]))
    XCTAssertEqual(outbound.line, " · Sam Delivered")
    let unnamed = PhoneMessage(json(["id": "m2", "direction": "outbound", "body": "Hi", "status": "queued", "atMs": 0]))
    XCTAssertEqual(unnamed.line, " · Sending")
    let inbound = PhoneMessage(json(["id": "m3", "direction": "inbound", "body": "Hi", "status": "received", "atMs": 0]))
    XCTAssertEqual(inbound.line, "")
    let pending = PhoneCall(json(["id": "c", "status": "voicemail", "voicemail": ["durationSec": 12, "transcriptStatus": "pending"]]))
    XCTAssertEqual(pending.whatHappened, "Voicemail")
    XCTAssertEqual(pending.voicemailLine, "Transcribing…")
    let failed = PhoneCall(json(["id": "c", "status": "voicemail", "voicemail": ["durationSec": 12, "transcriptStatus": "failed"]]))
    XCTAssertEqual(failed.voicemailLine, "12 second message")
    let missed = PhoneCall(json(["id": "c", "status": "missed", "direction": "inbound"]))
    XCTAssertEqual(missed.whatHappened, "Missed call")
    XCTAssertNil(missed.voicemailLine)
  }

  /// The registration form starts from the console's EMPTY_FORM, takes the saved form over it, and follows the number's kind.
  func testComplianceFormEditing() {
    let empty = PhoneComplianceForm.editing(nil, numberKind: "local")
    XCTAssertEqual(empty.kind, "a2p10dlc")
    XCTAssertEqual(empty.businessType, "llc")
    XCTAssertEqual(empty.sampleMessages, ["", ""])
    XCTAssertEqual(empty.country, "US")
    XCTAssertEqual(empty.monthlyVolume, 1000)
    let saved = PhoneComplianceForm.editing(json(["kind": "a2p10dlc", "legalBusinessName": "Juniper", "businessType": "nonprofit"]), numberKind: "tollFree")
    XCTAssertEqual(saved.kind, "tollFree")
    XCTAssertEqual(saved.legalBusinessName, "Juniper")
    XCTAssertEqual(saved.businessType, "nonprofit")
    XCTAssertEqual(saved.sampleMessages, ["", ""])
  }

  /// Settings post back everything the status route gave, with the edited fields over it.
  func testSettingsRoundTrip() {
    var settings = PhoneSettings(
      json([
        "timeZone": "America/Chicago", "hours": [], "ringDuringHours": "cells", "forwardTo": ["+18305550142"], "ringSeconds": 25,
        "voicemailGreeting": "Hi", "closedGreeting": "Closed", "voicemailTranscription": true, "missedCallText": "",
        "templates": [["id": "website", "label": "Website", "body": "{siteLink}"]], "updatedAtMs": 1,
      ]))
    settings.setSpan(3, PhoneOpenSpan(day: 3, openMinute: 540, closeMinute: 1020))
    settings.setSpan(1, PhoneOpenSpan(day: 1, openMinute: 540, closeMinute: 1020))
    XCTAssertEqual(settings.hours.map(\.day), [1, 3])
    settings.setSpan(3, nil)
    XCTAssertEqual(settings.hours.map(\.day), [1])
    let stored = settings.stored
    XCTAssertEqual(stored["ringDuringHours"]?.stringValue, "cells")
    XCTAssertEqual(stored["updatedAtMs"]?.numberValue, 1)
    XCTAssertEqual(stored["hours"]?.arrayValue?.first?["openMinute"]?.numberValue, 540)
    XCTAssertEqual(stored["templates"]?.arrayValue?.first?["label"]?.stringValue, "Website")
  }

  func testStatusReadsCanManageAndFirstNumber() {
    let status = PhoneStatus(
      json([
        "configured": true, "hasAccount": true, "canManage": false, "myCell": "+18305550199",
        "numbers": [["id": "n1", "e164": "+18305550100", "kind": "local", "hostId": "h1", "label": "Front desk"]],
        "compliance": ["status": "rejected", "rejectionReason": "Website does not load", "form": ["legalBusinessName": "Juniper"]],
        "settings": ["timeZone": "America/Chicago"], "ports": [["id": "p1", "numbers": ["+18305550142"], "status": "in-progress"]],
      ]))
    XCTAssertFalse(status.canManage)
    XCTAssertEqual(status.number?.id, "n1")
    XCTAssertEqual(status.complianceStatus, "rejected")
    XCTAssertEqual(status.rejectionReason, "Website does not load")
    XCTAssertEqual(status.ports.first?.line, "(830) 555-0142: in progress")
  }

  /// A refusal reads as the console's `readAnswer` reads it: `not-found` for a 404, else the route's reason.
  func testRouteErrorReasons() {
    let entitlement = phoneRouteError(
      ConsoleAPIError(status: 403, message: "x", body: ["error": "Phone is an add-on.", "reason": "entitlement"]))
    XCTAssertEqual(entitlement.reason, "entitlement")
    XCTAssertEqual(entitlement.message, "Phone is an add-on.")
    XCTAssertEqual(phoneRouteError(ConsoleAPIError(status: 404, message: "x", body: ["reason": "entitlement"])).reason, "not-found")
    let bare = phoneRouteError(ConsoleAPIError(status: 500, message: "x", body: nil))
    XCTAssertEqual(bare.reason, "unreachable")
    XCTAssertEqual(bare.message, "Phone could not be reached. Try again.")
  }

  func testTimelineIsInTimeOrder() {
    let conversation = PhoneConversation(
      thread: PhoneThread(json(["id": "t"])),
      messages: [PhoneMessage(json(["id": "a", "atMs": 30])), PhoneMessage(json(["id": "b", "atMs": 10]))],
      calls: [PhoneCall(json(["id": "c", "startedAtMs": 20]))])
    XCTAssertEqual(conversation.timeline.map(\.id), ["m-b", "c-c", "m-a"])
  }
}
