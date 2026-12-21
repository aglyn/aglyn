import AglynContracts
import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

// The console's consent-group editor (`ConsentGroupDialog`, `ConsentGroupSitePicker`, `ConsentGroupChangeProgress`):
// a draft is reviewed against the route's own `preview` before it is applied, and a change that runs is driven with
// `continue` while somebody watches. Nothing here writes Firestore.

/// A JSON value as Firestore data reads, so the org's groups can be re-read from a route's answer.
func plainValue(_ json: JSONValue) -> Any {
  switch json {
  case .null: return NSNull()
  case .bool(let value): return value
  case .number(let value): return NSNumber(value: value)
  case .string(let value): return value
  case .array(let values): return values.map(plainValue)
  case .object(let fields): return fields.mapValues(plainValue)
  }
}

/// Posts one action to `/api/orgs/consent-groups` and sorts the answer. Never throws, as the console's
/// `postConsentGroups` does not: a network failure is a refusal with a sentence.
func postConsentGroups(_ context: NativePluginContext, _ request: [String: JSONValue]) async -> Result<JSONValue, ConsentGroupsFailure> {
  let action = request["action"]?.stringValue ?? ""
  do {
    let answer = try await context.api.request(consentGroupsRoute, method: .post, body: .object(request))
    if answer?["ok"]?.boolValue == true, let answer { return .success(answer) }
    return .failure(classifyConsentGroupsFailure(status: 500, body: answer, action: action))
  } catch let error as ConsoleAPIError where error.status > 0 {
    return .failure(classifyConsentGroupsFailure(status: error.status, body: error.body, action: action))
  } catch {
    return .failure(.refused(status: 0, message: "The server couldn’t be reached. Check your connection and try again."))
  }
}

private let nameCodes: Set<String> = ["name-empty", "name-too-long", "name-duplicate"]
private let siteCodes: Set<String> = ["too-few-sites", "too-many-sites", "group-replaced", "unknown-site", "site-in-two-groups"]

struct ConsentGroupEditorSheet: View {
  let context: NativePluginContext
  let orgID: String
  let mode: ConsentGroupEditMode
  let groupID: String?
  /// The org document the editor was opened against.
  let org: [String: Any]?
  /// The change started; `done` when it finished in the same call (a rename).
  let onApplied: (_ changeID: String, _ done: Bool) -> Void

  @Environment(\.dismiss) private var dismiss
  @State private var expected: JSONValue = .null
  @State private var groups: [ConsentGroupRow] = []
  @State private var name = ""
  @State private var hostIDs: [String] = []
  @State private var reviewing = false
  @State private var preview: JSONValue?
  @State private var busy: String?
  @State private var alert: (String, AglynTone)?
  @State private var nameIssue: String?
  @State private var sitesIssue: String?
  @State private var refusedHostIDs: Set<String> = []
  @State private var general: [String] = []
  @State private var touched = false
  @State private var session = 0
  @State private var filter = ""

  private var draft: ConsentGroupDraft {
    ConsentGroupDraft(mode: mode, groupID: mode == .create ? nil : groupID, name: name, hostIDs: hostIDs)
  }
  private var change: ConsentGroupDraftChange { describeConsentGroupDraft(groups, draft) }
  private var localErrors: ConsentGroupDraftErrors { validateConsentGroupDraft(groups, draft) }
  private var groupExists: Bool { mode == .create || groups.contains { $0.id == groupID } }
  private var dissolving: Bool { change.kind == .dissolve }
  private var canReview: Bool {
    busy == nil && groupExists && !change.empty && (dissolving || (localErrors.name == nil && localErrors.sites == nil))
  }

  private func siteName(_ hostID: String) -> String { context.siteName(hostID) }

  private func load(_ raw: JSONValue, keepDraft: Bool = false) -> [ConsentGroupRow] {
    var data = org ?? [:]
    data["consentGroups"] = plainValue(raw)
    let read = consentGroups(data)
    expected = raw
    groups = read
    preview = nil
    nameIssue = nil
    sitesIssue = nil
    refusedHostIDs = []
    general = []
    if keepDraft { return read }
    let group = groupID.flatMap { id in read.first { $0.id == id } }
    name = mode == .create ? "" : group?.name ?? ""
    hostIDs = mode == .create ? [] : group?.hostIDs ?? []
    touched = false
    return read
  }

