// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import Foundation

/*
 * ONE PERSON IN A SEQUENCE, THE REST OF IT (AGL-4305; the Kotlin plugin's `OutreachPerson.kt`): the Activity timeline
 * (`outreachEnrollmentTimeline`), Reply in thread (`reply-dialog.tsx`, the CRM record's `record-reply-button.tsx`) and
 * Curate next step (`curate-step-dialog.tsx`, `curated-step-editor.tsx`), ported line for line. Every write is the
 * console's route: `enrollments/thread`, `enrollments/reply`, `enrollments/gateway`, `curate/draft` and `curate/save`.
 */

// MARK: Reading the stored enrollment

private func finite(_ value: Any?) -> Double? {
  guard let number = value as? NSNumber, number.doubleValue.isFinite else { return nil }
  return number.doubleValue
}

private func texts(_ value: Any?) -> [String] { (value as? [Any] ?? []).compactMap { $0 as? String }.filter { !$0.isEmpty } }

/// The console's `OUTREACH_MAIL_GATEWAY_LABELS` (`MAIL_GATEWAY_LABELS`).
let outreachMailGatewayLabels: [String: String] = [
  "barracuda": "Barracuda", "proofpoint": "Proofpoint", "mimecast": "Mimecast", "google": "Google Workspace",
  "microsoft": "Microsoft 365", "other": "Other mail gateway", "none": "No MX record",
]

/// `OUTREACH_ENROLLMENT_HISTORY_MAX`: the most rows one person's history holds.
let outreachEnrollmentHistoryMax = 500

/// One message the person wrote (`readOutreachInboundMessages`).
struct OutreachInbound: Equatable {
  var id: String
  var threadID: String?
  var from: String
  var fromName: String
  var subject: String
  var atMs: Double
  var kind: String
  var body: String
}

/// What the person wrote, oldest first; one without an id or a sender is dropped.
func outreachInboundMessages(_ value: Any?) -> [OutreachInbound]? {
  guard let list = value as? [Any] else { return nil }
  let messages: [OutreachInbound] = list.compactMap { entry in
    guard let raw = entry as? [String: Any] else { return nil }
    let id = raw["id"] as? String ?? "", from = raw["from"] as? String ?? ""
    guard !id.isEmpty, !from.isEmpty else { return nil }
    let kind = raw["kind"] as? String ?? ""
    return OutreachInbound(
      id: id, threadID: (raw["threadId"] as? String).flatMap { $0.isEmpty ? nil : $0 }, from: from, fromName: raw["fromName"] as? String ?? "",
      subject: raw["subject"] as? String ?? "", atMs: finite(raw["atMs"]) ?? 0,
      kind: ["reply", "auto_reply", "opt_out"].contains(kind) ? kind : "reply", body: raw["body"] as? String ?? "")
  }
  return messages.enumerated().sorted { ($0.element.atMs, $0.offset) < ($1.element.atMs, $1.offset) }.map(\.element)
}

/// One row of the person's history (`readOutreachHistoryEntry`): a click, an open or a member's act.
struct OutreachHistoryRow: Equatable {
  var id: String
  var kind: String
  var atMs: Double
  var url: String?
  var stepIndex = 0
  var human = false
  var machineReason: String?
  var answer = false
  var source: String?
  var action = ""
  var byUID = ""
  var detail: String?
}

func outreachHistoryRow(_ id: String, _ data: [String: Any]) -> OutreachHistoryRow? {
  guard let atMs = finite(data["atMs"]) else { return nil }
  let kind = data["kind"] as? String
  let step = finite(data["stepIndex"]).flatMap { $0 >= 0 && $0.rounded() == $0 ? Int($0) : nil } ?? 0
  let human = data["human"] as? Bool == true
  let reason = data["machineReason"] as? String
  switch kind {
  case "click":
    return OutreachHistoryRow(
      id: id, kind: "click", atMs: atMs, url: (data["url"] as? String).flatMap { $0.isEmpty ? nil : $0 }, stepIndex: step, human: human,
      machineReason: human ? nil : (["agent", "too_soon", "method"].contains(reason ?? "") ? reason : nil), answer: data["answer"] as? Bool == true)
  case "open":
    let source = data["source"] as? String
    return OutreachHistoryRow(
      id: id, kind: "open", atMs: atMs, stepIndex: step, human: human,
      machineReason: human ? nil : (outreachOpenMachineReasonLabels[reason ?? ""] != nil ? reason : nil),
      source: outreachOpenSourceLabels[source ?? ""] != nil ? source : nil)
  case "action":
    guard let action = data["action"] as? String, ["pause", "resume", "stop", "do_not_contact"].contains(action) else { return nil }
    return OutreachHistoryRow(
      id: id, kind: "action", atMs: atMs, action: action, byUID: data["byUid"] as? String ?? "",
      detail: (data["detail"] as? String).flatMap { $0.isEmpty ? nil : $0 })
  default:
    return nil
  }
}

// MARK: The timeline (`enrollment-timeline.ts`)

/// "Email 2 · step 3" for an email step, "Step 2 · Call" for a task, "Step 4" for one the sequence no longer has.
func outreachStepName(_ steps: [SequenceStep], _ stepIndex: Int) -> String {
  guard stepIndex >= 0, stepIndex < steps.count else { return "Step \(stepIndex + 1)" }
  let step = steps[stepIndex]
  if step.kind == "email" {
    let position = steps.prefix(stepIndex + 1).filter { $0.kind == "email" }.count
    return "Email \(position) · step \(stepIndex + 1)"
  }
  if step.kind == "task" { return "Step \(stepIndex + 1) · \(taskKindLabel(step.taskKind))" }
  return "Step \(stepIndex + 1)"
}

private func taskKindLabel(_ kind: String) -> String { taskKindLabels.first { $0.0 == kind }?.1 ?? kind }

/// Why a click was read as a scanner's (`OUTREACH_MACHINE_REASON_LABELS`).
let outreachMachineReasonLabels: [String: String] = [
  "agent": "the request named itself as a scanner or a link preview",
  "too_soon": "it came within 30 seconds of the email arriving, faster than anyone reads",
  "method": "it checked the link without opening the page",
]

