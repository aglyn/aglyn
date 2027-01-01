// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

/*
 * The Design Studio's page in the apps (AGL-4305), the console's `DesignStudioTemplatesPage` and `TemplateEditor`: a
 * site's design templates, and one template's products, views and zones (placed on its artwork by dragging), palettes
 * and settings. Behind what the console's route asks first: the site runs the Design Studio, then `site.edit`. The
 * Kotlin plugin's DesignStudioScreens.kt draws the same.
 */

let marketplaceDesignStudioScreen = "marketplace.design-studio"

private let refusedDesignStudio =
  "You don't have permission to open Design Studio. A member holding \"Manage members\" can grant it from Team."
private let unavailableDesignStudio =
  "This page isn't available. The plugin that provides it may be turned off for this site, or the page may have moved. Turn the plugin on under Plugins."

/// A new id for a view, zone or palette: the prefix and eight letters or digits.
func designNewID(_ prefix: String) -> String {
  let letters = Array("abcdefghijklmnopqrstuvwxyz0123456789")
  return prefix + String((0..<8).map { _ in letters.randomElement()! })
}

// MARK: The page

struct DesignStudioScreen: View {
  let context: NativePluginContext
  @State private var installed: Bool?
  @State private var records: [PluginRecord]?
  @State private var error: String?
  @State private var openID: String?
  @State private var creating = false
  @State private var products: [CatalogProduct] = []

  private var hostID: String? { context.hostID }
  private var storage: PluginStorageClient? { hostID.map { PluginStorageClient(api: context.api, hostID: $0) } }

  var body: some View {
    Group {
      if storage == nil {
        Form { AglynNotice("Open a site to see its design templates.", tone: .info) }.formStyle(.aglynGrouped)
      } else if installed == nil {
        List { SkeletonRows(count: 4) }.aglynListBackground()
      } else if installed == false {
        Form {
          AglynNotice(unavailableDesignStudio, tone: .warning, actionTitle: "Open Plugins") { context.navigate("core.plugins") }
            .accessibilityIdentifier("design-studio-unavailable")
        }
        .formStyle(.aglynGrouped)
      } else if !context.can("site.edit") {
        Form { AglynNotice(refusedDesignStudio, tone: .warning).accessibilityIdentifier("design-studio-refused") }
          .formStyle(.aglynGrouped)
      } else if let storage, let record = records?.first(where: { $0.id == openID }) {
        DesignTemplateEditor(
          storage: storage, record: record, products: products, onClose: { openID = nil },
          onSaved: { saved in records = (records ?? []).map { $0.id == saved.id ? saved : $0 } }
        )
        .id(record.id)
      } else {
        list
      }
    }
    .navigationTitle("Design Studio")
    .aglynScreenTitle("Design Studio")
    .task(id: hostID) { await load() }
  }

  private var list: some View {
    Form {
      Section {
        Text(
          "A template is the artwork a shopper designs on: one view for each printed piece, and the spots they fill with a name, a number, logos or colors."
        )
        .font(AglynFont.body).foregroundStyle(.secondary)
        Button("New template") { Task { await create() } }
          .buttonStyle(.aglynProminent)
          .disabled(creating)
          .accessibilityIdentifier("design-template-new")
        if let error { AglynNotice(error, tone: .error) }
      }
      Section {
        if records == nil && error == nil {
          SkeletonRows(count: 3).accessibilityLabel("Loading templates")
        } else if let records, records.isEmpty {
          AglynNotice(
            "No templates yet. Make one, then put a Design Studio on the product’s page in the site builder.", tone: .info)
        }
        ForEach(records ?? []) { record in
          let template = cleanDesignTemplate(record.data)
          let names = template.productIds.compactMap { id in products.first { $0.id == id }?.name }
          let counts =
            "\(template.views.count) \(template.views.count == 1 ? "view" : "views"), \(template.zones.count) \(template.zones.count == 1 ? "zone" : "zones")"
          Button {
            openID = record.id
          } label: {
            AglynRow(template.name, subtitle: counts + (names.isEmpty ? " · no products yet" : " · \(names.joined(separator: ", "))")) {
              StatusChip(record.published ? "Live" : "Draft", tone: record.published ? .success : .neutral)
            }
          }
          .buttonStyle(.plain)
          .accessibilityIdentifier("design-template-\(record.id)")
        }
      }
    }
    .formStyle(.aglynGrouped)
  }

