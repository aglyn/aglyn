// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

/*
 * THE EMAILS DETAIL PAGES (AGL-4305; the Kotlin plugin's `EmailDetails.kt`):
 * the console's own pages under the Emails sections, natively. One template
 * (`/emails/templates/{id}`), one topic (`/emails/topics/{id}`), one sending
 * domain (`/emails/sending/{domain}`), an audience's settings
 * (`/emails/audiences/{id}/edit`) and the Consent groups section. Each reads
 * and writes what its console page does, through the same routes or the same
 * Firestore writes under the same rules.
 */

extension EmailActions {
  /// The console's template rename: the name and the keys the design lists find it by.
  func renameDesign(_ id: String, _ name: String) async throws {
    var fields = nameSearchFields(name)
    fields["displayName"] = name
    try await context.writer.merge(["hosts", hostID, "screens", id], fields)
  }

  /// The console's audience save (`ListEditCard`'s `updateDoc`): its name with the keys the lists table searches, its
  /// membership, the rule whichever kind was chosen (replaced whole, so a filter taken out is gone), and the site its
  /// filters read only when that changed.
  func editList(_ id: String, name: String, dynamic: Bool, rule: AudienceRule, hostID ruleHostID: String?) async throws {
    var fields = nameSearchFields(name)
    fields["kind"] = dynamic ? "dynamic" : "manual"
    fields["rule"] = rule
    if let ruleHostID { fields["hostId"] = ruleHostID }
    try await context.writer.update(["orgs", orgID, "lists", id], fields)
  }

  /// The console's `writeEmailTopic`: name, description, retired, and the confirmation (nil = the site's setting).
  func saveTopic(_ id: String, name: String, description: String, archived: Bool, doubleOptIn: Bool?) async throws {
    let fields: [String: Any] = [
      "name": name, "description": description, "archived": archived,
      "doubleOptIn": doubleOptIn.map { $0 as Any } ?? FirestoreSentinel.delete,
    ]
    try await context.writer.merge(["orgs", orgID, "emailTopics", id], fields)
  }

  /// The workspace's sending domains (`GET /api/email/sending-domains`).
  func sendingDomains() async throws -> [SendingDomainRecord] {
    let answer = try await context.api.request(sendingDomainsRoute, query: [("orgId", orgID)])
    return (answer?["domains"]?.arrayValue ?? []).compactMap { SendingDomainRecord($0) }
  }

  /// Verify a domain's records, or ask for them again; the answer says whether it is verified now.
  func domainCheck(_ domain: String, action: String) async throws -> JSONValue? {
    try await context.api.request(sendingDomainsRoute, method: .post, body: jsonBody(["orgId": orgID, "domain": domain, "action": action]))
  }

  func removeDomain(_ domain: String) async throws {
    _ = try await context.api.request(sendingDomainsRoute, method: .delete, query: [("orgId", orgID), ("domain", domain)])
  }

  /// Sends this site's email as `domain` (`platform` = the address the site is issued).
  func useDomain(_ domain: String) async throws -> JSONValue? {
    try await context.api.request(sendingIdentityRoute, method: .post, body: jsonBody(["hostId": hostID, "domain": domain]))
  }
}

/// The workspace's consent-group settings (`/api/orgs/settings`): the one switch over confirmation across a group.
func setConsentGroupConfirmation(_ context: NativePluginContext, orgID: String, on: Bool) async throws {
  _ = try await context.api.request(
    "/api/orgs/settings", method: .post, body: jsonBody(["orgId": orgID, "action": "set-consent-group-confirmation", "awaitConfirmation": on]))
}

// MARK: An audience's settings

/// An audience's settings, as the console's edit page has them: its name, whether membership keeps growing, whose
/// people its filters read, and the filters themselves (`AudienceFilterSections`), saved together as one write.
struct ListEditSheet: View {
  let actions: EmailActions
  let listID: String
  let name: String
  let dynamic: Bool
  let onSaved: () -> Void
  @State private var draftName = ""
  @State private var live = false
  @State private var loaded = false
  @State private var filters = AudienceRuleDraft()
  @State private var storedHostID = ""
  @State private var chosenHostID = ""
  /// nil while the list is read; false when it could not be.
  @State private var listRead: Bool?

