// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation

// BUILD FOR A CLIENT (AGL-3958, the console's `client-build-screen` and `app-utils/client-build.ts`), staff only: the
// one-screen build a workspace made with "Build for a client" lands on. The business details, the domain the owner
// wants (recorded, never bought here), the site with the photo link's QR, the build, then the preview to the owner's
// phone and the hand-off. Saved as it goes through `POST /api/admin/client-build`, so a reload, or a second phone,
// resumes at the first unfinished step. The Kotlin kit's ClientBuild.kt.

/// The screen (`/{org}/client-build`).
public let siteClientBuildScreen = "site.clientBuild"

/// How often the photo step asks how many photos have arrived (`CLIENT_BUILD_PHOTO_POLL_MS`).
let clientBuildPhotoPollSeconds: Double = 5
/// How long typing must pause before a domain search is asked (`DOMAIN_SEARCH_DELAY_MS`).
let clientBuildDomainSearchDelaySeconds: Double = 0.5
/// How long typing must pause before the site's address is checked (`SITE_ADDRESS_CHECK_DELAY_MS`).
let clientBuildAddressCheckDelaySeconds: Double = 0.4

// MARK: The business details

/// What staff ask the owner, once (`ClientBuildIntake`).
public struct ClientBuildIntake: Equatable, Sendable {
  public var businessName = ""
  public var whatTheyDo = ""
  public var towns = ""
  public var phone = ""
  public var email = ""
  public var hours = ""
  public var ownerWords = ""

  public init(
    businessName: String = "", whatTheyDo: String = "", towns: String = "", phone: String = "", email: String = "",
    hours: String = "", ownerWords: String = ""
  ) {
    self.businessName = businessName
    self.whatTheyDo = whatTheyDo
    self.towns = towns
    self.phone = phone
    self.email = email
    self.hours = hours
    self.ownerWords = ownerWords
  }

  init(json: JSONValue?) {
    self.init()
    for field in ClientBuildField.allCases { self[field] = json?[field.rawValue]?.stringValue ?? "" }
  }

  public subscript(field: ClientBuildField) -> String {
    get {
      switch field {
      case .businessName: businessName
      case .whatTheyDo: whatTheyDo
      case .towns: towns
      case .phone: phone
      case .email: email
      case .hours: hours
      case .ownerWords: ownerWords
      }
    }
    set {
      switch field {
      case .businessName: businessName = newValue
      case .whatTheyDo: whatTheyDo = newValue
      case .towns: towns = newValue
      case .phone: phone = newValue
      case .email: email = newValue
      case .hours: hours = newValue
      case .ownerWords: ownerWords = newValue
      }
    }
  }

  var json: JSONValue {
    .object(Dictionary(uniqueKeysWithValues: ClientBuildField.allCases.map { ($0.rawValue, JSONValue.string(self[$0])) }))
  }
}

/// The intake's fields in the order they are asked (`FIELDS`), with the console's label, placeholder and bound.
public enum ClientBuildField: String, CaseIterable, Sendable {
  case businessName, whatTheyDo, towns, phone, email, hours, ownerWords

  public var label: String {
    switch self {
    case .businessName: "Business name"
    case .whatTheyDo: "What they do"
    case .towns: "Towns they serve"
    case .phone: "Phone"
    case .email: "Email"
    case .hours: "Hours"
    case .ownerWords: "In the owner’s words"
    }
  }

  public var placeholder: String? {
    switch self {
    case .whatTheyDo: "A family plumbing business"
    case .towns: "Austin, Round Rock and Pflugerville"
    case .hours: "Mon–Fri 8am–5pm, Sat by appointment"
    case .ownerWords: "What makes the business theirs, as they tell it"
    default: nil
    }
  }

  public var required: Bool { self == .businessName || self == .whatTheyDo }
  public var multiline: Bool { self == .ownerWords }

  /// The longest each answer may be, in characters (`CLIENT_BUILD_LIMITS`).
  public var limit: Int {
    switch self {
    case .businessName, .whatTheyDo, .towns: 120
    case .phone: 32
    case .email: 254
    case .hours: 200
    case .ownerWords: 1_500
    }
  }
}

