// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import AglynUI
import Foundation
import WebKit

/*
 * What the Design Studio's pages reach (AGL-4305): the platform's plugin storage as the member (the console's
 * `ConsolePluginStorage` transport: `POST /api/plugin-storage`, files read from `/api/plugin-storage/file`), whether
 * the site runs the Design Studio (the console's realm installs, `/api/orgs/realm-plugins`), the store's products (the
 * console's `commerce.productCatalog`), and the print pack. A view is painted the way the console's `paintView` paints
 * it, by the same canvas script, in a page of the app's own that only ever holds that script and the pictures it is
 * handed: an SVG drawn as a picture never runs.
 */

// MARK: Plugin storage

struct PluginRecordFile: Identifiable, Equatable, Sendable {
  let id: String
  let name: String
  let contentType: String
}

/// A record as a page sees it (`PluginRecordView`).
struct PluginRecord: Identifiable, Equatable, Sendable {
  let id: String
  var published: Bool
  var data: JSONValue
  var files: [PluginRecordFile]

  init(_ value: JSONValue?) {
    id = value?["id"]?.stringValue ?? ""
    published = value?["published"]?.boolValue ?? false
    data = value?["data"] ?? .object([:])
    files = (value?["files"]?.arrayValue ?? []).compactMap { file in
      guard let id = file["id"]?.stringValue else { return nil }
      return PluginRecordFile(
        id: id, name: file["name"]?.stringValue ?? id, contentType: file["contentType"]?.stringValue ?? "application/octet-stream")
    }
  }
}

/// One plugin's records and files on a site, as the signed-in member (`createPluginStorage` over the console's transport).
struct PluginStorageClient: Sendable {
  let api: ConsoleAPIClient
  let hostID: String
  var pluginID = designStudioPluginID

  private func call(_ action: String, _ extra: [String: JSONValue] = [:]) async throws -> JSONValue? {
    var body: [String: JSONValue] = ["hostId": .string(hostID), "pluginId": .string(pluginID), "action": .string(action)]
    body.merge(extra) { _, given in given }
    return try await api.request("/api/plugin-storage", method: .post, body: .object(body))
  }

  func list(_ collection: String) async throws -> [PluginRecord] {
    let body = try await call("list", ["collection": .string(collection), "includeDrafts": false])
    return (body?["records"]?.arrayValue ?? []).map(PluginRecord.init)
  }

  func get(_ recordID: String) async throws -> PluginRecord {
    PluginRecord(try await call("get", ["recordId": .string(recordID)])?["record"])
  }

  func create(_ collection: String, data: JSONValue) async throws -> PluginRecord {
    PluginRecord(try await call("create", ["collection": .string(collection), "data": data])?["record"])
  }

  func update(_ recordID: String, data: JSONValue, published: Bool) async throws -> PluginRecord {
    PluginRecord(
      try await call("update", ["recordId": .string(recordID), "data": data, "published": .bool(published)])?["record"])
  }

  func removeFile(_ recordID: String, _ fileID: String) async throws {
    _ = try await call("remove-file", ["recordId": .string(recordID), "fileId": .string(fileID)])
  }

  /// A file onto the record: a ticket, the signed upload, then finalize (`sendVisitorUpload`).
  func upload(_ recordID: String, _ file: PickedFile) async throws -> PluginRecordFile {
    let ticket = try await call(
      "ticket",
      [
        "recordId": .string(recordID),
        "file": .object([
          "name": .string(file.name), "contentType": .string(file.mimeType), "size": .number(Double(file.data.count)),
        ]),
      ])
    guard let id = ticket?["ticket"]?.stringValue, let url = ticket?["upload"]?["url"]?.stringValue else {
      throw ConsoleAPIError(status: 0, message: "The file could not be sent. Check your connection and try again.")
    }
    var fields: [(String, String)] = []
    if case .object(let raw)? = ticket?["upload"]?["fields"] {
      fields = raw.sorted { $0.key < $1.key }.compactMap { key, value in value.stringValue.map { (key, $0) } }
    }
    try await api.postSignedForm(url, fields: fields, fileName: file.name, contentType: file.mimeType, data: file.data)
    let done = try await call("finalize", ["recordId": .string(recordID), "ticket": .string(id)])
    guard let fileID = done?["file"]?["id"]?.stringValue else {
      throw ConsoleAPIError(status: 0, message: "The file could not be sent. Check your connection and try again.")
    }
    return PluginRecordFile(
      id: fileID, name: done?["file"]?["name"]?.stringValue ?? file.name,
      contentType: done?["file"]?["contentType"]?.stringValue ?? file.mimeType)
  }