  private var storedGroups: JSONValue {
    guard let raw = org?["consentGroups"] as? [String: Any] else { return .null }
    return jsonValue(raw) ?? .null
  }

  private func request(_ action: String) -> (body: [String: JSONValue], editedIndex: Int?) {
    let built = buildConsentGroupDeclaration(groups, draft)
    return (
      ["orgId": .string(orgID), "action": .string(action), "expected": expected, "groups": .array(built.groups.map(\.json))],
      built.editedIndex
    )
  }

  private func place(_ errors: [ConsentGroupIssue], editedIndex: Int?) {
    let posted = buildConsentGroupDeclaration(groups, draft).groups
    var placedName: String?
    var placedSites: String?
    var hosts: Set<String> = []
    var others: [String] = []
    for issue in errors {
      let message = consentGroupIssueMessage(issue, siteName: siteName)
      let ours = editedIndex != nil && (issue.groupIndex == nil || issue.groupIndex == editedIndex)
      if let host = issue.hostID { hosts.insert(host) }
      if ours && nameCodes.contains(issue.code) {
        placedName = placedName ?? message
      } else if ours && siteCodes.contains(issue.code) {
        placedSites = placedSites ?? message
      } else {
        let other = issue.groupIndex.flatMap { $0 < posted.count ? posted[$0].name : nil }
        others.append(other.map { "\($0): \(message)" } ?? message)
      }
    }
    nameIssue = placedName
    sitesIssue = placedSites
    refusedHostIDs = hosts
    general = others
  }

  private func handle(_ failure: ConsentGroupsFailure, editedIndex: Int?) {
    switch failure {
    case .invalid(let message, let errors):
      place(errors, editedIndex: editedIndex)
      alert = errors.isEmpty ? (message, .error) : nil
      if mode != .dissolve { reviewing = false }
    case .stale(let message, let current):
      let read = load(current ?? storedGroups, keepDraft: mode == .create)
      let stillThere = mode == .create || read.contains { $0.id == groupID }
      alert = (
        stillThere
          ? "\(message) This shows what they saved; check your change and review it again."
          : "\(message) This consent group no longer exists.",
        .warning
      )
      reviewing = mode == .dissolve
      if mode == .dissolve && stillThere { Task { await requestPreview() } }
    case .inFlight(let message, _):
      alert = (message, .info)
    default:
      alert = (failure.message, .error)
    }
  }

  private func requestPreview() async {
    let ticket = session
    let built = request("preview")
    busy = "preview"
    alert = nil
    nameIssue = nil
    sitesIssue = nil
    refusedHostIDs = []
    general = []
    preview = nil
    reviewing = true
    let result = await postConsentGroups(context, built.body)
    guard ticket == session else { return }
    busy = nil
    switch result {
    case .success(let answer): preview = answer["preview"]
    case .failure(let failure): handle(failure, editedIndex: built.editedIndex)
    }
  }

  private func apply() async {
    guard preview != nil else { return }
    let ticket = session
    let built = request("apply")
    busy = "apply"
    alert = nil
    let result = await postConsentGroups(context, built.body)
    guard ticket == session else { return }
    busy = nil
    switch result {
    case .success(let answer):
      onApplied(answer["changeId"]?.stringValue ?? "", answer["done"]?.boolValue == true)
      dismiss()
    case .failure(let failure):
      handle(failure, editedIndex: built.editedIndex)
    }
  }

  private var review: ConsentGroupReview? {
    guard reviewing else { return nil }
    return describeConsentGroupReview(
      change: change, preview: preview, siteName: siteName,
      awaitsConfirmation: org?["consentGroupsAwaitConfirmation"] as? Bool == true)
  }

  private var title: String {
    if reviewing, let review { return review.title }
    if mode == .create { return "New consent group" }
    return "Edit “\(groups.first { $0.id == groupID }?.name ?? name)”"
  }