/// "1,500", as `toLocaleString('en-US')` writes a count.
func clientBuildCount(_ value: Int) -> String {
  let formatter = NumberFormatter()
  formatter.numberStyle = .decimal
  formatter.locale = Locale(identifier: "en_US")
  return formatter.string(from: NSNumber(value: value)) ?? String(value)
}

/// A phone as a text goes to it, E.164, or nil (`normalizePhone`, US and Canada inferred).
public func clientBuildPhone(_ input: String) -> String? {
  let raw = input.trimmingCharacters(in: .whitespacesAndNewlines)
  if raw.isEmpty { return nil }
  if raw.hasPrefix("+") {
    let digits = raw.dropFirst().filter { $0.isASCII && $0.isNumber }
    return (8...15).contains(digits.count) ? "+\(digits)" : nil
  }
  let digits = raw.filter { $0.isASCII && $0.isNumber }
  if digits.count == 10 { return "+1\(digits)" }
  if digits.count == 11 && digits.hasPrefix("1") { return "+\(digits)" }
  return nil
}

private let clientBuildEmailPattern = "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$"

/// Why each answer cannot be used, beside it (`clientBuildIntakeErrors`); an answer that is fine has no entry.
public func clientBuildIntakeErrors(_ intake: ClientBuildIntake) -> [ClientBuildField: String] {
  var errors: [ClientBuildField: String] = [:]
  let trimmed = { (field: ClientBuildField) in intake[field].trimmingCharacters(in: .whitespacesAndNewlines) }
  for field in ClientBuildField.allCases where trimmed(field).count > field.limit {
    errors[field] = "Keep this under \(clientBuildCount(field.limit)) characters."
  }
  if trimmed(.businessName).isEmpty, errors[.businessName] == nil { errors[.businessName] = "Name the business." }
  if trimmed(.whatTheyDo).isEmpty, errors[.whatTheyDo] == nil { errors[.whatTheyDo] = "Say what the business does." }
  let phone = trimmed(.phone)
  let email = trimmed(.email)
  if !phone.isEmpty, clientBuildPhone(phone) == nil, errors[.phone] == nil {
    errors[.phone] = "Type a phone number with its area code."
  }
  if !email.isEmpty, email.range(of: clientBuildEmailPattern, options: .regularExpression) == nil, errors[.email] == nil {
    errors[.email] = "Type an email address like name@example.com."
  }
  if phone.isEmpty && email.isEmpty, errors[.phone] == nil {
    errors[.phone] = "Add a phone or an email, so the owner gets the preview."
  }
  return errors
}

// MARK: The domain

/// What the owner chose on the Domain step (`ClientBuildDomain`): nothing is bought here.
public enum ClientBuildDomain: Equatable, Sendable {
  case free
  case register(name: String, firstYearUsd: Double, renewalUsd: Double)
  case own(name: String)

  init?(json: JSONValue?) {
    switch json?["choice"]?.stringValue {
    case "free": self = .free
    case "own":
      guard let name = json?["name"]?.stringValue else { return nil }
      self = .own(name: name)
    case "register":
      guard let name = json?["name"]?.stringValue, let first = json?["firstYearUsd"]?.numberValue,
        let renewal = json?["renewalUsd"]?.numberValue
      else { return nil }
      self = .register(name: name, firstYearUsd: first, renewalUsd: renewal)
    default: return nil
    }
  }

  var json: JSONValue {
    switch self {
    case .free: ["choice": "free"]
    case .own(let name): ["choice": "own", "name": .string(name)]
    case .register(let name, let first, let renewal):
      ["choice": "register", "name": .string(name), "firstYearUsd": .number(first), "renewalUsd": .number(renewal)]
    }
  }

  var choice: String {
    switch self {
    case .free: "free"
    case .register: "register"
    case .own: "own"
    }
  }

  var name: String? {
    switch self {
    case .free: nil
    case .register(let name, _, _), .own(let name): name
    }
  }
}