  private var context: NativePluginContext { actions.context }
  /// The site whose page this is; nil on the workspace's page.
  private var pageHostID: String? { context.hostID }
  /// The stored site stands until somebody chooses another; on the workspace's page only while it is still listed.
  private var storedIsOffered: Bool {
    pageHostID == nil ? context.sites.contains { $0.id == storedHostID } : !storedHostID.isEmpty
  }
  /// Whose leads, members and form submissions the filters read.
  private var ruleHostID: String {
    if !chosenHostID.isEmpty { return chosenHostID }
    if storedIsOffered { return storedHostID }
    return pageHostID ?? (context.sites.count == 1 ? context.sites[0].id : "")
  }
  /// Under a site, the filters were last set up on a different one.
  private var drawsFromAnotherSite: Bool { pageHostID != nil && !storedHostID.isEmpty && storedHostID != pageHostID }
  /// The list's rules write an audience for an org-wide member holding "Manage data".
  private var canSave: Bool { context.canInWorkspace("data.manage") }
  private var trimmedName: String { draftName.trimmingCharacters(in: .whitespaces) }

  var body: some View {
    AglynFormSheet("Edit audience", canConfirm: canSave && listRead == true && !trimmedName.isEmpty, save: {
      try await actions.editList(
        listID, name: trimmedName, dynamic: live, rule: audienceDraftToRule(filters),
        hostID: !ruleHostID.isEmpty && ruleHostID != storedHostID ? ruleHostID : nil)
      onSaved()
    }) {
      if !canSave { AglynNotice(context.refusal("data.manage"), tone: .info) }
      if listRead == false { AglynNotice("This list could not be loaded. It may have been deleted.", tone: .error) }
      Section {
        TextField("List name", text: $draftName).accessibilityIdentifier("list-edit-name")
        Picker("Membership", selection: $live) {
          Text("Live — keeps growing").tag(true)
          Text("Fixed — does not change").tag(false)
        }
        .accessibilityIdentifier("list-edit-membership")
      } footer: {
        Text(
          live
            ? "Everyone matching these filters is enrolled automatically, about every fifteen minutes, and leaves when they stop matching. Anyone added by hand stays. Being matched is not consent to be emailed — a campaign still only reaches people whose consent is on record."
            : "Membership does not change on its own. Use the filters below to FIND people, then add them from the audience page — who you add is who stays on the list."
        )
      }
      // Whose people, said before the filters that read them: a picker on the workspace's page; under a site, only when
      // the stored site is another one, with the one control that moves it here.
      if pageHostID == nil {
        Section {
          Picker("Site", selection: Binding(get: { context.sites.contains { $0.id == ruleHostID } ? ruleHostID : "" }, set: { chosenHostID = $0 })) {
            Text("Choose a site").tag("")
            ForEach(context.sites) { Text($0.name.isEmpty ? ($0.subdomain.isEmpty ? $0.id : $0.subdomain) : $0.name).tag($0.id) }
          }
          .accessibilityIdentifier("list-edit-site")
        } footer: {
          Text("The site whose leads, members and form submissions these filters read. A list draws from one site’s people.")
        }
      } else if drawsFromAnotherSite, let pageHostID {
        AglynNotice(
          chosenHostID.isEmpty
            ? "These filters read another site’s people — the site this list was set up on. Saving here keeps it that way."
            : "Saving moves these filters onto this site’s people. The next sweep re-draws the audience from them.",
          tone: .info, actionTitle: chosenHostID.isEmpty ? "Use this site" : "Keep the other site",
          action: { chosenHostID = chosenHostID.isEmpty ? pageHostID : "" })
      }
      if listRead == true, let orgID = context.orgID, !ruleHostID.isEmpty {
        AudienceFilterSections(context: context, orgID: orgID, hostID: ruleHostID, listID: listID, draft: $filters).id(ruleHostID)
      } else if listRead == true, pageHostID == nil {
        Section { Text("Choose the site whose people these filters read to edit them.").foregroundStyle(.secondary) }
      }
      // A rule with no source matches nobody; on a live list the next sweep would empty it.
      if live && filters.sources.isEmpty {
        AglynNotice(
          "These filters draw from no source, so they match nobody. The next sweep would empty the list of everyone the rule enrolled.",
          tone: .warning)
      }
    }
    .onAppear {
      guard !loaded else { return }
      loaded = true
      draftName = name
      live = dynamic
    }
    .task {
      // Seeded once, from the rule as the sweep reads it back.
      guard listRead == nil, let orgID = context.orgID else { return }
      guard let document = try? await context.firestore.readOnce(["orgs", orgID, "lists", listID]) else {
        listRead = false
        return
      }
      filters = audienceRuleToDraft(normalizeAudienceRule(document.data["rule"]))
      storedHostID = document.string("hostId") ?? ""
      listRead = true
    }
  }
}