  private func load() async {
    guard let hostID, let storage else { return }
    do {
      installed = try await designStudioInstalled(context, hostID: hostID)
    } catch {
      installed = false
    }
    guard installed == true, context.can("site.edit") else { return }
    products = await loadCatalogProducts(context, hostID: hostID)
    do {
      records = try await storage.list(designTemplatesCollection)
    } catch {
      self.error = storageProblem(error)
    }
  }

  private func create() async {
    guard let storage else { return }
    creating = true
    defer { creating = false }
    do {
      let record = try await storage.create(
        designTemplatesCollection, data: cleanDesignTemplate(.object(["name": "New template"])).json)
      records = [record] + (records ?? [])
      openID = record.id
    } catch {
      self.error = storageProblem(error)
    }
  }
}

// MARK: One template

private enum EditorTab: String, CaseIterable {
  case views = "Views and zones"
  case colors = "Colors"
  case settings = "Settings"
}

struct DesignTemplateEditor: View {
  let storage: PluginStorageClient
  let record: PluginRecord
  let products: [CatalogProduct]
  let onClose: () -> Void
  let onSaved: (PluginRecord) -> Void

  /// The template as last read or saved, the settings this app does not know included: a save keeps them.
  @State private var stored: JSONValue
  @State private var template: DesignTemplateData
  @State private var published: Bool
  @State private var tab = EditorTab.views
  @State private var viewID: String?
  @State private var zoneID: String?
  @State private var artwork: [String: Data] = [:]
  @State private var uploading = false
  @State private var saving = false
  @State private var error: String?
  @State private var dirty = false
  @State private var picking: PickSource?
  @State private var pickingFor: String?
  @State private var choosingProducts = false

  init(
    storage: PluginStorageClient, record: PluginRecord, products: [CatalogProduct], onClose: @escaping () -> Void,
    onSaved: @escaping (PluginRecord) -> Void
  ) {
    self.storage = storage
    self.record = record
    self.products = products
    self.onClose = onClose
    self.onSaved = onSaved
    let template = cleanDesignTemplate(record.data)
    _stored = State(initialValue: record.data)
    _template = State(initialValue: template)
    _published = State(initialValue: record.published)
    _viewID = State(initialValue: template.views.first?.id)
  }

  private var choices: [CatalogChoice] { catalogChoices(products, template.productIds) }
  private var view: DesignView? { template.views.first { $0.id == viewID } ?? template.views.first }
  private var viewZones: [DesignZone] { view.map { view in template.zones.filter { $0.viewId == view.id } } ?? [] }
  private var zone: DesignZone? { viewZones.first { $0.id == zoneID } }

  private func update(_ next: DesignTemplateData) {
    template = next
    dirty = true
  }

  private func setView(_ next: DesignView) {
    var copy = template
    copy.views = copy.views.map { $0.id == next.id ? next : $0 }
    update(copy)
  }

  private func setZone(_ next: DesignZone) {
    var copy = template
    copy.zones = copy.zones.map { $0.id == next.id ? next : $0 }
    update(copy)
  }

