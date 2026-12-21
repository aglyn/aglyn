// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynHardware
import AglynScreens
import AglynUI
import SwiftUI

/// "Aglyn POS": the register, on iPhone, iPad and Mac.
@main
struct AglynPOSApp: App {
  #if os(iOS)
    @UIApplicationDelegateAdaptor(PushAppDelegate.self) private var pushDelegate
  #elseif os(macOS)
    @NSApplicationDelegateAdaptor(PushAppDelegate.self) private var pushDelegate
  #endif
  @State private var model = AppModel(app: .pos)

  init() {
    AglynFonts.register()
    // This device's card reader (Tap to Pay on iPhone, Bluetooth readers), on iPhone and iPad only:
    // the register, the readers screen and any plugin's counter payment take cards through it.
    #if os(iOS) && canImport(StripeTerminal)
      DeviceCardReaders.shared = StripeTerminalCollector.shared
    #endif
    #if DEBUG && os(macOS)
      DebugSnapshot.scheduleIfAsked()
    #endif
  }

  var body: some Scene {
    WindowGroup {
      RootView { navigation in POSShell(navigation: navigation) }
        #if os(iOS) && canImport(StripeTerminal)
          .modifier(ReaderFollowsScope())
        #endif
        .environment(model)
        .environment(\.aglynStoreBilling, model.storeBilling)
    }
    .defaultSize(width: 1180, height: 780)
    .commands {
      CommandGroup(after: .toolbar) {
        Button("Refresh") { model.refresh() }.keyboardShortcut("r", modifiers: .command)
      }
      HelpCommands(model: model)
    }

    #if os(macOS)
      Settings {
        NavigationStack { SettingsView() }
          .frame(width: 460, height: 420)
          .environment(model)
          .environment(\.aglynStoreBilling, model.storeBilling)
          // The account's screens open inside this window (Close account among them), and read who is signed in.
          .environment(\.aglynScreenSession, model.screenSession)
          .tint(AglynColorTint.value)
      }
    #endif
  }
}

#if os(iOS) && canImport(StripeTerminal)
  /// The device reader belongs to the signed-in person and the store they sell for (AGL-4061). Reported from the root,
  /// which stays on screen through a sign-out, so signing out, Switch store and another account each let the reader
  /// go at once, rather than leave the previous store's connection (and its Tap to Pay "Ready") to the next one.
  private struct ReaderFollowsScope: ViewModifier {
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
      content.task(id: ReaderScope(uid: model.auth?.user?.uid, hostID: model.workspace?.site?.id)) {
        await StripeTerminalCollector.shared.follow(
          ReaderScope(uid: model.auth?.user?.uid, hostID: model.workspace?.site?.id))
      }
    }
  }
#endif
