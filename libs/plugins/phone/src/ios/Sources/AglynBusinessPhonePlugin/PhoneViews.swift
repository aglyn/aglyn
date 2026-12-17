// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import AglynUI
import SwiftUI

func problemText(_ error: Error) -> String {
  (error as? LocalizedError)?.errorDescription ?? "Something went wrong. Try again."
}

/// The console's four sections, in its order (plugin.ts `orgNavItems[0].sections`).
enum PhoneSection: String, CaseIterable, Identifiable, Hashable {
  case inbox, calls, setup, settings
  var id: String { rawValue }
  var screen: String { "business-phone.\(rawValue)" }
  var label: String { rawValue.capitalized }
  var symbol: String {
    switch self {
    case .inbox: "tray"
    case .calls: "phone"
    case .setup: "wrench.and.screwdriver"
    case .settings: "gearshape"
    }
  }
}

/// What the hub hands every section: the workspace's routes, its status as last read, and a way to read it again.
struct PhoneSectionContext {
  let context: NativePluginContext
  let api: PhoneAPI
  let status: PhoneStatus
  let reload: () async -> Void
  let open: (PhoneSection) -> Void

  /// The site the business number answers for, from the workspace's sites.
  func site(_ hostID: String?) -> NativeSiteRef? { context.sites.first { $0.id == hostID } }

  /// `{siteLink}`: the number's site's home as this console reaches it (`siteLiveUrlForSlug(site, '/')`).
  func siteLink(_ site: NativeSiteRef?) -> String? {
    guard let site else { return nil }
    return SiteLiveURL.forSlug(
      subdomain: site.subdomain, cname: nil, slug: "/", consoleHostname: SiteLiveURL.consoleHostname(context.api.origin))
  }
}

/// The status the hub reads once (`PhoneConsolePage`): loading, refused, or ready.
@MainActor
@Observable
final class PhoneStatusModel {
  private(set) var status: PhoneStatus?
  private(set) var refusal: PhoneRouteError?

  func load(_ api: PhoneAPI) async {
    do {
      status = try await api.status()
      refusal = nil
    } catch {
      refusal = phoneRouteError(error)
    }
  }
}

/// The Phone hub: Inbox, Calls, Setup and Settings, as the console's page draws them. The shell has already answered
/// the release flag and `phone.use`; this screen reads the workspace's status once and hands it to the section, and
/// shows the add-on notice when the route answers that the workspace does not hold Phone.
struct PhoneHubScreen: View {
  let context: NativePluginContext
  @State var section: PhoneSection
  var initialThread: String?
  @State private var model = PhoneStatusModel()
  @Environment(\.aglynStoreBilling) private var billing

  var body: some View {
    Group {
      if let orgID = context.orgID {
        let api = PhoneAPI(api: context.api, orgID: orgID)
        AglynSectionHub(PhoneSection.allCases, selection: $section, label: \.label, systemImage: \.symbol) {
          if let refusal = model.refusal {
            refused(refusal)
          } else if let status = model.status {
            let shared = PhoneSectionContext(
              context: context, api: api, status: status, reload: { await model.load(api) }, open: { section = $0 })
            switch section {
            case .inbox: PhoneInboxSection(shared: shared, initial: initialThread)
            case .calls: PhoneCallsSection(shared: shared)
            case .setup: PhoneSetupSection(shared: shared)
            case .settings: PhoneSettingsSection(shared: shared)
            }
          } else {
            List { SkeletonRows(count: 6) }.aglynListBackground()
          }
        }
        .background(AglynGround())
        .task(id: orgID) { await model.load(api) }
      }
    }
    .navigationTitle("Phone")
    .aglynScreenTitle("Phone")
  }

  @ViewBuilder
  private func refused(_ refusal: PhoneRouteError) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: AglynSpace.two) {
        if refusal.reason == "entitlement" {
          AglynNotice(
            "Phone is a $15 a month add-on: a business number with texts and calls, answered by your team. Add it on Billing.",
            tone: .info)
          if billing.buying {
            Button("Open Billing") { context.openLink("/\(context.orgSlug ?? "")/billing#addons") }
              .buttonStyle(.aglynSecondary)
              .accessibilityIdentifier("phone-open-billing")
          } else {
            AglynStoreBillingLine()
          }
        } else {
          AglynNotice(refusal.message, tone: .error)
        }
      }
      .aglynContentEdges()
      .padding(.vertical, AglynSpace.two)
    }
  }
}

