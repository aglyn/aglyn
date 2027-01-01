// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation

/*
 * The Design Studio's model (AGL-4305), ported from the marketplace bundle's own (`libs/plugins/design-studio/src/lib/
 * model`): a template (its views, zones and palettes) made whole and safe as `cleanDesignTemplate` makes it, a shopper's
 * design as `cleanDesign` reads it, the order line's words (`designSummary`), and each view's print file (`viewPrintSvg`,
 * `recolorSvg`, `nestSvg`) with the print pack's zip (`zipStored`). The Design Studio is a marketplace plugin, so the
 * Marketplace plugin draws its pages in the apps. MarketplaceTests replays the console's own answers
 * (function-cases.generated.json); the Kotlin plugin's DesignStudioModel.kt is the same.
 */

/// The plugin's id in the platform's plugin storage, and on a cart line (`STORAGE_PLUGIN_ID`).
let designStudioPluginID = "aglyn.design-studio"
/// The bundle's manifest id (`MANIFEST_ID`): an install answers to it or to the identity above.
let designStudioManifestID = "design-studio"
let designTemplatesCollection = "templates"

enum DesignZoneKind: String, CaseIterable, Sendable {
  case text, number, logo, color, image

  /// What the editor's Kind menu calls it (`ZONE_KIND_LABELS`).
  var label: String {
    switch self {
    case .text: "Text (a name, a line)"
    case .number: "Number"
    case .logo: "Logos"
    case .color: "Color fill"
    case .image: "Picture or pattern"
    }
  }
}

/// `DESIGN_TEMPLATE_LIMITS`.
enum DesignTemplateLimits {
  static let views = 12
  static let zones = 60
  static let palettes = 12
  static let colors = 48
  static let products = 50
  static let logosPerZone = 12
  static let text = 80
  static let name = 80
  static let maxInches = 600.0
}

struct DesignShowWhen: Equatable, Sendable {
  var option: String
  var values: [String]
}

struct DesignColor: Equatable, Sendable {
  var name: String
  var hex: String
}

struct DesignPalette: Equatable, Identifiable, Sendable {
  var id: String
  var name: String
  var colors: [DesignColor]
}

/// Artwork that follows one of the product's choices: each value its own file, in the order they were given.
struct DesignArtworkByChoice: Equatable, Sendable {
  var option: String
  var files: [(value: String, file: String)]

  static func == (a: Self, b: Self) -> Bool {
    a.option == b.option && a.files.map(\.value) == b.files.map(\.value) && a.files.map(\.file) == b.files.map(\.file)
  }

  func file(for value: String) -> String? { files.last { $0.value == value }?.file }

  mutating func set(_ value: String, _ file: String) {
    if let at = files.firstIndex(where: { $0.value == value }) { files[at].file = file } else { files.append((value, file)) }
  }
}

struct DesignView: Equatable, Identifiable, Sendable {
  var id: String
  var name: String
  var artworkFileId: String?
  var widthIn: Double
  var heightIn: Double
  var bleedIn: Double
  var showWhen: DesignShowWhen?
  var artworkByChoice: DesignArtworkByChoice?
}

struct DesignZone: Equatable, Identifiable, Sendable {
  var id: String
  var viewId: String
  var kind: DesignZoneKind
  var label: String
  var x: Double
  var y: Double
  var width: Double
  var height: Double
  var rotation: Double
  var required: Bool
  var showWhen: DesignShowWhen?
  var maxLength: Double?
  var fonts: [String]?
  var paletteId: String?
  var maxLogos: Double?
  var fillTargets: [String]?
  var placeholder: String?
  var scale: Double?
  var outline: Bool?
  var defaultColor: String?
  var defaultOutline: String?
}

struct DesignTemplateData: Equatable, Sendable {
  var name: String
  var productIds: [String]
  var views: [DesignView]
  var zones: [DesignZone]
  var palettes: [DesignPalette]
  var requireLogoRights: Bool
}

// MARK: JavaScript's readings

/// `String.prototype.trim`'s whitespace: Unicode's, and the byte-order mark.
private let jsWhitespace = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}"))

/// The first `max` UTF-16 units, as `slice(0, max)` takes them.
func jsSlice(_ text: String, _ max: Int) -> String {
  let units = Array(text.utf16)
  guard units.count > max else { return text }
  return String(decoding: units[0..<max], as: UTF16.self)
}

/// `Number(value)` for what a stored template holds.
func jsNumber(_ value: JSONValue?) -> Double {
  switch value {
  case .number(let number)?: return number
  case .bool(let flag)?: return flag ? 1 : 0
  case .null?: return 0
  case .string(let text)?:
    let trimmed = text.trimmingCharacters(in: jsWhitespace)
    if trimmed.isEmpty { return 0 }
    if trimmed == "Infinity" || trimmed == "+Infinity" { return .infinity }
    if trimmed == "-Infinity" { return -.infinity }
    if trimmed.lowercased().contains("inf") || trimmed.lowercased().contains("nan") { return .nan }
    return Double(trimmed) ?? .nan
  default: return .nan
  }
}

/// `Math.round`: halves go up.
func jsRound(_ value: Double) -> Double { (value + 0.5).rounded(.down) }

/// How JavaScript writes a number into text: no `.0` on a whole one.
func jsString(_ value: Double) -> String {
  if value == value.rounded(), abs(value) < 1e21 {
    return value == 0 ? "0" : String(format: "%.0f", value)
  }
  var text = "\(value)"
  if text.contains("e-") {
    // Swift writes 1e-05 where JavaScript writes 0.00001.
    text = NSDecimalNumber(value: value).stringValue
  }
  return text
}

func jsTest(_ pattern: String, _ text: String, options: NSRegularExpression.Options = []) -> Bool {
  // JavaScript's `$` is the end of the text; ICU's also matches before a final line break.
  let pattern = pattern.hasSuffix("$") && !pattern.hasSuffix("\\$") ? String(pattern.dropLast()) + "\\z" : pattern
  guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else { return false }
  return regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
}

