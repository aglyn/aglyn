// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation

/*
 * THE MODELS BEHIND THE EMAILS DETAIL PAGES (AGL-4305), ported from the
 * console and replayed by EmailDetailTests (the Kotlin plugin's
 * `EmailDetailModels.kt` holds the same): a template's report over the emails
 * sent from it (`template-report.ts`), its provenance note
 * (`template-provenance.ts`), what a sending domain's state means
 * (`sending-domain-status.ts`), and the workspace's consent groups as the org
 * document declares them (`consent-groups.ts`, `consent-group-editing.ts`).
 */

// MARK: A template's report

/// One email sent from a template, as the console's report card reads it.
struct TemplateMessage: Identifiable {
  let id: String
  let subject: String
  let status: String
  let audience: String
  let listID: String?
  let listName: String?
  let stats: [String: Any]?
  /// When it went out; nil for one that has not (a draft, a scheduled or a canceled send).
  let sentAt: Date?
  /// The time the list orders by: sent, else scheduled, else created.
  let sortAt: Date?
  /// The campaign that groups it, when one does.
  let campaignID: String?
}

func templateMessage(_ doc: FirestoreDocument) -> TemplateMessage {
  let status = doc.string("status") ?? "sent"
  let time = emailSendTime(doc.data)
  return TemplateMessage(
    id: doc.id, subject: doc.string("subject").flatMap { $0.isEmpty ? nil : $0 } ?? "Untitled email", status: status,
    audience: doc.string("audience") ?? "", listID: doc.string("listId"), listName: doc.string("listName"),
    stats: doc.data["stats"] as? [String: Any], sentAt: status == "sent" ? time : nil, sortAt: time,
    campaignID: doc.string("emailCampaignId"))
}

/// The console's `emailSendTimeMs`: when a send went out (`sentAt`), else when it is set to (`sendAtMs`). A send held for
/// review is parked at a time no run reaches, so it has none.
func emailSendTime(_ data: [String: Any]) -> Date? {
  if (data["staffReview"] as? [String: Any])?["state"] as? String == "held", data["status"] as? String == "scheduled" { return nil }
  for key in ["sentAt", "sendAtMs"] {
    if let ms = epochMillis(data[key]), ms > 0 { return Date(timeIntervalSince1970: Double(ms) / 1000) }
  }
  return nil
}

/// Who an email went to, in the console's words (`emailAudienceLabel`): a list by the name the send recorded.
func emailAudienceLabel(audience: String, listID: String?, listName: String?) -> String {
  switch audience {
  case "leads": "All leads"
  case "members": "All site members"
  case "segment": "A contact segment"
  case "manual": "Addresses typed into the composer"
  case "list":
    if let listName, !listName.isEmpty { listName } else if listID?.isEmpty == false { "A list this send did not name" } else { "A list this send did not record" }
  default: audience
  }
}

struct TemplateAudience: Equatable {
  let id: String
  var label: String
  var emails: Int
  var addressed: Int
  var unnamed: Bool
}

struct TemplateReport {
  var sentEmails = 0
  var totalEmails = 0
  var recipients = 0
  var sent = 0
  var delivered: Int?
  var opens = 0
  var clicks = 0
  var uniqueOpens: Int?
  var uniqueClicks: Int?
  var bounced = 0
  var complained = 0
  var unsubscribes = 0
  var rates: [String: SendRate?] = [:]
  var audiences: [TemplateAudience] = []
  var caveats: [Caveat] = []
}