/// A notice that a section needs the business number first, with Set up (the console's info alert).
struct PhoneNeedsNumber: View {
  let message: String
  let open: () -> Void

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: AglynSpace.one) {
        AglynNotice(message, tone: .info)
        Button("Set up", action: open).buttonStyle(.aglynSecondary).accessibilityIdentifier("phone-set-up")
      }
      .aglynContentEdges()
      .padding(.vertical, AglynSpace.two)
    }
  }
}

// MARK: Inbox

/// How often an open inbox asks for new texts (the console's `POLL_MS`).
let phonePollSeconds: UInt64 = 15

/// The Inbox: every conversation with the business number, the open one beside it on a wide screen, and the composer
/// with saved replies under it. Refreshes itself while open.
struct PhoneInboxSection: View {
  let shared: PhoneSectionContext
  var initial: String?
  @State private var threads: [PhoneThread]?
  @State private var archived = false
  @State private var selection: String?
  @State private var composing = false
  @State private var notice: (String, AglynTone)?

  var body: some View {
    if let number = shared.status.number {
      WideLayoutReader { wide in
        if wide {
          AglynListDetailColumns(listWidth: 340) {
            pane(number: number, selectable: true)
          } detail: {
            if let selection {
              PhoneConversationView(shared: shared, threadID: selection) {
                self.selection = nil
                await loadThreads()
              } onChanged: {
                await loadThreads()
              }
              .id(selection)
            } else {
              AglynSelectionPlaceholder("Pick a conversation to read it and reply.", systemImage: "bubble.left.and.bubble.right")
            }
          }
        } else {
          pane(number: number, selectable: false)
        }
      }
      .aglynScreenToolbar(id: "phone-inbox") {
        Button(archived ? "Inbox" : "Archived") { archived.toggle() }.accessibilityIdentifier("phone-archived")
      }
      .aglynPrimaryAction(id: "phone-new-text", "New text", systemImage: "square.and.pencil") { composing = true }
      .task(id: archived) {
        if selection == nil { selection = initial }
        threads = nil
        while !Task.isCancelled {
          await loadThreads()
          try? await Task.sleep(nanoseconds: phonePollSeconds * 1_000_000_000)
        }
      }
      .sheet(isPresented: $composing) {
        PhoneNewTextSheet { to, body in
          let threadID = try await shared.api.send(to: to, numberID: number.id, body: body)
          await loadThreads()
          if let threadID { selection = threadID }
        }
      }
    } else {
      PhoneNeedsNumber(message: "Choose your business number on Setup, and the texts it receives will show here.") { shared.open(.setup) }
    }
  }

  private func loadThreads() async {
    do {
      threads = try await shared.api.threads(archived: archived)
    } catch {
      notice = (problemText(error), .error)
      if threads == nil { threads = [] }
    }
  }

  @ViewBuilder
  private func pane(number: PhoneNumber, selectable: Bool) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil }.aglynContentEdges().padding(.top, AglynSpace.one) }
      if shared.status.complianceStatus != "approved" {
        AglynNotice(
          "US carriers block texts from a number that is not registered. Register \(formatPhoneForDisplay(number.e164)) for texting on Setup; calls work in the meantime.",
          tone: .warning
        )
        .aglynContentEdges()
        .padding(.vertical, AglynSpace.one)
      }
      VStack(alignment: .leading, spacing: 2) {
        Text("Conversations").font(AglynFont.headline)
        Text(formatPhoneForDisplay(number.e164)).font(AglynFont.caption).foregroundStyle(.secondary)
      }
      .aglynContentEdges()
      .padding(.vertical, AglynSpace.one)
      if let threads {
        if threads.isEmpty {
          Text(archived ? "No archived conversations." : "No texts yet. When a customer texts your number, it shows here.")
            .font(AglynFont.subheadline).foregroundStyle(.secondary)
            .aglynContentEdges()
            .padding(.vertical, AglynSpace.two)
          Spacer(minLength: 0)
        } else {
          List {
            ForEach(threads) { thread in
              if selectable {
                PhoneThreadRow(thread: thread).aglynSelectableRow(thread.id, selection: $selection)
              } else {
                AglynPushLink {
                  PhoneConversationView(shared: shared, threadID: thread.id) {
                    await loadThreads()
                  } onChanged: {
                    await loadThreads()
                  }
                } label: {
                  PhoneThreadRow(thread: thread)
                }
              }
            }
          }
          .aglynSelectableListStyle()
          .accessibilityIdentifier("phone-conversations")
        }
      } else {
        List { SkeletonRows(count: 6) }.aglynListBackground()
      }
    }
  }
}