/// `text.replace(/pattern/g, replace)`, the replacement made from the match's groups.
func jsReplace(
  _ text: String, _ pattern: String, options: NSRegularExpression.Options = [], all: Bool = true,
  _ replace: ([String?]) -> String
) -> String {
  guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else { return text }
  let source = text as NSString
  var matches = regex.matches(in: text, range: NSRange(location: 0, length: source.length))
  if !all { matches = Array(matches.prefix(1)) }
  var out = ""
  var at = 0
  for match in matches {
    out += source.substring(with: NSRange(location: at, length: match.range.location - at))
    let groups = (0..<match.numberOfRanges).map { index -> String? in
      let range = match.range(at: index)
      return range.location == NSNotFound ? nil : source.substring(with: range)
    }
    out += replace(groups)
    at = match.range.location + match.range.length
  }
  out += source.substring(from: at)
  return out
}

func jsReplace(_ text: String, _ pattern: String, options: NSRegularExpression.Options = [], with replacement: String) -> String {
  jsReplace(text, pattern, options: options) { _ in replacement }
}

// MARK: The template, made whole (template.ts)

private let designHex = "^#[0-9a-fA-F]{6}$"

private func cleanText(_ value: JSONValue?, _ max: Int) -> String {
  guard case .string(let text)? = value else { return "" }
  return jsSlice(text.trimmingCharacters(in: jsWhitespace), max)
}

private func cleanNumber(_ value: JSONValue?, _ min: Double, _ max: Double, _ fallback: Double) -> Double {
  let parsed = jsNumber(value)
  return parsed.isFinite ? Swift.min(max, Swift.max(min, parsed)) : fallback
}

private func cleanID(_ value: JSONValue?) -> String? {
  guard case .string(let text)? = value, jsTest("^[A-Za-z0-9_-]{1,40}$", text) else { return nil }
  return text
}

private func list(_ value: JSONValue?) -> [JSONValue] { value?.arrayValue ?? [] }

private func object(_ value: JSONValue?) -> [String: JSONValue] {
  if case .object(let fields)? = value { return fields }
  return [:]
}

private func cleanShowWhen(_ value: JSONValue?) -> DesignShowWhen? {
  guard let value else { return nil }
  switch value {
  case .object, .array: break
  default: return nil
  }
  let raw = object(value)
  let option = cleanText(raw["option"], DesignTemplateLimits.name)
  let values = Array(list(raw["values"]).map { cleanText($0, DesignTemplateLimits.name) }.filter { !$0.isEmpty }.prefix(50))
  return !option.isEmpty && !values.isEmpty ? DesignShowWhen(option: option, values: values) : nil
}

private func cleanPalette(_ value: JSONValue) -> DesignPalette? {
  let raw = object(value)
  guard let id = cleanID(raw["id"]) else { return nil }
  let colors = list(raw["colors"]).compactMap { entry -> DesignColor? in
    let color = object(entry)
    let hex = cleanText(color["hex"], 7)
    guard jsTest(designHex, hex) else { return nil }
    let name = cleanText(color["name"], DesignTemplateLimits.name)
    return DesignColor(name: name.isEmpty ? hex : name, hex: hex.lowercased())
  }
  let name = cleanText(raw["name"], DesignTemplateLimits.name)
  return DesignPalette(id: id, name: name.isEmpty ? "Colors" : name, colors: Array(colors.prefix(DesignTemplateLimits.colors)))
}

private func cleanArtworkByChoice(_ value: JSONValue?) -> DesignArtworkByChoice? {
  guard let value else { return nil }
  switch value {
  case .object, .array: break
  default: return nil
  }
  let raw = object(value)
  let option = cleanText(raw["option"], DesignTemplateLimits.name)
  var files = DesignArtworkByChoice(option: option, files: [])
  // A stored object's keys come in no order natively; they are read in their sorted order.
  for (key, file) in object(raw["files"]).sorted(by: { $0.key < $1.key }).prefix(50) {
    let name = cleanText(.string(key), DesignTemplateLimits.name)
    if !name.isEmpty, let file = cleanID(file) { files.set(name, file) }
  }
  return !option.isEmpty && !files.files.isEmpty ? files : nil
}

private func cleanView(_ value: JSONValue) -> DesignView? {
  let raw = object(value)
  guard let id = cleanID(raw["id"]) else { return nil }
  let name = cleanText(raw["name"], DesignTemplateLimits.name)
  return DesignView(
    id: id, name: name.isEmpty ? "View" : name, artworkFileId: cleanID(raw["artworkFileId"]),
    widthIn: cleanNumber(raw["widthIn"], 0.5, DesignTemplateLimits.maxInches, 12),
    heightIn: cleanNumber(raw["heightIn"], 0.5, DesignTemplateLimits.maxInches, 12),
    bleedIn: cleanNumber(raw["bleedIn"], 0, 6, 0.125), showWhen: cleanShowWhen(raw["showWhen"]),
    artworkByChoice: cleanArtworkByChoice(raw["artworkByChoice"]))
}