  var body: some View {
    Form {
      Section {
        TextField("Template name", text: Binding(get: { template.name }, set: { var copy = template; copy.name = $0; update(copy) }))
          .accessibilityIdentifier("design-template-name")
        Toggle(published ? "Live on your site" : "Draft", isOn: Binding(get: { published }, set: { published = $0; dirty = true }))
          .accessibilityIdentifier("design-template-live")
        HStack {
          Button("Back", action: onClose).buttonStyle(.aglynSecondary).accessibilityIdentifier("design-template-back")
          Spacer()
          Button(saving ? "Saving…" : "Save") { Task { await save() } }
            .buttonStyle(.aglynProminent)
            .disabled(saving || !dirty)
            .accessibilityIdentifier("design-template-save")
        }
      }
      Section {
        Button {
          choosingProducts = true
        } label: {
          AglynRow(
            "Products designed on this template",
            subtitle: template.productIds.isEmpty
              ? nil
              : template.productIds.map { id in products.first { $0.id == id }?.name ?? "A product no longer in the store" }
                .joined(separator: ", "))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("design-template-products")
      } footer: {
        Text("Put a Design Studio on these products’ page to use it.")
      }
      if let error { AglynNotice(error, tone: .error) { self.error = nil } }
      Picker("Tab", selection: $tab) {
        ForEach(EditorTab.allCases, id: \.self) { Text($0.rawValue).tag($0) }
      }
      .pickerStyle(.segmented)
      .labelsHidden()
      .accessibilityIdentifier("design-template-tab")
      switch tab {
      case .views: viewsTab
      case .colors: colorsTab
      case .settings: settingsTab
      }
    }
    .formStyle(.aglynGrouped)
    .task(id: template.views.map { viewArtworkFileIds($0).joined(separator: "+") }.joined(separator: ",")) { await loadArtwork() }
    .aglynMediaPicker($picking, multiple: false) { files in
      guard let file = files.first else { return }
      Task { await uploadArtwork(file, value: pickingFor) }
    }
    .sheet(isPresented: $choosingProducts) {
      DesignProductsSheet(products: products, selected: template.productIds) { ids in
        var copy = template
        copy.productIds = ids
        update(copy)
      }
    }
  }

  @ViewBuilder private var viewsTab: some View {
    Section {
      ForEach(template.views) { entry in
        Button {
          viewID = entry.id
          zoneID = nil
        } label: {
          HStack {
            Text(entry.name).foregroundStyle(entry.id == view?.id ? AglynColor.primary : Color.primary)
            Spacer()
            if entry.id == view?.id { Image(systemName: "checkmark").foregroundStyle(AglynColor.primary) }
          }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("design-view-\(entry.id)")
      }
      Button("Add a view") {
        let next = DesignView(
          id: designNewID("v"), name: "View \(template.views.count + 1)", widthIn: 12, heightIn: 12, bleedIn: 0.125)
        var copy = template
        copy.views.append(next)
        update(copy)
        viewID = next.id
      }
      .disabled(template.views.count >= DesignTemplateLimits.views)
      .accessibilityIdentifier("design-view-add")
    }
    if let view {
      Section {
        let fileID = view.artworkFileId ?? viewArtworkFileIds(view).first
        DesignZoneCanvas(
          view: view, zones: viewZones, artwork: fileID.flatMap { artwork[$0] }, selectedZoneID: zone?.id,
          onSelect: { zoneID = $0 },
          onChange: { id, box in
            guard var current = template.zones.first(where: { $0.id == id }) else { return }
            (current.x, current.y, current.width, current.height) = (box.x, box.y, box.width, box.height)
            setZone(current)
          })
        ScrollView(.horizontal, showsIndicators: false) {
          HStack {
            ForEach(DesignZoneKind.allCases, id: \.self) { kind in
              Button("Add \(kind.label.components(separatedBy: " (")[0].lowercased())") { addZone(kind, view: view) }
                .buttonStyle(.aglynSecondary)
                .disabled(template.zones.count >= DesignTemplateLimits.zones)
                .accessibilityIdentifier("design-zone-add-\(kind.rawValue)")
            }
          }
        }
      }
      Section("This view") {
        DesignViewFields(
          view: view, choices: choices, uploading: uploading, onChange: setView,
          onArtwork: { value in
            pickingFor = value
            picking = .files
          },
          onRemove: {
            var copy = template
            copy.views.removeAll { $0.id == view.id }
            copy.zones.removeAll { $0.viewId == view.id }
            update(copy)
            viewID = nil
          })
      }
      Section(zone == nil ? "Zones" : "This zone") {
        if let zone {
          DesignZoneFields(
            zone: zone, palettes: template.palettes, choices: choices, onChange: setZone,
            onRemove: {
              var copy = template
              copy.zones.removeAll { $0.id == zone.id }
              update(copy)
              zoneID = nil
            })
        } else {
          Text(viewZones.isEmpty ? "Add a zone, then drag it where it prints." : "Pick a zone on the artwork to change it.")
            .font(AglynFont.body).foregroundStyle(.secondary)
        }
      }
    } else {
      AglynNotice(
        "Add a view for each printed piece: a shirt’s front and back, a car’s sides, a tent’s roof and walls.", tone: .info)
    }
  }

  @ViewBuilder private var colorsTab: some View {
    ForEach(template.palettes) { palette in
      Section {
        DesignPaletteFields(
          palette: palette,
          onChange: { next in
            var copy = template
            copy.palettes = copy.palettes.map { $0.id == next.id ? next : $0 }
            update(copy)
          },
          onRemove: {
            var copy = template
            copy.palettes.removeAll { $0.id == palette.id }
            copy.zones = copy.zones.map { zone in
              var zone = zone
              if zone.paletteId == palette.id { zone.paletteId = nil }
              return zone
            }
            update(copy)
          })
      }
    }
    Section {
      Button("Add a palette") {
        var copy = template
        copy.palettes.append(
          DesignPalette(
            id: designNewID("p"), name: "Colors",
            colors: [DesignColor(name: "Black", hex: "#000000"), DesignColor(name: "White", hex: "#ffffff")]))
        update(copy)
      }
      .disabled(template.palettes.count >= DesignTemplateLimits.palettes)
      .accessibilityIdentifier("design-palette-add")
    }
  }

  @ViewBuilder private var settingsTab: some View {
    Section {
      Toggle(
        "Ask shoppers to confirm they may use the logos they upload",
        isOn: Binding(get: { template.requireLogoRights }, set: { var copy = template; copy.requireLogoRights = $0; update(copy) }))
      Text(
        "Prices never come from a template. A design is bought at the product’s price, with the options and add-ons the shopper chose."
      )
      .font(AglynFont.body).foregroundStyle(.secondary)
    }
  }

  private func addZone(_ kind: DesignZoneKind, view: DesignView) {
    let label =
      switch kind {
      case .number: "Number"
      case .logo: "Logo"
      case .color: "Color"
      case .image: "Picture"
      case .text: "Name"
      }
    var next = DesignZone(
      id: designNewID("z"), viewId: view.id, kind: kind, label: label, x: 0.3, y: 0.3, width: 0.4,
      height: kind == .text ? 0.12 : 0.25, rotation: 0, required: false)
    if kind == .number { next.maxLength = 3 }
    if kind == .text { next.maxLength = 20 }
    if kind == .logo { next.maxLogos = 1 }
    var copy = template
    copy.zones.append(next)
    update(copy)
    zoneID = next.id
  }

  /// Each view's artwork, read as the member (a draft's files are not public).
  private func loadArtwork() async {
    var next: [String: Data] = [:]
    for view in template.views {
      for fileID in viewArtworkFileIds(view) {
        guard let file = await storage.readFile(record.id, fileID) else { continue }
        if let picture = await designArtworkPicture(file, aspect: view.widthIn / max(view.heightIn, 0.001)) {
          next[fileID] = picture
        }
      }
    }
    artwork = next
  }

  private func uploadArtwork(_ file: PickedFile, value: String?) async {
    guard var view else { return }
    uploading = true
    error = nil
    defer { uploading = false }
    do {
      let sent = try await storage.upload(record.id, file)
      if let value, var byChoice = view.artworkByChoice {
        byChoice.set(value, sent.id)
        view.artworkByChoice = byChoice
      } else {
        view.artworkFileId = sent.id
      }
      setView(view)
    } catch {
      self.error = (error as? ConsoleAPIError).flatMap { $0.message.isEmpty ? nil : $0.message }
        ?? "The file could not be sent. Check your connection and try again."
    }
  }

  private func save() async {
    saving = true
    error = nil
    defer { saving = false }
    let data = designTemplateToSave(stored: stored, edited: template)
    do {
      let saved = try await storage.update(record.id, data: data, published: published)
      // Artwork nothing in the template names any more is let go.
      let used = designFileIds(data)
      for file in saved.files where !used.contains(file.id) {
        Task { try? await storage.removeFile(record.id, file.id) }
      }
      stored = data
      template = cleanDesignTemplate(data)
      dirty = false
      onSaved(saved)
    } catch {
      self.error = storageProblem(error)
    }
  }
}

/// "Products designed on this template": the store's products to tick.
private struct DesignProductsSheet: View {
  let products: [CatalogProduct]
  @State var selected: [String]
  let done: ([String]) -> Void
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      List {
        ForEach(products) { product in
          Button {
            if selected.contains(product.id) { selected.removeAll { $0 == product.id } } else { selected.append(product.id) }
          } label: {
            HStack {
              Text(product.name)
              Spacer()
              if selected.contains(product.id) { Image(systemName: "checkmark").foregroundStyle(AglynColor.primary) }
            }
          }
          .accessibilityIdentifier("design-product-\(product.id)")
        }
        ForEach(selected.filter { id in !products.contains { $0.id == id } }, id: \.self) { id in
          Button {
            selected.removeAll { $0 == id }
          } label: {
            HStack {
              Text("A product no longer in the store")
              Spacer()
              Image(systemName: "checkmark").foregroundStyle(AglynColor.primary)
            }
          }
        }
      }
      .navigationTitle("Products designed on this template")
      #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
      #endif
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") {
            done(selected)
            dismiss()
          }
        }
      }
    }
  }
}

