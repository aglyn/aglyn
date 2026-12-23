import AglynCore
import Foundation

// The console's consent-group editor, as pure functions: `consent-group-editing.ts` (the draft and the whole next
// declaration it posts), `consent-group-review.ts` (what the review step says) and `consent-groups-api.ts` (how the
// route's refusals read). The route `/api/orgs/consent-groups` decides everything; the app only asks it to `preview`,
// `apply` and `continue`, exactly as the console does.

let consentGroupsRoute = "/api/orgs/consent-groups"
let consentGroupNameMax = 80

// MARK: The draft

enum ConsentGroupEditMode: String { case create, edit, dissolve }

struct ConsentGroupDraft: Equatable {
  var mode: ConsentGroupEditMode
  /// The group being edited or dissolved; nil for a new one.
  var groupID: String?
  var name: String
  var hostIDs: [String]
}

struct ConsentGroupDonor: Equatable {
  let groupID: String
  let name: String
  let losing: [String]
  let remaining: [String]
  let dissolves: Bool
  let absorbed: Bool
}

struct ConsentGroupMove: Equatable {
  let hostID: String
  let fromGroupID: String
  let fromName: String
}

/// The console's `ConsentGroupDraftChange`: what a draft does to the declaration in force.
struct ConsentGroupDraftChange: Equatable {
  enum Kind: String { case create, edit, dissolve }
  var kind: Kind
  var groupID: String?
  var name: String
  var previousName: String?
  var hostIDs: [String]
  var previousHostIDs: [String]
  var renamed: Bool
  var added: [String]
  var movedIn: [ConsentGroupMove]
  var removed: [String]
  var unselected: [String]
  var donors: [ConsentGroupDonor]
  var tooFewSites: Bool
  var empty: Bool
}

private func sortedUnique(_ ids: [String]) -> [String] { Array(Set(ids.filter { !$0.isEmpty })).sorted() }

private func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }

/// The console's `draftDisclosure`: what signup forms would say, once there is a name and two sites.
func draftDisclosure(name: String, hostIDs: [String]) -> String? {
  let name = trimmed(name)
  guard !name.isEmpty, hostIDs.count >= consentGroupMinSites else { return nil }
  return consentGroupDisclosure(name: name, sites: hostIDs.count)
}

/// The console's `describeConsentGroupDraft`.
func describeConsentGroupDraft(_ current: [ConsentGroupRow], _ draft: ConsentGroupDraft) -> ConsentGroupDraftChange {
  let original = draft.groupID.flatMap { id in current.first { $0.id == id } }
  let previousHostIDs = original?.hostIDs ?? []
  let selected = sortedUnique(draft.hostIDs)
  let unselected = previousHostIDs.filter { !selected.contains($0) }
  let tooFewSites = draft.mode == .edit && selected.count < consentGroupMinSites
  if draft.mode == .dissolve || tooFewSites {
    return ConsentGroupDraftChange(
      kind: .dissolve, groupID: draft.groupID, name: original?.name ?? trimmed(draft.name), previousName: original?.name,
      hostIDs: [], previousHostIDs: previousHostIDs, renamed: false, added: [], movedIn: [], removed: previousHostIDs,
      unselected: draft.mode == .dissolve ? previousHostIDs : unselected, donors: [], tooFewSites: tooFewSites,
      empty: original == nil)
  }
  let name = trimmed(draft.name)
  let chosen = Set(selected)
  let before = Set(previousHostIDs)
  var donors: [ConsentGroupDonor] = []
  var movedIn: [ConsentGroupMove] = []
  for group in current where group.id != draft.groupID {
    let losing = group.hostIDs.filter(chosen.contains)
    if losing.isEmpty { continue }
    let remaining = group.hostIDs.filter { !chosen.contains($0) }
    donors.append(
      ConsentGroupDonor(
        groupID: group.id, name: group.name, losing: losing, remaining: remaining,
        dissolves: !remaining.isEmpty && remaining.count < consentGroupMinSites, absorbed: remaining.isEmpty))
    movedIn += losing.map { ConsentGroupMove(hostID: $0, fromGroupID: group.id, fromName: group.name) }
  }
  let moving = Set(movedIn.map(\.hostID))
  let added = selected.filter { !before.contains($0) && !moving.contains($0) }
  let renamed = original != nil && name != original?.name
  return ConsentGroupDraftChange(
    kind: original == nil ? .create : .edit, groupID: draft.groupID, name: name, previousName: original?.name,
    hostIDs: selected, previousHostIDs: previousHostIDs, renamed: renamed, added: added, movedIn: movedIn,
    removed: unselected, unselected: unselected, donors: donors, tooFewSites: false,
    empty: original != nil && !renamed && added.isEmpty && movedIn.isEmpty && unselected.isEmpty)
}