private func cleanZone(_ value: JSONValue, views: Set<String>, palettes: Set<String>) -> DesignZone? {
  let raw = object(value)
  guard let id = cleanID(raw["id"]), let viewId = cleanID(raw["viewId"]), views.contains(viewId),
    let kind = raw["kind"]?.stringValue.flatMap(DesignZoneKind.init(rawValue:))
  else { return nil }
  let x = cleanNumber(raw["x"], 0, 1, 0.25)
  let y = cleanNumber(raw["y"], 0, 1, 0.25)
  let label = cleanText(raw["label"], DesignTemplateLimits.name)
  var zone = DesignZone(
    id: id, viewId: viewId, kind: kind, label: label.isEmpty ? "Design" : label, x: x, y: y,
    width: cleanNumber(raw["width"], 0.01, 1 - x, min(0.5, 1 - x)),
    height: cleanNumber(raw["height"], 0.01, 1 - y, min(0.25, 1 - y)),
    rotation: cleanNumber(raw["rotation"], -360, 360, 0), required: raw["required"] == .bool(true))
  zone.showWhen = cleanShowWhen(raw["showWhen"])
  if let palette = cleanID(raw["paletteId"]), palettes.contains(palette), kind != .logo, kind != .image {
    zone.paletteId = palette
  }
  if kind == .text || kind == .number {
    zone.maxLength = jsRound(
      cleanNumber(raw["maxLength"], 1, kind == .number ? 6 : Double(DesignTemplateLimits.text), kind == .number ? 3 : 20))
    zone.fonts = Array(list(raw["fonts"]).map { cleanText($0, DesignTemplateLimits.name) }.filter { !$0.isEmpty }.prefix(20))
    let placeholder = cleanText(raw["placeholder"], DesignTemplateLimits.text)
    if !placeholder.isEmpty { zone.placeholder = placeholder }
    zone.scale = cleanNumber(raw["scale"], 0.5, 2, 1)
    if raw["outline"] == .bool(true) { zone.outline = true }
    let defaultColor = cleanText(raw["defaultColor"], 7)
    if jsTest(designHex, defaultColor) { zone.defaultColor = defaultColor.lowercased() }
    let defaultOutline = cleanText(raw["defaultOutline"], 7)
    if zone.outline == true, jsTest(designHex, defaultOutline) { zone.defaultOutline = defaultOutline.lowercased() }
  }
  if kind == .logo { zone.maxLogos = jsRound(cleanNumber(raw["maxLogos"], 1, Double(DesignTemplateLimits.logosPerZone), 1)) }
  if kind == .color {
    zone.fillTargets = Array(
      list(raw["fillTargets"]).map { cleanText($0, 80) }.filter { jsTest("^[A-Za-z][A-Za-z0-9_:.-]*$", $0) }.prefix(40))
  }
  return zone
}

private func unique<T: Identifiable>(_ items: [T?]) -> [T] where T.ID == String {
  var seen = Set<String>()
  return items.compactMap { $0 }.filter { seen.insert($0.id).inserted }
}

/// A template as stored or sent, made whole and safe (`cleanDesignTemplate`): unknown fields dropped, every number in
/// range.
func cleanDesignTemplate(_ value: JSONValue?) -> DesignTemplateData {
  let raw = object(value)
  let palettes = Array(unique(list(raw["palettes"]).map(cleanPalette)).prefix(DesignTemplateLimits.palettes))
  let views = Array(unique(list(raw["views"]).map(cleanView)).prefix(DesignTemplateLimits.views))
  let viewIDs = Set(views.map(\.id))
  let paletteIDs = Set(palettes.map(\.id))
  let zones = Array(
    unique(list(raw["zones"]).map { cleanZone($0, views: viewIDs, palettes: paletteIDs) }).prefix(DesignTemplateLimits.zones))
  var productIDs: [String] = []
  for entry in list(raw["productIds"]) {
    let id = cleanText(entry, 128)
    if jsTest("^[^/]{1,128}$", id), !productIDs.contains(id) { productIDs.append(id) }
  }
  let name = cleanText(raw["name"], DesignTemplateLimits.name)
  return DesignTemplateData(
    name: name.isEmpty ? "Template" : name, productIds: Array(productIDs.prefix(DesignTemplateLimits.products)), views: views,
    zones: zones, palettes: palettes, requireLogoRights: raw["requireLogoRights"] != .bool(false))
}

extension DesignShowWhen {
  var json: JSONValue { .object(["option": .string(option), "values": .array(values.map(JSONValue.string))]) }
}

extension DesignTemplateData {
  /// The template as it is stored: the shape `cleanDesignTemplate` answers.
  var json: JSONValue {
    func numbers(_ fields: inout [String: JSONValue], _ pairs: [(String, Double?)]) {
      for (key, value) in pairs { if let value { fields[key] = .number(value) } }
    }
    let views: [JSONValue] = views.map { view in
      var fields: [String: JSONValue] = [
        "id": .string(view.id), "name": .string(view.name), "widthIn": .number(view.widthIn),
        "heightIn": .number(view.heightIn), "bleedIn": .number(view.bleedIn),
      ]
      if let file = view.artworkFileId { fields["artworkFileId"] = .string(file) }
      if let showWhen = view.showWhen { fields["showWhen"] = showWhen.json }
      if let byChoice = view.artworkByChoice {
        fields["artworkByChoice"] = .object([
          "option": .string(byChoice.option),
          "files": .object(Dictionary(byChoice.files.map { ($0.value, JSONValue.string($0.file)) }) { _, last in last }),
        ])
      }
      return .object(fields)
    }
    let zones: [JSONValue] = zones.map { zone in
      var fields: [String: JSONValue] = [
        "id": .string(zone.id), "viewId": .string(zone.viewId), "kind": .string(zone.kind.rawValue),
        "label": .string(zone.label), "x": .number(zone.x), "y": .number(zone.y), "width": .number(zone.width),
        "height": .number(zone.height), "rotation": .number(zone.rotation), "required": .bool(zone.required),
      ]
      if let showWhen = zone.showWhen { fields["showWhen"] = showWhen.json }
      if let palette = zone.paletteId { fields["paletteId"] = .string(palette) }
      numbers(&fields, [("maxLength", zone.maxLength), ("maxLogos", zone.maxLogos), ("scale", zone.scale)])
      if let fonts = zone.fonts { fields["fonts"] = .array(fonts.map(JSONValue.string)) }
      if let targets = zone.fillTargets { fields["fillTargets"] = .array(targets.map(JSONValue.string)) }
      if let placeholder = zone.placeholder { fields["placeholder"] = .string(placeholder) }
      if let outline = zone.outline { fields["outline"] = .bool(outline) }
      if let color = zone.defaultColor { fields["defaultColor"] = .string(color) }
      if let color = zone.defaultOutline { fields["defaultOutline"] = .string(color) }
      return .object(fields)
    }
    let palettes: [JSONValue] = palettes.map { palette in
      .object([
        "id": .string(palette.id), "name": .string(palette.name),
        "colors": .array(palette.colors.map { .object(["name": .string($0.name), "hex": .string($0.hex)]) }),
      ])
    }
    return .object([
      "name": .string(name), "productIds": .array(productIds.map(JSONValue.string)), "views": .array(views),
      "zones": .array(zones), "palettes": .array(palettes), "requireLogoRights": .bool(requireLogoRights),
    ])
  }
}

