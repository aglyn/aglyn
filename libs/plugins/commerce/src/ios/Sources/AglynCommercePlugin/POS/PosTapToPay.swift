// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynCore
import AglynHardware
import AglynPluginHost
import AglynUI
import Foundation
import SwiftUI

#if canImport(UIKit)
  import UIKit
#endif
#if canImport(UserNotifications)
  import UserNotifications
#endif

/*
 * TAP TO PAY ON IPHONE AT THE REGISTER, as Apple's review asks for it
 * (requirements 1.5, 3.7, 4.2, 5.1 to 5.3, 5.7, 5.12). The rules are
 * AglynHardware's `TapToPay.swift`; this file wires them to the register:
 *
 * - The reader gets ready on its own as soon as the app has a signed-in person
 *   and a store (the register is the first screen then, so its `start` begins
 *   the warm-up before anything else loads), and again whenever the app comes
 *   back to the front (`warmUpReader`). Neither asks for a permission or shows
 *   Apple's terms.
 * - Whether Apple's terms are accepted is asked of Apple, through the SDK, at
 *   every press and every warm-up; an earlier answer only shapes what a screen
 *   shows (Apple 1.6).
 * - Once the card is read the card step shows the payment processing, and a
 *   payment that timed out is told as its own outcome (Apple 5.8, 5.9).
 * - Checkout pins one "Tap to Pay on iPhone" button at its top on an iPhone,
 *   never greyed out. A press takes the card when the reader is ready,
 *   connects it first when it is not, waits out a setup already under way
 *   with its progress, or says why not (iOS too old; Apple's terms not yet
 *   accepted for this store: who can turn it on; the store refused by Apple or
 *   Stripe: "contact support").
 * - Apple's terms are accepted by each store, since its cards are charged on
 *   its own Stripe account: by whoever may turn the store's payment methods on
 *   and off (`tapToPayTermsPermission`, its owner and admins), or Aglyn staff.
 * - Apple's merchant education opens right after Apple's terms are accepted.
 * - A card not approved while the app was not on screen is notified: the app keeps running in the background for the
 *   length of a card payment (`PosBackgroundHold`), so the decline is handled while it is away.
 */

extension RegisterModel {
  /// The pinned "Tap to Pay on iPhone" button: on a device whose own reader can take Tap to Pay (an iPhone).
  var offersTapToPay: Bool { collector?.kinds.contains(.tapToPay) == true }

  /// A sale under way: something in the basket, or checkout open. The Tap to Pay on iPhone announcement never
  /// interrupts one.
  var saleInProgress: Bool { !cart.isEmpty || checkout != nil }

  /// Whether this device's connected reader is Tap to Pay on iPhone.
  var deviceIsTapToPay: Bool {
    if case .connected(_, .tapToPay, _) = collector?.state { return true }
    return false
  }

  /// What a press of the button does right now. Never decided by what the SDK answered last time (Apple 1.6): a press
  /// that is not ready connects, and the SDK asks Apple again.
  var tapToPayPressNow: TapToPayPress {
    guard let collector else { return .explain(.failed("This device cannot take Tap to Pay on iPhone.")) }
    return tapToPayPress(
      osMajor: ProcessInfo.processInfo.operatingSystemVersion.majorVersion, state: collector.state,
      progress: readerIsConnecting ? collector.deviceReaders?.update?.progress : nil)
  }

  private var readerIsConnecting: Bool {
    if case .connecting = collector?.state { return true }
    return false
  }

  /// Gets the reader ready without asking for anything (Apple 1.5): as soon as the register has a store (`start`), and
  /// whenever the app comes back to the front. A reader already connected, or connecting, is left alone.
  func warmUpReader() async {
    guard let controls = collector?.deviceReaders, collector?.state.isConnected == false, !readerIsConnecting else { return }
    await controls.warmUp(hostID: hostID, sessions: terminal)
  }

  /// Whether this person may accept Apple's terms on this device (`NativePluginContext.mayAcceptTapToPayTerms`).
  func permitTapToPayTerms(_ permitted: Bool) {
    collector?.deviceReaders?.permitTapToPayTerms(permitted)
  }

  /// Gets Tap to Pay on iPhone ready for a press: nil once it is, else why not. A setup already under way is waited
  /// out (up to two minutes); a reader not yet connected is connected.
  func readyTapToPay() async -> TapToPayNotice? {
    guard let collector else { return .failed("This device cannot take Tap to Pay on iPhone.") }
    let tooLong = TapToPayNotice.failed("Tap to Pay on iPhone could not get ready. Keep the app open and try again.")
    for _ in 0..<600 {
      if Task.isCancelled { return tooLong }
      switch tapToPayPressNow {
      case .collect:
        return nil
      case .explain(.preparing):
        try? await Task.sleep(for: .milliseconds(200))
      case .explain(let notice):
        return notice
      case .connect:
        _ = await collector.connect(hostID: hostID, kind: .tapToPay, sessions: terminal)
        if deviceIsTapToPay { return nil }
        return collector.deviceReaders?.tapToPayNotice ?? tooLong
      }
    }
    return tooLong
  }
}

