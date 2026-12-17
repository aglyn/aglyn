// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation

/*
 * BUSINESS PHONE (the Kotlin plugin's `Phone.kt`, AGL-4305): the workspace's business number, its texts and calls,
 * as the console's Phone hub shows them (libs/plugins/phone/src/lib/components). Nothing is read from Firestore:
 * every read and write is a `/api/phone/...` route naming its org, exactly as the console's `usePhoneApi` calls
 * them, and the route answers the gates (release flag, `phone.use`, `phone.manage`, the `phone` add-on).
 */

let phoneInboxScreen = "business-phone.inbox"
let phoneConversationScreen = "business-phone.conversation"
let phoneCallsScreen = "business-phone.calls"
let phoneSetupScreen = "business-phone.setup"
let phoneSettingsScreen = "business-phone.settings"

/// Longest text the composer sends: ten segments (`PHONE_MAX_BODY_CHARS`).
let phoneMaxBodyChars = 1600

// MARK: Pure rules (phone-rules.ts, phone-call-words.ts, phone-format.ts; function-cases.generated.json replays them)

/// "(830) 555-0142" for a North American number, else the E.164 as is (`formatPhoneForDisplay`).
func formatPhoneForDisplay(_ e164: String) -> String {
  let digits = Array(e164)
  guard digits.count == 12, e164.hasPrefix("+1"), digits.dropFirst(2).allSatisfy({ $0.isASCII && $0.isNumber }) else { return e164 }
  let rest = String(digits.dropFirst(2))
  let area = rest.prefix(3)
  let middle = rest.dropFirst(3).prefix(3)
  let last = rest.suffix(4)
  return "(\(area)) \(middle)-\(last)"
}

/// A saved reply's text with `{siteLink}` and `{businessName}` filled in; a placeholder with nothing to fill is left
/// out, never sent as a literal brace (`fillPhoneTemplate`).
func fillPhoneTemplate(_ body: String, siteLink: String?, businessName: String?) -> String {
  var text = body
  for (key, value) in [("siteLink", siteLink), ("businessName", businessName)] {
    text = text.replacingOccurrences(of: "{\(key)}", with: (value ?? "").trimmingCharacters(in: .whitespacesAndNewlines))
  }
  // `/[ \t]{2,}/g` → one space, then JavaScript's trim.
  var collapsed = ""
  var run = ""
  for character in text {
    if character == " " || character == "\t" {
      run.append(character)
    } else {
      collapsed += run.count >= 2 ? " " : run
      run = ""
      collapsed.append(character)
    }
  }
  collapsed += run.count >= 2 ? " " : run
  return collapsed.trimmingCharacters(in: .whitespacesAndNewlines)
}

/// The fields a texting registration cannot be submitted without, by the name the form shows (`missingComplianceFields`).
func missingComplianceFields(_ form: PhoneComplianceForm) -> [String] {
  var missing: [String] = []
  func need(_ value: String, _ label: String) {
    if value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { missing.append(label) }
  }
  need(form.legalBusinessName, "Legal business name")
  if form.businessType != "sole-proprietor" { need(form.ein, "EIN") }
  need(form.website, "Website")
  need(form.street, "Street address")
  need(form.city, "City")
  need(form.region, "State")
  need(form.postalCode, "ZIP code")
  need(form.contactFirstName, "Contact first name")
  need(form.contactLastName, "Contact last name")
  need(form.contactEmail, "Contact email")
  need(form.contactPhone, "Contact phone")
  need(form.useCaseDescription, "What your texts are for")
  need(form.optInDescription, "How customers agree to texts")
  if form.sampleMessages.filter({ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }).count < 2 {
    missing.append("Two example texts")
  }
  return missing
}

/// How a call reads in the Inbox, the call log and the CRM timeline (`describeCallForTimeline`).
func describeCallForTimeline(_ call: PhoneCall) -> String {
  // `Math.round` rounds a half up.
  let minutes = (call.durationSec ?? 0) != 0 ? max(1, Int((call.durationSec! / 60 + 0.5).rounded(.down))) : 0
  if call.status == "voicemail" {
    if let transcript = call.voicemail?.transcript, !transcript.isEmpty { return "Voicemail: \(transcript)" }
    return "Left a voicemail"
  }
  if call.status == "missed" || call.status == "no-answer" { return "Missed call" }
  let way = call.direction == "inbound" ? "Incoming call" : "Outgoing call"
  return minutes > 0 ? "\(way), \(minutes) min" : way
}

