// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

/*
 * AN AUDIENCE'S FILTERS, natively (AGL-4305; the Kotlin plugin's `AudienceFilters.kt`): every control of the
 * console's `DynamicListRuleFields`, with its labels and helper words, reading its choices from the collections the
 * console's hooks read, and the sentences that read the rule back above them. The draft is text, as the console's is;
 * `audienceDraftToRule` is the one place it becomes the stored rule.
 */

/// One choice a filter offers: the stored id and how it reads.
struct AudienceChoice: Identifiable, Hashable {
  let id: String
  let label: String
}

/// A custom contact field the condition rows filter on (`useOrgContactFields`).
struct AudienceFieldChoice: Identifiable, Hashable {
  let key: String
  let label: String
  let type: String
  let options: [String]
  let currency: String?
  var id: String { key }
}

/// The choices the filters offer, read as the console's form reads them, once the form is on screen.
@MainActor
@Observable
final class AudienceFilterChoices {
  var segments: [AudienceChoice] = []
  var views: [AudienceChoice] = []
  var lists: [AudienceChoice] = []
  var campaigns: [AudienceChoice] = []
  var campaignsReady = false
  var team: [AudienceChoice] = []
  var teamError: String?
  var fields: [AudienceFieldChoice] = []
  var fieldsReady = false
  var companyHits: [AudienceChoice] = []
  var companyNames: [String: String] = [:]
  var searching = false

  func load(_ context: NativePluginContext, orgID: String, hostID: String) async {
    let firestore = context.firestore
    func named(_ docs: [FirestoreDocument]) -> [AudienceChoice] {
      docs.map { AudienceChoice(id: $0.id, label: $0.string("name").flatMap { $0.isEmpty ? nil : $0 } ?? $0.id) }
    }
    // `useOrgContactSegments`, `useOrgLists`: fifty, by name.
    segments = named((try? await firestore.readOnce(FirestoreQuery(["orgs", orgID, "contactSegments"], order: [.init("name")], limit: 50))) ?? [])
    lists = named((try? await firestore.readOnce(FirestoreQuery(["orgs", orgID, "lists"], order: [.init("name")], limit: 50))) ?? [])
    // `useOrgCrmViews`: the Contacts views this reader may list whose every filter an audience can carry.
    let viewDocs =
      (try? await firestore.readOnce(
        FirestoreQuery(["orgs", orgID, "crmViews"], equals: [("section", "contacts")], order: [.init("name")], limit: 50))) ?? []
    views = viewDocs.filter { doc in
      let name = doc.string("name") ?? ""
      let listed = doc.bool("shared") == true || (!context.uid.isEmpty && doc.string("ownerUid") == context.uid)
      return !name.isEmpty && listed && audienceViewIsOffered(doc.data["filters"])
    }
    .map { AudienceChoice(id: $0.id, label: $0.string("name") ?? $0.id) }
    // `useSiteContainerOptions('campaign', hostId)`: the org's campaigns placed on this site, live ones, A to Z.
    let campaignDocs =
      (try? await firestore.readOnce(
        FirestoreQuery(
          ["orgs", orgID, "emailCampaigns"],
          filters: [
            ListQueryConstraint(path: "visibleTo", op: .arrayContainsAny, value: [OrgAccess.orgScopeToken, OrgAccess.hostScopeToken(hostID)])
          ], order: [.init("__name__")], limit: 51))) ?? []
    campaigns = campaignDocs.prefix(50).filter { $0.data["deletedAt"] == nil || $0.data["deletedAt"] is NSNull }
      .map { AudienceChoice(id: $0.id, label: $0.string("name") ?? $0.id) }
      .sorted { $0.label.localizedCompare($1.label) == .orderedAscending }
    campaignsReady = true
    // `useOrgContactFields`: live definitions, in their order.
    let fieldDocs = (try? await firestore.readOnce(FirestoreQuery(["orgs", orgID, "contactFields"], limit: 50))) ?? []
    fields = fieldDocs.filter { $0.data["retiredAt"] == nil || $0.data["retiredAt"] is NSNull }
      .compactMap { doc -> (Double, AudienceFieldChoice)? in
        guard let key = doc.string("key") else { return nil }
        let label = doc.string("label").flatMap { $0.isEmpty ? nil : $0 } ?? key
        return (
          doc.double("order") ?? 0,
          AudienceFieldChoice(
            key: key, label: label, type: doc.string("type") ?? "text", options: doc.data["options"] as? [String] ?? [],
            currency: doc.string("currency"))
        )
      }
      .enumerated().sorted { $0.element.0 == $1.element.0 ? $0.offset < $1.offset : $0.element.0 < $1.element.0 }.map(\.element.1)
    fieldsReady = true
    // `useOrgMemberOptions`: the team through the members route, so an owner can be any member.
    do {
      let answer = try await context.api.request("/api/orgs/members", query: [("orgId", orgID)])
      team = (answer?["members"]?.arrayValue ?? []).compactMap { member -> AudienceChoice? in
        guard let uid = member["$id"]?.stringValue else { return nil }
        let label = [member["displayName"]?.stringValue, member["email"]?.stringValue].compactMap { $0 }.first { !$0.isEmpty } ?? uid
        return AudienceChoice(id: uid, label: label)
      }
      .sorted { $0.label.localizedCompare($1.label) == .orderedAscending }
    } catch {
      teamError = (error as? LocalizedError)?.errorDescription ?? "The team could not be read."
    }
  }

