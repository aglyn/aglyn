// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

#if canImport(AuthenticationServices)
  import AuthenticationServices
#endif

func problemText(_ error: Error) -> String {
  (error as? LocalizedError)?.errorDescription ?? "Something went wrong. Try again."
}

enum OutreachSection: String, CaseIterable, Identifiable, Hashable {
  case sequences, mailboxes, compliance
  var id: String { rawValue }
  var screen: String { "outreach.\(rawValue)" }
  var label: String { self == .sequences ? "All sequences" : rawValue.capitalized }
  var symbol: String {
    switch self {
    case .sequences: "arrow.triangle.branch"
    case .mailboxes: "tray.full"
    case .compliance: "checkmark.shield"
    }
  }
}

/// The Outreach hub, behind the console's three gates; nothing of it shows where the console shows nothing.
struct OutreachHubScreen: View {
  let context: NativePluginContext
  @State var section: OutreachSection
  var initial: String?
  @State private var gate = OutreachGate()

  var body: some View {
    Group {
      if !gate.ready {
        List { SkeletonRows(count: 6) }.aglynListBackground()
      } else if let orgID = context.orgID, gate.open(orgID: orgID) {
        let api = OutreachAPI(api: context.api, orgID: orgID)
        AglynSectionHub(OutreachSection.allCases, selection: $section, label: \.label, systemImage: \.symbol) {
          switch section {
          case .sequences: SequencesSection(context: context, api: api, orgID: orgID, initial: initial)
          case .mailboxes: MailboxesSection(context: context, api: api, orgID: orgID)
          case .compliance: ComplianceSection(context: context, api: api, orgID: orgID)
          }
        }
        .background(AglynGround())
      } else {
        AglynEmptyState("Not available", systemImage: "lock", message: "This workspace does not have this area.")
      }
    }
    .navigationTitle("Sequences")
    .aglynScreenTitle("Sequences")
    .task(id: context.orgID) { gate.start(context) }
    .onChange(of: gate.member.document?.string("roleId")) { _, _ in gate.follow(context) }
    .onDisappear { gate.stop() }
  }
}

/// Home's Sequences card: active sequences and the people in them, drawn only where the console shows
/// the Outreach tab (nothing at all otherwise).
struct OutreachGlanceWidget: View {
  let context: NativePluginContext
  @State private var gate = OutreachGate()
  @State private var active = LiveQueryList(pageSize: 50, map: sequenceRow)

  var body: some View {
    VStack(spacing: 0) {
      if gate.ready, gate.open(orgID: context.orgID) {
        MetricCard(
          "Sequences", systemImage: "arrow.triangle.branch", tone: .info, value: active.ready ? "\(active.rows.count)\(active.hasMore ? "+" : "")" : nil,
          caption: active.rows.count == 1 ? "sequence sending" : "sequences sending", actionLabel: "Open sequences"
        ) {
          context.navigate(outreachSequencesScreen)
        }
        .task {
          guard let orgID = context.orgID else { return }
          active.show(context.firestore) { sequencesQuery(orgID, status: "active", search: "", limit: $0) }
        }
      }
    }
    .task(id: context.orgID) { gate.start(context) }
    .onChange(of: gate.member.document?.string("roleId")) { _, _ in gate.follow(context) }
    .onDisappear {
      gate.stop()
      active.stop()
    }
  }
}

// MARK: Sequences

struct SequencesSection: View {
  let context: NativePluginContext
  let api: OutreachAPI
  let orgID: String
  var initial: String?
  @State private var list = LiveQueryList(pageSize: 25, map: sequenceRow)
  @State private var mailboxes = LiveQueryList(pageSize: 50, map: mailboxRow)
  @State private var status = ""
  @State private var searchText = ""
  @State private var search = ""
  @State private var selection: String?
  @State private var creating = false

  var body: some View {
    WideLayoutReader { wide in
      if wide {
        // The shared list and detail columns: the area's head in the list column, its crumbs over the detail.
        AglynListDetailColumns(listWidth: 360) {
          pane(selectable: true)
        } detail: {
          if let selection {
            SequenceDetail(context: context, api: api, orgID: orgID, sequenceID: selection, mailboxes: mailboxes.rows).id(selection)
          } else {
            AglynSelectionPlaceholder("No sequence selected", systemImage: "arrow.triangle.branch")
          }
        }
      } else {
        pane(selectable: false)
      }
    }
    .aglynSearchable(text: $searchText, prompt: "Search sequences", onSubmit: { search = searchText })
    .onChange(of: searchText) { _, text in if text.isEmpty { search = "" } }
    .aglynPrimaryAction(id: "sequence-new", "New sequence", systemImage: "plus") { creating = true }
    .task(id: "\(status)|\(search)") {
      if selection == nil { selection = initial }
      let status = status, search = search, orgID = orgID
      list.show(context.firestore) { sequencesQuery(orgID, status: status, search: search, limit: $0) }
      mailboxes.show(context.firestore) { _ in FirestoreQuery(["orgs", orgID, "outreachMailboxes"], limit: 50) }
    }
    .onDisappear {
      list.stop()
      mailboxes.stop()
    }
    .sheet(isPresented: $creating) {
      SequenceEditor(context: context, api: api, sequence: nil, mailboxes: mailboxes.rows) { selection = $0 }
    }
  }

  @ViewBuilder
  private func pane(selectable: Bool) -> some View {
    VStack(spacing: 0) {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: AglynSpace.one) {
          AglynChoiceChip("All", selected: status.isEmpty) { status = "" }
          ForEach(["draft", "active", "paused", "archived"], id: \.self) { value in
            AglynChoiceChip(sequenceStatusLabels[value] ?? value, selected: status == value) { status = value }
          }
        }
        .aglynContentEdges()
        .padding(.vertical, AglynSpace.one)
      }
      if selectable && list.ready && list.failure == nil && !list.rows.isEmpty {
        List {
          ForEach(list.rows) { row in SequenceRowView(row: row, mailboxes: mailboxes.rows).aglynSelectableRow(row.id, selection: $selection) }
          if list.hasMore { Button("Show more") { list.loadMore() }.frame(maxWidth: .infinity) }
        }
        .aglynSelectableListStyle().aglynSelectionKeys(list.rows.map(\.id), selection: $selection)
      } else {
        AglynLiveList(
          rows: list.rows, ready: list.ready, failure: list.failure, hasMore: list.hasMore, failedTitle: "Could not load sequences",
          emptyTitle: "No sequences yet", emptyMessage: "A sequence sends a few one-to-one emails and tasks, spaced out, until someone replies.",
          systemImage: "arrow.triangle.branch", onMore: { list.loadMore() }, onRetry: { list.retry() }
        ) { row in
          AglynPushLink {
            SequenceDetail(context: context, api: api, orgID: orgID, sequenceID: row.id, mailboxes: mailboxes.rows)
          } label: {
            SequenceRowView(row: row, mailboxes: mailboxes.rows)
          }
        }
      }
    }
  }
}