/// One group of the whole next declaration; a new group has no id.
struct ConsentGroupEntry: Equatable {
  let id: String?
  let name: String
  let hostIDs: [String]

  var json: JSONValue {
    var fields: [String: JSONValue] = ["name": .string(name), "hostIds": .array(hostIDs.map { .string($0) })]
    if let id { fields["id"] = .string(id) }
    return .object(fields)
  }
}

/// The console's `buildConsentGroupDeclaration`: the WHOLE next declaration (a group left out is dissolved), and
/// where the edited group sits in it.
func buildConsentGroupDeclaration(_ current: [ConsentGroupRow], _ draft: ConsentGroupDraft) -> (groups: [ConsentGroupEntry], editedIndex: Int?) {
  let change = describeConsentGroupDraft(current, draft)
  let taken = Set(change.kind == .dissolve ? [] : change.hostIDs)
  var groups: [ConsentGroupEntry] = []
  for group in current where group.id != draft.groupID {
    let hostIDs = group.hostIDs.filter { !taken.contains($0) }
    if hostIDs.count < consentGroupMinSites { continue }
    groups.append(ConsentGroupEntry(id: group.id, name: group.name, hostIDs: hostIDs))
  }
  if change.kind == .dissolve { return (groups, nil) }
  groups.append(ConsentGroupEntry(id: draft.groupID, name: change.name, hostIDs: change.hostIDs))
  return (groups, groups.count - 1)
}

struct ConsentGroupDraftErrors: Equatable {
  var name: String?
  var sites: String?
}

/// The console's `validateConsentGroupDraft`: only what can be checked without asking the route.
func validateConsentGroupDraft(_ current: [ConsentGroupRow], _ draft: ConsentGroupDraft) -> ConsentGroupDraftErrors {
  let change = describeConsentGroupDraft(current, draft)
  if change.kind == .dissolve { return ConsentGroupDraftErrors() }
  var errors = ConsentGroupDraftErrors()
  if change.name.isEmpty {
    errors.name = "Give the group a name. Signup forms show it."
  } else if change.name.count > consentGroupNameMax {
    errors.name = "Keep the name to \(consentGroupNameMax) characters or fewer."
  } else {
    let lower = change.name.lowercased()
    let clash = buildConsentGroupDeclaration(current, draft).groups.contains {
      $0.id != draft.groupID && $0.id != nil && $0.name.lowercased() == lower
    }
    if clash { errors.name = "Another consent group already has this name." }
  }
  if change.hostIDs.count < consentGroupMinSites {
    errors.sites = "Choose at least two sites."
  } else if change.hostIDs.count > consentGroupMaxSites {
    errors.sites = "A consent group can include at most \(consentGroupMaxSites) sites."
  } else if change.kind == .edit && !change.previousHostIDs.contains(where: change.hostIDs.contains) {
    errors.sites = "Keep at least one of this group’s sites, or create a new group for these sites instead."
  }
  return errors
}

// MARK: The route's refusals

struct ConsentGroupIssue: Equatable {
  let code: String
  let groupIndex: Int?
  let hostID: String?
}

