// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynHardware
import AglynPluginHost
import AglynSite
import AglynUI
import SwiftUI

/// The register, for a person who holds "Use the point of sale" (`managePos`) on this store. The routes hold it too;
/// this says so before a sale is rung up.
struct RegisterGate: View {
  let context: NativePluginContext

  var body: some View {
    if context.can(registerPermission) {
      RegisterScreen(context: context)
    } else {
      AglynEmptyState("Point of sale is off for you here", systemImage: "lock", message: context.refusal(registerPermission))
        .accessibilityIdentifier("pos-register-refused")
    }
  }
}

let registerPermission = "managePos"

/// The register: the item grid beside the basket on iPad and Mac, the grid
/// with a basket bar on iPhone; checkout opens over it.
struct RegisterScreen: View {
  @State private var model: RegisterModel
  @State private var query = ""
  @State private var showBasket = false
  @State private var showDiscount = false
  /// "Enter a barcode or SKU": the typed code (Android's code dialog).
  @State private var showCode = false
  @State private var scanCode = ""
  /// The camera scan sheet (iPhone and iPad with a camera), its last line and its filter of repeated reads.
  @State private var showCamera = false
  @State private var scanStatus: String?
  @State private var scanFilter = CameraScanFilter()
  /// The item sheet a scanned product opened, shown once the camera sheet has made way for it.
  @State private var pendingItemSheet: ItemSheet?
  /// A USB or Bluetooth scanner types its code into the search field, faster than a person, then Return.
  @State private var burst = HIDScanDetector()
  @State private var showOps = false
  /// Check-in at the window (AGL-4043).
  @State private var showCheckIn = false
  /// The platform's own card reader sales (AGL-4038): on its hardware seller store only.
  @State private var hardwareSeller = PosHardwareSeller()
  @State private var showToAttach = false
  /// This register as core's customer display host while a display is connected (AGL-4042).
  @State private var displayHostToken: Int?
  @State private var showPrinters = false
  @State private var showOfflineCash = false
  /// The Taxes screen was opened from the register's sales tax notice (AGL-4061).
  @State private var decidingTax = false
  @Environment(\.scenePhase) private var scenePhase
  let context: NativePluginContext

  /// Opens the Taxes screen from the sales tax notice.
  private func decideTax() {
    decidingTax = true
    context.navigate(commerceTaxScreen)
  }

  /// Offers this register's display to other plugins' widgets, or withdraws it.
  private func offerDisplay(_ connected: Bool) {
    if connected, displayHostToken == nil {
      let display = model.display
      displayHostToken = CustomerDisplayHosts.shared.register(
        CustomerDisplayHost(
          show: { screen in await display.showScreen(screen) },
          close: { pluginID in await display.closeScreen(pluginID: pluginID) }))
    } else if !connected, let token = displayHostToken {
      CustomerDisplayHosts.shared.withdraw(token)
      displayHostToken = nil
    }
  }

  init(context: NativePluginContext) {
    self.context = context
    _model = State(
      initialValue: RegisterModel(
        hostID: context.hostID ?? "", reader: context.firestore, api: context.api,
        collector: DeviceCardCollector.make(), keyedEntry: CardFieldsPresenter(), uid: context.uid))
  }