  /// One file's bytes, read as the member (a draft's files are not public); nil when it cannot be read.
  func readFile(_ recordID: String, _ fileID: String) async -> DownloadedFile? {
    try? await api.download(
      "/api/plugin-storage/file", method: .get,
      query: [("hostId", hostID), ("record", recordID), ("file", fileID)])
  }
}

/// The route's own words for a refused storage call, else the console's (`asResult`'s `NOT_REACHED`).
func storageProblem(_ error: Error) -> String {
  (error as? ConsoleAPIError).flatMap { $0.status == 0 || $0.message.isEmpty ? nil : $0.message }
    ?? "This could not be saved. Check your connection and try again."
}

/// A content type without its parameters: `image/svg+xml; charset=utf-8` is an SVG.
func plainContentType(_ value: String) -> String {
  value.split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
}

// MARK: Whether the site runs the Design Studio

/// Whether the site's installs (the workspace's pins and its own) include the Design Studio, under any id it answers
/// to: the console registers its page only then.
func designStudioInstalled(_ context: NativePluginContext, hostID: String) async throws -> Bool {
  guard let orgID = context.orgID else { return false }
  let body = try await context.api.request("/api/orgs/realm-plugins", query: [("orgId", orgID), ("hostId", hostID)])
  return (body?["installs"]?.arrayValue ?? []).contains { install in
    let ids = [install["identity"]?.stringValue, install["pluginId"]?.stringValue].compactMap { $0 }
    return ids.contains(designStudioPluginID) || ids.contains(designStudioManifestID)
  }
}

// MARK: The store's products

/// The site's products, as commerce's catalog lists them to other plugins' pages (the first 200 by id).
func loadCatalogProducts(_ context: NativePluginContext, hostID: String) async -> [CatalogProduct] {
  let docs = (try? await context.firestore.readOnce(FirestoreQuery(["hosts", hostID, "products"], limit: 200))) ?? []
  return docs.compactMap { catalogProduct(id: $0.id, $0.data) }
}

// MARK: Painting a view

/// One zone as the canvas draws it, in pixels.
struct PaintZone: Sendable {
  var x: Double
  var y: Double
  var width: Double
  var height: Double
  var rotation: Double
  var text: String?
  var font: String?
  var color: String = "#000000"
  var outline: String?
  var scale: Double = 1
  /// Logos and pictures, as `data:` addresses.
  var files: [String] = []

  var json: JSONValue {
    var fields: [String: JSONValue] = [
      "x": .number(x), "y": .number(y), "width": .number(width), "height": .number(height),
      "rotation": .number(rotation), "color": .string(color), "scale": .number(scale),
      "files": .array(files.map(JSONValue.string)),
    ]
    if let text { fields["text"] = .string(text) }
    if let font { fields["font"] = .string(font) }
    if let outline { fields["outline"] = .string(outline) }
    return .object(fields)
  }
}