/// A domain name as typed, normalized, or nil when it is not one (`normalizeClientBuildDomainName`).
public func normalizeClientBuildDomainName(_ raw: String?) -> String? {
  guard let raw else { return nil }
  let name = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    .replacingOccurrences(of: "^[a-z]+://", with: "", options: .regularExpression)
    .replacingOccurrences(of: "^www\\.", with: "", options: .regularExpression)
    .replacingOccurrences(of: "[/?#].*$", with: "", options: .regularExpression)
    .replacingOccurrences(of: "\\.$", with: "", options: .regularExpression)
  let pattern = "^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$"
  return name.range(of: pattern, options: .regularExpression) != nil ? name : nil
}

/// "$12.99" (`formatDomainUsd`).
public func formatDomainUsd(_ amount: Double) -> String { String(format: "$%.2f", amount) }

/// "$12.99 the first year, then $18.99 a year": both prices together, always (`domainPriceText`).
public func domainPriceText(firstYearUsd: Double, renewalUsd: Double) -> String {
  firstYearUsd == renewalUsd
    ? "\(formatDomainUsd(firstYearUsd)) a year"
    : "\(formatDomainUsd(firstYearUsd)) the first year, then \(formatDomainUsd(renewalUsd)) a year"
}

/// A business name as a first search: "Harbor Plumbing LLC" → "harborplumbing" (the domain step's `slugQuery`).
public func clientBuildSlugQuery(_ name: String) -> String {
  String(
    name.lowercased()
      .replacingOccurrences(of: "\\b(llc|inc|co|ltd)\\b\\.?", with: "", options: .regularExpression)
      .replacingOccurrences(of: "[^a-z0-9]", with: "", options: .regularExpression)
      .prefix(40))
}

/// One name the domain search found (`PluginDomainSearchResult`).
public struct ClientBuildDomainResult: Equatable, Identifiable, Sendable {
  public let name: String
  public let available: Bool
  public let firstYearUsd: Double
  public let renewalUsd: Double
  public var id: String { name }

  public init(name: String, available: Bool, firstYearUsd: Double, renewalUsd: Double) {
    self.name = name
    self.available = available
    self.firstYearUsd = firstYearUsd
    self.renewalUsd = renewalUsd
  }

  init?(_ json: JSONValue) {
    guard let name = json["name"]?.stringValue else { return nil }
    self.init(
      name: name, available: json["available"]?.boolValue ?? false, firstYearUsd: json["firstYearUsd"]?.numberValue ?? 0,
      renewalUsd: json["renewalUsd"]?.numberValue ?? 0)
  }
}

/// What a domain search came to: the names, the provider being gone from this deployment, or the route's words.
public enum ClientBuildDomainSearch: Equatable, Sendable {
  case results([ClientBuildDomainResult])
  case unavailable
  case failed(String)
}

// MARK: The record

/// The plans a build may propose, and what they are called (`PLAN_LABELS`).
public let clientBuildPlanLabels: [String: String] = ["starter": "Starter", "pro": "Pro"]

/// What the owner is asked to buy, as the build leaves it for the hand-off (`ClientBuildIntent`).
public struct ClientBuildIntent: Equatable, Sendable {
  public var plan = "starter"
  public var addons: [String] = ["siteCare"]
  public var interval = "month"
  public var coupon: String?
  public var domain: (name: String, firstYearUsd: Double, renewalUsd: Double)?
  public var existingDomain: String?

  public init() {}

  init(json: JSONValue?) {
    if let plan = json?["plan"]?.stringValue, clientBuildPlanLabels[plan] != nil { self.plan = plan }
    addons = json?["addons"]?.arrayValue?.compactMap(\.stringValue) ?? []
    interval = json?["interval"]?.stringValue ?? "month"
    coupon = json?["coupon"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 }
    if let domain = json?["domain"], let name = domain["name"]?.stringValue {
      self.domain = (name, domain["firstYearUsd"]?.numberValue ?? 0, domain["renewalUsd"]?.numberValue ?? 0)
    }
    existingDomain = json?["existingDomain"]?.stringValue
  }

  public static func == (a: Self, b: Self) -> Bool {
    a.plan == b.plan && a.addons == b.addons && a.interval == b.interval && a.coupon == b.coupon
      && a.domain?.name == b.domain?.name && a.domain?.firstYearUsd == b.domain?.firstYearUsd
      && a.domain?.renewalUsd == b.domain?.renewalUsd && a.existingDomain == b.existingDomain
  }
}