  var body: some View {
    // The register keeps its basket beside the products whenever the width class is regular.
    WideLayoutReader(minimumWidth: nil) { wide in
      Group {
        if wide {
          HStack(spacing: 0) {
            catalog
            Divider()
            BasketPanel(
              model: model, onCharge: charge, onDiscount: { showDiscount = true }, onOfflineCash: { showOfflineCash = true },
              onDecideTax: decideTax)
              .frame(width: 360)
              .background(AglynColor.paper)
          }
        } else {
          catalog
            .safeAreaInset(edge: .bottom) {
              VStack(spacing: AglynSpace.one) {
                // On a phone Charge is in the basket sheet: the notice stands over the basket bar, before any tap.
                if let notice = model.taxNotice {
                  RegisterTaxNoticeView(notice: notice, onDecide: decideTax)
                    // Over the product grid, as the refusal toast: an opaque card under the notice's tint, so a tile
                    // scrolled beneath never shows through the words.
                    .background(.background, in: RoundedRectangle(cornerRadius: AglynRadius.control, style: .continuous))
                    .shadow(color: .black.opacity(0.18), radius: 8, y: 2)
                    .padding(.horizontal, AglynSpace.two)
                }
                if !model.cart.isEmpty { basketBar }
              }
            }
        }
      }
      .sheet(isPresented: $showBasket) {
        NavigationStack {
          BasketPanel(
            model: model, onCharge: { showBasket = false; charge() }, onDiscount: { showDiscount = true },
            onOfflineCash: { showBasket = false; showOfflineCash = true },
            onDecideTax: { showBasket = false; decideTax() })
            .navigationTitle("Basket")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showBasket = false } } }
        }
        .presentationDetents([.medium, .large])
      }
    }
    .background(AglynColor.page)
    .navigationTitle(model.storeName)
    .toolbar { toolbar }
    .aglynSearchable(text: $query, prompt: "Search products", onSubmit: submitSearch, alwaysShown: true)
    .onChange(of: query) { old, new in burst.feedEdit(from: old, to: new, at: ProcessInfo.processInfo.systemUptime) }
    // As the cashier types, as on Android and in the console: a short pause, then the grid narrows. Return searches at once.
    .task(id: query) {
      if !query.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
      guard !Task.isCancelled, query != model.args.search else { return }
      model.search(query)
    }
    .sheet(item: $model.sheet) { _ in ItemSheetView(model: model) }
    .sheet(isPresented: $showOps) { RegisterOpsSheet(model: model) }
    .sheet(isPresented: $showToAttach) {
      PosHardwareToAttachSheet(api: PosHardwareSaleAPI(api: context.api, hostID: context.hostID ?? ""))
    }
    .task { await hardwareSeller.check(PosHardwareSaleAPI(api: context.api, hostID: context.hostID ?? "")) }
    .sheet(isPresented: $showCheckIn) {
      PosCheckInSheet(
        context: context, hostID: context.hostID ?? "", registerID: model.register?.id,
        cashierAssertion: { [cashier = model.cashier] in cashier.assertion })
    }
    .sheet(isPresented: $showPrinters) { RegisterPrintersSheet(model: model) }
    .sheet(isPresented: $showOfflineCash) { OfflineSaleSheet(model: model) }
    .sheet(
      isPresented: $showCamera,
      onDismiss: {
        if let pending = pendingItemSheet {
          pendingItemSheet = nil
          model.sheet = pending
        }
      }
    ) {
      AglynBarcodeScanSheet(
        status: scanStatus,
        accept: { scanFilter.accept($0, at: ProcessInfo.processInfo.systemUptime) },
        onCode: { code in
          model.lookUp(code) { answer in
            scanStatus = answer.words
            // An item with options opens its sheet; the camera makes way for it.
            if answer.needsSheet {
              pendingItemSheet = model.sheet
              model.sheet = nil
              showCamera = false
            }
          }
        },
        onDone: { showCamera = false })
    }
    .alert("Barcode or SKU", isPresented: $showCode) {
      TextField("Code", text: $scanCode)
        .autocorrectionDisabled()
        #if os(iOS)
          .textInputAutocapitalization(.never)
        #endif
        .accessibilityIdentifier("pos-code-field")
      Button("Look up") { lookUpOnceTheAlertHasGone(scanCode) }
        .disabled(scanCode.trimmingCharacters(in: .whitespaces).isEmpty)
      Button("Cancel", role: .cancel) {}
    }
    .overlay { if model.cashier.locked { LockedRegister(model: model) } }
    // Any touch is the register in use: it keeps the idle lock away.
    .simultaneousGesture(TapGesture().onEnded { model.cashier.touch() })
    .onChange(of: query) { _, _ in model.cashier.touch() }
    .sheet(isPresented: Binding(get: { model.checkout != nil }, set: { if !$0 { closeCheckout() } })) {
      if let checkout = model.checkout {
        CheckoutView(model: model, checkout: checkout, context: context)
          .interactiveDismissDisabled()
          .checkoutSheetSizing()
      }
    }
    .alert("Discount", isPresented: $showDiscount) {
      DiscountField(model: model)
    } message: {
      Text("A percentage off the whole sale. The store's limit applies when the sale opens.")
    }
    .overlay(alignment: .top) {
      if let toast = model.toast {
        AglynNotice(toast.message, tone: toast.tone) { model.toast = nil }
          // Drawn over the products: an opaque card under the notice's tint, so the words never sit on the grid.
          .background(.background, in: RoundedRectangle(cornerRadius: AglynRadius.control, style: .continuous))
          .shadow(color: .black.opacity(0.18), radius: 8, y: 2)
          .padding(AglynSpace.two)
          .frame(maxWidth: 520)
          .transition(.move(edge: .top).combined(with: .opacity))
          .task(id: toast) {
            guard !toast.staysUntilDismissed else { return }
            try? await Task.sleep(for: .seconds(5))
            withAnimation { model.toast = nil }
          }
      }
    }
    .animation(.default, value: model.toast)
    // The paired display follows the basket, once it has settled for a moment.
    .task(id: DisplayMirrorKey(model: model)) {
      try? await Task.sleep(for: .milliseconds(400))
      if !Task.isCancelled { await model.mirrorToDisplay() }
    }
    .task { model.start() }
    // Who may accept Apple's terms, again whenever the person's verdict changes (it can arrive after the register).
    .task(id: context.mayAcceptTapToPayTerms) { model.permitTapToPayTerms(context.mayAcceptTapToPayTerms) }
    // Back at the front: the reader gets ready again (Apple 1.5; the SDK lets Tap to Pay go in the background).
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { Task { await model.warmUpReader() } }
      // Sales tax may have been decided elsewhere meanwhile (AGL-4061).
      if phase == .active { Task { await model.recheckTax() } }
    }
    // Back from the Taxes screen: the notice goes away once the decision is saved.
    .onAppear {
      guard decidingTax else { return }
      decidingTax = false
      Task { await model.recheckTax() }
    }
    .tapToPayEducationAfterTerms(model.collector)
    .tapToPayAnnouncement(model, context: context, covered: registerCovered)
    .onDisappear {
      model.stop()
      offerDisplay(false)
    }
    // Another plugin's widget (a waiver to sign) can put its screen on the connected display.
    .onChange(of: model.display.connected, initial: true) { _, connected in offerDisplay(connected) }
  }

  /// Something already over the register, which the Tap to Pay on iPhone announcement waits behind.
  private var registerCovered: Bool {
    model.cashier.locked || model.sheet != nil || showBasket || showDiscount || showOps || showCheckIn || showToAttach
      || showPrinters || showOfflineCash || showCamera || showCode
  }

  /// A typed code is looked up once the alert has finished going away: a product with options opens its item sheet,
  /// and a sheet asked for while the alert is still leaving is never shown (iPad simulator, 2026-11-23).
  private func lookUpOnceTheAlertHasGone(_ code: String) {
    Task { @MainActor in
      try? await Task.sleep(for: .milliseconds(450))
      model.lookUp(code)
    }
  }

  /// Return in the search field: a scanner's burst is a code to look up, taken back out of the search; a person's
  /// words search the grid (Android's register).
  private func submitSearch() {
    if let code = burst.feed("\r", at: ProcessInfo.processInfo.systemUptime), query.hasSuffix(code) {
      query.removeLast(code.count)
      model.search(query)
      model.lookUp(code)
    } else {
      model.search(query)
    }
  }

  @ToolbarContentBuilder
  private var toolbar: some ToolbarContent {
    // Beside the search, as on Android: the camera where this device has one that reads barcodes (not a Mac, not the
    // Simulator), and a typed code everywhere.
    if AglynBarcodeScanner.isSupported {
      ToolbarItem(placement: .primaryAction) {
        Button("Scan barcodes with the camera", systemImage: "camera") {
          scanStatus = nil
          scanFilter.reset()
          showCamera = true
        }
        .help("Scan barcodes with the camera")
        .accessibilityIdentifier("pos-scan-camera")
      }
    }
    ToolbarItem(placement: .primaryAction) {
      Button("Enter a barcode or SKU", systemImage: "barcode") {
        scanCode = ""
        showCode = true
      }
      .help("Enter a barcode or SKU")
      .accessibilityIdentifier("pos-enter-code")
    }
    ToolbarItem(placement: .primaryAction) {
      Menu {
        if let registers = model.registers.value, registers.count > 1 {
          Picker("Register", selection: Binding(get: { model.register }, set: { if let next = $0 { model.selectRegister(next) } })) {
            ForEach(registers) { Text($0.name).tag(Optional($0)) }
          }
        }
        if hardwareSeller.seller {
          Button("Card reader sales", systemImage: "creditcard.and.123") { showToAttach = true }
            .accessibilityIdentifier("pos-hardware-to-attach-open")
        }
        Button("Check in", systemImage: "checkmark.circle") { showCheckIn = true }
          .accessibilityIdentifier("pos-check-in-open")
        Button("Cashier and shift", systemImage: "person.badge.clock") { showOps = true }
          .accessibilityIdentifier("pos-ops-open")
        Button("Card readers", systemImage: "creditcard") { context.navigate(commerceCardReadersScreen) }
        Button("Receipt printers", systemImage: "printer") { showPrinters = true }
          .disabled(model.register == nil)
          .accessibilityIdentifier("pos-printers-open")
        Button("Clear basket", systemImage: "xmark.bin", role: .destructive) { model.clearCart() }
          .disabled(model.cart.isEmpty)
      } label: {
        Label(model.register?.name ?? "Register", systemImage: "dollarsign.circle")
          .labelStyle(.titleAndIcon)
      }
      .accessibilityIdentifier("register-menu")
    }
  }

  private var basketBar: some View {
    Button { showBasket = true } label: {
      HStack {
        Label("\(model.cart.count) item\(model.cart.count == 1 ? "" : "s")", systemImage: "basket")
        Spacer()
        Text(model.money(model.cart.subtotalCents - model.cart.discountCents)).monospacedDigit()
      }
      .font(AglynFont.headline)
      .padding(AglynSpace.two)
      .frame(maxWidth: .infinity)
      .foregroundStyle(AglynColor.primaryContrast)
      .background(AglynColor.primary, in: RoundedRectangle(cornerRadius: AglynRadius.card, style: .continuous))
      .padding(.horizontal, AglynSpace.two)
      .padding(.bottom, AglynSpace.one)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("basket-bar")
  }

  private var catalog: some View {
    VStack(spacing: 0) {
      // The connection banner and the kiosk queue head the catalog, so on a wide register they sit in its column and
      // the basket keeps its full height beside them (Figma iPad register offline frames, as Android's CatalogPane).
      RegisterOfflineBanner(model: model)
      KioskQueueCard(model: model)
      PosOrdersZone(context: context)
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: AglynSpace.one) {
          AglynChoiceChip("All", selected: model.args == PosGridArgs()) { model.showAll() }
          AglynChoiceChip("Quick keys", systemImage: "star", selected: model.args.quickKeys) { model.showQuickKeys() }
          ForEach(categoryLevel(model.categories, parentID: nil)) { category in
            AglynChoiceChip(category.name, selected: model.args.categoryID == category.id) {
              model.showCategory(category.id)
            }
          }
        }
        .padding(.horizontal, AglynSpace.two)
        .padding(.vertical, AglynSpace.oneAndHalf)
      }
      ScrollView {
        switch model.grid {
        case .loading:
          tiles(Array(repeating: nil, count: 8))
            .redacted(reason: .placeholder)
        case .failed(let message):
          AglynEmptyState("Products did not load", systemImage: "exclamationmark.triangle", message: message) {
            Button("Try again") { model.loadGrid() }
          }
        case .ready(let items) where items.isEmpty:
          AglynEmptyState(
            model.args.search.isEmpty ? "Nothing to sell here yet" : "No matches", systemImage: "shippingbox",
            message: model.args.search.isEmpty
              ? "Active products in this view show up here." : "No active product matches “\(model.args.search)”.")
        case .ready(let items):
          tiles(items.map(Optional.some))
        }
      }
    }
  }

  private func tiles(_ items: [PosItem?]) -> some View {
    LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: AglynSpace.oneAndHalf)], spacing: AglynSpace.oneAndHalf) {
      ForEach(Array(items.enumerated()), id: \.offset) { _, item in
        if let item {
          AglynItemTile(
            item.name, subtitle: priceLine(item),
            // A product's picture is stored as a media reference (or, from the kiosk, a CDN path on the console):
            // served from the console's media CDN for this site, never read as an address.
            imageURL: item.imageURL.flatMap { mediaPreviewURL($0, origin: context.api.origin, hostID: context.hostID) },
            badge: item.variants.allSatisfy(\.soldOut) ? ("Sold out", .warning) : nil
          ) { model.tap(item) }
          .accessibilityIdentifier("tile-\(item.id)")
        } else {
          AglynItemTile("Loading product", subtitle: "$00.00") {}
        }
      }
    }
    .padding(.horizontal, AglynSpace.two)
    .padding(.bottom, AglynSpace.two)
  }

  private func priceLine(_ item: PosItem) -> String {
    guard let from = item.fromCents else { return "No price" }
    if let to = item.toCents, to != from { return "\(model.money(from)) – \(model.money(to))" }
    return model.money(from)
  }

  private func charge() {
    Task { await model.charge() }
  }

  private func closeCheckout() {
    // The sheet closes only through the checkout's own buttons.
  }
}