/// One conversation in the list: the name or number, the time, the last text ("You: " when the team sent it), and how
/// many are unread; the name reads heavier while any are.
struct PhoneThreadRow: View {
  let thread: PhoneThread

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: AglynSpace.one) {
        Text(thread.title).font(AglynFont.subheadline).fontWeight(thread.unread > 0 ? .bold : .medium).lineLimit(1)
        Spacer(minLength: AglynSpace.one)
        Text(formatPhoneTime(thread.lastMessageAtMs)).font(AglynFont.caption).foregroundStyle(.secondary).lineLimit(1)
      }
      HStack(spacing: AglynSpace.one) {
        Text((thread.lastDirection == "outbound" ? "You: " : "") + thread.lastMessagePreview)
          .font(AglynFont.caption).foregroundStyle(.secondary).lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .leading)
        if thread.unread > 0 {
          Text("\(thread.unread)")
            .font(AglynFont.caption).foregroundStyle(AglynColor.accent(\.contrastText))
            .padding(.horizontal, 6).padding(.vertical, 1)
            .background(Capsule().fill(AglynColor.primary))
            .accessibilityLabel("\(thread.unread) unread")
        }
      }
    }
    .padding(.vertical, 2)
    .accessibilityIdentifier("phone-thread-\(thread.id)")
  }
}

/// One conversation: its texts and calls in time order, Archive or Move to inbox, and the composer with saved replies.
/// Refreshes itself while open, as the console's does.
struct PhoneConversationView: View {
  let shared: PhoneSectionContext
  let threadID: String
  let onArchived: () async -> Void
  let onChanged: () async -> Void
  @State private var conversation: PhoneConversation?
  @State private var failure: String?
  @State private var draft = ""
  @State private var sending = false
  @State private var notice: (String, AglynTone)?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    Group {
      if let conversation {
        content(conversation)
      } else if let failure {
        AglynEmptyState("Could not load this conversation", systemImage: "exclamationmark.bubble", message: failure)
      } else {
        List { SkeletonRows(count: 5) }.aglynListBackground()
      }
    }
    .task(id: threadID) {
      while !Task.isCancelled {
        await load()
        try? await Task.sleep(nanoseconds: phonePollSeconds * 1_000_000_000)
      }
    }
  }

  private func load() async {
    do {
      conversation = try await shared.api.thread(threadID)
      failure = nil
    } catch {
      if conversation == nil { failure = problemText(error) } else { notice = (problemText(error), .error) }
    }
  }

  @ViewBuilder
  private func content(_ conversation: PhoneConversation) -> some View {
    let thread = conversation.thread
    VStack(spacing: 0) {
      ScrollViewReader { reader in
        ScrollView {
          VStack(alignment: .leading, spacing: AglynSpace.one) {
            if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil } }
            if thread.contactName != nil {
              Text(formatPhoneForDisplay(thread.theirs)).font(AglynFont.caption).foregroundStyle(.secondary)
            }
            ForEach(conversation.timeline) { entry in
              switch entry {
              case .message(let message): PhoneBubble(message: message)
              case .call(let call):
                Text("\(describeCallForTimeline(call)) · \(formatPhoneTime(call.startedAtMs))")
                  .font(AglynFont.caption)
                  .padding(.horizontal, AglynSpace.one).padding(.vertical, 3)
                  .overlay(Capsule().strokeBorder(.secondary.opacity(0.5)))
                  .frame(maxWidth: .infinity)
                  .accessibilityIdentifier("phone-call-\(call.id)")
              }
            }
            Color.clear.frame(height: 1).id("end")
          }
          .aglynContentEdges()
          .padding(.vertical, AglynSpace.two)
        }
        .onChange(of: conversation.timeline.count, initial: true) { _, _ in reader.scrollTo("end", anchor: .bottom) }
      }
      Divider()
      composer(thread)
        .aglynContentEdges()
        .padding(.vertical, AglynSpace.oneAndHalf)
    }
    .navigationTitle(thread.title)
    .aglynScreenTitle(thread.title)
    .aglynScreenToolbar(id: "phone-conversation") {
      Button(thread.archived ? "Move to inbox" : "Archive") {
        Task {
          do {
            try await shared.api.archiveThread(thread.id, archived: !thread.archived)
            await onArchived()
            dismiss()
          } catch {
            notice = (problemText(error), .error)
          }
        }
      }
      .accessibilityIdentifier("phone-archive")
    }
  }

  @ViewBuilder
  private func composer(_ thread: PhoneThread) -> some View {
    if thread.optedOut {
      AglynNotice("This person texted STOP. You can text them again after they text START.", tone: .info)
    } else {
      let templates = shared.status.settings.templates
      let site = shared.site(shared.status.number?.hostID)
      VStack(alignment: .leading, spacing: AglynSpace.one) {
        TextField("Message", text: $draft, axis: .vertical)
          .lineLimit(2...8)
          .textFieldStyle(.roundedBorder)
          .onChange(of: draft) { _, value in if value.count > phoneMaxBodyChars { draft = String(value.prefix(phoneMaxBodyChars)) } }
          .accessibilityIdentifier("phone-message")
        HStack {
          Menu("Saved replies") {
            ForEach(templates) { template in
              Button(template.label) {
                let filled = fillPhoneTemplate(template.body, siteLink: shared.siteLink(site), businessName: site?.name)
                draft = [draft.trimmingCharacters(in: .whitespacesAndNewlines), filled].filter { !$0.isEmpty }.joined(separator: " ")
              }
            }
          }
          .disabled(templates.isEmpty)
          .accessibilityIdentifier("phone-saved-replies")
          Spacer()
          Button("Send") { Task { await send(thread) } }
            .buttonStyle(.aglynProminent)
            .disabled(sending || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .keyboardShortcut(.return, modifiers: .command)
            .accessibilityIdentifier("phone-send")
        }
      }
    }
  }

  private func send(_ thread: PhoneThread) async {
    guard !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
    sending = true
    defer { sending = false }
    do {
      try await shared.api.send(threadID: thread.id, body: draft)
      draft = ""
      await load()
      await onChanged()
    } catch {
      notice = (problemText(error), .error)
    }
  }
}

