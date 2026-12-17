// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import Foundation

/*
 * AN AUDIENCE'S FILTERS (AGL-4305; the Kotlin plugin's `AudienceFilterModels.kt` holds the same), ported from the
 * console: the stored rule's normalizer and the saved-view translation from `dynamic-list-rule.ts` (replayed from
 * function-cases.generated.json by AudienceFilterTests), and the edit form's draft, its two conversions and the
 * sentences that read a rule back from `dynamic-list-rule-fields.tsx`. A rule is held as the plain values Firestore
 * stores, so what is saved is the shape the console writes.
 */

/// A stored rule (`orgs/{orgId}/lists/{listId}.rule`), as plain values.
typealias AudienceRule = [String: Any]

/// The silos a rule may draw people from, in the console's order (`DynamicListSource`).
let audienceSources = ["contacts", "leads", "siteMembers", "formSubmissions"]

/// How each silo reads on screen.
let audienceSourceLabels: [String: String] = [
  "contacts": "Contacts", "leads": "Leads", "siteMembers": "Site members", "formSubmissions": "Form submissions",
]

/// The same silos, lower-cased for the middle of a sentence.
let audienceSourcePhrases: [String: String] = [
  "contacts": "contacts", "leads": "leads", "siteMembers": "site members", "formSubmissions": "form submissions",
]

/// `DYNAMIC_LIST_CUSTOM_OPS`, in order.
let audienceCustomOps = ["eq", "neq", "contains", "gt", "lt", "set", "unset"]

/// The operators that compare against a value the clause carries.
let audienceValuedOps: Set<String> = ["eq", "neq", "contains", "gt", "lt"]

/// How each custom-field operator reads, as the verb of a clause.
let audienceCustomOpLabels: [String: String] = [
  "eq": "is", "neq": "is not", "contains": "contains", "gt": "is more than", "lt": "is less than", "set": "is set",
  "unset": "is not set",
]

/// The core's capture sources in `CONTACT_SOURCE_LABELS` order; their words come from the contract.
let audienceCaptureSourceOrder = ["form", "member", "order", "booking", "newsletter", "api", "manual", "import", "account"]

/// `labelContactSource`: a core source by its label, then a plugin's declared door (`waiver` reads "Waiver signed"),
/// any other word as itself.
func audienceSourceLabel(_ source: String) -> String {
  let word = source.trimmingCharacters(in: .whitespacesAndNewlines)
  return ContractValues.shared.nativeContactSourceLabels[word] ?? word
}

/// `listContactSourceOptions`: every source a filter can offer.
func audienceCaptureSourceOptions() -> [(value: String, label: String)] {
  let labels = ContractValues.shared.nativeContactSourceLabels
  let ordered = audienceCaptureSourceOrder.filter { labels[$0] != nil } + labels.keys.filter { !audienceCaptureSourceOrder.contains($0) }.sorted()
  return ordered.map { ($0, audienceSourceLabel($0)) }
}

/// A lifecycle stage by its label.
func audienceStageLabel(_ stage: String) -> String { ContractValues.shared.contactLifecycleStageLabels[stage] ?? stage }

// MARK: JavaScript's readings of a stored value

/// `typeof value === 'boolean'` for a value read from JSON or Firestore.
func audienceIsBool(_ value: Any?) -> Bool {
  guard let value, let number = value as? NSNumber else { return false }
  return CFGetTypeID(number) == CFBooleanGetTypeID()
}

/// `typeof value === 'number'`.
private func isNumber(_ value: Any?) -> Bool { value is NSNumber && !audienceIsBool(value) }

/// `Number(value)` for the values a rule can hold; nil where JavaScript answers NaN.
private func jsNumber(_ value: Any?) -> Double? {
  guard let value else { return nil }
  if value is NSNull { return 0 }
  if audienceIsBool(value) { return (value as? Bool) == true ? 1 : 0 }
  if let number = value as? NSNumber { return number.doubleValue }
  if let text = value as? String {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? 0 : Double(trimmed)
  }
  return nil
}

/// A number as JavaScript writes it (`String(5)` is `5`, not `5.0`).
func audienceNumberText(_ value: Double) -> String {
  if value.isFinite, value.rounded() == value, abs(value) < 1e21 { return String(Int64(value)) }
  return "\(value)"
}

/// `String(value ?? '')`.
private func jsString(_ value: Any?) -> String {
  guard let value, !(value is NSNull) else { return "" }
  if let text = value as? String { return text }
  if audienceIsBool(value) { return (value as? Bool) == true ? "true" : "false" }
  if let number = value as? NSNumber { return audienceNumberText(number.doubleValue) }
  return "\(value)"
}

/// The first `count` UTF-16 units of `text`, as `String.prototype.slice` counts.
private func jsPrefix(_ text: String, _ count: Int) -> String {
  text.utf16.count <= count ? text : String(decoding: Array(text.utf16.prefix(count)), as: UTF16.self)
}