// MARK: What a save stores (AGL-4354)

/// The pieces of a template that are lists, and what tells one of a list from another.
private let designListKeys = ["views": "id", "zones": "id", "palettes": "id", "colors": "hex"]

/// What a save stores: the stored template with only what the person changed in it. The app reads a template into the
/// fields it knows, and a save replaces the whole record, so storing that reading would erase every setting this version
/// does not know. Three readings are compared instead: the record, what the app read from it, and that reading as edited.
/// What the edit left alone keeps its stored value, at every level; views, zones and palettes are matched by id, colors
/// by hex. The Kotlin plugin's `designTemplateToSave` is the same.
func designTemplateToSave(stored: JSONValue, edited: DesignTemplateData) -> JSONValue {
  let before = cleanDesignTemplate(stored)
  // Cleaned like a stored template, so the two readings differ only where the person changed something.
  let after = cleanDesignTemplate(edited.json)
  guard case .object(var fields)? = mergeDesign(stored, before.json, after.json, key: nil) else { return after.json }
  // A zone this app could not show goes with its view.
  let removedViews = Set(before.views.map(\.id)).subtracting(after.views.map(\.id))
  if case .array(let zones)? = fields["zones"] {
    fields["zones"] = .array(zones.filter { !removedViews.contains($0["viewId"]?.stringValue ?? "") })
  }
  return .object(fields)
}

private func mergeDesign(_ stored: JSONValue?, _ before: JSONValue?, _ after: JSONValue?, key: String?) -> JSONValue? {
  if before == after { return stored }
  if case .object(var fields)? = stored, case .object(let was)? = before, case .object(let now)? = after {
    for name in Set(was.keys).union(now.keys) {
      fields[name] = mergeDesign(fields[name], was[name], now[name], key: name)
    }
    return .object(fields)
  }
  if let name = key.flatMap({ designListKeys[$0] }), case .array(let items)? = stored, case .array(let was)? = before,
    case .array(let now)? = after
  {
    return .array(mergeDesignList(items, was, now, by: name))
  }
  return after
}

private func mergeDesignList(_ stored: [JSONValue], _ before: [JSONValue], _ after: [JSONValue], by name: String) -> [JSONValue] {
  func mark(_ item: JSONValue) -> String? {
    item[name]?.stringValue.map { name == "hex" ? $0.trimmingCharacters(in: jsWhitespace).lowercased() : $0 }
  }
  // Each stored piece and the app's reading of it, in order. A piece the app could not read is `unread`: never shown, so
  // nobody removed it. A second piece under a name already read is dropped, as the reading drops it.
  var source: [Int: Int] = [:]
  var unread: [Int] = []
  let marks = before.map(mark)
  for (at, item) in stored.enumerated() {
    let itemMark = mark(item)
    if let reading = marks.indices.first(where: { source[$0] == nil && itemMark != nil && marks[$0] == itemMark }) {
      source[reading] = at
    } else if itemMark == nil || !marks.contains(itemMark) {
      unread.append(at)
    }
  }
  // Each piece now and the reading it came from: one left alone first, since two colors may share a hex.
  var origin: [Int: Int] = [:]
  var taken = Set<Int>()
  for same in [{ before[$0] == after[$1] }, { marks[$0] == mark(after[$1]) }] as [(Int, Int) -> Bool] {
    for at in after.indices where origin[at] == nil {
      guard let reading = before.indices.first(where: { !taken.contains($0) && same($0, at) }) else { continue }
      origin[at] = reading
      taken.insert(reading)
    }
  }
  var out: [(item: JSONValue, from: Int?)] = after.indices.map { at in
    guard let reading = origin[at], let from = source[reading],
      let item = mergeDesign(stored[from], before[reading], after[at], key: nil)
    else { return (after[at], nil) }
    return (item, from)
  }
  for at in unread {
    let place = out.lastIndex { ($0.from ?? Int.max) < at }.map { $0 + 1 } ?? 0
    out.insert((stored[at], at), at: place)
  }
  return out.map(\.item)
}

/// Every text a stored template holds, so a file any setting names is found, one this app does not know included.
func designFileIds(_ value: JSONValue) -> Set<String> {
  switch value {
  case .string(let text): [text]
  case .array(let items): items.reduce(into: []) { $0.formUnion(designFileIds($1)) }
  case .object(let fields): fields.values.reduce(into: []) { $0.formUnion(designFileIds($1)) }
  default: []
  }
}

/// The product's choices: each variant option's chosen value, and each add-on group's chosen options.
typealias DesignChoices = [String: [String]]

/// A stored `choices` object: a value, or a list of them.
func designChoices(_ value: JSONValue?) -> DesignChoices {
  object(value).compactMapValues { entry in
    if let text = entry.stringValue { return [text] }
    if let values = entry.arrayValue { return values.compactMap(\.stringValue) }
    return nil
  }
}

/// Whether a `showWhen` holds for the product's choices (`showsFor`).
func showsFor(_ showWhen: DesignShowWhen?, _ choices: DesignChoices) -> Bool {
  guard let showWhen else { return true }
  return (choices[showWhen.option] ?? []).contains { showWhen.values.contains($0) }
}