/// The console's `templateReport`: every email sent from one template, summed, with each rate taken only over the
/// emails that recorded what it divides by.
func templateReport(_ messages: [TemplateMessage], truncated: Bool) -> TemplateReport {
  func stat(_ message: TemplateMessage, _ key: String) -> Int { (message.stats?[key] as? NSNumber)?.intValue ?? 0 }
  func has(_ message: TemplateMessage, _ key: String) -> Bool { message.stats?[key] != nil }
  func total(_ list: [TemplateMessage], _ key: String) -> Int { list.reduce(0) { $0 + stat($1, key) } }
  func across(_ quantity: String, _ covered: Int, _ all: Int) -> String {
    covered == all ? "\(quantity) across \(covered) \(covered == 1 ? "campaign" : "campaigns")" : "\(quantity) across \(covered) of \(all) campaigns"
  }
  func rate(_ top: Int?, _ bottom: Int?, _ label: String) -> SendRate? {
    guard let top, let bottom else { return nil }
    return sendRate(Double(top), Double(bottom), label)
  }

  let sentMessages = messages.filter { $0.sentAt != nil }
  let all = sentMessages.count
  let withDelivery = sentMessages.filter { has($0, "delivered") }
  let withUniqueOpens = withDelivery.filter { has($0, "uniqueOpens") }
  let withClickTracking = withDelivery.filter { $0.stats?["clickTracked"] as? Bool == true && has($0, "uniqueClicks") }
  let withOpenersAndClicks = withClickTracking.filter { has($0, "uniqueOpens") }

  var report = TemplateReport()
  report.sentEmails = all
  report.totalEmails = messages.count
  report.sent = total(sentMessages, "sent")
  report.delivered = withDelivery.isEmpty ? nil : total(withDelivery, "delivered")
  report.uniqueOpens = withUniqueOpens.isEmpty ? nil : total(withUniqueOpens, "uniqueOpens")
  report.uniqueClicks = withClickTracking.isEmpty ? nil : total(withClickTracking, "uniqueClicks")
  report.recipients = total(sentMessages, "recipients")
  report.opens = total(sentMessages, "opens")
  report.clicks = total(sentMessages, "clicks")
  report.bounced = total(sentMessages, "bounced")
  report.complained = total(sentMessages, "complained")
  report.unsubscribes = total(sentMessages, "unsubscribes")
  report.rates = [
    "delivery": report.delivered.flatMap { rate($0, total(withDelivery, "sent"), across("sent", withDelivery.count, all)) },
    "open": rate(report.uniqueOpens, withUniqueOpens.isEmpty ? nil : total(withUniqueOpens, "delivered"), across("delivered", withUniqueOpens.count, all)),
    "click": rate(report.uniqueClicks, withClickTracking.isEmpty ? nil : total(withClickTracking, "delivered"), across("delivered", withClickTracking.count, all)),
    "clickToOpen": rate(
      withOpenersAndClicks.isEmpty ? nil : total(withOpenersAndClicks, "uniqueClicks"),
      withOpenersAndClicks.isEmpty ? nil : total(withOpenersAndClicks, "uniqueOpens"), across("unique openers", withOpenersAndClicks.count, all)),
    "bounce": rate(report.bounced, report.sent, across("sent", all, all)),
    "complaint": rate(withDelivery.isEmpty ? nil : total(withDelivery, "complained"), report.delivered, across("delivered", withDelivery.count, all)),
    "unsubscribe": rate(withDelivery.isEmpty ? nil : total(withDelivery, "unsubscribes"), report.delivered, across("delivered", withDelivery.count, all)),
  ]

  if all == 0 {
    report.caveats.append(
      Caveat(
        id: "no-campaigns",
        message: messages.isEmpty
          ? "This design has never been sent, so there is nothing to measure."
          : "No campaign using this design has been sent yet, so there is nothing to measure. The campaigns below are scheduled or were canceled before they went out."
      ))
  } else if withDelivery.count < all {
    report.caveats.append(
      Caveat(
        id: "delivery-partial",
        message:
          "\(all - withDelivery.count) of \(all) campaigns using this design recorded no delivery events, so they are left out of every rate taken over delivered — open, click, complaint and unsubscribe. Their counts are still included above."
      ))
  }
  if all > 0 && withClickTracking.count < withDelivery.count {
    report.caveats.append(
      Caveat(
        id: "click-tracking-partial",
        message:
          "\(withDelivery.count - withClickTracking.count) of these campaigns did not record carrying an HTML part. Click tracking rewrites links in the HTML, so those sends report zero clicks whatever recipients did, and they are left out of the click rates rather than counted as sends nobody clicked."
      ))
  }
  if truncated {
    report.caveats.append(
      Caveat(
        id: "campaigns-truncated",
        message: "This design has been used by more campaigns than one read returns, so every total here is a floor — the real figures are at least this large."
      ))
  }
  if sentMessages.contains(where: { $0.stats?["audienceSizeTruncated"] as? Bool == true }) {
    report.caveats.append(
      Caveat(
        id: "audience-truncated",
        message: "At least one of these sends stopped audience resolution at its read ceiling, so the audience figures it contributed are floors."
      ))
  }

  var rows: [String: TemplateAudience] = [:]
  var order: [String] = []
  for message in sentMessages {
    let isList = message.audience == "list"
    if isList && message.listID == nil { continue }
    let id = isList ? "list:\(message.listID ?? "")" : message.audience
    let addressed = stat(message, "recipients")
    if var existing = rows[id] {
      existing.emails += 1
      existing.addressed += addressed
      if existing.unnamed, let name = message.listName, !name.isEmpty {
        existing.label = name
        existing.unnamed = false
      }
      rows[id] = existing
      continue
    }
    order.append(id)
    rows[id] = TemplateAudience(
      id: id, label: emailAudienceLabel(audience: message.audience, listID: message.listID, listName: message.listName), emails: 1, addressed: addressed,
      unnamed: isList && (message.listName ?? "").isEmpty)
  }
  report.audiences = order.compactMap { rows[$0] }.sorted { $0.addressed != $1.addressed ? $0.addressed > $1.addressed : $0.label < $1.label }
  return report
}

