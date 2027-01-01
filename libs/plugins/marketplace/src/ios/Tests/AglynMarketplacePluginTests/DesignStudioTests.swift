// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import Foundation
import XCTest

@testable import AglynMarketplacePlugin

/// The console's own answers (function-cases.generated.json) for the Design Studio's model: the Kotlin
/// `DesignStudioCasesTest` replays the same.
private func designCases(_ name: String) throws -> [(args: [Any], result: Any)] {
  var url = URL(fileURLWithPath: #filePath)
  for _ in 0..<7 { url.deleteLastPathComponent() }
  url.appendPathComponent("native/contracts/function-cases.generated.json")
  let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
  let function = (root?["functions"] as? [String: Any])?[name] as? [String: Any]
  let cases = try XCTUnwrap(function?["cases"] as? [[String: Any]], "no cases for \(name)")
  XCTAssertFalse(cases.isEmpty, name)
  return cases.map { ($0["args"] as? [Any] ?? [], $0["result"] ?? NSNull()) }
}

private func json(_ value: Any) -> JSONValue? { jsonValue(value) }

/// One view as a template holds it.
private func designView(_ raw: Any) -> DesignView {
  cleanDesignTemplate(.object(["views": .array([json(raw) ?? .null])])).views[0]
}

private func asset(_ raw: Any?) -> PrintAsset? {
  guard let raw = raw as? [String: Any] else { return nil }
  return raw["kind"] as? String == "svg" ? .svg(raw["text"] as? String ?? "") : .raster(raw["dataUrl"] as? String ?? "")
}

final class DesignStudioTests: XCTestCase {
  func testCleanDesignTemplateIsTheConsoles() throws {
    for (index, item) in try designCases("cleanDesignTemplate").enumerated() {
      XCTAssertEqual(cleanDesignTemplate(json(item.args[0])).json, json(item.result), "case \(index)")
    }
  }

  func testShowsForIsTheConsoles() throws {
    for (index, item) in try designCases("showsFor").enumerated() {
      let raw = item.args[0] as! [String: Any]
      let showWhen = DesignShowWhen(option: raw["option"] as! String, values: raw["values"] as! [String])
      XCTAssertEqual(showsFor(showWhen, designChoices(json(item.args[1]))), item.result as? Bool, "case \(index)")
    }
  }

  func testViewArtworkIsTheConsoles() throws {
    for (index, item) in try designCases("viewArtworkFileId").enumerated() {
      XCTAssertEqual(
        viewArtworkFileId(designView(item.args[0]), designChoices(json(item.args[1]))), item.result as? String, "case \(index)")
    }
    for (index, item) in try designCases("viewArtworkFileIds").enumerated() {
      XCTAssertEqual(viewArtworkFileIds(designView(item.args[0])), item.result as? [String], "case \(index)")
    }
  }

  func testVisibleViewsAndLiveZonesAreTheConsoles() throws {
    for (index, item) in try designCases("visibleViews").enumerated() {
      // The console's answer is the template it was handed; the ids say which.
      let template = cleanDesignTemplate(json(item.args[0]))
      let ids = (item.result as! [[String: Any]]).map { $0["id"] as! String }
      XCTAssertEqual(visibleViews(template, designChoices(json(item.args[1]))).map(\.id), ids, "case \(index)")
    }
    for (index, item) in try designCases("liveZones").enumerated() {
      let template = cleanDesignTemplate(json(item.args[0]))
      let ids = (item.result as! [[String: Any]]).map { $0["id"] as! String }
      XCTAssertEqual(liveZones(template, designChoices(json(item.args[1]))).map(\.id), ids, "case \(index)")
    }
  }

  func testCleanDesignIsTheConsoles() throws {
    for (index, item) in try designCases("cleanDesign").enumerated() {
      let template = cleanDesignTemplate(json(item.args[1]))
      XCTAssertEqual(cleanDesign(json(item.args[0]), template).json, json(item.result), "case \(index)")
    }
  }

  func testZoneLetteringIsTheConsoles() throws {
    let template = cleanDesignTemplate(json(try designCases("cleanDesignTemplate")[0].args[0]))
    for (index, item) in try designCases("zoneLettering").enumerated() {
      let id = (item.args[0] as! [String: Any])["id"] as! String
      let zone = try XCTUnwrap(template.zones.first { $0.id == id })
      let drawn = zoneLettering(zone, DesignZoneValue(json(item.args[1])))
      var fields: [String: JSONValue] = ["color": .string(drawn.color)]
      if let font = drawn.font { fields["font"] = .string(font) }
      if let outline = drawn.outline { fields["outline"] = .string(outline) }
      XCTAssertEqual(JSONValue.object(fields), json(item.result), "case \(index)")
    }
  }

  func testSummaryAndFontsAreTheConsoles() throws {
    for name in ["designSummary", "designFonts"] {
      for (index, item) in try designCases(name).enumerated() {
        let template = cleanDesignTemplate(json(item.args[0]))
        let design = cleanDesign(json(item.args[1]), template)
        let got = name == "designSummary" ? designSummary(template, design) : designFonts(template, design)
        XCTAssertEqual(got, item.result as? [String], "\(name) case \(index)")
      }
    }
  }

  func testPrintFileIsTheConsoles() throws {
    for (index, item) in try designCases("nestSvg").enumerated() {
      let box = item.args[1] as! [String: Double]
      let got = nestSvg(
        item.args[0] as! String, PrintBox(x: box["x"]!, y: box["y"]!, width: box["width"]!, height: box["height"]!),
        item.args[2] as! String)
      XCTAssertEqual(got, item.result as? String, "nestSvg case \(index)")
    }
    for (index, item) in try designCases("recolorSvg").enumerated() {
      let fills = (item.args[1] as! [String: String]).sorted { $0.key < $1.key }.map { (id: $0.key, hex: $0.value) }
      XCTAssertEqual(recolorSvg(item.args[0] as! String, fills), item.result as? String, "recolorSvg case \(index)")
    }
    for (index, item) in try designCases("viewPrintSvg").enumerated() {
      let input = item.args[0] as! [String: Any]
      let template = cleanDesignTemplate(json(input["template"]!))
      let design = cleanDesign(json(input["design"]!), template)
      let viewID = (input["view"] as! [String: Any])["id"] as! String
      let view = try XCTUnwrap(template.views.first { $0.id == viewID })
      let files = (input["files"] as? [String: Any] ?? [:]).compactMapValues(asset)
      let got = viewPrintSvg(template: template, design: design, view: view, artwork: asset(input["artwork"]), files: files)
      XCTAssertEqual(got, item.result as? String, "viewPrintSvg case \(index)")
    }
    for (index, item) in try designCases("safeFileName").enumerated() {
      XCTAssertEqual(safeFileName(item.args[0] as! String), item.result as? String, "safeFileName case \(index)")
    }
  }

  // MARK: Saving keeps what the app does not know (AGL-4354)

  /// A template with every field the console stores (`template-every-field.fixture.json`), and at every level a field no
  /// version of this app has heard of.
  private func everyField() throws -> JSONValue {
    var url = URL(fileURLWithPath: #filePath)
    for _ in 0..<6 { url.deleteLastPathComponent() }
    url.appendPathComponent("design-studio/src/lib/model/template-every-field.fixture.json")
    let fixture = try XCTUnwrap(JSONValue.decode(Data(contentsOf: url)))
    return fromTheFuture(fixture, in: nil)
  }

  private func fromTheFuture(_ value: JSONValue, in key: String?) -> JSONValue {
    switch value {
    case .object(var fields):
      for (name, field) in fields { fields[name] = fromTheFuture(field, in: name) }
      // A map keyed by a choice's values holds no fields of its own.
      if key != "files", key != "places" { fields["fromTheFuture"] = .object(["on": .bool(true), "steps": .array([.number(1), .null])]) }
      return .object(fields)
    case .array(let items): return .array(items.map { fromTheFuture($0, in: nil) })
    default: return value
    }
  }

  /// `stored` with one value replaced, at a path of keys and item positions; nil removes it.
  private func setting(_ stored: JSONValue, _ path: [Any], _ value: JSONValue?) -> JSONValue {
    guard let step = path.first else { return value ?? .null }
    let rest = Array(path.dropFirst())
    if let key = step as? String, case .object(var fields) = stored {
      fields[key] = rest.isEmpty ? value : fields[key].map { setting($0, rest, value) }
      return .object(fields)
    }
    if let at = step as? Int, case .array(var items) = stored {
      if rest.isEmpty, value == nil { items.remove(at: at) } else { items[at] = setting(items[at], rest, value) }
      return .array(items)
    }
    XCTFail("no such path \(path)")
    return stored
  }

  private func saved(_ stored: JSONValue, _ edit: (inout DesignTemplateData) -> Void) -> JSONValue {
    var template = cleanDesignTemplate(stored)
    edit(&template)
    return designTemplateToSave(stored: stored, edited: template)
  }

  func testAnUnrelatedEditKeepsEveryField() throws {
    let stored = try everyField()
    XCTAssertEqual(saved(stored) { _ in }, stored)
    XCTAssertEqual(saved(stored) { $0.name = "Renamed" }, setting(stored, ["name"], .string("Renamed")))
    XCTAssertEqual(saved(stored) { $0.requireLogoRights = false }, setting(stored, ["requireLogoRights"], .bool(false)))
    XCTAssertEqual(saved(stored) { $0.productIds = [] }, setting(stored, ["productIds"], .array([])))
  }

  func testAnEditInsideAPieceKeepsTheRestOfIt() throws {
    let stored = try everyField()
    XCTAssertEqual(saved(stored) { $0.views[0].widthIn = 20 }, setting(stored, ["views", 0, "widthIn"], .number(20)))
    XCTAssertEqual(saved(stored) { $0.zones[0].x = 0.1 }, setting(stored, ["zones", 0, "x"], .number(0.1)))
    XCTAssertEqual(saved(stored) { $0.zones[3].maxLogos = 4 }, setting(stored, ["zones", 3, "maxLogos"], .number(4)))
    XCTAssertEqual(
      saved(stored) { $0.zones[0].showWhen?.values = ["L"] },
      setting(stored, ["zones", 0, "showWhen", "values"], .array([.string("L")])))
    XCTAssertEqual(
      saved(stored) { $0.views[0].artworkByChoice?.set("Black", "new-file") },
      setting(stored, ["views", 0, "artworkByChoice", "files", "Black"], .string("new-file")))
    XCTAssertEqual(saved(stored) { $0.palettes[0].name = "Crew" }, setting(stored, ["palettes", 0, "name"], .string("Crew")))
    XCTAssertEqual(
      saved(stored) { $0.palettes[0].colors[1].name = "Forest" },
      setting(stored, ["palettes", 0, "colors", 1, "name"], .string("Forest")))
  }

  func testClearingASettingTheAppKnowsClearsIt() throws {
    let stored = try everyField()
    XCTAssertEqual(saved(stored) { $0.zones[0].showWhen = nil }, setting(stored, ["zones", 0, "showWhen"], nil))
    XCTAssertEqual(saved(stored) { $0.zones[0].placeholder = "" }, setting(stored, ["zones", 0, "placeholder"], nil))
    XCTAssertEqual(saved(stored) { $0.views[0].artworkByChoice = nil }, setting(stored, ["views", 0, "artworkByChoice"], nil))
  }

  func testRemovingAPieceRemovesIt() throws {
    let stored = try everyField()
    XCTAssertEqual(saved(stored) { $0.zones.remove(at: 1) }, setting(stored, ["zones", 1], nil))
    XCTAssertEqual(saved(stored) { $0.palettes[0].colors.remove(at: 0) }, setting(stored, ["palettes", 0, "colors", 0], nil))
    let noPalette = setting(setting(stored, ["palettes", 1], nil), ["zones", 4, "paletteId"], nil)
    XCTAssertEqual(
      saved(stored) {
        $0.palettes.remove(at: 1)
        $0.zones[4].paletteId = nil
      }, noPalette)
    let front = setting(setting(stored, ["views", 1], nil), ["zones", 0], nil)
    XCTAssertEqual(
      saved(stored) {
        $0.views.remove(at: 1)
        $0.zones.removeAll { $0.viewId == "back" }
      }, setting(front, ["zones", 0], nil))
  }

  /// A color is known by its hex: another hex is another color, so the old one's ink does not follow it.
  func testAColorGivenANewHexStartsFresh() throws {
    let stored = try everyField()
    XCTAssertEqual(
      saved(stored) { $0.palettes[0].colors[1].hex = "#00ff00" },
      setting(
        stored, ["palettes", 0, "colors", 1], .object(["name": .string("Juniper green"), "hex": .string("#00ff00")])))
    let shouting = setting(stored, ["palettes", 0, "colors", 1, "hex"], .string("#2F6B4F"))
    XCTAssertEqual(
      saved(shouting) { $0.palettes[0].colors[1].name = "Forest" },
      setting(shouting, ["palettes", 0, "colors", 1, "name"], .string("Forest")))
  }

  /// Two colors may share a hex: removing one leaves the other whole.
  func testColorsSharingAHexStayApart() throws {
    let twin = JSONValue.object(["name": .string("Night"), "hex": .string("#1f2937"), "cmyk": .array([.number(1)])])
    let stored = setting(try everyField(), ["palettes", 0, "colors", 2], twin)
    XCTAssertEqual(saved(stored) { $0.palettes[0].colors.remove(at: 0) }, setting(stored, ["palettes", 0, "colors", 0], nil))
  }

  func testWhatIsAddedIsAddedBesideTheRest() throws {
    let stored = try everyField()
    let next = saved(stored) {
      $0.views.append(DesignView(id: "sleeve", name: "Sleeve", widthIn: 4, heightIn: 4, bleedIn: 0.125))
    }
    guard case .array(let views)? = next["views"], case .array(let before)? = stored["views"] else { return XCTFail("no views") }
    XCTAssertEqual(Array(views.prefix(2)), before)
    XCTAssertEqual(views.count, 3)
    XCTAssertEqual(views[2]["id"], .string("sleeve"))
  }

  /// A zone of a kind this app does not know is never shown, and stays where it was until its view goes.
  func testAZoneTheAppCannotShowStays() throws {
    let stored = setting(try everyField(), ["zones", 1, "kind"], .string("barcode"))
    XCTAssertEqual(cleanDesignTemplate(stored).zones.map(\.id), ["name", "small-number", "logo", "body"])
    XCTAssertEqual(saved(stored) { $0.zones[0].x = 0.1 }, setting(stored, ["zones", 0, "x"], .number(0.1)))
    XCTAssertEqual(saved(stored) { $0.zones.remove(at: 0) }, setting(stored, ["zones", 0], nil))
    let front = saved(stored) {
      $0.views.remove(at: 1)
      $0.zones.removeAll { $0.viewId == "back" }
    }
    XCTAssertEqual(cleanDesignTemplate(front).zones.map(\.id), ["small-number", "logo", "body"])
    guard case .array(let zones)? = front["zones"] else { return XCTFail("no zones") }
    XCTAssertEqual(zones.count, 3)
  }

  /// Artwork is let go only when nothing in the saved template names it, a setting the app does not know included.
  func testAFileAnUnknownSettingNamesIsKept() throws {
    let stored = setting(try everyField(), ["views", 1, "lining"], .object(["file": .string("lining-art")]))
    let next = saved(stored) { $0.views[0].artworkByChoice = nil }
    let named = designFileIds(next)
    XCTAssertTrue(named.isSuperset(of: ["tee-front-white", "tee-back", "lining-art"]))
    XCTAssertFalse(named.contains("tee-front-black"))
  }

  func testCrc32IsTheConsoles() throws {
    for (index, item) in try designCases("crc32").enumerated() {
      let bytes = (item.args[0] as! [NSNumber]).map(\.uint8Value)
      XCTAssertEqual(Double(crc32(bytes)), (item.result as? NSNumber)?.doubleValue, "case \(index)")
    }
  }

  /// The zip opens: each entry's local header, the central directory and its end, stored, with each file's CRC.
  func testZipStoredLaysOutAStoredZip() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "UTC")!
    let now = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 12, day: 17, hour: 9, minute: 30, second: 8)))
    let entries = [ZipEntry(name: "README.txt", bytes: Data("hello".utf8)), ZipEntry(name: "print/Front.svg", bytes: Data())]
    let zip = [UInt8](zipStored(entries, now: now, calendar: calendar))
    func u16(_ at: Int) -> Int { Int(zip[at]) | Int(zip[at + 1]) << 8 }
    func u32(_ at: Int) -> UInt32 { UInt32(u16(at)) | UInt32(u16(at + 2)) << 16 }
    XCTAssertEqual(u32(0), 0x0403_4b50)
    XCTAssertEqual(u16(8), 0, "stored")
    XCTAssertEqual(u16(10), (9 << 11) | (30 << 5) | 4, "time")
    XCTAssertEqual(u16(12), ((2026 - 1980) << 9) | (12 << 5) | 17, "date")
    XCTAssertEqual(u32(14), 907_060_870, "crc of hello")
    XCTAssertEqual(u32(18), 5)
    XCTAssertEqual(u16(26), 10)
    XCTAssertEqual(String(decoding: zip[30..<40], as: UTF8.self), "README.txt")
    XCTAssertEqual(String(decoding: zip[40..<45], as: UTF8.self), "hello")
    let end = zip.count - 22
    XCTAssertEqual(u32(end), 0x0605_4b50)
    XCTAssertEqual(u16(end + 8), 2)
    XCTAssertEqual(u16(end + 10), 2)
    let central = Int(u32(end + 16))
    XCTAssertEqual(u32(central), 0x0201_4b50)
    XCTAssertEqual(Int(u32(end + 12)), end - central)
  }

  func testCatalogChoicesMergeByName() {
    let a = catalogProduct(
      id: "a",
      ["name": "Tee", "options": [["name": "Color", "values": ["Red", "Blue"]]], "modifierGroups": [["name": "Back print", "options": [["name": "Yes"]]]]])
    let b = catalogProduct(id: "b", ["name": "Hoodie", "options": [["name": "Color", "values": ["Blue", "Green"]]]])
    XCTAssertNil(catalogProduct(id: "c", ["name": "Gone", "status": "archived"]))
    let choices = catalogChoices([a!, b!], ["a", "b"])
    XCTAssertEqual(choices.map(\.name), ["Color", "Back print"])
    XCTAssertEqual(choices.first?.values, ["Red", "Blue", "Green"])
    XCTAssertEqual(choices.last?.addOn, true)
  }
}