/// The console's `paintView`, kept as its own canvas script: white ground, the artwork fitted, each zone's words
/// (shrunk to fit) or pictures (fitted, side by side). `paint` answers a PNG as a `data:` address.
let designPaintScript = """
  const load = (src) => new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = src
  })
  function contain(context, image, x, y, width, height) {
    const naturalWidth = image.naturalWidth || width
    const naturalHeight = image.naturalHeight || height
    const scale = Math.min(width / naturalWidth, height / naturalHeight)
    const drawnWidth = naturalWidth * scale
    const drawnHeight = naturalHeight * scale
    context.drawImage(image, x + (width - drawnWidth) / 2, y + (height - drawnHeight) / 2, drawnWidth, drawnHeight)
  }
  async function paint(spec) {
    const canvas = document.createElement('canvas')
    canvas.width = spec.width
    canvas.height = spec.height
    const context = canvas.getContext('2d')
    if (spec.ground) {
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, spec.width, spec.height)
    }
    const artwork = spec.artwork ? await load(spec.artwork) : null
    if (artwork) contain(context, artwork, 0, 0, spec.width, spec.height)
    for (const zone of spec.zones) {
      const box = { x: zone.x, y: zone.y, width: zone.width, height: zone.height }
      context.save()
      if (zone.rotation) {
        context.translate(box.x + box.width / 2, box.y + box.height / 2)
        context.rotate((zone.rotation * Math.PI) / 180)
        context.translate(-(box.x + box.width / 2), -(box.y + box.height / 2))
      }
      if (zone.text) {
        let size = box.height * 0.8 * zone.scale
        const family = zone.font ? `"${zone.font}", sans-serif` : 'sans-serif'
        const weight = zone.font ? 400 : 700
        context.font = `${weight} ${size}px ${family}`
        const measured = context.measureText(zone.text).width
        if (measured > box.width) {
          size = (size * box.width) / measured
          context.font = `${weight} ${size}px ${family}`
        }
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        if (zone.outline) {
          context.lineJoin = 'round'
          context.lineWidth = size * 0.14
          context.strokeStyle = zone.outline
          context.strokeText(zone.text, box.x + box.width / 2, box.y + box.height / 2)
        }
        context.fillStyle = zone.color
        context.fillText(zone.text, box.x + box.width / 2, box.y + box.height / 2)
      }
      if (zone.files.length) {
        const slot = box.width / zone.files.length
        for (const [index, file] of zone.files.entries()) {
          const image = await load(file)
          if (image) contain(context, image, box.x + slot * index, box.y, slot, box.height)
        }
      }
      context.restore()
    }
    return canvas.toDataURL('image/png')
  }
  """

/// A `data:` address of some bytes.
func dataURL(_ data: Data, _ contentType: String) -> String {
  "data:\(plainContentType(contentType));base64,\(data.base64EncodedString())"
}

/// Runs the paint script in a page of the app's own, one painting at a time.
@MainActor
final class DesignPainter: NSObject, WKNavigationDelegate {
  static let shared = DesignPainter()
  private var web: WKWebView?
  private var loaded: [CheckedContinuation<Void, Never>] = []
  private var ready = false

  private func page() async -> WKWebView {
    if let web, ready { return web }
    if web == nil {
      let configuration = WKWebViewConfiguration()
      configuration.websiteDataStore = .nonPersistent()
      let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 10, height: 10), configuration: configuration)
      view.navigationDelegate = self
      web = view
      view.loadHTMLString("<!DOCTYPE html><html><body><script>\(designPaintScript)</script></body></html>", baseURL: nil)
    }
    await withCheckedContinuation { loaded.append($0) }
    return web!
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    ready = true
    let waiting = loaded
    loaded = []
    waiting.forEach { $0.resume() }
  }

  /// The PNG of a canvas `width` × `height` pixels: the artwork fitted, then the zones.
  func paint(width: Int, height: Int, artwork: String?, zones: [PaintZone], ground: Bool) async -> Data? {
    let spec: JSONValue = .object([
      "width": .number(Double(max(1, width))), "height": .number(Double(max(1, height))), "ground": .bool(ground),
      "artwork": artwork.map(JSONValue.string) ?? .null, "zones": .array(zones.map(\.json)),
    ])
    guard let text = try? String(decoding: spec.encoded(), as: UTF8.self) else { return nil }
    let web = await page()
    guard
      let result = try? await web.callAsyncJavaScript(
        "return await paint(JSON.parse(spec))", arguments: ["spec": text], contentWorld: .page) as? String,
      let comma = result.firstIndex(of: ",")
    else { return nil }
    return Data(base64Encoded: String(result[result.index(after: comma)...]))
  }
}