let consentGroupIssueMessages: [String: String] = [
  "malformed": "This change couldn’t be read. Reload the page and try again.",
  "name-empty": "Give the group a name. Signup forms show it, so it can’t be blank.",
  "name-too-long": "Keep the name to \(consentGroupNameMax) characters or fewer.",
  "name-duplicate": "Another consent group already has this name.",
  "too-few-sites": "A consent group needs at least two sites.",
  "too-many-sites": "A consent group can include at most \(consentGroupMaxSites) sites.",
  "unknown-site": "One of these sites is no longer part of your organization.",
  "site-in-two-groups": "A site can be in only one consent group.",
  "unknown-group": "This consent group no longer exists. Close this and start again.",
  "group-replaced": "Every site in this group would be replaced. Create a new group for these sites instead.",
  "duplicate-group": "The same consent group appears twice. Reload the page and try again.",
  "no-change": "Nothing has changed yet.",
]

/// The console's `consentGroupIssueMessage`.
func consentGroupIssueMessage(_ issue: ConsentGroupIssue, siteName: ((String) -> String)? = nil) -> String {
  let site = issue.hostID.flatMap { id in siteName.map { $0(id) } } ?? ""
  if !site.isEmpty && issue.code == "unknown-site" { return "\(site) is no longer part of your organization." }
  if !site.isEmpty && issue.code == "site-in-two-groups" { return "\(site) can be in only one consent group." }
  return consentGroupIssueMessages[issue.code]
    ?? "This change can’t be made as it stands. Check the name and sites and try again."
}

/// The console's `ConsentGroupsFailure`.
enum ConsentGroupsFailure: Error, Equatable {
  case invalid(message: String, errors: [ConsentGroupIssue])
  case stale(message: String, current: JSONValue?)
  case inFlight(message: String, changeID: String?)
  case tookEffect(message: String)
  case locked(message: String)
  case refused(status: Int, message: String)

  var message: String {
    switch self {
    case .invalid(let message, _), .stale(let message, _), .inFlight(let message, _), .tookEffect(let message),
      .locked(let message), .refused(_, let message):
      return message
    }
  }
}

/// The console's `classifyConsentGroupsFailure`.
func classifyConsentGroupsFailure(status: Int, body: JSONValue?, action: String) -> ConsentGroupsFailure {
  let said = body?["error"]?.stringValue ?? ""
  switch status {
  case 400:
    let errors: [ConsentGroupIssue] = (body?["errors"]?.arrayValue ?? []).compactMap { issue in
      guard let code = issue["code"]?.stringValue else { return nil }
      return ConsentGroupIssue(code: code, groupIndex: issue["groupIndex"]?.numberValue.map { Int($0) }, hostID: issue["hostId"]?.stringValue)
    }
    return .invalid(
      message: errors.first.map { consentGroupIssueMessage($0) } ?? (said.isEmpty ? "This change can’t be made as it stands." : said),
      errors: errors)
  case 409:
    if action == "cancel" {
      return .tookEffect(message: "This change already took effect, so it can’t be stopped now. It will finish on its own.")
    }
    if case .object(let fields) = body, let current = fields["current"] {
      if case .object = current { return .stale(message: "Someone else changed consent groups while you were editing.", current: current) }
      return .stale(message: "Someone else changed consent groups while you were editing.", current: nil)
    }
    return .inFlight(message: "Finishing the last change. You can make another once it’s done.", changeID: body?["changeId"]?.stringValue)
  case 423:
    // `lockdownRefusalText` over the copy the server sends with a pause: its title, unless the message opens with it.
    let title = trimmed(body?["title"]?.stringValue ?? "").isEmpty ? "Temporarily unavailable" : trimmed(body?["title"]?.stringValue ?? "")
    let message =
      trimmed(body?["message"]?.stringValue ?? "").isEmpty
      ? "This is temporarily paused while we work on something. Nothing you have created is affected — please try again shortly."
      : trimmed(body?["message"]?.stringValue ?? "")
    return .locked(message: message.lowercased().hasPrefix(title.lowercased()) ? message : "\(title) — \(message)")
  case 401:
    return .refused(status: status, message: "Your session has ended. Sign in again to change consent groups.")
  case 403:
    return .refused(
      status: status,
      message: body?["reason"]?.stringValue == "email-unverified"
        ? "Verify your email address to change consent groups."
        : (said.isEmpty ? "You don’t have permission to change consent groups." : said))
  case 404:
    return .refused(status: status, message: said.isEmpty ? "This organization could not be found." : said)
  default:
    return .refused(status: status, message: said.isEmpty ? "Something went wrong. Try again in a moment." : said)
  }
}