// MARK: One template

/// One email template's page: its name, where it came from, Edit in the Besigner, and what the emails sent from it did.
struct EmailTemplateScreen: View {
  let context: NativePluginContext
  let screenID: String
  @State private var doc = ObservedDocument()
  @State private var messages = LiveQueryList(pageSize: 101, map: templateMessage)
  @State private var role = EmailRoleModel()
  @State private var nameDraft: String?
  @State private var notice: (String, AglynTone)?

  private var hostID: String { context.hostID ?? "" }

  var body: some View {
    Group {
      if !doc.ready {
        List { SkeletonRows(count: 6) }.aglynListBackground()
      } else if let document = doc.document, document.data["deletedAt"] == nil {
        content(document)
      } else {
        AglynEmptyState(
          "This template could not be loaded", systemImage: "envelope.open", message: "It may have been deleted.")
      }
    }
    .navigationTitle(doc.document.map { templateRow($0).name } ?? "Email template")
    .aglynScreenTitle(doc.document.map { templateRow($0).name } ?? "Email template")
    .aglynPrimaryAction(
      id: "template-besigner", "Edit in Besigner", systemImage: "paintbrush.pointed", enabled: doc.document?.string("versionId") != nil
    ) {
      guard let version = doc.document?.string("versionId") else { return }
      context.openBesigner("/screens/\(screenID)/versions/\(version)/besigner")
    }
    .task(id: screenID) {
      role.start(context)
      guard let orgID = context.orgID, !hostID.isEmpty else { return }
      doc.start(context.firestore, ["hosts", hostID, "screens", screenID])
      let hostID = hostID, screenID = screenID
      messages.show(context.firestore) { _ in
        FirestoreQuery(
          campaignSendsPath(orgID), equals: [("hostId", hostID), ("templateScreenId", screenID)], order: [.init("__name__")], limit: 101)
      }
    }
    .onDisappear {
      doc.stop()
      messages.stop()
    }
  }

  @ViewBuilder
  private func content(_ document: FirestoreDocument) -> some View {
    let row = templateRow(document)
    let sends = Array(messages.rows.prefix(100))
    let report = templateReport(sends, truncated: messages.rows.count > 100)
    Form {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
      if let provenance = templateProvenanceNote(document.data) {
        AglynNotice(provenance.note, tone: provenance.warn ? .warning : .info)
      }
      Section {
        TextField("Design name", text: Binding(get: { nameDraft ?? row.name }, set: { nameDraft = $0 }))
          .accessibilityIdentifier("template-name")
          .disabled(!role.canEdit)
        if role.canEdit {
          Button("Rename") { rename() }
            .disabled((nameDraft ?? "").trimmingCharacters(in: .whitespaces).isEmpty)
            .accessibilityIdentifier("template-rename")
        }
      } header: {
        Text("Name")
      } footer: {
        Text("What the campaign composer's design picker shows")
      }
      Section("Email") {
        PropertyRow("Subject", document.string("emailSubject").flatMap { $0.isEmpty ? nil : $0 } ?? "Not set")
        PropertyRow("Preview text", document.string("emailPreheader").flatMap { $0.isEmpty ? nil : $0 } ?? "Not set")
      }
      if !messages.ready {
        Section("Sent from this template") { SkeletonRows(count: 3) }
      } else {
        ForEach(report.caveats, id: \.id) { AglynNotice($0.message, tone: .info) }
        Section("Delivery") {
          LabeledContent("Emails", value: "\(grouped(report.sentEmails)) sent from this template")
          LabeledContent("Addressed", value: grouped(report.recipients))
          LabeledContent("Sent", value: grouped(report.sent))
          LabeledContent("Delivered", value: report.delivered.map(grouped) ?? "Not recorded")
          LabeledContent("Bounced", value: grouped(report.bounced))
          LabeledContent("Marked as spam", value: grouped(report.complained))
        }
        Section("Engagement") {
          LabeledContent("Opens", value: grouped(report.opens))
          LabeledContent("Readers who opened", value: report.uniqueOpens.map(grouped) ?? "—")
          LabeledContent("Clicks", value: grouped(report.clicks))
          LabeledContent("Readers who clicked", value: report.uniqueClicks.map(grouped) ?? "—")
          LabeledContent("Unsubscribed", value: grouped(report.unsubscribes))
        }
        Section("Rates") {
          LabeledContent("Delivery rate", value: percent(report.rates["delivery"] ?? nil))
          LabeledContent("Open rate", value: percent(report.rates["open"] ?? nil))
          LabeledContent("Click rate", value: percent(report.rates["click"] ?? nil))
          LabeledContent("Click-to-open rate", value: percent(report.rates["clickToOpen"] ?? nil))
          LabeledContent("Bounce rate", value: percent(report.rates["bounce"] ?? nil))
          LabeledContent("Complaint rate", value: percent(report.rates["complaint"] ?? nil))
          LabeledContent("Unsubscribe rate", value: percent(report.rates["unsubscribe"] ?? nil))
        }
        Section {
          if report.audiences.isEmpty {
            Text("No email sent from this template has gone out yet.").foregroundStyle(.secondary)
          } else {
            ForEach(report.audiences, id: \.id) { audience in
              LabeledContent(audience.label, value: "\(grouped(audience.emails)) · \(grouped(audience.addressed)) addressed")
            }
          }
        } header: {
          Text("Who this went to")
        } footer: {
          if !report.audiences.isEmpty {
            Text("Each list is named as it was when the email was sent, so renaming or deleting a list does not rewrite what a past send went to.")
          }
        }
        if !sends.isEmpty {
          Section("Emails using this template") {
            ForEach(sends.sorted { ($0.sortAt ?? .distantPast) > ($1.sortAt ?? .distantPast) }) { message in
              Button {
                context.navigate(EmailSection.messages.screen, ["message": message.id, "hostId": hostID])
              } label: {
                AglynRow(
                  message.subject,
                  subtitle: [
                    emailAudienceLabel(audience: message.audience, listID: message.listID, listName: message.listName),
                    message.sentAt.map { relativeTime($0) } ?? message.status.capitalized,
                  ].joined(separator: " · "),
                  systemImage: "envelope")
              }
              .buttonStyle(.aglynRow)
              .accessibilityIdentifier("template-email-\(message.id)")
            }
          }
        }
      }
      // Last, as on the console's page: the frame is the tallest thing here.
      EmailTemplatePreviewSection(context: context, hostID: hostID, screenID: screenID, versionID: document.string("versionId"))
    }
    .formStyle(.grouped)
    .aglynFormBackground()
  }

