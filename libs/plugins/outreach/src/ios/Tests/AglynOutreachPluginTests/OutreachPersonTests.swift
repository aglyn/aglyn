// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation
import XCTest

@testable import AglynOutreachPlugin

private func cases(_ name: String) throws -> [(args: [Any], result: Any)] {
  var url = URL(fileURLWithPath: #filePath)
  for _ in 0..<7 { url.deleteLastPathComponent() }
  url.appendPathComponent("native/contracts/function-cases.generated.json")
  let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
  let function = (root?["functions"] as? [String: Any])?[name] as? [String: Any]
  let list = try XCTUnwrap(function?["cases"] as? [[String: Any]], "no cases for \(name)")
  return list.map { ($0["args"] as? [Any] ?? [], $0["result"] ?? NSNull()) }
}

// The console's `enrollment-timeline.spec.ts` fixture: steps a (email), b (call task), c (email in the thread).
private let steps = [
  SequenceStep(["id": "a", "kind": "email", "subject": "Hi", "replyInThread": false, "body": "Hi"]),
  SequenceStep(["id": "b", "kind": "task", "taskKind": "call", "title": "Call them", "delayBusinessDays": 1]),
  SequenceStep(["id": "c", "kind": "email", "delayBusinessDays": 3, "subject": "", "replyInThread": true, "body": "Again"]),
]
private let T = 1_790_263_800_000.0  // 2026-09-24T15:30:00Z
private let MIN = 60_000.0

private func enrollment(_ overrides: [String: Any] = [:]) -> [String: Any] {
  var data: [String: Any] = [
    "target": "contact", "contactId": "c-1", "contactName": "Keith Example", "email": "keith@example.com", "mailboxId": "mbx-1",
    "stepIndex": 1, "nextDueAtMs": T + 86_400_000, "status": "active", "enrolledByUid": "uid-zach", "gmailThreadId": "thread-1",
    "gmailThreadIds": ["thread-1"], "createdAtMs": T - 60 * MIN, "updatedAtMs": T,
    "stepRecords": [
      ["stepIndex": 0, "stepId": "a", "kind": "email", "atMs": T, "subject": "Hi Keith", "gmailThreadId": "thread-1", "links": ["https://calendar.example.com/book"]]
    ],
  ]
  for (key, value) in overrides { data[key] = value }
  return data
}

private func build(_ data: [String: Any] = enrollment(), history: [OutreachHistoryRow] = [], gateway: String? = nil) -> [OutreachTimelineEntry] {
  outreachEnrollmentTimeline(
    enrollment: data, steps: steps, history: history,
    memberName: { $0 == "uid-zach" ? "Zach" : $0 == "uid-lynn" ? "Lynn" : "a member" },
    formatTime: { "t+\(Int((($0 - T) / MIN).rounded()))m" }, gateway: gateway)
}

private func click(_ id: String, _ atMs: Double, _ fields: [String: Any] = [:]) -> OutreachHistoryRow {
  var data: [String: Any] = ["kind": "click", "atMs": atMs, "url": "https://calendar.example.com/book", "stepIndex": 0, "human": true]
  for (key, value) in fields { data[key] = value }
  return outreachHistoryRow(id, data)!
}

private let inbound: [String: Any] = [
  "id": "in-1", "threadId": "thread-1", "from": "keith@example.com", "fromName": "Keith Example", "subject": "Re: Hi Keith",
  "atMs": T + 40 * MIN, "kind": "reply", "body": "Sounds good — can you send pricing?",
]

final class OutreachPersonTests: XCTestCase {
  func testTheTimelineListsTheEnrollmentAndEachSend() {
    let entries = build()
    XCTAssertEqual(entries.map(\.kind), ["sent", "enrolled"])
    XCTAssertEqual(entries[0].title, "Email 1 · step 1 sent")
    XCTAssertEqual(entries[0].detail, "Subject: Hi Keith")
    XCTAssertEqual(entries[0].facts, ["1 tracked link"])
    XCTAssertEqual(entries[0].gmailThreadID, "thread-1")
    XCTAssertEqual(entries[1].title, "Enrolled")
    XCTAssertEqual(entries[1].facts, ["By Zach", "As a contact"])
  }

  func testACuratedSendAndATaskAndOnlyTheThreadStarterLinked() {
    let entries = build(
      enrollment([
        "stepRecords": [
          ["stepIndex": 0, "stepId": "a", "kind": "email", "atMs": T, "gmailThreadId": "thread-1"],
          ["stepIndex": 1, "stepId": "b", "kind": "task", "atMs": T + MIN, "taskId": "t-1"],
          ["stepIndex": 2, "stepId": "c", "kind": "email", "atMs": T + 2 * MIN, "gmailThreadId": "thread-1", "curated": "ai"],
        ]
      ]))
    XCTAssertEqual(entries[0].title, "Email 2 · step 3 sent")
    XCTAssertNil(entries[0].gmailThreadID)
    XCTAssertEqual(entries[0].facts, ["Curated copy — AI draft"])
    XCTAssertEqual(entries[1].kind, "task")
    XCTAssertEqual(entries[1].title, "Call task filed")
    XCTAssertEqual(entries[1].detail, "Call them")
    XCTAssertEqual(entries[2].gmailThreadID, "thread-1")
  }

  func testEachClickAndAScannersWithWhy() {
    let entries = build(
      enrollment([
        "engagement": [
          "clicks": 1, "firstClickAtMs": T + 5 * MIN, "lastClickAtMs": T + 5 * MIN, "lastClickUrl": "https://calendar.example.com/book",
          "machineClicks": 1, "loggedClicks": 1, "loggedMachineClicks": 1,
        ]
      ]),
      history: [click("h2", T + 5 * MIN), click("h1", T + 10_000, ["human": false, "machineReason": "too_soon"])])
    XCTAssertEqual(entries[0].kind, "click")
    XCTAssertEqual(entries[0].title, "Clicked a link")
    XCTAssertEqual(entries[0].url, "https://calendar.example.com/book")
    XCTAssertEqual(entries[0].facts, ["From Email 1 · step 1"])
    XCTAssertEqual(entries[0].tone, "success")
    XCTAssertEqual(entries[1].kind, "scanner")
    XCTAssertEqual(entries[1].title, "A scanner followed a link — not counted")
    XCTAssertTrue(entries[1].facts[1].hasPrefix("Read as a scanner: it came within 30 seconds"))
    XCTAssertFalse(entries.contains { $0.kind == "earlier-clicks" })
  }

  func testEarlierClicksAreOneLine() {
    let entries = build(
      enrollment([
        "engagement": ["clicks": 2, "firstClickAtMs": T + MIN, "lastClickAtMs": T + MIN, "lastClickUrl": "https://calendar.example.com/book", "machineClicks": 0]
      ]))
    let earlier = entries.filter { $0.kind == "earlier-clicks" }
    XCTAssertEqual(earlier.count, 1)
    XCTAssertEqual(earlier[0].atMs, T + MIN)
    XCTAssertEqual(earlier[0].title, "2 earlier clicks, kept as a total")
    XCTAssertEqual(earlier[0].url, "https://calendar.example.com/book")
    XCTAssertEqual(earlier[0].urlLabel, "Last link")
    XCTAssertEqual(earlier[0].facts, ["First and last at t+1m"])

    let later = build(
      enrollment([
        "engagement": [
          "clicks": 3, "firstClickAtMs": T + MIN, "lastClickAtMs": T + 9 * MIN, "lastClickUrl": "https://aglyn.com/pricing", "machineClicks": 0,
          "loggedClicks": 1, "loggedMachineClicks": 0,
        ]
      ]),
      history: [click("h1", T + 9 * MIN, ["url": "https://aglyn.com/pricing"])])
    let line = later.first { $0.kind == "earlier-clicks" }
    XCTAssertEqual(line?.title, "2 earlier clicks, kept as a total")
    XCTAssertNil(line?.url)
    XCTAssertEqual(line?.facts, ["First at t+1m"])
  }

  func testABounceAndAMembersStop() {
    let detail = "The mail gateway at example.com blocked the email. The server said: 550 permanent failure"
    let bounced = build(
      enrollment(["status": "bounced", "stopReason": "hard_bounce", "stopDetail": detail, "stoppedAtMs": T + 2 * MIN]), gateway: "barracuda")
    XCTAssertEqual(bounced[0].kind, "bounced")
    XCTAssertEqual(bounced[0].detail, detail)
    XCTAssertEqual(bounced[0].facts, ["Their mail gateway: Barracuda", "The address is on the do-not-contact list"])
    XCTAssertEqual(bounced[0].tone, "error")

    let history = [
      outreachHistoryRow("a3", ["kind": "action", "atMs": T + 30 * MIN, "action": "stop", "byUid": "uid-lynn", "detail": "Not a fit"])!,
      outreachHistoryRow("a2", ["kind": "action", "atMs": T + 20 * MIN, "action": "resume", "byUid": "uid-zach"])!,
      outreachHistoryRow("a1", ["kind": "action", "atMs": T + 10 * MIN, "action": "pause", "byUid": "uid-zach", "detail": "Out of office"])!,
    ]
    let stopped = build(
      enrollment(["status": "stopped", "stopReason": "manual", "stopDetail": "Not a fit", "stoppedAtMs": T + 30 * MIN, "stoppedByUid": "uid-lynn"]),
      history: history)
    XCTAssertEqual(stopped.prefix(3).map(\.title), ["Stopped by a member", "Resumed", "Paused"])
    XCTAssertEqual(stopped.prefix(3).map(\.detail), ["Not a fit", nil, "Out of office"])
    XCTAssertEqual(stopped.prefix(3).map(\.facts), [["By Lynn"], ["By Zach"], ["By Zach"]])
    XCTAssertEqual(stopped.filter { $0.kind == "stopped" }.count, 1)
  }

  func testAGatewayHoldAndItsRelease() {
    let entries = build(
      enrollment(["gatewayHold": ["gateway": "barracuda", "heldAtMs": T + 10 * MIN, "releasedByUid": "uid-zach", "releasedAtMs": T + 20 * MIN]]),
      history: [outreachHistoryRow("a1", ["kind": "action", "atMs": T + 20 * MIN, "action": "resume", "byUid": "uid-zach"])!])
    XCTAssertEqual(entries[0].kind, "released")
    XCTAssertEqual(entries[0].title, "Resumed past the Barracuda hold — sent anyway")
    XCTAssertEqual(entries[0].facts, ["By Zach"])
    XCTAssertEqual(entries[1].title, "Held — Barracuda refused this sender")
    XCTAssertFalse(entries.contains { $0.kind == "resumed" })
  }

  func testAReplyCarriesTheStopAndAnAnswerIsItsOwnLine() {
    var second = inbound
    second["id"] = "in-2"
    second["atMs"] = T + 90 * MIN
    second["body"] = "Perfect, thank you."
    let data = enrollment([
      "status": "replied", "stopReason": "reply", "stoppedAtMs": T + 40 * MIN, "inboundMessages": [inbound, second],
      "stepRecords": [
        ["stepIndex": 0, "stepId": "a", "kind": "email", "atMs": T, "subject": "Hi Keith", "gmailThreadId": "thread-1", "links": ["https://calendar.example.com/book"]],
        [
          "stepIndex": 1, "stepId": "", "kind": "manual_reply", "atMs": T + 60 * MIN, "byUid": "uid-zach", "from": "zach@rep.example.org",
          "body": "Here it is: $49 a month.", "subject": "Re: Hi Keith", "gmailThreadId": "thread-1",
        ],
      ],
    ])
    let entries = build(data)
    XCTAssertEqual(entries.map(\.kind), ["replied", "answered", "replied", "sent", "enrolled"])
    XCTAssertEqual(entries[0].facts, ["From keith@example.com", "Subject: Re: Hi Keith"])
    XCTAssertEqual(entries[1].title, "Answered in the thread")
    XCTAssertEqual(entries[1].facts, ["By Zach", "From zach@rep.example.org", "Subject: Re: Hi Keith"])
    XCTAssertEqual(entries[2].title, "Reply from Keith Example")
    XCTAssertEqual(entries[2].facts, ["From keith@example.com", "Subject: Re: Hi Keith", "The sequence stopped for them"])
    XCTAssertEqual(entries[2].tone, "info")

    // The composer's conversation, oldest first.
    let lines = outreachReplyThreadLines(data)
    XCTAssertEqual(lines.map(\.who), ["Sequence email", "Keith Example <keith@example.com>", "You, from zach@rep.example.org", "Keith Example <keith@example.com>"])
    XCTAssertEqual(lines.map(\.inbound), [false, true, false, true])
  }

  func testWhatAMemberMayDoAndTheHeadersOneButton() {
    let replied = enrollment(["status": "replied", "stopReason": "reply", "inboundMessages": [inbound]])
    XCTAssertEqual(enrollmentActions(replied, steps: steps), ["reply", "do_not_contact"])
    XCTAssertEqual(enrollmentPrimaryAction(enrollmentActions(replied, steps: steps)), "reply")
    let active = enrollment()
    XCTAssertEqual(enrollmentActions(active, steps: steps), ["curate", "pause", "stop", "do_not_contact"])
    XCTAssertEqual(enrollmentPrimaryAction(enrollmentActions(active, steps: steps)), "curate")
    let paused = enrollment(["status": "paused"])
    XCTAssertEqual(enrollmentPrimaryAction(enrollmentActions(paused, steps: steps)), "resume")
    XCTAssertEqual(enrollmentActions(enrollment(["status": "opted_out", "inboundMessages": [inbound]]), steps: steps), [])
    XCTAssertEqual(outreachNextEmailStepIndex(status: "active", stepIndex: 1, steps: steps), 2)
    XCTAssertNil(outreachNextEmailStepIndex(status: "finished", stepIndex: 1, steps: steps))
    XCTAssertEqual(outreachEmailStepLabel(steps, 2), "Email 2 · step 3")
  }

  func testTheRecordAnswersTheEnrollmentThatHeardFromThemLast() {
    var late = inbound
    late["atMs"] = T + 500 * MIN
    let docs = [
      FirestoreDocument(id: "e-quiet", data: ["status": "active"]),
      FirestoreDocument(id: "e-early", data: ["status": "replied", "inboundMessages": [inbound]]),
      FirestoreDocument(id: "e-late", data: ["status": "replied", "inboundMessages": [late]]),
      FirestoreDocument(id: "e-out", data: ["status": "opted_out", "inboundMessages": [late]]),
    ]
    XCTAssertEqual(outreachEnrollmentToAnswer(docs)?.id, "e-late")
    XCTAssertNil(outreachEnrollmentToAnswer([docs[0], docs[3]]))
  }

  func testTheComposerReadsTheRoutesCannedAnswer() throws {
    let answer = try JSONDecoder().decode(
      JSONValue.self,
      from: Data(
        """
        {"enrollment":{"status":"replied","inboundMessages":[{"id":"in-1","from":"keith@example.com","atMs":1,"body":"Hi"}]},
         "draft":{"answerId":"in-1","tracksLinks":true,"to":"keith@example.com","subject":"Re: Hi Keith",
                  "from":{"address":"rep@example.org","name":"Rep","provider":"google"}},"refusal":null}
        """.utf8))
    let thread = OutreachReplyThread(answer)
    XCTAssertEqual(thread.draft?.answerID, "in-1")
    XCTAssertEqual(thread.draft?.to, "keith@example.com")
    XCTAssertNil(thread.refusal)
    XCTAssertEqual(
      thread.footnote,
      "Sent as plain text from rep@example.org, in the same thread, with their message quoted beneath. Links you write go out as tracked short links, as in the sequence’s emails. The sequence stays where it is."
    )
    XCTAssertEqual(outreachReplyThreadLines(thread.enrollment).count, 1)
  }

  /// A canned AI draft only: no model is ever asked here.
  func testACuratedDraftIsUsedOnlyConfirmedAndClean() {
    var draft = CuratedDraft(stepIndex: 2, subject: "ignored", body: "Hi {{contact.firstName}}, a short follow-up.", steps: steps, source: "ai", prompt: "p", model: "m")
    XCTAssertFalse(draft.startsThread)
    XCTAssertEqual(draft.subject, "")
    XCTAssertFalse(draft.usable)
    draft.confirmed = true
    XCTAssertTrue(draft.usable)
    draft.decision = "use"
    XCTAssertEqual(draft.override?["source"] as? String, "ai")
    XCTAssertNil(draft.override?["edited"])
    XCTAssertNil(draft.override?["subject"])
    XCTAssertEqual(draft.override?["prompt"] as? String, "p")
    draft.body += " Two links https://a.example.com and https://b.example.com"
    XCTAssertFalse(draft.usable)
    XCTAssertEqual(draft.override?["edited"] as? Bool, true)
    draft.decision = "keep"
    XCTAssertNil(draft.override)
    let own = CuratedDraft.member(steps, 0)
    XCTAssertEqual(own?.startsThread, true)
    XCTAssertEqual(own?.subject, "Hi")
    XCTAssertEqual(own?.source, "member")
    XCTAssertNil(CuratedDraft.member(steps, 1))
  }

  func testCuratedStepVerdictsAreTheConsoles() throws {
    for (args, result) in try cases("validateOutreachCuratedStep") {
      let input = args[0] as? [String: Any] ?? [:]
      let got = validateOutreachCuratedStep(
        subject: input["subject"] as? String, body: input["body"] as? String ?? "", startsThread: input["startsThread"] as? Bool ?? false,
        path: args.count > 1 ? args[1] as? String ?? "override" : "override")
      let want = (result as? [[String: Any]] ?? []).map {
        CuratedIssue(path: $0["path"] as? String ?? "", code: $0["code"] as? String ?? "", message: $0["message"] as? String ?? "", severity: $0["severity"] as? String ?? "")
      }
      XCTAssertEqual(got, want, "\(input)")
    }
  }

  func testInThreadStepsAreTheConsoles() throws {
    for (args, result) in try cases("isInThreadEmailStep") {
      let list = (args[0] as? [[String: Any]] ?? []).map(SequenceStep.init)
      let got = isInThreadEmailStep(list, args[1] as? Int ?? 0, startStepIndex: args.count > 2 ? args[2] as? Int ?? 0 : 0)
      XCTAssertEqual(got, result as? Bool, "\(args.dropFirst())")
    }
  }

  func testAttestationsAndCampaignsReadAsTheConsolesFacts() {
    let data: [String: Any] = [
      "attestations": [
        "verified_deliverable": ["uid": "uid-lynn", "atMs": T],
        "us_business_address": ["uid": "uid-zach", "atMs": T + MIN],
      ],
      "campaignIds": ["c1", "c2"],
    ]
    let lines = outreachAttestationLines(
      data, memberName: { $0 == "uid-zach" ? "Zach" : $0 == "uid-lynn" ? "Lynn" : "a member" },
      formatTime: { "t+\(Int(((($0 ?? T) - T) / MIN).rounded()))m" })
    XCTAssertEqual(lines, ["This is a US business address — Zach, t+1m", "This address was verified as deliverable — Lynn, t+0m"])
    XCTAssertEqual(outreachAttestationLines([:], memberName: { $0 }, formatTime: { _ in "" }), [])
    XCTAssertEqual(outreachCampaignsFact(data, names: ["c1": "Spring launch"]), "Spring launch, c2")
    XCTAssertEqual(outreachCampaignsFact([:], names: [:]), "—")
    XCTAssertEqual(outreachCampaignName(FirestoreDocument(id: "c1", data: ["name": "Spring launch"])), "Spring launch")
    XCTAssertEqual(outreachCampaignName(FirestoreDocument(id: "c3", data: [:])), "c3")
    XCTAssertNil(outreachCampaignName(FirestoreDocument(id: "c2", data: ["name": "Old", "deletedAt": 1])))
    XCTAssertNil(outreachCampaignName(nil))
  }
}