// MARK: The review step

struct ConsentGroupReviewItem: Equatable, Identifiable {
  let id: String
  let text: String
  let warning: Bool
}

struct ConsentGroupReviewSection: Equatable, Identifiable {
  let id: String
  let heading: String?
  let items: [ConsentGroupReviewItem]
}

struct ConsentGroupReview: Equatable {
  let title: String
  let confirmLabel: String
  let sections: [ConsentGroupReviewSection]
}

/// `Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' })`.
func joinNames(_ names: [String]) -> String {
  switch names.count {
  case 0: return ""
  case 1: return names[0]
  case 2: return "\(names[0]) and \(names[1])"
  default: return names.dropLast().joined(separator: ", ") + ", and " + names[names.count - 1]
  }
}

private func countText(_ value: Int) -> String {
  let formatter = NumberFormatter()
  formatter.locale = Locale(identifier: "en_US")
  formatter.numberStyle = .decimal
  return formatter.string(from: NSNumber(value: value)) ?? "\(value)"
}

private func people(_ value: Int) -> String { "\(countText(value)) \(value == 1 ? "person" : "people")" }

let consentGroupEstimateText: [String: String] = [
  "instant": "This takes effect right away.",
  "under-a-minute": "This should take less than a minute.",
  "minutes": "This will take a few minutes.",
  "long": "This will take a while — longer for organizations with many contacts.",
]

private let captureSurfaceNames = ["form": "signup forms", "newsletter": "newsletter signups"]

private let foldedLineIDs: Set<String> = ["crm.combine", "crm.copy", "crm.figures", "crm.refusals", "crm.grants", "crm.visibility"]

private func participantLines(_ preview: JSONValue?) -> [JSONValue] {
  (preview?["participants"]?.arrayValue ?? []).flatMap { $0["lines"]?.arrayValue ?? [] }
}

private func lineCount(_ preview: JSONValue?, _ id: String) -> Int? {
  participantLines(preview).first { $0["id"]?.stringValue == id }?["count"]?.numberValue.map { Int($0) }
}

private func sumOf(_ entries: [JSONValue]?, _ value: (JSONValue) -> Double?) -> Int {
  Int((entries ?? []).reduce(0.0) { total, entry in
    let number = value(entry) ?? 0
    return total + (number.isFinite ? number : 0)
  })
}

private func confirmLabel(_ change: ConsentGroupDraftChange) -> String {
  if change.kind == .create { return "Create group" }
  if change.kind == .dissolve { return "Dissolve group" }
  let joining = change.added.count + change.movedIn.count
  let leaving = change.removed.count
  if change.renamed && joining == 0 && leaving == 0 { return "Rename group" }
  if !change.renamed && joining > 0 && leaving == 0 { return joining == 1 ? "Add site" : "Add sites" }
  if !change.renamed && leaving > 0 && joining == 0 { return leaving == 1 ? "Remove site" : "Remove sites" }
  return "Apply changes"
}

private func reviewTitle(_ change: ConsentGroupDraftChange) -> String {
  switch change.kind {
  case .create: return "Create “\(change.name)”"
  case .dissolve: return "Dissolve “\(change.name)”"
  case .edit: return "Change “\(change.previousName ?? change.name)”"
  }
}

private let longDate: DateFormatter = {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US")
  formatter.dateFormat = "MMMM d, yyyy"
  return formatter
}()