/// The permission that lets a person accept Apple's Tap to Pay on iPhone terms for a store: turning the store's payment
/// methods on and off, which its owner and admins hold (and which the console's payment methods route asks).
let tapToPayTermsPermission = "commerce.paymentMethods"

extension NativePluginContext {
  /// Whether the signed-in person may accept Apple's Tap to Pay on iPhone terms for this context's store: its owner and
  /// admins (`tapToPayTermsPermission`), and Aglyn staff. Read live, so a verdict that arrives late still counts.
  @MainActor var mayAcceptTapToPayTerms: Bool {
    tapToPayTermsPermitted(isStaff: staff != nil, mayManagePaymentMethods: can(tapToPayTermsPermission))
  }
}

/// Posts a local notification for a card not approved while the app was not on screen (Apple 5.12). The permission
/// is asked for when Tap to Pay on iPhone is set up, well before a sale.
@MainActor
enum PosCardNotifier {
  static func notifyIfAway(_ note: CardNotApprovedNotification) {
    #if os(iOS) && canImport(UserNotifications)
      guard UIApplication.shared.applicationState != .active else { return }
      let content = UNMutableNotificationContent()
      content.title = note.title
      content.body = note.body
      content.sound = .default
      let request = UNNotificationRequest(identifier: "pos-card-not-approved-\(UUID().uuidString)", content: content, trigger: nil)
      UNUserNotificationCenter.current().add(request)
    #endif
  }

  /// Asks whether the app may tell the cashier about such a card: when a person sets up Tap to Pay on iPhone, and
  /// before a Tap to Pay card is taken, since the warm-up (which asks nothing) and a press can get the reader ready
  /// without the set-up. The system's sheet, also for someone holding only the quiet (provisional) permission taken
  /// at sign-in (AGL-4061).
  static func askPermission() async { await ask() }

  /// The system's prompt. A seam for tests.
  static var ask: @MainActor () async -> Void = {
    #if canImport(UserNotifications)
      #if DEBUG
        if UserDefaults.standard.bool(forKey: "AglynNoPushPrompt") { return }
      #endif
      await PushPermissionMoment.fullAsk.ask()
    #endif
  }
}

/// Keeps the app running in the background for the length of one card payment (Apple 5.12). A cashier who leaves the
/// app right after the tap would otherwise have it suspended before the processor answers, and a decline would only be
/// handled once the app is back in front, too late to be notified. Ended once: when the payment's outcome has been
/// handled, or when the system's time runs out first.
@MainActor
final class PosBackgroundHold {
  private let endTask: (Int) -> Void
  private var task: Int?

  /// `begin` starts the system's task and answers its id, nil when none could be started; `end` ends it.
  init(
    _ name: String, begin: (String, @escaping @MainActor @Sendable () -> Void) -> Int?, end: @escaping (Int) -> Void
  ) {
    endTask = end
    task = begin(name) { [weak self] in self?.end() }
  }

  var isHeld: Bool { task != nil }

  func end() {
    guard let task else { return }
    self.task = nil
    endTask(task)
  }

  /// Runs `work` under a hold: on iOS the app keeps running in the background until `work` is done.
  static func during<T>(_ name: String, _ work: () async -> T) async -> T {
    #if os(iOS)
      let hold = PosBackgroundHold(
        name,
        begin: { name, expired in
          let id = UIApplication.shared.beginBackgroundTask(withName: name, expirationHandler: expired)
          return id == .invalid ? nil : id.rawValue
        },
        end: { UIApplication.shared.endBackgroundTask(UIBackgroundTaskIdentifier(rawValue: $0)) })
      defer { hold.end() }
    #endif
    return await work()
  }
}

/// The pinned button at the top of checkout: Apple's name and symbol, the amount, never greyed out (Apple 5.1 to 5.5).
struct TapToPayCheckoutButton: View {
  let model: RegisterModel
  let checkout: Checkout
  @State private var preparing = false
  @State private var pending: Task<Void, Never>?
  @State private var notice: TapToPayNotice?

