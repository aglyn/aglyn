// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import Foundation

// The guided start's questions and the site job they become (`ai-site-start.ts`, `ai-site-start-steps.ts`,
// `ai-site-details.ts`, `ai-site-kinds.ts` and the credit ranges of `ai-site-job.ts`), for the guided start a client build
// opens (AGL-4305). Each function replays the console's own answers in AiSiteStartModelTests, from `functionCases` in
// libs/native/contracts/function-cases.generated.json; the kinds of site, their words and the measured credits are the
// generated contract values, never typed here. The Kotlin plugin's AiSiteStartModel.kt ports the same.

// MARK: - Steps

/// A step of the guided start, in order (`AI_SITE_START_STEPS`). `choose` is the starter-or-AI choice the questions follow.
public enum AiSiteStartStep: String, CaseIterable, Sendable {
  case choose, kind, audience, style, details, review

  /// The short name the progress shows (`AI_SITE_START_STEP_LABELS`).
  public var label: String { ContractValues.shared.aiSiteStartStepLabels[rawValue] ?? rawValue }
  public var index: Int { Self.allCases.firstIndex(of: self) ?? 0 }
  public var next: AiSiteStartStep? { index + 1 < Self.allCases.count ? Self.allCases[index + 1] : nil }
  public var previous: AiSiteStartStep? { index > 0 ? Self.allCases[index - 1] : nil }

  /// The extras its "More details" offers, in the order it draws them (`AI_SITE_START_MORE_FIELDS`).
  public var moreFields: [String] { (ContractValues.shared.aiSiteStartMoreFields[rawValue] ?? []).map(\.rawValue) }

  /// The answers it holds, its "More details" last (`AI_SITE_START_STEP_FIELDS`).
  public var fields: [String] {
    switch self {
    case .choose, .review: []
    case .kind: ["siteType"] + moreFields
    case .audience: ["audience"] + moreFields
    case .style: ["style", "kind", "inspiration"] + moreFields
    case .details: ["phone", "email", "submissions", "pages", "welcomeEmail"] + moreFields
    }
  }
}

// MARK: - Answers

/// The details a start may be given (`AI_SITE_DETAIL_KEYS`), by input key.
public let aiSiteDetailKeys = [
  "phone", "email", "tagline", "founded", "serviceArea", "priceRange", "languages", "street", "region", "postalCode", "country",
  "hours", "social",
]

/// The answers beyond each step's own, in the review's order (`AI_SITE_START_EXTRA_KEYS`).
public var aiSiteStartExtraKeys: [String] { ContractValues.shared.aiSiteStartExtraKeys.map(\.rawValue) }

/// The page band a site is planned with (`aiSitePagesBand`): four to eight, or one or two on the Free taste.
public func aiSitePagesBand(freeTaste: Bool) -> ClosedRange<Int> { freeTaste ? 1...2 : 4...8 }

/// What a person answered (`AiSiteStartAnswers`). The details, the city and the brand are `extras`, by key.
public struct AiSiteStartAnswers: Equatable, Sendable {
  public var siteType = ""
  public var audience = ""
  /// A starter example by id; the guided start a client build opens never sets one.
  public var example: String?
  /// The style card clicked: a kind's id, or `SITE_STYLE_AUTO`; nil while none is.
  public var style: String?
  /// The kind picked, nil for "Pick for me" or before a style is chosen.
  public var kind: String?
  public var pages = 5
  public var submissions = "inbox"
  public var welcomeEmail = true
  public var extras: [String: String] = [:]

  public init() {}

  public subscript(extra key: String) -> String {
    get { extras[key] ?? "" }
    set { extras[key] = newValue }
  }
}

/// A style card clicked, as the answers hold it (`aiSiteStartStyleAnswer`).
public func aiSiteStartStyleAnswer(_ id: String) -> (style: String, kind: String?) {
  (id, id == ContractValues.shared.siteStyleAuto ? nil : aiSiteKind(id)?.id)
}

// MARK: - Text as JavaScript reads it