/// The basket: its lines with steppers, the discount, the preview totals, and Charge.
struct BasketPanel: View {
  let model: RegisterModel
  let onCharge: () -> Void
  let onDiscount: () -> Void
  let onOfflineCash: () -> Void
  /// Opens Taxes from the sales tax notice (AGL-4061).
  var onDecideTax: () -> Void = {}

  var body: some View {
    VStack(spacing: 0) {
      if model.cart.isEmpty {
        AglynEmptyState("The basket is empty", systemImage: "basket", message: "Tap a product, or scan one, to ring it up.")
          .frame(maxHeight: .infinity)
      } else {
        List {
          ForEach(model.cart.lines) { line in
            HStack(alignment: .center, spacing: AglynSpace.oneAndHalf) {
              VStack(alignment: .leading, spacing: 2) {
                Text(line.name).font(AglynFont.body.weight(.medium))
                if let label = line.variantLabel {
                  Text(label).font(AglynFont.subheadline).foregroundStyle(.secondary)
                }
                Text(model.money(line.unitCents * line.quantity)).font(AglynFont.subheadline.monospacedDigit())
              }
              Spacer()
              AglynQuantityStepper(
                value: line.quantity, range: 1...posLineMaxQuantity, onChange: { model.setQuantity(line.key, $0) },
                onRemove: { model.setQuantity(line.key, 0) })
            }
            .swipeActions { Button("Remove", role: .destructive) { model.setQuantity(line.key, 0) } }
          }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
      }
      VStack(spacing: AglynSpace.one) {
        Divider()
        BasketCustomerRow(model: model)
        AglynAmountRow("Subtotal", amount: model.money(model.cart.subtotalCents))
        Button(action: onDiscount) {
          AglynAmountRow(
            model.cart.discountPct > 0 ? "Discount (\(model.cart.discountPct)%)" : "Add a discount",
            amount: model.cart.discountPct > 0 ? "−\(model.money(model.cart.discountCents))" : "")
            // The whole row is the button, not only its words.
            .frame(maxWidth: .infinity, minHeight: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(AglynColor.tint)
        .disabled(model.cart.isEmpty)
        Text("Tax is added when the sale opens.").font(AglynFont.caption).foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
        // Above Charge, before any tap, while the store has not decided sales tax (AGL-4061). Charge itself is
        // unchanged: the server still refuses the sale.
        if let notice = model.taxNotice { RegisterTaxNoticeView(notice: notice, onDecide: onDecideTax) }
        if model.online {
          Button(action: onCharge) {
            Group {
              if model.charging {
                ProgressView()
              } else {
                Text("Charge \(model.money(model.cart.subtotalCents - model.cart.discountCents))").monospacedDigit()
              }
            }
            .frame(maxWidth: .infinity)
          }
          .buttonStyle(.aglynProminent)
          .controlSize(.large)
          .disabled(model.cart.isEmpty || model.charging || model.register == nil)
          .keyboardShortcut(.return, modifiers: .command)
          .accessibilityIdentifier("charge")
        } else {
          // Offline: cash, and a card on this device's reader (AGL-4039), saved on this register until the connection returns.
          Button(action: onOfflineCash) {
            Text("Charge offline").frame(maxWidth: .infinity)
          }
          .buttonStyle(.aglynProminent)
          .controlSize(.large)
          .disabled(model.cart.isEmpty || !model.offline.ready || model.register == nil)
          .accessibilityIdentifier("charge-offline")
          if !model.offline.ready, !model.cart.isEmpty, let reason = model.offline.unavailableReason {
            Text(reason).font(AglynFont.caption).foregroundStyle(AglynColor.warning)
          }
        }
        if model.register == nil, case .ready = model.registers {
          Text("Add a register in the console to take sales here.").font(AglynFont.caption).foregroundStyle(AglynColor.warning)
        }
      }
      .padding(AglynSpace.two)
    }
  }
}

private struct DiscountField: View {
  let model: RegisterModel
  @State private var text = ""

  var body: some View {
    TextField("Percent", text: $text)
      #if os(iOS)
        .keyboardType(.numberPad)
      #endif
      .onAppear { text = model.cart.discountPct > 0 ? "\(model.cart.discountPct)" : "" }
    Button("Apply") { model.setDiscount(Double(text) ?? 0) }
    Button("Remove discount", role: .destructive) { model.setDiscount(0) }
    Button("Cancel", role: .cancel) {}
  }
}

/// A product's options and modifiers, picked before it goes in the basket.
struct ItemSheetView: View {
  @Bindable var model: RegisterModel
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    if let sheet = model.sheet {
      NavigationStack {
        Form {
          if sheet.item.variants.count > 1 {
            Section("Option") {
              ForEach(sheet.item.variants) { variant in
                Button {
                  model.sheet?.variant = variant
                } label: {
                  HStack {
                    Text(variant.label ?? "Default")
                    if variant.soldOut { StatusChip("Sold out", tone: .warning) }
                    Spacer()
                    Text(variant.unitCents.map(model.money) ?? "No price").foregroundStyle(.secondary).monospacedDigit()
                    if variant.id == sheet.variant.id { Image(systemName: "checkmark").foregroundStyle(AglynColor.tint) }
                  }
                }
                .foregroundStyle(.primary)
              }
            }
          }
          // Only when: a group waits for the choice it goes with.
          ForEach(shownModifierGroups(sheet.item.modifierGroups, sheet.picks), id: \.id) { group in
            if group.isWriteIn {
              // A write-in (write-ins): the cashier types the answer the customer gives.
              WriteInFieldSection(
                group: group, variantID: sheet.variant.id,
                text: sheet.picks.first { $0.groupId == group.id }?.text ?? "", money: model.money
              ) { typed in
                guard var current = model.sheet else { return }
                current.picks = withWriteInAnswer(current.item.modifierGroups, current.picks, group: group, text: typed)
                current.problem = nil
                model.sheet = current
              }
            } else {
            Section {
              ForEach(group.options, id: \.id) { option in
                let chosen = sheet.picks.contains { $0.groupId == group.id && $0.optionId == option.id }
                Button {
                  toggle(group, option.id)
                } label: {
                  HStack {
                    Text(option.name)
                    Spacer()
                    let extra = modifierOptionPriceCents(option, variantID: sheet.variant.id)
                    if option.isQuoted {
                      Text("Priced in a quote").foregroundStyle(.secondary)
                    } else if extra > 0 {
                      Text("+\(model.money(extra))").foregroundStyle(.secondary).monospacedDigit()
                    }
                    Image(systemName: chosen ? (group.isSingle ? "largecircle.fill.circle" : "checkmark.square.fill") : (group.isSingle ? "circle" : "square"))
                      .foregroundStyle(chosen ? AglynColor.tint : .secondary)
                  }
                }
                .foregroundStyle(.primary)
              }
            } header: {
              Text(group.name)
            } footer: {
              Text(group.isRequired ? "Required" : group.isSingle ? "Optional" : "Choose up to \(Int(group.max))")
            }
            }
          }
          let check = pick(sheet.item, sheet.variant, modifiers: sheet.picks)
          Section {
            HStack {
              Text("Quantity")
              Spacer()
              AglynQuantityStepper(value: sheet.quantity, range: 1...posLineMaxQuantity) { model.sheet?.quantity = $0 }
            }
            // The line as it goes in the basket: its label, write-ins included, and its price.
            if case .ok(let line) = check {
              LabeledContent {
                Text(model.money(line.unitCents * sheet.quantity)).monospacedDigit()
              } label: {
                Text("Total")
                if let label = line.variantLabel { Text(label) }
              }
              .accessibilityIdentifier("item-sheet-total")
            }
            if let problem = sheet.problem { AglynNotice(problem, tone: .error) }
          } footer: {
            // Add stays off until every required choice and write-in is answered, as the console's dialog keeps it.
            if sheet.problem == nil, case .problem(let why) = check { Text(why) }
          }
        }
        .formStyle(.grouped)
        .navigationTitle(sheet.item.name)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { model.sheet = nil } }
          ToolbarItem(placement: .confirmationAction) {
            Button("Add") { model.addFromSheet() }
              .disabled(sheetBlocked(sheet))
              .accessibilityIdentifier("item-sheet-add")
          }
        }
      }
      .presentationDetents([.medium, .large])
    }
  }