struct SequenceRowView: View {
  let row: SequenceRow
  let mailboxes: [MailboxRow]

  var body: some View {
    let mailbox = mailboxes.first { $0.id == row.mailboxID }
    AglynRow(row.name, subtitle: "\(row.steps.count) steps · \(mailbox?.sendAs ?? mailbox?.email ?? "No mailbox")", systemImage: "arrow.triangle.branch") {
      StatusChip(sequenceStatusLabels[row.status] ?? row.status, tone: row.status == "active" ? .success : row.status == "paused" ? .warning : .neutral)
    }
    .accessibilityIdentifier("sequence-\(row.id)")
  }
}

/// One sequence: its steps, status, enrollments; activate, pause, archive, edit, delete and enroll.
struct SequenceDetail: View {
  let context: NativePluginContext
  let api: OutreachAPI
  let orgID: String
  let sequenceID: String
  let mailboxes: [MailboxRow]
  @Environment(\.dismiss) private var dismiss
  @State private var doc = ObservedDocument()
  /// The sequence's link rollup (`reports/links`), one document whatever its size; absent until a click is counted.
  @State private var links = ObservedDocument()
  @State private var enrollments = LiveQueryList(pageSize: 25, map: enrollmentRow)
  @State private var editing = false
  @State private var enrolling = false
  @State private var confirm: (title: String, action: String)?
  @State private var notice: (String, AglynTone)?

  var body: some View {
    Group {
      if let document = doc.document {
        let row = sequenceRow(document)
        Form {
          if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
          Section {
            HStack {
              Text(row.name).font(AglynFont.title2)
              Spacer()
              StatusChip(sequenceStatusLabels[row.status] ?? row.status, tone: row.status == "active" ? .success : .neutral)
            }
            PropertyRow("Sends from", mailboxes.first { $0.id == row.mailboxID }.map { $0.sendAs ?? $0.email })
            HStack {
              if row.status == "draft" || row.status == "paused" {
                Button("Activate") { confirm = ("Activate this sequence?", "activate") }.buttonStyle(.aglynProminent)
              }
              if row.status == "active" { Button("Pause") { confirm = ("Pause this sequence?", "pause") }.buttonStyle(.aglynSecondary) }
              if row.status != "archived" { Button("Archive") { confirm = ("Archive this sequence?", "archive") }.buttonStyle(.aglynSecondary) }
              if row.status == "active" { Button("Enroll people") { enrolling = true }.buttonStyle(.aglynSecondary).accessibilityIdentifier("sequence-enroll") }
            }
          }
          Section("Steps") {
            ForEach(Array(row.steps.enumerated()), id: \.offset) { index, step in
              AglynRow(
                step.kind == "email" ? (step.subject.isEmpty ? "Reply in thread" : step.subject) : step.title,
                subtitle: "Step \(index + 1) · \(step.kind == "email" ? "Email" : taskKindLabels.first { $0.0 == step.taskKind }?.1 ?? "Task") · wait \(Int(step.delayBusinessDays)) business day\(step.delayBusinessDays == 1 ? "" : "s")",
                systemImage: step.kind == "email" ? "envelope" : "checklist")
            }
          }
          let settings = row.data["settings"] as? [String: Any]
          SequenceResults(
            report: outreachSequenceReport(
              row.data["stats"] as? [String: Any], trackClicks: settings?["trackClicks"] as? Bool == true,
              countOpens: settings?["countOpens"] as? Bool == true),
            links: sendLinkReport(links.document?.data), linksFailed: links.failed,
            timeZone: mailboxes.first { $0.id == row.mailboxID }?.timeZone)
          Section("Enrollments") {
            if enrollments.rows.isEmpty { Text(enrollments.ready ? "Nobody is enrolled yet." : "Loading…").foregroundStyle(.secondary) }
            // Each person opens their own page (AGL-4305), where Pause, Resume, Stop and Mark do-not-contact are, the last
            // two asking first as the console does.
            ForEach(enrollments.rows) { enrollment in
              AglynPushLink {
                EnrollmentDetail(context: context, api: api, orgID: orgID, sequenceID: sequenceID, enrollmentID: enrollment.id)
              } label: {
                AglynRow(
                  enrollment.name,
                  subtitle: [
                    enrollment.email, "step \(enrollment.stepIndex + 1)", enrollment.nextDueAt.map { "next \(relativeTime($0))" },
                    enrollment.stopReason.map { enrollmentStopReasonLabels[$0] ?? $0 },
                  ].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "),
                  systemImage: "person"
                ) {
                  StatusChip(enrollmentStatusLabels[enrollment.status] ?? enrollment.status)
                }
              }
              .accessibilityIdentifier("enrollment-\(enrollment.id)")
            }
            if enrollments.hasMore { Button("Show more") { enrollments.loadMore() } }
          }
        }
        .formStyle(.aglynGrouped)
        .navigationTitle(row.name)
        .aglynScreenTitle(row.name)
        .aglynScreenToolbar(id: "sequence") {
          Menu {
            Button("Edit", systemImage: "pencil") { editing = true }
            if row.status == "draft" { Button("Delete", systemImage: "trash", role: .destructive) { confirm = ("Delete this sequence?", "delete") } }
          } label: {
            Label("Sequence", systemImage: "ellipsis.circle")
          }
        }
        .sheet(isPresented: $editing) { SequenceEditor(context: context, api: api, sequence: row, mailboxes: mailboxes) { _ in } }
        .sheet(isPresented: $enrolling) {
          EnrollSheet(context: context, api: api, orgID: orgID, sequenceID: sequenceID) { notice = ("Enrolled \($0).", .success) }
        }
        .confirmationDialog(confirm?.title ?? "", isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }), titleVisibility: .visible) {
          Button(confirm?.action == "delete" ? "Delete" : (confirm?.action ?? "").capitalized, role: confirm?.action == "delete" || confirm?.action == "archive" ? .destructive : nil) {
            guard let action = confirm?.action else { return }
            Task {
              do {
                if action == "delete" {
                  try await api.delete(sequenceID)
                  dismiss()
                } else {
                  try await api.setStatus(sequenceID, action)
                }
              } catch {
                notice = (problemText(error), .error)
              }
            }
          }
        } message: {
          Text(
            confirm?.action == "archive" ? "Everyone still enrolled is stopped. An archived sequence cannot be activated again."
              : confirm?.action == "pause" ? "Nobody is sent the next step until it is activated again."
              : confirm?.action == "delete" ? "It goes for good. Only a draft nobody was enrolled in can be deleted."
              : "Its steps start going out to the people enrolled.")
        }
      } else if doc.ready {
        AglynEmptyState("This sequence is gone", systemImage: "arrow.triangle.branch")
      } else {
        List { SkeletonRows(count: 5) }.aglynListBackground()
      }
    }
    .task(id: sequenceID) {
      let orgID = orgID, sequenceID = sequenceID
      doc.start(context.firestore, ["orgs", orgID, "outreachSequences", sequenceID])
      links.start(context.firestore, ["orgs", orgID, "outreachSequences", sequenceID, "reports", "links"])
      enrollments.show(context.firestore) { enrollmentsQuery(orgID, sequenceID: sequenceID, status: "", search: "", limit: $0) }
    }
    .onDisappear {
      doc.stop()
      links.stop()
      enrollments.stop()
    }
  }

}

