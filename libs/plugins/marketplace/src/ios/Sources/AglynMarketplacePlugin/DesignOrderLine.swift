// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

/*
 * Under an order line that carries a design (AGL-4305), the console's `DesignOrderLine`: Open design (the picture the
 * customer saved, the design's lines and whether they confirmed the logo rights) and Download print pack (one print SVG
 * and one picture per side, the customer's files, the fonts and a note, zipped). The order page hands its line through
 * the `orderLine` zone's props; the Kotlin plugin's DesignOrderLine.kt draws the same.
 */

/// The props the order page's `orderLine` zone hands its widgets.
enum OrderLineZoneProps {
  static let lineName = "lineName"
  static let orderNumber = "orderNumber"
  /// The line's `extensions`, as JSON: `[{ pluginId, ref, title, previewUrl }]`.
  static let extensions = "lineExtensions"
}

/// A zip waiting on the share sheet.
private struct DesignPack: Identifiable {
  let url: URL
  var id: URL { url }
}

struct DesignOrderLineWidget: View {
  let context: NativePluginContext
  @Environment(\.slotProps) private var props
  @State private var open: LoadedDesign?
  @State private var preview: Data?
  @State private var busy: String?
  @State private var error: String?
  @State private var pack: DesignPack?

  private var refs: [String] {
    guard let text = props[OrderLineZoneProps.extensions],
      let list = try? JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)).arrayValue
    else { return [] }
    return list.filter { $0["pluginId"]?.stringValue == designStudioPluginID }.compactMap { $0["ref"]?.stringValue }
  }

  private var storage: PluginStorageClient? { context.hostID.map { PluginStorageClient(api: context.api, hostID: $0) } }

  private var orderLabel: String {
    "Order \(props[OrderLineZoneProps.orderNumber] ?? ""), \(props[OrderLineZoneProps.lineName] ?? "")"
      .trimmingCharacters(in: .whitespaces)
  }

  var body: some View {
    if !refs.isEmpty, storage != nil {
      VStack(alignment: .leading, spacing: AglynSpace.one) {
        ForEach(refs, id: \.self) { ref in
          HStack(spacing: AglynSpace.one) {
            Button(busy == "view:\(ref)" ? "Opening…" : "Open design") { Task { await view(ref) } }
              .buttonStyle(.aglynSecondary)
              .disabled(busy != nil)
              .accessibilityIdentifier("design-open-\(ref)")
            Button(busy == "pack:\(ref)" ? "Making the print pack…" : "Download print pack") { Task { await download(ref) } }
              .buttonStyle(.aglynProminent)
              .disabled(busy != nil)
              .accessibilityIdentifier("design-pack-\(ref)")
          }
        }
        if let error { AglynNotice(error, tone: .error) { self.error = nil } }
      }
      .padding(.leading, AglynSpace.two)
      .sheet(item: Binding(get: { open.map { OpenDesign(loaded: $0) } }, set: { if $0 == nil { open = nil } })) { shown in
        designSheet(shown.loaded)
      }
      .sheet(item: $pack) { file in
        NavigationStack {
          VStack(spacing: AglynSpace.two) {
            Label(file.url.lastPathComponent, systemImage: "doc.zipper").font(AglynFont.body)
            ShareLink(item: file.url) { Label("Share…", systemImage: "square.and.arrow.up") }
              .buttonStyle(.aglynProminent)
              .accessibilityIdentifier("design-pack-share")
          }
          .padding(AglynSpace.two)
          .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { pack = nil } } }
        }
        .presentationDetents([.medium])
      }
    }
  }

  private struct OpenDesign: Identifiable {
    let loaded: LoadedDesign
    var id: String { loaded.record.id }
  }

  private func designSheet(_ loaded: LoadedDesign) -> some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: AglynSpace.two) {
          if let picture = preview.flatMap(designImage) {
            picture.resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: 480)
              .background(AglynColor.secondary.opacity(0.08)).clipShape(RoundedRectangle(cornerRadius: 4))
              .accessibilityLabel("\(loaded.template.name) as the customer designed it")
          }
          VStack(alignment: .leading, spacing: 2) {
            ForEach(designSummary(loaded.template, loaded.design), id: \.self) { Text($0).font(AglynFont.body) }
          }
          Text(
            loaded.design.logoRights
              ? "The customer confirmed they may use the logos they sent." : "No logo rights confirmation on this design."
          )
          .font(AglynFont.caption).foregroundStyle(.secondary)
        }
        .padding(AglynSpace.two)
        .frame(maxWidth: .infinity, alignment: .leading)
      }
      .navigationTitle(loaded.template.name)
      #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Close") { open = nil } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Download print pack") { Task { await download(loaded.record.id, loaded: loaded) } }
            .disabled(busy != nil)
            .accessibilityIdentifier("design-sheet-pack")
        }
      }
    }
  }

  private func view(_ ref: String) async {
    guard let storage else { return }
    busy = "view:\(ref)"
    error = nil
    let outcome = await loadDesign(storage, ref)
    busy = nil
    switch outcome {
    case .refused(let words): error = words
    case .loaded(let loaded):
      preview = nil
      open = loaded
      if let file = loaded.record.files.last(where: { $0.name == "preview.png" }) {
        preview = await storage.readFile(loaded.record.id, file.id)?.data
      }
    }
  }

  private func download(_ ref: String, loaded given: LoadedDesign? = nil) async {
    guard let storage else { return }
    busy = "pack:\(ref)"
    error = nil
    defer { busy = nil }
    let loaded: LoadedDesign
    if let given {
      loaded = given
    } else {
      switch await loadDesign(storage, ref) {
      case .refused(let words): return error = words
      case .loaded(let design): loaded = design
      }
    }
    let entries = await buildDesignPack(storage, loaded, orderLabel: orderLabel)
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(
      "\(safeFileName("\(orderLabel) \(loaded.template.name)")).zip")
    do {
      try zipStored(entries).write(to: url)
      open = nil
      pack = DesignPack(url: url)
    } catch {
      self.error = "The print pack could not be made. Try again."
    }
  }
}