  var body: some View {
    Button(action: press) {
      HStack {
        Label(TapToPayIPhone.title, systemImage: TapToPayIPhone.symbol)
        Spacer()
        Text(model.money(checkout.amountCents + checkout.tipCents)).monospacedDigit()
      }
      .font(AglynFont.headline)
      .padding(.vertical, AglynSpace.one)
      .frame(maxWidth: .infinity)
    }
    .buttonStyle(.aglynProminent)
    .controlSize(.large)
    .accessibilityIdentifier("tender-tap-to-pay")
    .sheet(isPresented: $preparing) {
      TapToPayPreparingSheet(model: model) {
        pending?.cancel()
        preparing = false
      }
    }
    .alert(
      notice?.title ?? TapToPayIPhone.title, isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })
    ) {
      Button("OK", role: .cancel) { notice = nil }
    } message: {
      Text(notice?.message ?? "")
    }
  }

  /// Never greyed out: a press always does something, or says why not.
  private func press() {
    guard pending == nil, checkout.canTender, let device = model.deviceService else { return }
    switch model.tapToPayPressNow {
    case .collect:
      pending = Task {
        await PosCardNotifier.askPermission()
        await checkout.payCard(device)
        pending = nil
      }
    case .explain(let why) where !isPreparing(why):
      notice = why
    default:
      preparing = true
      pending = Task {
        let why = await model.readyTapToPay()
        let canceled = Task.isCancelled
        preparing = false
        pending = nil
        guard !canceled else { return }
        if let why {
          notice = why
        } else {
          await PosCardNotifier.askPermission()
          await checkout.payCard(device)
        }
      }
    }
  }

  private func isPreparing(_ notice: TapToPayNotice) -> Bool {
    if case .preparing = notice { return true }
    return false
  }
}

/// While the iPhone is being set up to take cards (Apple 3.9.1, 5.7): its progress, and another way to pay.
struct TapToPayPreparingSheet: View {
  let model: RegisterModel
  let payAnotherWay: () -> Void

  private var progress: Double? {
    if case .explain(.preparing(let progress)) = model.tapToPayPressNow { return progress }
    return nil
  }

  var body: some View {
    VStack(spacing: AglynSpace.two) {
      Image(systemName: TapToPayIPhone.symbol)
        .font(.largeTitle)
        .foregroundStyle(.tint)
      Text(TapToPayNotice.preparing(progress: progress).title)
        .font(AglynFont.headline)
        .multilineTextAlignment(.center)
      if let progress {
        ProgressView(value: progress)
      } else {
        ProgressView()
      }
      Text(TapToPayNotice.preparing(progress: progress).message)
        .font(AglynFont.subheadline)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
      Button("Pay another way", action: payAnotherWay)
        .buttonStyle(.aglynSecondary)
        .controlSize(.large)
        .frame(maxWidth: .infinity)
    }
    .padding(AglynSpace.three)
    .presentationDetents([.medium])
    .interactiveDismissDisabled()
    .accessibilityIdentifier("tap-to-pay-preparing")
  }
}

/// Opens Apple's merchant education once Apple's terms were accepted on this device (Apple 4.2).
struct TapToPayEducationAfterTerms: ViewModifier {
  let collector: CardCollector?

  func body(content: Content) -> some View {
    content.task(id: collector?.deviceReaders?.tapToPayTermsJustAccepted == true) {
      guard let controls = collector?.deviceReaders, controls.tapToPayTermsJustAccepted else { return }
      controls.clearTapToPayTermsJustAccepted()
      #if os(iOS) && canImport(ProximityReader)
        await TapToPayEducation.present()
      #endif
    }
  }
}

extension View {
  func tapToPayEducationAfterTerms(_ collector: CardCollector?) -> some View {
    modifier(TapToPayEducationAfterTerms(collector: collector))
  }
}

// MARK: Payments setup on the iPhone (Apple 2.1 to 2.3, 3.4)

/// The console's own payments setup route: the store owner's Stripe account and the Stripe page that finishes it.
let commerceConnectRoute = "/api/commerce/connect"

/// Setting up payments from the app, through the SAME route and Stripe-hosted onboarding the console uses. The page
/// opens in the secure browser (a provider's account step, never a web view of ours); only the store's owner may
/// set payments up, and anyone else reads the route's own words. Its requests are in PaymentsSetupStatus.swift.
struct PaymentsSetupAPI {
  let api: ConsoleAPIClient
  let hostID: String
}

/// After payments are set up on this iPhone: the way to turn on Tap to Pay on iPhone, at once (Apple 3.4).
struct TapToPayEnableSheet: View {
  let setUp: () -> Void
  let notNow: () -> Void

