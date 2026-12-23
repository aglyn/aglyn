// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynUI
import Foundation
import SwiftUI

// MARK: Activity (`enrollment-detail.tsx`'s Activity card)

/// The person's history rows, live, and the team's names, for the Activity timeline.
@MainActor
@Observable
final class EnrollmentHistory {
  private(set) var rows: [OutreachHistoryRow]?
  /// A read the rules refused, or one that failed: the console's two sentences.
  private(set) var problem: String?
  private(set) var members: [String: String] = [:]
  private(set) var gateway: JSONValue?
  /// `Looking it up…` while the gateway is asked, then the console's words for a refusal or a failure.
  private(set) var gatewayUnread = "Looking it up…"
  @ObservationIgnored private var listener: FirestoreListening?
  /// The enrollment's campaigns' names, read once the Details open (as the console reads them).
  private(set) var campaignNames: [String: String] = [:]
  @ObservationIgnored private var campaignListeners: [String: FirestoreListening] = [:]

  /// Reads each campaign's name; one the workspace retired, or one the rules refuse, stays its id.
  func readCampaigns(_ context: NativePluginContext, orgID: String, ids: [String]) {
    for id in ids where !id.isEmpty && campaignListeners[id] == nil {
      campaignListeners[id] = context.firestore.listenDocument(["orgs", orgID, "emailCampaigns", id]) { [weak self] result in
        guard let self else { return }
        if case .success(let doc) = result, let name = outreachCampaignName(doc) { campaignNames[id] = name } else { campaignNames[id] = nil }
      }
    }
  }

  func start(_ context: NativePluginContext, api: OutreachAPI, enrollmentID: String) {
    listener?.remove()
    rows = nil
    problem = nil
    let query = FirestoreQuery(
      ["orgs", api.orgID, "outreachEnrollments", enrollmentID, "history"], order: [.init("atMs", descending: true)],
      limit: outreachEnrollmentHistoryMax)
    listener = context.firestore.listen(query) { [weak self] result in
      guard let self else { return }
      switch result {
      case .success(let docs):
        rows = docs.compactMap { outreachHistoryRow($0.id, $0.data) }
        problem = nil
      case .failure(let error):
        rows = nil
        // Only the one-by-one list is missing: the totals, the sends and every stop come from the enrollment.
        problem =
          "\(error)".localizedCaseInsensitiveContains("permission")
          ? "Their clicks can’t be listed one by one here; the numbers above still count them."
          : "Their clicks couldn’t be listed one by one. Reload the page to try again."
      }
    }
    Task {
      if let answer = try? await context.api.request("/api/orgs/members", query: [("orgId", api.orgID)]) {
        var names: [String: String] = [:]
        for member in answer["members"]?.arrayValue ?? [] {
          guard let uid = member["$id"]?.stringValue ?? member["uid"]?.stringValue else { continue }
          let name = member["displayName"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 }
          names[uid] = name ?? member["email"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } ?? uid
        }
        members = names
      }
    }
    Task {
      do {
        gateway = try await api.enrollmentGateway(enrollmentID)
      } catch {
        gatewayUnread = problemText(error).localizedCaseInsensitiveContains("permission") ? "Your role cannot look it up" : "Could not be looked up"
      }
    }
  }

  func stop() {
    listener?.remove()
    listener = nil
    campaignListeners.values.forEach { $0.remove() }
    campaignListeners = [:]
  }

  /// A member's name for a stored uid; `a member` when the roster does not know it, as the console says.
  func memberName(_ uid: String) -> String { members[uid] ?? "a member" }
}

private func toneColor(_ tone: String) -> Color {
  switch tone {
  case "success": return .green
  case "info": return .blue
  case "warning": return .orange
  case "error": return .red
  default: return .secondary
  }
}