/// `String.prototype.trim`.
func jsTrim(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

/// `.length`, in UTF-16 units.
func jsLength(_ text: String) -> Int { text.utf16.count }

private var regexCache: [String: NSRegularExpression] = [:]
private let regexLock = NSLock()

func regex(_ pattern: String, _ options: NSRegularExpression.Options = []) -> NSRegularExpression {
  let key = "\(options.rawValue)/\(pattern)"
  regexLock.lock()
  defer { regexLock.unlock() }
  if let cached = regexCache[key] { return cached }
  // swiftlint:disable:next force_try
  let made = try! NSRegularExpression(pattern: pattern, options: options)
  regexCache[key] = made
  return made
}

func test(_ pattern: String, _ text: String, _ options: NSRegularExpression.Options = []) -> Bool {
  regex(pattern, options).firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
}

func replace(_ pattern: String, in text: String, with template: String, _ options: NSRegularExpression.Options = []) -> String {
  regex(pattern, options).stringByReplacingMatches(
    in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
}

/// `text.split(pattern)`.
func split(_ text: String, _ pattern: String, _ options: NSRegularExpression.Options = []) -> [String] {
  var parts: [String] = []
  var start = text.startIndex
  for match in regex(pattern, options).matches(in: text, range: NSRange(text.startIndex..., in: text)) {
    guard let range = Range(match.range, in: text) else { continue }
    parts.append(String(text[start..<range.lowerBound]))
    start = range.upperBound
  }
  parts.append(String(text[start...]))
  return parts
}

/// The first `count` UTF-16 units, as `slice(0, count)`.
func jsPrefix(_ text: String, _ count: Int) -> String {
  String(decoding: Array(text.utf16.prefix(count)), as: UTF16.self)
}

/// `n.toLocaleString('en-US')` for a whole number.
func enUS(_ number: Int) -> String {
  let digits = Array(String(number.magnitude))
  var grouped = ""
  for (index, digit) in digits.enumerated() {
    if index > 0 && (digits.count - index) % 3 == 0 { grouped.append(",") }
    grouped.append(digit)
  }
  return number < 0 ? "-" + grouped : grouped
}

// MARK: - The kinds of site (`ai-site-kinds.ts`)

/// A kind by id, or nil (`aiSiteKind`).
public func aiSiteKind(_ id: String?) -> AiSiteKind? {
  guard let id, !id.isEmpty else { return nil }
  return ContractValues.shared.aiSiteKinds.first { $0.id == id }
}

/// One word as the classifier compares it: lower case, unaccented, singular.
private func stem(_ word: String) -> String {
  if word.count <= 3 { return word }
  if word.hasSuffix("ies") { return String(word.dropLast(3)) + "y" }
  if test("(?:ss|x|ch|sh)es$", word) { return String(word.dropLast(2)) }
  if word.hasSuffix("s") && !test("(?:ss|us|is)$", word) { return String(word.dropLast()) }
  return word
}

/// A text as the classifier's words ("Cafés & non-profits" → cafe, &, non, profit).
private func kindTokens(_ text: String) -> [String] {
  let unaccented = replace("[\\u0300-\\u036f]", in: text.decomposedStringWithCanonicalMapping, with: "")
  let lowered = replace("'s\\b", in: unaccented.lowercased(), with: "")
  return split(lowered, "[^a-z0-9&]+").filter { !$0.isEmpty }.map(stem)
}

/// Where the head of an answer ends (`HEAD_END`).
private let headEnd =
  "[:;,.()—–]|\\s-\\s|\\b(?:with|for|about|that|who|which|where|in|on|at|of|offering|selling|serving|near|from|by|to|booking|touring|playing|performing)\\b"

private let keywordWeight = 3.0
private let phraseWeightPerWord = 2.0
private let hintWeight = 1.0
private let headNounBonus = 2.0
private let headHintBonus = 1.0
private let audienceShare = 0.5
private let minScore = 1.5

private struct KindTerm {
  let kind: String
  let words: [String]
  let weight: Double
  let keyword: Bool
}

/// Every keyword and hint once per kind, longest phrase first (a stable sort, as the console's).
private let kindTerms: [KindTerm] = {
  var terms: [KindTerm] = []
  for kind in ContractValues.shared.aiSiteKinds {
    var seen = Set<String>()
    func add(_ term: String, _ keyword: Bool) {
      let words = kindTokens(term)
      let key = words.joined(separator: " ")
      guard !words.isEmpty, seen.insert(key).inserted else { return }
      let weight = !keyword ? hintWeight : words.count > 1 ? phraseWeightPerWord * Double(words.count) : keywordWeight
      terms.append(KindTerm(kind: kind.id, words: words, weight: weight, keyword: keyword))
    }
    for keyword in kind.keywords { add(keyword, true) }
    for hint in kind.hints { add(hint, false) }
  }
  return terms.enumerated().sorted { $0.element.words.count != $1.element.words.count ? $0.element.words.count > $1.element.words.count : $0.offset < $1.offset }
    .map(\.element)
}()

/// Scores by kind, in the order each kind was first scored (a JavaScript `Map`).
private struct KindScores {
  var order: [String] = []
  var entries: [String: (score: Double, at: Int)] = [:]

  subscript(kind: String) -> (score: Double, at: Int)? {
    get { entries[kind] }
    set {
      if entries[kind] == nil { order.append(kind) }
      entries[kind] = newValue
    }
  }
}

private struct KindMatch {
  let kind: String
  let end: Int
  let keyword: Bool
}

private func kindScores(_ text: String, _ share: Double, _ scores: inout KindScores) -> [KindMatch] {
  let words = kindTokens(text)
  var matches: [KindMatch] = []
  var claimed = [Bool](repeating: false, count: words.count)
  var pending = Set<Int>()
  var counted = Set<Int>()
  var length = 0
  for (termIndex, term) in kindTerms.enumerated() {
    if term.words.count != length {
      length = term.words.count
      for index in pending { claimed[index] = true }
      pending.removeAll()
    }
    guard term.words.count <= words.count else { continue }
    for start in 0...(words.count - term.words.count) {
      let hit = term.words.enumerated().allSatisfy { offset, word in words[start + offset] == word && !claimed[start + offset] }
      guard hit else { continue }
      let end = start + term.words.count
      for index in start..<end { pending.insert(index) }
      var entry = scores[term.kind] ?? (0, -1)
      if counted.insert(termIndex).inserted { entry.score += term.weight * share }
      entry.at = max(entry.at, end)
      scores[term.kind] = entry
      matches.append(KindMatch(kind: term.kind, end: end, keyword: term.keyword))
    }
  }
  return matches
}

private func headKind(_ head: [KindMatch], specific: Bool) -> String? {
  let keywords = head.filter(\.keyword)
  if var last = keywords.first {
    for match in keywords.dropFirst() where match.end > last.end { last = match }
    return last.kind
  }
  if specific { return nil }
  for end in Set(head.map(\.end)).sorted(by: >) {
    let kinds = Set(head.filter { $0.end == end }.map(\.kind))
    if kinds.count == 1 { return kinds.first }
  }
  return nil
}

/// The kind a "what kind of site" answer suggests, read with "who it's for" (`aiSiteKindFor`).
public func aiSiteKindFor(_ siteType: String, audience: String = "") -> AiSiteKind {
  let kinds = ContractValues.shared.aiSiteKinds
  let general = kinds[0]
  var scores = KindScores()
  var found = kindScores(siteType, 1, &scores)
  var fromAudience = KindScores()
  if !audience.isEmpty { found += kindScores(audience, audienceShare, &fromAudience) }
  let headText = split(siteType, headEnd, .caseInsensitive).first ?? ""
  var unused = KindScores()
  let head = kindScores(headText, 0, &unused)
  if let named = headKind(head, specific: found.contains { $0.keyword }), var entry = scores[named] {
    entry.score += head.contains { $0.keyword } ? headNounBonus : headHintBonus
    scores[named] = entry
  }
  for kind in fromAudience.order {
    guard let add = fromAudience[kind] else { continue }
    var entry = scores[kind] ?? (0, -1)
    entry.score += add.score
    scores[kind] = entry
  }
  var best: (kind: String, score: Double, at: Int)?
  var tied = false
  for kind in scores.order {
    guard let (score, at) = scores[kind] else { continue }
    if best == nil || score > best!.score || (score == best!.score && at > best!.at) {
      tied = false
      best = (kind, score, at)
    } else if score == best!.score && at == best!.at {
      tied = true
    }
  }
  guard let best, best.score >= minScore, !tied else { return general }
  return aiSiteKind(best.kind) ?? general
}

/// The kind the answers pick, else the one what the site is and who it is for suggest (`aiSiteStartKind`).
public func aiSiteStartKind(_ answers: AiSiteStartAnswers) -> AiSiteKind {
  aiSiteKind(answers.kind) ?? aiSiteKindFor(answers.siteType, audience: answers.audience)
}

// MARK: - The details (`ai-site-details.ts`)

/// Whether a phone number reads as one (`aiSitePhoneValid`).
public func aiSitePhoneValid(_ value: String) -> Bool {
  let text = jsTrim(value)
  guard test("^\\+?[0-9\\s().-]+$", text) else { return false }
  let digits = text.filter { $0.isASCII && $0.isNumber }.count
  return digits >= 7 && digits <= 15
}

private func detailMax(_ key: String) -> Int { Int(ContractValues.shared.aiSiteDetailMaxChars[key] ?? 0) }

/// Whether an email address reads as one (`aiSiteEmailValid`).
public func aiSiteEmailValid(_ value: String) -> Bool {
  let text = jsTrim(value)
  return jsLength(text) <= detailMax("email")
    && test("^[^\\s@<>()\\[\\]\\\\,;:\"]+@[^\\s@<>()\\[\\]\\\\,;:\"]+\\.[^\\s@<>()\\[\\]\\\\,;:\".]{2,}$", text)
}

private func asHttps(_ value: String) -> String {
  let text = jsTrim(value)
  if test("^https://", text, .caseInsensitive) { return text }
  if test("^http://", text, .caseInsensitive) { return "https://" + String(text.dropFirst(7)) }
  if test("^(?:www\\.)?[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,}(?:[/?#]\\S*)?$", text, .caseInsensitive) { return "https://" + text }
  return text
}

private func isHttps(_ value: String) -> Bool {
  guard let url = URLComponents(string: value), url.scheme?.lowercased() == "https", let host = url.host, !host.isEmpty else {
    return false
  }
  return host.contains(".")
}

/// The profile links a detail names, or nil when one is not a link (`aiSiteSocialLinks`).
public func aiSiteSocialLinks(_ value: String) -> [String]? {
  var links: [String] = []
  for part in split(value, "[\\s,]+") {
    if jsTrim(part).isEmpty { continue }
    let link = asHttps(part)
    if !isHttps(link) { return nil }
    if !links.contains(where: { $0.lowercased() == link.lowercased() }) { links.append(link) }
  }
  return Array(links.prefix(ContractValues.shared.aiSiteSocialMax))
}

/// The areas a detail names, each once, at most twenty (`aiSiteServiceAreas`).
public func aiSiteServiceAreas(_ value: String) -> [String] {
  Array(normalizeAreaServed(split(value, "\\r?\\n|,|;") as [Any]).prefix(ContractValues.shared.areaServedMax))
}

/// One line of opening hours as `parseOpeningHours` reads it: its days Monday first, and its times in minutes.
private struct HoursRow {
  let days: [Int]
  let opens: Int
  let closes: Int
}

private let weekNames = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]

/// A day by the shortest prefix that names one, at least two letters (`dayIndex`).
private func dayIndex(_ token: String) -> Int {
  let wanted = jsTrim(token).lowercased()
  if jsLength(wanted) < 2 { return -1 }
  return weekNames.firstIndex { $0.hasPrefix(wanted) } ?? -1
}

/// One line, or nil when any part of it does not read (`parseOpeningHoursLine`).
private func hoursRow(_ line: String) -> HoursRow? {
  let text = jsTrim(line)
  guard
    let match = regex("^(.+?)\\s+([0-9]{1,2}):([0-9]{2})\\s*[-–—]\\s*([0-9]{1,2}):([0-9]{2})$").firstMatch(
      in: text, range: NSRange(text.startIndex..., in: text))
  else { return nil }
  func group(_ index: Int) -> String { Range(match.range(at: index), in: text).map { String(text[$0]) } ?? "" }
  func minutes(_ hours: String, _ mins: String) -> Int? {
    let h = Int(hours) ?? 0
    let m = Int(mins) ?? 0
    return h > 23 || m > 59 ? nil : h * 60 + m
  }
  guard let opens = minutes(group(2), group(3)), let closes = minutes(group(4), group(5)) else { return nil }
  var days: [Int] = []
  for part in group(1).components(separatedBy: ",") {
    let ends = split(jsTrim(part), "\\s*[-–—]\\s*")
    if ends.count > 2 { return nil }
    let from = dayIndex(ends[0])
    let to = dayIndex(ends[ends.count - 1])
    if from < 0 || to < 0 { return nil }
    for step in 0...((to - from + 7) % 7) where !days.contains((from + step) % 7) { days.append((from + step) % 7) }
  }
  return days.isEmpty ? nil : HoursRow(days: days, opens: opens, closes: closes)
}

/// `parseOpeningHours`.
private func hoursRows(_ value: String) -> [HoursRow] {
  var rows: [HoursRow] = []
  for line in split(value, "\\r?\\n") where !jsTrim(line).isEmpty {
    if let row = hoursRow(line) { rows.append(row) }
    if rows.count >= ContractValues.shared.openingHoursMaxRows { break }
  }
  return rows
}

/// The opening hours a detail holds, as the lines that read, one a line (`aiSiteHoursText`).
public func aiSiteHoursText(_ value: String) -> String {
  split(value, "\\r?\\n").map(jsTrim).filter { !$0.isEmpty && hoursRow($0) != nil }.joined(separator: "\n")
}

private let shortDays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

private func clock(_ minutes: Int) -> String {
  let hour = minutes / 60
  let minute = minutes % 60
  let suffix = hour < 12 ? "am" : "pm"
  let twelve = hour % 12 == 0 ? 12 : hour % 12
  return "\(twelve)\(minute != 0 ? ":" + String(format: "%02d", minute) : "")\(suffix)"
}

/// The opening hours as a person reads them: "Mon–Fri 9am–5pm; Sat 10am–2pm" (`aiSiteHoursSentence`).
public func aiSiteHoursSentence(_ value: String) -> String {
  hoursRows(value).map { row in
    let at = row.days.sorted()
    let run = at.enumerated().allSatisfy { position, index in position == 0 || index == at[position - 1] + 1 }
    let days = run && at.count > 2 ? "\(shortDays[at[0]])–\(shortDays[at[at.count - 1]])" : at.map { shortDays[$0] }.joined(separator: ", ")
    return "\(days) \(clock(row.opens))–\(clock(row.closes))"
  }
  .joined(separator: "; ")
}

/// Why a detail cannot be used (`AiSiteDetailProblem`).
public struct AiSiteStartProblem: Equatable, Sendable {
  public let code: String
  public let message: String
}

/// What is wrong with one detail, or nil when it may be used (`aiSiteDetailProblem`).
public func aiSiteDetailProblem(_ key: String, _ raw: String, now: Date = Date()) -> AiSiteStartProblem? {
  let value = jsTrim(raw)
  if value.isEmpty { return nil }
  let max = detailMax(key)
  if jsLength(value) > max { return AiSiteStartProblem(code: "too_long", message: "Keep this under \(max) characters.") }
  switch key {
  case "phone":
    return aiSitePhoneValid(value)
      ? nil
      : AiSiteStartProblem(
        code: "invalid", message: "Enter the phone number with its area code, like (512) 555-0142 or +44 20 7946 0958.")
  case "email":
    return aiSiteEmailValid(value) ? nil : AiSiteStartProblem(code: "invalid", message: "Enter an email address, like hello@yourbusiness.com.")
  case "founded":
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    let latest = calendar.component(.year, from: now)
    let year = Int(value) ?? 0
    return test("^[0-9]{4}$", value) && year >= 1000 && year <= latest
      ? nil : AiSiteStartProblem(code: "invalid", message: "Enter the year as four digits, like \(latest - 10).")
  case "social":
    return aiSiteSocialLinks(value) != nil
      ? nil
      : AiSiteStartProblem(code: "invalid", message: "Paste each profile’s address, one a line, like instagram.com/yourbusiness.")
  default:
    return nil
  }
}

/// A detail held to its rule and tidied, or `""` when it breaks it (`aiSiteDetailsOf`, one key).
func aiSiteDetailOf(_ key: String, _ raw: String) -> String {
  if aiSiteDetailProblem(key, raw) != nil { return "" }
  let value = jsTrim(raw)
  if value.isEmpty { return "" }
  switch key {
  case "social": return (aiSiteSocialLinks(value) ?? []).joined(separator: "\n")
  case "serviceArea": return aiSiteServiceAreas(value).joined(separator: "\n")
  case "hours": return aiSiteHoursText(value)
  default: return replace("[ \\t]+", in: value, with: " ")
  }
}

/// What is wrong with one extra, or nil (`aiSiteStartExtraProblem`).
public func aiSiteStartExtraProblem(_ key: String, _ value: String) -> AiSiteStartProblem? {
  if key == "city" || key == "brand" {
    let max = ContractValues.shared.aiSiteInputMaxChars
    return jsLength(jsTrim(value)) > max ? AiSiteStartProblem(code: "too_long", message: "Keep this under \(max) characters.") : nil
  }
  return aiSiteDetailProblem(key, value)
}

/// The extras given, in the review's order (`aiSiteStartExtrasGiven`).
public func aiSiteStartExtrasGiven(_ answers: AiSiteStartAnswers) -> [String] {
  aiSiteStartExtraKeys.filter { !jsTrim(answers[extra: $0]).isEmpty }
}

// MARK: - What the answers become (`ai-site-start.ts`)

/// Why these answers cannot start a site, or nil (`aiSiteStartRefusal`). The sites a person likes are never asked here.
public func aiSiteStartRefusal(_ answers: AiSiteStartAnswers, freeTaste: Bool = false) -> String? {
  let band = aiSitePagesBand(freeTaste: freeTaste)
  let max = ContractValues.shared.aiSiteInputMaxChars
  let siteType = jsTrim(answers.siteType)
  if siteType.isEmpty { return "Say what kind of site this is." }
  if jsLength(siteType) > max { return "Keep what kind of site this is under \(max) characters." }
  if jsLength(jsTrim(answers.audience)) > max { return "Keep who the site is for under \(max) characters." }
  if !band.contains(answers.pages) { return "A site is planned with \(band.lowerBound) to \(band.upperBound) pages." }
  if answers.example != nil { return "Pick one of the examples, or none of them." }
  if !["inbox", "lead"].contains(answers.submissions) { return "Say where the contact form’s submissions go." }
  for key in aiSiteStartExtraKeys {
    if let problem = aiSiteStartExtraProblem(key, answers[extra: key]) { return problem.message }
  }
  return nil
}

/// The brief the `site` job is created with (`aiSiteStartBrief`).
public func aiSiteStartBrief(_ answers: AiSiteStartAnswers) -> String {
  let siteType = jsTrim(answers.siteType)
  let audience = jsTrim(answers.audience)
  var sentences = ["A \(answers.pages)-page website for \(siteType)."]
  if !audience.isEmpty { sentences.append("It is for \(audience).") }
  sentences.append("Make it a \(aiSiteStartKind(answers).label.lowercased()) site.")
  sentences.append(
    answers.pages == 1
      ? "Plan the page around what a visitor comes to do, with a contact form on it."
      : "Plan a page for each thing a visitor comes to do, with the contact form on the page a visitor opens to get in touch.")
  if !audience.isEmpty { sentences.append("Ask the contact form for what \(audience) would be asked for.") }
  return sentences.joined(separator: " ")
}

/// The `site` job's scalar inputs (`aiSiteStartInputs`).
public func aiSiteStartInputs(_ answers: AiSiteStartAnswers) -> [String: JSONValue] {
  let kind = aiSiteStartKind(answers)
  var inputs: [String: JSONValue] = [
    "businessType": .string(jsTrim(answers.siteType)),
    "audience": .string(jsTrim(answers.audience)),
    "starter": .string(kind.starter),
    "siteKind": .string(kind.id),
    "pages": .number(Double(answers.pages)),
    "businessName": .string(""),
    "city": .string(jsTrim(answers[extra: "city"])),
    "brand": .string(jsTrim(answers[extra: "brand"])),
    "submissions": .string(answers.submissions),
    "welcomeEmail": .bool(answers.welcomeEmail),
  ]
  for key in aiSiteDetailKeys {
    let value = jsTrim(answers[extra: key])
    if !value.isEmpty { inputs[key] = .string(value) }
  }
  return inputs
}

// MARK: - A build staff run for a client

/// Shortens an answer to what a scalar input admits, on a word where it can (`bounded`).
func bounded(_ value: String, _ max: Int) -> String {
  let trimmed = replace("\\s+", in: jsTrim(value), with: " ")
  if jsLength(trimmed) <= max { return trimmed }
  let cut = jsPrefix(trimmed, max)
  let space = cut.utf16.lastIndex(of: 32).map { cut.utf16.distance(from: cut.utf16.startIndex, to: $0) } ?? -1
  return jsTrim(Double(space) > Double(max) / 2 ? jsPrefix(cut, space) : cut)
}

/// The hours an owner gave, in the hours picker's shape (`clientBuildHours`).
func clientBuildHours(_ hours: String) -> String {
  let pattern = regex("\\b([0-9]{1,2})(?::([0-9]{2}))?\\s*([ap])\\.?m\\.?(?![a-z])", .caseInsensitive)
  var text = hours
  for match in pattern.matches(in: text, range: NSRange(text.startIndex..., in: text)).reversed() {
    guard let whole = Range(match.range, in: text), let hourRange = Range(match.range(at: 1), in: text),
      let halfRange = Range(match.range(at: 3), in: text)
    else { continue }
    let h = Int(text[hourRange]) ?? 0
    if h < 1 || h > 12 { continue }
    let minutes = Range(match.range(at: 2), in: text).map { String(text[$0]) } ?? "00"
    let clock = h % 12 + (text[halfRange].lowercased() == "p" ? 12 : 0)
    text.replaceSubrange(whole, with: String(format: "%02d", clock) + ":" + minutes)
  }
  text = replace("\\s+to\\s+", in: text, with: "-", .caseInsensitive)
  text = replace("([0-9]{1,2}:[0-9]{2})\\s*,\\s*", in: text, with: "$1\n")
  text = text.replacingOccurrences(of: ";", with: "\n")
  let week = weeklyHoursFromText(text).hours
  return week.contains { !$0.isEmpty } ? weeklyHoursToText(week) : ""
}

/// The towns an intake serves, one a line (`clientBuildServiceArea`).
func clientBuildServiceArea(_ towns: String) -> String {
  split(towns, "\\r?\\n|[,;]|\\s+(?:and|&)\\s+", .caseInsensitive).map(jsTrim).filter { !$0.isEmpty }.joined(separator: "\n")
}

/// The questions' answers for a site staff are building for a client (`aiSiteStartAnswersFromClientBuild`).
public func aiSiteStartAnswersFromClientBuild(_ intake: HostFirstRunIntake) -> AiSiteStartAnswers {
  var answers = AiSiteStartAnswers()
  answers.siteType = bounded(intake.whatTheyDo, ContractValues.shared.aiSiteInputMaxChars)
  let style = aiSiteStartStyleAnswer(ContractValues.shared.siteStyleAuto)
  answers.style = style.style
  answers.kind = style.kind
  answers[extra: "phone"] = aiSiteDetailOf("phone", intake.phone)
  answers[extra: "email"] = aiSiteDetailOf("email", intake.email)
  answers[extra: "serviceArea"] = aiSiteDetailOf("serviceArea", clientBuildServiceArea(intake.towns))
  answers[extra: "hours"] = aiSiteDetailOf("hours", clientBuildHours(intake.hours))
  return answers
}

/// The per-site inputs the intake fills (`aiSiteStartClientInputs`).
public func aiSiteStartClientInputs(_ intake: HostFirstRunIntake, answers: AiSiteStartAnswers?) -> [String: JSONValue] {
  let max = ContractValues.shared.aiSiteInputMaxChars
  let addressed = answers.map { !jsTrim($0[extra: "street"]).isEmpty || !jsTrim($0[extra: "postalCode"]).isEmpty } ?? false
  return [
    "businessName": .string(bounded(intake.businessName, max)),
    "city": .string(bounded(addressed ? (answers?[extra: "city"] ?? "") : intake.towns, max)),
  ]
}

/// The intake as sentences added to the brief (`aiSiteStartClientBrief`).
public func aiSiteStartClientBrief(_ intake: HostFirstRunIntake) -> String {
  let name = jsTrim(intake.businessName)
  let towns = jsTrim(intake.towns)
  let phone = jsTrim(intake.phone)
  let email = jsTrim(intake.email)
  let hours = jsTrim(intake.hours)
  let words = replace("\\s+", in: jsTrim(intake.ownerWords), with: " ")
  var sentences: [String] = []
  if !name.isEmpty { sentences.append("The business is called \(name).") }
  if !towns.isEmpty { sentences.append("It serves \(towns).") }
  let contact = [phone.isEmpty ? "" : "call \(phone)", email.isEmpty ? "" : "email \(email)"].filter { !$0.isEmpty }
  if !contact.isEmpty {
    sentences.append(
      "Visitors reach it to \(contact.joined(separator: " or ")); say so wherever the site tells them how to get in touch.")
  }
  if !hours.isEmpty { sentences.append("Its hours are \(hours).") }
  if !words.isEmpty { sentences.append("In the owner's own words: \"\(words)\" Write the copy so it sounds like them.") }
  return sentences.joined(separator: " ")
}

/// What the review says the client build adds beyond its own rows (`aiSiteStartClientNote`).
public func aiSiteStartClientNote(_ intake: HostFirstRunIntake) -> String {
  let parts = [jsTrim(intake.businessName), jsTrim(intake.ownerWords).isEmpty ? "" : "the owner's own words"].filter { !$0.isEmpty }
  if parts.isEmpty { return "Built from the client’s details." }
  return "Also from the client’s details: \(parts.joined(separator: " and "))."
}

// MARK: - Each step's reasons not to go forward (`ai-site-start-steps.ts`)

/// Every answer's reason not to go forward, by field (`aiSiteStartFieldErrors`).
public func aiSiteStartFieldErrors(_ answers: AiSiteStartAnswers, freeTaste: Bool = false) -> [String: AiSiteStartProblem] {
  var errors: [String: AiSiteStartProblem] = [:]
  let max = ContractValues.shared.aiSiteInputMaxChars
  let siteType = jsTrim(answers.siteType)
  if siteType.isEmpty {
    errors["siteType"] = AiSiteStartProblem(code: "required", message: "Say what kind of site this is.")
  } else if jsLength(siteType) > max {
    errors["siteType"] = AiSiteStartProblem(code: "too_long", message: "Keep what kind of site this is under \(max) characters.")
  }
  if jsLength(jsTrim(answers.audience)) > max {
    errors["audience"] = AiSiteStartProblem(code: "too_long", message: "Keep who the site is for under \(max) characters.")
  }
  if answers.style == nil {
    errors["style"] = AiSiteStartProblem(code: "required", message: ContractValues.shared.aiSiteStartStyleRequired)
  }
  let band = aiSitePagesBand(freeTaste: freeTaste)
  if !band.contains(answers.pages) {
    errors["pages"] = AiSiteStartProblem(
      code: "out_of_range", message: "A site is planned with \(band.lowerBound) to \(band.upperBound) pages.")
  }
  if !["inbox", "lead"].contains(answers.submissions) {
    errors["submissions"] = AiSiteStartProblem(code: "invalid", message: "Say where the contact form’s submissions go.")
  }
  let core: Set<String> = ["siteType", "audience", "style", "kind", "inspiration", "pages", "submissions", "welcomeEmail"]
  for field in AiSiteStartStep.allCases.flatMap(\.fields) where errors[field] == nil && !core.contains(field) {
    if let problem = aiSiteStartExtraProblem(field, answers[extra: field]) { errors[field] = problem }
  }
  return errors
}

/// One step's reasons not to go forward, in the order its fields are drawn (`aiSiteStartStepErrors`).
public func aiSiteStartStepErrors(_ step: AiSiteStartStep, _ answers: AiSiteStartAnswers, freeTaste: Bool = false) -> [(
  field: String, problem: AiSiteStartProblem
)] {
  let errors = aiSiteStartFieldErrors(answers, freeTaste: freeTaste)
  return step.fields.compactMap { field in errors[field].map { (field, $0) } }
}

/// The first step holding an answer that cannot go forward (`aiSiteStartFirstInvalidStep`).
public func aiSiteStartFirstInvalidStep(_ answers: AiSiteStartAnswers, freeTaste: Bool = false) -> AiSiteStartStep? {
  AiSiteStartStep.allCases.first { !aiSiteStartStepErrors($0, answers, freeTaste: freeTaste).isEmpty }
}

// MARK: - What a start is likely to cost (`ai-site-job.ts`, `ai-credit-estimate.ts`)

/// A job's cost as it is quoted: likely, nine times in ten, and at its worst (`AiCreditRange`).
public struct AiCreditRange: Equatable, Sendable {
  public var likely: Int
  public var p90: Int
  public var ceiling: Int
}

/// `aiCreditRangeOrdered`.
func aiCreditRangeOrdered(likely: Double, p90: Double, ceiling: Double) -> AiCreditRange {
  let top = max(0, Int(ceiling.rounded(.up)))
  let low = min(max(0, Int(likely.rounded(.up))), top)
  return AiCreditRange(likely: low, p90: min(max(low, Int(p90.rounded(.up))), top), ceiling: top)
}

/// "About 106 credits (up to 650)" (`aiCreditRangeText`).
public func aiCreditRangeText(_ range: AiCreditRange) -> String {
  if range.likely >= range.ceiling { return "About \(enUS(range.ceiling)) credits" }
  return "About \(enUS(range.likely)) credits (up to \(enUS(range.ceiling)))"
}

private func aiSiteStartContent(_ siteKind: String?) -> String? {
  siteKind == "store" ? "products" : siteKind == "blog" ? "posts" : nil
}

/// About what a scaffold of this many pages costs at most (`aiSiteCreditEstimate`).
func aiSiteCreditEstimate(_ pages: Int, welcomeEmail: Bool, siteKind: String?) -> Int {
  let values = ContractValues.shared
  let content = aiSiteStartContent(siteKind)
  let passes =
    1 + max(0, pages) * (values.aiSiteNominalSections + 1) + 2 + (welcomeEmail ? 1 : 0)
    + (content == "products" ? 1 : content == "posts" ? values.aiSiteStartPosts : 0)
  return passes * values.aiSitePassCredits
}

/// A paid site start's range before its plan (`aiSiteCreditRange`).
public func aiSiteCreditRange(_ pages: Int, welcomeEmail: Bool, siteKind: String?) -> AiCreditRange {
  let count = max(0, pages)
  let measured = ContractValues.shared.aiMeasuredPaidSiteCredits
  let pass = ContractValues.shared.aiMeasuredPassCredits
  let content = aiSiteStartContent(siteKind)
  var parts: [(Double, Double)] = [
    (Double(measured.plan.median), Double(measured.plan.p90)), (Double(measured.theme.median), Double(measured.theme.p90)),
    (Double(measured.layout.median), Double(measured.layout.p90)), (Double(measured.form.median), Double(measured.form.p90)),
  ]
  parts += Array(repeating: (Double(measured.page.median), Double(measured.page.p90)), count: count)
  if welcomeEmail { parts.append((Double(measured.email.median), Double(measured.email.p90))) }
  if content == "products" { parts.append((Double(measured.products.median), Double(measured.products.p90))) }
  if content == "posts" { parts.append((pass.median, pass.p90)) }
  return aiCreditRangeOrdered(
    likely: parts.reduce(0) { $0 + $1.0 }, p90: parts.reduce(0) { $0 + $1.1 },
    ceiling: Double(aiSiteCreditEstimate(count, welcomeEmail: welcomeEmail, siteKind: siteKind)))
}

private func aiFreeSitePosts(_ siteKind: String?) -> Int {
  aiSiteStartContent(siteKind) == "posts" ? ContractValues.shared.aiSiteFreePosts : 0
}

private func aiFreeSiteWorstCaseCredits(pages: Int, posts: Int, sections: Int) -> Double {
  let worst = ContractValues.shared.aiFreeSiteWorstCaseCredits
  return worst.plan + worst.look + worst.layout + worst.form + Double(max(1, pages)) * (worst.page + worst.listing)
    + Double(sections) * worst.section + worst.retry + Double(max(0, posts)) * worst.post
}

/// What a Free site start of this many pages can cost at its worst (`aiFreeSiteCreditEstimate`).
func aiFreeSiteCreditEstimate(_ pages: Int, siteKind: String?) -> Double {
  let values = ContractValues.shared
  let count = max(1, pages)
  let posts = aiFreeSitePosts(siteKind)
  let taste = Double(values.freeAiTasteCreditsPerMonth)
  let before = aiFreeSiteWorstCaseCredits(pages: count, posts: posts, sections: 0)
  var sections = 0
  if before <= taste {
    let section = values.aiFreeSiteWorstCaseCredits.section
    let paid = section > 0 ? Int(((taste - before) / section).rounded(.down)) : Int.max
    sections = min(values.aiFreeSiteMaxSections, count * values.aiSiteMaxSections, paid)
  }
  return aiFreeSiteWorstCaseCredits(pages: count, posts: posts, sections: sections)
}

/// A Free site start's range before its plan (`aiFreeSiteCreditRange`).
public func aiFreeSiteCreditRange(_ pages: Int, siteKind: String?) -> AiCreditRange {
  let values = ContractValues.shared
  let count = max(1, pages)
  let unit = values.aiMeasuredUnitCredits
  let sections = Double(values.aiSiteNominalSections)
  let perPage = Double(values.aiMeasuredPageSections)
  let pageMedian = (Double(unit.page.median) * sections / perPage).rounded(.up)
  let pageP90 = (Double(unit.page.p90) * sections / perPage).rounded(.up)
  let likely = Double(unit.plan.median + unit.theme.median + unit.layout.median + unit.form.median) + Double(count) * pageMedian
  let p90 = Double(unit.plan.p90 + unit.theme.p90 + unit.layout.p90 + unit.form.p90) + Double(count) * pageP90
  let posts = Double(aiFreeSitePosts(siteKind)) * values.aiFreeSiteWorstCaseCredits.post
  return aiCreditRangeOrdered(likely: likely + posts, p90: p90 + posts, ceiling: aiFreeSiteCreditEstimate(count, siteKind: siteKind))
}

/// What a Free workspace has left of its Free AI credits this month (`AiFreeCreditsLeft`), as the jobs route answers it.
public struct AiFreeCreditsLeft: Equatable, Sendable {
  public let left: Double
  public let total: Double
  public let resetsOn: String
}

/// A reset day as a person reads it: "November 1" (`aiFreeCreditsResetLabel`).
public func aiFreeCreditsResetLabel(_ resetsOn: String) -> String {
  let parts = resetsOn.split(separator: "-").map(String.init)
  guard test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$", resetsOn), parts.count == 3, let month = Int(parts[1]), let day = Int(parts[2]),
    (1...12).contains(month), (1...31).contains(day)
  else { return "the first of next month" }
  return "\(monthNames[month - 1]) \(day)"
}

private let monthNames = [
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
]

/// Why a Free start is refused outright: nothing at all is left (`aiFreeCreditsNoneLeftText`).
public func aiFreeCreditsNoneLeftText(_ resetsOn: String) -> String {
  "You have no free AI credits left this month. They are shared by all your Free workspaces and "
    + "renew on \(aiFreeCreditsResetLabel(resetsOn)). Upgrade this workspace to build with AI now."
}

// MARK: - The review (`ai-site-start-steps.component.tsx`)

/// The brand colors "More details" offers, by name (`AI_SITE_START_BRAND_COLORS`).
public let aiSiteStartBrandColors: [(label: String, hex: String)] = [
  ("Red", "#c62828"), ("Orange", "#e65100"), ("Gold", "#b28704"), ("Green", "#2e7d32"), ("Teal", "#00796b"), ("Blue", "#1565c0"),
  ("Navy", "#1a237e"), ("Purple", "#6a1b9a"), ("Pink", "#ad1457"), ("Brown", "#5d4037"), ("Charcoal", "#37474f"),
]

/// What a brand color the swatches do not name is called (`AI_SITE_START_OWN_BRAND_LABEL`).
public let aiSiteStartOwnBrandLabel = "Chosen color"

/// A brand color's name (`aiSiteStartBrandLabel`).
public func aiSiteStartBrandLabel(_ brand: String) -> String {
  if let swatch = aiSiteStartBrandColors.first(where: { $0.hex == brand }) { return swatch.label }
  return test("^#[0-9a-f]{6}$", brand, .caseInsensitive) ? aiSiteStartOwnBrandLabel : brand
}

/// The price ranges offered, as a search listing writes them (`PRICE_RANGES`).
public let aiSiteStartPriceRanges: [(value: String, label: String)] = [
  ("$", "$ — budget"), ("$$", "$$ — moderate"), ("$$$", "$$$ — premium"), ("$$$$", "$$$$ — luxury"),
]

/// One answer on the review, with the step that asks it.
public struct AiSiteStartReviewRow: Equatable, Sendable {
  public let label: String
  public let value: String
  public let step: AiSiteStartStep
}

/// The extras on the review, each as a person reads it (`aiSiteStartExtraRows`).
public func aiSiteStartExtraRows(_ answers: AiSiteStartAnswers) -> [AiSiteStartReviewRow] {
  var rows: [AiSiteStartReviewRow] = []
  func add(_ label: String, _ value: String, _ step: AiSiteStartStep) {
    let text = jsTrim(value)
    if !text.isEmpty { rows.append(AiSiteStartReviewRow(label: label, value: text, step: step)) }
  }
  add("Phone", answers[extra: "phone"], .details)
  add("Email", answers[extra: "email"], .details)
  add("Tagline", answers[extra: "tagline"], .kind)
  add("Year founded", answers[extra: "founded"], .kind)
  add("Areas you serve", aiSiteServiceAreas(answers[extra: "serviceArea"]).joined(separator: ", "), .audience)
  add("Price range", answers[extra: "priceRange"], .audience)
  add("Languages", answers[extra: "languages"], .audience)
  add("Brand color", answers[extra: "brand"].isEmpty ? "" : aiSiteStartBrandLabel(answers[extra: "brand"]), .style)
  let regional = [answers[extra: "region"], answers[extra: "postalCode"]].map(jsTrim).filter { !$0.isEmpty }.joined(separator: " ")
  let address = [answers[extra: "street"], answers[extra: "city"], regional, answers[extra: "country"]].map(jsTrim)
    .filter { !$0.isEmpty }.joined(separator: ", ")
  add("Address", address, .details)
  add("Opening hours", aiSiteHoursSentence(answers[extra: "hours"]), .details)
  let links = aiSiteSocialLinks(answers[extra: "social"]) ?? []
  add("Social profiles", links.map { $0.replacingOccurrences(of: "^https://", with: "", options: .regularExpression) }.joined(separator: ", "), .details)
  return rows
}

/// Every answer on the review (`ReviewStep`'s rows). The sites a person likes are never asked here.
public func aiSiteStartReviewRows(_ answers: AiSiteStartAnswers, freeTaste: Bool) -> [AiSiteStartReviewRow] {
  let kind = aiSiteStartKind(answers)
  let submissions = ContractValues.shared.aiSiteSubmissionChoices.first { $0.id.rawValue == answers.submissions }
  var rows = [
    AiSiteStartReviewRow(label: "Kind of site", value: jsTrim(answers.siteType), step: .kind),
    AiSiteStartReviewRow(label: "Who it is for", value: jsTrim(answers.audience).isEmpty ? "Anyone (not said)" : jsTrim(answers.audience), step: .audience),
    AiSiteStartReviewRow(
      label: "Style", value: answers.style == nil ? "Not chosen yet" : answers.kind != nil ? kind.label : "\(kind.label), picked for you",
      step: .style),
    AiSiteStartReviewRow(label: "Form submissions", value: submissions?.label ?? answers.submissions, step: .details),
    AiSiteStartReviewRow(label: "Pages", value: String(answers.pages), step: .details),
  ]
  if !freeTaste {
    rows.append(AiSiteStartReviewRow(label: "Welcome email", value: answers.welcomeEmail ? "Draft one" : "No", step: .details))
  }
  return rows + aiSiteStartExtraRows(answers)
}

/// "a restaurant or cafe" as a card title: "Restaurant or cafe" (`startTypeTitle`).
public func aiSiteStartTypeTitle(_ type: String) -> String {
  let words = replace("^(a|an)\\s+", in: type, with: "", .caseInsensitive)
  return words.prefix(1).uppercased() + words.dropFirst()
}

/// The body `POST /api/ai/jobs` takes for a client build's start, as the console's guided start sends it.
public func aiSiteStartJobBody(
  orgID: String, hostID: String, answers: AiSiteStartAnswers, intake: HostFirstRunIntake?
) -> JSONValue {
  var inputs = aiSiteStartInputs(answers)
  if let intake { inputs.merge(aiSiteStartClientInputs(intake, answers: answers)) { _, new in new } }
  inputs[ContractValues.shared.aiJobAutoConfirmInput] = .bool(true)
  let brief = [aiSiteStartBrief(answers), intake.map(aiSiteStartClientBrief) ?? ""].filter { !$0.isEmpty }.joined(separator: " ")
  return .object([
    "orgId": .string(orgID), "hostId": .string(hostID), "kind": .string("site"), "brief": .string(brief), "inputs": .object(inputs),
  ])
}
