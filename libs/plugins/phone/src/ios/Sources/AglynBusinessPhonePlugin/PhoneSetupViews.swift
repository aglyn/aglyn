// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

// MARK: Setup

/// Setup: the business number (choose one, or move an existing one in), its texting registration, and releasing it.
/// Owners and admins only (the route's `phone.manage` answer, `canManage`); everyone else reads where it stands.
struct PhoneSetupSection: View {
  let shared: PhoneSectionContext
  @State private var notice: (String, AglynTone)?

  var body: some View {
    let status = shared.status
    Form {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
      if !status.configured {
        AglynNotice("Phone is not connected to the phone company on this server yet.", tone: .warning)
      }
      if let number = status.number {
        PhoneNumberCard(shared: shared, number: number, notice: $notice)
        PhoneComplianceCard(shared: shared, number: number, notice: $notice).id(status.complianceStatus ?? "draft")
      } else {
        PhoneChooseNumberCard(shared: shared, notice: $notice)
      }
      PhonePortCard(shared: shared, notice: $notice)
    }
    .formStyle(.aglynGrouped)
  }
}

/// Runs one Setup action: the done words on success, the route's words on a refusal.
@MainActor
func phoneRun(
  _ busy: Binding<Bool>, _ notice: Binding<(String, AglynTone)?>, done: String? = nil, _ action: @escaping () async throws -> Void
) {
  busy.wrappedValue = true
  Task {
    do {
      try await action()
      if let done { notice.wrappedValue = (done, .success) }
    } catch {
      notice.wrappedValue = (problemText(error), .error)
    }
    busy.wrappedValue = false
  }
}

struct PhoneChooseNumberCard: View {
  let shared: PhoneSectionContext
  @Binding var notice: (String, AglynTone)?
  @State private var busy = false
  @State private var kind = "local"
  @State private var areaCode = ""
  @State private var results: [PhoneAvailableNumber]?
  @State private var picked: PhoneAvailableNumber?
  @State private var hostID = ""
  @State private var label = "Front desk"

  var body: some View {
    Section {
      Text(
        "Your Phone add-on includes one number. Customers call and text it, and your team answers here. Already have a number customers know? Move it in below instead."
      )
      .font(AglynFont.subheadline).foregroundStyle(.secondary)
      if !shared.status.canManage {
        AglynNotice("Only owners and admins can choose the number.", tone: .info)
      } else {
        Picker("Kind", selection: $kind) {
          Text("Local").tag("local")
          Text("Toll-free").tag("tollFree")
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .onChange(of: kind) { _, _ in
          results = nil
          picked = nil
        }
        .accessibilityIdentifier("phone-number-kind")
        if kind == "local" {
          TextField("Area code", text: $areaCode).aglynFieldLabel("Area code", value: areaCode)
            #if os(iOS)
              .keyboardType(.numberPad)
            #endif
            .onChange(of: areaCode) { _, value in
              let digits = String(value.filter { $0.isASCII && $0.isNumber }.prefix(3))
              if digits != value { areaCode = digits }
            }
            .accessibilityIdentifier("phone-area-code")
        }
        Button("Find numbers") {
          phoneRun($busy, $notice) {
            picked = nil
            results = try await shared.api.searchNumbers(kind: kind, areaCode: areaCode)
          }
        }
        .buttonStyle(.aglynSecondary)
        .disabled(busy)
        .accessibilityIdentifier("phone-find-numbers")
        if let results {
          if results.isEmpty {
            Text("No numbers matched. Try another area code.").font(AglynFont.subheadline)
          } else {
            ForEach(results) { one in
              let place = [one.locality, one.region].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
              AglynRow(formatPhoneForDisplay(one.e164), subtitle: place.isEmpty ? nil : place)
                .aglynSelectableRow(selected: picked?.e164 == one.e164) { picked = one }
                .accessibilityIdentifier("phone-available-\(one.e164)")
            }
          }
        }
        if let picked {
          Picker("Site it answers for", selection: $hostID) {
            ForEach(shared.context.sites) { site in Text(site.name).tag(site.id) }
          }
          .accessibilityIdentifier("phone-number-site")
          TextField("Name in the inbox", text: $label).aglynFieldLabel("Name in the inbox", value: label).accessibilityIdentifier("phone-number-label")
          Button("Use \(formatPhoneForDisplay(picked.e164))") {
            phoneRun($busy, $notice, done: "\(formatPhoneForDisplay(picked.e164)) is your business number.") {
              try await shared.api.buyNumber(e164: picked.e164, kind: kind, hostID: hostID, label: label)
              await shared.reload()
            }
          }
          .buttonStyle(.aglynProminent)
          .disabled(busy || hostID.isEmpty)
          .accessibilityIdentifier("phone-use-number")
        }
      }
    } header: {
      Text("Choose your business number")
    }
    .onAppear { if hostID.isEmpty { hostID = shared.context.sites.first?.id ?? "" } }
  }
}

struct PhoneNumberCard: View {
  let shared: PhoneSectionContext
  let number: PhoneNumber
  @Binding var notice: (String, AglynTone)?
  @State private var busy = false
  @State private var confirming = false