private let kindSymbols: [String: String] = [
  "enrolled": "person.badge.plus", "skipped": "forward.end", "curated": "pencil", "sent": "envelope", "task": "checklist",
  "click": "cursorarrow.click", "scanner": "shield.lefthalf.filled", "earlier-clicks": "cursorarrow.click", "open": "envelope.open",
  "machine-open": "shield.lefthalf.filled", "paused": "pause.circle", "resumed": "play.circle", "stopped": "stop.circle",
  "do-not-contact": "person.crop.circle.badge.xmark", "replied": "arrowshape.turn.up.left.fill", "auto-reply": "arrowshape.turn.up.left",
  "answered": "text.bubble", "bounced": "exclamationmark.bubble", "opted-out": "envelope.badge.shield.half.filled", "held": "hand.raised",
  "released": "play.circle", "failed": "exclamationmark.circle", "finished": "checkmark.circle",
]

/// One line of the timeline (`TimelineRow`).
struct TimelineRowView: View {
  let entry: OutreachTimelineEntry
  let timeZone: String?
  let mailboxEmail: String?
  let threadsOpenInGmail: Bool

  var body: some View {
    HStack(alignment: .top, spacing: AglynSpace.two) {
      Image(systemName: kindSymbols[entry.kind] ?? "circle").foregroundStyle(toneColor(entry.tone)).frame(width: 22)
      VStack(alignment: .leading, spacing: 2) {
        ViewThatFits(in: .horizontal) {
          HStack(alignment: .firstTextBaseline) {
            Text(entry.title).font(AglynFont.body.weight(.medium))
            Spacer(minLength: AglynSpace.one)
            Text(formatOutreachTime(entry.atMs, timeZone: timeZone)).font(AglynFont.caption).foregroundStyle(.secondary).lineLimit(1)
          }
          VStack(alignment: .leading, spacing: 0) {
            Text(entry.title).font(AglynFont.body.weight(.medium))
            Text(formatOutreachTime(entry.atMs, timeZone: timeZone)).font(AglynFont.caption).foregroundStyle(.secondary)
          }
        }
        if let url = entry.url {
          let link = URL(string: url)
          HStack(spacing: 0) {
            if let label = entry.urlLabel { Text("\(label): ").font(AglynFont.subheadline) }
            if let link { Link(url, destination: link).font(AglynFont.subheadline) } else { Text(url).font(AglynFont.subheadline) }
          }
        }
        if let detail = entry.detail { Text(detail).font(AglynFont.subheadline).textSelection(.enabled) }
        let thread = threadsOpenInGmail ? entry.gmailThreadID.flatMap { outreachGmailThreadURL($0, mailboxEmail: mailboxEmail) } : nil
        if !entry.facts.isEmpty || thread != nil {
          HStack(spacing: 0) {
            Text(entry.facts.joined(separator: " · ")).font(AglynFont.caption).foregroundStyle(.secondary)
            if let thread {
              if !entry.facts.isEmpty { Text(" · ").font(AglynFont.caption).foregroundStyle(.secondary) }
              Link("Open thread in Gmail", destination: thread).font(AglynFont.caption)
            }
          }
        }
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("timeline-\(entry.kind)")
  }
}

// MARK: Reply in thread (`reply-dialog.tsx`)

/// Answer a person who wrote back, from the enrollment's own mailbox, in the same thread.
struct OutreachReplySheet: View {
  let api: OutreachAPI
  let enrollmentID: String
  let name: String
  let timeZone: String?
  let onSent: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var thread: OutreachReplyThread?
  @State private var failure: String?
  @State private var text = ""
  @State private var sending = false
  @State private var problem: String?
  // One key per opening: a resend after a lost answer is the same answer.
  @State private var replyKey = UUID().uuidString.lowercased()

  private var title: String { name.isEmpty ? "Reply in thread" : "Reply to \(name)" }
  private var canSend: Bool {
    thread?.draft != nil && thread?.refusal == nil && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !sending
  }

  var body: some View {
    NavigationStack {
      Form {
        if thread == nil && failure == nil {
          HStack(spacing: AglynSpace.two) {
            ProgressView()
            Text("Reading their reply…").foregroundStyle(.secondary)
          }
        }
        if let failure { AglynNotice(failure, tone: .warning) }
        if let thread {
          if thread.draft == nil {
            AglynNotice(
              "Nothing they wrote could be read from the mailbox, so there is nothing to answer here yet. Their reply is in the mailbox that sent the sequence.",
              tone: .info)
          }
          if let draft = thread.draft {
            Section {
              PropertyRow("From", draft.fromName.isEmpty ? draft.fromAddress : "\(draft.fromName) <\(draft.fromAddress)>")
              PropertyRow("To", draft.to)
              PropertyRow("Subject", draft.subject)
            }
          }
          let lines = outreachReplyThreadLines(thread.enrollment)
          if !lines.isEmpty {
            Section("The conversation") {
              ForEach(lines) { line in
                VStack(alignment: .leading, spacing: 2) {
                  HStack(alignment: .firstTextBaseline) {
                    Text(line.who).font(AglynFont.body.weight(.medium))
                    Spacer(minLength: AglynSpace.one)
                    Text(formatOutreachTime(line.atMs, timeZone: timeZone)).font(AglynFont.caption).foregroundStyle(.secondary)
                  }
                  if !line.subject.isEmpty { Text("Subject: \(line.subject)").font(AglynFont.caption).foregroundStyle(.secondary) }
                  if !line.body.isEmpty { Text(line.body).font(AglynFont.subheadline).textSelection(.enabled) }
                }
                .padding(.leading, AglynSpace.two)
                .overlay(alignment: .leading) { Rectangle().fill(line.inbound ? Color.blue : Color.secondary.opacity(0.3)).frame(width: 2) }
                .accessibilityIdentifier(line.inbound ? "reply-line-inbound" : "reply-line-ours")
              }
            }
          }
          if let refusal = thread.refusal { AglynNotice(refusal, tone: .warning) }
          if thread.draft != nil, thread.refusal == nil {
            Section {
              TextField("Your answer", text: $text, axis: .vertical)
                .lineLimit(6...16)
                .disabled(sending)
                .onChange(of: text) { _, value in if value.count > outreachManualReplyBodyMax { text = String(value.prefix(outreachManualReplyBodyMax)) } }
                .accessibilityIdentifier("reply-answer")
            } footer: {
              Text(thread.footnote)
            }
          }
        }
        if let problem { AglynNotice(problem, tone: .error) }
      }
      .formStyle(.aglynGrouped)
      .navigationTitle(title)
      .aglynScreenTitle(title)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(sending) }
        ToolbarItem(placement: .confirmationAction) {
          Button(sending ? "Sending…" : "Send answer") { send() }.disabled(!canSend).accessibilityIdentifier("reply-send")
        }
      }
    }
    .interactiveDismissDisabled(sending)
    .task(id: enrollmentID) {
      do {
        thread = try await api.enrollmentThread(enrollmentID)
      } catch {
        failure = problemText(error)
      }
    }
  }