  /// `useOrgCompanyOptions`: one screen of prefix matches on the typed name; nothing is read until something is typed.
  func searchCompanies(_ context: NativePluginContext, orgID: String, _ search: String) async {
    let key = nameSearchKey(search)
    guard !key.isEmpty else {
      companyHits = []
      return
    }
    searching = true
    defer { searching = false }
    let docs =
      (try? await context.firestore.readOnce(
        FirestoreQuery(
          ["orgs", orgID, "companies"],
          filters: [
            ListQueryConstraint(path: "nameLower", op: .greaterThanOrEqual, value: key),
            ListQueryConstraint(path: "nameLower", op: .lessThanOrEqual, value: key + "\u{f8ff}"),
          ], order: [.init("nameLower")], limit: 20))) ?? []
    companyHits = docs.map { AudienceChoice(id: $0.id, label: $0.string("name") ?? $0.id) }
    for hit in companyHits { companyNames[hit.id] = hit.label }
  }

  /// The names of companies a rule already names, so a chip reads "Acme" months later.
  func resolveCompanies(_ context: NativePluginContext, orgID: String, _ ids: [String]) async {
    for id in ids.filter({ companyNames[$0] == nil }).prefix(30) {
      let doc = try? await context.firestore.readOnce(["orgs", orgID, "companies", id])
      companyNames[id] = doc?.string("name") ?? id
    }
  }
}

/// Every control of the console's audience rule, in its sections and words.
struct AudienceFilterSections: View {
  let context: NativePluginContext
  let orgID: String
  /// The site whose people the filters read; its campaigns are the ones offered.
  let hostID: String
  /// The audience being edited, kept out of its own list pickers: a rule naming its own list would oscillate.
  let listID: String
  @Binding var draft: AudienceRuleDraft
  @State private var choices = AudienceFilterChoices()
  @State private var companySearch = ""

  private var names: AudienceRuleNames {
    func map(_ rows: [AudienceChoice]) -> [String: String] { Dictionary(rows.map { ($0.id, $0.label) }, uniquingKeysWith: { a, _ in a }) }
    return AudienceRuleNames(
      lists: map(choices.lists), segments: map(choices.segments), views: map(choices.views), campaigns: map(choices.campaigns),
      members: map(choices.team), companies: choices.companyNames,
      fields: Dictionary(choices.fields.map { ($0.key, $0.label) }, uniquingKeysWith: { a, _ in a }))
  }

  /// The stored ids a picker's options no longer list stay offered as themselves, so saving keeps them.
  private func options(_ rows: [AudienceChoice], keeping stored: [String]) -> [FieldOption] {
    let known = Set(rows.map(\.id))
    return stored.filter { !known.contains($0) }.map { FieldOption($0, $0) } + rows.map { FieldOption($0.id, $0.label) }
  }

  private func joined(_ path: WritableKeyPath<AudienceRuleDraft, [String]>) -> Binding<String> {
    Binding(
      get: { draft[keyPath: path].joined(separator: ",") },
      set: { draft[keyPath: path] = $0.split(separator: ",").map(String.init).filter { !$0.isEmpty } })
  }