  private func rename() {
    let next = (nameDraft ?? "").trimmingCharacters(in: .whitespaces)
    guard !next.isEmpty, let orgID = context.orgID else { return }
    Task {
      do {
        try await EmailActions(context: context, orgID: orgID, hostID: hostID).renameDesign(screenID, next)
        nameDraft = nil
        notice = ("Design renamed", .success)
      } catch {
        notice = ("The design could not be renamed", .error)
      }
    }
  }
}

// MARK: One topic

/// One topic's page: its name, what it is about, whether new subscribers confirm by email, and retire or restore.
struct EmailTopicScreen: View {
  let context: NativePluginContext
  let topicID: String
  @State private var doc = ObservedDocument()
  @State private var name = ""
  @State private var detail = ""
  /// "" = the site's setting, "on", "off".
  @State private var confirmation = ""
  @State private var loaded = false
  @State private var busy = false
  @State private var confirmRetire = false
  @State private var notice: (String, AglynTone)?

  private var storedConfirmation: String {
    guard let value = doc.document?.bool("doubleOptIn") else { return "" }
    return value ? "on" : "off"
  }
  private var storedName: String { doc.document?.string("name") ?? topicID }
  private var archived: Bool { doc.document?.bool("archived") == true }
  private var dirty: Bool {
    loaded && (name != storedName || detail != (doc.document?.string("description") ?? "") || confirmation != storedConfirmation)
  }