  private func send() {
    guard let draft = thread?.draft, canSend else { return }
    sending = true
    problem = nil
    Task {
      defer { sending = false }
      do {
        let answer = try await api.reply(enrollmentID, body: text, answerID: draft.answerID, replyKey: replyKey)
        onSent(answer.alreadySent ? "That answer had already gone to \(answer.sentTo)." : "Answer sent to \(answer.sentTo).")
        dismiss()
      } catch {
        problem = problemText(error)
      }
    }
  }
}

/// The CRM record header's zone before Send email (`CRM_RECORD_EMAIL_ACTIONS_ZONE`).
let outreachRecordEmailActionsZone = "crmRecordEmailActions"

/// "Reply in thread from <mailbox>" in a CRM record's header (`record-reply-button.tsx`, the `crmRecordEmailActions`
/// zone): offered once one of the person's enrollments heard from them, never for one who opted out or bounced.
struct OutreachRecordReplyWidget: View {
  let context: NativePluginContext
  @Environment(\.slotProps) private var props
  @State private var enrollments: [FirestoreDocument] = []
  @State private var mailbox = ObservedDocument()
  @State private var listener: FirestoreListening?
  @State private var open = false
  @State private var notice: String?

  private var orgID: String { props["orgId"].flatMap { $0.isEmpty ? nil : $0 } ?? context.orgID ?? "" }
  private var email: String { (props["email"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
  private var chosen: FirestoreDocument? { outreachEnrollmentToAnswer(enrollments) }

  var body: some View {
    VStack(spacing: 0) {
      if let chosen, let box = mailbox.document {
        let address = (box.string("sendAs").flatMap { $0.isEmpty ? nil : $0 }) ?? box.string("email") ?? ""
        VStack(alignment: .leading, spacing: AglynSpace.one) {
          Button("Reply in thread from \(address)") { open = true }
            .buttonStyle(.aglynSecondary)
            .accessibilityIdentifier("outreach-record-reply")
          if let notice { AglynNotice(notice, tone: .success) { self.notice = nil } }
        }
        .sheet(isPresented: $open) {
          OutreachReplySheet(
            api: OutreachAPI(api: context.api, orgID: orgID), enrollmentID: chosen.id,
            name: (chosen.string("contactName").flatMap { $0.isEmpty ? nil : $0 }) ?? chosen.string("email") ?? "",
            timeZone: box.string("timezone")
          ) { notice = $0 }
        }
      }
    }
    .task(id: "\(orgID)|\(email)") {
      listener?.remove()
      enrollments = []
      guard !orgID.isEmpty, !email.isEmpty else { return }
      // A reader the rules refuse simply has nothing to answer from here.
      listener = context.firestore.listen(FirestoreQuery(["orgs", orgID, "outreachEnrollments"], equals: [("email", email)], limit: 20)) {
        result in enrollments = (try? result.get()) ?? []
      }
    }
    .task(id: chosen?.string("mailboxId") ?? "") {
      mailbox.stop()
      if let id = chosen?.string("mailboxId"), !id.isEmpty, !orgID.isEmpty { mailbox.start(context.firestore, ["orgs", orgID, "outreachMailboxes", id]) }
    }
    .onDisappear {
      listener?.remove()
      mailbox.stop()
    }
  }
}

// MARK: Curate next step (`curate-step-dialog.tsx`, `curated-step-editor.tsx`)

/// Rewrite the next email for this one person: the workspace's AI drafts it the moment this opens, the member edits,
/// confirms and uses it, or keeps the template. When the AI cannot draft, the member writes it from the step's words.
struct OutreachCurateSheet: View {
  let api: OutreachAPI
  let enrollmentID: String
  let name: String
  let steps: [SequenceStep]
  let stepIndex: Int?
  /// The copy the enrollment already carries for the step, if any.
  let existing: CuratedOverride?
  let onSaved: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var draft: CuratedDraft?
  @State private var failure: String?
  @State private var saving = false
  @State private var problem: String?

  var body: some View {
    NavigationStack {
      Form {
        if let stepIndex {
          Text(
            "\(outreachEmailStepLabel(steps, stepIndex)), rewritten for this person from their record and your personal line. Nothing is sent until you confirm it."
          )
          .foregroundStyle(.secondary)
          if draft == nil && failure == nil {
            HStack(spacing: AglynSpace.two) {
              ProgressView()
              Text("Drafting the email…").foregroundStyle(.secondary)
            }
          }
          if let failure, draft == nil {
            AglynNotice(failure, tone: .warning)
            Button("Write it yourself") { writeItYourself(stepIndex) }.accessibilityIdentifier("curate-write")
          }
          if let problem { AglynNotice(problem, tone: .error) { self.problem = nil } }
          if let current = draft {
            CuratedStepEditor(draft: current, label: outreachEmailStepLabel(steps, stepIndex), disabled: saving) { decide($0) }
          }
        } else {
          AglynNotice("Every email in this sequence has gone out to this person.", tone: .info)
        }
      }
      .formStyle(.aglynGrouped)
      .navigationTitle("Curate the next email for \(name)")
      .aglynScreenTitle("Curate the next email for \(name)")
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() }.disabled(saving) } }
    }
    .task(id: enrollmentID) {
      guard let stepIndex else { return }
      do {
        if let answer = try await api.curateDraft(enrollmentID, stepIndex: stepIndex, steps: steps) {
          draft = answer
        } else {
          failure = "No draft came back for this step. Try again."
        }
      } catch {
        failure = problemText(error)
      }
    }
  }