  private func text(_ path: WritableKeyPath<AudienceRuleDraft, String>) -> Binding<String> {
    Binding(get: { draft[keyPath: path] }, set: { draft[keyPath: path] = $0 })
  }

  private func number(_ key: String, _ label: String, _ path: WritableKeyPath<AudienceRuleDraft, String>, help: String? = nil) -> some View {
    FieldEditor(spec: FieldSpec(key, label, kind: .number, help: help), value: text(path))
  }

  private func placeholder(_ key: String, _ label: String, _ prompt: String, _ path: WritableKeyPath<AudienceRuleDraft, String>, help: String? = nil)
    -> some View
  {
    VStack(alignment: .leading, spacing: 4) {
      TextField(label, text: text(path), prompt: Text(prompt)).autocorrectionDisabled().aglynFieldLabel(label, value: draft[keyPath: path], prompt: prompt)
      if let help { Text(help).font(AglynFont.caption).foregroundStyle(.secondary) }
    }
    .accessibilityIdentifier("field-\(key)")
  }

  var body: some View {
    Group {
      Section {
        ForEach(Array(describeAudienceRule(audienceDraftToRule(draft), names: names).enumerated()), id: \.offset) { Text($0.element) }
      } header: {
        Text("This audience")
      }
      .accessibilityIdentifier("audience-summary")
      Section {
        FieldEditor(
          spec: FieldSpec("sources", "People from", kind: .multiSelect, options: audienceSources.map { FieldOption($0, audienceSourceLabels[$0] ?? $0) }),
          value: joined(\.sources))
        Picker("Match", selection: $draft.match) {
          ForEach(AudienceMatch.allCases, id: \.self) { Text($0.label).tag($0) }
        }
        .accessibilityIdentifier("field-match")
        Text("A saved segment always applies").font(AglynFont.caption).foregroundStyle(.secondary)
        FieldEditor(spec: FieldSpec("createdAfter", "Created after", kind: .date), value: text(\.createdAfter))
        FieldEditor(spec: FieldSpec("createdBefore", "Created before", kind: .date), value: text(\.createdBefore))
        placeholder("formNames", "Submitted form", "Contact us", \.formNames, help: "Form submissions only")
        FieldEditor(
          spec: FieldSpec(
            "campaignIds", "In campaign", kind: .multiSelect, options: options(choices.campaigns, keeping: draft.campaignIDs),
            help:
              "Contacts and form submissions filed under any campaign picked. Being in a campaign is not consent to be emailed."),
          value: joined(\.campaignIDs))
        if choices.campaignsReady && choices.campaigns.isEmpty {
          Text("This site has no campaigns yet. Create one from Marketing to build an audience from it.")
            .font(AglynFont.caption).foregroundStyle(.secondary)
        }
      }
      contactsSection
      customSection
      Section("Purchase history") {
        number("ordersCountAtLeast", "Orders at least", \.ordersCountAtLeast)
        number("ltvAtLeast", "Spent at least", \.ltvAtLeast, help: "Lifetime, in your store's currency")
        number("lastPurchaseWithinDays", "Bought within (days)", \.lastPurchaseWithinDays)
        number("noPurchaseForDays", "Nothing bought for (days)", \.noPurchaseForDays, help: "Lapsed customers — never bought is not lapsed")
      }
      Section {
        number("openedWithinDays", "Opened within (days)", \.openedWithinDays)
        number("clickedWithinDays", "Clicked within (days)", \.clickedWithinDays)
        number("notOpenedForDays", "Nothing opened for (days)", \.notOpenedForDays, help: "Never opened counts")
        number("notClickedForDays", "Nothing clicked for (days)", \.notClickedForDays, help: "Never clicked counts")
      } header: {
        Text("Email engagement")
      } footer: {
        Text(
          "Opens and clicks across every email this workspace has sent the person. Clicks are the stronger signal: mail apps that preload images record an open the reader never made."
        )
      }
      Section("Other audiences") {
        let lists = choices.lists.filter { $0.id != listID }
        FieldEditor(
          spec: FieldSpec(
            "inListIds", "Already on", kind: .multiSelect, options: options(lists, keeping: draft.inListIDs),
            help: "Members of every audience picked"),
          value: joined(\.inListIDs))
        FieldEditor(
          spec: FieldSpec(
            "notInListIds", "Not on", kind: .multiSelect, options: options(lists, keeping: draft.notInListIDs),
            help: "Excludes members of any audience picked"),
          value: joined(\.notInListIDs))
      }
    }
    .task(id: hostID) {
      await choices.load(context, orgID: orgID, hostID: hostID)
      await choices.resolveCompanies(context, orgID: orgID, draft.companyIDs)
    }
    .task(id: companySearch) { await choices.searchCompanies(context, orgID: orgID, companySearch) }
  }