/// The artwork file a view shows for the shopper's choices (`viewArtworkFileId`).
func viewArtworkFileId(_ view: DesignView, _ choices: DesignChoices) -> String? {
  if let byChoice = view.artworkByChoice {
    for value in choices[byChoice.option] ?? [] { if let file = byChoice.file(for: value) { return file } }
  }
  return view.artworkFileId
}

/// Every artwork file a view may show (`viewArtworkFileIds`).
func viewArtworkFileIds(_ view: DesignView) -> [String] {
  var out: [String] = []
  for file in [view.artworkFileId] + (view.artworkByChoice?.files.map(\.file) ?? []) {
    if let file, !out.contains(file) { out.append(file) }
  }
  return out
}

/// The views a shopper sees for their choices, in the template's order (`visibleViews`).
func visibleViews(_ template: DesignTemplateData, _ choices: DesignChoices) -> [DesignView] {
  template.views.filter { showsFor($0.showWhen, choices) }
}

// MARK: A shopper's design (design.ts)

struct DesignZoneValue: Equatable, Sendable {
  var text: String?
  var font: String?
  var color: String?
  var outline: String?
  var fileIds: [String]?
}

struct DesignData: Equatable, Sendable {
  var templateId: String
  var productId: String
  var choices: DesignChoices
  /// The choices as stored: a variant option's value as text, an add-on group's as a list.
  var storedChoices: [String: JSONValue] = [:]
  var values: [String: DesignZoneValue]
  var logoRights: Bool
  var title: String?
}

private func designText(_ value: JSONValue?, _ max: Int) -> String {
  guard case .string(let text)? = value else { return "" }
  return jsSlice(jsReplace(text, "\\s+", with: " ").trimmingCharacters(in: jsWhitespace), max)
}

private func paletteHas(_ template: DesignTemplateData, _ zone: DesignZone, _ hex: String) -> Bool {
  guard let paletteID = zone.paletteId, let palette = template.palettes.first(where: { $0.id == paletteID }) else { return true }
  return palette.colors.contains { $0.hex == hex.lowercased() }
}

/// A design as stored or sent, made safe against its template (`cleanDesign`).
func cleanDesign(_ value: JSONValue?, _ template: DesignTemplateData) -> DesignData {
  let raw = object(value)
  let rawValues = object(raw["values"])
  var choices: DesignChoices = [:]
  var stored: [String: JSONValue] = [:]
  for (key, entry) in object(raw["choices"]).sorted(by: { $0.key < $1.key }).prefix(30) {
    let name = designText(.string(key), 80)
    if name.isEmpty { continue }
    if let entries = entry.arrayValue {
      let values = Array(entries.map { designText($0, 80) }.filter { !$0.isEmpty }.prefix(20))
      if !values.isEmpty {
        choices[name] = values
        stored[name] = .array(values.map(JSONValue.string))
      }
    } else {
      let value = designText(entry, 80)
      if !value.isEmpty {
        choices[name] = [value]
        stored[name] = .string(value)
      }
    }
  }
  var values: [String: DesignZoneValue] = [:]
  for zone in template.zones {
    guard case .object(let entry)? = rawValues[zone.id] else { continue }
    var next = DesignZoneValue()
    if zone.kind == .text || zone.kind == .number {
      let typed = designText(entry["text"], Int(zone.maxLength ?? 80))
      if !typed.isEmpty, zone.kind == .text || jsTest("^[0-9]+$", typed) { next.text = typed }
      let font = designText(entry["font"], 80)
      if !font.isEmpty, (zone.fonts ?? []).isEmpty || zone.fonts?.contains(font) == true { next.font = font }
    }
    if zone.kind != .logo && zone.kind != .image {
      let color = designText(entry["color"], 7)
      if jsTest(designHex, color), paletteHas(template, zone, color) { next.color = color.lowercased() }
    }
    if zone.outline == true, zone.kind == .text || zone.kind == .number {
      let outline = designText(entry["outline"], 7)
      if jsTest(designHex, outline), paletteHas(template, zone, outline) { next.outline = outline.lowercased() }
    }
    if zone.kind == .logo || zone.kind == .image {
      let max = zone.kind == .logo ? Int(zone.maxLogos ?? 1) : 1
      let ids = (entry["fileIds"]?.arrayValue ?? []).compactMap(\.stringValue).filter { jsTest("^[A-Za-z0-9_-]{1,128}$", $0) }
      if !ids.isEmpty { next.fileIds = Array(ids.prefix(max)) }
    }
    if next != DesignZoneValue() { values[zone.id] = next }
  }
  let title = designText(raw["title"], 80)
  return DesignData(
    templateId: designText(raw["templateId"], 128), productId: designText(raw["productId"], 128), choices: choices,
    storedChoices: stored, values: values, logoRights: raw["logoRights"] == .bool(true), title: title.isEmpty ? nil : title)
}

extension DesignData {
  /// The design as `cleanDesign` answers it.
  var json: JSONValue {
    var fields: [String: JSONValue] = [
      "templateId": .string(templateId), "productId": .string(productId), "logoRights": .bool(logoRights),
      "choices": .object(storedChoices),
      "values": .object(values.mapValues(\.json)),
    ]
    if let title { fields["title"] = .string(title) }
    return .object(fields)
  }
}

extension DesignZoneValue {
  var json: JSONValue {
    var fields: [String: JSONValue] = [:]
    if let text { fields["text"] = .string(text) }
    if let font { fields["font"] = .string(font) }
    if let color { fields["color"] = .string(color) }
    if let outline { fields["outline"] = .string(outline) }
    if let fileIds { fields["fileIds"] = .array(fileIds.map(JSONValue.string)) }
    return .object(fields)
  }

  init(_ value: JSONValue?) {
    let raw = object(value)
    self.init(
      text: raw["text"]?.stringValue, font: raw["font"]?.stringValue, color: raw["color"]?.stringValue,
      outline: raw["outline"]?.stringValue, fileIds: raw["fileIds"]?.arrayValue?.compactMap(\.stringValue))
  }
}