/// What a sequence measured (`OutreachSequenceReportCard`): its figures, each rate with the people it was taken over, the
/// sentences saying what each figure is not, and the links followed.
struct SequenceResults: View {
  let report: OutreachSequenceReport
  let links: LinkReport
  let linksFailed: Bool
  let timeZone: String?

  var body: some View {
    Section("Results") {
      AglynWrapRow(spacing: AglynSpace.three, lineSpacing: AglynSpace.two) {
        figure("Emails sent", count(report.sent))
        figure("People emailed", report.people.map(count) ?? "—", hint: report.people == nil ? "Not counted for this sequence" : nil)
        // Opens, only for a sequence whose emails have carried the tracking image (AGL-3395).
        if report.openTracked {
          figure("Opened", count(report.uniqueOpens), hint: report.opens == report.uniqueOpens ? nil : "\(count(report.opens)) opens in all")
          if report.opensUnmeasured {
            figure("Open rate", "Unmeasured", hint: "Only machines fetched the image")
          } else {
            figure("Open rate", rateValue(report.openRate), hint: rateHint(report.openRate))
          }
          if report.machineOpens > 0 {
            figure(
              "Machine opens", count(report.machineOpens),
              hint: report.proxyOpens > 0 ? "Not in the rate · \(count(report.proxyOpens)) by mail proxies" : "Not in the rate")
          }
        }
        figure("Clicked", count(report.uniqueClicks), hint: report.clicks == report.uniqueClicks ? nil : "\(count(report.clicks)) clicks in all")
        figure("Click rate", rateValue(report.clickRate), hint: rateHint(report.clickRate))
        if report.machineClicks > 0 { figure("Scanner clicks", count(report.machineClicks), hint: "Not in the rate") }
      }
      .padding(.vertical, AglynSpace.half)
      .accessibilityIdentifier("sequence-results")
      if let last = report.lastOpenAtMs {
        Text("Last open \(formatOutreachTime(last, timeZone: timeZone))").font(AglynFont.subheadline).foregroundStyle(.secondary)
      }
      if let last = report.lastClickAtMs {
        Text("Last click \(formatOutreachTime(last, timeZone: timeZone))").font(AglynFont.subheadline).foregroundStyle(.secondary)
      }
      ForEach(report.caveats, id: \.id) { AglynNotice($0.message, tone: .info) }
      if linksFailed {
        AglynNotice("The link report could not be loaded.", tone: .warning)
      } else if !links.rows.isEmpty {
        Text("Links followed").font(AglynFont.strongSubheadline)
        ForEach(links.rows, id: \.url) { row in
          LabeledContent {
            Text(count(Double(row.clicks)))
          } label: {
            Text(row.url).font(AglynFont.subheadline).textSelection(.enabled)
          }
        }
        Text(
          "Two links to the same page are counted as one destination, whatever tracking parameters follow the address."
            + (links.truncated ? " \(count(Double(links.overflowClicks))) more clicks went to destinations past the ones listed." : "")
        )
        .font(AglynFont.caption).foregroundStyle(.secondary)
      }
    }
  }

  private func count(_ value: Double) -> String { Int(value).formatted() }

  /// A rate with the denominator it was taken over beside it, never a bare percentage (`rateText`).
  private func rateValue(_ rate: SendRate?) -> String { rate.map { String(format: "%.1f%%", $0.value * 100) } ?? "—" }

  private func rateHint(_ rate: SendRate?) -> String? {
    rate.map { "\(count($0.numerator)) of \(count($0.denominator)) \($0.denominatorLabel)" }
  }

  private func figure(_ label: String, _ value: String, hint: String? = nil) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(value).font(AglynFont.title2)
      Text(label).font(AglynFont.subheadline)
      if let hint { Text(hint).font(AglynFont.caption).foregroundStyle(.secondary) }
    }
    .accessibilityElement(children: .combine)
  }
}

/// Write or edit a sequence: its name, mailbox and steps, checked as the console checks before the route does.
struct SequenceEditor: View {
  let context: NativePluginContext
  let api: OutreachAPI
  let sequence: SequenceRow?
  let mailboxes: [MailboxRow]
  let onSaved: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var mailboxID = ""
  @State private var steps: [SequenceStep] = []
  @State private var serverIssues: [String] = []
  @State private var busy = false
  @State private var error: String?
  @State private var seeded = false
  @State private var defaultCountries: [String] = ContractValues.shared.outreachDefaultAllowedCountries

  private var issues: [Issue] { validateSequence(name: name, mailboxID: mailboxID, steps: steps) }