  var body: some View {
    Form {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
      if context.orgID == nil {
        Text("This site has no organization, so it has no topic list.").foregroundStyle(.secondary)
      } else if !doc.ready {
        SkeletonRows(count: 4)
      } else if doc.document == nil {
        AglynEmptyState("That topic no longer exists", systemImage: "tag", message: "Campaigns that named it fall back to the default topic.")
      } else {
        if archived {
          Section { StatusChip("Retired", tone: .warning) }
        }
        Section {
          TextField("Name", text: $name).disabled(busy).accessibilityIdentifier("topic-name")
        } footer: {
          Text("What recipients see on the preference page.")
        }
        Section {
          TextField("Description", text: $detail, axis: .vertical).lineLimit(2...5).disabled(busy).accessibilityIdentifier("topic-description")
        } footer: {
          Text("One sentence telling them what this stream is.")
        }
        Section {
          Picker("Confirmation", selection: $confirmation) {
            Text("Use the site setting").tag("")
            Text("Require a confirmation click").tag("on")
            Text("No confirmation for this stream").tag("off")
          }
          .disabled(busy)
          .accessibilityIdentifier("topic-confirmation")
        } footer: {
          Text("Ask new subscribers to confirm by email before anything is sent to them. Until they do, nothing on this stream reaches them and they stay on your list.")
        }
        Section {
          Button(archived ? "Restore" : "Retire", role: archived ? nil : .destructive) {
            if archived { save(archived: false) } else { confirmRetire = true }
          }
          .disabled(busy)
          .accessibilityIdentifier("topic-retire")
        }
      }
    }
    .formStyle(.grouped)
    .aglynFormBackground()
    .navigationTitle(storedName)
    .aglynScreenTitle(storedName)
    .aglynPrimaryAction(id: "topic-save", "Save", systemImage: "checkmark", enabled: dirty && !busy) { save(archived: archived) }
    // Keyed on the workspace too: a link opened at launch reaches here before the workspace resolves.
    .task(id: "\(context.orgID ?? "")/\(topicID)") {
      guard let orgID = context.orgID else { return }
      doc.start(context.firestore, ["orgs", orgID, "emailTopics", topicID])
    }
    .onChange(of: doc.document?.id, initial: true) { _, _ in
      guard !loaded, let document = doc.document else { return }
      loaded = true
      name = document.string("name") ?? ""
      detail = document.string("description") ?? ""
      confirmation = storedConfirmation
    }
    .onDisappear { doc.stop() }
    .confirmationDialog("Retire “\(storedName)”?", isPresented: $confirmRetire, titleVisibility: .visible) {
      Button("Retire", role: .destructive) { save(archived: true) }
    } message: {
      Text(
        "It leaves the composer and the preference page, so nothing new can be sent under it and recipients stop seeing it as a choice. Campaigns already sent under it keep working — their unsubscribe links still name this topic. You can bring it back at any time."
      )
    }
  }

  private func save(archived: Bool) {
    let next = name.trimmingCharacters(in: .whitespaces)
    guard let orgID = context.orgID, !busy else { return }
    guard !next.isEmpty else {
      notice = ("Give the topic a name", .warning)
      return
    }
    busy = true
    Task {
      defer { busy = false }
      do {
        try await EmailActions(context: context, orgID: orgID, hostID: context.hostID ?? "").saveTopic(
          topicID, name: next, description: detail.trimmingCharacters(in: .whitespaces), archived: archived,
          doubleOptIn: confirmation == "on" ? true : confirmation == "off" ? false : nil)
        notice = ("Topic saved", .success)
      } catch {
        notice = (problemText(error), .error)
      }
    }
  }
}

// MARK: One sending domain

/// One sending domain's page: its state, the records to publish, Check DNS or Request records, sending this site's
/// email as it, and removing it.
struct SendingDomainScreen: View {
  let context: NativePluginContext
  let domain: String
  @State private var identity: JSONValue?
  @State private var record: SendingDomainRecord?
  @State private var loaded = false
  @State private var busy = false
  @State private var unreachable = false
  @State private var confirmRemove = false
  @State private var notice: (String, AglynTone)?

  private var orgID: String { identity?["orgId"]?.stringValue ?? context.orgID ?? "" }
  private var actions: EmailActions { EmailActions(context: context, orgID: orgID, hostID: context.hostID ?? "") }
  private var canManage: Bool { identity?["canManage"]?.boolValue == true }
  private var canManageDomains: Bool { identity?["canManageDomains"]?.boolValue == true || (context.hostID == nil && context.can("org.settings")) }
  private var selected: String? { identity?["selected"]?.stringValue }