private func phoneFormatter(_ format: String) -> DateFormatter {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.dateFormat = format
  return formatter
}

/// "2:41 PM" today, "Mon 2:41 PM" this week, "Nov 3" before (`formatPhoneTime`), in the device's time zone as the
/// console's browser reads its own.
func formatPhoneTime(_ atMs: Double, nowMs: Double = Date().timeIntervalSince1970 * 1000, timeZone: TimeZone = .current) -> String {
  guard atMs != 0 else { return "" }
  let at = Date(timeIntervalSince1970: atMs / 1000)
  let now = Date(timeIntervalSince1970: nowMs / 1000)
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = timeZone
  let clock = phoneFormatter("h:mm a")
  clock.timeZone = timeZone
  let time = clock.string(from: at)
  if calendar.isDate(at, inSameDayAs: now) { return time }
  if nowMs - atMs < 6 * 24 * 60 * 60 * 1000 {
    let weekday = phoneFormatter("EEE")
    weekday.timeZone = timeZone
    return "\(weekday.string(from: at)) \(time)"
  }
  let day = phoneFormatter("MMM d")
  day.timeZone = timeZone
  return day.string(from: at)
}

/// The word an outbound text's line ends with (the Inbox's `statusWord`).
func phoneStatusWord(_ status: String) -> String {
  switch status {
  case "delivered": "Delivered"
  case "failed", "undelivered": "Not delivered"
  case "queued": "Sending"
  default: "Sent"
  }
}

/// The texting registration's state, as Setup's card subheader reads it (`STATUS_WORDS`).
let phoneComplianceStatusWords: [String: String] = [
  "draft": "Not sent yet",
  "submitted": "Sent to the carriers",
  "in-review": "Carriers are reviewing it",
  "approved": "Approved: texts deliver",
  "rejected": "Not approved",
]

/// Minutes after midnight as the hours field's "09:00" (Settings' `toClock`).
func toClock(_ minute: Int) -> String {
  let hours = (minute / 60) % 24
  return String(format: "%02d:%02d", hours, minute % 60)
}

/// "09:30" as minutes after midnight; anything unreadable counts as 0 (Settings' `fromClock`).
func fromClock(_ value: String) -> Int {
  let parts = value.split(separator: ":", omittingEmptySubsequences: false).map { part -> Double? in
    let text = part.trimmingCharacters(in: .whitespaces)
    return text.isEmpty ? 0 : Double(text)
  }
  let h = parts.first.flatMap { $0 }.flatMap { $0.isFinite ? $0 : nil } ?? 0
  let m = parts.count > 1 ? (parts[1].flatMap { $0.isFinite ? $0 : nil } ?? 0) : 0
  return Int(h * 60 + m)
}

/// A port request's state, as Setup's list reads it.
func phonePortStatusWord(_ status: String) -> String {
  status == "submitted" ? "requested" : status.replacingOccurrences(of: "-", with: " ", options: [], range: status.range(of: "-"))
}

/// The weekday names Settings lists, Sunday first.
let phoneDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

// MARK: Shapes (phone.types.ts, as the routes answer them)

private func object(_ value: JSONValue?) -> [String: JSONValue] {
  if case .object(let record) = value { return record }
  return [:]
}

private func text(_ value: JSONValue?) -> String { value?.stringValue ?? "" }

struct PhoneNumber: Identifiable, Equatable {
  let id: String
  let e164: String
  let kind: String
  let hostID: String
  let label: String

  init(_ raw: JSONValue?) {
    id = text(raw?["id"])
    e164 = text(raw?["e164"])
    kind = raw?["kind"]?.stringValue ?? "local"
    hostID = text(raw?["hostId"])
    label = text(raw?["label"])
  }
}

struct PhoneAvailableNumber: Identifiable, Equatable {
  var id: String { e164 }
  let e164: String
  let locality: String?
  let region: String?

  init(_ raw: JSONValue?) {
    e164 = text(raw?["e164"])
    locality = raw?["locality"]?.stringValue
    region = raw?["region"]?.stringValue
  }
}

struct PhoneThread: Identifiable, Equatable {
  let id: String
  let theirs: String
  let contactName: String?
  let lastMessageAtMs: Double
  let lastMessagePreview: String
  let lastDirection: String
  let unread: Int
  let optedOut: Bool
  let archived: Bool