  var body: some View {
    NavigationStack {
      Form {
        if let error { AglynNotice(error, tone: .error) }
        ForEach(serverIssues, id: \.self) { AglynNotice($0, tone: .warning) }
        Section {
          TextField("Name", text: $name).accessibilityIdentifier("sequence-name")
          Picker("Sends from", selection: $mailboxID) {
            Text("Choose a mailbox").tag("")
            ForEach(mailboxes.filter { $0.status != "disconnected" }) { Text($0.sendAs ?? $0.email).tag($0.id) }
          }
        }
        ForEach(steps.indices, id: \.self) { index in
          Section {
            if steps[index].kind == "email" {
              if index > (steps.firstIndex { $0.kind == "email" } ?? 0) {
                Toggle("Reply in the same thread", isOn: $steps[index].replyInThread)
              }
              TextField("Subject", text: $steps[index].subject)
              TextField("Email", text: $steps[index].body, axis: .vertical).lineLimit(4...12)
            } else {
              Picker("Task", selection: $steps[index].taskKind) { ForEach(taskKindLabels, id: \.0) { Text($0.1).tag($0.0) } }
              TextField("Title", text: $steps[index].title)
            }
            Stepper(
              "Wait \(Int(steps[index].delayBusinessDays)) business day\(steps[index].delayBusinessDays == 1 ? "" : "s")",
              value: $steps[index].delayBusinessDays, in: 0...Double(ContractValues.shared.outreachMaxStepDelayBusinessDays))
            ForEach(issues.filter { $0.path.hasPrefix("steps.\(index).") }, id: \.message) { Text($0.message).foregroundStyle(AglynColor.error).font(AglynFont.caption) }
            Button("Remove this step", role: .destructive) { steps.remove(at: index) }
          } header: {
            Text("Step \(index + 1) · \(steps[index].kind == "email" ? "Email" : "Task")")
          }
        }
        Section {
          if steps.count < ContractValues.shared.outreachMaxSteps {
            Button("Add an email", systemImage: "envelope") { steps.append(.new(kind: "email", after: steps)) }
            Menu {
              ForEach(taskKindLabels, id: \.0) { kind, label in Button(label) { steps.append(.new(kind: "task", after: steps, taskKind: kind)) } }
            } label: {
              Label("Add a task", systemImage: "checklist")
            }
          }
        } footer: {
          Text(issues.first { !$0.path.hasPrefix("steps.") }?.message ?? "Use {{enrollment.personalLine}} in the first email for the line written for each person.")
        }
      }
      .formStyle(.aglynGrouped)
      .navigationTitle(sequence == nil ? "New sequence" : "Edit sequence")
      .aglynScreenTitle(sequence == nil ? "New sequence" : "Edit sequence")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
        ToolbarItem(placement: .confirmationAction) {
          Button(busy ? "Saving…" : "Save") { Task { await save() } }.disabled(busy || !issues.isEmpty).accessibilityIdentifier("sequence-save")
        }
      }
      .task {
        guard !seeded else { return }
        seeded = true
        if let countries = (try? await api.get("settings"))?["settings"]?["allowedCountries"]?.arrayValue?.compactMap(\.stringValue), !countries.isEmpty {
          defaultCountries = countries
        }
        if let sequence {
          name = sequence.name
          mailboxID = sequence.mailboxID ?? ""
          steps = sequence.steps
        } else {
          steps = [.new(kind: "email", after: [])]
          mailboxID = mailboxes.first { $0.status == "connected" }?.id ?? ""
        }
      }
    }
    .aglynSheetMinimumSize(width: 440, height: 600)
  }

  private func save() async {
    guard let hostID = sequence?.hostID ?? context.hostID else {
      error = "Pick a site first: a sequence sends for one of the workspace's sites."
      return
    }
    busy = true
    error = nil
    serverIssues = []
    defer { busy = false }
    let settings: [String: Any] =
      sequence?.data["settings"] as? [String: Any]
      ?? [
        "window": NSNull(), "allowedCountries": defaultCountries, "allowCustomers": false, "trackClicks": false, "countOpens": false,
        "listUnsubscribe": false,
      ]
    do {
      let id = try await api.save(
        sequenceID: sequence?.id, name: name.trimmingCharacters(in: .whitespaces), hostID: hostID, mailboxID: mailboxID, steps: steps,
        settings: settings, campaignIDs: sequence?.data["campaignIds"] as? [String] ?? [])
      if let id { onSaved(id) }
      dismiss()
    } catch let failure as ConsoleAPIError {
      error = failure.message
    } catch {
      self.error = problemText(error)
    }
  }
}

/// Enroll CRM contacts or leads: search, pick, the route's preview of where each stands, then enroll.
struct EnrollSheet: View {
  let context: NativePluginContext
  let api: OutreachAPI
  let orgID: String
  let sequenceID: String
  let onEnrolled: (Int) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var kind = "contacts"
  @State private var search = ""
  @State private var results = LiveQueryList(pageSize: 25) { (id: $0.id, name: $0.string("name") ?? $0.string("email") ?? $0.id, email: $0.string("email") ?? "") }
  @State private var picked: Set<String> = []
  @State private var preview: [PreviewPerson]?
  @State private var personalLines: [String: String] = [:]
  @State private var attested: Set<String> = []
  @State private var busy = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        if let error { AglynNotice(error, tone: .error) }
        if let preview {
          ForEach(preview) { person in
            Section {
              LabeledContent(person.name.isEmpty ? person.email : person.name, value: person.status.replacingOccurrences(of: "_", with: " "))
              ForEach(person.blocks, id: \.self) { Text($0).foregroundStyle(.secondary).font(AglynFont.caption) }
              if person.status != "blocked" {
                if person.needsPersonalLine {
                  TextField("A line written for them", text: Binding(get: { personalLines[person.personID] ?? "" }, set: { personalLines[person.personID] = String($0.prefix(300)) }))
                }
                if !person.attestations.isEmpty {
                  Toggle("I confirm: \(person.attestations.map { $0.replacingOccurrences(of: "_", with: " ") }.joined(separator: ", "))",
                    isOn: Binding(get: { attested.contains(person.personID) }, set: { on in if on { attested.insert(person.personID) } else { attested.remove(person.personID) } }))
                }
              }
            }
          }
        } else {
          Picker("Who", selection: $kind) {
            Text("Contacts").tag("contacts")
            Text("Leads").tag("leads")
          }
          .pickerStyle(.segmented)
          TextField("Search by name", text: $search).onSubmit { reload() }
          ForEach(results.rows, id: \.id) { row in
            Toggle(isOn: Binding(get: { picked.contains(row.id) }, set: { on in if on { picked.insert(row.id) } else { picked.remove(row.id) } })) {
              VStack(alignment: .leading) {
                Text(row.name)
                Text(row.email).font(AglynFont.caption).foregroundStyle(.secondary)
              }
            }
          }
        }
      }
      .formStyle(.aglynGrouped)
      .navigationTitle("Enroll people")
      .aglynScreenTitle("Enroll people")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(busy) }
        ToolbarItem(placement: .confirmationAction) {
          if preview == nil {
            Button("Check") { Task { await check() } }.disabled(busy || picked.isEmpty || picked.count > 50)
          } else {
            Button("Enroll") { Task { await enroll() } }.disabled(busy || ready.isEmpty)
          }
        }
      }
      .task(id: kind) { reload() }
      .onDisappear { results.stop() }
    }
    .aglynSheetMinimumSize(width: 420, height: 520)
  }

  private var ready: [PreviewPerson] {
    (preview ?? []).filter { person in
      person.status != "blocked" && (!person.needsPersonalLine || !(personalLines[person.personID] ?? "").trimmingCharacters(in: .whitespaces).isEmpty)
        && (person.attestations.isEmpty || attested.contains(person.personID))
    }
  }

  private func reload() {
    picked = []
    let collection = kind == "contacts" ? "contacts" : "leads"
    let words = search.trimmingCharacters(in: .whitespaces)
    let orgID = orgID
    results.show(context.firestore) { limit in
      FirestoreQuery(
        ["orgs", orgID, collection],
        filters: words.isEmpty ? [] : [ListQueryConstraint(path: "nameTokens", op: .arrayContains, value: nameSearchToken(words))], limit: limit)
    }
  }

  private func check() async {
    busy = true
    error = nil
    defer { busy = false }
    do { preview = try await api.preview(sequenceID: sequenceID, kind: kind, ids: Array(picked)) } catch { self.error = problemText(error) }
  }

  private func enroll() async {
    busy = true
    error = nil
    defer { busy = false }
    let people: [[String: Any]] = ready.map { person in
      var entry: [String: Any] = [:]
      if let id = person.contactID { entry["contactId"] = id } else if let id = person.leadID { entry["leadId"] = id }
      if let line = personalLines[person.personID], !line.isEmpty { entry["personalLine"] = line }
      if !person.attestations.isEmpty { entry["attestations"] = person.attestations }
      return entry
    }
    do {
      onEnrolled(try await api.enroll(sequenceID: sequenceID, people: people))
      dismiss()
    } catch {
      self.error = problemText(error)
    }
  }
}

