// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynUI
import SwiftUI

// The build's hand-off (the console's `StaffOrgOwnerHandoff`, AGL-3466 and AGL-3956, opened on the build's intent,
// AGL-3958): the client is invited as the owner and the plan is proposed in the same act, through
// `POST /api/orgs/invites`. The header copies the bundle checkout link or shows its QR (`StaffBundleLinkActions`,
// `POST /api/admin/bundle-link`, AGL-3955); the dialog carries the bundle picker with each add-on's price
// (`StaffBundleFields`), the domain line (`StaffBundleDomainFields`) and the one-time website build fee
// (`StaffBuildFeeFields`, AGL-4244). Nothing changes until the owner accepts.

/// What the outgoing owner keeps (`OWNER_HANDOFF_PREVIOUS_OWNER_LABELS`).
public let clientBuildPreviousOwnerLabels: [(value: String, label: String)] = [
  ("stay", "Stay on as an admin after the handoff"),
  ("leave", "Leave after the handoff"),
]

/// `OWNER_HANDOFF_HINT`.
public let clientBuildHandoffHint =
  "They become the owner once they accept. Nothing changes until then, and the invitation reserves no seat."

/// The cadences a bundle bills on, as the console's toggle names them.
public let clientBuildIntervals: [(value: String, label: String)] = [
  ("year", "Yearly"), ("yearMonthly", "Yearly, paid monthly"), ("month", "Monthly"),
]

/// The longest note to the owner (`UPGRADE_PROPOSAL_NOTE_MAX`) and coupon (`BUNDLE_COUPON_MAX`).
let clientBuildNoteMax = 500
let clientBuildCouponMax = 64

/* ---------- the bundle (`bundle-intent.ts`) ---------- */

/// A number as JavaScript writes it in a template: 49, 12.5.
func bundleJSNumber(_ value: Double) -> String {
  value == value.rounded() && abs(value) < 1e15 ? String(Int(value)) : String(value)
}

/// Whether a plan sells an add-on at all: priced, with a ceiling above zero (`planSellsAddon`).
public func bundlePlanSells(_ kind: String, plan: String) -> Bool {
  BundleWords.unitUsd[plan]?[kind] != nil && (BundleWords.planMax[plan]?[kind] ?? 0) > 0
}

/// The add-ons a plan can carry: kinds it does not sell dropped, quantities held to its ceiling (`fitBundleAddonsToPlan`).
public func fitBundleAddons(_ addons: [String: Int], plan: String) -> [String: Int] {
  var fitted: [String: Int] = [:]
  for kind in BundleWords.kinds {
    let wanted = addons[kind] ?? 0
    guard wanted > 0, bundlePlanSells(kind, plan: plan) else { continue }
    fitted[kind] = min(wanted, BundleWords.planMax[plan]?[kind] ?? 0)
  }
  return fitted
}

/// "Needs Pro or higher" beside an add-on the chosen plan does not sell, or nil (the picker's `needsLabel`).
public func bundleAddonNeeds(_ kind: String, plan: String) -> String? {
  guard !bundlePlanSells(kind, plan: plan) else { return nil }
  let bigger = BundleWords.proposalPlans.drop(while: { $0 != plan }).dropFirst()
  return bigger.first { bundlePlanSells(kind, plan: $0) }.map { "Needs \(BundleWords.planLabels[$0] ?? $0) or higher" }
}

/// The kinds the picker lists for a plan: what it sells, and what a bigger plan sells (shown off, with the plan).
public func bundleListedAddons(plan: String) -> [String] {
  BundleWords.kinds.filter { bundlePlanSells($0, plan: plan) || bundleAddonNeeds($0, plan: plan) != nil }
}

/// "$49/mo", "$5/mo each", "5,000 credits a block · $10/mo each" (the picker's `priceLabel`); empty where unpriced.
public func bundleAddonPriceLabel(_ kind: String, plan: String) -> String {
  guard let unit = BundleWords.unitUsd[plan]?[kind] else { return "" }
  let each = BundleWords.toggles.contains(kind) ? "" : " each"
  return kind == "aiAddon"
    ? "\(clientBuildCount(BundleWords.creditsPerBlock)) credits a block · $\(bundleJSNumber(unit))/mo each"
    : "$\(bundleJSNumber(unit))/mo\(each)"
}

/// A counted add-on's field label: "Aglyn AI credit blocks", "Extra site".
public func bundleCountedLabel(_ kind: String) -> String {
  let label = BundleWords.labels[kind] ?? kind
  return kind == "aiAddon" ? "\(label)s" : label
}