  var body: some View {
    NavigationStack {
      Form {
        if let alert { AglynNotice(alert.0, tone: alert.1) }
        ForEach(general, id: \.self) { AglynNotice($0, tone: .error) }
        if reviewing { reviewBody } else { editBody }
      }
      .formStyle(.grouped)
      .aglynPhoneFormEdges()
      .navigationTitle(title)
      #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          if reviewing && mode != .dissolve {
            Button("Back") {
              reviewing = false
              alert = nil
            }
            .disabled(busy != nil)
          } else {
            Button("Cancel") {
              session += 1
              dismiss()
            }
            .disabled(busy == "apply")
          }
        }
        ToolbarItem(placement: .confirmationAction) {
          if reviewing {
            Button(busy == "apply" ? "Applying…" : review?.confirmLabel ?? "Apply", role: dissolving ? .destructive : nil) {
              Task { await apply() }
            }
            .disabled(preview == nil || busy != nil || !groupExists)
            .accessibilityIdentifier("consent-group-apply")
          } else {
            Button(dissolving ? "Review dissolving" : "Review") {
              touched = true
              if canReview { Task { await requestPreview() } }
            }
            .disabled(!canReview)
            .accessibilityIdentifier("consent-group-review")
          }
        }
      }
    }
    .aglynSheetMinimumSize(width: 420, height: 520)
    .interactiveDismissDisabled(busy == "apply")
    .task {
      session += 1
      reviewing = mode == .dissolve
      _ = load(storedGroups)
      if mode == .dissolve { await requestPreview() }
    }
  }

  @ViewBuilder private var editBody: some View {
    let nameError = nameIssue ?? (touched ? localErrors.name : nil)
    let sitesError = sitesIssue ?? (touched && !dissolving ? localErrors.sites : nil)
    Section {
      TextField("Name", text: $name)
        .onChange(of: name) { _, _ in nameIssue = nil }
        .onSubmit { touched = true }
        .accessibilityIdentifier("consent-group-name")
    } footer: {
      Text(nameError ?? "Signup forms on these sites show it, so use the name people know you by.")
        .foregroundStyle(nameError == nil ? Color.secondary : Color.red)
    }
    Section("What signup forms will say") {
      let disclosure = draftDisclosure(name: name, hostIDs: hostIDs)
      Text(disclosure ?? "Choose a name and at least two sites to see it.")
        .foregroundStyle(disclosure == nil ? Color.secondary : Color.primary)
        .accessibilityIdentifier("consent-group-disclosure")
    }
    sitePicker(error: sitesError)
    if dissolving && change.tooFewSites {
      AglynNotice(
        "A consent group needs at least two sites. "
          + (change.unselected.isEmpty
            ? "This dissolves \(change.name)."
            : "Removing \(joinNames(change.unselected.map(siteName))) dissolves \(change.name).")
          + " Review it to see what that changes.",
        tone: .warning)
    }
  }

  /// The console's `ConsentGroupSitePicker`.
  @ViewBuilder private func sitePicker(error: String?) -> some View {
    let memberOf: [String: ConsentGroupRow] = Dictionary(
      groups.filter { $0.id != (mode == .create ? nil : groupID) }.flatMap { group in group.hostIDs.map { ($0, group) } },
      uniquingKeysWith: { first, _ in first })
    let own = groups.first { $0.id == (mode == .create ? nil : groupID) }?.hostIDs ?? []
    let known = Set(context.sites.map(\.id))
    let rows =
      (context.sites.map { (id: $0.id, name: $0.name.isEmpty ? $0.id : $0.name, missing: false) }
      + own.filter { !known.contains($0) }.map { (id: $0, name: $0, missing: true) })
      .sorted { $0.name.localizedCompare($1.name) == .orderedAscending }
    let chosen = Set(hostIDs)
    let full = chosen.count >= consentGroupMaxSites
    let needle = filter.trimmingCharacters(in: .whitespaces).lowercased()
    let visible = needle.isEmpty ? rows : rows.filter { chosen.contains($0.id) || $0.name.lowercased().contains(needle) }
    Section {
      if rows.count > 10 {
        TextField("Find a site", text: $filter).accessibilityIdentifier("consent-group-site-filter")
      }
      ForEach(visible, id: \.id) { row in
        let checked = chosen.contains(row.id)
        Toggle(
          isOn: Binding(
            get: { checked },
            set: { on in
              var next = chosen
              if on { next.insert(row.id) } else { next.remove(row.id) }
              hostIDs = next.sorted()
              touched = true
              sitesIssue = nil
              refusedHostIDs = []
            })
        ) {
          VStack(alignment: .leading, spacing: 2) {
            Text(row.name)
            HStack(spacing: AglynSpace.one) {
              if let other = memberOf[row.id] {
                StatusChip(checked ? "Moves from \(other.name)" : "In \(other.name)", tone: checked ? .warning : .neutral)
              }
              if row.missing { StatusChip("Not in your organization", tone: .warning) }
              if refusedHostIDs.contains(row.id) { StatusChip("Can’t be added", tone: .error) }
            }
          }
        }
        .disabled(!checked && full)
        .accessibilityIdentifier("consent-group-site-\(row.id)")
      }
      if visible.isEmpty {
        Text(rows.isEmpty ? "Your organization has no sites yet." : "No site matches.").foregroundStyle(.secondary)
      }
    } header: {
      Text("Sites")
    } footer: {
      VStack(alignment: .leading, spacing: AglynSpace.one) {
        Text("Choose at least two sites and at most \(consentGroupMaxSites). A site can be in only one consent group.")
        Text(error ?? (full ? "That’s the most one group can include (\(consentGroupMaxSites))." : "\(chosen.count) selected"))
          .foregroundStyle(error == nil ? Color.secondary : Color.red)
      }
    }
  }

  @ViewBuilder private var reviewBody: some View {
    if busy == "preview" {
      Section {
        HStack(spacing: AglynSpace.one) {
          ProgressView()
          Text("Counting what this changes — nothing is written yet…").foregroundStyle(.secondary)
        }
      }
    }
    if let review, preview != nil {
      ForEach(review.sections) { section in
        Section {
          ForEach(section.items) { item in
            if item.warning { AglynNotice(item.text, tone: .warning) } else { Text(item.text) }
          }
        } header: {
          if let heading = section.heading { Text(heading) }
        }
      }
    }
  }
}