/// How a text or number zone's letters are drawn (`zoneLettering`): the shopper's picks, else the template's defaults.
func zoneLettering(_ zone: DesignZone, _ value: DesignZoneValue?) -> (font: String?, color: String, outline: String?) {
  let font = value?.font ?? zone.fonts?.first
  let outline = zone.outline == true ? (value?.outline ?? zone.defaultOutline) : nil
  return (font, value?.color ?? zone.defaultColor ?? "#000000", outline)
}

/// The zones that count for the shopper's choices (`liveZones`).
func liveZones(_ template: DesignTemplateData, _ choices: DesignChoices) -> [DesignZone] {
  let views = Set(visibleViews(template, choices).map(\.id))
  return template.zones.filter { views.contains($0.viewId) && showsFor($0.showWhen, choices) }
}

private func filled(_ zone: DesignZone, _ value: DesignZoneValue?) -> Bool {
  guard let value else { return false }
  switch zone.kind {
  case .text, .number: return !(value.text ?? "").isEmpty
  case .color: return !(value.color ?? "").isEmpty
  case .logo, .image: return !(value.fileIds ?? []).isEmpty
  }
}

private func colorName(_ template: DesignTemplateData, _ zone: DesignZone, _ hex: String) -> String {
  let palette = template.palettes.first { $0.id == zone.paletteId }
  return palette?.colors.first { $0.hex == hex }?.name ?? hex
}

/// The lines an order shows under the product (`designSummary`): one per filled zone, in the template's words.
func designSummary(_ template: DesignTemplateData, _ design: DesignData) -> [String] {
  var lines: [String] = []
  for zone in liveZones(template, design.choices) {
    guard let value = design.values[zone.id], filled(zone, value) else { continue }
    switch zone.kind {
    case .text, .number:
      let drawn = zoneLettering(zone, value)
      let hasColor = !(value.color ?? "").isEmpty || !(zone.defaultColor ?? "").isEmpty
      let extras = [
        drawn.font ?? "", hasColor ? colorName(template, zone, drawn.color) : "",
        drawn.outline.map { "\(colorName(template, zone, $0)) outline" } ?? "",
      ]
      .filter { !$0.isEmpty }
      lines.append("\(zone.label): \(value.text ?? "")\(extras.isEmpty ? "" : " (\(extras.joined(separator: ", ")))")")
    case .color:
      lines.append("\(zone.label): \(colorName(template, zone, value.color ?? ""))")
    case .logo, .image:
      let count = value.fileIds?.count ?? 0
      lines.append("\(zone.label): \(count == 1 ? "1 file" : "\(count) files")")
    }
  }
  return Array(lines.prefix(12))
}

// MARK: Color fills (recolor.ts)

/// The SVG with each named part filled (`recolorSvg`): `fills` maps a part's id to `#rrggbb`.
func recolorSvg(_ svg: String, _ fills: [(id: String, hex: String)]) -> String {
  var out = svg
  for (id, hex) in fills {
    guard jsTest(designHex, hex), jsTest("^[A-Za-z][A-Za-z0-9_:.-]*$", id) else { continue }
    let escaped = NSRegularExpression.escapedPattern(for: id)
    out = jsReplace(out, "<([a-zA-Z][\\w:-]*)([^>]*?\\sid=[\"']\(escaped)[\"'][^>]*?)(/?)>") { groups in
      var attrs = jsReplace(groups[2] ?? "", "\\sfill=[\"'][^\"']*[\"']", with: "")
      attrs = jsReplace(attrs, "(\\sstyle=[\"'][^\"']*?)fill\\s*:\\s*[^;\"']+;?") { $0[1] ?? "" }
      return "<\(groups[1] ?? "")\(attrs) fill=\"\(hex)\"\(groups[3] ?? "")>"
    }
  }
  return out
}

// MARK: A view's print file (print-file.ts)

/// A file the print file places: an SVG's text, or a picture as a `data:` address.
enum PrintAsset: Equatable, Sendable {
  case svg(String)
  case raster(String)
}

private func escapeText(_ value: String) -> String {
  value.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
    .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
}

struct PrintBox {
  var x: Double
  var y: Double
  var width: Double
  var height: Double
}

/// An SVG document's root, placed in a box of the page (`nestSvg`): its own prolog and size dropped.
func nestSvg(_ svg: String, _ box: PrintBox, _ fit: String) -> String {
  var body = jsReplace(svg, "<\\?xml[^>]*\\?>", with: "")
  body = jsReplace(body, "<!DOCTYPE[^>]*>", options: .caseInsensitive, with: "").trimmingCharacters(in: jsWhitespace)
  guard let regex = try? NSRegularExpression(pattern: "<svg\\b([^>]*)>", options: .caseInsensitive),
    let open = regex.firstMatch(in: body, range: NSRange(location: 0, length: (body as NSString).length))
  else { return "" }
  let source = body as NSString
  let given = source.substring(with: open.range(at: 1))
  let attrs = jsReplace(given, "\\s(x|y|width|height|preserveAspectRatio)=(\"[^\"]*\"|'[^']*')", with: "")
    .trimmingCharacters(in: jsWhitespace)
  var viewBox = ""
  if !jsTest("viewBox=", attrs) {
    func size(_ name: String) -> String? {
      guard let regex = try? NSRegularExpression(pattern: "\\s\(name)=[\"']([\\d.]+)"),
        let match = regex.firstMatch(in: given, range: NSRange(location: 0, length: (given as NSString).length))
      else { return nil }
      return (given as NSString).substring(with: match.range(at: 1))
    }
    if let width = size("width"), let height = size("height"), !width.isEmpty, !height.isEmpty {
      viewBox = " viewBox=\"0 0 \(width) \(height)\""
    }
  }
  let aspect = fit == "none" ? "none" : "xMidYMid \(fit)"
  let rest = source.substring(from: open.range.location + open.range.length)
  return
    "<svg \(attrs)\(viewBox) x=\"\(jsString(box.x))\" y=\"\(jsString(box.y))\" width=\"\(jsString(box.width))\" height=\"\(jsString(box.height))\" preserveAspectRatio=\"\(aspect)\">\(rest)"
}