/// "Proposes Starter with Site Care, billed monthly, and harborplumbing.com ($11.25 the first year, then $18.99 a
/// year), bought by the owner after they subscribe." — the Send step's Hand off line.
public func clientBuildHandoffSummary(_ intent: ClientBuildIntent) -> String {
  var text = "Proposes \(clientBuildPlanLabels[intent.plan] ?? intent.plan)"
  if intent.addons.contains("siteCare") { text += " with Site Care" }
  switch intent.interval {
  case "yearMonthly": text += ", yearly paid monthly (a 12-month commitment)"
  case "year": text += ", billed yearly"
  default: text += ", billed monthly"
  }
  if let domain = intent.domain {
    text +=
      ", and \(domain.name) (\(domainPriceText(firstYearUsd: domain.firstYearUsd, renewalUsd: domain.renewalUsd))), bought by the owner after they subscribe"
  }
  if let existing = intent.existingDomain { text += ", connecting \(existing)" }
  return text + "."
}

/// The build as it is stored (`ClientBuildRecord`), as the route answers it.
public struct ClientBuildRecord: Equatable, Sendable {
  public var intake: ClientBuildIntake
  public var domain: ClientBuildDomain?
  public var intent: ClientBuildIntent
  public var hostID: String?
  public var host: String?
  public var jobID: String?
  public var starter: Bool
  public var previewSentAt: Double?

  public init(
    intake: ClientBuildIntake = ClientBuildIntake(), domain: ClientBuildDomain? = nil, intent: ClientBuildIntent = ClientBuildIntent(),
    hostID: String? = nil, host: String? = nil, jobID: String? = nil, starter: Bool = false, previewSentAt: Double? = nil
  ) {
    self.intake = intake
    self.domain = domain
    self.intent = intent
    self.hostID = hostID
    self.host = host
    self.jobID = jobID
    self.starter = starter
    self.previewSentAt = previewSentAt
  }

  init?(json: JSONValue?) {
    guard let json, case .object = json else { return nil }
    self.init(
      intake: ClientBuildIntake(json: json["intake"]), domain: ClientBuildDomain(json: json["domain"]),
      intent: ClientBuildIntent(json: json["intent"]), hostID: json["hostId"]?.stringValue, host: json["host"]?.stringValue,
      jobID: json["jobId"]?.stringValue, starter: json["starter"]?.boolValue ?? false,
      previewSentAt: json["previewSentAt"]?.numberValue)
  }
}

/// The screen's steps, in order (`CLIENT_BUILD_STEPS`), each with its label (`STEP_LABELS`).
public enum ClientBuildStep: String, CaseIterable, Sendable {
  case details, domain, photos, build, send

  public var label: String {
    switch self {
    case .details: "Business details"
    case .domain: "Domain"
    case .photos: "Site and photos"
    case .build: "Build with AI"
    case .send: "Send the preview"
    }
  }
}

/// Where a stored build resumes: the first step it has not finished (`clientBuildResumeStep`).
public func clientBuildResumeStep(_ record: ClientBuildRecord?) -> ClientBuildStep {
  guard let record else { return .details }
  if record.domain == nil { return .domain }
  if record.hostID == nil || (record.jobID == nil && !record.starter) { return .photos }
  return .send
}

/// A finished step's answer, in one line under its label (`StepSummary`).
public func clientBuildStepSummary(_ step: ClientBuildStep, record: ClientBuildRecord?) -> String? {
  let text: String?
  switch step {
  case .details: text = record?.intake.businessName
  case .domain: text = record?.domain == .free ? "The free address for now" : record?.domain?.name
  case .photos: text = record?.host.map { "Site \($0)" }
  case .build: text = record?.jobID != nil ? "Started" : "The starter site"
  case .send: text = nil
  }
  return text?.isEmpty == false ? text : nil
}