  var body: some View {
    Section {
      Text(formatPhoneForDisplay(number.e164)).font(AglynFont.title2).accessibilityIdentifier("phone-business-number")
      HStack(spacing: AglynSpace.one) {
        StatusChip(number.kind == "tollFree" ? "Toll-free" : "Local")
        StatusChip(number.label)
        if let site = shared.site(number.hostID) { StatusChip(site.name) }
      }
      if shared.status.canManage {
        Button("Release", role: .destructive) { confirming = true }
          .disabled(busy)
          .accessibilityIdentifier("phone-release")
      }
    } header: {
      Text("Business number")
    }
    .confirmationDialog("Release this number?", isPresented: $confirming, titleVisibility: .visible) {
      Button("Release", role: .destructive) {
        phoneRun($busy, $notice, done: "The number was released.") {
          try await shared.api.releaseNumber(number.id)
          await shared.reload()
        }
      }
      Button("Keep it", role: .cancel) {}
    } message: {
      Text(
        "\(formatPhoneForDisplay(number.e164)) goes back to the phone company. Calls and texts to it stop reaching you, and you may not be able to get it back. Your conversations stay here."
      )
    }
  }
}

/// The business types the registration offers, in the console's order.
let phoneBusinessTypes: [(String, String)] = [
  ("llc", "LLC"), ("corporation", "Corporation"), ("partnership", "Partnership"), ("nonprofit", "Nonprofit"),
  ("sole-proprietor", "Sole proprietor"),
]

struct PhoneComplianceCard: View {
  let shared: PhoneSectionContext
  let number: PhoneNumber
  @Binding var notice: (String, AglynTone)?
  @State private var busy = false
  @State private var form: PhoneComplianceForm

  init(shared: PhoneSectionContext, number: PhoneNumber, notice: Binding<(String, AglynTone)?>) {
    self.shared = shared
    self.number = number
    _notice = notice
    _form = State(initialValue: .editing(shared.status.complianceForm, numberKind: number.kind))
  }

  private var saved: String? { shared.status.complianceStatus }
  private var locked: Bool { ["submitted", "in-review", "approved"].contains(saved ?? "") }
  private var editable: Bool { !locked && shared.status.canManage }