  private var contactsSection: some View {
    Section {
      if !draft.sources.contains("contacts") {
        Text(
          "These apply only to people drawn from Contacts. The rule does not draw from Contacts, so they select nobody on their own — the other sources are matched without them."
        )
        .font(AglynFont.caption).foregroundStyle(.secondary)
      }
      FieldEditor(
        spec: FieldSpec(
          "segmentId", "Saved segment", kind: .select, options: options(choices.segments, keeping: [draft.segmentID].filter { !$0.isEmpty }),
          help: "Reuses that segment's tags and sources"),
        value: text(\.segmentID))
      FieldEditor(
        spec: FieldSpec(
          "viewId", "Saved view", kind: .select, options: options(choices.views, keeping: [draft.viewID].filter { !$0.isEmpty }),
          help: "Reuses that Contacts view's filters"),
        value: text(\.viewID))
      placeholder("tags", "Tagged", "vip, wholesale", \.tags)
      FieldEditor(
        spec: FieldSpec(
          "captureSources", "Captured by", kind: .multiSelect,
          options: options(audienceCaptureSourceOptions().map { AudienceChoice(id: $0.value, label: $0.label) }, keeping: draft.captureSources),
          help: "How the contact reached you"),
        value: joined(\.captureSources))
      FieldEditor(
        spec: FieldSpec(
          "ownerUids", "Owned by", kind: .multiSelect, options: options(choices.team, keeping: draft.ownerUIDs),
          help: choices.teamError ?? "Any of these team members. Unowned contacts are left out."),
        value: joined(\.ownerUIDs))
      FieldEditor(
        spec: FieldSpec(
          "lifecycleStages", "Lifecycle stage", kind: .multiSelect,
          options: ContractValues.shared.nativeContactLifecycleStages.map { FieldOption($0, audienceStageLabel($0)) }, help: "Any of these stages"),
        value: joined(\.lifecycleStages))
      companies
      number(
        "engagedWithinDays", "Engaged with a campaign within (days)", \.engagedWithinDays,
        help: "Opened or clicked one of your campaigns. Never engaged is left out.")
    } header: {
      Text("Contacts")
    }
  }

  /// "At company": a search, not a list, with the chosen companies as removable rows.
  private var companies: some View {
    VStack(alignment: .leading, spacing: 4) {
      TextField("At company", text: $companySearch, prompt: Text("At company")).autocorrectionDisabled()
        .aglynFieldLabel("At company", value: companySearch)
        .accessibilityIdentifier("field-companyIds")
      ForEach(draft.companyIDs, id: \.self) { id in
        HStack {
          Label(choices.companyNames[id] ?? id, systemImage: "building.2")
          Spacer()
          Button("Remove", systemImage: "xmark.circle.fill") { draft.companyIDs.removeAll { $0 == id } }
            .labelStyle(.iconOnly).buttonStyle(.borderless)
        }
      }
      if !companySearch.isEmpty {
        let hits = choices.companyHits.filter { !draft.companyIDs.contains($0.id) }
        if hits.isEmpty && !choices.searching {
          Text("No company by that name").font(AglynFont.caption).foregroundStyle(.secondary)
        }
        ForEach(hits) { hit in
          Button(hit.label) {
            draft.companyIDs.append(hit.id)
            companySearch = ""
          }
          .buttonStyle(.borderless)
        }
      } else if draft.companyIDs.isEmpty {
        Text("Type to search companies").font(AglynFont.caption).foregroundStyle(.secondary)
      }
      Text("Any of these companies").font(AglynFont.caption).foregroundStyle(.secondary)
    }
  }

