// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI
import UserNotifications

/// The console's notification settings page, natively: what each category
/// and type does in the app, by email and as push at the account; one
/// workspace's or one site's own answers (Inherit, On or Off); the digests;
/// and this device. Every switch writes the one leaf it changes in the
/// person's own `users/{uid}` document (`notificationSettings`,
/// `digestPrefs`, `insightDigests`), as the console's page does, under the
/// same owner-only rule.
struct NotificationSettingsView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.openURL) private var openURL
  @State private var profile: FirestoreDocument?
  @State private var loaded = false
  @State private var failed = false
  @State private var saveFailed = false
  /// Answers saved from this screen, shown before the document echoes them back.
  @State private var pending: [String: Bool?] = [:]
  @State private var listener: FirestoreListening?
  @State private var siteListener: FirestoreListening?
  @State private var sites: [(id: String, name: String)] = []
  @State private var scopeKey = "account"
  @State private var expanded: Set<String> = []
  /// The sound picked on this screen, shown before the document echoes it back.
  @State private var pendingSound: String?
  /// The send time picked on this screen (AGL-4308), shown before the document echoes it back.
  @State private var pendingSchedule: (hour: Int, zone: String)?
  @State private var soundPlayer = AglynNotificationSoundPlayer()

  private let catalog = NotificationCatalog.shared

  private var data: [String: Any] { profile?.data ?? [:] }
  private var settings: [String: Any]? { data[NotificationSettings.field] as? [String: Any] }
  private var legacy: [String: Any]? { data[NotificationSettings.legacyField] as? [String: Any] }

  private var scopes: [(key: String, scope: NotificationScope, label: String)] {
    (model.workspace?.orgs ?? []).map { ("org:\($0.id)", .org($0.id), $0.name) }
      + sites.map { ("host:\($0.id)", .host($0.id), "\($0.name) (site)") }
  }

  var body: some View {
    Form {
      Section {
        Text(
          "Choose what reaches you in the app, by email and as push. Form submissions, bookings and orders are emailed until you switch them off; everything else is not."
        )
        .font(AglynFont.subheadline)
        .foregroundStyle(.secondary)
        if model.push.authorization == .denied {
          Label("Notifications are turned off for \(model.appName) in this device's settings.", systemImage: "bell.slash")
            .foregroundStyle(AglynColor.warning)
          #if os(iOS)
            Button("Open Settings") {
              if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
            }
          #endif
        }
        if saveFailed {
          Label("That change did not save. Try again.", systemImage: "exclamationmark.circle")
            .foregroundStyle(AglynColor.error)
        }
      }
      if failed {
        Section { AglynEmptyState("Could not load your settings", systemImage: "exclamationmark.triangle") }
      } else if !loaded {
        Section { SkeletonRows(count: 4) }
      } else {
        soundSection
        accountSections
        scopeSection
        scheduleSection
        digestSection
        deviceSection
      }
    }
    .formStyle(.grouped)
    .aglynFormBackground()
    .navigationTitle("Notification settings")
    .aglynScreenTitle("Notification settings")
    .onAppear(perform: start)
    .onDisappear {
      listener?.remove()
      listener = nil
      siteListener?.remove()
      siteListener = nil
    }
  }

  // MARK: What you are told about

  @ViewBuilder
  private var accountSections: some View {
    ForEach(catalog.categories) { category in
      Section {
        HStack(spacing: AglynSpace.one) {
          ForEach([NotificationChannel.console, .email]) { channel in
            channelToggle(
              channel, owner: category.id,
              isOn: pendingValue(answerKey(.account, category.id, false, channel))
                ?? NotificationSettings.categoryValue(catalog, settings, legacy: legacy, category: category.id, channel)
            ) { write(answerKey(.account, category.id, false, channel), $0, NotificationSettings.answerWrite(settings, .account, key: category.id, types: false, channel, $0)) }
          }
        }
        DisclosureGroup(
          isExpanded: Binding(
            get: { expanded.contains(category.id) },
            set: { open in if open { expanded.insert(category.id) } else { expanded.remove(category.id) } })
        ) {
          ForEach(category.types) { entry in typeRow(entry, category: category) }
        } label: {
          Text("Each type").font(AglynFont.subheadline)
        }
        .accessibilityIdentifier("expand-\(category.id)")
      } header: {
        Text(category.label)
      } footer: {
        if let description = category.description { Text(description) }
      }
    }
  }

  private func typeRow(_ entry: NotificationCatalog.Entry, category: NotificationCatalog.Category) -> some View {
    let overridden = [NotificationChannel.console, .email, .push].contains {
      NotificationSettings.scopeTypePref(settings, .account, type: entry.type, $0) != nil
    }
    return VStack(alignment: .leading, spacing: AglynSpace.one) {
      HStack {
        Text(entry.label).font(AglynFont.body)
        Spacer()
        if overridden {
          Button("Follow \(category.label)") {
            write("reset:\(entry.type)", nil, NotificationSettings.resetTypeWrite(entry.type))
          }
          .buttonStyle(.borderless)
          .font(AglynFont.caption)
          .accessibilityIdentifier("reset-\(entry.type)")
        }
      }
      HStack(spacing: AglynSpace.one) {
        ForEach(NotificationChannel.allCases) { channel in
          channelToggle(channel, owner: entry.type, isOn: typeValue(entry, category: category.id, channel)) { next in
            if channel == .push {
              write(
                answerKey(.account, entry.type, true, .push), next,
                [NotificationSettings.field: ["accountTypes": [entry.type: ["push": next]]]])
            } else {
              write(answerKey(.account, entry.type, true, channel), next, NotificationSettings.answerWrite(settings, .account, key: entry.type, types: true, channel, next))
            }
          }
        }
      }
      if let note = entry.selfSentEmail {
        Text(note).font(AglynFont.caption).foregroundStyle(.secondary)
      }
    }
    .padding(.vertical, AglynSpace.half)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("type-row-\(entry.type)")
  }

  private func typeValue(_ entry: NotificationCatalog.Entry, category: String, _ channel: NotificationChannel) -> Bool {
    if let value = pendingValue(answerKey(.account, entry.type, true, channel)) { return value }
    if channel == .push {
      return accountPushSwitch(
        settings: settings, type: entry.type, category: category, consoleDefault: entry.consoleDefault, legacyPrefs: legacy)
    }
    return NotificationSettings.typeValue(catalog, settings, legacy: legacy, type: entry.type, channel)
  }

  /// A channel's switch as a compact toggle button that reads On or Off.
  private func channelToggle(_ channel: NotificationChannel, owner: String, isOn: Bool, onChange: @escaping (Bool) -> Void) -> some View {
    Toggle(isOn: Binding(get: { isOn }, set: onChange)) {
      Label(channel.label, systemImage: isOn ? "checkmark" : "xmark")
    }
    .toggleStyle(.button)
    .buttonStyle(.aglynSecondary(selected: isOn))
    .font(AglynFont.caption)
    .accessibilityLabel("\(channel.label) for \(catalog.entry(owner)?.label ?? catalog.categories.first { $0.id == owner }?.label ?? owner)")
    .accessibilityValue(isOn ? "On" : "Off")
    .accessibilityIdentifier("channel-\(owner)-\(channel.rawValue)")
  }

  // MARK: One workspace or one site

  @ViewBuilder
  private var scopeSection: some View {
    Section {
      Picker("Workspace or site", selection: $scopeKey) {
        Text("Your account (the answers above)").tag("account")
        ForEach(scopes, id: \.key) { Text($0.label).tag($0.key) }
      }
      .accessibilityIdentifier("notification-scope-picker")
      if let current = scopes.first(where: { $0.key == scopeKey }) {
        ForEach(catalog.categories) { category in
          DisclosureGroup {
            ForEach([NotificationChannel.console, .email]) { channel in
              triState(current.scope, key: category.id, types: false, channel, label: channel.label)
            }
            ForEach(category.types) { entry in
              Text(entry.label).font(AglynFont.strongSubheadline).padding(.top, AglynSpace.half)
              ForEach([NotificationChannel.console, .email]) { channel in
                triState(current.scope, key: entry.type, types: true, channel, label: channel.label)
              }
            }
          } label: {
            Text(category.label)
          }
        }
      } else {
        let changed = NotificationSettings.overriddenScopes(settings)
        let count = changed.orgIDs.count + changed.hostIDs.count
        Text(count > 0 ? "You have changed \(count) of these. Pick one to see what it says." : "You have not changed any of these yet.")
          .font(AglynFont.caption)
          .foregroundStyle(.secondary)
      }
    } header: {
      Text("One workspace or one site")
    } footer: {
      Text("Everything here starts at Inherit, which follows the answers above. A site follows its workspace, and a workspace follows your account.")
    }
  }

  private func triState(_ scope: NotificationScope, key: String, types: Bool, _ channel: NotificationChannel, label: String) -> some View {
    let pendingKey = answerKey(scope, key, types, channel)
    let stored =
      types
      ? NotificationSettings.scopeTypePref(settings, scope, type: key, channel)
      : NotificationSettings.scopePref(settings, scope, category: key, channel)
    let value: Bool? = pending.keys.contains(pendingKey) ? pending[pendingKey] ?? nil : stored
    return Picker(label, selection: Binding<Int>(
      get: { value == nil ? 0 : (value! ? 1 : 2) },
      set: { pick in
        let next: Bool? = pick == 0 ? nil : pick == 1
        write(pendingKey, next, NotificationSettings.answerWrite(settings, scope, key: key, types: types, channel, next))
      }
    )) {
      Text("Inherit").tag(0)
      Text("On").tag(1)
      Text("Off").tag(2)
    }
    .pickerStyle(.segmented)
    .accessibilityIdentifier("tri-\(key)-\(channel.rawValue)")
  }

  // MARK: Send time

  private var scheduleSpec: NotificationCatalog.DigestSchedule { catalog.digestSchedule ?? .fallback }

  private static func knownZone(_ value: Any?) -> String? {
    guard let zone = value as? String, !zone.isEmpty, TimeZone(identifier: zone) != nil else { return nil }
    return zone
  }

  /// The hour and zone as the senders resolve them: the chosen ones, else the profile zone, else this device's.
  private var schedule: (hour: Int, zone: String) {
    if let pendingSchedule { return pendingSchedule }
    let stored = data[scheduleSpec.field] as? [String: Any]
    let storedHour = (stored?["hour"] as? NSNumber)?.intValue
    let hour = storedHour.flatMap { (0...23).contains($0) ? $0 : nil } ?? scheduleSpec.defaultHour
    let zone = Self.knownZone(stored?["timeZone"]) ?? Self.knownZone(data[scheduleSpec.profileTimeZoneField])
      ?? TimeZone.current.identifier
    return (hour, zone)
  }

  /// `6` as "6:00 AM", as the console's picker says it.
  static func hourLabel(_ hour: Int) -> String {
    let twelve = hour % 12 == 0 ? 12 : hour % 12
    return "\(twelve):00 \(hour < 12 ? "AM" : "PM")"
  }

  private func zoneChoices(including zone: String) -> [String] {
    let known = TimeZone.knownTimeZoneIdentifiers.sorted()
    return known.contains(zone) ? known : [zone] + known
  }

  private func nextSendText(_ schedule: (hour: Int, zone: String)) -> String {
    guard let zone = TimeZone(identifier: schedule.zone) else { return "" }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    guard
      let next = calendar.nextDate(
        after: Date(), matching: DateComponents(hour: schedule.hour, minute: 0), matchingPolicy: .nextTime)
    else { return "" }
    let format = DateFormatter()
    format.timeZone = zone
    format.locale = Locale(identifier: "en_US")
    format.dateFormat = "EEE, MMM d, h:mm a"
    return " Next: \(format.string(from: next))."
  }

  /// "Send my daily emails and notifications at" (AGL-4308): the hour and the zone every digest is timed by, written
  /// together as the console writes them.
  private var scheduleSection: some View {
    let current = schedule
    return Section {
      Picker(
        "Time",
        selection: Binding(get: { current.hour }, set: { saveSchedule(hour: $0, zone: current.zone) })
      ) {
        ForEach(0..<24, id: \.self) { hour in Text(Self.hourLabel(hour)).tag(hour) }
      }
      .accessibilityIdentifier("digest-schedule-hour")
      Picker(
        "Time zone",
        selection: Binding(get: { current.zone }, set: { saveSchedule(hour: current.hour, zone: $0) })
      ) {
        ForEach(zoneChoices(including: current.zone), id: \.self) { zone in
          Text(zone.replacingOccurrences(of: "_", with: " ")).tag(zone)
        }
      }
      #if os(iOS)
        .pickerStyle(.navigationLink)
      #endif
      .accessibilityIdentifier("digest-schedule-zone")
    } header: {
      Text(scheduleSpec.label)
    } footer: {
      Text(scheduleSpec.description + nextSendText(current))
    }
  }

  private func saveSchedule(hour: Int, zone: String) {
    guard let uid = model.auth?.user?.uid, let reader = model.reader else { return }
    pendingSchedule = (hour, zone)
    saveFailed = false
    Task {
      do {
        try await reader.setDocument(["users", uid], [scheduleSpec.field: ["hour": hour, "timeZone": zone]], merge: true)
      } catch {
        pendingSchedule = nil
        saveFailed = true
      }
    }
  }

  // MARK: Digests

  @ViewBuilder
  private var digestSection: some View {
    let prefsField = catalog.digestPrefsField ?? "digestPrefs"
    let insightsField = catalog.insightDigestsField ?? "insightDigests"
    let prefs = data[prefsField] as? [String: Any]
    let insights = data[insightsField] as? [String: Any]
    Section("Digests") {
      ForEach(catalog.digests ?? []) { digest in
        Toggle(isOn: Binding(
          get: { pendingValue("digest:\(digest.key)") ?? NotificationSettings.digestEnabled(prefs, key: digest.key) },
          set: { write("digest:\(digest.key)", $0, [prefsField: [digest.key: $0]]) }
        )) {
          VStack(alignment: .leading, spacing: 2) {
            Text(digest.label)
            Text(digest.description).font(AglynFont.caption).foregroundStyle(.secondary)
          }
        }
        .accessibilityIdentifier("digest-\(digest.key)")
      }
      let orgIDs = (insights ?? [:]).keys.sorted()
      if !orgIDs.isEmpty {
        Text("Weekly insights: each Monday, what your sites' figures showed that week, here and by email. Turned on from Ask about your numbers.")
          .font(AglynFont.caption)
          .foregroundStyle(.secondary)
        ForEach(orgIDs, id: \.self) { orgID in
          Toggle(
            model.workspace?.orgs.first { $0.id == orgID }?.name ?? "A workspace you left",
            isOn: Binding(
              get: { pendingValue("insight:\(orgID)") ?? NotificationSettings.insightSubscribed(insights, orgID: orgID) },
              set: { write("insight:\(orgID)", $0, [insightsField: [orgID: $0]]) }))
        }
      }
    }
  }

  // MARK: Sound

  private var pickedSoundID: String {
    pendingSound ?? AglynNotificationSounds.sound(for: data[AglynNotificationSounds.field])?.id ?? AglynNotificationSounds.defaultID
  }

  /// The sound every notification plays on this account's devices (the console's picker): choosing one plays it and
  /// saves it; the speaker plays it again.
  private var soundSection: some View {
    Section {
      ForEach(AglynNotificationSounds.all, id: \.id) { sound in
        HStack(spacing: AglynSpace.one) {
          Button {
            pickSound(sound)
          } label: {
            HStack {
              Text(sound.label).foregroundStyle(Color.primary)
              Spacer(minLength: AglynSpace.one)
              if sound.id == pickedSoundID {
                Image(systemName: "checkmark").foregroundStyle(AglynColor.tint).fontWeight(.semibold)
                  .accessibilityHidden(true)
              }
            }
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityAddTraits(sound.id == pickedSoundID ? [.isSelected] : [])
          .accessibilityIdentifier("notification-sound-\(sound.id)")
          Button {
            soundPlayer.play(sound)
          } label: {
            Label("Play \(sound.label)", systemImage: "speaker.wave.2").labelStyle(.iconOnly)
          }
          .buttonStyle(.borderless)
          .help("Play \(sound.label)")
          .accessibilityIdentifier("notification-sound-play-\(sound.id)")
        }
      }
    } header: {
      Text("Sound")
    } footer: {
      Text("Plays with every notification on your devices and in the console.")
    }
  }

  private func pickSound(_ sound: AglynNotificationSound) {
    soundPlayer.play(sound)
    guard sound.id != pickedSoundID, let uid = model.auth?.user?.uid, let reader = model.reader else { return }
    pendingSound = sound.id
    saveFailed = false
    Task {
      do {
        try await reader.setDocument(["users", uid], [AglynNotificationSounds.field: sound.id], merge: true)
      } catch {
        pendingSound = nil
        saveFailed = true
      }
    }
  }

  // MARK: This device

  private var deviceSection: some View {
    Section("This device") {
      if model.push.authorization == .denied {
        Label("Notifications are turned off for \(model.brandName) in this device's settings.", systemImage: "bell.slash")
          .foregroundStyle(AglynColor.warning)
        #if os(iOS)
          Button("Open Settings") {
            if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
          }
        #endif
      } else {
        Text("Push reaches this device when its Push switch is on. The system's notification settings for \(model.brandName) can still silence it.")
          .font(AglynFont.caption)
          .foregroundStyle(.secondary)
      }
      Button("Send a test notification") { sendTest() }
        .accessibilityIdentifier("notification-test")
    }
  }

  /// A local notification, so the person sees how one looks and sounds here.
  private func sendTest() {
    let content = UNMutableNotificationContent()
    content.title = "\(model.brandName) notifications are on"
    content.body = "This is what a notification looks like."
    let sound = AglynNotificationSounds.sound(for: pickedSoundID)
    content.sound = sound.map { UNNotificationSound(named: UNNotificationSoundName($0.apple)) } ?? .default
    // The same `aps.sound` a push carries, so the test plays the way a real notification does in front (macOS plays it
    // from the app).
    if let sound { content.userInfo = ["aps": ["sound": sound.apple]] }
    let request = UNNotificationRequest(identifier: "aglyn-test", content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 1, repeats: false))
    Task {
      let center = UNUserNotificationCenter.current()
      _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
      try? await center.add(request)
    }
  }

  // MARK: Reading and writing

  private func answerKey(_ scope: NotificationScope, _ key: String, _ types: Bool, _ channel: NotificationChannel) -> String {
    "\(scope)|\(types)|\(key)|\(channel.rawValue)"
  }

  private func pendingValue(_ key: String) -> Bool? {
    guard let entry = pending[key] else { return nil }
    return entry
  }

  private func start() {
    guard listener == nil, let uid = model.auth?.user?.uid, let reader = model.reader else { return }
    listener = reader.listenDocument(["users", uid]) { result in
      switch result {
      case .success(let document):
        profile = document
        loaded = true
        failed = false
        pending = [:]
        pendingSound = nil
        pendingSchedule = nil
      case .failure:
        failed = true
      }
    }
    // Every site the person holds, across workspaces: this page is not scoped to one.
    siteListener = reader.listen(FirestoreQuery(["users", uid, "hostMemberships"], limit: 100)) { result in
      if case .success(let docs) = result {
        sites = docs.map { (id: $0.id, name: $0.string("displayName") ?? $0.string("subdomain") ?? $0.id) }
      }
    }
  }

  private func write(_ key: String, _ value: Bool?, _ fields: [String: Any]) {
    guard let uid = model.auth?.user?.uid, let reader = model.reader else { return }
    pending[key] = .some(value)
    saveFailed = false
    Task {
      do {
        // Nested maps, never dotted paths: a type id has a dot of its own.
        try await reader.setDocument(["users", uid], fields, merge: true)
      } catch {
        pending[key] = nil
        saveFailed = true
      }
    }
  }
}