// MARK: The zone canvas (zone-canvas.tsx)

private func clamp(_ value: Double, _ low: Double, _ high: Double) -> Double { min(high, max(low, value)) }
private func round3(_ value: Double) -> Double { jsRound(value * 1000) / 1000 }

/// One view's artwork with its zones drawn on it: drag a zone to move it, drag its corner to size it.
struct DesignZoneCanvas: View {
  let view: DesignView
  let zones: [DesignZone]
  let artwork: Data?
  let selectedZoneID: String?
  let onSelect: (String) -> Void
  let onChange: (String, PrintBox) -> Void
  @State private var start: DesignZone?

  var body: some View {
    let aspect = max(view.widthIn, 0.01) / max(view.heightIn, 0.01)
    GeometryReader { geometry in
      let size = geometry.size
      ZStack(alignment: .topLeading) {
        RoundedRectangle(cornerRadius: 4).fill(AglynColor.secondary.opacity(0.08))
        if let picture = artwork.flatMap(designImage) {
          picture.resizable().scaledToFit().frame(width: size.width, height: size.height)
        } else {
          Text("Add this view’s artwork to see it here.")
            .font(AglynFont.body).foregroundStyle(.secondary).multilineTextAlignment(.center)
            .padding(AglynSpace.two).frame(width: size.width, height: size.height)
        }
        ForEach(zones) { zone in zoneBox(zone, size: size) }
      }
      .clipShape(RoundedRectangle(cornerRadius: 4))
      .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(AglynColor.divider))
    }
    .aspectRatio(aspect, contentMode: .fit)
    .frame(maxWidth: .infinity, maxHeight: 520)
    .accessibilityIdentifier("design-zone-canvas")
  }

  private func zoneBox(_ zone: DesignZone, size: CGSize) -> some View {
    let selected = zone.id == selectedZoneID
    let width = zone.width * size.width
    let height = zone.height * size.height
    let tone: Color = selected ? AglynColor.primary : Color.purple
    let dash: [CGFloat] = selected ? [] : [5, 3]
    let handle = RoundedRectangle(cornerRadius: 2).fill(AglynColor.primary).frame(width: 12, height: 12)
      .offset(x: width - 6, y: height - 6)
      .gesture(drag(zone, size: size, mode: .size))
      .accessibilityLabel("\(zone.label): drag to size")
    let box = ZStack(alignment: .topLeading) {
      Rectangle().fill(tone.opacity(selected ? 0.12 : 0.08))
      Rectangle().strokeBorder(tone, style: StrokeStyle(lineWidth: 2, dash: dash))
      Text(zone.label).font(AglynFont.caption).padding(.horizontal, 4).background(AglynColor.paper)
    }
    .frame(width: width, height: height)
    .contentShape(Rectangle())
    .gesture(drag(zone, size: size, mode: .move))
    .onTapGesture { onSelect(zone.id) }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(zone.label): drag to move")
    .accessibilityAddTraits(.isButton)
    .accessibilityIdentifier("design-zone-\(zone.id)")
    return ZStack(alignment: .topLeading) {
      box
      if selected { handle }
    }
    .frame(width: width, height: height, alignment: .topLeading)
    .rotationEffect(.degrees(zone.rotation))
    .offset(x: zone.x * size.width, y: zone.y * size.height)
  }

  private enum Mode { case move, size }

  private func drag(_ zone: DesignZone, size: CGSize, mode: Mode) -> some Gesture {
    DragGesture(minimumDistance: 2)
      .onChanged { value in
        if start?.id != zone.id {
          start = zone
          onSelect(zone.id)
        }
        guard let start else { return }
        let dx = value.translation.width / max(size.width, 1)
        let dy = value.translation.height / max(size.height, 1)
        switch mode {
        case .move:
          onChange(
            zone.id,
            PrintBox(
              x: round3(clamp(start.x + dx, 0, 1 - start.width)), y: round3(clamp(start.y + dy, 0, 1 - start.height)),
              width: start.width, height: start.height))
        case .size:
          onChange(
            zone.id,
            PrintBox(
              x: start.x, y: start.y, width: round3(clamp(start.width + dx, 0.02, 1 - start.x)),
              height: round3(clamp(start.height + dy, 0.02, 1 - start.y))))
        }
      }
      .onEnded { _ in start = nil }
  }
}