/// A promotion code as a link carries it, or nil (`normalizeBundleCoupon`).
public func normalizeBundleCoupon(_ raw: String?) -> String? {
  guard let code = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !code.isEmpty, code.count <= clientBuildCouponMax,
    code.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil
  else { return nil }
  return code
}

/// "billed yearly" (`billingTermCadence`).
public func bundleCadence(_ interval: String) -> String {
  switch interval {
  case "year": return "billed yearly"
  case "yearMonthly": return "billed monthly on a 12-month commitment"
  default: return "billed monthly"
  }
}

/// "Starter with Site Care and 2 × Extra site, billed yearly, code BOOTH25" (`describeBundle`).
public func describeBundle(plan: String, addons: [String: Int], interval: String?, coupon: String?) -> String {
  let parts = BundleWords.kinds.compactMap { kind -> String? in
    let quantity = addons[kind] ?? 0
    guard quantity > 0 else { return nil }
    let label = BundleWords.labels[kind] ?? kind
    return quantity > 1 ? "\(quantity) × \(label)" : label
  }
  let joined =
    parts.isEmpty ? "" : parts.count == 1 ? " with \(parts[0])" : " with \(parts.dropLast().joined(separator: ", ")) and \(parts.last!)"
  let cadence = interval.map { ", \(bundleCadence($0))" } ?? ""
  let code = coupon.flatMap { $0.isEmpty ? nil : ", code \($0)" } ?? ""
  return "\(BundleWords.planLabels[plan] ?? plan)\(joined)\(cadence)\(code)"
}

/* ---------- the build fee (`build-fee.ts`) ---------- */

/// `BUILD_FEE_DEFAULT_LABEL`, `BUILD_FEE_LABEL_MAX`.
public let buildFeeDefaultLabel = "Website build"
let buildFeeLabelMax = 120

/// Dollars as staff type them ("350", "$1,250.50") as whole cents; nil when blank, NaN for anything else
/// (`buildFeeCentsFromDollars`).
public func buildFeeCents(fromDollars dollars: String) -> Double? {
  let cleaned = dollars.replacingOccurrences(of: "[$,\\s]", with: "", options: .regularExpression)
  if cleaned.isEmpty { return nil }
  guard cleaned.range(of: "^\\d+(\\.\\d{1,2})?$", options: .regularExpression) != nil, let value = Double(cleaned) else { return .nan }
  return (value * 100).rounded()
}

/// Why typed dollars cannot be a fee, or nil when they can or are blank (`buildFeeDraftProblem`).
public func buildFeeProblem(amount: String, label: String) -> String? {
  guard let cents = buildFeeCents(fromDollars: amount), cents != 0 else { return nil }
  if cents.isNaN || cents != cents.rounded() { return "The build fee must be a whole number of cents" }
  if cents < 100 || cents > 5_000_000 { return "The build fee must be between $1 and $50,000" }
  let collapsed = label.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
  if collapsed.count > buildFeeLabelMax { return "The build fee’s label is at most \(buildFeeLabelMax) characters" }
  return nil
}

/// "$350" or "$1,250.50" (`formatBuildFeeUsd`).
public func formatBuildFeeUsd(_ cents: Int) -> String {
  let whole = cents / 100
  let rest = abs(cents % 100)
  return rest == 0 ? "$\(clientBuildCount(whole))" : "$\(clientBuildCount(whole)).\(rest < 10 ? "0" : "")\(rest)"
}

/// "Website build, $350 one time" (`describeBuildFee`).
public func describeBuildFee(cents: Int, label: String) -> String { "\(label), \(formatBuildFeeUsd(cents)) one time" }

/// The plan line and a fee still due together (`withBuildFee`).
public func withBuildFee(_ summary: String, cents: Int?, label: String) -> String {
  guard let cents, cents > 0 else { return summary }
  return "\(summary), plus \(describeBuildFee(cents: cents, label: label))"
}

/// A Charge for work project as the warning reads it (`ChargeForWorkProjectSummary`).
public struct ChargeForWorkProject: Equatable, Sendable {
  public var title: String
  public var status: String
  public var priceUsd: Double
  public init(title: String, status: String, priceUsd: Double) {
    (self.title, self.status, self.priceUsd) = (title, status, priceUsd)
  }
}

/// `SITE_CARE_PROJECT_STATUS_LABELS`.
let chargeForWorkStatusLabels: [String: String] = [
  "quoted": "Quoted", "accepted": "Accepted, not invoiced", "invoiced": "Invoice sent", "deposit-paid": "Deposit paid",
  "launched": "Launched, balance invoiced", "paid": "Paid", "refunded": "Refunded",
]