private func place(_ asset: PrintAsset, _ box: PrintBox, _ fit: String) -> String {
  switch asset {
  case .svg(let text): return nestSvg(text, box, fit)
  case .raster(let url):
    let aspect = fit == "none" ? "none" : "xMidYMid \(fit)"
    return
      "<image href=\"\(url)\" x=\"\(jsString(box.x))\" y=\"\(jsString(box.y))\" width=\"\(jsString(box.width))\" height=\"\(jsString(box.height))\" preserveAspectRatio=\"\(aspect)\"/>"
  }
}

private func round3(_ value: Double) -> Double { jsRound(value * 1000) / 1000 }

/// The color fills a design puts on one view's artwork (`viewFills`), in the template's order.
func viewFills(_ template: DesignTemplateData, _ design: DesignData, viewID: String) -> [(id: String, hex: String)] {
  var fills: [(id: String, hex: String)] = []
  for zone in liveZones(template, design.choices) where zone.viewId == viewID && zone.kind == .color {
    guard let color = design.values[zone.id]?.color else { continue }
    for target in zone.fillTargets ?? [] {
      if let at = fills.firstIndex(where: { $0.id == target }) { fills[at].hex = color } else { fills.append((target, color)) }
    }
  }
  return fills
}

/// The print file of one view, as SVG text, in inches (`viewPrintSvg`).
func viewPrintSvg(
  template: DesignTemplateData, design: DesignData, view: DesignView, artwork: PrintAsset?, files: [String: PrintAsset]
) -> String {
  let bleed = view.bleedIn
  let pageWidth = round3(view.widthIn + bleed * 2)
  let pageHeight = round3(view.heightIn + bleed * 2)
  let zones = liveZones(template, design.choices).filter { $0.viewId == view.id }
  var parts: [String] = []
  if let artwork {
    let fills = viewFills(template, design, viewID: view.id)
    let recolored: PrintAsset = if case .svg(let text) = artwork { .svg(recolorSvg(text, fills)) } else { artwork }
    parts.append(place(recolored, PrintBox(x: 0, y: 0, width: pageWidth, height: pageHeight), "none"))
  }
  for zone in zones {
    guard let value = design.values[zone.id] else { continue }
    let box = PrintBox(
      x: round3(bleed + zone.x * view.widthIn), y: round3(bleed + zone.y * view.heightIn),
      width: round3(zone.width * view.widthIn), height: round3(zone.height * view.heightIn))
    let turn =
      zone.rotation != 0
      ? " transform=\"rotate(\(jsString(zone.rotation)) \(jsString(round3(box.x + box.width / 2))) \(jsString(round3(box.y + box.height / 2))))\""
      : ""
    if zone.kind == .text || zone.kind == .number, let text = value.text, !text.isEmpty {
      let fontSize = round3(box.height * 0.8 * (zone.scale ?? 1))
      let wide = Double(text.utf16.count) * fontSize * 0.6 > box.width
      let drawn = zoneLettering(zone, value)
      let outline =
        drawn.outline.map {
          " stroke=\"\($0)\" stroke-width=\"\(jsString(round3(fontSize * 0.14)))\" stroke-linejoin=\"round\" paint-order=\"stroke\""
        } ?? ""
      parts.append(
        "<g\(turn)><text x=\"\(jsString(round3(box.x + box.width / 2)))\" y=\"\(jsString(round3(box.y + box.height / 2)))\" text-anchor=\"middle\" dominant-baseline=\"central\""
          + " font-family=\"\(escapeText(drawn.font ?? "sans-serif"))\" font-weight=\"\(drawn.font != nil ? 400 : 700)\" font-size=\"\(jsString(fontSize))\" fill=\"\(drawn.color)\"\(outline)"
          + "\(wide ? " textLength=\"\(jsString(box.width))\" lengthAdjust=\"spacingAndGlyphs\"" : "")>\(escapeText(text))</text></g>")
    }
    if zone.kind == .logo || zone.kind == .image, let ids = value.fileIds, !ids.isEmpty {
      let slot = box.width / Double(ids.count)
      let placed = ids.enumerated().map { index, file -> String in
        guard let asset = files[file] else { return "" }
        return place(
          asset, PrintBox(x: round3(box.x + slot * Double(index)), y: box.y, width: round3(slot), height: box.height),
          zone.kind == .image ? "slice" : "meet")
      }
      parts.append("<g\(turn)>\(placed.joined())</g>")
    }
  }
  let title = escapeText(
    "\(template.name): \(view.name) (\(jsString(view.widthIn)) x \(jsString(view.heightIn)) in, \(jsString(bleed)) in bleed)")
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
    + "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\" width=\"\(jsString(pageWidth))in\" height=\"\(jsString(pageHeight))in\" viewBox=\"0 0 \(jsString(pageWidth)) \(jsString(pageHeight))\">\n"
    + "<title>\(title)</title>\n" + parts.joined(separator: "\n") + "\n</svg>\n"
}

/// A file name a print shop's folder can hold (`safeFileName`).
func safeFileName(_ value: String) -> String {
  let kept = jsReplace(jsReplace(value, "[^A-Za-z0-9 ._-]+", with: ""), "\\s+", with: "-")
  let name = jsSlice(kept, 60)
  return name.isEmpty ? "file" : name
}

/// The font families a design prints with, once each (`designFonts`).
func designFonts(_ template: DesignTemplateData, _ design: DesignData) -> [String] {
  var out: [String] = []
  for zone in liveZones(template, design.choices)
  where (zone.kind == .text || zone.kind == .number) && !(design.values[zone.id]?.text ?? "").isEmpty {
    if let font = zoneLettering(zone, design.values[zone.id]).font, !out.contains(font) { out.append(font) }
  }
  return out
}

// MARK: The print pack's zip (zip.ts)

