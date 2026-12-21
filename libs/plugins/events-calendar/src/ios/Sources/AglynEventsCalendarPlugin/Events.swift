// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import AglynCore
import AglynPluginHost
import AglynSite
import AglynUI
import Observation
import SwiftUI

// A SITE'S EVENTS, as the Events page keeps them: `hosts/{hostId}/events`,
// the newest 200 by start; add or edit one with the page's own rule
// (`eventWrite`) and its own merge write, and delete one the way the page
// does (`deletedAt` with `status: deleted`, which the public listing reads).
// The Kotlin plugin's Events.kt is the same contract.

public let eventsScreen = "events-calendar.events"

/// The page's ceiling: the newest 200, plus a probe row that says there is more.
let eventCeiling = 200

func eventsPath(_ hostID: String) -> [String] { ["hosts", hostID, "events"] }

struct EventRow: Identifiable, Equatable {
  let id: String
  let title: String
  let startsAtMs: Int
  let endsAtMs: Int?
  let location: String
  let organizer: String
  let description: String
  let coverImage: String
  let coverImageAlt: String
  let status: String
  let deleted: Bool
  /// Only the device cache's copy yet: its editor holds Save until the server's is in (AGL-4047).
  var fromCache = false

  init(_ doc: FirestoreDocument) {
    id = doc.id
    fromCache = doc.fromCache
    title = doc.string("title") ?? ""
    startsAtMs = doc.int("startsAtMs") ?? 0
    endsAtMs = doc.int("endsAtMs")
    location = doc.string("location") ?? ""
    organizer = doc.string("organizer") ?? ""
    description = doc.string("description") ?? ""
    coverImage = doc.string("coverImage") ?? ""
    coverImageAlt = doc.string("coverImageAlt") ?? ""
    status = doc.string("status") ?? "draft"
    deleted = doc.data["deletedAt"] != nil && !(doc.data["deletedAt"] is NSNull)
  }

  var start: Date { Date(timeIntervalSince1970: TimeInterval(startsAtMs) / 1000) }
}

/// The page's list: the window minus the deleted, newest first; and whether the window was full.
func visibleEvents(_ docs: [FirestoreDocument]) -> (rows: [EventRow], full: Bool) {
  (docs.prefix(eventCeiling).map(EventRow.init).filter { !$0.deleted }.sorted { $0.startsAtMs > $1.startsAtMs }, docs.count > eventCeiling)
}

/// The editor as typed.
struct EventDraft: Equatable {
  var id: String?
  var title = ""
  var startsAt: Date?
  var endsAt: Date?
  var location = ""
  var organizer = ""
  var description = ""
  var coverImage = ""
  var coverImageAlt = ""
  var status: EventStatus = .draft

  init(id: String? = nil) { self.id = id }

  init(_ row: EventRow) {
    id = row.id
    title = row.title
    startsAt = row.startsAtMs > 0 ? row.start : nil
    endsAt = row.endsAtMs.map { Date(timeIntervalSince1970: TimeInterval($0) / 1000) }
    location = row.location
    organizer = row.organizer
    description = row.description
    coverImage = row.coverImage
    coverImageAlt = row.coverImageAlt
    status = row.status == "published" ? .published : .draft
  }

  var startsAtMs: Int { startsAt.map { Int($0.timeIntervalSince1970 * 1000) } ?? 0 }
}