/// The warning beside a build fee when the workspace has an open Charge for work quote (`chargeForWorkOverlapWarning`).
public func chargeForWorkOverlapWarning(_ projects: [ChargeForWorkProject]) -> String? {
  let open = projects.filter { $0.status == "quoted" || $0.status == "accepted" }
  guard !open.isEmpty else { return nil }
  let named = open.map { project in
    let status = chargeForWorkStatusLabels[project.status] ?? project.status
    return "\(project.title) \(formatBuildFeeUsd(Int((project.priceUsd * 100).rounded()))) (\(status.lowercased()))"
  }.joined(separator: "; ")
  return open.count == 1
    ? "This workspace has an open Charge for work quote, \(named). If it is the same build, withdraw it so the client is not billed twice."
    : "This workspace has open Charge for work quotes: \(named). If one is the same build, withdraw it so the client is not billed twice."
}

/* ---------- the draft ---------- */

/// A bundle as staff choose it (`BundleDraft`), with its optional build fee as typed.
public struct ClientBuildBundleDraft: Equatable, Sendable {
  public var plan: String
  public var interval: String
  public var addons: [String: Int]
  public var coupon: String
  public var feeAmount = ""
  public var feeLabel = ""

  /// The draft the build left for its hand-off (`bundleDraftFromClientBuildIntent`): no fee, which is never a default.
  public init(intent: ClientBuildIntent) {
    plan = intent.plan
    interval = intent.interval
    addons = fitBundleAddons(Dictionary(intent.addons.map { ($0, 1) }, uniquingKeysWith: max), plan: intent.plan)
    coupon = normalizeBundleCoupon(intent.coupon) ?? ""
  }

  /// A plan picked: the add-ons refitted to it.
  public mutating func setPlan(_ next: String) {
    plan = next
    addons = fitBundleAddons(addons, plan: next)
  }

  /// One add-on's quantity, held to the plan's ceiling; none removes it.
  public mutating func setQuantity(_ kind: String, _ quantity: Int) {
    if quantity > 0 { addons[kind] = min(quantity, BundleWords.planMax[plan]?[kind] ?? 0) } else { addons[kind] = nil }
  }

  public var feeProblem: String? { buildFeeProblem(amount: feeAmount, label: feeLabel) }

  /// The fee as the routes take it, or nil when the amount is blank (`buildFeeDraftBody`).
  public var fee: (cents: Int, label: String)? {
    guard let cents = buildFeeCents(fromDollars: feeAmount), !cents.isNaN else { return nil }
    return (Int(cents), feeLabel.trimmingCharacters(in: .whitespacesAndNewlines))
  }

  /// "Starter with Site Care, billed yearly", from the body.
  public var summary: String {
    describeBundle(plan: plan, addons: fitBundleAddons(addons, plan: plan), interval: interval, coupon: coupon.trimmingCharacters(in: .whitespaces))
  }

  /// The draft as the routes take it (`bundleDraftBody`): add-ons fitted, an empty coupon and no fee left out.
  public func body() -> [String: JSONValue] {
    var body: [String: JSONValue] = [
      "plan": .string(plan), "interval": .string(interval),
      "addons": .object(fitBundleAddons(addons, plan: plan).mapValues { .number(Double($0)) }),
    ]
    let coupon = coupon.trimmingCharacters(in: .whitespaces)
    if !coupon.isEmpty { body["coupon"] = .string(coupon) }
    if let fee { body["buildFee"] = ["amountCents": .number(Double(fee.cents)), "label": .string(fee.label)] }
    return body
  }

  /// The proposal the invitation carries: the body and a note.
  public func proposal(note: String) -> JSONValue {
    var body = body()
    let note = note.trimmingCharacters(in: .whitespacesAndNewlines)
    if !note.isEmpty { body["note"] = .string(note) }
    return .object(body)
  }

  /// The confirmation's bundle words: "Handoff with Starter with Site Care, billed yearly, plus Website build, $350 one
  /// time".
  public var handoffWhat: String { "Handoff with \(withBuildFee(summary, cents: fee?.cents, label: fee?.label ?? ""))" }
}

/* ---------- the domain line (`staff-bundle-link`) ---------- */

/// A domain chosen with the owner, as staff type it (`BundleDomainDraft`).
public struct ClientBuildBundleDomain: Equatable, Sendable {
  public var name = ""
  public var firstYear = ""
  public var renewal = ""
  public var hostID = ""