private func jsTrim(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

/// A number as Firestore's web SDK stores it: a safe integer as an integer, anything else as a double.
func audienceStoredNumber(_ value: Double) -> Any {
  value.rounded() == value && abs(value) <= 9_007_199_254_740_991 && !(value == 0 && value.sign == .minus) ? Int64(value) as Any : value
}

private func asStringArray(_ value: Any?) -> [String] {
  guard let array = value as? [Any] else { return [] }
  return Array(array.map { jsTrim(jsString($0)) }.filter { !$0.isEmpty && $0.utf16.count <= 120 }.prefix(50))
}

private func asPositiveNumber(_ value: Any?) -> Double? {
  guard let parsed = jsNumber(value), parsed.isFinite, parsed >= 0 else { return nil }
  return parsed
}

/// `normalizeContainerIds`: strings only, trimmed, de-duplicated, at most twenty.
private func normalizeContainerIDs(_ raw: Any?) -> [String] {
  guard let array = raw as? [Any] else { return [] }
  var seen: [String] = []
  for entry in array {
    guard let text = entry as? String else { continue }
    let id = jsTrim(text)
    if id.isEmpty || seen.contains(id) { continue }
    seen.append(id)
    if seen.count >= 20 { break }
  }
  return seen
}

/// `normalizeContactFieldKey`: a custom field's stored key, or nil.
func audienceFieldKey(_ input: Any?) -> String? {
  var key = jsTrim(jsString(input)).lowercased()
  key = key.replacingOccurrences(of: #"[\s-]+"#, with: "_", options: .regularExpression)
  key = key.replacingOccurrences(of: "[^a-z0-9_]", with: "", options: .regularExpression)
  key = key.replacingOccurrences(of: "_+", with: "_", options: .regularExpression)
  key = key.replacingOccurrences(of: "^[^a-z]+", with: "", options: .regularExpression)
  key = key.replacingOccurrences(of: "_+$", with: "", options: .regularExpression)
  key = String(key.prefix(40))
  return key.range(of: "^[a-z][a-z0-9_]{0,39}$", options: .regularExpression) != nil ? key : nil
}

// MARK: The stored rule

/// `normalizeCustomClause`: a stored custom-field clause, or nil.
private func normalizeCustomClause(_ raw: Any?) -> [String: Any]? {
  let entry = raw as? [String: Any] ?? [:]
  guard let key = audienceFieldKey(entry["key"]), let op = entry["op"] as? String, audienceCustomOps.contains(op) else { return nil }
  if !audienceValuedOps.contains(op) { return ["key": key, "op": op] }
  let value = entry["value"]
  if let text = value as? String {
    let trimmed = jsPrefix(jsTrim(text), 500)
    return trimmed.isEmpty ? nil : ["key": key, "op": op, "value": trimmed]
  }
  if audienceIsBool(value) { return ["key": key, "op": op, "value": (value as? Bool) == true] }
  if isNumber(value), let number = (value as? NSNumber)?.doubleValue {
    return number.isFinite ? ["key": key, "op": op, "value": audienceStoredNumber(number)] : nil
  }
  return nil
}

/// `normalizeDimensions`: the filters shared by the rule and each of its OR branches.
private func normalizeDimensions(_ value: [String: Any]) -> [String: Any] {
  var out: [String: Any] = [:]
  func numbers(_ raw: Any?, _ keys: [String]) -> [String: Any] {
    let block = raw as? [String: Any] ?? [:]
    var result: [String: Any] = [:]
    for key in keys { if let number = asPositiveNumber(block[key]) { result[key] = audienceStoredNumber(number) } }
    return result
  }
  let behavior = numbers(value["behavior"], ["ordersCountAtLeast", "ltvCentsAtLeast", "lastPurchaseWithinDays", "noPurchaseForDays"])
  let engagement = numbers(value["engagement"], ["openedWithinDays", "clickedWithinDays", "notOpenedForDays", "notClickedForDays"])
  let references = ContractValues.shared.dynamicListMaxListReferences
  let lists: [(String, [String])] = [
    ("tags", asStringArray(value["tags"])),
    ("captureSources", asStringArray(value["captureSources"])),
    ("formNames", asStringArray(value["formNames"])),
    ("campaignIds", normalizeContainerIDs(value["campaignIds"])),
    ("inListIds", Array(asStringArray(value["inListIds"]).prefix(references))),
    ("notInListIds", Array(asStringArray(value["notInListIds"]).prefix(references))),
    ("ownerUids", asStringArray(value["ownerUids"])),
    ("lifecycleStages", asStringArray(value["lifecycleStages"]).filter { ContractValues.shared.nativeContactLifecycleStages.contains($0) }),
    ("companyIds", asStringArray(value["companyIds"])),
  ]
  for (key, list) in lists where !list.isEmpty { out[key] = list }
  for key in ["createdAfterMs", "createdBeforeMs", "engagedWithinDays"] {
    if let number = asPositiveNumber(value[key]) { out[key] = audienceStoredNumber(number) }
  }
  if !behavior.isEmpty { out["behavior"] = behavior }
  if !engagement.isEmpty { out["engagement"] = engagement }
  let custom = ((value["custom"] as? [Any]) ?? []).prefix(ContractValues.shared.dynamicListMaxCustomClauses).compactMap(normalizeCustomClause)
  if !custom.isEmpty { out["custom"] = custom }
  return out
}

/// `normalizeDynamicListRule`: a stored rule coerced to the shape the sweep evaluates.
func normalizeAudienceRule(_ stored: Any?) -> AudienceRule {
  let value = stored as? [String: Any] ?? [:]
  var rule: AudienceRule = ["sources": asStringArray(value["sources"]).filter(audienceSources.contains)]
  let segmentID = jsTrim(jsString(value["segmentId"]))
  if !segmentID.isEmpty { rule["segmentId"] = segmentID }
  let viewID = jsTrim(jsString(value["viewId"]))
  if !viewID.isEmpty { rule["viewId"] = viewID }
  if value["negate"] as? Bool == true, audienceIsBool(value["negate"]) { rule["negate"] = true }
  rule.merge(normalizeDimensions(value)) { _, new in new }
  // An empty OR branch matches everybody, so one would silently disable every branch beside it: dropped.
  let groups: [[String: Any]] = ((value["any"] as? [Any]) ?? []).prefix(ContractValues.shared.dynamicListMaxGroups).compactMap { raw in
    let entry = raw as? [String: Any] ?? [:]
    var group = normalizeDimensions(entry)
    if group.isEmpty { return nil }
    if entry["negate"] as? Bool == true, audienceIsBool(entry["negate"]) { group["negate"] = true }
    return group
  }
  if !groups.isEmpty { rule["any"] = groups }
  return rule
}

/// `dynamicListRuleIsEmpty`: a rule that draws from no silo selects nobody.
func audienceRuleIsEmpty(_ rule: AudienceRule) -> Bool { (rule["sources"] as? [String] ?? []).isEmpty }

// MARK: A saved Contacts view as an audience

/// One stored clause of a saved view (`CrmViewFilterClause`).
struct AudienceViewClause: Equatable {
  let field: String
  let op: String
  let value: String
}

/// `normalizeCrmViewFilters`: a stored view's filters, held to the clause shape.
func audienceViewClauses(_ value: Any?) -> [AudienceViewClause] {
  guard let array = value as? [Any] else { return [] }
  func text(_ raw: Any?, _ max: Int) -> String { (raw as? String).map { jsPrefix(jsTrim($0), max) } ?? "" }
  var clauses: [AudienceViewClause] = []
  for raw in array {
    let entry = raw as? [String: Any] ?? [:]
    let field = text(entry["field"], 80), op = text(entry["op"], 40), value = text(entry["value"], 500)
    if field.isEmpty || op.isEmpty { continue }
    if value.isEmpty && op != "isEmpty" && op != "isNotEmpty" { continue }
    clauses.append(AudienceViewClause(field: field, op: op, value: value))
    if clauses.count >= ContractValues.shared.crmViewMaxFilters { break }
  }
  return clauses
}

/// A view clause's day or instant, as `Date.parse` reads the filter bar's values.
private func viewInstant(_ text: String) -> Double? {
  if text.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil { return parseUtcDay(text).map(Double.init) }
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  if let date = formatter.date(from: text) { return (date.timeIntervalSince1970 * 1000).rounded() }
  formatter.formatOptions = [.withInternetDateTime]
  return formatter.date(from: text).map { ($0.timeIntervalSince1970 * 1000).rounded() }
}

private let customViewOps: [String: String] = [
  "equals": "eq", "is": "eq", "=": "eq", "doesNotEqual": "neq", "!=": "neq", "contains": "contains", ">": "gt", "<": "lt",
  "isNotEmpty": "set", "isEmpty": "unset",
]

/// `dynamicListDimensionsForCrmView`: a view's filters as one AND-block, and the clauses that could not be.
func audienceViewTranslation(_ filters: [AudienceViewClause]) -> (dimensions: [String: Any], unsupported: [AudienceViewClause]) {
  var dimensions: [String: Any] = [:]
  var unsupported: [AudienceViewClause] = []
  var behavior: [String: Any] = [:]
  var custom: [[String: Any]] = []
  func extend(_ key: String, _ values: [String]) { dimensions[key] = (dimensions[key] as? [String] ?? []) + values }
  let day = 86_400_000.0
  for clause in filters {
    let value = jsTrim(clause.value)
    let values: [String]? =
      clause.op == "isAnyOf"
      ? value.split(separator: ",", omittingEmptySubsequences: false).map { jsTrim(String($0)) }.filter { !$0.isEmpty }
      : ["equals", "is", "contains"].contains(clause.op) ? (value.isEmpty ? [] : [value]) : nil
    let prefix = "custom_"
    if clause.field.hasPrefix(prefix), clause.field.count > prefix.count {
      if let key = audienceFieldKey(String(clause.field.dropFirst(prefix.count))), let op = customViewOps[clause.op] {
        custom.append(op == "set" || op == "unset" ? ["key": key, "op": op] : ["key": key, "op": op, "value": value])
      } else {
        unsupported.append(clause)
      }
      continue
    }
    var carried = false
    switch clause.field {
    case "tags":
      if let values, !values.isEmpty { extend("tags", values.map { $0.lowercased() }); carried = true }
    case "source":
      if let values, !values.isEmpty, values.allSatisfy({ ContractValues.shared.nativeContactSourceLabels[$0] != nil }) {
        extend("captureSources", values)
        carried = true
      }
    case "ownerUid":
      if let values, !values.isEmpty { extend("ownerUids", values); carried = true }
    case "lifecycleStage":
      if let values, !values.isEmpty, values.allSatisfy(ContractValues.shared.nativeContactLifecycleStages.contains) {
        extend("lifecycleStages", values)
        carried = true
      }
    case "companyId":
      if let values, !values.isEmpty { extend("companyIds", values); carried = true }
    case "createdAt":
      if let at = viewInstant(value) {
        carried = true
        switch clause.op {
        case "after": dimensions["createdAfterMs"] = audienceStoredNumber(at + day)
        case "onOrAfter": dimensions["createdAfterMs"] = audienceStoredNumber(at)
        case "before": dimensions["createdBeforeMs"] = audienceStoredNumber(at)
        case "onOrBefore": dimensions["createdBeforeMs"] = audienceStoredNumber(at + day)
        case "is":
          dimensions["createdAfterMs"] = audienceStoredNumber(at)
          dimensions["createdBeforeMs"] = audienceStoredNumber(at + day)
        default: carried = false
        }
      }
    case "ordersCount", "ltvCents":
      if let amount = jsNumber(value), amount.isFinite, clause.op == ">=" || clause.op == ">" {
        behavior[clause.field == "ordersCount" ? "ordersCountAtLeast" : "ltvCentsAtLeast"] = audienceStoredNumber(clause.op == ">" ? amount + 1 : amount)
        carried = true
      }
    default: break
    }
    if !carried { unsupported.append(clause) }
  }
  if !behavior.isEmpty { dimensions["behavior"] = behavior }
  if !custom.isEmpty { dimensions["custom"] = custom }
  return (dimensions, unsupported)
}

/// Whether the audience picker offers a saved view: only one whose every filter an audience can carry.
func audienceViewIsOffered(_ filters: Any?) -> Bool { audienceViewTranslation(audienceViewClauses(filters)).unsupported.isEmpty }

// MARK: The edit form's draft

/// A custom clause's value, typed as the field types it.
enum AudienceValue: Equatable {
  case text(String)
  case number(Double)
  case bool(Bool)

  init?(_ raw: Any?) {
    if audienceIsBool(raw) {
      self = .bool((raw as? Bool) == true)
    } else if let number = raw as? NSNumber {
      self = .number(number.doubleValue)
    } else if let text = raw as? String {
      self = .text(text)
    } else {
      return nil
    }
  }

  /// `String(value)`.
  var text: String {
    switch self {
    case .text(let text): text
    case .number(let number): audienceNumberText(number)
    case .bool(let flag): flag ? "true" : "false"
    }
  }

  var plain: Any {
    switch self {
    case .text(let text): text
    case .number(let number): number
    case .bool(let flag): flag
    }
  }
}

/// One custom-field condition as the form holds it.
struct AudienceCustomClause: Equatable {
  var key: String
  var op: String
  var value: AudienceValue?

  var plain: [String: Any] {
    var out: [String: Any] = ["key": key, "op": op]
    if let value { out["value"] = value.plain }
    return out
  }
}

/// How the filters combine (`DynamicListRuleMatch`).
enum AudienceMatch: String, CaseIterable {
  case all, any, none

  var label: String {
    switch self {
    case .all: "All of the filters below"
    case .any: "Any one of the filters below"
    case .none: "Nobody matching all of them"
    }
  }
}

/// `DynamicListRuleDraft`: the rule as the controls hold it — what was typed, not what it means.
struct AudienceRuleDraft: Equatable {
  var sources: [String] = ["contacts"]
  var match: AudienceMatch = .all
  var segmentID = ""
  var viewID = ""
  var tags = ""
  var captureSources: [String] = []
  var formNames = ""
  var campaignIDs: [String] = []
  /// `yyyy-mm-dd`, read as UTC.
  var createdAfter = ""
  var createdBefore = ""
  var ordersCountAtLeast = ""
  /// Whole currency units; `audienceDraftToRule` is the only place this becomes cents.
  var ltvAtLeast = ""
  var lastPurchaseWithinDays = ""
  var noPurchaseForDays = ""
  var openedWithinDays = ""
  var clickedWithinDays = ""
  var notOpenedForDays = ""
  var notClickedForDays = ""
  var inListIDs: [String] = []
  var notInListIDs: [String] = []
  var ownerUIDs: [String] = []
  var lifecycleStages: [String] = []
  var companyIDs: [String] = []
  var custom: [AudienceCustomClause] = []
  var engagedWithinDays = ""
}

/// `splitRuleList`: comma-separated free text, trimmed, blanks dropped.
func audienceSplitList(_ value: String) -> [String] {
  value.split(separator: ",", omittingEmptySubsequences: false).map { jsTrim(String($0)) }.filter { !$0.isEmpty }
}

private func number(_ block: [String: Any], _ key: String) -> Double? {
  guard isNumber(block[key]) else { return nil }
  return (block[key] as? NSNumber)?.doubleValue
}

private func nested(_ block: [String: Any], _ group: String, _ key: String) -> Double? {
  (block[group] as? [String: Any]).flatMap { number($0, key) }
}

/// `ruleToDraft`: a stored rule as the controls show it — the union of every filter in it, wherever it is carried.
func audienceRuleToDraft(_ rule: AudienceRule) -> AudienceRuleDraft {
  let blocks = [rule] + (rule["any"] as? [[String: Any]] ?? [])
  func first(_ read: ([String: Any]) -> Double?) -> Double? {
    for block in blocks { if let value = read(block) { return value } }
    return nil
  }
  func list(_ key: String) -> [String] {
    var found: [String] = []
    for block in blocks { for entry in block[key] as? [String] ?? [] where !found.contains(entry) { found.append(entry) } }
    return found
  }
  func text(_ read: ([String: Any]) -> Double?) -> String { first(read).map(audienceNumberText) ?? "" }
  func day(_ key: String) -> String { first { number($0, key) }.flatMap { $0.isFinite ? utcDay(Int64($0)) : nil } ?? "" }
  var custom: [AudienceCustomClause] = []
  for block in blocks {
    for raw in block["custom"] as? [[String: Any]] ?? [] {
      let clause = AudienceCustomClause(key: raw["key"] as? String ?? "", op: raw["op"] as? String ?? "", value: AudienceValue(raw["value"]))
      if !custom.contains(clause) { custom.append(clause) }
    }
  }
  let any = (rule["any"] as? [Any])?.isEmpty == false
  return AudienceRuleDraft(
    sources: rule["sources"] as? [String] ?? [],
    match: any ? .any : (rule["negate"] as? Bool == true ? .none : .all),
    segmentID: rule["segmentId"] as? String ?? "",
    viewID: rule["viewId"] as? String ?? "",
    tags: list("tags").joined(separator: ", "),
    captureSources: list("captureSources"),
    formNames: list("formNames").joined(separator: ", "),
    campaignIDs: list("campaignIds"),
    createdAfter: day("createdAfterMs"),
    createdBefore: day("createdBeforeMs"),
    ordersCountAtLeast: text { nested($0, "behavior", "ordersCountAtLeast") },
    ltvAtLeast: first { nested($0, "behavior", "ltvCentsAtLeast") }.map { audienceNumberText($0 / 100) } ?? "",
    lastPurchaseWithinDays: text { nested($0, "behavior", "lastPurchaseWithinDays") },
    noPurchaseForDays: text { nested($0, "behavior", "noPurchaseForDays") },
    openedWithinDays: text { nested($0, "engagement", "openedWithinDays") },
    clickedWithinDays: text { nested($0, "engagement", "clickedWithinDays") },
    notOpenedForDays: text { nested($0, "engagement", "notOpenedForDays") },
    notClickedForDays: text { nested($0, "engagement", "notClickedForDays") },
    inListIDs: list("inListIds"),
    notInListIDs: list("notInListIds"),
    ownerUIDs: list("ownerUids"),
    lifecycleStages: list("lifecycleStages"),
    companyIDs: list("companyIds"),
    custom: custom,
    engagedWithinDays: text { number($0, "engagedWithinDays") }
  )
}

/// `typedNumber`: a typed number, or nothing — an empty box is not zero.
private func typedNumber(_ value: String) -> Double? {
  let trimmed = jsTrim(value)
  guard !trimmed.isEmpty, let parsed = Double(trimmed), parsed.isFinite, parsed >= 0 else { return nil }
  return parsed
}

/// `draftDimensions`: each filter of the draft as the smallest block it can live in.
private func draftBlocks(_ draft: AudienceRuleDraft) -> [[String: Any]] {
  var blocks: [[String: Any]] = []
  let tags = audienceSplitList(draft.tags)
  if !tags.isEmpty { blocks.append(["tags": tags]) }
  if !draft.captureSources.isEmpty { blocks.append(["captureSources": draft.captureSources]) }
  let formNames = audienceSplitList(draft.formNames)
  if !formNames.isEmpty { blocks.append(["formNames": formNames]) }
  if !draft.campaignIDs.isEmpty { blocks.append(["campaignIds": draft.campaignIDs]) }
  if !draft.createdAfter.isEmpty, let at = parseUtcDay(draft.createdAfter) { blocks.append(["createdAfterMs": Double(at)]) }
  if !draft.createdBefore.isEmpty, let at = parseUtcDay(draft.createdBefore) { blocks.append(["createdBeforeMs": Double(at)]) }
  if let value = typedNumber(draft.ordersCountAtLeast) { blocks.append(["behavior": ["ordersCountAtLeast": value]]) }
  // Whole units in, cents out — rounded as `Math.round` rounds.
  if let value = typedNumber(draft.ltvAtLeast) { blocks.append(["behavior": ["ltvCentsAtLeast": (value * 100 + 0.5).rounded(.down)]]) }
  if let value = typedNumber(draft.lastPurchaseWithinDays) { blocks.append(["behavior": ["lastPurchaseWithinDays": value]]) }
  if let value = typedNumber(draft.noPurchaseForDays) { blocks.append(["behavior": ["noPurchaseForDays": value]]) }
  if let value = typedNumber(draft.openedWithinDays) { blocks.append(["engagement": ["openedWithinDays": value]]) }
  if let value = typedNumber(draft.clickedWithinDays) { blocks.append(["engagement": ["clickedWithinDays": value]]) }
  if let value = typedNumber(draft.notOpenedForDays) { blocks.append(["engagement": ["notOpenedForDays": value]]) }
  if let value = typedNumber(draft.notClickedForDays) { blocks.append(["engagement": ["notClickedForDays": value]]) }
  if !draft.inListIDs.isEmpty { blocks.append(["inListIds": draft.inListIDs]) }
  if !draft.notInListIDs.isEmpty { blocks.append(["notInListIds": draft.notInListIDs]) }
  if !draft.ownerUIDs.isEmpty { blocks.append(["ownerUids": draft.ownerUIDs]) }
  if !draft.lifecycleStages.isEmpty { blocks.append(["lifecycleStages": draft.lifecycleStages]) }
  if !draft.companyIDs.isEmpty { blocks.append(["companyIds": draft.companyIDs]) }
  if let value = typedNumber(draft.engagedWithinDays) { blocks.append(["engagedWithinDays": value]) }
  // One block per condition row, so "any one of the filters" reads each row as a filter of its own.
  for clause in draft.custom { blocks.append(["custom": [clause.plain]]) }
  return blocks
}

/// `mergeDimensions`: the blocks as one AND-block, `behavior` and `engagement` merged at depth and `custom` joined.
private func mergeBlocks(_ blocks: [[String: Any]]) -> [String: Any] {
  var merged: [String: Any] = [:]
  for block in blocks {
    for (key, value) in block {
      switch key {
      case "behavior", "engagement":
        merged[key] = (merged[key] as? [String: Any] ?? [:]).merging(value as? [String: Any] ?? [:]) { _, new in new }
      case "custom": merged[key] = (merged[key] as? [Any] ?? []) + (value as? [Any] ?? [])
      default: merged[key] = value
      }
    }
  }
  return merged
}

/// `draftToRule`: what the controls mean, coerced by the function the sweep reads the rule through.
func audienceDraftToRule(_ draft: AudienceRuleDraft) -> AudienceRule {
  let blocks = draftBlocks(draft)
  var input: [String: Any] = ["sources": draft.sources]
  if !draft.segmentID.isEmpty { input["segmentId"] = draft.segmentID }
  if !draft.viewID.isEmpty { input["viewId"] = draft.viewID }
  if draft.match == .any {
    input["any"] = blocks
  } else {
    input.merge(mergeBlocks(blocks)) { _, new in new }
    // `none` over no filters would exclude everyone, so the flag is written only when there is something to invert.
    if draft.match == .none && !blocks.isEmpty { input["negate"] = true }
  }
  return normalizeAudienceRule(input)
}

// MARK: The rule, read back

/// `DynamicListRuleNames`: names for the ids a rule stores, so a clause names an audience rather than an id.
struct AudienceRuleNames {
  var lists: [String: String] = [:]
  var segments: [String: String] = [:]
  var views: [String: String] = [:]
  var campaigns: [String: String] = [:]
  var members: [String: String] = [:]
  var companies: [String: String] = [:]
  var fields: [String: String] = [:]
}

private func named(_ id: String, _ names: [String: String]) -> String { names[id].flatMap { $0.isEmpty ? nil : $0 } ?? id }

private func describeCustomClause(_ raw: [String: Any], _ names: AudienceRuleNames) -> String {
  let op = raw["op"] as? String ?? ""
  let field = named(raw["key"] as? String ?? "", names.fields)
  let verb = audienceCustomOpLabels[op] ?? op
  if op == "set" || op == "unset" { return "\(field) \(verb)" }
  let value = AudienceValue(raw["value"])?.text ?? ""
  return op == "neq" ? "\(field) \(verb) \(value) (a blank does not count)" : "\(field) \(verb) \(value)"
}

/// `describeDimensions`: one AND-block as clauses, each naming a filter that is set.
private func describeDimensions(_ rule: [String: Any], _ names: AudienceRuleNames) -> [String] {
  var clauses: [String] = []
  func strings(_ key: String) -> [String] { rule[key] as? [String] ?? [] }
  func days(_ key: String) -> String { utcDay(Int64(number(rule, key) ?? 0)) }
  if !strings("tags").isEmpty { clauses.append("Tagged any of: \(strings("tags").joined(separator: ", ")).") }
  if !strings("captureSources").isEmpty {
    clauses.append("Captured by: \(strings("captureSources").map(audienceSourceLabel).joined(separator: ", ")).")
  }
  if !strings("formNames").isEmpty { clauses.append("Submitted any of: \(strings("formNames").joined(separator: ", ")).") }
  if !strings("campaignIds").isEmpty {
    clauses.append(
      "Filed under any of these campaigns: \(strings("campaignIds").map { named($0, names.campaigns) }.joined(separator: ", ")) — contacts and form submissions only."
    )
  }
  if number(rule, "createdAfterMs") != nil { clauses.append("Created on or after \(days("createdAfterMs")).") }
  if number(rule, "createdBeforeMs") != nil { clauses.append("Created before \(days("createdBeforeMs")).") }
  if let value = nested(rule, "behavior", "ordersCountAtLeast") { clauses.append("At least \(audienceNumberText(value)) orders.") }
  if let value = nested(rule, "behavior", "ltvCentsAtLeast") { clauses.append("Spent at least \(audienceNumberText(value / 100)).") }
  if let value = nested(rule, "behavior", "lastPurchaseWithinDays") {
    clauses.append("Bought within the last \(audienceNumberText(value)) days.")
  }
  if let value = nested(rule, "behavior", "noPurchaseForDays") { clauses.append("Has bought nothing for \(audienceNumberText(value)) days.") }
  if let value = nested(rule, "engagement", "openedWithinDays") {
    clauses.append("Opened one of your emails in the last \(audienceNumberText(value)) days.")
  }
  if let value = nested(rule, "engagement", "clickedWithinDays") {
    clauses.append("Clicked a link in one of your emails in the last \(audienceNumberText(value)) days.")
  }
  if let value = nested(rule, "engagement", "notOpenedForDays") {
    clauses.append("Has opened nothing for \(audienceNumberText(value)) days, or never opened anything.")
  }
  if let value = nested(rule, "engagement", "notClickedForDays") {
    clauses.append("Has clicked nothing for \(audienceNumberText(value)) days, or never clicked anything.")
  }
  if !strings("inListIds").isEmpty { clauses.append("Already on: \(strings("inListIds").map { named($0, names.lists) }.joined(separator: ", ")).") }
  if !strings("notInListIds").isEmpty { clauses.append("Not on: \(strings("notInListIds").map { named($0, names.lists) }.joined(separator: ", ")).") }
  if !strings("ownerUids").isEmpty { clauses.append("Owned by: \(strings("ownerUids").map { named($0, names.members) }.joined(separator: ", ")).") }
  if !strings("lifecycleStages").isEmpty { clauses.append("In stage: \(strings("lifecycleStages").map(audienceStageLabel).joined(separator: ", ")).") }
  if !strings("companyIds").isEmpty { clauses.append("At company: \(strings("companyIds").map { named($0, names.companies) }.joined(separator: ", ")).") }
  if let value = number(rule, "engagedWithinDays") {
    clauses.append("Opened or clicked one of your campaigns in the last \(audienceNumberText(value)) days.")
  }
  for clause in rule["custom"] as? [[String: Any]] ?? [] { clauses.append("\(describeCustomClause(clause, names)).") }
  return clauses
}

private func dropPeriod(_ clause: String) -> String { clause.hasSuffix(".") ? String(clause.dropLast()) : clause }

/// `describeDynamicListRule`: the rule, in the sentences the console reads it back in.
func describeAudienceRule(_ rule: AudienceRule, names: AudienceRuleNames = AudienceRuleNames()) -> [String] {
  var clauses: [String] = []
  let sources = rule["sources"] as? [String] ?? []
  clauses.append(
    sources.isEmpty
      ? "Draws from nothing, so it matches nobody."
      : "Draws from \(sources.map { audienceSourcePhrases[$0] ?? $0 }.joined(separator: ", "))."
  )
  if let segment = rule["segmentId"] as? String, !segment.isEmpty { clauses.append("Reuses saved segment \(named(segment, names.segments)).") }
  if let view = rule["viewId"] as? String, !view.isEmpty { clauses.append("Reuses saved view \(named(view, names.views)).") }
  let own = describeDimensions(rule, names)
  if rule["negate"] as? Bool == true && !own.isEmpty {
    clauses.append("Excludes anyone matching all of: \(own.map(dropPeriod).joined(separator: "; ")).")
  } else {
    clauses.append(contentsOf: own)
  }
  let branches = (rule["any"] as? [[String: Any]] ?? []).compactMap { group -> String? in
    let inner = describeDimensions(group, names)
    if inner.isEmpty { return nil }
    let joined = inner.map { dropPeriod($0).lowercased() }.joined(separator: " and ")
    return group["negate"] as? Bool == true ? "not (\(joined))" : joined
  }
  if !branches.isEmpty { clauses.append("And at least one of these: \(branches.joined(separator: "; or ")).") }
  return clauses
}

// MARK: Finding people for a fixed audience

/// What `email/list-rule-preview` found (`FoundPeople` in `list-members-panel.tsx`): how many the filters matched, the
/// batch one add can carry, and the same consent readout the typed path reads.
struct FoundPeople: Equatable {
  /// People the filters matched — NOT the length of `emails`.
  var matched = 0
  /// `emails` is one batch of a larger match.
  var truncated = false
  /// False when the scan hit its budget, so `matched` is itself a floor.
  var complete = true
  var emails: [String] = []
  /// The hard refusals only, as "input — summary": an address that merely needs the attestation is not one.
  var refusals: [String] = []
  var optedIn = 0
  var needAttestation = 0
  var refused = 0

  init(matched: Int = 0, truncated: Bool = false, complete: Bool = true, emails: [String] = [], refusals: [String] = [],
       optedIn: Int = 0, needAttestation: Int = 0, refused: Int = 0) {
    self.matched = matched
    self.truncated = truncated
    self.complete = complete
    self.emails = emails
    self.refusals = refusals
    self.optedIn = optedIn
    self.needAttestation = needAttestation
    self.refused = refused
  }

  init(_ answer: JSONValue?) {
    func count(_ key: String) -> Int { Int(answer?[key]?.numberValue ?? 0) }
    matched = count("matched")
    truncated = answer?["truncated"]?.boolValue == true
    complete = answer?["complete"]?.boolValue != false
    emails = (answer?["emails"]?.arrayValue ?? []).compactMap(\.stringValue)
    refusals = (answer?["verdicts"]?.arrayValue ?? []).compactMap { verdict in
      guard let refusal = verdict["refusal"]?.stringValue, !refusal.isEmpty else { return nil }
      return "\(verdict["input"]?.stringValue ?? "") — \(verdict["summary"]?.stringValue ?? "")"
    }
    optedIn = count("optedIn")
    needAttestation = count("needAttestation")
    refused = count("refused")
  }

  /// The people one add can put on the list: the opted in, and those the attestation covers.
  var enrollable: Int { optedIn + needAttestation }
}

/// How many the search found, as the console's alert says it.
func foundPeopleText(_ found: FoundPeople) -> String {
  (found.matched == 1 ? "1 person matches" : "\(found.matched.formatted()) people match")
    + (found.truncated ? " — this batch covers the first \(found.emails.count). Add them, then search again for the rest." : "")
    + (found.complete ? "" : " The search stopped at its read budget, so this is at least that many rather than exactly.")
}

/// The consent readout over a candidate set, before anyone is added.
func foundConsentText(_ found: FoundPeople) -> String {
  [
    found.optedIn > 0 ? "\(found.optedIn) already opted in" : "",
    found.needAttestation > 0 ? "\(found.needAttestation) with no opt-in on record" : "",
    found.refused > 0 ? "\(found.refused) cannot be added at all" : "",
  ].filter { !$0.isEmpty }.joined(separator: " · ")
}

/// The one assertion that covers the batch, naming the number it covers.
func attestationText(_ count: Int) -> String {
  "I have permission to send marketing email to the \(count) \(count == 1 ? "person" : "people") above with no opt-in on record. This is recorded against my account, with the date."
}

/// What an add did, in the snackbar's words.
func addedPeopleText(_ added: Int) -> String { added == 1 ? "One person added" : "\(added) people added" }

/// The addresses an add did not enrol, each with why (`results` of `email/list-members-add`).
func notAddedLines(_ answer: JSONValue?) -> [String] {
  (answer?["results"]?.arrayValue ?? []).compactMap { result in
    guard result["enrolled"]?.boolValue != true else { return nil }
    return "\(result["input"]?.stringValue ?? "") — not added. \(result["error"]?.stringValue ?? "")"
  }
}

// MARK: An audience's page (AGL-4305)

/// `list-detail-card`'s `enrollHostId`: who a workspace audience's people are worked as. The page's site; else the
/// reader's choice; else the site the list was made on while the workspace still has it; else its only site. Empty
/// until one is chosen.
func audienceEnrollHostID(pageHostID: String?, chosen: String, listHostID: String?, sites: [String]) -> String {
  if let pageHostID, !pageHostID.isEmpty { return pageHostID }
  if !chosen.isEmpty { return chosen }
  if let listHostID, sites.contains(listHostID) { return listHostID }
  return sites.count == 1 ? sites[0] : ""
}

/// The audience card's count, in the console's words: "Counting subscribers…" until the server answers (or when it
/// could not), "1 subscriber", else the grouped number ("1,234 subscribers").
func subscriberCountText(_ count: Int?) -> String {
  guard let count else { return "Counting subscribers…" }
  if count == 1 { return "1 subscriber" }
  let formatter = NumberFormatter()
  formatter.numberStyle = .decimal
  formatter.locale = Locale(identifier: "en_US")
  return "\(formatter.string(from: NSNumber(value: count)) ?? String(count)) subscribers"
}