  /// The field options a row offers: the org's definitions, and any key a stored clause names that none does.
  private var fieldOptions: [AudienceChoice] {
    let known = Set(choices.fields.map(\.key))
    var extra: [AudienceChoice] = []
    for clause in draft.custom where !known.contains(clause.key) && !extra.contains(where: { $0.id == clause.key }) {
      extra.append(AudienceChoice(id: clause.key, label: clause.key))
    }
    return extra + choices.fields.map { AudienceChoice(id: $0.key, label: $0.label) }
  }

  private var customSection: some View {
    Section {
      ForEach(draft.custom.indices, id: \.self) { index in
        AudienceClauseRow(
          clause: Binding(
            get: { index < draft.custom.count ? draft.custom[index] : AudienceCustomClause(key: "", op: "eq") },
            set: { next in
              guard index < draft.custom.count else { return }
              var clause = next
              // A presence test carries no value; a changed field clears it.
              if !audienceValuedOps.contains(clause.op) { clause.value = nil }
              draft.custom[index] = clause
            }),
          fields: fieldOptions, definition: index < draft.custom.count ? choices.fields.first { $0.key == draft.custom[index].key } : nil,
          remove: { draft.custom.remove(at: index) })
      }
      Button("Add a field condition") {
        guard let first = fieldOptions.first else { return }
        draft.custom.append(AudienceCustomClause(key: first.id, op: "eq", value: .text("")))
      }
      .disabled(fieldOptions.isEmpty)
      .accessibilityIdentifier("audience-add-condition")
      if choices.fieldsReady && choices.fields.isEmpty {
        Text("This workspace has no custom contact fields yet. Define them under CRM → Fields to filter on them here.")
          .font(AglynFont.caption).foregroundStyle(.secondary)
      }
    }
  }
}

/// One field condition: the field, how it compares, and the value, typed by the field's definition.
private struct AudienceClauseRow: View {
  @Binding var clause: AudienceCustomClause
  let fields: [AudienceChoice]
  let definition: AudienceFieldChoice?
  let remove: () -> Void
  @State private var typedAmount: String?

  private var valueText: Binding<String> {
    Binding(get: { clause.value?.text ?? "" }, set: { clause.value = .text($0) })
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Picker("Field", selection: Binding(get: { clause.key }, set: { clause = AudienceCustomClause(key: $0, op: clause.op, value: .text("")) })) {
        ForEach(fields) { Text($0.label).tag($0.id) }
      }
      Picker("Condition", selection: $clause.op) {
        ForEach(audienceCustomOps, id: \.self) { Text(audienceCustomOpLabels[$0] ?? $0).tag($0) }
      }
      if audienceValuedOps.contains(clause.op) { value }
      Button("Remove", role: .destructive, action: remove).buttonStyle(.borderless)
    }
    .accessibilityIdentifier("audience-condition")
  }

  @ViewBuilder
  private var value: some View {
    switch definition?.type {
    case "select":
      Picker("Value", selection: valueText) {
        Text("Choose").tag("")
        ForEach(definition?.options ?? [], id: \.self) { Text($0).tag($0) }
      }
    case "checkbox":
      Picker(
        "Value",
        selection: Binding(
          get: { clause.value == .bool(true) ? "true" : clause.value == .bool(false) ? "false" : "" },
          set: { clause.value = $0.isEmpty ? nil : .bool($0 == "true") })
      ) {
        Text("Choose").tag("")
        Text("Checked").tag("true")
        Text("Not checked").tag("false")
      }
    case "currency":
      // Typed in major units and stored as the minor units its values are, so the matcher compares like with like.
      let currency = customFieldCurrency(definition?.currency)
      let stored: String = {
        if case .number(let minor) = clause.value { return audienceNumberText(currencyMinorToMajor(minor, currency)) }
        return clause.value?.text ?? ""
      }()
      TextField(
        "Value (\(currency.uppercased()))",
        text: Binding(
          get: {
            guard let typedAmount else { return stored }
            let minor = parseCurrencyInput(typedAmount, currency).map(Double.init)
            if case .number(let held) = clause.value, minor == held { return typedAmount }
            return stored
          },
          set: { text in
            typedAmount = text
            clause.value = parseCurrencyInput(text, currency).map { .number(Double($0)) } ?? .text(text)
          })
      )
      #if os(iOS)
        .keyboardType(.decimalPad)
      #endif
    case "number":
      // A number field stores a number; half-typed text stays text until it parses.
      TextField(
        "Value",
        text: Binding(
          get: { clause.value?.text ?? "" },
          set: { text in
            let parsed = Double(text.trimmingCharacters(in: .whitespaces))
            clause.value = !text.trimmingCharacters(in: .whitespaces).isEmpty && parsed?.isFinite == true ? .number(parsed!) : .text(text)
          })
      )
      #if os(iOS)
        .keyboardType(.decimalPad)
      #endif
    case "date":
      FieldEditor(spec: FieldSpec("value", "Value", kind: .date), value: valueText)
    default:
      TextField("Value", text: valueText).autocorrectionDisabled()
    }
  }
}