/// A view's artwork as a picture the screen can show: a PNG or JPEG as it is, an SVG painted at `pixels` wide.
func designArtworkPicture(_ file: DownloadedFile, aspect: Double, pixels: Int = 1200, fills: [(id: String, hex: String)] = [])
  async -> Data?
{
  let type = plainContentType(file.contentType)
  guard type == "image/svg+xml" else { return file.data }
  let svg = recolorSvg(String(decoding: file.data, as: UTF8.self), fills)
  let height = Int((Double(pixels) / max(aspect, 0.001)).rounded())
  return await DesignPainter.shared.paint(
    width: pixels, height: height, artwork: dataURL(Data(svg.utf8), type), zones: [], ground: false)
}

// MARK: The print pack (order-line.tsx)

/// A design opened from an order line: its record, its template and what it holds.
struct LoadedDesign: Sendable {
  let record: PluginRecord
  let template: DesignTemplateData
  let templateRecord: PluginRecord
  let design: DesignData
}

enum LoadDesignOutcome: Sendable {
  case loaded(LoadedDesign)
  case refused(String)
}

/// `loadDesign`: the design's record, then the template it was made on.
func loadDesign(_ storage: PluginStorageClient, _ ref: String) async -> LoadDesignOutcome {
  let record: PluginRecord
  do {
    record = try await storage.get(ref)
  } catch {
    return .refused(storageProblem(error))
  }
  let templateID = record.data["templateId"]?.stringValue ?? ""
  guard let templateRecord = try? await storage.get(templateID) else {
    return .refused("The template this design was made on is gone, so it can’t be drawn.")
  }
  let template = cleanDesignTemplate(templateRecord.data)
  return .loaded(
    LoadedDesign(record: record, template: template, templateRecord: templateRecord, design: cleanDesign(record.data, template)))
}

private func asset(_ file: DownloadedFile) -> PrintAsset {
  let type = plainContentType(file.contentType)
  return type == "image/svg+xml" ? .svg(String(decoding: file.data, as: UTF8.self)) : .raster(dataURL(file.data, type))
}