  var body: some View {
    let missing = missingComplianceFields(form)
    Section {
      Text(
        number.kind == "tollFree"
          ? "US carriers deliver texts from a toll-free number once it is verified. Verification usually takes a few business days."
          : "US carriers deliver texts from a local number once your business is registered (A2P 10DLC). Registration usually takes one to two weeks. Sole proprietors without an EIN should use a toll-free number."
      )
      .font(AglynFont.subheadline).foregroundStyle(.secondary)
      if saved == "rejected", let reason = shared.status.rejectionReason, !reason.isEmpty {
        AglynNotice(reason, tone: .error)
      }
      Group {
        field("Legal business name", \.legalBusinessName)
        Picker("Business type", selection: $form.businessType) {
          ForEach(phoneBusinessTypes, id: \.0) { Text($0.1).tag($0.0) }
        }
        field("EIN", \.ein)
        field("Website", \.website)
        field("Street address", \.street)
        field("City", \.city)
        field("State", \.region)
        field("ZIP code", \.postalCode)
        field("Contact first name", \.contactFirstName)
        field("Contact last name", \.contactLastName)
        field("Contact email", \.contactEmail)
        field("Contact phone", \.contactPhone)
      }
      .disabled(!editable)
      Group {
        TextField(
          "What your texts are for", text: $form.useCaseDescription,
          prompt: Text("Answering customer questions, booking and reservation reminders, waiver links."), axis: .vertical
        )
        .aglynFieldLabel(
          "What your texts are for", value: form.useCaseDescription,
          prompt: "Answering customer questions, booking and reservation reminders, waiver links.")
        .lineLimit(2...6)
        TextField(
          "How customers agree to texts", text: $form.optInDescription,
          prompt: Text("Customers text our number first, or give us their number at checkout and agree to texts."), axis: .vertical
        )
        .aglynFieldLabel(
          "How customers agree to texts", value: form.optInDescription,
          prompt: "Customers text our number first, or give us their number at checkout and agree to texts.")
        .lineLimit(2...6)
        ForEach(0..<2, id: \.self) { index in
          TextField("Example text \(index + 1)", text: sample(index))
            .aglynFieldLabel("Example text \(index + 1)", value: sample(index).wrappedValue)
        }
      }
      .disabled(!editable)
      if editable {
        HStack {
          Spacer()
          Button("Save draft") {
            phoneRun($busy, $notice, done: "Saved.") {
              try await shared.api.saveCompliance(form, submit: false)
              await shared.reload()
            }
          }
          .buttonStyle(.aglynSecondary)
          .disabled(busy)
          .accessibilityIdentifier("phone-compliance-save")
          Button("Submit registration") {
            phoneRun($busy, $notice, done: "Sent to the carriers.") {
              try await shared.api.saveCompliance(form, submit: true)
              await shared.reload()
            }
          }
          .buttonStyle(.aglynProminent)
          .disabled(busy || !missing.isEmpty)
          .accessibilityIdentifier("phone-compliance-submit")
        }
      }
      if !locked && !missing.isEmpty {
        Text("Still needed: \(missing.joined(separator: ", ")).").font(AglynFont.caption).foregroundStyle(.secondary)
      }
      if locked && shared.status.canManage {
        Button("Check status") {
          phoneRun($busy, $notice) {
            try await shared.api.refreshCompliance()
            await shared.reload()
          }
        }
        .buttonStyle(.aglynSecondary)
        .disabled(busy)
        .accessibilityIdentifier("phone-compliance-check")
      }
    } header: {
      VStack(alignment: .leading, spacing: 2) {
        Text("Texting registration")
        Text(phoneComplianceStatusWords[saved ?? "draft"] ?? "").font(AglynFont.caption).foregroundStyle(.secondary).textCase(nil)
      }
    }
  }

  private func field(_ label: String, _ key: WritableKeyPath<PhoneComplianceForm, String>) -> some View {
    TextField(label, text: Binding(get: { form[keyPath: key] }, set: { form[keyPath: key] = $0 }))
      .aglynFieldLabel(label, value: form[keyPath: key])
      .accessibilityIdentifier("phone-compliance-\(label.lowercased().replacingOccurrences(of: " ", with: "-"))")
  }

  private func sample(_ index: Int) -> Binding<String> {
    Binding(
      get: { index < form.sampleMessages.count ? form.sampleMessages[index] : "" },
      set: { value in
        while form.sampleMessages.count <= index { form.sampleMessages.append("") }
        form.sampleMessages[index] = value
      })
  }
}

struct PhonePortCard: View {
  let shared: PhoneSectionContext
  @Binding var notice: (String, AglynTone)?
  @State private var moving = false

  var body: some View {
    Section {
      Text(
        "Keep the number your customers already call. Moving it from your current carrier usually takes one to three weeks, and calls keep reaching you there until the day it moves."
      )
      .font(AglynFont.subheadline).foregroundStyle(.secondary)
      ForEach(shared.status.ports) { port in
        Text(port.line).font(AglynFont.subheadline)
      }
      if shared.status.canManage {
        Button("Move a number") { moving = true }.buttonStyle(.aglynSecondary).accessibilityIdentifier("phone-move-number")
      }
    } header: {
      Text("Move a number you already have")
    }
    .sheet(isPresented: $moving) {
      PhonePortSheet(sites: shared.context.sites) { fields in
        try await shared.api.requestPort(fields)
        notice = ("Move requested. The phone company emails you as it goes.", .success)
        await shared.reload()
      }
    }
  }
}

struct PhonePortSheet: View {
  let sites: [NativeSiteRef]
  let request: ([String: JSONValue]) async throws -> Void
  @State private var number = ""
  @State private var accountHolderName = ""
  @State private var currentCarrier = ""
  @State private var accountNumber = ""
  @State private var pin = ""
  @State private var street = ""
  @State private var city = ""
  @State private var region = ""
  @State private var postalCode = ""
  @State private var hostID: String