// MARK: A template's provenance

/// The console's `templateProvenance`: where an installed template came from, and whether its publisher still offers
/// it, read off the document itself. Nil for a template this workspace made.
func templateProvenanceNote(_ data: [String: Any]) -> (note: String, warn: Bool)? {
  func stamp(_ key: String) -> [String: Any]? { data[key] as? [String: Any] }
  let installed = stamp("installedFrom")
  let listing = (installed?["listingId"] as? String) ?? (stamp("marketplace")?["listingId"] as? String) ?? (stamp("source")?["listingId"] as? String)
  guard let listing, !listing.isEmpty else { return nil }
  let rawVersion = installed?["version"] ?? stamp("marketplace")?["version"] ?? stamp("source")?["version"]
  let versionText: String? =
    switch rawVersion {
    case let text as String: text.isEmpty ? nil : text
    case let number as NSNumber: number.stringValue
    default: nil
    }
  let version = versionText.map { " version \($0)" } ?? ""
  let standing: String =
    switch installed?["standing"] as? String ?? "" {
    case "offered", "listed", "verified": "offered"
    case "withdrawn", "rejected", "killed", "revoked": "withdrawn"
    default: "unread"
    }
  switch standing {
  case "withdrawn":
    return (
      "Installed from a marketplace listing\(version), which its publisher no longer offers. It still sends exactly as it is here, but it will not receive updates and cannot be reinstalled.",
      true
    )
  case "offered":
    return (
      "Installed from a marketplace listing\(version). Its content is versioned by its publisher, so an update can change what this template looks like.",
      false
    )
  default:
    return (
      "Installed from a marketplace listing\(version). Whether its publisher still offers it has not been checked here — this page reads the template, not the listing.",
      false
    )
  }
}

// MARK: A sending domain's state

struct SendingDomainState: Equatable {
  let label: String
  let tone: AglynToneName
  let text: String
  let sending: Bool
}

/// A tone by name, so the model stays free of the UI module.
enum AglynToneName: String { case neutral, info, success, warning, error }

/// The issue error stored while the mail provider is at its limit on sending domains (`SENDING_DOMAIN_AT_CAPACITY`).
let sendingDomainAtCapacity = "at-capacity"

/// The console's `describeSendingDomain`: what a domain's state means for the person publishing its records.
func describeSendingDomain(status: String, pendingProvider: Bool?, issueError: String?, missing: [String]?) -> SendingDomainState {
  switch status {
  case "verified":
    return SendingDomainState(
      label: "Verified", tone: .success,
      text: "Every required record is published and we can see it. Mail from this site can leave on this domain, signed as you.", sending: true)
  case "records-issued":
    return SendingDomainState(
      label: "Publish the records", tone: .info,
      text:
        "The records below are yours to add at whoever hosts your DNS. They usually take a few minutes to spread, sometimes longer — add them, then press Check DNS. Nothing sends on this domain until they are live.",
      sending: false)
  case "failed":
    let listed = missing ?? []
    return SendingDomainState(
      label: "Records not found", tone: .warning,
      text: listed.isEmpty
        ? "We looked, and the required records are not published yet. Add them exactly as shown below and check again."
        : "We looked, and these records are not published yet: \(listed.joined(separator: ", ")). Add them exactly as shown below and check again.",
      sending: false)
  default:
    if issueError == sendingDomainAtCapacity {
      return SendingDomainState(
        label: "Waiting for room", tone: .info,
        text:
          "This domain has been asked for and is waiting. We are at our mail provider’s limit on sending domains, so it has not been created yet — nothing here is broken and nothing at your DNS host is involved. This site keeps sending its receipts and account email on the shared address meanwhile; campaigns wait with the domain. Request records will keep answering the same way until we have room, and a domain you own instead of this one is never held this way.",
        sending: false)
    }
    if pendingProvider != false && (issueError ?? "").isEmpty {
      return SendingDomainState(
        label: "Waiting on a signing key", tone: .info,
        text:
          "This domain is claimed, but no signing key has been issued for it yet, so there is nothing to publish. This one is on us, not on your DNS — nothing you can change at your registrar will move it. Press Request records to try again.",
        sending: false)
    }
    return SendingDomainState(
      label: "Key request failed", tone: .error,
      text:
        "The mail provider did not issue a signing key for this domain (\(issueError ?? "")). The claim is kept, so retrying costs nothing and creates no second domain — press Request records. If it keeps failing, this is ours to fix, not your DNS.",
      sending: false)
  }
}