  init(_ raw: JSONValue?) {
    id = text(raw?["id"])
    theirs = text(raw?["theirs"])
    contactName = raw?["contact"]?["name"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 }
    lastMessageAtMs = raw?["lastMessageAtMs"]?.numberValue ?? 0
    lastMessagePreview = text(raw?["lastMessagePreview"])
    lastDirection = text(raw?["lastDirection"])
    unread = Int(raw?["unread"]?.numberValue ?? 0)
    optedOut = raw?["optedOut"]?.boolValue ?? false
    archived = raw?["archived"]?.boolValue ?? false
  }

  /// The name the CRM matched, else the number.
  var title: String { contactName ?? formatPhoneForDisplay(theirs) }
}

struct PhoneMessage: Identifiable, Equatable {
  let id: String
  let direction: String
  let body: String
  let mediaURLs: [String]
  let status: String
  let atMs: Double
  let byName: String?

  init(_ raw: JSONValue?) {
    id = text(raw?["id"])
    direction = text(raw?["direction"])
    body = text(raw?["body"])
    mediaURLs = raw?["mediaUrls"]?.arrayValue?.compactMap(\.stringValue) ?? []
    status = text(raw?["status"])
    atMs = raw?["atMs"]?.numberValue ?? 0
    byName = raw?["byName"]?.stringValue
  }

  /// "2:41 PM", and for a text the team sent "· Sam Delivered" (the console's line under a bubble).
  var line: String {
    let time = formatPhoneTime(atMs)
    guard direction == "outbound" else { return time }
    let tail = " · \(byName ?? "") \(phoneStatusWord(status))"
    return time + tail.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
  }
}

struct PhoneVoicemail: Equatable {
  let durationSec: Double
  let transcript: String?
  let transcriptStatus: String?
}

struct PhoneCall: Identifiable, Equatable {
  let id: String
  let direction: String
  let theirs: String
  let status: String
  let startedAtMs: Double
  let durationSec: Double?
  let contactName: String?
  let voicemail: PhoneVoicemail?

  init(_ raw: JSONValue?) {
    id = text(raw?["id"])
    direction = text(raw?["direction"])
    theirs = text(raw?["theirs"])
    status = text(raw?["status"])
    startedAtMs = raw?["startedAtMs"]?.numberValue ?? 0
    durationSec = raw?["durationSec"]?.numberValue
    contactName = raw?["contact"]?["name"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 }
    if let mail = raw?["voicemail"], case .object = mail {
      voicemail = PhoneVoicemail(
        durationSec: mail["durationSec"]?.numberValue ?? 0, transcript: mail["transcript"]?.stringValue,
        transcriptStatus: mail["transcriptStatus"]?.stringValue)
    } else {
      voicemail = nil
    }
  }

  /// The call log's "What happened": Voicemail for a voicemail, else how the call reads.
  var whatHappened: String { status == "voicemail" ? "Voicemail" : describeCallForTimeline(self) }

  /// A voicemail's transcript, "Transcribing…" while it is written out, else its length.
  var voicemailLine: String? {
    guard let voicemail else { return nil }
    if let transcript = voicemail.transcript, !transcript.isEmpty { return transcript }
    if voicemail.transcriptStatus == "pending" { return "Transcribing…" }
    return "\(Int(voicemail.durationSec)) second message"
  }
}

struct PhoneOpenSpan: Equatable {
  var day: Int
  var openMinute: Int
  var closeMinute: Int

  var stored: JSONValue { ["day": .number(Double(day)), "openMinute": .number(Double(openMinute)), "closeMinute": .number(Double(closeMinute))] }
}

struct PhoneTemplate: Identifiable, Equatable {
  var id: String
  var label: String
  var body: String

  var stored: JSONValue { ["id": .string(id), "label": .string(label), "body": .string(body)] }
}

/// Phone's settings as the status route answers them; what Settings edits is overlaid on the rest when it saves, as
/// the console posts back the whole object it was given.
struct PhoneSettings: Equatable {
  var raw: [String: JSONValue]
  var timeZone: String
  var hours: [PhoneOpenSpan]
  var forwardTo: [String]
  var ringSeconds: Double
  var voicemailGreeting: String
  var closedGreeting: String
  var voicemailTranscription: Bool
  var missedCallText: String
  var templates: [PhoneTemplate]