private let crcTable: [UInt32] = (0..<256).map { n in
  var c = UInt32(n)
  for _ in 0..<8 { c = c & 1 != 0 ? 0xedb8_8320 ^ (c >> 1) : c >> 1 }
  return c
}

func crc32(_ bytes: [UInt8]) -> UInt32 {
  var crc: UInt32 = 0xffff_ffff
  for byte in bytes { crc = crcTable[Int((crc ^ UInt32(byte)) & 0xff)] ^ (crc >> 8) }
  return crc ^ 0xffff_ffff
}

struct ZipEntry: Sendable {
  var name: String
  var bytes: Data
}

/// The bytes of a zip holding the entries, stored as they are (`zipStored`).
func zipStored(_ entries: [ZipEntry], now: Date = Date(), calendar: Calendar = .current) -> Data {
  let parts = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: now)
  let time = UInt16(truncatingIfNeeded: ((parts.hour ?? 0) << 11) | ((parts.minute ?? 0) << 5) | ((parts.second ?? 0) >> 1))
  let date = UInt16(truncatingIfNeeded: (((parts.year ?? 1980) - 1980) << 9) | ((parts.month ?? 1) << 5) | (parts.day ?? 1))
  var locals = Data()
  var centrals = Data()
  var offset: UInt32 = 0
  func u16(_ data: inout Data, _ value: UInt16) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
  func u32(_ data: inout Data, _ value: UInt32) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
  for entry in entries {
    let name = Data(entry.name.utf8)
    let crc = crc32([UInt8](entry.bytes))
    let size = UInt32(entry.bytes.count)
    u32(&locals, 0x0403_4b50)
    u16(&locals, 20)
    u16(&locals, 0x0800)
    u16(&locals, 0)
    u16(&locals, time)
    u16(&locals, date)
    u32(&locals, crc)
    u32(&locals, size)
    u32(&locals, size)
    u16(&locals, UInt16(name.count))
    u16(&locals, 0)
    locals.append(name)
    locals.append(entry.bytes)
    u32(&centrals, 0x0201_4b50)
    u16(&centrals, 20)
    u16(&centrals, 20)
    u16(&centrals, 0x0800)
    u16(&centrals, 0)
    u16(&centrals, time)
    u16(&centrals, date)
    u32(&centrals, crc)
    u32(&centrals, size)
    u32(&centrals, size)
    u16(&centrals, UInt16(name.count))
    u16(&centrals, 0)
    u16(&centrals, 0)
    u16(&centrals, 0)
    u16(&centrals, 0)
    u32(&centrals, 0)
    u32(&centrals, offset)
    centrals.append(name)
    offset += 30 + UInt32(name.count) + size
  }
  var end = Data()
  u32(&end, 0x0605_4b50)
  u16(&end, 0)
  u16(&end, 0)
  u16(&end, UInt16(entries.count))
  u16(&end, UInt16(entries.count))
  u32(&end, UInt32(centrals.count))
  u32(&end, offset)
  u16(&end, 0)
  return locals + centrals + end
}

// MARK: The store's products (commerce's `productCatalogEntry`, read by `catalog.ts`)

struct CatalogProduct: Identifiable, Equatable, Sendable {
  let id: String
  let name: String
  let options: [(name: String, values: [String])]
  let addOns: [(name: String, options: [String])]

  static func == (a: Self, b: Self) -> Bool { a.id == b.id && a.name == b.name }
}

/// A product document as a picker reads it; nil for one it should not list (`productCatalogEntry`).
func catalogProduct(id: String, _ doc: [String: Any]) -> CatalogProduct? {
  if let deleted = doc["deletedAt"], !(deleted is NSNull) { return nil }
  if doc["status"] as? String == "archived" { return nil }
  func names(_ value: Any?) -> [String] {
    ((value as? [Any]) ?? []).compactMap { $0 as? String }.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
  }
  func text(_ value: Any?) -> String { ((value as? String) ?? (value.map { "\($0)" } ?? "")).trimmingCharacters(in: jsWhitespace) }
  let options = ((doc["options"] as? [Any]) ?? []).compactMap { entry -> (String, [String])? in
    let option = entry as? [String: Any]
    let name = text(option?["name"])
    let values = names(option?["values"])
    return !name.isEmpty && !values.isEmpty ? (name, values) : nil
  }
  let addOns = ((doc["modifierGroups"] as? [Any]) ?? []).compactMap { entry -> (String, [String])? in
    let group = entry as? [String: Any]
    let name = text(group?["name"])
    let choices = ((group?["options"] as? [Any]) ?? []).map { text(($0 as? [String: Any])?["name"]) }.filter { !$0.isEmpty }
    return !name.isEmpty && !choices.isEmpty ? (name, choices) : nil
  }
  let name = text(doc["name"])
  return CatalogProduct(
    id: id, name: name.isEmpty ? "Untitled product" : name, options: options.map { ($0.0, $0.1) },
    addOns: addOns.map { ($0.0, $0.1) })
}

/// A choice a piece can depend on: a variant option or an add-on group, with its values (`CatalogChoice`).
struct CatalogChoice: Equatable, Sendable {
  let name: String
  let addOn: Bool
  var values: [String]
}

/// The choices of the given products, merged by name, values in first-seen order (`catalogChoices`).
func catalogChoices(_ products: [CatalogProduct], _ productIDs: [String]) -> [CatalogChoice] {
  var choices: [CatalogChoice] = []
  func add(_ name: String, _ addOn: Bool, _ values: [String]) {
    let at = choices.firstIndex { $0.name == name } ?? {
      choices.append(CatalogChoice(name: name, addOn: addOn, values: []))
      return choices.count - 1
    }()
    for value in values where !choices[at].values.contains(value) { choices[at].values.append(value) }
  }
  for product in products where productIDs.contains(product.id) {
    for option in product.options { add(option.name, false, option.values) }
    for group in product.addOns { add(group.name, true, group.options) }
  }
  return choices
}