/// The console's `describeConsentGroupReview`: what the review step says before anything is written. `preview` is the
/// route's `preview` answer, nil while it is still being counted.
func describeConsentGroupReview(
  change: ConsentGroupDraftChange, preview: JSONValue?, siteName: (String) -> String, awaitsConfirmation: Bool
) -> ConsentGroupReview {
  func names(_ ids: [String]) -> String { joinNames(ids.map(siteName)) }
  let group = change.name
  let joining = change.added + change.movedIn.map(\.hostID)
  let joins = change.kind == .create || !joining.isEmpty
  let dissolving = change.kind == .dissolve
  let leaving = dissolving ? change.previousHostIDs : change.removed
  let crm = participantLines(preview).contains { ($0["id"]?.stringValue ?? "").hasPrefix("crm.") }

  var summary: [ConsentGroupReviewItem] = []
  var forms: [ConsentGroupReviewItem] = []
  var consent: [ConsentGroupReviewItem] = []
  var optOuts: [ConsentGroupReviewItem] = []
  var records: [ConsentGroupReviewItem] = []
  var other: [ConsentGroupReviewItem] = []
  func say(_ into: inout [ConsentGroupReviewItem], _ id: String, _ text: String, warning: Bool = false) {
    into.append(ConsentGroupReviewItem(id: id, text: text, warning: warning))
  }

  // What changes
  if change.kind == .create { say(&summary, "summary.create", "Create \(group) with \(names(change.hostIDs)).") }
  if change.tooFewSites {
    say(
      &summary, "summary.too-few",
      change.unselected.isEmpty
        ? "A consent group needs at least two sites, so this dissolves \(group)."
        : "A consent group needs at least two sites. Removing \(names(change.unselected)) dissolves \(group).",
      warning: true)
  } else if dissolving {
    say(&summary, "summary.dissolve", "Dissolve \(group).")
  }
  if change.renamed { say(&summary, "summary.rename", "Rename \(change.previousName ?? "") to \(group).") }
  if change.kind == .edit && !change.added.isEmpty { say(&summary, "summary.add", "Add \(names(change.added)) to \(group).") }
  for move in change.movedIn {
    say(&summary, "summary.move.\(move.hostID)", "Move \(siteName(move.hostID)) from \(move.fromName) to \(group).")
  }
  if change.kind == .edit && !change.removed.isEmpty { say(&summary, "summary.remove", "Remove \(names(change.removed)) from \(group).") }
  for donor in change.donors {
    if donor.absorbed {
      say(&summary, "summary.absorb.\(donor.groupID)", "\(donor.name) will be merged into \(group), so \(donor.name) stops existing.")
    } else if donor.dissolves {
      say(
        &summary, "summary.donor-dissolve.\(donor.groupID)",
        "Moving \(names(donor.losing)) dissolves \(donor.name), because a consent group needs at least two sites. \(names(donor.remaining)) will send on its own.",
        warning: true)
    }
  }

  // Signup forms
  if !dissolving {
    let found = (preview?["disclosures"]?.arrayValue ?? []).first { entry in
      guard let after = entry["after"]?.stringValue, !after.isEmpty else { return false }
      if let id = change.groupID, entry["groupId"]?.stringValue == id { return true }
      let hosts = (entry["hostIds"]?.arrayValue ?? []).compactMap(\.stringValue)
      return entry["hostIds"]?.arrayValue != nil && hosts.count == change.hostIDs.count && hosts.allSatisfy(change.hostIDs.contains)
    }?["after"]?.stringValue
    let disclosure = found ?? draftDisclosure(name: group, hostIDs: change.hostIDs)
    if let disclosure, joins || change.renamed || !change.removed.isEmpty {
      say(
        &forms, "forms.disclosure",
        change.kind == .create
          ? "Signup forms on these sites will say: “\(disclosure)”"
          : "Signup forms on \(group)’s sites will say: “\(disclosure)”")
    }
    if change.renamed {
      say(
        &forms, "forms.rename",
        "Signup forms and preference pages will show \(group) from now on. People who already signed up saw \(change.previousName ?? ""); their records keep it."
      )
    }
    let surfaces = (preview?["capturesDisclosing"]?.arrayValue ?? []).compactMap(\.stringValue)
      .map { captureSurfaceNames[$0] ?? $0 }.filter { !$0.isEmpty }
    if joins && !surfaces.isEmpty {
      say(
        &forms, "forms.surfaces",
        "Only \(joinNames(surfaces)) show this name for now. Anywhere else someone signs up, their consent is recorded for the one site they used."
      )
    }
  }
  if !leaving.isEmpty {
    say(
      &forms, "forms.leave",
      dissolving || leaving.count > 1
        ? "\(names(leaving)) will each send on their own again; their signup forms will stop naming \(group)."
        : "\(names(leaving)) will send on its own again; its signup forms will stop naming \(group).")
  }

  // Who may be emailed
  if change.kind == .create {
    say(
      &consent, "consent.forward",
      "People who signed up before now agreed to hear from one site. They are not shared; only people who sign up after this change, on a form that shows this name, are."
    )
  } else if joins {
    say(
      &consent, "consent.forward",
      "People who signed up before now keep what they agreed to: nobody who signed up on \(names(joining)) is shared with \(group)’s other sites, or the other way around. Only people who sign up after this change, on a form that shows this name, are."
    )
  }
  for donor in change.donors where !donor.absorbed {
    say(
      &consent, "consent.kept.\(donor.groupID)",
      "\(names(donor.losing)) can still email the people who signed up to \(donor.name) while \(donor.losing.count == 1 ? "it was" : "they were") part of it."
    )
  }
  if !leaving.isEmpty {
    let who = lineCount(preview, "crm.grants").map { "the \(people($0))" } ?? "the people"
    say(
      &consent, "consent.kept",
      dissolving || leaving.count > 1
        ? "Each site can still email \(who) who signed up to \(group) while it was part of it."
        : "\(names(leaving)) can still email \(who) who signed up to \(group) while it was part of it.")
  }

  // Refusals
  if joins {
    let inherited = sumOf(preview?["inherited"]?.arrayValue) { $0["refusals"]?.numberValue }
    let onRecord = preview != nil ? " (\(countText(inherited)) \(inherited == 1 ? "opt-out" : "opt-outs") on record)" : ""
    say(
      &optOuts, "opt-outs.inherit",
      "Anyone who unsubscribed from, opted out on, or declined email from any of these sites will stop getting marketing email from all of them\(onRecord)."
    )
    if awaitsConfirmation {
      say(&optOuts, "opt-outs.confirmation", "A confirmation one site is waiting for will hold the other sites’ email on that topic.")
    }
  }
  var separations: [(id: String, text: String)] = []
  if dissolving {
    separations.append(("opt-outs.dissolve", "Everyone who opted out on any of \(group)’s sites stays opted out on every one of them"))
  } else if change.removed.count == 1 {
    let site = siteName(change.removed[0])
    separations.append(
      ("opt-outs.leave", "Everyone who opted out on any of \(group)’s sites stays opted out on \(site), and everyone who opted out on \(site) stays opted out on \(group)’s other sites"))
  } else if change.removed.count > 1 {
    separations.append(
      ("opt-outs.leave", "Everyone who opted out on any of \(group)’s sites stays opted out on each site that leaves, and everyone who opted out on a site that leaves stays opted out on the rest"))
  }
  for donor in change.donors where !donor.absorbed {
    separations.append(
      ("opt-outs.donor.\(donor.groupID)",
       "Everyone who opted out on any of \(donor.name)’s sites stays opted out on \(names(donor.losing)), and everyone who opted out on \(names(donor.losing)) stays opted out on \(names(donor.remaining))"))
  }
  let carries = preview?["carries"]?.arrayValue
  let copied =
    sumOf(carries) { ($0["siteSuppressions"]?.numberValue ?? 0) + ($0["topicOptOuts"]?.numberValue ?? 0) + ($0["retainedRefusals"]?.numberValue ?? 0) }
    + (lineCount(preview, "crm.refusals") ?? 0)
  let paces = sumOf(carries) { $0["paces"]?.numberValue }
  let copiedNote =
    preview == nil
    ? ""
    : "\(countText(copied)) \(copied == 1 ? "opt-out" : "opt-outs") copied"
      + (paces > 0 ? ", and \(countText(paces)) email frequency \(paces == 1 ? "choice" : "choices") kept" : "")
  if separations.count == 1 {
    say(&optOuts, separations[0].id, "\(separations[0].text)\(copiedNote.isEmpty ? "" : " (\(copiedNote))").")
  } else if separations.count > 1 {
    for separation in separations { say(&optOuts, separation.id, "\(separation.text).") }
    if !copiedNote.isEmpty { say(&optOuts, "opt-outs.total", "In all: \(copiedNote).") }
  }
  let holds = sumOf(preview?["pendingHolds"]?.arrayValue) { $0["count"]?.numberValue }
  if holds > 0 && (!leaving.isEmpty || !change.donors.isEmpty) {
    say(
      &optOuts, "opt-outs.pending",
      leaving.count == 1 && !dissolving && change.donors.isEmpty
        ? "\(people(holds)) waiting to confirm on \(names(leaving)) will no longer hold \(group)’s email, and vice versa."
        : "\(people(holds)) waiting to confirm on one of these sites will no longer hold the email of the sites it separates from.")
  }

  // CRM records
  if crm && joins {
    let combined = lineCount(preview, "crm.combine")
    let keeper = change.kind == .create ? "the record from the site that met the person first" : "\(group)’s record"
    say(
      &records, "records.combine",
      "The CRM records these sites keep about the same person will be combined into one record, visible to everyone who works on any of these sites. Where two records disagree about one value, such as the owner or stage, \(keeper) is kept."
        + (combined.map { " This combines records for \(people($0))." } ?? ""))
  }
  if crm && !leaving.isEmpty {
    let met = lineCount(preview, "crm.copy").map { "the \(people($0))" } ?? "the people"
    say(
      &records, "records.copy",
      dissolving || leaving.count > 1
        ? "Each site keeps a copy of the CRM record for \(met) it met itself."
        : "\(names(leaving)) keeps a copy of the CRM record for \(met) it met itself. \(group) keeps its records, including order totals for people who also bought elsewhere."
    )
    if let seen = lineCount(preview, "crm.visibility"), seen > 0 {
      say(
        &records, "records.visibility",
        dissolving || leaving.count > 1
          ? "Each site will still see the \(people(seen)) it met only through \(group)’s other sites, without their CRM details."
          : "\(names(leaving)) will still see \(people(seen)) it met only through \(group)’s other sites, without their CRM details.")
    }
  }
  if crm && dissolving {
    let figures = lineCount(preview, "crm.figures")
    if figures == nil || figures! > 0 {
      say(
        &records, "records.figures",
        figures.map { "Order totals for \(people($0)) who bought on more than one of these sites can’t be split and will be removed." }
          ?? "Order totals for people who bought on more than one of these sites can’t be split and will be removed.",
        warning: true)
    }
  }
  if joins {
    let partial = Int(preview?["partialAccessMembers"]?.numberValue ?? 0)
    if partial > 0 {
      say(
        &records, "records.partial-access",
        "\(countText(partial)) team \(partial == 1 ? "member" : "members") can open only some of these sites. They’ll keep seeing only those sites’ records."
      )
    }
    if let forward = preview?["forwardPolicyWarning"], case .object = forward {
      let hostIDs = forward["hostIds"]?.arrayValue.map { $0.compactMap(\.stringValue) } ?? joining
      let before = forward["enforceFromMs"]?.numberValue.map { " before \(longDate.string(from: Date(timeIntervalSince1970: $0 / 1000)))" } ?? ""
      say(
        &records, "records.forward",
        "\(names(hostIDs.isEmpty ? change.hostIDs : hostIDs)) will be able to email people these sites captured\(before) without a recorded opt-in.",
        warning: true)
    }
  }

  // Anything else the plugins reported, as they wrote it
  for line in participantLines(preview) {
    guard let id = line["id"]?.stringValue, !foldedLineIDs.contains(id), let text = line["text"]?.stringValue, !text.isEmpty else { continue }
    say(&other, "line.\(id)", text, warning: line["severity"]?.stringValue == "warning")
  }
  if (preview?["participants"]?.arrayValue ?? []).contains(where: { $0["lines"] == .null }) {
    say(
      &other, "line.unanswered",
      "Part of this change couldn’t be counted ahead of time. It still runs, and nobody who opted out starts getting email.")
  }
  let discarded = (preview?["discarded"]?.arrayValue ?? []).compactMap(\.stringValue).filter { !$0.isEmpty }
  if !discarded.isEmpty {
    let one = discarded.count == 1
    say(
      &other, "discarded",
      "\(one ? "One saved consent group" : "\(countText(discarded.count)) saved consent groups") can’t be used — no name, too few or too many sites, or a site another group also claims — so nothing honors \(one ? "it" : "them") today. This change removes \(one ? "it" : "them"): \(joinNames(discarded))."
    )
  }

  // How long
  var timing: [ConsentGroupReviewItem] = []
  if let estimate = preview?["estimate"]?.stringValue, let text = consentGroupEstimateText[estimate] {
    say(&timing, "timing.estimate", text)
  }
  say(&timing, "timing.leave", "You can leave this page; it finishes on its own.")

  return ConsentGroupReview(
    title: reviewTitle(change), confirmLabel: confirmLabel(change),
    sections: [
      ConsentGroupReviewSection(id: "summary", heading: nil, items: summary),
      ConsentGroupReviewSection(id: "forms", heading: "Signup forms", items: forms),
      ConsentGroupReviewSection(id: "consent", heading: "Who can be emailed", items: consent),
      ConsentGroupReviewSection(id: "opt-outs", heading: "Opt-outs", items: optOuts),
      ConsentGroupReviewSection(id: "records", heading: "CRM records and access", items: records),
      ConsentGroupReviewSection(id: "other", heading: "Also", items: other),
      ConsentGroupReviewSection(id: "timing", heading: nil, items: timing),
    ].filter { !$0.items.isEmpty })
}