/// The page's save: the shared rule's stored form as a merge, every field the
/// rule removes deleted (a merge would keep it), `updatedAt`, and `createdAt`
/// on a new event.
func eventMerge(_ draft: EventDraft) -> [String: Any]? {
  guard
    let write = eventWrite(
      EventWriteInput(
        coverImage: draft.coverImage, coverImageAlt: draft.coverImageAlt, description: draft.description,
        endsAtMs: draft.endsAt.map { Int($0.timeIntervalSince1970 * 1000) }, location: draft.location,
        organizer: draft.organizer, startsAtMs: draft.startsAtMs, status: draft.status, title: draft.title))
  else { return nil }
  let fields = write.fields
  var merge: [String: Any] = [
    "title": fields.title, "startsAtMs": fields.startsAtMs, "endsAtMs": fields.endsAtMs, "status": fields.status.rawValue,
    "updatedAt": FirestoreSentinel.serverTimestamp,
  ]
  if let value = fields.location { merge["location"] = value }
  if let value = fields.organizer { merge["organizer"] = value }
  if let value = fields.description { merge["description"] = value }
  if let value = fields.coverImage { merge["coverImage"] = value }
  if let value = fields.coverImageAlt { merge["coverImageAlt"] = value }
  for field in write.remove { merge[field.rawValue] = FirestoreSentinel.delete }
  if draft.id == nil { merge["createdAt"] = FirestoreSentinel.serverTimestamp }
  return merge
}