/// A picture's bytes as an image.
func designImage(_ data: Data) -> Image? {
  #if canImport(UIKit)
    UIImage(data: data).map { Image(uiImage: $0) }
  #else
    NSImage(data: data).map { Image(nsImage: $0) }
  #endif
}

// MARK: Fields

/// A number typed into a field (`Number(event.target.value)`: nothing typed is 0).
private func numberBinding(_ get: @escaping () -> Double?, _ set: @escaping (Double?) -> Void) -> Binding<String> {
  Binding(
    get: { get().map(jsString) ?? "" },
    set: { text in
      let trimmed = text.trimmingCharacters(in: .whitespaces)
      set(trimmed.isEmpty ? nil : Double(trimmed))
    })
}

private struct DesignNumberField: View {
  let label: String
  let text: Binding<String>

  var body: some View {
    LabeledContent(label) {
      TextField(label, text: text)
        .multilineTextAlignment(.trailing)
        #if os(iOS)
          .keyboardType(.decimalPad)
        #endif
        .labelsHidden()
    }
  }
}

/// "Only show this when…": a choice of the template's products and the values that show it (`ShowWhenField`).
struct DesignShowWhenField: View {
  let value: DesignShowWhen?
  let choices: [CatalogChoice]
  let onChange: (DesignShowWhen?) -> Void