/// One text: the team's on the right in the primary fill, the customer's on the left, its pictures as links, and the
/// time (with who sent it and how it went, for the team's).
struct PhoneBubble: View {
  let message: PhoneMessage

  var body: some View {
    let outbound = message.direction == "outbound"
    HStack {
      if outbound { Spacer(minLength: 48) }
      VStack(alignment: .leading, spacing: 4) {
        Text(message.body).font(AglynFont.subheadline).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
        ForEach(Array(message.mediaURLs.enumerated()), id: \.offset) { index, link in
          if let url = URL(string: link) {
            Link("Picture \(index + 1)", destination: url).font(AglynFont.caption).foregroundStyle(.primary).underline()
          }
        }
        Text(message.line).font(AglynFont.caption).opacity(0.8)
      }
      .foregroundStyle(outbound ? AglynColor.accent(\.contrastText) : Color.primary)
      .padding(.horizontal, AglynSpace.oneAndHalf)
      .padding(.vertical, AglynSpace.one)
      .background(RoundedRectangle(cornerRadius: 8).fill(outbound ? AglynColor.primary : Color.secondary.opacity(0.12)))
      if !outbound { Spacer(minLength: 48) }
    }
    .accessibilityIdentifier("phone-message-\(message.id)")
  }
}

/// New text: To and Message, then Send, which opens the conversation it starts.
struct PhoneNewTextSheet: View {
  let send: (String, String) async throws -> Void
  @State private var to = ""
  @State private var message = ""

  var body: some View {
    AglynFormSheet(
      "New text", confirm: "Send", working: "Send",
      canConfirm: !to.trimmingCharacters(in: .whitespaces).isEmpty && !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
      save: { try await send(to, message) }
    ) {
      Section {
        TextField("To", text: $to, prompt: Text("(830) 555-0142")).aglynFieldLabel("To", value: to, prompt: "(830) 555-0142")
          #if os(iOS)
            .keyboardType(.phonePad)
          #endif
          .accessibilityIdentifier("phone-new-to")
        TextField("Message", text: $message, axis: .vertical).aglynFieldLabel("Message", value: message)
          .lineLimit(3...10)
          .onChange(of: message) { _, value in if value.count > phoneMaxBodyChars { message = String(value.prefix(phoneMaxBodyChars)) } }
          .accessibilityIdentifier("phone-new-message")
      }
    }
  }
}

/// A conversation opened on its own (`business-phone.conversation`, the `thread` param): the hub's status read first,
/// for the saved replies and the number's site.
struct PhoneConversationScreen: View {
  let context: NativePluginContext
  let threadID: String
  @State private var model = PhoneStatusModel()

  var body: some View {
    Group {
      if let orgID = context.orgID {
        let api = PhoneAPI(api: context.api, orgID: orgID)
        Group {
          if let refusal = model.refusal {
            AglynEmptyState("Could not load this conversation", systemImage: "exclamationmark.bubble", message: refusal.message)
          } else if let status = model.status {
            PhoneConversationView(
              shared: PhoneSectionContext(
                context: context, api: api, status: status, reload: { await model.load(api) },
                open: { context.navigate($0.screen) }),
              threadID: threadID, onArchived: {}, onChanged: {})
          } else {
            List { SkeletonRows(count: 5) }.aglynListBackground()
          }
        }
        .task(id: orgID) { await model.load(api) }
      }
    }
    .background(AglynGround())
  }
}