// MARK: Mailboxes

struct MailboxesSection: View {
  let context: NativePluginContext
  let api: OutreachAPI
  let orgID: String
  @State private var list = LiveQueryList(pageSize: 50, map: mailboxRow)
  @State private var editing: MailboxRow?
  @State private var disconnecting: MailboxRow?
  @State private var notice: (String, AglynTone)?
  @State private var connecting = false

  var body: some View {
    VStack(spacing: 0) {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil }.aglynContentEdges() }
      AglynLiveList(
        rows: list.rows, ready: list.ready, failure: list.failure, hasMore: false, failedTitle: "Could not load mailboxes",
        emptyTitle: "No mailboxes yet", emptyMessage: "A sequence sends from a connected Google or Microsoft mailbox.", systemImage: "tray.full",
        onMore: {}, onRetry: { list.retry() }
      ) { mailbox in
        AglynRow(
          mailbox.sendAs ?? mailbox.email,
          subtitle: [mailbox.displayName, mailbox.dailyCap.map { "\(mailbox.sentToday ?? 0) of \($0) today" }].compactMap { $0 }.joined(separator: " · "),
          systemImage: "tray.full"
        ) {
          HStack {
            StatusChip(mailbox.status.replacingOccurrences(of: "_", with: " ").capitalized, tone: mailbox.status == "connected" ? .success : .warning)
            Menu {
              if mailbox.status == "connected" { Button("Pause") { run("Paused.") { try await api.mailboxStatus(mailbox.id, paused: true) } } }
              if mailbox.status == "paused" { Button("Resume") { run("Resumed.") { try await api.mailboxStatus(mailbox.id, paused: false) } } }
              Button("Settings") { editing = mailbox }
              Button("Send a test") {
                Task {
                  do { notice = ("A test went to \(try await api.mailboxTest(mailbox.id) ?? mailbox.email).", .success) } catch { notice = (problemText(error), .error) }
                }
              }
              Button("Disconnect", role: .destructive) { disconnecting = mailbox }
            } label: {
              Image(systemName: "ellipsis.circle")
            }
          }
        }
      }
    }
    .aglynScreenToolbar(id: "mailboxes") {
      Menu {
        Button("Google") { Task { await connect("google") } }
        Button("Microsoft") { Task { await connect("microsoft") } }
      } label: {
        Label(connecting ? "Connecting…" : "Connect a mailbox", systemImage: "plus")
      }
      .disabled(connecting)
    }
    .task {
      let orgID = orgID
      list.show(context.firestore) { _ in FirestoreQuery(["orgs", orgID, "outreachMailboxes"], limit: 50) }
    }
    .onDisappear { list.stop() }
    .sheet(item: $editing) { mailbox in MailboxSettingsSheet(api: api, mailbox: mailbox) }
    .confirmationDialog("Disconnect this mailbox?", isPresented: Binding(get: { disconnecting != nil }, set: { if !$0 { disconnecting = nil } }), titleVisibility: .visible) {
      Button("Disconnect", role: .destructive) {
        guard let mailbox = disconnecting else { return }
        run("Disconnected.") { try await api.mailboxDisconnect(mailbox.id) }
      }
    } message: {
      Text("Sequences sending from it stop sending until another mailbox is chosen.")
    }
  }

  private func run(_ done: String, _ act: @escaping () async throws -> Void) {
    Task {
      do {
        try await act()
        notice = (done, .success)
      } catch {
        notice = (problemText(error), .error)
      }
    }
  }

  /// Connects through the provider's consent page in the system's sign-in sheet, which returns to the
  /// console's Mailboxes address with the code in its fragment, finished with the member's own session.
  private func connect(_ provider: String) async {
    connecting = true
    defer { connecting = false }
    do {
      guard let url = try await api.connectURL(provider: provider), let host = URL(string: context.api.origin)?.host else { return }
      let path = "/\(context.orgSlug ?? "")/outreach/mailboxes"
      let callback = try await OAuthSheet.run(url: url, host: host, path: path)
      let fragment = callback.fragment ?? ""
      let items = Dictionary(
        fragment.split(separator: "&").compactMap { pair -> (String, String)? in
          let parts = pair.split(separator: "=", maxSplits: 1).map { String($0).removingPercentEncoding ?? String($0) }
          return parts.count == 2 ? (parts[0], parts[1]) : nil
        }, uniquingKeysWith: { a, _ in a })
      guard items["outreachConnect"] == "code", let code = items["code"], let state = items["state"] else {
        notice = ("The mailbox was not connected (\(items["reason"] ?? "canceled")).", .warning)
        return
      }
      try await api.connectComplete(code: code, state: state)
      notice = ("Connected.", .success)
    } catch {
      notice = (problemText(error), .error)
    }
  }
}

/// The system's sign-in sheet for a provider's consent page (never the browser, never a console page).
enum OAuthSheet {
  struct Unavailable: LocalizedError { var errorDescription: String? { "Connecting a mailbox needs iOS 17.4 or macOS 14.4." } }
  struct Canceled: LocalizedError { var errorDescription: String? { "Canceled." } }

  @MainActor
  static func run(url: URL, host: String, path: String) async throws -> URL {
    #if canImport(AuthenticationServices)
      guard #available(iOS 17.4, macOS 14.4, *) else { throw Unavailable() }
      return try await withCheckedThrowingContinuation { continuation in
        let session = ASWebAuthenticationSession(url: url, callback: .https(host: host, path: path)) { callback, error in
          if let callback { continuation.resume(returning: callback) } else { continuation.resume(throwing: error ?? Canceled()) }
        }
        session.presentationContextProvider = PresentationAnchor.shared
        session.prefersEphemeralWebBrowserSession = false
        session.start()
      }
    #else
      throw Unavailable()
    #endif
  }
}

