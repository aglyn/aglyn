// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import SwiftUI

/// What a client build's intake says about the business (the console's `ClientBuildIntake`), as the `hostFirstRun` zone
/// hands it over: the page that hosts the zone never names the plugin that reads it, and the plugin never imports the page.
public struct HostFirstRunIntake: Equatable, Sendable {
  public var businessName: String
  public var whatTheyDo: String
  public var towns: String
  public var phone: String
  public var email: String
  public var hours: String
  public var ownerWords: String

  public init(
    businessName: String = "", whatTheyDo: String = "", towns: String = "", phone: String = "", email: String = "",
    hours: String = "", ownerWords: String = ""
  ) {
    self.businessName = businessName
    self.whatTheyDo = whatTheyDo
    self.towns = towns
    self.phone = phone
    self.email = email
    self.hours = hours
    self.ownerWords = ownerWords
  }
}

/// A site staff are building for a client (the console's `ConsoleClientBuildStart`): the intake that answers the
/// questions, where the started job goes, and whether the widget is on screen.
public struct HostFirstRunClientBuild {
  public let intake: HostFirstRunIntake
  /// The job the start began, by id: the build records it and follows it to the preview.
  public let onStarted: @MainActor (String) -> Void
  /// Whether the widget is on screen. `false` (the route did not admit the workspace) closes it, and the page says why.
  public let ready: @MainActor (Bool) -> Void

  public init(
    intake: HostFirstRunIntake, onStarted: @escaping @MainActor (String) -> Void, ready: @escaping @MainActor (Bool) -> Void
  ) {
    self.intake = intake
    self.onStarted = onStarted
    self.ready = ready
  }
}

/// What a page hands the widgets in its `hostFirstRun` zone (the console's `ConsoleHostFirstRunZoneProps`): the site, the
/// starter as the way past the widget, and how to close it. The native twin of the console's `PluginWidgetSlot` with
/// those props; today only Build for a client hosts it.
///
/// The console's shell leaves a widget out of a zone when the workspace lacks its plan feature or the reader its
/// permission, so a page knows before anything opens whether there is something to open. The apps' zones list every
/// registered widget, so the page first draws the zone closed (`open` false): each widget then draws nothing and only
/// answers `available`, from the same gates. Opened, it draws itself.
public struct HostFirstRunZone {
  /// The zone's name, the console's.
  public static let slot = "hostFirstRun"

  public let orgID: String
  public let orgSlug: String?
  public let hostID: String
  /// The site's address name (its subdomain), as the console's `host` prop.
  public let host: String?
  /// Closed: the widget answers `available` and draws nothing. Open: it draws itself.
  public let open: Bool
  /// Whether the widget may be offered here: its plan feature and the reader's permission, as the console's shell gates it.
  public let available: @MainActor (Bool) -> Void
  /// The starter site instead, in the style given (the zone's `startBlank`).
  public let startBlank: @MainActor (String?) -> Void
  /// Closes the widget without the starter (the zone's `leave`).
  public let leave: @MainActor () -> Void
  public let clientBuild: HostFirstRunClientBuild?

  public init(
    orgID: String, orgSlug: String?, hostID: String, host: String?, open: Bool,
    available: @escaping @MainActor (Bool) -> Void, startBlank: @escaping @MainActor (String?) -> Void,
    leave: @escaping @MainActor () -> Void, clientBuild: HostFirstRunClientBuild?
  ) {
    self.orgID = orgID
    self.orgSlug = orgSlug
    self.hostID = hostID
    self.host = host
    self.open = open
    self.available = available
    self.startBlank = startBlank
    self.leave = leave
    self.clientBuild = clientBuild
  }
}

extension EnvironmentValues {
  /// The `hostFirstRun` zone, while one of its widgets is drawn; nil anywhere else.
  @Entry public var hostFirstRunZone: HostFirstRunZone? = nil
}