  var body: some View {
    Form {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
      if !loaded {
        SkeletonRows(count: 5)
      } else if let record {
        let state = record.state
        Section {
          HStack(spacing: AglynSpace.one) {
            StatusChip(state.label, tone: tone(state.tone))
            if context.hostID != nil && selected == domain { StatusChip("This site sends as this", tone: .info) }
          }
          Text(state.text).font(AglynFont.subheadline)
        }
        if unreachable {
          AglynNotice("\(inconclusiveCheckLabel). \(inconclusiveCheckText)", tone: .info)
        }
        if let consequence = record.dmarcConsequence {
          AglynNotice(consequence, tone: record.dmarcPolicy == "reject" && record.status != "verified" ? .error : .info)
        }
        let published = record.records.filter { !$0.value.isEmpty }
        if !published.isEmpty {
          Section("Publish these records") {
            ForEach(published) { entry in recordRow(entry, missing: record.missing.contains(entry.id)) }
            if let suggestion = record.dmarcSuggestion, record.dmarcPolicy == "absent" { recordRow(suggestion, missing: false) }
          }
        }
        Section {
          if record.status == "requested" && canManageDomains {
            Button(busy ? "Working…" : "Request records") { Task { await check("request") } }.disabled(busy).accessibilityIdentifier("domain-request")
          }
          if record.status != "requested" {
            Button(busy ? "Checking…" : "Check DNS") { Task { await check("verify") } }.disabled(busy).accessibilityIdentifier("domain-check")
          }
          if context.hostID != nil && canManage && record.status == "verified" && selected != domain {
            Button("Send this site’s email as this domain") { Task { await use(domain) } }.disabled(busy)
          }
          if context.hostID != nil && canManage && selected == domain {
            Button("Stop sending this site’s email as this domain") { Task { await use("platform") } }.disabled(busy)
          }
          if canManageDomains {
            Button("Remove domain", role: .destructive) { confirmRemove = true }.disabled(busy).accessibilityIdentifier("domain-remove")
          }
        }
      } else {
        AglynNotice(
          "\(domain) is not claimed by this workspace. It may have been removed — go back and add it again if you still want it.", tone: .warning)
      }
    }
    .formStyle(.grouped)
    .aglynFormBackground()
    .navigationTitle(domain)
    .aglynScreenTitle(domain)
    .task(id: domain) { await load() }
    .refreshable { await load() }
    .confirmationDialog("Remove \(domain)?", isPresented: $confirmRemove, titleVisibility: .visible) {
      Button("Remove domain", role: .destructive) { Task { await remove() } }
    } message: {
      Text(sendingDomainRemovalText(domain: domain, selected: context.hostID == nil ? nil : selected, platformDomain: identity?["platformDomain"]?.stringValue))
    }
  }

  @ViewBuilder
  private func recordRow(_ entry: SendingDNSRecord, missing: Bool) -> some View {
    VStack(alignment: .leading, spacing: AglynSpace.one) {
      HStack(spacing: AglynSpace.one) {
        StatusChip(entry.type)
        Text(entry.purposeLabel).font(AglynFont.strongSubheadline)
        if !entry.required { StatusChip("Optional") }
        if missing { StatusChip("Not seen yet", tone: .warning) }
      }
      Text(entry.line).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
      if !entry.note.isEmpty { Text(entry.note).font(AglynFont.subheadline).foregroundStyle(.secondary) }
    }
    .padding(.vertical, 2)
    .accessibilityIdentifier("domain-record-\(entry.id)")
  }

  private func tone(_ name: AglynToneName) -> AglynTone {
    switch name {
    case .neutral: .neutral
    case .info: .info
    case .success: .success
    case .warning: .warning
    case .error: .error
    }
  }

  private func load() async {
    do {
      if let hostID = context.hostID {
        identity = try await context.api.request(sendingIdentityRoute, query: [("hostId", hostID)])
      }
      record = try await actions.sendingDomains().first { $0.domain == domain }
    } catch {
      notice = (problemText(error), .warning)
    }
    loaded = true
  }

  private func check(_ action: String) async {
    busy = true
    unreachable = false
    defer { busy = false }
    do {
      let answer = try await actions.domainCheck(domain, action: action)
      await load()
      if action == "verify" {
        let verified = answer?["verified"]?.boolValue == true
        notice = (verified ? "Verified — this domain can send" : "Checked. Some records are still missing.", verified ? .success : .info)
      }
    } catch let error as ConsoleAPIError where error.status == 503 && action == "verify" {
      unreachable = true
    } catch {
      notice = (problemText(error), .warning)
    }
  }

  private func use(_ next: String) async {
    busy = true
    defer { busy = false }
    do {
      let answer = try await actions.useDomain(next)
      await load()
      notice = (answer?["from"]?.stringValue.map { "This site now sends as \($0)" } ?? "This site’s sending address was changed", .success)
    } catch {
      notice = (problemText(error), .warning)
    }
  }