  public init() {}

  /// The domain line the build left (`bundleDomainFromClientBuildIntent`): the name to register with both prices.
  public init(intent: ClientBuildIntent, hostID: String?) {
    guard let domain = intent.domain else { return }
    name = domain.name
    firstYear = String(format: "%.2f", domain.firstYearUsd)
    renewal = String(format: "%.2f", domain.renewalUsd)
    self.hostID = hostID ?? ""
  }

  static func cents(_ dollars: String) -> Double {
    let cleaned = dollars.replacingOccurrences(of: "[$,\\s]", with: "", options: .regularExpression)
    if cleaned.isEmpty { return 0 }
    return Double(cleaned).map { ($0 * 100).rounded() } ?? .nan
  }

  /// Why the domain cannot go on a link yet, or nil (`bundleDomainProblem`).
  public var problem: String? {
    let typed = name.trimmingCharacters(in: .whitespaces)
    guard !typed.isEmpty else { return nil }
    if normalizeBundleDomain(typed) == nil { return "Enter a domain name, like example.com" }
    if !(Self.cents(firstYear) > 0) || !(Self.cents(renewal) > 0) { return "Enter both prices from the domain search" }
    if hostID.isEmpty { return "Choose the site the domain is for" }
    return nil
  }

  /// The domain as the mint route takes it, or nil when none is chosen (`bundleDomainBody`).
  public var body: JSONValue? {
    let typed = name.trimmingCharacters(in: .whitespaces)
    guard !typed.isEmpty else { return nil }
    return [
      "name": .string(typed), "firstYearCents": .number(Self.cents(firstYear)), "renewalCents": .number(Self.cents(renewal)),
      "hostId": .string(hostID),
    ]
  }
}

/// A domain name as a bundle carries it, or nil (`normalizeBundleDomain`).
public func normalizeBundleDomain(_ raw: String) -> String? {
  var name = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  name = name.replacingOccurrences(of: "^https?://", with: "", options: .regularExpression)
  name = name.replacingOccurrences(of: "/.*$", with: "", options: .regularExpression)
  if name.hasSuffix(".") { name.removeLast() }
  guard !name.isEmpty, name.count <= 253 else { return nil }
  let labels = name.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
  guard labels.count >= 2,
    labels.allSatisfy({ $0.range(of: "^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", options: .regularExpression) != nil }),
    labels.last!.range(of: "^[a-z]{2,63}$", options: .regularExpression) != nil
  else { return nil }
  return name
}

/// "$15.99" (`formatBundleCents`).
func formatBundleCents(_ cents: Double) -> String { String(format: "$%.2f", max(0, cents.rounded()) / 100) }

/// "example.com — $15.99 first year, renews yearly at $15.99" (`bundleDomainLine`).
public func bundleDomainLine(name: String, firstYearCents: Double, renewalCents: Double) -> String {
  "\(name) — \(formatBundleCents(firstYearCents)) first year, renews yearly at \(formatBundleCents(renewalCents))"
}

/// A link the mint route made: where it goes, until when, and what it proposes, as the QR sheet says it.
public struct MintedBundleLink: Equatable, Identifiable, Sendable {
  public var url: String
  public var expiresAt: Double
  public var summary: String
  public var domainLine: String?
  public var buildFeeLine: String?
  public var droppedAddons: Bool
  public var id: String { url }

  /// The route's answer read as the console's `mint` reads it.
  public init?(answer: JSONValue?, draft: ClientBuildBundleDraft) {
    guard let url = answer?["url"]?.stringValue else { return nil }
    self.url = url
    expiresAt = answer?["expiresAt"]?.numberValue ?? 0
    let intent = answer?["intent"]
    var addons: [String: Int] = [:]
    if case .object(let stored)? = intent?["addons"] {
      for (kind, value) in stored { addons[kind] = Int(value.numberValue ?? 0) }
    }
    summary = describeBundle(
      plan: intent?["plan"]?.stringValue ?? draft.plan, addons: addons, interval: intent?["interval"]?.stringValue,
      coupon: intent?["coupon"]?.stringValue)
    if let domain = answer?["domain"], let name = domain["name"]?.stringValue {
      domainLine = bundleDomainLine(
        name: name, firstYearCents: domain["firstYearCents"]?.numberValue ?? 0, renewalCents: domain["renewalCents"]?.numberValue ?? 0)
    }
    if let fee = answer?["buildFee"], let cents = fee["amountCents"]?.numberValue {
      buildFeeLine = describeBuildFee(cents: Int(cents), label: fee["label"]?.stringValue ?? "")
    }
    droppedAddons = !(answer?["droppedAddons"]?.arrayValue ?? []).isEmpty
  }
}