  var body: some View {
    VStack(spacing: AglynSpace.two) {
      Image(systemName: TapToPayIPhone.symbol)
        .font(.largeTitle)
        .foregroundStyle(.tint)
      Text("Payments are set up. Turn on \(TapToPayIPhone.title)")
        .font(AglynFont.title3)
        .multilineTextAlignment(.center)
      Text("Customers tap a contactless card, phone or watch on this iPhone. Set it up now, so it is ready before the first sale.")
        .font(AglynFont.body)
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
      Button("Set up \(TapToPayIPhone.title)", action: setUp)
        .buttonStyle(.aglynProminent)
        .controlSize(.large)
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("tap-to-pay-enable")
      Button("Not now", action: notNow)
        .buttonStyle(.aglynSecondary)
        .controlSize(.large)
        .frame(maxWidth: .infinity)
    }
    .padding(AglynSpace.three)
    .presentationDetents([.medium])
    .accessibilityIdentifier("tap-to-pay-enable-sheet")
  }
}

// MARK: The Tap to Pay on iPhone announcement (Apple 3.1 to 3.3, 6.2)

/// Shows Apple's Hero announcement once to each signed-in person on this device, the first time the register is
/// reached with nothing under way (AglynHardware's `TapToPayAnnouncement` holds the rule). "Enable now" opens Card
/// readers and starts Set up Tap to Pay on iPhone.
struct TapToPayAnnouncementOnRegister: ViewModifier {
  let model: RegisterModel
  let context: NativePluginContext
  /// Anything else over the register (a sheet, the lock): it waits until the register is clear.
  let covered: Bool
  @Environment(\.scenePhase) private var scenePhase
  /// The show-once rule and this register's asks: seen is saved only once the person closes it (AGL-4061).
  @State private var presenter = TapToPayAnnouncementPresenter()
  @State private var showing = false
  @State private var enableAfterClose = false

  func body(content: Content) -> some View {
    content
      // Runs again when the register is shown again, when the sale or cover clears, and back in the foreground.
      .task(id: Trigger(blocked: model.saleInProgress || covered, active: scenePhase == .active)) {
        // A moment for the register to settle before anything covers it, and again after an ask that never appeared.
        var pause: Duration = .milliseconds(600)
        while !Task.isCancelled {
          try? await Task.sleep(for: pause)
          guard !Task.isCancelled else { return }
          // A cover that went without saying so (its dismissal never reported) is not left counted as on screen.
          if !showing, presenter.state == .onScreen { presenter.dismissed() }
          switch presenter.next(
            offered: model.offersTapToPay, uid: context.uid, saleInProgress: model.saleInProgress || covered,
            active: scenePhase == .active)
          {
          case .done: return
          case .wait:
            // Still owed here (an ask still opening, the cover up and not yet closed): look again, never give up.
            pause = .seconds(1)
            continue
          case .show: break
          }
          if showing {
            // A stale ask left the flag up with nothing on screen: lower it first, or raising it again changes nothing.
            showing = false
            try? await Task.sleep(for: .milliseconds(100))
          }
          showing = true
          try? await Task.sleep(for: TapToPayAnnouncementPresenter.appearanceWindow)
          guard !Task.isCancelled else { return }
          if presenter.refused() {
            // Asked for and never shown (a system prompt or another cover was up): lower the flag and ask again.
            showing = false
            pause = .seconds(3)
          } else {
            // On screen: watched until the person closes it, so a cover taken down before that is asked for again.
            pause = .seconds(1)
          }
        }
      }
      .onDisappear {
        // Leaving the register drops an ask that never appeared, so the next visit asks again.
        if presenter.refused() { showing = false }
      }
      #if os(iOS)
        .fullScreenCover(isPresented: $showing, onDismiss: closed) { view }
      #else
        .sheet(isPresented: $showing, onDismiss: closed) { view }
      #endif
  }

  private struct Trigger: Equatable {
    let blocked: Bool
    let active: Bool
  }

  private var view: some View {
    TapToPayAnnouncementView {
      presenter.closedByPerson(uid: context.uid)
      enableAfterClose = true
      showing = false
    } close: {
      presenter.closedByPerson(uid: context.uid)
      showing = false
    }
    // Began to appear: no longer an open ask. Seen is saved only when the person closes it (AGL-4061).
    .onAppear { presenter.appeared() }
  }

  private func closed() {
    presenter.dismissed()
    enableIfAsked()
  }

  private func enableIfAsked() {
    guard enableAfterClose else { return }
    enableAfterClose = false
    context.navigate(commerceCardReadersScreen, TapToPaySetUpScreen.params)
  }
}

extension View {
  func tapToPayAnnouncement(_ model: RegisterModel, context: NativePluginContext, covered: Bool) -> some View {
    modifier(TapToPayAnnouncementOnRegister(model: model, context: context, covered: covered))
  }
}