private func fileExtension(_ type: String) -> String {
  ["image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "application/pdf": "pdf"][type]
    ?? "bin"
}

/// A Google font's files at the weights the print file uses, when it is one (`googleFontFiles`).
private func googleFontFiles(_ family: String) async -> [ZipEntry] {
  let encoded = (family.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.!~*'()"))) ?? family)
    .replacingOccurrences(of: "%20", with: "+")
  guard let url = URL(string: "https://fonts.googleapis.com/css2?family=\(encoded):wght@400;700&display=block"),
    let (body, response) = try? await URLSession.shared.data(from: url), (response as? HTTPURLResponse)?.statusCode == 200
  else { return [] }
  var urls: [String] = []
  let css = String(decoding: body, as: UTF8.self)
  _ = jsReplace(css, "url\\((https://fonts\\.gstatic\\.com/[^)]+)\\)") { groups in
    if let url = groups[1], !urls.contains(url) { urls.append(url) }
    return ""
  }
  var entries: [ZipEntry] = []
  for (index, link) in urls.prefix(6).enumerated() {
    guard let url = URL(string: link), let (font, answer) = try? await URLSession.shared.data(from: url),
      (answer as? HTTPURLResponse)?.statusCode == 200
    else { continue }
    let type = link.split(separator: ".").last.map(String.init) ?? "woff2"
    entries.append(ZipEntry(name: "fonts/\(safeFileName(family))-\(index + 1).\(type)", bytes: font))
  }
  return entries
}

/// Every file of the print pack (`buildPack`): an SVG and a PNG per view, the shopper's files, the fonts, a note.
func buildDesignPack(_ storage: PluginStorageClient, _ loaded: LoadedDesign, orderLabel: String) async -> [ZipEntry] {
  let (record, template, templateRecord, design) = (loaded.record, loaded.template, loaded.templateRecord, loaded.design)
  var entries: [ZipEntry] = []
  var assets: [String: PrintAsset] = [:]
  var pictures: [String: String] = [:]
  for file in record.files {
    guard let read = await storage.readFile(record.id, file.id) else { continue }
    assets[file.id] = asset(read)
    pictures[file.id] = dataURL(read.data, read.contentType)
    if file.name != "preview.png" {
      let base = safeFileName(jsReplace(file.name, "\\.[^.]+$", with: ""))
      entries.append(
        ZipEntry(name: "customer-files/\(base).\(fileExtension(plainContentType(file.contentType)))", bytes: read.data))
    }
  }
  for view in visibleViews(template, design.choices) {
    var artworkFile: DownloadedFile?
    if let fileID = viewArtworkFileId(view, design.choices) { artworkFile = await storage.readFile(templateRecord.id, fileID) }
    let artwork = artworkFile.map(asset)
    let base = safeFileName(view.name)
    let svg = viewPrintSvg(template: template, design: design, view: view, artwork: artwork, files: assets)
    entries.append(ZipEntry(name: "print/\(base).svg", bytes: Data(svg.utf8)))
    let zones = template.zones.filter { $0.viewId == view.id }
    if let png = await paintDesignView(
      view: view, zones: zones, design: design, artwork: artworkFile.map { dataURL($0.data, $0.contentType) },
      pictures: pictures, pixels: 2400)
    {
      entries.append(ZipEntry(name: "preview/\(base).png", bytes: png))
    }
  }
  let fonts = designFonts(template, design)
  var included: [String] = []
  for family in fonts {
    let files = await googleFontFiles(family)
    if !files.isEmpty { included.append(family) }
    entries.append(contentsOf: files)
  }
  let own = fonts.filter { !included.contains($0) }
  let lines =
    ["\(template.name) — \(orderLabel)", ""] + designSummary(template, design) + [
      "",
      "print/      one SVG per printed piece, at its real size in inches with bleed. Text is live text.",
      "preview/    a picture of each piece, as the customer saw it.",
      "customer-files/  the logos and pictures the customer sent, as sent.",
      included.isEmpty ? "" : "fonts/      \(included.joined(separator: ", ")). Install them before opening the SVGs.",
      own.isEmpty ? "" : "Your own fonts: \(own.joined(separator: ", ")). Install your copy before opening the SVGs.",
      design.logoRights ? "The customer confirmed they may use the logos they sent." : "",
    ]
  let note = lines.enumerated().filter { index, line in !line.isEmpty || (index > 0 && !lines[index - 1].isEmpty) }.map(\.element)
  entries.append(ZipEntry(name: "README.txt", bytes: Data((note.joined(separator: "\n") + "\n").utf8)))
  return entries
}

/// One view painted as the shopper sees it, `pixels` wide (`paintView`).
func paintDesignView(
  view: DesignView, zones: [DesignZone], design: DesignData, artwork: String?, pictures: [String: String], pixels: Int
) async -> Data? {
  let width = Double(pixels)
  let height = jsRound(width * view.heightIn / view.widthIn)
  let painted = zones.compactMap { zone -> PaintZone? in
    let value = design.values[zone.id]
    var paint = PaintZone(
      x: zone.x * width, y: zone.y * height, width: zone.width * width, height: zone.height * height, rotation: zone.rotation)
    if zone.kind == .text || zone.kind == .number, let text = value?.text, !text.isEmpty {
      let drawn = zoneLettering(zone, value)
      paint.text = text
      paint.font = drawn.font
      paint.color = drawn.color
      paint.outline = drawn.outline
      paint.scale = zone.scale ?? 1
    }
    if zone.kind == .logo || zone.kind == .image, let ids = value?.fileIds, !ids.isEmpty {
      // A file the record no longer has keeps its slot, empty, as the console's canvas leaves it.
      paint.files = ids.map { pictures[$0] ?? "data:," }
    }
    return paint.text == nil && paint.files.isEmpty ? nil : paint
  }
  return await DesignPainter.shared.paint(width: pixels, height: Int(height), artwork: artwork, zones: painted, ground: true)
}