  private func remove() async {
    do {
      try await actions.removeDomain(domain)
      context.back()
    } catch {
      notice = (problemText(error), .warning)
    }
  }
}

// MARK: Consent groups

/// A site's Consent groups section: which sender this site is. Declared for the workspace, so here it is said, never
/// changed.
struct SiteConsentGroupSection: View {
  let context: NativePluginContext
  @State private var org = ObservedDocument()

  var body: some View {
    let data = org.document?.data
    let hostID = context.hostID ?? ""
    let group = consentGroups(data).first { $0.hostIDs.contains(hostID) }
    let change = consentGroupChange(data)
    Form {
      if !org.ready {
        SkeletonRows(count: 3)
      } else {
        if let change, change.hostIDs.contains(hostID) {
          AglynNotice(
            change.phase == "carry"
              ? "Your organization is changing its consent groups, and this site is part of the change. Nothing has changed yet: until it takes effect, this site sends as described below."
              : "Your organization changed its consent groups, and this site is part of the change. What is described below is already in effect; the CRM records it shares are still being combined.",
            tone: .info)
        }
        Section("Consent group") {
          if let group {
            let others = group.hostIDs.count - 1
            let disclosure = consentGroupDisclosure(name: group.name, sites: group.hostIDs.count)
            Text(
              "This site sends as part of \(group.name), with \(others) other \(others == 1 ? "site" : "sites")."
                + (disclosure.map { " Signup forms here say: “\($0)”" } ?? "")
                + " Someone who unsubscribes from any of them stops getting marketing email from all of them.")
          } else {
            Text("This site sends on its own: someone who signs up here hears only from this site, and an unsubscribe here applies to this site alone.")
          }
          Text("Change this on your organization’s Emails page.").foregroundStyle(.secondary)
        }
      }
    }
    .formStyle(.grouped)
    .aglynFormBackground()
    .task(id: context.orgID) { if let orgID = context.orgID { org.start(context.firestore, ["orgs", orgID]) } }
    .onDisappear { org.stop() }
  }
}

/// The workspace's Consent groups section: the groups its sites send as, and the switch over whether a group waits for
/// the confirmation one of its sites asked for.
struct OrgConsentGroupsSection: View {
  let context: NativePluginContext
  @State private var org = ObservedDocument()
  @State private var confirmation: Bool?
  @State private var busy = false
  @State private var notice: (String, AglynTone)?
  @State private var editing: EditingGroup?
  /// A change this screen started, shown before the org's marker for it arrives.
  @State private var started: String?

  private struct EditingGroup: Identifiable {
    let mode: ConsentGroupEditMode
    let groupID: String?
    var id: String { "\(mode.rawValue)-\(groupID ?? "new")" }
  }

  /// The two keys the consent-group routes ask (`useConsentGroupAccess`); the first one missing, by its name.
  private var missing: String? {
    ["org.settings", "data.manage"].first { !context.canInWorkspace($0) }.map { orgPermissionLabel(ContractValues.shared.orgRoleGrants, key: $0) }
  }

  /// The console's `blockedReason`: why no group can be created or changed right now, or nil.
  private func blocked(_ change: ConsentGroupChange?) -> String? {
    if let missing { return "You need the \(missing) permission to change consent groups." }
    if change != nil || started != nil { return "Finishing the last change." }
    if context.sites.count < consentGroupMinSites { return "A consent group needs at least two sites." }
    return nil
  }