// MARK: The change in flight

/// The console's `CONSENT_GROUP_PHASE_TEXT`.
let consentGroupPhaseText: [String: (title: String, body: String)] = [
  "carry": (
    "Copying opt-outs — nothing has changed yet",
    "Opt-outs are being copied onto every site that will stop sharing them, so nobody who opted out can be emailed after the change. Until this finishes, your consent groups work exactly as they did."
  ),
  "rehome": (
    "In effect — combining CRM records",
    "Every send already follows your new consent groups. The CRM records these sites keep are being combined or copied, so some may show under their old group for a little while."
  ),
  "sweep": ("Finishing up", "A last pass for anything written while the change ran. You can make another change once this finishes."),
]

/// The console's `CONSENT_GROUP_CONTINUE_GAP_MS` and `CONSENT_GROUP_SWEEP_DELAY_MS`.
let consentGroupContinueGapMs = 3_000.0
let consentGroupSweepDelayMs = 6 * 60_000.0

/// The console's `readConsentGroupChangeJob`: what the progress banner needs from the change's job document.
struct ConsentGroupJobView: Equatable {
  var phase: String?
  var leaseUntilMs: Double?
  var stalled = false
  var lastError: String?
  var failures = 0
  var finished = false

  init(_ data: [String: Any]?) {
    let job = data ?? [:]
    phase = job["phase"] as? String
    leaseUntilMs = ((job["lease"] as? [String: Any])?["untilMs"] as? NSNumber)?.doubleValue
    stalled = job["stalled"] as? Bool == true
    if let error = job["lastError"] as? String {
      lastError = error
    } else if let error = (job["lastError"] as? [String: Any])?["message"] as? String {
      lastError = error
    }
    failures = (job["failures"] as? NSNumber)?.intValue ?? 0
    finished =
      job["done"] as? Bool == true || job["finishedAtMs"] is NSNumber || job["canceledAtMs"] is NSNumber
      || phase == "done" || phase == "canceled"
  }
}

/// When the next `continue` may go, as the console schedules it: a gap after the last call, past another runner's
/// lease, and in the sweep phase not before the sweep delay has run out.
func nextConsentGroupContinue(nowMs: Double, lastCallMs: Double, leaseUntilMs: Double?, phase: String, declaredAtMs: Double?) -> Double {
  var at = max(nowMs, lastCallMs + consentGroupContinueGapMs)
  if let lease = leaseUntilMs, lease > nowMs { at = max(at, lease + 1_000) }
  if phase == "sweep", let declared = declaredAtMs, declared > 0 { at = max(at, declared + consentGroupSweepDelayMs) }
  return at
}