/// The address the site is going to live at, as the owner is told it (`clientBuildSiteAddress`).
public func clientBuildSiteAddress(_ domain: ClientBuildDomain?, liveURL: String?) -> String? {
  if let domain, domain != .free, let name = domain.name { return name }
  return liveURL?.replacingOccurrences(of: "^https?://", with: "", options: .regularExpression)
}

/// What this deployment can do for the build (`capabilities`): a domain search, a text and an email.
public struct ClientBuildCapabilities: Equatable, Sendable {
  public var domainSearch = false
  public var text = false
  public var email = false

  public init(domainSearch: Bool = false, text: Bool = false, email: Bool = false) {
    self.domainSearch = domainSearch
    self.text = text
    self.email = email
  }
}

/// What a preview send came to, per channel (`PreviewOutcome`).
public struct ClientBuildPreviewOutcome: Equatable, Sendable {
  public let emailed: Bool
  public let text: String

  public init(emailed: Bool, text: String) {
    self.emailed = emailed
    self.text = text
  }

  public var sent: Bool { emailed || text == "sent" }
}

/// What the send came to, in one sentence (`previewOutcomeText`).
public func clientBuildPreviewOutcomeText(_ outcome: ClientBuildPreviewOutcome, phone: String, email: String) -> String {
  var parts: [String] = []
  if outcome.text == "sent" { parts.append("Texted to \(phone)") }
  if outcome.emailed { parts.append("emailed to \(email)") }
  let sent = parts.isEmpty ? "Nothing was sent." : "\(parts.joined(separator: " and "))."
  let textProblem: String
  switch outcome.text {
  case "invalid-number": textProblem = " The phone number could not be texted."
  case "suppressed": textProblem = " That number has opted out of texts."
  case "rate-limited": textProblem = " Texts are paused for this workspace for a moment."
  case "failed": textProblem = " The text could not be sent."
  case "unavailable" where !phone.isEmpty: textProblem = " Texting is not set up here."
  default: textProblem = ""
  }
  let emailProblem = !email.isEmpty && !outcome.emailed ? " The email could not be sent." : ""
  return sent.prefix(1).uppercased() + sent.dropFirst() + textProblem + emailProblem
}

/// The Send button's words (`SendStep`): again once sent, else by the channels that will carry it.
public func clientBuildSendLabel(sending: Bool, sentBefore: Bool, channels: [String]) -> String {
  if sending { return "Sending…" }
  if sentBefore { return "Send the preview again" }
  if channels.count == 2 { return "Text and email the preview" }
  return channels.first == "text" ? "Text the preview" : "Email the preview"
}

/// The channels the preview can go by: the details given that this deployment can send to.
public func clientBuildChannels(_ intake: ClientBuildIntake, _ capabilities: ClientBuildCapabilities) -> [String] {
  [
    !intake.phone.isEmpty && capabilities.text ? "text" : nil,
    !intake.email.isEmpty && capabilities.email ? "email" : nil,
  ].compactMap { $0 }
}

/// Why the preview cannot be sent yet, or nil (`blockedReason`).
public func clientBuildSendBlocked(published: Bool, channels: [String]) -> String? {
  if !published { return "The site is still being built." }
  if channels.isEmpty { return "Neither texting nor email is set up here for the details given." }
  return nil
}

// MARK: The routes

/// What the typed site address came to (`useSiteAddress`'s availability).
public enum ClientBuildAddressCheck: Equatable, Sendable {
  case idle, checking, available
  case taken(message: String, suggestions: [String])
}

/// What asking for the starter came to (`requestStarterSiteOutcome`).
public enum ClientBuildStarterOutcome: Equatable, Sendable {
  case provisioned, unchanged, failed
}

/// `POST /api/admin/client-build` and the routes the build calls beside it, as the signed-in staff member.
public struct ClientBuildAPI: Sendable {
  let api: ConsoleAPIClient
  let orgID: String

  public init(api: ConsoleAPIClient, orgID: String) {
    self.api = api
    self.orgID = orgID
  }

  private func call(_ fields: [String: Any?]) async throws -> JSONValue? {
    try await api.request("/api/admin/client-build", method: .post, body: jsonBody(["orgId": orgID].merging(fields) { $1 }))
  }