/// Why a fetch of the tracking image was not counted as an open (`OUTREACH_OPEN_MACHINE_REASON_LABELS`).
let outreachOpenMachineReasonLabels: [String: String] = [
  "agent": "the request named itself as a scanner or a preview",
  "too_soon": "it came within 30 seconds of the email arriving, faster than anyone reads",
  "method": "it checked the image without loading it",
  "image_proxy": "Yahoo’s image proxy fetched it, which it does whether or not the person reads it",
  "privacy_proxy": "Apple Mail’s privacy protection fetched it as the email arrived",
  "scanner": "a mail provider’s or a security product’s scanner fetched it, not the person",
]

/// Where a fetch of the tracking image came from (`OUTREACH_OPEN_SOURCE_LABELS`).
let outreachOpenSourceLabels: [String: String] = [
  "google": "From Google’s network",
  "microsoft_filter": "From Microsoft’s mail filter",
  "microsoft": "From Microsoft’s mail servers",
  "apple": "From Apple’s privacy relay",
  "yahoo": "From Yahoo’s mail proxy",
  "other": "From an address outside the mail providers’ networks",
]

/// One line of the timeline (`OutreachTimelineEntry`).
struct OutreachTimelineEntry: Equatable, Identifiable {
  var key: String
  var kind: String
  var atMs: Double
  var title: String
  var detail: String?
  var facts: [String] = []
  var url: String?
  var urlLabel: String?
  var gmailThreadID: String?
  var tone = "default"
  var id: String { key }
}

private let tieOrder: [String: Int] = [
  "finished": 0, "replied": 1, "auto-reply": 4, "answered": 5, "bounced": 1, "opted-out": 1, "failed": 1, "stopped": 2,
  "do-not-contact": 2, "paused": 2, "held": 2, "released": 3, "resumed": 3, "click": 4, "scanner": 4, "earlier-clicks": 4, "open": 4,
  "machine-open": 4, "task": 5, "sent": 5, "curated": 6, "skipped": 7, "enrolled": 8,
]

private func plural(_ count: Int, _ one: String, _ many: String) -> String { "\(count) \(count == 1 ? one : many)" }

/// The engagement totals (`readOutreachEngagement`) and the click summary (`outreachClickSummary`).
struct OutreachEngagement {
  var clicks = 0, machineClicks = 0, loggedClicks = 0, loggedMachineClicks = 0, loggedOpens = 0
  var firstClickAtMs: Double?, lastClickAtMs: Double?, lastClickURL: String?
  var unloggedClicks: Int { clicks - loggedClicks }
  var unloggedMachineClicks: Int { machineClicks - loggedMachineClicks }

  init(_ raw: Any?) {
    let data = raw as? [String: Any] ?? [:]
    let count = { (key: String) -> Int in
      guard let value = finite(data[key]) ?? (data[key] as? String).flatMap(Double.init), value > 0 else { return 0 }
      return Int(value.rounded(.down))
    }
    clicks = count("clicks")
    machineClicks = count("machineClicks")
    let opens = count("opens"), machineOpens = count("machineOpens")
    loggedClicks = min(count("loggedClicks"), clicks)
    loggedMachineClicks = min(count("loggedMachineClicks"), machineClicks)
    loggedOpens = min(count("loggedOpens"), opens + machineOpens)
    firstClickAtMs = finite(data["firstClickAtMs"])
    lastClickAtMs = finite(data["lastClickAtMs"])
    lastClickURL = data["lastClickUrl"] as? String
  }
}