  var body: some View {
    let choice = choices.first { $0.name == value?.option }
    Picker(
      "Show",
      selection: Binding(
        get: { value?.option ?? "" },
        set: { option in
          let picked = choices.first { $0.name == option }
          onChange(!option.isEmpty && picked != nil ? DesignShowWhen(option: option, values: Array(picked!.values.prefix(1))) : nil)
        })
    ) {
      Text("Always").tag("")
      ForEach(choices, id: \.name) { entry in
        Text("When \(entry.name) is…\(entry.addOn ? " (add-on)" : "")").tag(entry.name)
      }
    }
    if choices.isEmpty {
      Text("Pick the template’s products to choose by their options.").font(AglynFont.caption).foregroundStyle(.secondary)
    }
    if let value {
      Menu {
        ForEach(choice?.values ?? value.values, id: \.self) { option in
          Button {
            let values = value.values.contains(option) ? value.values.filter { $0 != option } : value.values + [option]
            onChange(values.isEmpty ? nil : DesignShowWhen(option: value.option, values: values))
          } label: {
            if value.values.contains(option) { Label(option, systemImage: "checkmark") } else { Text(option) }
          }
        }
      } label: {
        LabeledContent("Any of", value: value.values.joined(separator: ", "))
      }
    }
  }
}

/// A list of words typed one at a time (the console's free-entry chips): each removable, the next added on Return.
private struct DesignWordsField: View {
  let label: String
  let helper: String
  let words: [String]
  let onChange: ([String]) -> Void
  @State private var typing = ""

  var body: some View {
    VStack(alignment: .leading, spacing: AglynSpace.one) {
      ForEach(Array(words.enumerated()), id: \.offset) { index, word in
        HStack {
          Text(word)
          Spacer()
          Button {
            onChange(words.enumerated().filter { $0.offset != index }.map(\.element))
          } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
          }
          .buttonStyle(.borderless)
          .accessibilityLabel("Remove \(word)")
        }
      }
      TextField(label, text: $typing)
        .onSubmit {
          let word = typing.trimmingCharacters(in: .whitespaces)
          if !word.isEmpty { onChange(words + [word]) }
          typing = ""
        }
      Text(helper).font(AglynFont.caption).foregroundStyle(.secondary)
    }
  }
}

/// A text zone's starting color: one of its palette's, or black (`ColorDefault`).
private struct DesignColorDefault: View {
  let label: String
  let value: String?
  let palettes: [DesignPalette]
  let paletteID: String?
  let onChange: (String?) -> Void

  var body: some View {
    let colors = palettes.first { $0.id == paletteID }?.colors ?? palettes.flatMap(\.colors)
    Picker(label, selection: Binding(get: { value ?? "" }, set: { onChange($0.isEmpty ? nil : $0) })) {
      Text("Black").tag("")
      ForEach(Array(colors.enumerated()), id: \.offset) { _, color in Text(color.name).tag(color.hex) }
    }
  }
}

