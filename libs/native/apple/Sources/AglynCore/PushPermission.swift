// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import Foundation

#if canImport(UserNotifications)
  import UserNotifications
#endif

/// The notification permission an install holds: `UNAuthorizationStatus`, kept apart from UserNotifications so the
/// decision below is tested on its own.
public enum PushPermissionStatus: Sendable, Equatable, CaseIterable {
  /// Never asked.
  case notDetermined
  case denied
  case authorized
  /// Apple's provisional authorization: pushes arrive quietly in Notification Center until the person keeps or turns
  /// them off there.
  case provisional
  /// An App Clip's temporary authorization.
  case ephemeral
}

/// What an install asks the system for.
public enum PushPermissionRequest: Sendable, Equatable {
  /// Provisional authorization (`.provisional` with alert, sound and badge): no sheet.
  case quiet
  /// The system's permission sheet (no `.provisional`).
  case full
}

/// When an install asks for notification permission (AGL-4061).
public enum PushPermissionMoment: Sendable, Equatable {
  /// Right after sign-in, without a sheet (`AglynAppID.asksQuietlyAtSignIn`).
  case quietAtSignIn
  /// A moment that asks with the sheet: Aglyn POS's Tap to Pay on iPhone set-up.
  case fullAsk

  /// What to request at this moment, given what the person holds; nil asks nothing.
  ///
  /// A quiet ask goes only to someone never asked: it never re-asks or downgrades a person who answered. A full ask
  /// goes to someone never asked, and to someone holding only provisional authorization, whom the sheet can still
  /// upgrade; someone who allowed or declined is left alone (the system would not show the sheet again anyway).
  public func request(for status: PushPermissionStatus) -> PushPermissionRequest? {
    switch (self, status) {
    case (.quietAtSignIn, .notDetermined): .quiet
    case (.fullAsk, .notDetermined), (.fullAsk, .provisional): .full
    default: nil
    }
  }
}

#if canImport(UserNotifications)
  extension PushPermissionStatus {
    public init(_ status: UNAuthorizationStatus) {
      switch status {
      case .notDetermined: self = .notDetermined
      case .denied: self = .denied
      case .authorized: self = .authorized
      case .provisional: self = .provisional
      #if os(iOS)
        case .ephemeral: self = .ephemeral
      #endif
      // A status a later system adds is treated as an answer, so nothing is asked over it.
      @unknown default: self = .denied
      }
    }
  }

  extension PushPermissionRequest {
    /// What the request asks the system for. The full ask keeps the options Aglyn POS has always asked with at Tap to
    /// Pay on iPhone set-up.
    public var options: UNAuthorizationOptions {
      switch self {
      case .quiet: [.alert, .sound, .badge, .provisional]
      case .full: [.alert, .sound]
      }
    }
  }

  extension PushPermissionMoment {
    /// Reads what the person holds, requests what this moment asks for (if anything) and answers what they hold after.
    @MainActor
    @discardableResult
    public func ask() async -> PushPermissionStatus {
      let center = UNUserNotificationCenter.current()
      let before = PushPermissionStatus(await center.notificationSettings().authorizationStatus)
      guard let request = request(for: before) else { return before }
      _ = try? await center.requestAuthorization(options: request.options)
      return PushPermissionStatus(await center.notificationSettings().authorizationStatus)
    }
  }
#endif