/// A new event's id, the length and alphabet of the console's resource ids.
func newEventID() -> String {
  let alphabet = Array("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
  return String((0..<20).map { _ in alphabet.randomElement()! })
}

@MainActor
@Observable
final class HostEvents {
  private(set) var rows: [EventRow]?
  private(set) var full = false
  private(set) var failed = false
  @ObservationIgnored private var listener: FirestoreListening?

  func start(_ reader: FirestoreReader, hostID: String?) {
    listener?.remove()
    guard let hostID else { return }
    listener = reader.listen(
      // Metadata changes too, so a row the server confirms stops reading as the cache's (AGL-4047).
      FirestoreQuery(
        eventsPath(hostID), order: [.init("startsAtMs", descending: true)], limit: eventCeiling + 1, includeMetadataChanges: true)
    ) { [weak self] result in
      switch result {
      case .success(let docs):
        let visible = visibleEvents(docs)
        self?.rows = visible.rows
        self?.full = visible.full
        self?.failed = false
      case .failure:
        self?.failed = true
        if self?.rows == nil { self?.rows = [] }
      }
    }
  }

  func stop() {
    listener?.remove()
    listener = nil
  }
}

/// The site's events, the picked one's editor beside the list on iPad and Mac.
struct EventsScreen: View {
  let context: NativePluginContext
  /// Opened from Create new (`new=1`): its create form comes up on arrival.
  var startNew = false
  @State private var startedNew = false
  @State private var events = HostEvents()
  @State private var selection: String?
  @State private var adding = false
  @State private var notice: (String, AglynTone)?
  @State private var deleting: EventRow?
  @State private var exporting: TransferExportRequest?
  @Environment(\.horizontalSizeClass) private var sizeClass

  private static let newID = "new"

  var body: some View {
    WideLayoutReader { wide in
      if wide {
        // The shared list and detail columns: the area's head in the list column, its crumbs over the detail.
        AglynListDetailColumns(listWidth: 360) {
          list(selectable: true)
        } detail: {
          detail
        }
      } else {
        list(selectable: false)
      }
    }
    .navigationTitle("Events")
    .aglynScreenTitle("Events")
    .aglynPrimaryAction(id: "add-event", "Add event", systemImage: "plus") {
      if sizeClass == .compact { adding = true } else { selection = Self.newID }
    }
    // The page's Import and Export, in its head: Import for "Manage data", Export for whoever reads the events.
    .aglynScreenToolbar(id: "events") {
      AglynSecondaryActions {
        if canImportEvents(context) {
          Button {
            context.navigate(coreDataImportScreen, eventsImportParams(hostID: context.hostID))
          } label: {
            Label("Import", systemImage: "square.and.arrow.down")
          }
          .accessibilityIdentifier("import-events")
        }
        Button {
          exporting = eventsExportRequest(hostID: context.hostID)
        } label: {
          Label("Export", systemImage: "square.and.arrow.up")
        }
        .accessibilityIdentifier("export-events")
      }
    }
    .sheet(item: $exporting) { request in
      TransferExportSheet(context: context, request: request) { done in
        exporting = nil
        if let done { notice = (done, .success) }
      }
    }
    .sheet(isPresented: $adding) { NavigationStack { editor(for: nil) } }
    .onAppear {
      guard startNew, !startedNew else { return }
      startedNew = true
      if sizeClass == .compact { adding = true } else { selection = Self.newID }
    }
    .task(id: context.hostID) { events.start(context.firestore, hostID: context.hostID) }
    .onDisappear { events.stop() }
    .confirmationDialog(
      "Delete this event?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      titleVisibility: .visible, presenting: deleting
    ) { row in
      Button("Delete", role: .destructive) {
        run("Event deleted.") {
          guard let hostID = context.hostID else { return }
          try await context.writer.merge(eventsPath(hostID) + [row.id], ["deletedAt": FirestoreSentinel.serverTimestamp, "status": "deleted"])
        }
        if selection == row.id { selection = nil }
      }
    } message: { row in
      Text("\"\(row.title)\" disappears from your site.")
    }
  }

  private func run(_ done: String, _ action: @escaping () async throws -> Void) {
    notice = nil
    Task {
      do {
        try await action()
        notice = (done, .success)
      } catch {
        notice = (error.localizedDescription, .error)
      }
    }
  }

  @ViewBuilder
  private func list(selectable: Bool) -> some View {
    VStack(spacing: 0) {
      if let (text, tone) = notice { AglynNotice(text, tone: tone) { notice = nil }.aglynContentEdges().padding(.vertical, AglynSpace.two) }
      if events.full { AglynNotice("Showing the newest \(eventCeiling) events.", tone: .info).aglynContentEdges() }
      if let rows = events.rows {
        if events.failed && rows.isEmpty {
          AglynEmptyState("Could not load this site's events", systemImage: "exclamationmark.triangle")
        } else if rows.isEmpty {
          AglynEmptyState(
            "No events yet", systemImage: "calendar",
            message: "Create events here, then drop an Event List element on any page; published events show with SEO event markup.")
        } else if selectable {
          List(rows) { row in EventListRow(row: row).aglynSelectableRow(row.id, selection: $selection) }
            .aglynSelectableListStyle()
            .aglynSelectionKeys(rows.map(\.id), selection: $selection)
            .accessibilityIdentifier("events-list")
        } else {
          List(rows) { row in
            AglynPushLink {
              editor(for: row)
            } label: {
              EventListRow(row: row)
            }
            .accessibilityIdentifier("event-\(row.id)")
          }
          .aglynListBackground()
          .accessibilityIdentifier("events-list")
        }
      } else {
        List { SkeletonRows(count: 4) }.aglynListBackground()
      }
    }
  }

  @ViewBuilder
  private var detail: some View {
    if selection == Self.newID {
      editor(for: nil)
    } else if let row = events.rows?.first(where: { $0.id == selection }) {
      editor(for: row).id(row.id)
    } else {
      AglynSelectionPlaceholder("No event selected", systemImage: "calendar")
    }
  }

  private func editor(for row: EventRow?) -> some View {
    EventEditor(
      context: context, initial: row.map(EventDraft.init) ?? EventDraft(), held: row?.fromCache == true,
      onDelete: row.map { row in { deleting = row } }
    ) { draft in
      guard let hostID = context.hostID, let merge = eventMerge(draft) else { return }
      let id = draft.id ?? newEventID()
      if draft.id == nil {
        adding = false
        selection = id
      }
      run("Event saved.") { try await context.writer.merge(eventsPath(hostID) + [id], merge) }
    }
  }
}

struct EventListRow: View {
  let row: EventRow

  var body: some View {
    AglynRow(
      row.title, subtitle: row.start.formatted(date: .abbreviated, time: .shortened) + (row.location.isEmpty ? "" : " · \(row.location)"),
      systemImage: "calendar"
    ) {
      StatusChip(row.status == "published" ? "Published" : "Draft", tone: row.status == "published" ? .success : .neutral)
    }
  }
}

struct EventEditor: View {
  @Environment(\.dismiss) private var dismiss
  let context: NativePluginContext
  let onDelete: (() -> Void)?
  let onSave: (EventDraft) -> Void
  /// The event as stored now; what was typed is laid over each newer copy (AGL-4047).
  let initial: EventDraft
  /// A stored event read only from the device cache: Save waits for the server's copy. A new one is never held.
  let held: Bool
  @State private var draft: EventDraft
  /// Save pressed while held, kept until the server's copy is in (AGL-4047).
  @State private var heldPress = AglynHeldPress()

  init(
    context: NativePluginContext, initial: EventDraft, held: Bool = false, onDelete: (() -> Void)?, onSave: @escaping (EventDraft) -> Void
  ) {
    self.context = context
    self.initial = initial
    self.held = held
    _draft = State(initialValue: initial)
    self.onDelete = onDelete
    self.onSave = onSave
  }

  private var values: ContractValues { .shared }

  private func save() {
    onSave(draft)
    if draft.id == nil { dismiss() }
  }

  var body: some View {
    let problem = eventWriteProblem(title: draft.title, startsAtMs: draft.startsAtMs)
    Form {
      if let refusal = heldPress.refusal {
        Section { AglynNotice(refusal, tone: .warning) }
      } else if held {
        Section { Text(seedCheckingText("event")).font(AglynFont.caption).foregroundStyle(.secondary) }
      }
      Section {
        Picker("Status", selection: $draft.status) {
          Text("Draft").tag(EventStatus.draft)
          Text("Published").tag(EventStatus.published)
        }
        .pickerStyle(.segmented)
        .accessibilityIdentifier("event-status")
        TextField("Title", text: Binding(get: { draft.title }, set: { draft.title = String($0.prefix(values.eventTitleMaxLength)) }))
          .accessibilityIdentifier("event-title")
        DatePicker(
          "Starts", selection: Binding(get: { draft.startsAt ?? Self.nextHour }, set: { draft.startsAt = $0 }))
          .accessibilityIdentifier("event-starts")
        Toggle("Has an end", isOn: Binding(get: { draft.endsAt != nil }, set: { draft.endsAt = $0 ? (draft.startsAt ?? Self.nextHour).addingTimeInterval(3600) : nil }))
        if draft.endsAt != nil {
          DatePicker("Ends", selection: Binding(get: { draft.endsAt ?? .now }, set: { draft.endsAt = $0 }))
            .accessibilityIdentifier("event-ends")
        }
      } footer: {
        Text("Without an end after the start, an event lasts an hour.")
      }
      Section {
        TextField("Location", text: Binding(get: { draft.location }, set: { draft.location = String($0.prefix(values.eventLocationMaxLength)) }))
          .accessibilityIdentifier("event-location")
        TextField("Organizer", text: Binding(get: { draft.organizer }, set: { draft.organizer = String($0.prefix(values.eventOrganizerMaxLength)) }))
          .accessibilityIdentifier("event-organizer")
        TextField(
          "Description", text: Binding(get: { draft.description }, set: { draft.description = String($0.prefix(values.eventDescriptionMaxLength)) }),
          axis: .vertical
        )
        .lineLimit(3...10)
        .accessibilityIdentifier("event-description")
      }
      Section("Cover") {
        // The cover is picked from the site's media library (or a link pasted), never a typed address field.
        MediaPickField(
          context: context, label: "Cover image", value: draft.coverImage,
          onPick: { chosen in draft.coverImage = chosen.item.url ?? chosen.item.cdnPath ?? "" },
          onClear: { draft.coverImage = "" }, onLink: { draft.coverImage = $0 }
        )
        .accessibilityIdentifier("event-cover")
        if !draft.coverImage.trimmingCharacters(in: .whitespaces).isEmpty {
          TextField(
            "Cover image description", text: Binding(get: { draft.coverImageAlt }, set: { draft.coverImageAlt = String($0.prefix(values.eventCoverAltMaxLength)) }),
            axis: .vertical
          )
          .accessibilityIdentifier("event-cover-alt")
        }
      }
      if let onDelete {
        Section { Button("Delete", role: .destructive, action: onDelete).accessibilityIdentifier("event-delete") }
      }
    }
    .formStyle(.aglynGrouped)
    .navigationTitle(draft.id == nil ? "New event" : draft.title.isEmpty ? "Event" : draft.title)
    .aglynScreenTitle(draft.id == nil ? "New event" : draft.title.isEmpty ? "Event" : draft.title)
    .onAppear { if draft.startsAt == nil { draft.startsAt = Self.nextHour } }
    // Beside the list on the Mac and iPad, Save sits in the head as a bordered button; the list keeps Add event.
    .aglynEditorActions(id: "event-save", save: "Save", enabled: problem == nil, busy: heldPress.waiting, primary: false) {
      if heldPress.pressed(checking: held) { save() }
    }
    .aglynHeldPress($heldPress, checking: held, refusal: seedUnconfirmedText("event")) {
      if eventWriteProblem(title: draft.title, startsAtMs: draft.startsAtMs) == nil { save() }
    }
    .accessibilityIdentifier("event-editor")
    .onChange(of: initial) { previous, next in
      draft = rebased(draft, previous: previous, next: next) {
        $0.field(\.title); $0.field(\.startsAt); $0.field(\.endsAt); $0.field(\.location); $0.field(\.organizer)
        $0.field(\.description); $0.field(\.coverImage); $0.field(\.coverImageAlt); $0.field(\.status)
      }
    }
  }

  static var nextHour: Date {
    let calendar = Calendar.current
    let hour = calendar.dateInterval(of: .hour, for: .now)?.start ?? .now
    return hour.addingTimeInterval(3600)
  }
}

/// The data transfer hub's import screen (core), which the page's Import opens.
let coreDataImportScreen = "core.settings.data.import"

/// The transfer resource the page's Import and Export name (`EVENTS_TRANSFER_RESOURCE`).
let eventsTransferResource = "events"

/// The import screen's parameters for this site's events, as the hub's Events Calendar row names its target.
func eventsImportParams(hostID: String?) -> NativeParams {
  var params: NativeParams = ["resource": eventsTransferResource]
  if let hostID { params["hostId"] = hostID }
  return params
}

/// The page's Export: every event of the site (`openExport(target)` names no filter), under the dialog's own title.
func eventsExportRequest(hostID: String?) -> TransferExportRequest {
  TransferExportRequest(
    resource: eventsTransferResource, title: "Export Events", hostID: hostID, scope: ["kind": "all"],
    fileStem: eventsTransferResource)
}

/// Who sees Import: "Manage data" on the site (or staff), as the console offers it only to whom the transfer route takes it from.
@MainActor
func canImportEvents(_ context: NativePluginContext) -> Bool {
  context.hostID != nil && (context.can("data.manage") || context.staff != nil)
}

/// Registers the ids `plugins.config.json` declares under the plugin's
/// `mobile.contributes`: the site's events, and the Events page opening
/// natively from a link. The Kotlin registrar is the same list.
@MainActor
public func registerEventsCalendarNative(_ r: NativePluginRegistrar) {
  r.screen(eventsScreen, title: "Events", requiresSite: true, icon: "calendar") { ctx, params in
    // Sold only as an add-on: a workspace without it reads the add-on's own sentence and View add-ons.
    AglynFeatureGate(context: ctx, feature: "eventCalendar", title: "Events") {
      EventsScreen(context: ctx, startNew: params["new"] == "1")
    }
  }
  r.quickAction("events-calendar.open", title: "Events", icon: "calendar", order: 320, screen: eventsScreen, requiresSite: true)
  // The console paths this plugin answers: the generated link table (`NATIVE_DEEP_LINKS`, its `NATIVE_NAV_LINKS`).
  r.declaredDeepLinks()
}