struct DesignZoneFields: View {
  let zone: DesignZone
  let palettes: [DesignPalette]
  let choices: [CatalogChoice]
  let onChange: (DesignZone) -> Void
  let onRemove: () -> Void

  private func set(_ change: (inout DesignZone) -> Void) {
    var next = zone
    change(&next)
    onChange(next)
  }

  var body: some View {
    HStack {
      TextField("What the shopper reads", text: Binding(get: { zone.label }, set: { value in set { $0.label = value } }))
      Button(role: .destructive, action: onRemove) { Image(systemName: "trash") }
        .buttonStyle(.borderless)
        .accessibilityLabel("Remove \(zone.label)")
    }
    Picker("Kind", selection: Binding(get: { zone.kind }, set: { kind in set { $0.kind = kind } })) {
      ForEach(DesignZoneKind.allCases, id: \.self) { Text($0.label).tag($0) }
    }
    if zone.kind == .text || zone.kind == .number {
      DesignNumberField(
        label: zone.kind == .number ? "Most digits" : "Most characters",
        text: numberBinding({ zone.maxLength }, { value in set { $0.maxLength = value == 0 ? nil : value } }))
      TextField(
        "Shown until the shopper types",
        text: Binding(get: { zone.placeholder ?? "" }, set: { value in set { $0.placeholder = value } }))
      Toggle(
        "The shopper also picks an outline color",
        isOn: Binding(get: { zone.outline == true }, set: { value in set { $0.outline = value ? true : nil } }))
      DesignWordsField(
        label: "Fonts allowed",
        helper:
          "As your site’s theme names them; the first one is where the letters start. Leave empty to allow the theme’s fonts.",
        words: zone.fonts ?? [], onChange: { fonts in set { $0.fonts = fonts } })
    }
    if zone.kind == .logo {
      DesignNumberField(
        label: "How many logos", text: numberBinding({ zone.maxLogos ?? 1 }, { value in set { $0.maxLogos = (value ?? 0) == 0 ? 1 : value } }))
      Text("If logos cost extra, add a matching add-on to the product: the price is always the product’s own.")
        .font(AglynFont.caption).foregroundStyle(.secondary)
    }
    if zone.kind == .color {
      DesignWordsField(
        label: "Artwork parts it colors",
        helper: "The names of the parts in the view’s SVG artwork, as your designer named the layers.",
        words: zone.fillTargets ?? [], onChange: { targets in set { $0.fillTargets = targets } })
    }
    if zone.kind != .logo && zone.kind != .image {
      Picker(
        "Colors to pick from",
        selection: Binding(get: { zone.paletteId ?? "" }, set: { value in set { $0.paletteId = value.isEmpty ? nil : value } })
      ) {
        Text("Any color").tag("")
        ForEach(palettes) { Text($0.name).tag($0.id) }
      }
    }
    if zone.kind == .text || zone.kind == .number {
      DesignColorDefault(
        label: "Letters start as", value: zone.defaultColor, palettes: palettes, paletteID: zone.paletteId,
        onChange: { value in set { $0.defaultColor = value } })
      if zone.outline == true {
        DesignColorDefault(
          label: "Outline starts as", value: zone.defaultOutline, palettes: palettes, paletteID: zone.paletteId,
          onChange: { value in set { $0.defaultOutline = value } })
      }
    }
    Toggle("The shopper must fill it in", isOn: Binding(get: { zone.required }, set: { value in set { $0.required = value } }))
    DesignShowWhenField(value: zone.showWhen, choices: choices) { value in set { $0.showWhen = value } }
  }
}

struct DesignViewFields: View {
  let view: DesignView
  let choices: [CatalogChoice]
  let uploading: Bool
  let onChange: (DesignView) -> Void
  /// Pick a file for the view's artwork, or for one choice's artwork when a value is named.
  let onArtwork: (String?) -> Void
  let onRemove: () -> Void

  private func set(_ change: (inout DesignView) -> Void) {
    var next = view
    change(&next)
    onChange(next)
  }