  private func writeItYourself(_ stepIndex: Int) {
    guard var own = CuratedDraft.member(steps, stepIndex) else { return }
    // A copy the enrollment already carries is the better starting point.
    if let existing {
      own.subject = existing.subject ?? own.subject
      own.body = existing.body ?? own.body
    }
    draft = own
  }

  private func decide(_ next: CuratedDraft) {
    guard let stepIndex else { return }
    if next.decision == "pending" {
      draft = next
      return
    }
    let override = next.override
    if next.decision == "keep" && existing == nil {
      dismiss()
      return
    }
    draft = next
    saving = true
    Task {
      defer { saving = false }
      do {
        try await api.saveCurated(enrollmentID, stepIndex: stepIndex, override: override)
        onSaved(override != nil ? "Curated step \(stepIndex + 1). It goes out as written." : "Template kept.")
        dismiss()
      } catch {
        problem = problemText(error)
        var back = next
        back.decision = "pending"
        draft = back
      }
    }
  }
}

/// One person's copy of one step, as the member reads and decides it (`OutreachCuratedStepEditor`).
struct CuratedStepEditor: View {
  let draft: CuratedDraft
  let label: String
  let disabled: Bool
  let onChange: (CuratedDraft) -> Void

  var body: some View {
    let who = draft.source == "ai" ? "AI draft" : "Your words"
    if draft.decision != "pending" {
      Section {
        HStack {
          Text(label)
          Spacer()
          StatusChip(draft.decision == "use" ? "Curated · \(who)" : "Template kept", tone: draft.decision == "use" ? .success : .neutral)
          Button("Change") { change { $0.decision = "pending" } }.disabled(disabled)
        }
      }
    } else {
      let issues = draft.issues
      let errors = issues.filter { $0.severity == "error" }
      let warnings = issues.filter { $0.severity == "warning" }
      Section {
        if draft.startsThread {
          TextField("Subject", text: binding(\.subject)).disabled(disabled).accessibilityIdentifier("curate-subject")
        } else {
          Text("Sent as a reply in the thread, under the thread’s subject.").font(AglynFont.caption).foregroundStyle(.secondary)
        }
        TextField("Email", text: binding(\.body), axis: .vertical).lineLimit(6...20).disabled(disabled).accessibilityIdentifier("curate-body")
      } header: {
        HStack {
          Text(label)
          Spacer()
          StatusChip(who, tone: .neutral)
        }
      } footer: {
        Text("Plain text. The footer is added when it’s sent.")
      }
      if !errors.isEmpty {
        AglynNotice(errors.map { "• \($0.message)" }.joined(separator: "\n"), tone: .error)
      }
      if !warnings.isEmpty {
        Text(warnings.map(\.message).joined(separator: " ")).font(AglynFont.caption).foregroundStyle(.secondary)
      }
      Section {
        Toggle(outreachCurationConfirmationLabel, isOn: Binding(get: { draft.confirmed }, set: { value in change { $0.confirmed = value } }))
          .disabled(disabled || !errors.isEmpty)
          .accessibilityIdentifier("curate-confirm")
        HStack {
          Button("Use this") { change { $0.decision = "use" } }
            .buttonStyle(.aglynProminent).disabled(disabled || !draft.usable).accessibilityIdentifier("curate-use")
          Button("Keep the template") { change { $0.decision = "keep" } }
            .buttonStyle(.aglynSecondary).disabled(disabled).accessibilityIdentifier("curate-keep")
        }
      }
    }
  }

  private func change(_ edit: (inout CuratedDraft) -> Void) {
    var next = draft
    edit(&next)
    onChange(next)
  }

  /// A typed edit un-ticks the confirmation, as the console's does.
  private func binding(_ key: WritableKeyPath<CuratedDraft, String>) -> Binding<String> {
    Binding(get: { draft[keyPath: key] }, set: { value in change { $0[keyPath: key] = value; $0.confirmed = false } })
  }
}