  var body: some View {
    let data = org.document?.data
    let groups = consentGroups(data)
    let unusable = unusableConsentGroupCount(data)
    let change = consentGroupChange(data)
    let stored = data?["consentGroupsAwaitConfirmation"] as? Bool == true
    Form {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
      if !org.ready {
        SkeletonRows(count: 4)
      } else {
        Section {
          Text(
            "Sites in a consent group send as one. Their signup forms name the group, someone who signs up on one of those forms can hear from every site in it, and an unsubscribe or opt-out on any of them stops marketing email from all of them. A site in no group sends on its own."
          )
          .foregroundStyle(.secondary)
          if let blocked = blocked(change) {
            Text(blocked).foregroundStyle(.secondary)
          }
          Button("New group") { editing = EditingGroup(mode: .create, groupID: nil) }
            .disabled(blocked(change) != nil)
            .accessibilityIdentifier("consent-group-new")
        }
        if let orgID = context.orgID, let running = change ?? started.map({ ConsentGroupChange(changeID: $0, phase: "carry", hostIDs: []) }) {
          ConsentGroupChangeProgressView(context: context, orgID: orgID, change: running, canDrive: missing == nil) { canceled in
            if !canceled { notice = ("Consent groups updated", .success) }
            started = nil
          }
          .id(running.changeID)
        }
        Section("Consent groups") {
          if groups.isEmpty {
            Text(
              "No consent groups yet. Every site is its own sender: someone who signs up on one site hears only from that site, and an unsubscribe applies to that site alone."
            )
            .foregroundStyle(.secondary)
          }
          ForEach(groups) { group in
            VStack(alignment: .leading, spacing: AglynSpace.one) {
              HStack {
                Text(group.name).font(AglynFont.strongSubheadline)
                if let change, group.hostIDs.contains(where: change.hostIDs.contains) { StatusChip("Changing", tone: .info) }
              }
              Text(group.id).font(.system(.caption, design: .monospaced)).foregroundStyle(.secondary).textSelection(.enabled)
              Text(group.hostIDs.map { context.siteName($0) }.joined(separator: ", ")).font(AglynFont.subheadline)
              if let disclosure = consentGroupDisclosure(name: group.name, sites: group.hostIDs.count) {
                Text("Signup forms say: \(disclosure)").font(AglynFont.subheadline).foregroundStyle(.secondary)
              }
            }
            .padding(.vertical, 2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .topTrailing) {
              Menu {
                Button("Edit group") { editing = EditingGroup(mode: .edit, groupID: group.id) }
                Button("Dissolve group", role: .destructive) { editing = EditingGroup(mode: .dissolve, groupID: group.id) }
              } label: {
                Image(systemName: "ellipsis.circle").accessibilityLabel(group.name)
              }
              .disabled(blocked(change) != nil)
              .accessibilityIdentifier("consent-group-actions-\(group.id)")
            }
            .accessibilityIdentifier("consent-group-\(group.id)")
          }
          if unusable > 0 {
            Text(
              "\(unusable == 1 ? "One saved consent group" : "\(unusable) saved consent groups") can’t be used — no name, too few or too many sites, or a site another group also claims — so nothing honors \(unusable == 1 ? "it" : "them"). The next change you make removes \(unusable == 1 ? "it" : "them")."
            )
            .font(AglynFont.caption).foregroundStyle(.secondary)
          }
        }
        Section {
          Toggle(
            "Wait for confirmation across a consent group",
            isOn: Binding(get: { confirmation ?? stored }, set: { next in Task { await setConfirmation(next, stored: stored) } })
          )
          .disabled(missing != nil || busy)
          .accessibilityIdentifier("consent-group-confirmation")
        } header: {
          Text("Confirmation across consent groups")
        } footer: {
          VStack(alignment: .leading, spacing: AglynSpace.one) {
            Text(
              "When one site in a consent group asks someone to confirm by email, the group’s other sites wait for the click too, and send them nothing on that topic until they confirm. This applies only to sites your organization has declared one sender. It is off unless you turn it on."
            )
            if groups.isEmpty { Text("Your organization has not declared a consent group, so this changes nothing until it does.") }
            if let missing { Text("You need the \(missing) permission to change this.") }
          }
        }
      }
    }
    .formStyle(.grouped)
    .aglynFormBackground()
    .task(id: context.orgID) { if let orgID = context.orgID { org.start(context.firestore, ["orgs", orgID]) } }
    .onChange(of: stored) { _, _ in confirmation = nil }
    .onChange(of: consentGroupChange(org.document?.data)?.changeID) { _, marker in
      if let started, marker == started { self.started = nil }
    }
    .sheet(item: $editing) { editing in
      if let orgID = context.orgID {
        ConsentGroupEditorSheet(
          context: context, orgID: orgID, mode: editing.mode, groupID: editing.groupID, org: org.document?.data
        ) { changeID, done in
          if done { notice = ("Consent groups updated", .success) } else { started = changeID }
        }
      }
    }
    .onDisappear { org.stop() }
  }

  private func setConfirmation(_ next: Bool, stored: Bool) async {
    guard let orgID = context.orgID, missing == nil, !busy else { return }
    confirmation = next
    busy = true
    defer { busy = false }
    do {
      try await setConsentGroupConfirmation(context, orgID: orgID, on: next)
      notice = (
        next ? "The sites in a consent group now wait for the confirmation click" : "The sites in a consent group no longer wait for each other",
        .success
      )
    } catch {
      confirmation = stored
      notice = (problemText(error), .error)
    }
  }
}