  /// The stored build (nil before the first save) and what this deployment can do for it.
  public func load() async throws -> (record: ClientBuildRecord?, capabilities: ClientBuildCapabilities) {
    let answer = try await call(["action": "get"])
    let caps = answer?["capabilities"]
    return (
      ClientBuildRecord(json: answer?["record"]),
      ClientBuildCapabilities(
        domainSearch: caps?["domainSearch"]?.boolValue ?? false, text: caps?["text"]?.boolValue ?? false,
        email: caps?["email"]?.boolValue ?? false)
    )
  }

  /// Saves the fields given over what is stored; answers the record as saved.
  public func save(_ patch: [String: Any?]) async throws -> ClientBuildRecord {
    var fields = patch
    fields["action"] = "save"
    guard let record = ClientBuildRecord(json: try await call(fields)?["record"]) else {
      throw ConsoleAPIError(status: 0, message: "The build could not be saved")
    }
    return record
  }

  /// Searches the names a domain provider has; nothing is bought here.
  public func searchDomains(_ query: String) async -> ClientBuildDomainSearch {
    do {
      let answer = try await call(["action": "search-domains", "query": query])
      return .results(answer?["results"]?.arrayValue?.compactMap(ClientBuildDomainResult.init) ?? [])
    } catch let error as ConsoleAPIError {
      if error.body?["unavailable"]?.boolValue == true { return .unavailable }
      return .failed(error.status == 0 ? "The search failed. Try again." : error.message)
    } catch {
      return .failed("The search failed. Try again.")
    }
  }

  /// Texts and emails the owner the site's link.
  public func sendPreview() async throws -> ClientBuildPreviewOutcome {
    let answer = try await call(["action": "send-preview"])
    return ClientBuildPreviewOutcome(emailed: answer?["emailed"]?.boolValue == true, text: answer?["text"]?.stringValue ?? "none")
  }

  /// Creates the site EMPTY (no `start`), as the build does: the photos land before any page.
  public func createSite(name: String, subdomain: String) async throws -> CreateSiteResult {
    do {
      let answer = try await api.request(
        "/api/hosts/create", method: .post, body: jsonBody(["displayName": name, "subdomain": subdomain, "orgId": orgID]))
      guard let hostID = answer?["hostId"]?.stringValue, !hostID.isEmpty else {
        throw ConsoleAPIError(status: 0, message: answer?["error"]?.stringValue ?? "The site could not be created")
      }
      return .created(hostID: hostID, subdomain: answer?["subdomain"]?.stringValue ?? subdomain)
    } catch let error as ConsoleAPIError where error.status == 409 {
      return .refused(message: error.message, suggestions: error.body?["suggestions"]?.arrayValue?.compactMap(\.stringValue) ?? [])
    }
  }

  /// Whether the typed address is free (`POST /api/hosts/validate-name`). Advisory: an outage says nothing.
  public func checkAddress(_ subdomain: String) async -> ClientBuildAddressCheck {
    let read: JSONValue? = try? await api.request(
      "/api/hosts/validate-name", method: .post, body: jsonBody(["subdomain": subdomain]))
    guard let answer = read else { return .idle }
    let taken = answer["subdomainTaken"]?.boolValue == true
    if taken || answer["subdomainBlocked"]?.boolValue == true {
      return .taken(
        message: taken ? "That address is taken" : "That address is not available",
        suggestions: answer["suggestions"]?.arrayValue?.compactMap(\.stringValue) ?? [])
    }
    return .available
  }

  /// Gives the site the starter (`POST /api/hosts/starter`, `requestStarterSiteOutcome`).
  public func requestStarter(hostID: String, style: String? = nil) async -> ClientBuildStarterOutcome {
    // In the style the guided start chose for it, when it chose one (AGL-4049).
    var fields: [String: Any?] = ["hostId": hostID]
    if let style, !style.isEmpty { fields["style"] = style }
    let read: JSONValue? = try? await api.request("/api/hosts/starter", method: .post, body: jsonBody(fields))
    guard let answer = read else { return .failed }
    switch answer["provisioned"]?.boolValue {
    case true: return .provisioned
    case false: return .unchanged
    default: return .failed
    }
  }
}