// MARK: The audience page's rule

extension EmailActions {
  /// `email/list-rule-preview`: who the filters select, as a batch one add can carry, with its consent readout. Writes
  /// nothing.
  func findPeople(listID: String, rule: AudienceRule, hostID enrollHostID: String) async throws -> FoundPeople {
    FoundPeople(
      try await context.api.request(
        "/api/email/list-rule-preview", method: .post, body: jsonBody(["hostId": enrollHostID, "listId": listID, "rule": rule])))
  }

  /// `email/list-members-add` for the people a search found, with the operator's one attestation over the batch.
  func addFoundPeople(listID: String, emails: [String], attest: Bool, hostID enrollHostID: String) async throws -> JSONValue? {
    try await context.api.request(
      listMembersAddRoute, method: .post,
      body: jsonBody(["hostId": enrollHostID, "listId": listID, "emails": emails, "attestConsent": attest]))
  }
}

/// The rule's part of an audience's page (`ListDetailCard` with `ListMembersPanel`'s find control): how membership is
/// decided, a live list's filters in sentences, the site the page is worked as on the workspace's page, and on a fixed
/// list with filters, finding the people they select and adding them through the same consent gate as typed addresses.
struct AudienceRulePanel: View {
  let context: NativePluginContext
  let actions: EmailActions
  let listID: String
  let document: FirestoreDocument
  /// Told when people were added, so the page can say so.
  let onAdded: (String) -> Void
  @State private var chosenHostID = ""
  @State private var found: FoundPeople?
  @State private var attested = false
  @State private var busy = false
  @State private var problem: (String, AglynTone)?
  @State private var notAdded: [String] = []

  private var dynamic: Bool { document.string("kind") == "dynamic" }
  private var rule: AudienceRule { normalizeAudienceRule(document.data["rule"]) }
  private var hasFilters: Bool { !((rule["sources"] as? [String]) ?? []).isEmpty }
  /// Under a site, that site; on the workspace's page, the reader's choice, else the site the filters draw from, else the
  /// only site.
  private var enrollHostID: String {
    if let hostID = context.hostID { return hostID }
    if !chosenHostID.isEmpty { return chosenHostID }
    let listHostID = document.string("hostId") ?? ""
    if context.sites.contains(where: { $0.id == listHostID }) { return listHostID }
    return context.sites.count == 1 ? context.sites[0].id : ""
  }
  /// The routes ask the site's "Add people to marketing lists" and the workspace's "Manage data".
  private var refusal: String? {
    if !context.can("email.lists") { return context.refusal("email.lists") }
    if !context.canInWorkspace("data.manage") { return context.refusal("data.manage") }
    return nil
  }