// MARK: Calls

/// Calls: every call to and from the business number, newest first, with each voicemail's transcript, and Call, which
/// rings the member's own cell and connects them to the customer from the business number.
struct PhoneCallsSection: View {
  let shared: PhoneSectionContext
  @State private var calls: [PhoneCall]?
  @State private var dialing = false
  @State private var notice: (String, AglynTone)?

  var body: some View {
    if let number = shared.status.number {
      VStack(alignment: .leading, spacing: 0) {
        if let notice { AglynNotice(notice.0, tone: notice.1) { self.notice = nil }.aglynContentEdges().padding(.top, AglynSpace.one) }
        VStack(alignment: .leading, spacing: 2) {
          Text("Calls").font(AglynFont.headline)
          Text(formatPhoneForDisplay(number.e164)).font(AglynFont.caption).foregroundStyle(.secondary)
        }
        .aglynContentEdges()
        .padding(.vertical, AglynSpace.one)
        if let calls {
          if calls.isEmpty {
            Text("No calls yet.").font(AglynFont.subheadline).foregroundStyle(.secondary)
              .aglynContentEdges().padding(.vertical, AglynSpace.two)
            Spacer(minLength: 0)
          } else {
            List(calls) { call in
              PhoneCallRow(call: call)
            }
            .aglynListBackground()
            .accessibilityIdentifier("phone-calls")
          }
        } else {
          List { SkeletonRows(count: 6) }.aglynListBackground()
        }
      }
      .aglynPrimaryAction(id: "phone-call", "Call", systemImage: "phone") { dialing = true }
      .task { await load() }
      .refreshable { await load() }
      .sheet(isPresented: $dialing) {
        PhoneCallSheet(initialCell: shared.status.myCell ?? "") { to, cell in
          try await shared.api.placeCall(to: to, memberCell: cell, numberID: number.id)
          notice = ("Your phone is ringing. Answer it to be connected.", .success)
          await load()
        }
      }
    } else {
      PhoneNeedsNumber(message: "Choose your business number on Setup, and its calls will show here.") { shared.open(.setup) }
    }
  }

  private func load() async {
    do {
      calls = try await shared.api.calls()
    } catch {
      notice = (problemText(error), .error)
      if calls == nil { calls = [] }
    }
  }
}

/// One call, as the console's table reads it: When, Who (the number under a matched name), What happened (and the
/// voicemail under it).
struct PhoneCallRow: View {
  let call: PhoneCall

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: AglynSpace.oneAndHalf) {
      VStack(alignment: .leading, spacing: 2) {
        Text(call.contactName ?? formatPhoneForDisplay(call.theirs)).font(AglynFont.subheadline)
        if call.contactName != nil {
          Text(formatPhoneForDisplay(call.theirs)).font(AglynFont.caption).foregroundStyle(.secondary)
        }
        Text(call.whatHappened).font(AglynFont.subheadline)
        if let line = call.voicemailLine {
          Text(line).font(AglynFont.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
      }
      Spacer(minLength: AglynSpace.one)
      Text(formatPhoneTime(call.startedAtMs)).font(AglynFont.caption).foregroundStyle(.secondary).lineLimit(1)
    }
    .padding(.vertical, 2)
    .accessibilityIdentifier("phone-call-\(call.id)")
  }
}

/// Call from your business number: the number to call and the member's own cell, which rings first.
struct PhoneCallSheet: View {
  let call: (String, String) async throws -> Void
  @State private var to = ""
  @State private var cell: String

  init(initialCell: String, call: @escaping (String, String) async throws -> Void) {
    self.call = call
    _cell = State(initialValue: initialCell)
  }

  var body: some View {
    AglynFormSheet(
      "Call from your business number", confirm: "Call", working: "Call",
      canConfirm: !to.trimmingCharacters(in: .whitespaces).isEmpty && !cell.trimmingCharacters(in: .whitespaces).isEmpty,
      save: { try await call(to, cell) }
    ) {
      Section {
        TextField("Number to call", text: $to).aglynFieldLabel("Number to call", value: to).accessibilityIdentifier("phone-call-to")
        TextField("Your cell", text: $cell).aglynFieldLabel("Your cell", value: cell).accessibilityIdentifier("phone-call-cell")
      } footer: {
        Text("Phone rings your cell first. When you answer, it calls the customer, and they see your business number.")
      }
    }
  }
}