/// The console's `ConsentGroupChangeProgress`: where a running change is, driven with `continue` while it is on
/// screen, with the stop the route allows before it takes effect.
struct ConsentGroupChangeProgressView: View {
  let context: NativePluginContext
  let orgID: String
  let change: ConsentGroupChange
  let canDrive: Bool
  let onFinished: (_ canceled: Bool) -> Void

  @State private var job = ObservedDocument()
  @State private var answerPhase: String?
  @State private var answerStalled = false
  @State private var answerError: String?
  @State private var busy = false
  @State private var stopping = false
  @State private var halted: String?
  @State private var lastCallMs = 0.0
  @State private var finished = false
  @State private var confirmStop = false
  @State private var stopNotice: (String, AglynTone)?
  @State private var tick = 0

  private var jobView: ConsentGroupJobView { ConsentGroupJobView(job.document?.data) }
  private var phase: String {
    let phases: Set<String> = ["carry", "rehome", "sweep"]
    if phases.contains(change.phase) { return change.phase }
    if let answerPhase, phases.contains(answerPhase) { return answerPhase }
    if let jobPhase = jobView.phase, phases.contains(jobPhase) { return jobPhase }
    return "carry"
  }
  private var stalled: Bool { jobView.stalled || answerStalled }

  private func finish(canceled: Bool) {
    guard !finished else { return }
    finished = true
    onFinished(canceled)
  }

  private func drive() async {
    guard !finished else { return }
    lastCallMs = Date().timeIntervalSince1970 * 1000
    busy = true
    let result = await postConsentGroups(
      context, ["orgId": .string(orgID), "action": .string("continue"), "changeId": .string(change.changeID)])
    busy = false
    switch result {
    case .success(let answer):
      answerPhase = answer["phase"]?.stringValue
      answerStalled = answer["progress"]?["stalled"]?.boolValue == true
      answerError = answer["progress"]?["lastError"]?.stringValue
      if answer["done"]?.boolValue == true { return finish(canceled: false) }
      tick += 1
    case .failure(let failure):
      halted = failure.message
    }
  }