  var body: some View {
    let byChoice = view.artworkByChoice
    let followed = choices.first { $0.name == byChoice?.option }
    HStack {
      TextField("View name", text: Binding(get: { view.name }, set: { value in set { $0.name = value } }))
      Button(role: .destructive, action: onRemove) { Image(systemName: "trash") }
        .buttonStyle(.borderless)
        .accessibilityLabel("Remove \(view.name)")
    }
    DesignNumberField(label: "Width (in)", text: numberBinding({ view.widthIn }, { value in set { $0.widthIn = value ?? 0 } }))
    DesignNumberField(label: "Height (in)", text: numberBinding({ view.heightIn }, { value in set { $0.heightIn = value ?? 0 } }))
    DesignNumberField(label: "Bleed (in)", text: numberBinding({ view.bleedIn }, { value in set { $0.bleedIn = value ?? 0 } }))
    Button(uploading ? "Adding…" : view.artworkFileId != nil ? "Replace artwork" : "Add artwork (SVG, PNG or JPEG)") {
      onArtwork(nil)
    }
    .buttonStyle(.aglynSecondary)
    .disabled(uploading)
    .accessibilityIdentifier("design-view-artwork")
    Picker(
      "Artwork changes with",
      selection: Binding(
        get: { byChoice?.option ?? "" },
        set: { value in set { $0.artworkByChoice = value.isEmpty ? nil : DesignArtworkByChoice(option: value, files: []) } })
    ) {
      Text("Nothing: the same artwork for every choice").tag("")
      ForEach(choices, id: \.name) { Text($0.name).tag($0.name) }
    }
    Text("A colorway or material the shopper picks: give each choice its own artwork. Choices with none show the artwork above.")
      .font(AglynFont.caption).foregroundStyle(.secondary)
    if let byChoice {
      ForEach(followed?.values ?? byChoice.files.map(\.value), id: \.self) { value in
        HStack {
          Text(value)
          Spacer()
          Button(byChoice.file(for: value) != nil ? "Replace" : "Add artwork") { onArtwork(value) }
            .buttonStyle(.borderless)
            .disabled(uploading)
        }
      }
    }
    DesignShowWhenField(value: view.showWhen, choices: choices) { value in set { $0.showWhen = value } }
  }
}

/// `#rrggbb` as a color, and back.
private func designColor(_ hex: String) -> Color {
  let digits = Int(hex.dropFirst(), radix: 16) ?? 0
  return Color(
    .sRGB, red: Double((digits >> 16) & 0xff) / 255, green: Double((digits >> 8) & 0xff) / 255,
    blue: Double(digits & 0xff) / 255)
}

@MainActor
private func designHex(_ color: Color) -> String? {
  #if canImport(UIKit)
    var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    guard UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a) else { return nil }
  #else
    guard let rgb = NSColor(color).usingColorSpace(.sRGB) else { return nil }
    let (r, g, b) = (rgb.redComponent, rgb.greenComponent, rgb.blueComponent)
  #endif
  func byte(_ value: CGFloat) -> Int { min(255, max(0, Int((value * 255).rounded()))) }
  return String(format: "#%02x%02x%02x", byte(r), byte(g), byte(b))
}

struct DesignPaletteFields: View {
  let palette: DesignPalette
  let onChange: (DesignPalette) -> Void
  let onRemove: () -> Void

  var body: some View {
    HStack {
      TextField(
        "Palette name",
        text: Binding(get: { palette.name }, set: { value in var next = palette; next.name = value; onChange(next) }))
      Button(role: .destructive, action: onRemove) { Image(systemName: "trash") }
        .buttonStyle(.borderless)
        .accessibilityLabel("Remove \(palette.name)")
    }
    ForEach(Array(palette.colors.enumerated()), id: \.offset) { index, color in
      HStack {
        ColorPicker(
          "\(color.name) color",
          selection: Binding(
            get: { designColor(color.hex) },
            set: { picked in
              guard let hex = designHex(picked) else { return }
              var next = palette
              next.colors[index].hex = hex
              onChange(next)
            }),
          supportsOpacity: false
        )
        .labelsHidden()
        TextField(
          "Color name",
          text: Binding(get: { color.name }, set: { value in var next = palette; next.colors[index].name = value; onChange(next) }))
        Button(role: .destructive) {
          var next = palette
          next.colors.remove(at: index)
          onChange(next)
        } label: {
          Image(systemName: "trash")
        }
        .buttonStyle(.borderless)
        .accessibilityLabel("Remove \(color.name)")
      }
    }
    Button("Add a color") {
      var next = palette
      next.colors.append(DesignColor(name: "New color", hex: "#000000"))
      onChange(next)
    }
    .disabled(palette.colors.count >= DesignTemplateLimits.colors)
  }
}