/// The console's `INCONCLUSIVE_CHECK`: a DNS check that could not run (the route's 503), beside the state, never instead.
let inconclusiveCheckLabel = "DNS unreachable"
let inconclusiveCheckText =
  "We could not reach DNS to run that check, so nothing has changed — not the records, and not this domain’s state. This is our lookup failing, not a problem with your zone. Try again in a few minutes."

/// The console's `describeSendingDomainRemoval`: what removing a domain does to the site reading it.
func sendingDomainRemovalText(domain: String, selected: String?, platformDomain: String?) -> String {
  let inUse = !domain.isEmpty && selected == domain
  let ours = !domain.isEmpty && platformDomain == domain
  if !inUse {
    return
      "The claim and the signing key are dropped. The DNS records stay in your zone — nothing is changed at your registrar — and you can add the domain again later, which issues a new key."
  }
  if ours {
    return
      "This site is currently sending as \(domain). Removing it moves all of this site’s email back to the shared address, whose delivery reputation is pooled with the other sites on it — so campaigns there are held to tighter complaint and bounce limits. Nothing in your own DNS is involved — we published these records and we remove them."
  }
  return
    "This site is currently sending as \(domain). Removing the domain does not move it onto another address — not the one this site is issued, and not the shared address. It stops this site sending at all, receipts included, until you choose another identity. The DNS records stay in your zone; nothing is changed at your registrar."
}

/// One DNS record a sending domain asks to be published.
struct SendingDNSRecord: Identifiable, Equatable {
  var id: String { "\(type):\(name)" }
  let type: String
  let name: String
  let value: String
  let priority: Int?
  let purpose: String
  let required: Bool
  let note: String

  /// What the record is for, in the console's words.
  var purposeLabel: String {
    switch purpose {
    case "spf": "Authorization"
    case "dkim": "Signing key"
    case "return-path": "Bounce routing"
    default: "DMARC policy"
    }
  }

  /// The line the console prints: type, name, and where it points.
  var line: String {
    let target = priority.map { "\($0) \(value)" } ?? value
    return "\(type)  \(name)  →  \(target.isEmpty ? "(not issued yet)" : target)"
  }

  init?(_ value: JSONValue?) {
    guard let value, let type = value["type"]?.stringValue, let name = value["name"]?.stringValue else { return nil }
    self.type = type
    self.name = name
    self.value = value["value"]?.stringValue ?? ""
    self.priority = value["priority"]?.numberValue.map { Int($0) }.flatMap { $0 > 0 ? $0 : nil }
    self.purpose = value["purpose"]?.stringValue ?? ""
    self.required = value["required"]?.boolValue != false
    self.note = value["note"]?.stringValue ?? ""
  }
}

/// One sending domain as `GET /api/email/sending-domains` answers it.
struct SendingDomainRecord {
  let domain: String
  let status: String
  let pendingProvider: Bool?
  let issueError: String?
  let missing: [String]
  let records: [SendingDNSRecord]
  let dmarcPolicy: String?
  let dmarcConsequence: String?
  let dmarcSuggestion: SendingDNSRecord?