  init(_ value: JSONValue?) {
    raw = object(value)
    timeZone = text(value?["timeZone"])
    hours = (value?["hours"]?.arrayValue ?? []).map {
      PhoneOpenSpan(
        day: Int($0["day"]?.numberValue ?? 0), openMinute: Int($0["openMinute"]?.numberValue ?? 0),
        closeMinute: Int($0["closeMinute"]?.numberValue ?? 0))
    }
    forwardTo = value?["forwardTo"]?.arrayValue?.compactMap(\.stringValue) ?? []
    ringSeconds = value?["ringSeconds"]?.numberValue ?? 25
    voicemailGreeting = text(value?["voicemailGreeting"])
    closedGreeting = text(value?["closedGreeting"])
    voicemailTranscription = value?["voicemailTranscription"]?.boolValue ?? false
    missedCallText = text(value?["missedCallText"])
    templates = (value?["templates"]?.arrayValue ?? []).map {
      PhoneTemplate(id: text($0["id"]), label: text($0["label"]), body: text($0["body"]))
    }
  }

  var stored: JSONValue {
    var all = raw
    all["timeZone"] = .string(timeZone)
    all["hours"] = .array(hours.map(\.stored))
    all["forwardTo"] = .array(forwardTo.map(JSONValue.string))
    all["ringSeconds"] = .number(ringSeconds)
    all["voicemailGreeting"] = .string(voicemailGreeting)
    all["closedGreeting"] = .string(closedGreeting)
    all["voicemailTranscription"] = .bool(voicemailTranscription)
    all["missedCallText"] = .string(missedCallText)
    all["templates"] = .array(templates.map(\.stored))
    return .object(all)
  }

  func span(_ day: Int) -> PhoneOpenSpan? { hours.first { $0.day == day } }

  /// A day ticked (9:00–17:00, as the console ticks one) or cleared, the list kept in day order.
  mutating func setSpan(_ day: Int, _ span: PhoneOpenSpan?) {
    hours = (hours.filter { $0.day != day } + (span.map { [$0] } ?? [])).sorted { $0.day < $1.day }
  }
}

/// A texting registration's form (`PhoneComplianceForm`). Read from a stored form, a missing field reads empty, as
/// the console's rules read an absent one.
struct PhoneComplianceForm: Equatable {
  var raw: [String: JSONValue] = [:]
  var kind = "a2p10dlc"
  var legalBusinessName = ""
  var ein = ""
  var businessType = ""
  var website = ""
  var street = ""
  var city = ""
  var region = ""
  var postalCode = ""
  var country = "US"
  var contactFirstName = ""
  var contactLastName = ""
  var contactEmail = ""
  var contactPhone = ""
  var useCaseDescription = ""
  var sampleMessages: [String] = []
  var optInDescription = ""
  var monthlyVolume: Double = 1000

  /// The console's `EMPTY_FORM`: an LLC, two empty example texts, 1,000 texts a month.
  static var empty: PhoneComplianceForm {
    var form = PhoneComplianceForm()
    form.businessType = "llc"
    form.sampleMessages = ["", ""]
    return form
  }

  init() {}

  init(_ value: JSONValue?) {
    raw = object(value)
    kind = value?["kind"]?.stringValue ?? kind
    legalBusinessName = text(value?["legalBusinessName"])
    ein = text(value?["ein"])
    businessType = text(value?["businessType"])
    website = text(value?["website"])
    street = text(value?["street"])
    city = text(value?["city"])
    region = text(value?["region"])
    postalCode = text(value?["postalCode"])
    country = value?["country"]?.stringValue ?? country
    contactFirstName = text(value?["contactFirstName"])
    contactLastName = text(value?["contactLastName"])
    contactEmail = text(value?["contactEmail"])
    contactPhone = text(value?["contactPhone"])
    useCaseDescription = text(value?["useCaseDescription"])
    sampleMessages = value?["sampleMessages"]?.arrayValue?.map { $0.stringValue ?? "" } ?? []
    optInDescription = text(value?["optInDescription"])
    monthlyVolume = value?["monthlyVolume"]?.numberValue ?? monthlyVolume
  }