  /// Whether the sheet's picks cannot be sold yet: a required choice or write-in unanswered, or an answer that does not fit.
  private func sheetBlocked(_ sheet: ItemSheet) -> Bool {
    if case .problem = pick(sheet.item, sheet.variant, modifiers: sheet.picks) { return true }
    return false
  }

  private func toggle(_ group: ProductModifierGroup, _ optionID: String) {
    guard var sheet = model.sheet else { return }
    let selection = ModifierSelection(groupId: group.id, optionId: optionID)
    if let index = sheet.picks.firstIndex(of: selection) {
      sheet.picks.remove(at: index)
    } else {
      if group.isSingle { sheet.picks.removeAll { $0.groupId == group.id } }
      sheet.picks.append(selection)
    }
    // Un-picking a choice takes the picks of the groups that went with it.
    sheet.picks = withoutHiddenPicks(sheet.item.modifierGroups, sheet.picks)
    sheet.problem = nil
    model.sheet = sheet
  }
}

/// Everything the customer display shows, so a change to any of it re-mirrors.
private struct DisplayMirrorKey: Equatable {
  let cart: Cart
  let sale: PosSale?
  let tipCents: Int
  let connected: Bool
  let asking: Bool

  @MainActor
  init(model: RegisterModel) {
    cart = model.cart
    sale = model.checkout?.sale
    tipCents = model.checkout?.tipCents ?? 0
    connected = model.display.connected
    asking = model.display.asking != nil
  }
}

private extension View {
  /// The checkout as a page-sized sheet on iPad and Mac, so every tender and the whole receipt show without scrolling.
  @ViewBuilder func checkoutSheetSizing() -> some View {
    if #available(iOS 18.0, macOS 15.0, *) { presentationSizing(.page) } else { self }
  }
}

/// The register's sales tax notice (AGL-4061): "Decide sales tax" for someone who may decide; the ask-the-owner sentence
/// for everyone else. It stays until the store has decided.
struct RegisterTaxNoticeView: View {
  let notice: RegisterTaxNotice
  let onDecide: () -> Void

  var body: some View {
    Group {
      if notice.decides {
        AglynNotice(notice.text, tone: .warning, actionTitle: decideSalesTaxLabel, action: onDecide)
      } else {
        AglynNotice(notice.text, tone: .warning)
      }
    }
    .accessibilityIdentifier("pos-tax-undecided")
  }
}