  init?(_ value: JSONValue?) {
    guard let value, let domain = value["domain"]?.stringValue else { return nil }
    self.domain = domain
    status = value["status"]?.stringValue ?? "requested"
    pendingProvider = value["pendingProvider"]?.boolValue
    issueError = value["lastIssueError"]?.stringValue
    missing = (value["lastMissing"]?.arrayValue ?? []).compactMap(\.stringValue)
    records = (value["records"]?.arrayValue ?? []).compactMap { SendingDNSRecord($0) }
    dmarcPolicy = value["dmarc"]?["policy"]?.stringValue
    dmarcConsequence = value["dmarc"]?["consequence"]?.stringValue
    dmarcSuggestion = SendingDNSRecord(value["dmarcSuggestion"])
  }

  var state: SendingDomainState {
    describeSendingDomain(status: status, pendingProvider: pendingProvider ?? (status == "requested"), issueError: issueError, missing: missing)
  }
}

// MARK: Consent groups

/// The fewest and most sites a consent group may hold (`CONSENT_GROUP_MIN_HOSTS`, `MAX_SCOPE_HOSTS`).
let consentGroupMinSites = 2
let consentGroupMaxSites = 30

struct ConsentGroupRow: Identifiable, Equatable {
  let id: String
  let name: String
  let hostIDs: [String]
}

/// The console's `readConsentGroups` and `listConsentGroups`: the org's declared groups a send honors, by name. A
/// group with no name, too few or too many sites, an id that is a site's, or a site another group also claims is
/// left out.
func consentGroups(_ org: [String: Any]?) -> [ConsentGroupRow] {
  guard let raw = org?["consentGroups"] as? [String: Any] else { return [] }
  var siteIDs = Set<String>()
  if let hosts = org?["hosts"] as? [String] { siteIDs.formUnion(hosts.filter { !$0.isEmpty }) }
  if let hosts = org?["hosts"] as? [String: Any] { siteIDs.formUnion(hosts.keys.filter { !$0.isEmpty }) }
  for value in raw.values {
    for id in (value as? [String: Any])?["hostIds"] as? [Any] ?? [] {
      let trimmed = "\(id)".trimmingCharacters(in: .whitespaces)
      if !trimmed.isEmpty { siteIDs.insert(trimmed) }
    }
  }
  var usable: [ConsentGroupRow] = []
  for (id, value) in raw {
    guard !id.isEmpty, let group = value as? [String: Any], !siteIDs.contains(id) else { continue }
    let name = (group["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty else { continue }
    let hosts = Array(Set((group["hostIds"] as? [Any] ?? []).map { "\($0)".trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })).sorted()
    guard hosts.count >= consentGroupMinSites, hosts.count <= consentGroupMaxSites else { continue }
    usable.append(ConsentGroupRow(id: id, name: name, hostIDs: hosts))
  }
  var claims: [String: Int] = [:]
  for group in usable { for host in group.hostIDs { claims[host, default: 0] += 1 } }
  let contested = Set(claims.filter { $0.value > 1 }.keys)
  return usable.filter { !$0.hostIDs.contains(where: contested.contains) }
    .sorted { a, b in
      let order = a.name.compare(b.name, options: .caseInsensitive)
      return order == .orderedSame ? a.id < b.id : order == .orderedAscending
    }
}

/// The console's `unusableConsentGroupCount`: groups saved on the org that no send honors.
func unusableConsentGroupCount(_ org: [String: Any]?) -> Int {
  guard let raw = org?["consentGroups"] as? [String: Any] else { return 0 }
  let usable = Set(consentGroups(org).map(\.id))
  return raw.keys.filter { !usable.contains($0) }.count
}

/// The console's `consentGroupDisclosure`: what a group's signup forms say.
func consentGroupDisclosure(name: String, sites: Int) -> String? {
  guard !name.isEmpty, sites >= consentGroupMinSites else { return nil }
  return "You'll receive marketing email from \(name), which covers \(sites) sites."
}

/// A consent-group change in flight (`consentGroupsChange` on the org): its id, its phase and the sites it moves.
struct ConsentGroupChange: Equatable {
  let changeID: String
  let phase: String
  let hostIDs: [String]
  var declaredAtMs: Double? = nil
}

func consentGroupChange(_ org: [String: Any]?) -> ConsentGroupChange? {
  guard let marker = org?["consentGroupsChange"] as? [String: Any], let id = marker["changeId"] as? String, !id.isEmpty else { return nil }
  return ConsentGroupChange(changeID: id, phase: marker["phase"] as? String ?? "", hostIDs: (marker["hostIds"] as? [Any] ?? []).compactMap { $0 as? String },
    declaredAtMs: (marker["declaredAtMs"] as? NSNumber)?.doubleValue)
}