#if canImport(AuthenticationServices)
  final class PresentationAnchor: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let shared = PresentationAnchor()
    @MainActor
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
      #if os(iOS)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap(\.windows).first { $0.isKeyWindow } ?? ASPresentationAnchor()
      #else
        return NSApplication.shared.keyWindow ?? ASPresentationAnchor()
      #endif
    }
  }
#endif

struct MailboxSettingsSheet: View {
  let api: OutreachAPI
  let mailbox: MailboxRow
  @State private var displayName = ""
  @State private var dailyCap = 20.0

  var body: some View {
    AglynFormSheet("Mailbox settings", save: {
      try await api.mailboxSettings(mailbox.id, ["displayName": displayName.trimmingCharacters(in: .whitespaces), "dailyCap": Int(dailyCap)])
    }) {
      TextField("Display name", text: $displayName)
      Stepper("At most \(Int(dailyCap)) emails a day", value: $dailyCap, in: 1...200)
    }
    .onAppear {
      displayName = mailbox.displayName ?? ""
      dailyCap = Double(mailbox.dailyCap ?? 20)
    }
  }
}

// MARK: Compliance

struct ComplianceSection: View {
  let context: NativePluginContext
  let api: OutreachAPI
  let orgID: String
  @State private var legalName = ""
  @State private var brandName = ""
  @State private var postalAddress = ""
  @State private var countries = ""
  @State private var loaded = false
  @State private var domains = LiveQueryList(pageSize: 50) { (id: $0.id, domain: $0.string("domain") ?? $0.id, reason: $0.string("reason")) }
  @State private var links: [(domain: String, status: String)] = []
  @State private var newDomain = ""
  @State private var newLinkDomain = ""
  @State private var notice: (String, AglynTone)?

  var body: some View {
    Form {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
      Section {
        TextField("Legal name", text: $legalName)
        TextField("Brand name", text: $brandName)
        TextField("Postal address", text: $postalAddress, axis: .vertical).lineLimit(2...6)
        TextField("Countries it may send to (US, CA…)", text: $countries)
        Button("Save") { Task { await saveSettings() } }.disabled(!loaded)
      } header: {
        Text("Who the emails come from")
      } footer: {
        Text("Every sequence email carries the legal name and postal address, as the law asks of commercial email.")
      }
      Section("Do not contact") {
        ForEach(domains.rows, id: \.id) { row in
          AglynRow(row.domain, subtitle: row.reason, systemImage: "nosign") {
            Button("Remove") { run("Removed.") { try await api.doNotContactDomain("remove", domain: row.domain) } }.buttonStyle(.borderless)
          }
        }
        HStack {
          TextField("example.com", text: $newDomain)
          Button("Add") {
            let domain = newDomain.trimmingCharacters(in: .whitespaces)
            newDomain = ""
            run("Nobody at \(domain) is enrolled from now on.") { try await api.doNotContactDomain("add", domain: domain) }
          }
          .disabled(newDomain.trimmingCharacters(in: .whitespaces).isEmpty)
        }
      }
      Section {
        ForEach(links, id: \.domain) { link in
          AglynRow(link.domain, subtitle: link.status.replacingOccurrences(of: "-", with: " ").capitalized, systemImage: "link") {
            Menu {
              Button("Check") { run("Checked.") { try await api.linkDomain("check", domain: link.domain); await loadLinks() } }
              Button("Remove", role: .destructive) { run("Removed.") { try await api.linkDomain("remove", domain: link.domain); await loadLinks() } }
            } label: {
              Image(systemName: "ellipsis.circle")
            }
          }
        }
        HStack {
          TextField("links.example.com", text: $newLinkDomain)
          Button("Set up") {
            let domain = newLinkDomain.trimmingCharacters(in: .whitespaces)
            newLinkDomain = ""
            run("Set up. Add the records it lists at your DNS provider.") { try await api.linkDomain("set-up", domain: domain); await loadLinks() }
          }
          .disabled(newLinkDomain.trimmingCharacters(in: .whitespaces).isEmpty)
        }
      } header: {
        Text("Link domains")
      } footer: {
        Text("Tracked links point at your own domain rather than a shared one.")
      }
    }
    .formStyle(.aglynGrouped)
    .task {
      let orgID = orgID
      domains.show(context.firestore) { doNotContactDomainsQuery(orgID, search: "", limit: $0) }
      if let settings = try? await api.get("settings")?["settings"] {
        legalName = settings["legalName"]?.stringValue ?? ""
        brandName = settings["brandName"]?.stringValue ?? ""
        postalAddress = settings["postalAddress"]?.stringValue ?? ""
        countries = (settings["allowedCountries"]?.arrayValue ?? []).compactMap(\.stringValue).joined(separator: ", ")
      }
      loaded = true
      await loadLinks()
    }
    .onDisappear { domains.stop() }
  }

  private func loadLinks() async {
    links = ((try? await api.get("link-domains"))?["domains"]?.arrayValue ?? []).compactMap { item in
      guard let domain = item["domain"]?.stringValue else { return nil }
      return (domain, item["status"]?.stringValue ?? "not-set-up")
    }
  }

  private func saveSettings() async {
    do {
      try await api.post(
        "settings",
        [
          "legalName": legalName.trimmingCharacters(in: .whitespaces), "brandName": brandName.trimmingCharacters(in: .whitespaces),
          "postalAddress": postalAddress.trimmingCharacters(in: .whitespacesAndNewlines),
          "allowedCountries": countries.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).uppercased() }.filter { !$0.isEmpty },
        ])
      notice = ("Saved.", .success)
    } catch {
      notice = (problemText(error), .error)
    }
  }

  private func run(_ done: String, _ act: @escaping () async throws -> Void) {
    Task {
      do {
        try await act()
        notice = (done, .success)
      } catch {
        notice = (problemText(error), .error)
      }
    }
  }
}

// MARK: One person in a sequence (`enrollment-detail.tsx`, AGL-4305)

/// `/outreach/sequences/{id}/enrollments/{eid}` on its own, behind the same three gates as the hub.
struct OutreachEnrollmentScreen: View {
  let context: NativePluginContext
  let sequenceID: String
  let enrollmentID: String
  @State private var gate = OutreachGate()