  /// `{ ...EMPTY_FORM, ...saved.form, kind }`: the saved form over the empty one, its kind following the number.
  static func editing(_ saved: JSONValue?, numberKind: String) -> PhoneComplianceForm {
    var form = PhoneComplianceForm.empty
    let stored = object(saved)
    if !stored.isEmpty {
      let read = PhoneComplianceForm(saved)
      form = read
      if stored["businessType"] == nil { form.businessType = "llc" }
      if stored["sampleMessages"] == nil { form.sampleMessages = ["", ""] }
    }
    form.kind = numberKind == "tollFree" ? "tollFree" : "a2p10dlc"
    return form
  }

  var stored: JSONValue {
    var all = raw
    for (key, value) in [
      ("kind", kind), ("legalBusinessName", legalBusinessName), ("ein", ein), ("businessType", businessType), ("website", website),
      ("street", street), ("city", city), ("region", region), ("postalCode", postalCode), ("country", country),
      ("contactFirstName", contactFirstName), ("contactLastName", contactLastName), ("contactEmail", contactEmail),
      ("contactPhone", contactPhone), ("useCaseDescription", useCaseDescription), ("optInDescription", optInDescription),
    ] {
      all[key] = .string(value)
    }
    all["sampleMessages"] = .array(sampleMessages.map(JSONValue.string))
    all["monthlyVolume"] = .number(monthlyVolume)
    return .object(all)
  }
}

struct PhonePort: Identifiable, Equatable {
  let id: String
  let numbers: [String]
  let status: String

  init(_ raw: JSONValue?) {
    id = text(raw?["id"])
    numbers = raw?["numbers"]?.arrayValue?.compactMap(\.stringValue) ?? []
    status = text(raw?["status"])
  }

  /// "(830) 555-0142: requested".
  var line: String { "\(numbers.map(formatPhoneForDisplay).joined(separator: ", ")): \(phonePortStatusWord(status))" }
}

/// What `phone/status` answers: the hub reads it once and hands it to the section.
struct PhoneStatus: Equatable {
  let configured: Bool
  let numbers: [PhoneNumber]
  let complianceStatus: String?
  let complianceForm: JSONValue?
  let rejectionReason: String?
  let settings: PhoneSettings
  let ports: [PhonePort]
  let myCell: String?
  /// The server's `phone.manage` answer for the signed-in member.
  let canManage: Bool

  init(_ raw: JSONValue?) {
    configured = raw?["configured"]?.boolValue ?? false
    numbers = (raw?["numbers"]?.arrayValue ?? []).map(PhoneNumber.init)
    let compliance = raw?["compliance"]
    complianceStatus = compliance?["status"]?.stringValue
    complianceForm = compliance?["form"]
    rejectionReason = compliance?["rejectionReason"]?.stringValue
    settings = PhoneSettings(raw?["settings"])
    ports = (raw?["ports"]?.arrayValue ?? []).map(PhonePort.init)
    myCell = raw?["myCell"]?.stringValue
    canManage = raw?["canManage"]?.boolValue ?? false
  }

  /// The workspace's business number: the console's `status.numbers[0]`.
  var number: PhoneNumber? { numbers.first }
}

// MARK: Routes

/// A Phone route's refusal, with the stable reason the hub branches on (`PhoneRouteError`).
struct PhoneRouteError: Error, LocalizedError, Equatable {
  let message: String
  let reason: String
  let status: Int
  var errorDescription: String? { message }
}

/// How the console's `readAnswer` reads a refusal: the route's `error`, and `not-found` for a 404, else its `reason`.
func phoneRouteError(_ error: Error) -> PhoneRouteError {
  if let error = error as? PhoneRouteError { return error }
  guard let refusal = error as? ConsoleAPIError else {
    return PhoneRouteError(message: (error as? LocalizedError)?.errorDescription ?? String(describing: error), reason: "unreachable", status: 0)
  }
  return PhoneRouteError(
    message: refusal.body?["error"]?.stringValue ?? "Phone could not be reached. Try again.",
    reason: refusal.status == 404 ? "not-found" : refusal.body?["reason"]?.stringValue ?? "unreachable",
    status: refusal.status)
}

/// Phone's routes for one workspace, as the console's `usePhoneApi` calls them: a GET names the org in its query, a
/// POST in its body.
struct PhoneAPI {
  let api: ConsoleAPIClient
  let orgID: String

  private func get(_ route: String, _ query: [(String, String?)] = []) async throws -> JSONValue? {
    do { return try await api.request("/api/\(route)", query: [("orgId", orgID)] + query) } catch { throw phoneRouteError(error) }
  }