  private func stop() async {
    guard !stopping else { return }
    stopping = true
    let result = await postConsentGroups(
      context, ["orgId": .string(orgID), "action": .string("cancel"), "changeId": .string(change.changeID)])
    stopping = false
    switch result {
    case .success:
      stopNotice = ("Stopped. Your consent groups are unchanged.", .success)
      finish(canceled: true)
    case .failure(let failure):
      if case .tookEffect = failure { stopNotice = (failure.message, .info) } else { stopNotice = (failure.message, .error) }
    }
  }

  /// The key the schedule restarts on: anything the console's effect depends on.
  private var scheduleKey: String {
    "\(canDrive)-\(busy)-\(stopping)-\(stalled)-\(halted ?? "")-\(job.ready)-\(jobView.leaseUntilMs ?? 0)-\(phase)-\(tick)"
  }

  var body: some View {
    let text = consentGroupPhaseText[phase] ?? consentGroupPhaseText["carry"]!
    let lastError = jobView.lastError ?? answerError
    Section {
      if let stopNotice { AglynNotice(stopNotice.0, tone: stopNotice.1) { self.stopNotice = nil } }
      VStack(alignment: .leading, spacing: AglynSpace.one) {
        Text(text.title).font(AglynFont.strongSubheadline)
        Text(text.body).font(AglynFont.subheadline)
        if stalled {
          Text(
            "This change stopped after repeated errors\(lastError.map { ": \($0)" } ?? ".") It keeps trying on its own every 15 minutes, or you can retry now."
          )
          .font(AglynFont.subheadline)
        }
        if let halted { Text(halted).font(AglynFont.subheadline) }
        if !canDrive {
          Text("It finishes on its own. Only members who can change consent groups can stop it.")
            .font(AglynFont.subheadline).foregroundStyle(.secondary)
        }
        if !stalled && halted == nil { ProgressView().progressViewStyle(.linear).accessibilityLabel("Consent group change in progress") }
        if canDrive && (stalled || halted != nil || phase == "carry") {
          HStack {
            if stalled || halted != nil {
              Button("Retry now") {
                halted = nil
                lastCallMs = 0
                Task { await drive() }
              }
              .buttonStyle(.borderedProminent)
              .disabled(busy)
            }
            if phase == "carry" {
              Button("Stop before it takes effect") { confirmStop = true }
                .disabled(stopping)
                .accessibilityIdentifier("consent-group-stop")
            }
          }
        }
      }
      .padding(.vertical, 2)
      .accessibilityIdentifier("consent-group-change-progress")
    }
    .confirmationDialog("Stop this change?", isPresented: $confirmStop, titleVisibility: .visible) {
      Button("Stop the change", role: .destructive) { Task { await stop() } }
      Button("Keep going", role: .cancel) {}
    } message: {
      Text(
        "Nothing has taken effect yet, so your consent groups stay exactly as they are. Opt-outs already copied stay in place — a copied opt-out never lets anyone be emailed who couldn’t be before."
      )
    }
    .task(id: change.changeID) {
      if canDrive { job.start(context.firestore, ["orgs", orgID, "consentGroupChanges", change.changeID]) }
    }
    .onChange(of: jobView.finished) { _, done in
      if done { finish(canceled: jobView.phase == "canceled") }
    }
    .task(id: scheduleKey) {
      guard canDrive, !finished, !busy, !stopping, !stalled, halted == nil, job.ready else { return }
      let now = Date().timeIntervalSince1970 * 1000
      let at = nextConsentGroupContinue(
        nowMs: now, lastCallMs: lastCallMs, leaseUntilMs: jobView.leaseUntilMs, phase: phase, declaredAtMs: change.declaredAtMs)
      try? await Task.sleep(nanoseconds: UInt64(max(0, at - now) * 1_000_000))
      guard !Task.isCancelled else { return }
      // Its own task: `drive` changes the key this one runs under, which must not cancel the call in flight.
      Task { await drive() }
    }
    .onDisappear { job.stop() }
  }
}