  var body: some View {
    Group {
      if !gate.ready {
        List { SkeletonRows(count: 6) }.aglynListBackground()
      } else if let orgID = context.orgID, gate.open(orgID: orgID) {
        EnrollmentDetail(context: context, api: OutreachAPI(api: context.api, orgID: orgID), orgID: orgID, sequenceID: sequenceID, enrollmentID: enrollmentID)
      } else {
        AglynEmptyState("Not available", systemImage: "lock", message: "This workspace does not have this area.")
      }
    }
    .task(id: context.orgID) { gate.start(context) }
    .onChange(of: gate.member.document?.string("roleId")) { _, _ in gate.follow(context) }
    .onDisappear { gate.stop() }
  }
}

/// One person in a sequence: where they are, what they did (the Activity timeline), and Reply in thread, Curate next step,
/// Pause, Resume, Stop or Mark do-not-contact (the last two asking first, with a Why), as the console's enrollment page.
struct EnrollmentDetail: View {
  let context: NativePluginContext
  let api: OutreachAPI
  let orgID: String
  let sequenceID: String
  let enrollmentID: String
  @State private var enrollment = ObservedDocument()
  @State private var sequence = ObservedDocument()
  @State private var mailbox = ObservedDocument()
  @State private var confirming: String?
  @State private var why = ""
  @State private var busy = false
  @State private var notice: (String, AglynTone)?
  @State private var detailsOpen = false
  @State private var history = EnrollmentHistory()
  @State private var replying = false
  @State private var curating = false

  var body: some View {
    Group {
      if !enrollment.ready || !sequence.ready {
        List { SkeletonRows(count: 6) }.aglynListBackground()
      } else if let doc = enrollment.document, let seq = sequence.document, doc.string("sequenceId") == sequenceID {
        content(EnrollmentDetailModel(id: doc.id, data: doc.data), sequenceRow(seq))
      } else {
        AglynEmptyState(
          "This person isn’t in this sequence", systemImage: "person.crop.circle.badge.questionmark",
          message: "They may have been removed from the workspace, or the link names a different sequence.")
      }
    }
    .task(id: enrollmentID) {
      enrollment.start(context.firestore, ["orgs", orgID, "outreachEnrollments", enrollmentID])
      sequence.start(context.firestore, ["orgs", orgID, "outreachSequences", sequenceID])
      history.start(context, api: api, enrollmentID: enrollmentID)
    }
    .task(id: enrollment.document?.string("mailboxId") ?? sequence.document?.string("mailboxId") ?? "") {
      let id = enrollment.document?.string("mailboxId").flatMap { $0.isEmpty ? nil : $0 } ?? sequence.document?.string("mailboxId")
      if let id, !id.isEmpty { mailbox.start(context.firestore, ["orgs", orgID, "outreachMailboxes", id]) }
    }
    .onDisappear {
      enrollment.stop()
      sequence.stop()
      mailbox.stop()
      history.stop()
    }
  }