  @discardableResult
  private func post(_ route: String, _ fields: [String: JSONValue]) async throws -> JSONValue? {
    var all = fields
    all["orgId"] = .string(orgID)
    do { return try await api.request("/api/\(route)", method: .post, body: .object(all)) } catch { throw phoneRouteError(error) }
  }

  func status() async throws -> PhoneStatus { PhoneStatus(try await get("phone/status")) }

  func searchNumbers(kind: String, areaCode: String) async throws -> [PhoneAvailableNumber] {
    var fields: [String: JSONValue] = ["kind": .string(kind)]
    if !areaCode.isEmpty { fields["areaCode"] = .string(areaCode) }
    return (try await post("phone/numbers/search", fields)?["numbers"]?.arrayValue ?? []).map(PhoneAvailableNumber.init)
  }

  func buyNumber(e164: String, kind: String, hostID: String, label: String) async throws {
    try await post("phone/numbers/buy", ["e164": .string(e164), "kind": .string(kind), "hostId": .string(hostID), "label": .string(label)])
  }

  func releaseNumber(_ numberID: String) async throws { try await post("phone/numbers/release", ["numberId": .string(numberID)]) }

  func threads(archived: Bool) async throws -> [PhoneThread] {
    (try await get("phone/threads", archived ? [("archived", "1")] : [])?["threads"]?.arrayValue ?? []).map(PhoneThread.init)
  }

  func thread(_ threadID: String) async throws -> PhoneConversation {
    let answer = try await get("phone/thread", [("threadId", threadID)])
    return PhoneConversation(
      thread: PhoneThread(answer?["thread"]), messages: (answer?["messages"]?.arrayValue ?? []).map(PhoneMessage.init),
      calls: (answer?["calls"]?.arrayValue ?? []).map(PhoneCall.init))
  }

  func archiveThread(_ threadID: String, archived: Bool) async throws {
    try await post("phone/thread/archive", ["threadId": .string(threadID), "archived": .bool(archived)])
  }

  /// A reply in a conversation (`threadId`), or a new text (`to` from `numberId`); answers the conversation's id.
  @discardableResult
  func send(threadID: String? = nil, to: String? = nil, numberID: String? = nil, body: String) async throws -> String? {
    var fields: [String: JSONValue] = ["body": .string(body)]
    if let threadID { fields["threadId"] = .string(threadID) }
    if let to { fields["to"] = .string(to) }
    if let numberID { fields["numberId"] = .string(numberID) }
    return try await post("phone/messages/send", fields)?["thread"]?["id"]?.stringValue
  }

  func saveSettings(_ settings: PhoneSettings) async throws -> PhoneSettings {
    PhoneSettings(try await post("phone/settings", ["settings": settings.stored])?["settings"])
  }

  func saveCompliance(_ form: PhoneComplianceForm, submit: Bool) async throws {
    try await post("phone/compliance", ["form": form.stored, "submit": .bool(submit)])
  }

  func refreshCompliance() async throws { try await post("phone/compliance/refresh", [:]) }

  func requestPort(_ fields: [String: JSONValue]) async throws { try await post("phone/ports", fields) }

  func calls() async throws -> [PhoneCall] { (try await get("phone/calls")?["calls"]?.arrayValue ?? []).map(PhoneCall.init) }

  func placeCall(to: String, memberCell: String, numberID: String) async throws {
    try await post("phone/calls/place", ["to": .string(to), "memberCell": .string(memberCell), "numberId": .string(numberID)])
  }
}

/// One open conversation: its texts and the calls with the same number, in time order.
struct PhoneConversation: Equatable {
  let thread: PhoneThread
  let messages: [PhoneMessage]
  let calls: [PhoneCall]

  enum Entry: Identifiable, Equatable {
    case message(PhoneMessage)
    case call(PhoneCall)
    var id: String {
      switch self {
      case .message(let message): "m-\(message.id)"
      case .call(let call): "c-\(call.id)"
      }
    }
    var atMs: Double {
      switch self {
      case .message(let message): message.atMs
      case .call(let call): call.startedAtMs
      }
    }
  }

  var timeline: [Entry] {
    (messages.map(Entry.message) + calls.map(Entry.call)).enumerated()
      .sorted { $0.element.atMs != $1.element.atMs ? $0.element.atMs < $1.element.atMs : $0.offset < $1.offset }.map(\.element)
  }
}
