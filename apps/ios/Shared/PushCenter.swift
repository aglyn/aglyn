// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynPluginHost
import Observation
import SwiftUI
import UserNotifications

#if os(iOS)
  import UIKit
#elseif os(macOS)
  import AppKit
#endif

/// Push straight from APNs, for an install that registers (`AglynAppID.registersForPush`; Aglyn POS on iPhone and
/// iPad, for the Tap to Pay on iPhone launch push, AGL-4061): asks once after sign-in (Aglyn with the system's sheet;
/// Aglyn POS quietly, with Apple's provisional authorization and no sheet, and with the sheet at Tap to Pay on iPhone
/// set-up), registers with APNs,
/// keeps this install's row in `users/{uid}/devices` current, drops it on
/// sign-out, and turns a tapped push into a link the shell opens.
///
/// APNs hands out a token only to a build signed with the `aps-environment`
/// entitlement, which needs the team signing Zach is setting up; until then
/// registration fails quietly and nothing is written.
@MainActor
@Observable
final class PushCenter: NSObject {
  /// A tapped push's link, waiting for the window to open it.
  var pendingLink: String?
  /// The workspace and site the tapped push is about, followed before its link (AGL-3911).
  var pendingOrgID: String?
  /// The account the tapped push was sent to: another one signed in on this device is switched to first.
  var pendingUID: String?
  var pendingHostID: String?
  /// What the person answered when asked; nil until known.
  private(set) var authorization: UNAuthorizationStatus?

  @ObservationIgnored private let registration: PushDeviceRegistration
  @ObservationIgnored private var uid: String?
  @ObservationIgnored private var reader: FirestoreReader?
  @ObservationIgnored private var token: Data?
  @ObservationIgnored private let registers: Bool
  @ObservationIgnored private let asksAtSignIn: Bool
  @ObservationIgnored private let asksQuietlyAtSignIn: Bool
  #if os(macOS)
    @ObservationIgnored private let soundPlayer = AglynNotificationSoundPlayer()
  #endif

  init(app: AglynAppID) {
    registration = PushDeviceRegistration(app: app)
    #if os(macOS)
      registers = app.registersForPush(onMac: true)
      asksQuietlyAtSignIn = app.asksQuietlyAtSignIn(onMac: true)
    #else
      registers = app.registersForPush(onMac: false)
      asksQuietlyAtSignIn = app.asksQuietlyAtSignIn(onMac: false)
    #endif
    asksAtSignIn = app.asksPushPermissionAtSignIn
    super.init()
    UNUserNotificationCenter.current().delegate = self
  }

  /// Follows the signed-in person. No sheet is shown here (Aglyn POS's quiet ask shows none): a launch can restore a session that the sign-in screen then
  /// replaces, so the system's permission sheet waits for `askPermission`, once the signed-in shell is on screen. A
  /// device that already allows notifications registers with APNs at once, and a token APNs already handed out is
  /// written for the new person.
  func signedIn(uid: String?, reader: FirestoreReader?) {
    self.uid = uid
    self.reader = reader
    guard uid != nil, registers else { return }
    // Aglyn POS takes quiet (provisional) permission from someone never asked, with no sheet, so the Tap to Pay on
    // iPhone launch push reaches Notification Center before Tap to Pay on iPhone is set up (where the sheet still
    // asks for full permission); someone who already answered is left as they are. It registers whatever the answer:
    // a token needs no permission.
    if asksQuietlyAtSignIn {
      Task {
        await PushPermissionMoment.quietAtSignIn.ask()
        authorization = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        registerWithAPNs()
        if let token { await write(token) }
      }
      return
    }
    Task {
      let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
      authorization = status
      guard status == .authorized || status == .provisional else { return }
      registerWithAPNs()
      if let token { await write(token) }
    }
  }

  /// Asks for permission (the system asks only once) and registers with APNs: called by the signed-in shell, never
  /// from the signed-out screens.
  func askPermission(for uid: String?) {
    // The person's own id, not `self.uid`: the shell can appear before `signedIn` has run for them.
    guard uid != nil, registers, asksAtSignIn else { return }
    #if DEBUG
      // Screenshot and UI-test runs keep the system's permission sheet away.
      if UserDefaults.standard.bool(forKey: "AglynNoPushPrompt") { return }
    #endif
    Task {
      let center = UNUserNotificationCenter.current()
      let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
      authorization = await center.notificationSettings().authorizationStatus
      guard granted else { return }
      registerWithAPNs()
      if let token { await write(token) }
    }
  }

  private func registerWithAPNs() {
    #if os(iOS)
      UIApplication.shared.registerForRemoteNotifications()
    #elseif os(macOS)
      NSApplication.shared.registerForRemoteNotifications()
    #endif
  }