  @ViewBuilder
  private func content(_ person: EnrollmentDetailModel, _ seq: SequenceRow) -> some View {
    let timeZone = mailbox.document?.string("timezone")
    let time = { (ms: Double?) in formatOutreachTime(ms, timeZone: timeZone) }
    let figures = person.figures
    let settings = seq.data["settings"] as? [String: Any]
    let stats = seq.data["stats"] as? [String: Any]
    let trackClicks = settings?["trackClicks"] as? Bool == true || stats?["clickTracked"] as? Bool == true
    let countOpens = settings?["countOpens"] as? Bool == true || stats?["openTracked"] as? Bool == true || figures.opens > 0 || figures.machineOpens > 0
    let notTracked: String? = !trackClicks && figures.clicks == 0 && figures.scannerClicks == 0 ? "Not tracked" : nil
    let dash = { (value: Int) in value > 0 ? enUSGrouped(value) : "—" }
    let actions = enrollmentActions(person.data, steps: seq.steps)
    let primary = enrollmentPrimaryAction(actions)
    let opensInGmail = mailbox.document?.string("provider") != "microsoft"
    let thread = person.data["gmailThreadId"] as? String ?? (person.data["gmailThreadIds"] as? [String])?.last
    let timeline = outreachEnrollmentTimeline(
      enrollment: person.data, steps: seq.steps, history: history.rows, memberName: history.memberName, formatTime: { time($0) },
      gateway: history.gateway?["intel"]?["gateway"]?.stringValue)
    Form {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
      Section {
        VStack(alignment: .leading, spacing: 4) {
          Text(person.name).font(AglynFont.title2).accessibilityAddTraits(.isHeader)
          Text("\(person.contactName != nil ? "\(person.email) · " : "")In \(seq.name)").font(AglynFont.caption).foregroundStyle(.secondary)
        }
        let chips: [(String, AglynTone)] =
          [
            (person.target == "lead" ? "Lead" : "Contact", .neutral),
            (enrollmentStatusLabels[person.status] ?? person.status, person.status == "active" ? .success : person.status == "paused" ? .warning : .neutral),
            (person.currentStepLabel(seq.steps), .neutral),
          ] + (person.curated ? [("Curated", .success)] : []) + (person.open && person.nextDueAtMs != nil ? [("Next send \(time(person.nextDueAtMs))", .neutral)] : [])
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: AglynSpace.one) { ForEach(chips, id: \.0) { chip in StatusChip(chip.0, tone: chip.1) } }
        }
        .accessibilityIdentifier("enrollment-chips")
        if person.held {
          AglynNotice(person.stopDetail ?? "Their mail gateway refused this sender, so the next email is held. Resume to send it anyway.", tone: .warning)
        }
        if figures.anything {
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 130), alignment: .topLeading)], alignment: .leading, spacing: AglynSpace.two) {
            AglynFigureTile("Emails sent", value: dash(figures.emailsSent))
            if countOpens {
              AglynFigureTile("Opens", value: dash(figures.opens), caption: figures.machineOpens > 0 ? "\(enUSGrouped(figures.machineOpens)) by machines, not counted" : nil)
            }
            AglynFigureTile("Clicks", value: dash(figures.clicks), caption: notTracked)
            AglynFigureTile(
              "Links followed", value: figures.linksFollowed > 0 ? "\(figures.linksFollowed)\(figures.linksAtLeast ? "+" : "")" : "—",
              caption: notTracked ?? (figures.linksAtLeast && figures.linksFollowed > 0 ? "Earlier clicks kept the last link only" : nil))
            AglynFigureTile("Scanner clicks", value: dash(figures.scannerClicks), caption: notTracked ?? "Not counted")
            AglynFigureTile("Replies", value: dash(figures.replies))
            if figures.answers > 0 { AglynFigureTile("Answers sent", value: dash(figures.answers)) }
          }
          .accessibilityIdentifier("enrollment-figures")
        } else {
          Text(
            person.status == "active" && person.nextDueAtMs != nil
              ? "Nothing yet — step \(person.stepIndex + 1) sends \(time(person.nextDueAtMs))." : "Nothing yet."
          )
          .foregroundStyle(.secondary)
        }
        if !actions.isEmpty {
          HStack {
            if let primary { actionButton(person, primary) }
            let rest = actions.filter { $0 != primary }
            if !rest.isEmpty {
              Menu {
                ForEach(rest, id: \.self) { action in
                  Button(enrollmentActionLabels[action] ?? action, role: ["stop", "do_not_contact"].contains(action) ? .destructive : nil) {
                    choose(action)
                  }
                  .accessibilityIdentifier("enrollment-\(action)")
                }
              } label: {
                Label("More", systemImage: "ellipsis.circle")
              }
              .disabled(busy)
              .accessibilityIdentifier("enrollment-more")
            }
          }
        }
      } header: {
        Text("Enrollment")
      }
      Section {
        if history.rows == nil && history.problem == nil {
          HStack(spacing: AglynSpace.two) {
            ProgressView()
            Text("Loading their history…").foregroundStyle(.secondary)
          }
        }
        if let problem = history.problem { AglynNotice(problem, tone: .warning) }
        ForEach(timeline) { entry in
          TimelineRowView(entry: entry, timeZone: timeZone, mailboxEmail: mailbox.document?.string("email"), threadsOpenInGmail: opensInGmail)
        }
      } header: {
        HStack {
          VStack(alignment: .leading, spacing: 0) {
            Text("Activity")
            Text("Newest first").font(AglynFont.caption).textCase(nil)
          }
          Spacer()
          if opensInGmail, let thread, let url = outreachGmailThreadURL(thread, mailboxEmail: mailbox.document?.string("email")) {
            Link("Open thread in Gmail", destination: url).font(AglynFont.caption).textCase(nil)
          }
        }
      }
      .accessibilityIdentifier("enrollment-activity")
      Section("Details") {
        DisclosureGroup(detailsOpen ? "Hide" : "Show", isExpanded: $detailsOpen) {
          PropertyRow("Personal line", person.personalLine ?? "—")
          PropertyRow("Enrolled as", person.target == "lead" ? "Lead" : person.data["leadId"] as? String != nil ? "Contact, converted from a lead" : "Contact")
          PropertyRow(
            "Enrolled",
            "\(time(person.createdAtMs))\((person.data["enrolledByUid"] as? String).flatMap { $0.isEmpty ? nil : " by \(history.memberName($0))" } ?? "")")
          PropertyRow(
            "Cold contact", person.cold ? "Yes — no inbound capture behind them, so the member confirmed the address before enrolling" : "No")
          let attested = outreachAttestationLines(person.data, memberName: history.memberName, formatTime: { time($0) })
          PropertyRow("Attestations", attested.isEmpty ? "—" : attested.map { "• \($0)" }.joined(separator: "\n"))
          PropertyRow(
            "Mailbox",
            mailbox.document.map { doc in
              let email = doc.string("email") ?? doc.id
              let sendAs = doc.string("sendAs").flatMap { $0.isEmpty ? nil : $0 }
              return sendAs.map { $0 != email ? "\($0) (\(email))" : $0 } ?? email
            } ?? (person.mailboxID != nil ? "No longer connected" : "—"))
          PropertyRow("Campaigns", outreachCampaignsFact(person.data, names: history.campaignNames))
            .onAppear { history.readCampaigns(context, orgID: orgID, ids: person.data["campaignIds"] as? [String] ?? []) }
          PropertyRow("Mail gateway", history.gateway.map { outreachGatewaySentence($0, timeZone: timeZone) } ?? history.gatewayUnread)
          PropertyRow(
            "Stop",
            person.stopReason != nil
              ? "\(person.stopLabel) · \(time(person.stoppedAtMs))\((person.data["stoppedByUid"] as? String).flatMap { $0.isEmpty ? nil : " · by \(history.memberName($0))" } ?? "")"
              : "—")
          PropertyRow("Created · updated", "\(time(person.createdAtMs)) · \(time(person.updatedAtMs))")
          PropertyRow("Enrollment id", person.id)
        }
        .accessibilityIdentifier("enrollment-details")
      }
    }
    .formStyle(.aglynGrouped)
    .navigationTitle(person.name)
    .aglynScreenTitle(person.name)
    .alert(
      enrollmentActionConfirms[confirming ?? ""]?.title ?? "",
      isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } })
    ) {
      TextField("Why (optional)", text: $why).onChange(of: why) { _, text in if text.count > 200 { why = String(text.prefix(200)) } }
      Button("Cancel", role: .cancel) { confirming = nil }
      Button(enrollmentActionConfirms[confirming ?? ""]?.label ?? "", role: .destructive) {
        guard let action = confirming else { return }
        confirming = nil
        let detail = why.trimmingCharacters(in: .whitespacesAndNewlines)
        act(action, detail: detail.isEmpty ? nil : detail)
      }
    } message: {
      Text(enrollmentActionConfirms[confirming ?? ""]?.body ?? "")
    }
    .sheet(isPresented: $replying) {
      OutreachReplySheet(api: api, enrollmentID: enrollmentID, name: person.name, timeZone: timeZone) { notice = ($0, .success) }
    }
    .sheet(isPresented: $curating) {
      let stepIndex = outreachNextEmailStepIndex(status: person.status, stepIndex: person.stepIndex, steps: seq.steps)
      OutreachCurateSheet(
        api: api, enrollmentID: enrollmentID, name: person.name, steps: seq.steps, stepIndex: stepIndex,
        existing: stepIndex.flatMap { index in curatedOverrides(person.data).first { $0.0 == index }?.1 }
      ) { notice = ($0, .success) }
    }
  }

  @ViewBuilder
  private func actionButton(_ person: EnrollmentDetailModel, _ action: String) -> some View {
    let label = person.held && action == "resume" ? "Resume and send" : enrollmentActionLabels[action] ?? action
    Button(label) { choose(action) }
      .buttonStyle(.aglynProminent)
      .disabled(busy)
      .accessibilityIdentifier("enrollment-\(action)")
  }

  /// Runs one action: the reply composer, the curate sheet, its confirmation, or straight away.
  private func choose(_ action: String) {
    if action == "reply" {
      replying = true
    } else if action == "curate" {
      curating = true
    } else if enrollmentActionConfirms[action] != nil {
      why = ""
      confirming = action
    } else {
      act(action, detail: nil)
    }
  }

  private func act(_ action: String, detail: String?) {
    busy = true
    Task {
      defer { busy = false }
      do {
        let answer = try await api.enrollmentAction(enrollmentID, action, detail: detail)
        notice = (enrollmentActionDone(action, changed: answer.changed, stoppedOthers: answer.stoppedOthers), .success)
      } catch {
        notice = (problemText(error), .error)
      }
    }
  }
}