/// The timeline, newest first (`outreachEnrollmentTimeline`): built only from what is stored.
func outreachEnrollmentTimeline(
  enrollment data: [String: Any], steps: [SequenceStep], history: [OutreachHistoryRow]?, memberName: (String) -> String,
  formatTime: (Double) -> String, gateway: String? = nil
) -> [OutreachTimelineEntry] {
  var entries: [OutreachTimelineEntry] = []
  let history = history ?? []
  func byWhom(_ uid: String?) -> String? {
    guard let uid, !uid.isEmpty else { return nil }
    return "By \(memberName(uid))"
  }
  let status = data["status"] as? String ?? "stopped"
  let stopReason = data["stopReason"] as? String
  let stopDetail = data["stopDetail"] as? String
  let stoppedAtMs = finite(data["stoppedAtMs"])
  let createdAtMs = finite(data["createdAtMs"]) ?? 0
  let updatedAtMs = finite(data["updatedAtMs"]) ?? 0
  let records = (data["stepRecords"] as? [Any] ?? []).map { $0 as? [String: Any] }
  let inbound = outreachInboundMessages(data["inboundMessages"]) ?? []
  let gatewayName = gateway.flatMap { outreachMailGatewayLabels[$0] }

  // The enrollment
  if createdAtMs != 0 {
    let leadID = (data["leadId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
    let lead = data["target"] as? String == "lead" || (data["target"] == nil && leadID != nil && (data["contactId"] as? String ?? "").isEmpty)
    entries.append(
      OutreachTimelineEntry(
        key: "enrolled", kind: "enrolled", atMs: createdAtMs, title: "Enrolled",
        facts: [
          byWhom(data["enrolledByUid"] as? String), lead ? "As a lead" : "As a contact",
          data["cold"] as? Bool == true ? "Cold — confirmed by the member who enrolled them" : nil,
        ].compactMap { $0 }))
  }

  // Skipped at enrollment
  let skipped: [(stepIndex: Int, atMs: Double)] = (data["skippedSteps"] as? [Any] ?? []).compactMap { entry in
    guard let raw = entry as? [String: Any], let index = finite(raw["stepIndex"]), index >= 0, index.rounded() == index else { return nil }
    return (Int(index), finite(raw["atMs"]) ?? 0)
  }
  if !skipped.isEmpty {
    let declared = finite(data["startStepIndex"]).flatMap { $0 > 0 && $0.rounded() == $0 ? Int($0) : nil }
    let start = declared ?? skipped.count
    entries.append(
      OutreachTimelineEntry(
        key: "skipped", kind: "skipped", atMs: skipped[0].atMs != 0 ? skipped[0].atMs : createdAtMs,
        title: skipped.count == 1
          ? "Began at step \(start + 1) — step 1 skipped" : "Began at step \(start + 1) — steps 1–\(skipped.count) skipped",
        detail: "Already done by hand before they were enrolled, so the sequence never sent them.",
        facts: skipped.map { outreachStepName(steps, $0.stepIndex) }))
  }

  // Curated copies
  for (key, override) in curatedOverrides(data) where override.draftedAtMs != 0 {
    entries.append(
      OutreachTimelineEntry(
        key: "curated-\(key)", kind: "curated", atMs: override.draftedAtMs, title: "Curated \(outreachStepName(steps, key))",
        facts: [override.source == "ai" ? (override.edited ? "AI draft, edited" : "AI draft") : "Written by a member", byWhom(override.draftedByUID)]
          .compactMap { $0 }))
  }

  // Sends and tasks
  var previousThread: String?
  for (index, entry) in records.enumerated() {
    guard let record = entry, let atMs = finite(record["atMs"]) else { continue }
    let kind = record["kind"] as? String
    let links = (record["links"] as? [Any])?.count ?? 0
    let stepIndex = finite(record["stepIndex"]).map { Int($0) } ?? 0
    if kind == "manual_reply" {
      entries.append(
        OutreachTimelineEntry(
          key: "answered-\(index)", kind: "answered", atMs: atMs, title: "Answered in the thread",
          detail: (record["body"] as? String).flatMap { $0.isEmpty ? nil : $0 },
          facts: [
            byWhom(record["byUid"] as? String), (record["from"] as? String).flatMap { $0.isEmpty ? nil : "From \($0)" },
            (record["subject"] as? String).flatMap { $0.isEmpty ? nil : "Subject: \($0)" },
            links > 0 ? plural(links, "tracked link", "tracked links") : nil,
          ].compactMap { $0 }, gmailThreadID: record["gmailThreadId"] as? String))
      continue
    }
    if kind == "task" {
      let stepID = record["stepId"] as? String
      let step = steps.first { $0.id == stepID } ?? (stepIndex >= 0 && stepIndex < steps.count ? steps[stepIndex] : nil)
      let isTask = step?.kind == "task"
      entries.append(
        OutreachTimelineEntry(
          key: "task-\(index)", kind: "task", atMs: atMs,
          title: isTask ? "\(taskKindLabel(step!.taskKind)) task filed" : "Task filed", detail: isTask ? step!.title : nil,
          facts: [outreachStepName(steps, stepIndex), record.keys.contains("taskId") && record["taskId"] is NSNull ? "The CRM could not file it" : nil]
            .compactMap { $0 }))
      continue
    }
    let thread = record["gmailThreadId"] as? String
    let startsThread = thread != nil && thread != previousThread
    previousThread = thread ?? previousThread
    let curated = record["curated"] as? String
    entries.append(
      OutreachTimelineEntry(
        key: "sent-\(index)", kind: "sent", atMs: atMs, title: "\(outreachStepName(steps, stepIndex)) sent",
        detail: (record["subject"] as? String).flatMap { $0.isEmpty ? nil : "Subject: \($0)" },
        facts: [
          curated == "ai" ? "Curated copy — AI draft" : curated == "member" ? "Curated copy — written by a member" : nil,
          links > 0 ? plural(links, "tracked link", "tracked links") : nil, record["openTracked"] as? Bool == true ? "Tracking image" : nil,
        ].compactMap { $0 }, gmailThreadID: startsThread ? thread : nil))
  }

  // Clicks
  let clickSource = { (row: OutreachHistoryRow) in row.answer ? "From an answer in the thread" : "From \(outreachStepName(steps, row.stepIndex))" }
  for row in history where row.kind == "click" {
    entries.append(
      row.human
        ? OutreachTimelineEntry(
          key: "history-\(row.id)", kind: "click", atMs: row.atMs, title: "Clicked a link", facts: [clickSource(row)], url: row.url, tone: "success")
        : OutreachTimelineEntry(
          key: "history-\(row.id)", kind: "scanner", atMs: row.atMs, title: "A scanner followed a link — not counted",
          facts: [clickSource(row), row.machineReason.flatMap { outreachMachineReasonLabels[$0] }.map { "Read as a scanner: \($0)" }].compactMap { $0 },
          url: row.url))
  }

  // Opens
  for row in history where row.kind == "open" {
    let source = row.source.flatMap { outreachOpenSourceLabels[$0] }
    entries.append(
      row.human
        ? OutreachTimelineEntry(
          key: "history-\(row.id)", kind: "open", atMs: row.atMs, title: "Opened an email",
          facts: [outreachStepName(steps, row.stepIndex), source].compactMap { $0 }, tone: "info")
        : OutreachTimelineEntry(
          key: "history-\(row.id)", kind: "machine-open", atMs: row.atMs, title: "The tracking image was fetched by a machine — not counted",
          facts: [
            outreachStepName(steps, row.stepIndex), row.machineReason.flatMap { outreachOpenMachineReasonLabels[$0] }.map { "Read as a machine: \($0)" },
            source,
          ].compactMap { $0 }))
  }

  // Clicks with no row of their own: one entry
  let engagement = OutreachEngagement(data["engagement"])
  if engagement.unloggedClicks > 0 || engagement.unloggedMachineClicks > 0 {
    let everyHumanUnlogged = engagement.unloggedClicks == engagement.clicks
    let loggedRows = engagement.loggedClicks + engagement.loggedMachineClicks + engagement.loggedOpens
    var facts: [String] = []
    let first = engagement.firstClickAtMs, last = engagement.lastClickAtMs
    if engagement.unloggedClicks > 0, let first, everyHumanUnlogged, let last {
      facts.append(
        engagement.unloggedClicks == 1
          ? "At \(formatTime(first))"
          : first == last ? "First and last at \(formatTime(first))" : "First at \(formatTime(first)), last at \(formatTime(last))")
    } else if engagement.unloggedClicks > 0, let first {
      facts.append("First at \(formatTime(first))")
    }
    if engagement.unloggedMachineClicks > 0 {
      facts.append(plural(engagement.unloggedMachineClicks, "scanner click, not counted", "scanner clicks, not counted"))
    }
    let firstEmailAt = records.first { $0?["kind"] as? String == "email" }.flatMap { finite($0?["atMs"]) }
    entries.append(
      OutreachTimelineEntry(
        key: "earlier-clicks", kind: "earlier-clicks",
        atMs: (engagement.unloggedClicks > 0 ? engagement.firstClickAtMs : nil) ?? engagement.lastClickAtMs ?? firstEmailAt ?? createdAtMs,
        title: engagement.unloggedClicks > 0
          ? "\(plural(engagement.unloggedClicks, "earlier click", "earlier clicks")), kept as a total"
          : "\(plural(engagement.unloggedMachineClicks, "earlier scanner click", "earlier scanner clicks")), kept as a total",
        detail: loggedRows >= outreachEnrollmentHistoryMax
          ? "Each click is listed on its own up to \(outreachEnrollmentHistoryMax); these came before per-click history began, or after this person reached that limit."
          : "These came before each click was recorded on its own, so only their count and times were kept.",
        facts: facts, url: engagement.unloggedClicks > 0 && everyHumanUnlogged ? engagement.lastClickURL : nil,
        urlLabel: engagement.unloggedClicks == 1 ? "Link" : "Last link", tone: engagement.unloggedClicks > 0 ? "success" : "default"))
  }

  // Members' acts
  let hold = data["gatewayHold"] as? [String: Any]
  let heldAtMs = finite(hold?["heldAtMs"]), releasedAtMs = finite(hold?["releasedAtMs"])
  var actionTimes = Set<Double>()
  let actionTitles = ["pause": "Paused", "resume": "Resumed", "stop": "Stopped by a member", "do_not_contact": "Marked do-not-contact"]
  let actionKinds = ["pause": "paused", "resume": "resumed", "stop": "stopped", "do_not_contact": "do-not-contact"]
  for row in history where row.kind == "action" {
    actionTimes.insert(row.atMs)
    if row.action == "resume" && releasedAtMs == row.atMs { continue }
    entries.append(
      OutreachTimelineEntry(
        key: "history-\(row.id)", kind: actionKinds[row.action]!, atMs: row.atMs, title: actionTitles[row.action]!, detail: row.detail,
        facts: [byWhom(row.byUID)].compactMap { $0 }, tone: row.action == "pause" ? "warning" : "default"))
  }

  // The gateway hold
  let holdGateway = (hold?["gateway"] as? String).map { outreachMailGatewayLabels[$0] ?? $0 } ?? ""
  if let heldAtMs, heldAtMs != 0 {
    entries.append(
      OutreachTimelineEntry(
        key: "held", kind: "held", atMs: heldAtMs, title: "Held — \(holdGateway) refused this sender",
        detail: stopReason == "gateway_blocked_here" && stoppedAtMs == heldAtMs ? stopDetail : nil,
        facts: ["Nothing was sent to them while it was held"], tone: "warning"))
  }
  if let releasedAtMs, releasedAtMs != 0 {
    entries.append(
      OutreachTimelineEntry(
        key: "released", kind: "released", atMs: releasedAtMs,
        title: heldAtMs != nil && heldAtMs != 0
          ? "Resumed past the \(holdGateway) hold — sent anyway" : "Enrolled past the \(holdGateway) warning",
        facts: [byWhom(hold?["releasedByUid"] as? String)].compactMap { $0 }))
  }

  // What the person wrote
  let stoppedByMessage =
    stoppedAtMs != nil && (stopReason == "reply" || stopReason == "opt_out_reply") && inbound.contains { $0.atMs == stoppedAtMs }
  for (index, message) in inbound.enumerated() {
    let stopped = stoppedByMessage && message.atMs == stoppedAtMs
    let sender = message.fromName.isEmpty ? message.from : message.fromName
    let facts = [
      message.fromName.isEmpty ? nil : "From \(message.from)", message.subject.isEmpty ? nil : "Subject: \(message.subject)",
      stopped ? "The sequence stopped for them" : nil,
    ].compactMap { $0 }
    let (kind, title, tone) =
      message.kind == "auto_reply"
      ? ("auto-reply", "Automatic reply from \(sender)", "default")
      : message.kind == "opt_out" ? ("opted-out", "\(sender) asked not to be emailed", "warning") : ("replied", "Reply from \(sender)", "info")
    entries.append(
      OutreachTimelineEntry(
        key: "inbound-\(index)", kind: kind, atMs: message.atMs, title: title, detail: message.body.isEmpty ? nil : message.body, facts: facts,
        gmailThreadID: message.threadID, tone: tone))
  }

  // The current stop
  let alreadySaid =
    stoppedByMessage
    || (stoppedAtMs != nil
      && (actionTimes.contains(stoppedAtMs!) || (stopReason == "gateway_blocked_here" && heldAtMs == stoppedAtMs)))
  if let stoppedAtMs, stoppedAtMs != 0, !alreadySaid, status != "active", status != "finished",
    var stop = currentStop(data, status: status, stopReason: stopReason, memberName: memberName, gatewayName: gatewayName)
  {
    stop.atMs = stoppedAtMs
    entries.append(stop)
  }

  // Finished
  if status == "finished" {
    let last = records.compactMap { $0 }.filter { $0["kind"] as? String != "manual_reply" }.last
    entries.append(
      OutreachTimelineEntry(
        key: "finished", kind: "finished", atMs: last.flatMap { finite($0["atMs"]) } ?? updatedAtMs,
        title: !skipped.isEmpty ? "Finished — every remaining step ran" : "Finished — every step ran",
        tone: "success"))
  }

  return entries.enumerated().sorted { a, b in
    if a.element.atMs != b.element.atMs { return a.element.atMs > b.element.atMs }
    let ta = tieOrder[a.element.kind] ?? 0, tb = tieOrder[b.element.kind] ?? 0
    return ta != tb ? ta < tb : a.offset < b.offset
  }.map(\.element)
}

private func currentStop(
  _ data: [String: Any], status: String, stopReason: String?, memberName: (String) -> String, gatewayName: String?
) -> OutreachTimelineEntry? {
  let detail = data["stopDetail"] as? String
  let by = (data["stoppedByUid"] as? String).flatMap { $0.isEmpty ? nil : "By \(memberName($0))" }
  func entry(_ kind: String, _ title: String, _ facts: [String?] = [], tone: String = "default", thread: String? = nil) -> OutreachTimelineEntry {
    OutreachTimelineEntry(key: "stop", kind: kind, atMs: 0, title: title, detail: detail, facts: facts.compactMap { $0 }, gmailThreadID: thread, tone: tone)
  }
  switch stopReason {
  case "reply":
    let thread = (data["gmailThreadId"] as? String) ?? texts(data["gmailThreadIds"]).last
    return entry("replied", "Replied", ["The sequence stopped for them"], tone: "info", thread: thread)
  case "hard_bounce":
    return entry(
      "bounced", "Bounced", [gatewayName.map { "Their mail gateway: \($0)" }, "The address is on the do-not-contact list"], tone: "error")
  case "opt_out_reply": return entry("opted-out", "Asked not to be emailed, in a reply", tone: "warning")
  case "unsubscribe": return entry("opted-out", "Unsubscribed", tone: "warning")
  case "do_not_contact": return entry("do-not-contact", "Put on the do-not-contact list", [by], tone: "warning")
  case "manual":
    return status == "paused" ? entry("paused", "Paused", [by], tone: "warning") : entry("stopped", "Stopped by a member", [by])
  case "gate": return entry("stopped", "Stopped — no longer eligible")
  case "sequence_archived": return entry("stopped", "Stopped — the sequence was archived")
  case "gateway_blocked_here": return entry("held", "Held — their mail gateway refused this sender", tone: "warning")
  case "send_failed": return entry("failed", "An email couldn’t be sent", tone: "error")
  default: return nil
  }
}

/// One stored curated copy (`readOutreachStepOverrides`).
struct CuratedOverride: Equatable {
  var subject: String?
  var body: String?
  var source: String
  var draftedAtMs: Double
  var draftedByUID: String?
  var edited: Bool
  var prompt: String?
  var model: String?
}

/// The curated copies an enrollment carries, by step, in step order.
func curatedOverrides(_ data: [String: Any]) -> [(Int, CuratedOverride)] {
  guard let raw = data["stepOverrides"] as? [String: Any] else { return [] }
  return raw.compactMap { key, value -> (Int, CuratedOverride)? in
    guard key.range(of: #"^(0|[1-9]\d*)$"#, options: .regularExpression) != nil, let entry = value as? [String: Any], let index = Int(key)
    else { return nil }
    let subject = entry["subject"] as? String, body = entry["body"] as? String
    guard subject != nil || body != nil else { return nil }
    let source = entry["source"] as? String
    return (
      index,
      CuratedOverride(
        subject: subject, body: body, source: source == "ai" || source == "member" ? source! : "member", draftedAtMs: finite(entry["draftedAtMs"]) ?? 0,
        draftedByUID: entry["draftedByUid"] as? String, edited: entry["edited"] as? Bool == true, prompt: entry["prompt"] as? String,
        model: entry["model"] as? String)
    )
  }.sorted { $0.0 < $1.0 }
}

// MARK: What a member may do (`enrollment-actions.tsx`)

/// The person wrote back: a reply kept, or a stop by reply (`outreachEnrollmentHasInbound`).
func outreachEnrollmentHasInbound(_ data: [String: Any]) -> Bool {
  !(data["inboundMessages"] as? [Any] ?? []).isEmpty || data["stopReason"] as? String == "reply" || data["status"] as? String == "replied"
}

/// The next email step that has not gone out, or nil (`outreachNextEmailStepIndex`).
func outreachNextEmailStepIndex(status: String, stepIndex: Int, steps: [SequenceStep]) -> Int? {
  guard status == "active" || status == "paused" else { return nil }
  return steps.indices.first { $0 >= stepIndex && steps[$0].kind == "email" }
}

/// "Email 2 · step 3" (`outreachEmailStepLabel`).
func outreachEmailStepLabel(_ steps: [SequenceStep], _ stepIndex: Int) -> String {
  "Email \(steps.prefix(stepIndex + 1).filter { $0.kind == "email" }.count) · step \(stepIndex + 1)"
}

/// What a member may do to one person (`outreachEnrollmentActionsFor`), in the console's order.
func enrollmentActions(_ data: [String: Any], steps: [SequenceStep]) -> [String] {
  let status = data["status"] as? String ?? "active"
  let stepIndex = (data["stepIndex"] as? NSNumber)?.intValue ?? 0
  var actions: [String] = []
  if outreachEnrollmentHasInbound(data) && status != "opted_out" && status != "bounced" { actions.append("reply") }
  if outreachNextEmailStepIndex(status: status, stepIndex: stepIndex, steps: steps) != nil { actions.append("curate") }
  if status == "active" { actions += ["pause", "stop"] }
  if status == "paused" { actions += ["resume", "stop"] }
  if status != "opted_out" { actions.append("do_not_contact") }
  return actions
}

/// The header's one button: answering a person who wrote back, else resuming, else curating the next email.
func enrollmentPrimaryAction(_ actions: [String]) -> String? { ["reply", "resume", "curate"].first { actions.contains($0) } }

// MARK: Reply in thread (`reply-dialog.tsx`)

/// `OUTREACH_MANUAL_REPLY_BODY_MAX`.
let outreachManualReplyBodyMax = 10_000

/// One message of the conversation as the composer shows it.
struct OutreachThreadLine: Equatable, Identifiable {
  var key: String
  var atMs: Double
  var who: String
  var subject: String
  var body: String
  var inbound: Bool
  var id: String { key }
}

/// The conversation, oldest first (`outreachReplyThreadLines`).
func outreachReplyThreadLines(_ data: [String: Any]) -> [OutreachThreadLine] {
  var lines: [OutreachThreadLine] = (outreachInboundMessages(data["inboundMessages"]) ?? []).map { message in
    OutreachThreadLine(
      key: "in-\(message.id)", atMs: message.atMs, who: message.fromName.isEmpty ? message.from : "\(message.fromName) <\(message.from)>",
      subject: message.subject, body: message.body, inbound: true)
  }
  for (index, entry) in (data["stepRecords"] as? [Any] ?? []).enumerated() {
    guard let record = entry as? [String: Any] else { continue }
    let atMs = finite(record["atMs"]) ?? 0
    let subject = record["subject"] as? String ?? ""
    if record["kind"] as? String == "manual_reply" {
      let from = record["from"] as? String ?? ""
      lines.append(
        OutreachThreadLine(
          key: "answer-\(index)", atMs: atMs, who: from.isEmpty ? "You" : "You, from \(from)", subject: subject, body: record["body"] as? String ?? "",
          inbound: false))
    } else if record["kind"] as? String == "email" {
      lines.append(OutreachThreadLine(key: "step-\(index)", atMs: atMs, who: "Sequence email", subject: subject, body: "", inbound: false))
    }
  }
  return lines.enumerated().sorted { ($0.element.atMs, $0.offset) < ($1.element.atMs, $1.offset) }.map(\.element)
}

/// What the composer opens with (`OutreachEnrollmentThreadResponse`).
struct OutreachReplyThread {
  struct Draft: Equatable {
    var answerID: String
    var tracksLinks: Bool
    var to: String
    var subject: String
    var fromAddress: String
    var fromName: String
  }
  var enrollment: [String: Any]
  var draft: Draft?
  var refusal: String?

  init(_ answer: JSONValue?) {
    enrollment = answer?["enrollment"].map(plainAny) as? [String: Any] ?? [:]
    if let draft = answer?["draft"], let answerID = draft["answerId"]?.stringValue {
      self.draft = Draft(
        answerID: answerID, tracksLinks: draft["tracksLinks"]?.boolValue == true, to: draft["to"]?.stringValue ?? "",
        subject: draft["subject"]?.stringValue ?? "", fromAddress: draft["from"]?["address"]?.stringValue ?? "",
        fromName: draft["from"]?["name"]?.stringValue ?? "")
    }
    refusal = answer?["refusal"]?["message"]?.stringValue
  }

  /// The sentence under the answer box.
  var footnote: String {
    guard let draft else { return "" }
    return "Sent as plain text from \(draft.fromAddress), in the same thread, with their message quoted beneath."
      + (draft.tracksLinks ? " Links you write go out as tracked short links, as in the sequence’s emails." : "") + " The sequence stays where it is."
  }
}

/// The enrollment an answer from a CRM record goes into: of the person's that heard from them, the one that heard last;
/// not one that opted out or bounced (`outreachEnrollmentToAnswer`).
func outreachEnrollmentToAnswer(_ enrollments: [FirestoreDocument]) -> FirestoreDocument? {
  let lastHeard = { (data: [String: Any]) -> Double in
    max(
      outreachInboundMessages(data["inboundMessages"])?.last?.atMs ?? 0,
      data["stopReason"] as? String == "reply" ? (finite(data["stoppedAtMs"]) ?? 0) : 0)
  }
  return enrollments.enumerated()
    .filter {
      let status = $0.element.data["status"] as? String
      return outreachEnrollmentHasInbound($0.element.data) && status != "opted_out" && status != "bounced"
    }
    .sorted { a, b in
      let la = lastHeard(a.element.data), lb = lastHeard(b.element.data)
      return la != lb ? la > lb : a.offset < b.offset
    }.first?.element
}

// MARK: Curate next step (`curated-step-editor.tsx`, `validateOutreachCuratedStep`)

/// `OUTREACH_CURATION_CONFIRMATION_LABEL`.
let outreachCurationConfirmationLabel = "I've read this draft, and it goes out to this person as written"

/// Whether an email step is sent in the thread (`isInThreadEmailStep`).
func isInThreadEmailStep(_ steps: [SequenceStep], _ index: Int, startStepIndex: Int = 0) -> Bool {
  guard index >= 0, index < steps.count, steps[index].kind == "email" else { return false }
  let first = steps.indices.first { $0 >= max(0, startStepIndex) && steps[$0].kind == "email" } ?? -1
  return index > first && steps[index].replyInThread
}

/// One verdict of the validator (`OutreachValidationIssue`).
struct CuratedIssue: Equatable {
  var path: String
  var code: String
  var message: String
  var severity: String
}

/// The subject with its reply and forward prefixes removed (`threadSubject`).
func outreachThreadSubject(_ subject: String) -> String {
  var value = subject.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
  let prefix = try! NSRegularExpression(pattern: #"^(re|fwd?|aw|wg|tr|sv|vs)\s*(\[\d+\])?\s*:\s*"#, options: [.caseInsensitive])
  while let match = prefix.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)) {
    value = String(value[Range(match.range, in: value)!.upperBound...])
  }
  return String(value.prefix(200))
}

/// Every http(s) URL in a plain-text body (`outreachBodyLinks`), as their text.
func outreachBodyLinks(_ body: String) -> [String] {
  let pattern = try! NSRegularExpression(pattern: #"https?://[^\s<>\[\]{}"']+"#, options: [.caseInsensitive])
  let trailing = #"[.,;:!?'"]+$"#
  return pattern.matches(in: body, range: NSRange(body.startIndex..., in: body)).compactMap { match in
    var url = String(body[Range(match.range, in: body)!]).replacingOccurrences(of: trailing, with: "", options: .regularExpression)
    while url.hasSuffix(")") {
      let opened = url.filter { $0 == "(" }.count, closed = url.filter { $0 == ")" }.count
      if closed <= opened { break }
      url = String(url.dropLast()).replacingOccurrences(of: trailing, with: "", options: .regularExpression)
    }
    guard !url.isEmpty, let parsed = URL(string: url), let scheme = parsed.scheme?.lowercased(), scheme == "http" || scheme == "https",
      parsed.host?.isEmpty == false
    else { return nil }
    return url
  }
}

private let discountLanguage = try! NSRegularExpression(
  pattern:
    #"\b(discounts?|discounted|coupons?|promo(?:tional)?\s+codes?|promo\b|vouchers?|\d+\s*%\s*off|percent\s+off|money\s+off|special\s+offer|limited[-\s]time|expires?\s+(?:on|at|in|soon|today|tomorrow)|deadline|(?:only|last|first)\s+\d+\s+(?:spots?|slots?|seats?|places?)|cohorts?)\b"#,
  options: [.caseInsensitive])
private let markdown = try! NSRegularExpression(
  pattern: #"\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)|^#{1,6}\s|</?[a-z][^>]*>"#, options: [.caseInsensitive, .anchorsMatchLines])
private let mergeField = try! NSRegularExpression(pattern: #"\{\{\s*([A-Za-z][A-Za-z0-9]*\.[A-Za-z][A-Za-z0-9]*)\s*(?:\|([^}]*))?\}\}"#)

private func matches(_ regex: NSRegularExpression, _ text: String) -> Bool {
  regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
}

private func mergeFieldWarnings(_ text: String, _ path: String) -> [CuratedIssue] {
  let known = Set(ContractValues.shared.crmMergeFields.map(\.key) + ["enrollment.personalLine"])
  var seen: [String] = []
  for match in mergeField.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
    let key = String(text[Range(match.range(at: 1), in: text)!])
    if !seen.contains(key) { seen.append(key) }
  }
  return seen.filter { !known.contains($0) }.map {
    CuratedIssue(path: path, code: "unknown_merge_field", message: "{{\($0)}} isn't a merge field, so it will be sent empty.", severity: "warning")
  }
}

/// Everything one person's copy of a step has to be before it may be stored (`validateOutreachCuratedStep`).
func validateOutreachCuratedStep(subject: String?, body: String, startsThread: Bool, path: String = "override") -> [CuratedIssue] {
  let values = ContractValues.shared
  var issues: [CuratedIssue] = []
  func error(_ field: String, _ code: String, _ message: String) { issues.append(CuratedIssue(path: "\(path).\(field)", code: code, message: message, severity: "error")) }
  if startsThread, let subject {
    let collapsed = subject.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
    if subject.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      error("subject", "subject_required", "This email starts a thread, so it needs a subject.")
    } else if !collapsed.isEmpty && outreachThreadSubject(collapsed) != String(collapsed.prefix(values.crmEmailSubjectMax)) {
      error("subject", "subject_reply_prefix", "Remove the \"Re:\" or \"Fwd:\" — this email starts a conversation, it doesn't answer one.")
    }
    if subject.utf16.count > values.crmEmailSubjectMax {
      error("subject", "subject_too_long", "Keep the subject under \(values.crmEmailSubjectMax) characters.")
    }
    if matches(discountLanguage, subject) { error("subject", "discount_language", "The subject offers a discount or a deadline. List price only.") }
    issues += mergeFieldWarnings(subject, "\(path).subject")
  }
  if body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
    error("body", "body_required", "Write the email.")
    return issues
  }
  if body.utf16.count > values.crmEmailBodyMax {
    error("body", "body_too_long", "Keep the email under \(enUSGrouped(values.crmEmailBodyMax)) characters.")
  }
  let links = outreachBodyLinks(body).count
  if links > 1 { error("body", "too_many_links", "This email carries \(links) links. A sequence email carries one at most.") }
  if matches(discountLanguage, body) {
    error("body", "discount_language", "This email offers a discount, a coupon, a cohort, a slot count or a deadline. List price only.")
  }
  if matches(markdown, body) {
    error(
      "body", "not_plain_text", "This email carries markup — bold stars, a markdown link or a heading — which a plain-text email shows as typed.")
  }
  issues += mergeFieldWarnings(body, "\(path).body")
  return issues
}

/// What the member holds for one drafted step (`OutreachCuratedDraftState`).
struct CuratedDraft: Equatable {
  var stepIndex: Int
  var startsThread: Bool
  var subject: String
  var body: String
  var original: (subject: String, body: String)
  var source: String
  var confirmed = false
  /// `pending`, `use` or `keep`.
  var decision = "pending"
  var prompt: String?
  var model: String?

  static func == (a: CuratedDraft, b: CuratedDraft) -> Bool {
    a.stepIndex == b.stepIndex && a.subject == b.subject && a.body == b.body && a.source == b.source && a.confirmed == b.confirmed
      && a.decision == b.decision && a.original == b.original && a.prompt == b.prompt && a.model == b.model && a.startsThread == b.startsThread
  }

  /// A drafted step as the route answered it (`outreachDraftState`).
  init(stepIndex: Int, subject: String?, body: String, steps: [SequenceStep], source: String, prompt: String? = nil, model: String? = nil) {
    self.stepIndex = stepIndex
    startsThread = !isInThreadEmailStep(steps, stepIndex)
    self.subject = startsThread ? (subject ?? "") : ""
    self.body = body
    original = (self.subject, body)
    self.source = source
    self.prompt = prompt
    self.model = model
  }

  /// The member's own starting point: the step's words (`outreachMemberDraftStates`); a CRM template's step has none.
  static func member(_ steps: [SequenceStep], _ stepIndex: Int) -> CuratedDraft? {
    guard stepIndex >= 0, stepIndex < steps.count, steps[stepIndex].kind == "email" else { return nil }
    let step = steps[stepIndex]
    return CuratedDraft(stepIndex: stepIndex, subject: step.subject, body: step.templateID != nil ? "" : step.body, steps: steps, source: "member")
  }

  var issues: [CuratedIssue] {
    validateOutreachCuratedStep(subject: startsThread ? subject : nil, body: body, startsThread: startsThread, path: "stepOverrides.\(stepIndex)")
  }

  /// Confirmed, and nothing the validator refuses (`outreachDraftUsable`).
  var usable: Bool { confirmed && !issues.contains { $0.severity == "error" } }

  /// The `override` a used draft is saved as (`outreachDraftToOverride` without its step); nil for one kept.
  var override: [String: Any]? {
    guard decision == "use" else { return nil }
    let edited = source == "ai" && (body != original.body || (startsThread && subject != original.subject))
    var fields: [String: Any] = ["body": body, "source": source]
    if startsThread { fields["subject"] = subject }
    if edited { fields["edited"] = true }
    if source == "ai", let prompt, !prompt.isEmpty { fields["prompt"] = prompt }
    if source == "ai", let model, !model.isEmpty { fields["model"] = model }
    return fields
  }
}

// MARK: The routes

/// A route's JSON as the plain values a Firestore document holds.
func plainAny(_ value: JSONValue) -> Any {
  switch value {
  case .null: return NSNull()
  case .bool(let flag): return flag
  case .number(let number): return NSNumber(value: number)
  case .string(let text): return text
  case .array(let list): return list.map(plainAny)
  case .object(let map): return map.mapValues(plainAny)
  }
}

extension OutreachAPI {
  /// The mail gateway in front of the person's domain (`enrollments/gateway`).
  func enrollmentGateway(_ enrollmentID: String) async throws -> JSONValue? { try await post("enrollments/gateway", ["enrollmentId": enrollmentID]) }

  /// What the composer opens with: the thread, the draft's addresses, and what still refuses (`enrollments/thread`).
  func enrollmentThread(_ enrollmentID: String) async throws -> OutreachReplyThread {
    OutreachReplyThread(try await post("enrollments/thread", ["enrollmentId": enrollmentID]))
  }

  /// Sends the member's answer in the thread; the key makes a resend the same answer (`enrollments/reply`).
  func reply(_ enrollmentID: String, body: String, answerID: String, replyKey: String) async throws -> (sentTo: String, alreadySent: Bool) {
    let answer = try await post("enrollments/reply", ["enrollmentId": enrollmentID, "body": body, "answerId": answerID, "replyKey": replyKey])
    return (answer?["sentTo"]?.stringValue ?? "", answer?["alreadySent"]?.boolValue == true)
  }

  /// The workspace's AI draft of the next email step for this person (`curate/draft`): nothing is stored.
  func curateDraft(_ enrollmentID: String, stepIndex: Int, steps: [SequenceStep]) async throws -> CuratedDraft? {
    let answer = try await post("curate/draft", ["enrollmentId": enrollmentID, "stepIndexes": [stepIndex]])
    guard let draft = (answer?["drafts"]?.arrayValue ?? []).first(where: { $0["stepIndex"]?.numberValue.map(Int.init) == stepIndex }) else {
      return nil
    }
    return CuratedDraft(
      stepIndex: stepIndex, subject: draft["subject"]?.stringValue, body: draft["body"]?.stringValue ?? "", steps: steps, source: "ai",
      prompt: answer?["prompt"]?.stringValue, model: answer?["model"]?.stringValue)
  }

  /// Stores the confirmed copy of one step, or clears it with nil (`curate/save`).
  func saveCurated(_ enrollmentID: String, stepIndex: Int, override: [String: Any]?) async throws {
    try await post("curate/save", ["enrollmentId": enrollmentID, "stepIndex": stepIndex, "override": override ?? NSNull()])
  }
}

/// A Gmail thread, opened in the mailbox's own account (`outreachGmailThreadUrl`).
func outreachGmailThreadURL(_ threadID: String, mailboxEmail: String?) -> URL? {
  let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_.!~*'()"))
  let account = mailboxEmail.flatMap { $0.isEmpty ? nil : "?authuser=\($0.addingPercentEncoding(withAllowedCharacters: allowed) ?? $0)" } ?? ""
  return URL(string: "https://mail.google.com/mail/\(account)#all/\(threadID.addingPercentEncoding(withAllowedCharacters: allowed) ?? threadID)")
}

/// What the Mail gateway line says (`gatewaySentence`).
func outreachGatewaySentence(_ answer: JSONValue?, timeZone: String?) -> String {
  guard let intel = answer?["intel"], intel != .null else { return "Could not be looked up" }
  let resolved = formatOutreachTime(intel["resolvedAtMs"]?.numberValue, timeZone: timeZone)
  let status = intel["status"]?.stringValue
  if status == "no_mx" || status == "null_mx" { return "\(answer?["domain"]?.stringValue ?? "The domain") takes no mail · looked up \(resolved)" }
  let from = answer?["sendingDomain"]?.stringValue.map { " from \($0)" } ?? ""
  let mx = (intel["mx"]?.arrayValue ?? []).compactMap(\.stringValue)
  let gateway = intel["gateway"]?.stringValue ?? "other"
  var parts = [outreachMailGatewayLabels[gateway] ?? gateway, mx.isEmpty ? "no MX; delivered to its address record" : "MX \(mx.joined(separator: ", "))"]
  if let standing = answer?["standing"], standing != .null {
    parts.append(
      "\(Int(standing["delivered30"]?.numberValue ?? 0)) delivered, \(Int(standing["blocked30"]?.numberValue ?? 0)) refused\(from) in the last 30 days")
  }
  parts.append("looked up \(resolved)")
  return parts.joined(separator: " · ")
}

// MARK: Details: Attestations and Campaigns (`enrollment-detail.tsx`'s facts)

/// `OUTREACH_ATTESTATION_KINDS`, in the console's order.
let outreachAttestationKinds = ["us_business_address", "published_or_given", "verified_deliverable"]

/// `OUTREACH_ATTESTATION_LABELS`: the sentence a rep ticks for each attestation.
let outreachAttestationLabels: [String: String] = [
  "us_business_address": "This is a US business address",
  "published_or_given": "They or their company published this address, or they gave it to us",
  "verified_deliverable": "This address was verified as deliverable",
]

/// The Attestations fact, one line each: "<label> — <member>, <time>"; empty for none (the page shows a dash).
func outreachAttestationLines(_ data: [String: Any], memberName: (String) -> String, formatTime: (Double?) -> String) -> [String] {
  let attestations = data["attestations"] as? [String: Any] ?? [:]
  return outreachAttestationKinds.compactMap { kind in
    guard let entry = attestations[kind], !(entry is NSNull) else { return nil }
    let fields = entry as? [String: Any] ?? [:]
    return "\(outreachAttestationLabels[kind] ?? kind) — \(memberName(fields["uid"] as? String ?? "")), \(formatTime(finite(fields["atMs"])))"
  }
}

/// The Campaigns fact: each campaign's name (`emailCampaigns`' `name`), its id when the workspace no longer has it, a dash
/// for none.
func outreachCampaignsFact(_ data: [String: Any], names: [String: String]) -> String {
  let ids = (data["campaignIds"] as? [String] ?? []).filter { !$0.isEmpty }
  return ids.isEmpty ? "—" : ids.map { names[$0] ?? $0 }.joined(separator: ", ")
}

/// A campaign's name as the console's container options read it: none for a retired one (`deletedAt`).
func outreachCampaignName(_ document: FirestoreDocument?) -> String? {
  guard let document, document.data["deletedAt"] == nil || document.data["deletedAt"] is NSNull else { return nil }
  return document.string("name") ?? document.id
}