  init(sites: [NativeSiteRef], request: @escaping ([String: JSONValue]) async throws -> Void) {
    self.sites = sites
    self.request = request
    _hostID = State(initialValue: sites.first?.id ?? "")
  }

  var body: some View {
    AglynFormSheet(
      "Move a number you already have", confirm: "Request the move", working: "Request the move",
      canConfirm: !number.isEmpty && !accountHolderName.isEmpty && !accountNumber.isEmpty && !currentCarrier.isEmpty,
      save: {
        try await request([
          "numbers": [.string(number)], "accountHolderName": .string(accountHolderName), "currentCarrier": .string(currentCarrier),
          "accountNumber": .string(accountNumber), "pin": .string(pin), "hostId": .string(hostID),
          "serviceAddress": [
            "street": .string(street), "city": .string(city), "region": .string(region), "postalCode": .string(postalCode),
            "country": "US",
          ],
        ])
      }
    ) {
      Section {
        TextField("Number to move", text: $number).aglynFieldLabel("Number to move", value: number).accessibilityIdentifier("phone-port-number")
        TextField("Account holder name", text: $accountHolderName).aglynFieldLabel("Account holder name", value: accountHolderName)
        TextField("Current carrier", text: $currentCarrier).aglynFieldLabel("Current carrier", value: currentCarrier)
        TextField("Account number", text: $accountNumber).aglynFieldLabel("Account number", value: accountNumber)
        TextField("Transfer PIN", text: $pin).aglynFieldLabel("Transfer PIN", value: pin)
        TextField("Service street address", text: $street).aglynFieldLabel("Service street address", value: street)
        TextField("City", text: $city).aglynFieldLabel("City", value: city)
        TextField("State", text: $region).aglynFieldLabel("State", value: region)
        TextField("ZIP code", text: $postalCode).aglynFieldLabel("ZIP code", value: postalCode)
        Picker("Site it answers for", selection: $hostID) {
          ForEach(sites) { site in Text(site.name).tag(site.id) }
        }
      } header: {
        Text(
          "Enter the details exactly as your current carrier’s bill shows them. The transfer PIN is sent to the phone company once and is not stored."
        )
        .textCase(nil)
      }
    }
  }
}

// MARK: Settings

/// Settings: business hours, the cells calls forward to, how long they ring, what callers hear, the missed-call text,
/// and saved replies. Everything is read-only without `phone.manage` (`canManage`).
struct PhoneSettingsSection: View {
  let shared: PhoneSectionContext
  @State private var settings: PhoneSettings
  @State private var forwardText: String
  @State private var busy = false
  @State private var notice: (String, AglynTone)?

  init(shared: PhoneSectionContext) {
    self.shared = shared
    _settings = State(initialValue: shared.status.settings)
    _forwardText = State(initialValue: shared.status.settings.forwardTo.joined(separator: ", "))
  }

  private var locked: Bool { !shared.status.canManage }

  var body: some View {
    Form {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
      hours
      calls
      templates
      if !locked {
        HStack {
          Spacer()
          Button("Save settings") { Task { await save() } }
            .buttonStyle(.aglynProminent)
            .disabled(busy)
            .accessibilityIdentifier("phone-save-settings")
        }
      }
    }
    .formStyle(.aglynGrouped)
  }

  private var hours: some View {
    Section {
      Text(
        "During hours, calls ring the cells below. Outside them, callers hear your closed message and can leave a voicemail. With no days ticked, the number is always open."
      )
      .font(AglynFont.subheadline).foregroundStyle(.secondary)
      TextField("Time zone", text: $settings.timeZone).aglynFieldLabel("Time zone", value: settings.timeZone).disabled(locked).accessibilityIdentifier("phone-time-zone")
      ForEach(Array(phoneDays.enumerated()), id: \.offset) { day, name in
        let span = settings.span(day)
        Toggle(
          name,
          isOn: Binding(
            get: { span != nil },
            set: { on in settings.setSpan(day, on ? PhoneOpenSpan(day: day, openMinute: 9 * 60, closeMinute: 17 * 60) : nil) })
        )
        .disabled(locked)
        .accessibilityIdentifier("phone-day-\(day)")
        if let span {
          DatePicker("Opens", selection: clock(day, open: true, span), displayedComponents: .hourAndMinute).disabled(locked)
          DatePicker("Closes", selection: clock(day, open: false, span), displayedComponents: .hourAndMinute).disabled(locked)
        } else {
          Text("Closed").font(AglynFont.subheadline).foregroundStyle(.secondary)
        }
      }
    } header: {
      VStack(alignment: .leading, spacing: 2) {
        Text("Business hours")
        Text(settings.hours.isEmpty ? "Always open" : settings.timeZone).font(AglynFont.caption).foregroundStyle(.secondary).textCase(nil)
      }
    }
  }