  var body: some View {
    VStack(alignment: .leading, spacing: AglynSpace.one) {
      Text(dynamic ? ruleChip : "Fixed membership").font(AglynFont.caption).foregroundStyle(.secondary)
        .accessibilityIdentifier("audience-membership")
      // A live list's filters are stated here: they answer "why is this person not in the audience".
      if dynamic && hasFilters {
        ForEach(Array(describeAudienceRule(rule).enumerated()), id: \.offset) {
          Text($0.element).font(AglynFont.body).foregroundStyle(.secondary)
        }
      }
      if context.hostID == nil {
        Picker("Enroll as", selection: Binding(get: { enrollHostID }, set: { chosenHostID = $0 })) {
          Text("Choose a site").tag("")
          ForEach(context.sites) { Text($0.name.isEmpty ? ($0.subdomain.isEmpty ? $0.id : $0.subdomain) : $0.name).tag($0.id) }
        }
        .accessibilityIdentifier("audience-enroll-as")
        Text("People you add are enrolled as this site, and the Consent column reads what they agreed to with it.")
          .font(AglynFont.caption).foregroundStyle(.secondary)
        if enrollHostID.isEmpty {
          Text(
            "Choose the site to work this audience as. Whether someone may be emailed depends on what they agreed to with a site, so the members and their consent are read for one site at a time."
          )
          .font(AglynFont.body).foregroundStyle(.secondary)
        }
      }
      // Offered only on a FIXED list: a live list's membership is the sweep's to decide.
      if !dynamic && hasFilters && !enrollHostID.isEmpty { findPeople }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .onChange(of: enrollHostID) { _, _ in reset() }
  }

  private var ruleChip: String {
    guard let ms = epochMillis(document.data["lastEvaluatedAt"]) else { return "Rule · not yet evaluated" }
    return "Rule · \(Date(timeIntervalSince1970: Double(ms) / 1000).formatted(date: .numeric, time: .standard))"
  }

  private func reset() {
    found = nil
    attested = false
    notAdded = []
  }

  private var findPeople: some View {
    VStack(alignment: .leading, spacing: AglynSpace.one) {
      Text("FIND PEOPLE").font(AglynFont.caption).foregroundStyle(.secondary)
      ForEach(Array(describeAudienceRule(rule).enumerated()), id: \.offset) { Text($0.element).font(AglynFont.body) }
      if let refusal { AglynNotice(refusal, tone: .info) }
      if let problem { AglynNotice(problem.0, tone: problem.1) { self.problem = nil } }
      Button(busy && found == nil ? "Searching…" : "Find matching people") { Task { await find() } }
        .buttonStyle(.bordered).disabled(busy || refusal != nil)
        .accessibilityIdentifier("audience-find")
      if let found {
        AglynNotice(foundPeopleText(found), tone: found.matched > 0 ? .info : .warning)
        // The count, in front of the operator, BEFORE the attestation control exists.
        if !foundConsentText(found).isEmpty {
          AglynNotice(foundConsentText(found), tone: found.enrollable > 0 ? .info : .warning)
        }
        ForEach(found.refusals, id: \.self) { Text($0).font(AglynFont.caption).foregroundStyle(.secondary) }
        if found.needAttestation > 0 {
          Toggle(isOn: $attested) { Text(attestationText(found.needAttestation)).font(AglynFont.body) }
            .accessibilityIdentifier("audience-attest")
        }
        if found.enrollable > 0 {
          Button(busy ? "Adding…" : "Add \(found.enrollable)") { Task { await add(found) } }
            .buttonStyle(.borderedProminent)
            .disabled(busy || refusal != nil || (found.needAttestation > 0 && !attested))
            .accessibilityIdentifier("audience-add-found")
        }
      }
      ForEach(notAdded, id: \.self) { Text($0).font(AglynFont.caption).foregroundStyle(.secondary) }
      Text(
        "Whoever you add stays on this list. It does not keep growing — change the membership to live on the edit page if you want new matches enrolled automatically."
      )
      .font(AglynFont.caption).foregroundStyle(.secondary)
    }
    .padding(AglynSpace.one)
    .overlay(RoundedRectangle(cornerRadius: 8).stroke(.separator))
    .accessibilityIdentifier("audience-find-people")
  }

  private func find() async {
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let answer = try await actions.findPeople(listID: listID, rule: rule, hostID: enrollHostID)
      reset()
      found = answer
      if answer.matched == 0 { problem = ("These filters match nobody", .info) }
    } catch {
      problem = ((error as? LocalizedError)?.errorDescription ?? "The audience could not be worked out.", .warning)
    }
  }

  private func add(_ batch: FoundPeople) async {
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let answer = try await actions.addFoundPeople(listID: listID, emails: batch.emails, attest: attested, hostID: enrollHostID)
      let added = Int(answer?["added"]?.numberValue ?? 0)
      found = nil
      attested = false
      notAdded = notAddedLines(answer)
      if added > 0 { onAdded(addedPeopleText(added)) } else { problem = (addedPeopleText(added), .warning) }
    } catch {
      problem = ((error as? LocalizedError)?.errorDescription ?? "Nobody was added to the list", .warning)
    }
  }
}
