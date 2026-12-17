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