  /// An Opens or Closes time, held as the console's "09:00" (`toClock`/`fromClock`) under the picker's date.
  private func clock(_ day: Int, open: Bool, _ span: PhoneOpenSpan) -> Binding<Date> {
    Binding(
      get: {
        let parts = toClock(open ? span.openMinute : span.closeMinute).split(separator: ":").compactMap { Int($0) }
        return Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: Date()) ?? Date()
      },
      set: { date in
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        let minute = fromClock(String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0))
        var next = settings.span(day) ?? span
        if open { next.openMinute = minute } else { next.closeMinute = minute }
        settings.setSpan(day, next)
      })
  }

  private var calls: some View {
    Section {
      TextField("Ring these cell phones", text: $forwardText).aglynFieldLabel("Ring these cell phones", value: forwardText)
        .onChange(of: forwardText) { _, value in
          settings.forwardTo = value.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        }
        .disabled(locked)
        .accessibilityIdentifier("phone-forward-to")
      Text("Up to five US or Canadian numbers, separated by commas. Every one rings at once; the first to answer takes the call.")
        .font(AglynFont.caption).foregroundStyle(.secondary)
      LabeledContent("Seconds to ring before voicemail") {
        TextField("Seconds to ring before voicemail", value: $settings.ringSeconds, format: .number)
          #if os(iOS)
            .keyboardType(.numberPad)
          #endif
          .multilineTextAlignment(.trailing)
          .labelsHidden()
      }
      .disabled(locked)
      .accessibilityIdentifier("phone-ring-seconds")
      TextField("Voicemail greeting", text: $settings.voicemailGreeting, axis: .vertical).aglynFieldLabel("Voicemail greeting", value: settings.voicemailGreeting).disabled(locked)
      TextField("Closed message", text: $settings.closedGreeting, axis: .vertical).aglynFieldLabel("Closed message", value: settings.closedGreeting).disabled(locked)
      Toggle("Write out voicemails as text", isOn: $settings.voicemailTranscription).disabled(locked)
      TextField("Text a missed caller", text: $settings.missedCallText, axis: .vertical).aglynFieldLabel("Text a missed caller", value: settings.missedCallText).disabled(locked)
      Text("Sent from your number after a call nobody answered. Leave it empty to send nothing.")
        .font(AglynFont.caption).foregroundStyle(.secondary)
    } header: {
      Text("Calls")
    }
  }

  private var templates: some View {
    Section {
      Text(
        "Offered under the message box. {siteLink} becomes your site’s address and {businessName} its name. Paste your booking or waiver page’s link into a reply to send it in one tap."
      )
      .font(AglynFont.subheadline).foregroundStyle(.secondary)
      ForEach($settings.templates) { $template in
        VStack(alignment: .leading, spacing: AglynSpace.one) {
          HStack {
            TextField("Name", text: $template.label).aglynFieldLabel("Name", value: template.label).disabled(locked)
            if !locked {
              Button {
                settings.templates.removeAll { $0.id == template.id }
              } label: {
                Text("×")
              }
              .buttonStyle(.borderless)
              .accessibilityLabel("Remove \(template.label)")
            }
          }
          TextField("Text", text: $template.body, axis: .vertical).aglynFieldLabel("Text", value: template.body).disabled(locked)
        }
      }
      if !locked {
        Button("Add reply") {
          let id = "t" + String(Int(Date().timeIntervalSince1970 * 1000), radix: 36)
          settings.templates.append(PhoneTemplate(id: id, label: "New reply", body: ""))
        }
        .accessibilityIdentifier("phone-add-reply")
      }
    } header: {
      Text("Saved replies")
    }
  }

  private func save() async {
    busy = true
    defer { busy = false }
    do {
      settings = try await shared.api.saveSettings(settings)
      forwardText = settings.forwardTo.joined(separator: ", ")
      await shared.reload()
      notice = ("Saved.", .success)
    } catch {
      notice = (problemText(error), .error)
    }
  }
}