  /// Drops this install's row while the person can still write it.
  func signingOut() async {
    guard let uid, let reader else { return }
    await registration.unregister(uid: uid, reader: reader)
  }

  func didRegister(token: Data) {
    guard registers else { return }
    self.token = token
    Task { await write(token) }
  }

  func didFailToRegister(_ error: Error) {
    print("Aglyn: APNs registration did not complete: \(error.localizedDescription)")
  }

  private func write(_ token: Data) async {
    guard let uid, let reader else { return }
    do {
      try await registration.register(token: token, uid: uid, reader: reader)
    } catch {
      print("Aglyn: the push device row was not saved: \(error)")
    }
  }
}

extension PushCenter: UNUserNotificationCenterDelegate {
  // The completion-handler forms, each answered on the main queue. The `async` forms ran their body off the main actor,
  // so the system's completion handler was called from a background thread, and UIKit's snapshot after a tap asserts
  // on that: tapping a notification with the app in the background crashed it (SIGABRT in
  // `_updateSnapshotAndStateRestorationWithAction`).

  /// A push that arrives while the app is open still shows as a banner.
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    #if os(macOS)
      // macOS 26.6 refuses an app's own notification sound and plays its default chime instead (the tone check says the
      // file is not a system tone). While the app is in front it plays the picked sound itself, under a silent banner.
      let sound = AglynNotificationSounds.sound(inPayload: notification.request.content.userInfo)
    #endif
    DispatchQueue.main.async {
      #if os(macOS)
        if let sound {
          MainActor.assumeIsolated { self.soundPlayer.play(sound) }
          completionHandler([.banner, .list])
          return
        }
      #endif
      completionHandler([.banner, .sound, .list])
    }
  }

  /// A tapped push's link waits for the window to open it; a notification without one (Card not approved, posted by
  /// the register itself) just brings the app back where it was.
  nonisolated func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let data = MobilePushData(userInfo: response.notification.request.content.userInfo)
    DispatchQueue.main.async {
      MainActor.assumeIsolated { self.open(data) }
      completionHandler()
    }
  }

  /// Keeps a tapped push's link and what it is about for the window (the delegate's tap, on the main actor).
  func open(_ data: MobilePushData?) {
    guard let data, let link = data.link else { return }
    pendingOrgID = data.orgID
    pendingUID = data.uid
    pendingHostID = data.hostID
    pendingLink = link
  }
}

#if os(iOS)
  /// Hands APNs' answers to the app's `PushCenter`.
  final class PushAppDelegate: NSObject, UIApplicationDelegate {
    @MainActor static var push: PushCenter?

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
      MainActor.assumeIsolated { Self.push?.didRegister(token: deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
      MainActor.assumeIsolated { Self.push?.didFailToRegister(error) }
    }
  }
#elseif os(macOS)
  final class PushAppDelegate: NSObject, NSApplicationDelegate {
    @MainActor static var push: PushCenter?
    /// Whether the app's main windows are tabs of one group (Aglyn; Aglyn POS keeps one window).
    @MainActor static var windowTabs = false

    /// Aglyn's main windows are tabs of one group (AGL-3945); Aglyn POS keeps its windows apart, so a restored or
    /// extra register window never shows as a duplicate tab under the toolbar.
    func applicationWillFinishLaunching(_ notification: Notification) {
      MainActor.assumeIsolated { NSWindow.allowsAutomaticWindowTabbing = Self.windowTabs }
    }

    #if DEBUG
      /// A Debug build takes a universal link the way the system hands one over (a browsing-web user activity to the
      /// app's delegate) from `com.aglyn.debug.continueWebLink`, whose object is the link: an ad-hoc signed Debug build
      /// has no associated domain, so the system never sends it one, and a link clicked in another app reaches a
      /// signed build only as that activity (AGL-4059).
      func applicationDidFinishLaunching(_ notification: Notification) {
        DistributedNotificationCenter.default().addObserver(
          forName: Notification.Name("com.aglyn.debug.continueWebLink"), object: nil, queue: .main
        ) { note in
          guard let link = note.object as? String, let url = URL(string: link) else { return }
          MainActor.assumeIsolated {
            let activity = NSUserActivity(activityType: NSUserActivityTypeBrowsingWeb)
            activity.webpageURL = url
            let delegate = NSApp.delegate
            _ = delegate?.application?(NSApp, willContinueUserActivityWithType: NSUserActivityTypeBrowsingWeb)
            _ = delegate?.application?(NSApp, continue: activity, restorationHandler: { _ in })
          }
        }
      }
    #endif

    func application(_ application: NSApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
      MainActor.assumeIsolated { Self.push?.didRegister(token: deviceToken) }
    }

    func application(_ application: NSApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
      MainActor.assumeIsolated { Self.push?.didFailToRegister(error) }
    }
  }
#endif