/* ---------- the routes ---------- */

/// Whether an address can be invited (the dialog's `EMAIL_PATTERN`).
public func clientBuildEmailValid(_ email: String) -> Bool {
  email.trimmingCharacters(in: .whitespacesAndNewlines).range(of: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$", options: .regularExpression) != nil
}

/// Sends the hand-off with its proposal; answers the confirmation the console's snackbar says.
public func sendClientBuildHandoff(
  _ api: ConsoleAPIClient, orgID: String, email: String, previousOwner: String, draft: ClientBuildBundleDraft, note: String
) async throws -> String {
  let address = email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  let answer = try await api.request(
    "/api/orgs/invites", method: .post,
    body: [
      "orgId": .string(orgID), "action": "create", "email": .string(address), "role": "owner",
      "handoff": ["previousOwner": .string(previousOwner)], "proposal": draft.proposal(note: note),
    ])
  let shown = email.trimmingCharacters(in: .whitespacesAndNewlines)
  return answer?["emailed"]?.boolValue == true
    ? "\(draft.handoffWhat) sent to \(shown) — email sent" : "\(draft.handoffWhat) sent to \(shown) — they'll see it when they sign in"
}

/// Whether this deployment sells domains (`GET /api/admin/bundle-link`); false when the read fails.
func clientBuildDomainsAvailable(_ api: ConsoleAPIClient) async -> Bool {
  let answer: JSONValue? = try? await api.request("/api/admin/bundle-link")
  return answer?["domainsAvailable"]?.boolValue == true
}

/// The workspace's Charge for work projects (`GET /api/admin/site-care/projects`); empty when the read fails.
func clientBuildChargeForWorkProjects(_ api: ConsoleAPIClient, orgID: String) async -> [ChargeForWorkProject] {
  let answer: JSONValue? = try? await api.request("/api/admin/site-care/projects", query: [("orgId", orgID)])
  return (answer?["projects"]?.arrayValue ?? []).compactMap { view in
    guard let project = view["project"], let title = project["title"]?.stringValue else { return nil }
    return ChargeForWorkProject(
      title: title, status: project["status"]?.stringValue ?? "", priceUsd: project["quote"]?["priceUsd"]?.numberValue ?? 0)
  }
}

/// Mints a fresh bundle link (`POST /api/admin/bundle-link`): one workspace, 24 hours, audited with the staff uid.
func mintClientBuildBundleLink(
  _ api: ConsoleAPIClient, orgID: String, draft: ClientBuildBundleDraft, domain: ClientBuildBundleDomain
) async -> Result<MintedBundleLink, ConsoleAPIError> {
  var body = draft.body()
  body["orgId"] = .string(orgID)
  if let line = domain.body { body["domain"] = line }
  do {
    let answer = try await api.request("/api/admin/bundle-link", method: .post, body: .object(body))
    guard let minted = MintedBundleLink(answer: answer, draft: draft) else {
      return .failure(ConsoleAPIError(status: 0, message: "The bundle link could not be made"))
    }
    return .success(minted)
  } catch let error as ConsoleAPIError {
    return .failure(ConsoleAPIError(status: error.status, message: error.body?["error"]?.stringValue ?? "The bundle link could not be made"))
  } catch {
    return .failure(ConsoleAPIError(status: 0, message: "The bundle link could not be made"))
  }
}

/* ---------- the sheet ---------- */

struct ClientBuildHandoffSheet: View {
  let api: ConsoleAPIClient
  let orgID: String
  let orgName: String?
  let intent: ClientBuildIntent
  /// The site the build made, for the domain line's "For the site".
  let site: (hostID: String, name: String)?
  let sent: (String) -> Void
  let cancel: () -> Void
  @State private var email = ""
  @State private var previousOwner = "stay"
  @State private var draft: ClientBuildBundleDraft
  @State private var domain: ClientBuildBundleDomain
  @State private var note = ""
  @State private var busy = false
  @State private var error: String?
  @State private var domainsAvailable: Bool?
  @State private var projects: [ChargeForWorkProject] = []
  @State private var minting = false
  @State private var linkNotice: (text: String, tone: AglynTone)?
  @State private var shown: MintedBundleLink?

  init(
    api: ConsoleAPIClient, orgID: String, orgName: String?, intent: ClientBuildIntent, site: (hostID: String, name: String)?,
    sent: @escaping (String) -> Void, cancel: @escaping () -> Void
  ) {
    self.api = api
    self.orgID = orgID
    self.orgName = orgName
    self.intent = intent
    self.site = site
    self.sent = sent
    self.cancel = cancel
    _draft = State(initialValue: ClientBuildBundleDraft(intent: intent))
    _domain = State(initialValue: ClientBuildBundleDomain(intent: intent, hostID: site?.hostID))
  }

  private var linkBlocked: String? { domain.problem ?? draft.feeProblem }

  var body: some View {
    NavigationStack {
      Form {
        linkSection
        Section {
          Text(clientBuildHandoffHint).font(AglynFont.subheadline).foregroundStyle(.secondary)
          if let error { AglynNotice(error, tone: .warning) { self.error = nil } }
          VStack(alignment: .leading, spacing: AglynSpace.half) {
            TextField("New owner's email", text: $email)
              .autocorrectionDisabled()
              #if os(iOS)
                .textInputAutocapitalization(.never)
                .keyboardType(.emailAddress)
              #endif
              .accessibilityIdentifier("client-build-handoff-email")
            if !email.trimmingCharacters(in: .whitespaces).isEmpty && !clientBuildEmailValid(email) {
              Text("Enter a valid email address").font(AglynFont.caption).foregroundStyle(AglynColor.error)
            }
          }
          Picker("Current owner", selection: $previousOwner) {
            ForEach(clientBuildPreviousOwnerLabels, id: \.value) { Text($0.label).tag($0.value) }
          }
          .disabled(busy)
        }
        bundleSections
        domainSection
        feeSection
      }
      .formStyle(.grouped)
      .disabled(busy)
      .navigationTitle("Hand off \(orgName ?? "this workspace")")
      #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel).disabled(busy) }
        ToolbarItem(placement: .confirmationAction) {
          Button(busy ? "Sending…" : "Hand off and propose") { send() }
            .disabled(busy || !clientBuildEmailValid(email) || draft.feeProblem != nil)
            .accessibilityIdentifier("client-build-handoff-send")
        }
      }
      .task {
        async let available = clientBuildDomainsAvailable(api)
        async let read = clientBuildChargeForWorkProjects(api, orgID: orgID)
        (domainsAvailable, projects) = await (available, read)
      }
      .sheet(item: $shown) { link in BundleLinkQRSheet(link: link) { shown = nil } }
    }
    .interactiveDismissDisabled(busy)
    .aglynSheetMinimumSize(width: 560, height: 720)
  }

  /// "Copy bundle link" and "QR" (`StaffBundleLinkActions`): each press mints a fresh link.
  private var linkSection: some View {
    Section {
      HStack(spacing: AglynSpace.one) {
        Button {
          mint(copy: true)
        } label: {
          Label("Copy bundle link", systemImage: "doc.on.doc")
        }
        .buttonStyle(.aglynSecondary)
        .accessibilityIdentifier("client-build-bundle-copy")
        Button {
          mint(copy: false)
        } label: {
          Label("QR", systemImage: "qrcode")
        }
        .buttonStyle(.aglynProminent)
        .accessibilityIdentifier("client-build-bundle-qr")
      }
      .disabled(minting || busy || linkBlocked != nil)
      .help(linkBlocked ?? "")
      if let linkNotice { AglynNotice(linkNotice.text, tone: linkNotice.tone) { self.linkNotice = nil } }
    }
  }

  /// The bundle picker (`StaffBundleFields`): plan, cadence, every add-on with its price, and a coupon.
  @ViewBuilder private var bundleSections: some View {
    Section {
      Text("The plan is proposed with the handoff: the email carries a link to Billing with all of it chosen, and accepting opens it.")
        .font(AglynFont.subheadline).foregroundStyle(.secondary)
      Picker("Plan", selection: Binding(get: { draft.plan }, set: { draft.setPlan($0) })) {
        ForEach(BundleWords.proposalPlans, id: \.self) { Text(BundleWords.planLabels[$0] ?? $0).tag($0) }
      }
      Picker("Billing cadence", selection: $draft.interval) {
        ForEach(clientBuildIntervals, id: \.value) { Text($0.label).tag($0.value) }
      }
      .pickerStyle(.segmented)
      if draft.interval == "yearMonthly" {
        Text(
          "The yearly price charged monthly, on a 12-month commitment the owner agrees to at checkout. Turn on \"Yearly plans paid monthly\" for this workspace first, under early access."
        )
        .font(AglynFont.caption).foregroundStyle(.secondary)
      }
    }
    Section("Add-ons") {
      let listed = bundleListedAddons(plan: draft.plan)
      ForEach(listed.filter { BundleWords.toggles.contains($0) }, id: \.self) { kind in
        let unsold = bundleAddonNeeds(kind, plan: draft.plan)
        Toggle(isOn: Binding(get: { (draft.addons[kind] ?? 0) > 0 }, set: { draft.setQuantity(kind, $0 ? 1 : 0) })) {
          Text(BundleWords.labels[kind] ?? kind)
            + Text(" · \(unsold ?? bundleAddonPriceLabel(kind, plan: draft.plan))").foregroundStyle(.secondary)
        }
        .disabled(unsold != nil)
      }
      ForEach(listed.filter { !BundleWords.toggles.contains($0) }, id: \.self) { kind in
        let unsold = bundleAddonNeeds(kind, plan: draft.plan)
        let most = BundleWords.planMax[draft.plan]?[kind] ?? 0
        VStack(alignment: .leading, spacing: 2) {
          Stepper(
            "\(bundleCountedLabel(kind)): \(unsold == nil ? draft.addons[kind] ?? 0 : 0)",
            value: Binding(get: { draft.addons[kind] ?? 0 }, set: { draft.setQuantity(kind, max(0, $0)) }), in: 0...max(most, 0))
          Text(unsold ?? bundleAddonPriceLabel(kind, plan: draft.plan)).font(AglynFont.caption).foregroundStyle(.secondary)
        }
        .disabled(unsold != nil)
      }
    }
    Section {
      VStack(alignment: .leading, spacing: AglynSpace.half) {
        TextField(
          "Coupon code (optional)",
          text: Binding(get: { draft.coupon }, set: { draft.coupon = String($0.filter { !$0.isWhitespace }.prefix(clientBuildCouponMax)) })
        )
        .autocorrectionDisabled()
        Text("A code from the staff Coupons page, applied at checkout.").font(AglynFont.caption).foregroundStyle(.secondary)
      }
      TextField(
        "Note to the owner (optional)", text: Binding(get: { note }, set: { note = String($0.prefix(clientBuildNoteMax)) }), axis: .vertical
      )
      .lineLimit(2...6)
    }
  }

  /// The optional domain line (`StaffBundleDomainFields`), off with why on a deployment that does not sell domains.
  private var domainSection: some View {
    Section("Domain (optional)") {
      if domainsAvailable == false {
        AglynNotice(
          "Buying a domain is not live on this deployment yet, so a link cannot carry one. The site hands off on its free address.",
          tone: .info)
      }
      Group {
        VStack(alignment: .leading, spacing: AglynSpace.half) {
          TextField("Domain name", text: Binding(get: { domain.name }, set: { domain.name = $0.trimmingCharacters(in: .whitespaces).lowercased() }), prompt: Text("example.com"))
            .autocorrectionDisabled()
            #if os(iOS)
              .textInputAutocapitalization(.never)
              .keyboardType(.URL)
            #endif
          Text(domain.problem ?? "Search it on the site’s Custom Domain page first; the price is checked again at purchase.")
            .font(AglynFont.caption).foregroundStyle(domain.problem != nil && !domain.name.isEmpty ? AglynColor.error : .secondary)
        }
        LabeledContent("First year") { TextField("First year", text: $domain.firstYear, prompt: Text("$")).multilineTextAlignment(.trailing) }
        LabeledContent("Renews yearly at") { TextField("Renews yearly at", text: $domain.renewal, prompt: Text("$")).multilineTextAlignment(.trailing) }
        Picker("For the site", selection: $domain.hostID) {
          Text("").tag("")
          if let site { Text(site.name).tag(site.hostID) }
        }
        .disabled(site == nil)
        if site == nil { Text("This workspace has no site yet.").font(AglynFont.caption).foregroundStyle(.secondary) }
      }
      .disabled(domainsAvailable != true)
      if let existing = intent.existingDomain {
        AglynNotice(
          "\(existing) is the owner’s own domain, so the link carries none to buy. Connect it with them on the site’s Custom Domain page.",
          tone: .info)
      }
    }
  }

  /// The optional one-time website build fee (`StaffBuildFeeFields`) and what the owner sees (`StaffBundleOwnerSummary`).
  private var feeSection: some View {
    Section("Website build fee (optional)") {
      VStack(alignment: .leading, spacing: AglynSpace.half) {
        LabeledContent("Amount") {
          TextField(
            "Amount",
            text: Binding(get: { draft.feeAmount }, set: { draft.feeAmount = $0.replacingOccurrences(of: "[^\\d.,$]", with: "", options: .regularExpression) }),
            prompt: Text("$")
          )
          .multilineTextAlignment(.trailing)
          #if os(iOS)
            .keyboardType(.decimalPad)
          #endif
          .accessibilityLabel("Website build fee amount")
        }
        Text(draft.feeProblem ?? "Charged once, with the first payment, plus sales tax.")
          .font(AglynFont.caption).foregroundStyle(draft.feeProblem != nil ? AglynColor.error : .secondary)
      }
      TextField(
        "Line the owner sees", text: Binding(get: { draft.feeLabel }, set: { draft.feeLabel = String($0.prefix(buildFeeLabelMax)) }),
        prompt: Text(buildFeeDefaultLabel))
      if draft.feeProblem == nil, draft.fee != nil, let overlap = chargeForWorkOverlapWarning(projects) {
        AglynNotice(overlap, tone: .warning)
      }
      VStack(alignment: .leading, spacing: 2) {
        Text("What the owner sees").font(AglynFont.caption).foregroundStyle(.secondary).textCase(.uppercase)
        Text(draft.summary).font(AglynFont.subheadline)
        let fee = draft.feeProblem == nil ? draft.fee : nil
        if let fee {
          Text(describeBuildFee(cents: fee.cents, label: fee.label.isEmpty ? buildFeeDefaultLabel : fee.label)).font(AglynFont.subheadline)
        }
        Text(
          fee != nil
            ? "Billing shows the total due today, the plan and the build fee with sales tax, before they pay."
            : "Billing shows the total due today, with sales tax, before they pay."
        )
        .font(AglynFont.caption).foregroundStyle(.secondary)
      }
      .accessibilityElement(children: .combine)
    }
  }

  private func mint(copy: Bool) {
    minting = true
    linkNotice = nil
    let (draft, domain) = (draft, domain)
    Task {
      defer { minting = false }
      switch await mintClientBuildBundleLink(api, orgID: orgID, draft: draft, domain: domain) {
      case .failure(let failure):
        linkNotice = (failure.message, .warning)
      case .success(let minted):
        if minted.droppedAddons { linkNotice = ("Some add-ons are not sold on this plan and were left off the link", .info) }
        if copy {
          AglynPasteboard.copy(minted.url)
          linkNotice = ("Bundle link copied. It works for 24 hours.", .success)
        } else {
          shown = minted
        }
      }
    }
  }

  private func send() {
    busy = true
    error = nil
    let (email, previousOwner, draft, note) = (email, previousOwner, draft, note)
    Task {
      defer { busy = false }
      do {
        sent(try await sendClientBuildHandoff(api, orgID: orgID, email: email, previousOwner: previousOwner, draft: draft, note: note))
      } catch {
        self.error = (error as? ConsoleAPIError)?.message ?? "The handoff could not be sent"
      }
    }
  }
}

/// "Scan to subscribe": the bundle link's QR for an owner standing in front of you, with what it proposes.
private struct BundleLinkQRSheet: View {
  let link: MintedBundleLink
  let done: () -> Void

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Text("The owner scans this with their phone, signs in, and Billing opens with everything chosen. One tap pays with the card they add.")
            .font(AglynFont.subheadline).foregroundStyle(.secondary)
          HStack {
            Spacer()
            AglynQRCode(link.url, size: 240, label: "Bundle checkout link QR code")
            Spacer()
          }
          Text(link.summary).font(AglynFont.strongSubheadline)
          if let line = link.domainLine { Text("Domain: \(line)").font(AglynFont.subheadline).foregroundStyle(.secondary) }
          if let fee = link.buildFeeLine {
            Text("\(fee), charged with the first payment, plus sales tax").font(AglynFont.subheadline).foregroundStyle(.secondary)
          }
          LabeledContent("Link") { Text(link.url).textSelection(.enabled).lineLimit(1).truncationMode(.middle) }
          Text("Works until \(Date(timeIntervalSince1970: link.expiresAt / 1000).formatted(date: .abbreviated, time: .shortened)).")
            .font(AglynFont.caption).foregroundStyle(.secondary)
        }
      }
      .formStyle(.grouped)
      .navigationTitle("Scan to subscribe")
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done", action: done) } }
    }
    .aglynSheetMinimumSize(width: 420, height: 620)
  }
}
