// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import Foundation
import XCTest

@testable import AglynHardware

private final class MemoryStore: TapToPayAnnouncementStore {
  var keys: Set<String> = []
  func seen(_ key: String) -> Bool { keys.contains(key) }
  func markSeen(_ key: String) { keys.insert(key) }
}

final class TapToPayAnnouncementTests: XCTestCase {
  func testItShowsOnceToAPersonOnThisDevice() {
    let store = MemoryStore()
    let announcement = TapToPayAnnouncement(store: store)
    XCTAssertTrue(announcement.shouldShow(offered: true, uid: "u1", saleInProgress: false))
    announcement.markShown(uid: "u1")
    XCTAssertFalse(announcement.shouldShow(offered: true, uid: "u1", saleInProgress: false))
    // The next launch reads the same device memory.
    XCTAssertFalse(TapToPayAnnouncement(store: store).shouldShow(offered: true, uid: "u1", saleInProgress: false))
  }

  func testASecondPersonOnTheSameDeviceSeesItOnceToo() {
    let store = MemoryStore()
    let announcement = TapToPayAnnouncement(store: store)
    announcement.markShown(uid: "u1")
    XCTAssertTrue(announcement.shouldShow(offered: true, uid: "u2", saleInProgress: false))
    announcement.markShown(uid: "u2")
    XCTAssertFalse(announcement.shouldShow(offered: true, uid: "u2", saleInProgress: false))
  }

  func testABuildThatDoesNotOfferTapToPayNeverShowsIt() {
    let announcement = TapToPayAnnouncement(store: MemoryStore())
    XCTAssertFalse(announcement.shouldShow(offered: false, uid: "u1", saleInProgress: false))
    XCTAssertFalse(TapToPayIPhone.offered(entitlements: SigningEntitlements(keys: []), onPhone: true))
    XCTAssertFalse(
      announcement.shouldShow(
        offered: TapToPayIPhone.offered(entitlements: SigningEntitlements(keys: []), onPhone: true), uid: "u1", saleInProgress: false))
    XCTAssertFalse(
      announcement.shouldShow(
        offered: TapToPayIPhone.offered(entitlements: SigningEntitlements(keys: [TapToPayIPhone.entitlement]), onPhone: false),
        uid: "u1", saleInProgress: false),
      "an iPad never offers Tap to Pay on iPhone")
  }

  func testItNeverInterruptsASaleAndWaitsForTheNextClearRegister() {
    let announcement = TapToPayAnnouncement(store: MemoryStore())
    XCTAssertFalse(announcement.shouldShow(offered: true, uid: "u1", saleInProgress: true))
    XCTAssertTrue(announcement.shouldShow(offered: true, uid: "u1", saleInProgress: false), "a sale in progress does not count as seen")
  }

  func testNobodySignedInSeesNothing() {
    let store = MemoryStore()
    let announcement = TapToPayAnnouncement(store: store)
    XCTAssertFalse(announcement.shouldShow(offered: true, uid: nil, saleInProgress: false))
    XCTAssertFalse(announcement.shouldShow(offered: true, uid: "", saleInProgress: false))
    announcement.markShown(uid: "")
    XCTAssertTrue(store.keys.isEmpty)
  }

  func testTheMemoryIsPerEdition() {
    XCTAssertEqual(TapToPayAnnouncement.key(uid: "u1"), "aglyn.tapToPayAnnouncement.\(TapToPayAnnouncement.edition).u1")
  }

  func testTheDeviceStoreRemembersAcrossInstances() throws {
    let suite = "TapToPayAnnouncementTests.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    TapToPayAnnouncement(store: UserDefaultsAnnouncementStore(defaults)).markShown(uid: "u1")
    XCTAssertFalse(
      TapToPayAnnouncement(store: UserDefaultsAnnouncementStore(defaults)).shouldShow(offered: true, uid: "u1", saleInProgress: false))
  }

  // MARK: Asked for is not shown (AGL-4061)

  func testAnAskThatNeverAppearedIsNotRememberedAndIsMadeAgain() {
    let store = MemoryStore()
    var presenter = TapToPayAnnouncementPresenter(announcement: TapToPayAnnouncement(store: store))
    XCTAssertTrue(presenter.request(offered: true, uid: "u1", saleInProgress: false, active: true))
    XCTAssertEqual(presenter.state, .requested)
    XCTAssertTrue(store.keys.isEmpty, "asking for the cover remembers nothing")
    // A system permission prompt was up: the cover never appeared.
    XCTAssertTrue(presenter.refused())
    XCTAssertTrue(store.keys.isEmpty)
    XCTAssertTrue(
      TapToPayAnnouncement(store: store).shouldShow(offered: true, uid: "u1", saleInProgress: false),
      "the next launch still owes it")
    XCTAssertTrue(presenter.request(offered: true, uid: "u1", saleInProgress: false, active: true), "the register asks again")
  }

  func testItIsRememberedOnlyOnceOnScreen() {
    let store = MemoryStore()
    var presenter = TapToPayAnnouncementPresenter(announcement: TapToPayAnnouncement(store: store))
    XCTAssertTrue(presenter.request(offered: true, uid: "u1", saleInProgress: false, active: true))
    presenter.appeared(uid: "u1")
    XCTAssertEqual(presenter.state, .onScreen)
    XCTAssertEqual(store.keys, [TapToPayAnnouncement.key(uid: "u1")])
    XCTAssertFalse(presenter.refused(), "an announcement on screen is never taken back as refused")
    XCTAssertEqual(store.keys.count, 1)
  }

  func testOnceSeenItIsNeverAskedForAgain() {
    let store = MemoryStore()
    var presenter = TapToPayAnnouncementPresenter(announcement: TapToPayAnnouncement(store: store))
    XCTAssertTrue(presenter.request(offered: true, uid: "u1", saleInProgress: false, active: true))
    XCTAssertFalse(presenter.request(offered: true, uid: "u1", saleInProgress: false, active: true), "one ask at a time")
    presenter.appeared(uid: "u1")
    presenter.dismissed()
    XCTAssertEqual(presenter.state, .idle)
    XCTAssertFalse(presenter.request(offered: true, uid: "u1", saleInProgress: false, active: true))
    var next = TapToPayAnnouncementPresenter(announcement: TapToPayAnnouncement(store: store))
    XCTAssertFalse(next.request(offered: true, uid: "u1", saleInProgress: false, active: true), "nor on the next launch")
  }

  func testItIsNotAskedForInTheBackgroundOrDuringASale() {
    let store = MemoryStore()
    var presenter = TapToPayAnnouncementPresenter(announcement: TapToPayAnnouncement(store: store))
    XCTAssertFalse(presenter.request(offered: true, uid: "u1", saleInProgress: false, active: false))
    XCTAssertFalse(presenter.request(offered: true, uid: "u1", saleInProgress: true, active: true))
    XCTAssertEqual(presenter.state, .idle)
    XCTAssertTrue(presenter.request(offered: true, uid: "u1", saleInProgress: false, active: true), "back in the foreground")
  }

  func testAStaleAskThatNobodyGaveUpIsMadeAgain() {
    let store = MemoryStore()
    var presenter = TapToPayAnnouncementPresenter(announcement: TapToPayAnnouncement(store: store))
    let asked = ContinuousClock.now
    XCTAssertTrue(presenter.request(offered: true, uid: "u1", saleInProgress: false, active: true, now: asked))
    // The watcher was cancelled (the register was covered) before it could say the cover never appeared.
    XCTAssertFalse(
      presenter.request(offered: true, uid: "u1", saleInProgress: false, active: true, now: asked + .milliseconds(200)),
      "a fresh ask is still opening")
    XCTAssertTrue(
      presenter.request(
        offered: true, uid: "u1", saleInProgress: false, active: true,
        now: asked + TapToPayAnnouncementPresenter.appearanceWindow))
    XCTAssertTrue(store.keys.isEmpty)
  }

  func testApplesWordsAreKeptAsApprovedAndTheNameIsNeverShortened() {
    XCTAssertEqual(TapToPayAnnouncementCopy.headline, "Tap to Pay on iPhone")
    XCTAssertEqual(TapToPayAnnouncementCopy.enable, "Enable now")
    XCTAssertEqual(TapToPayAnnouncementCopy.termsApply, "Terms apply.")
    XCTAssertTrue(TapToPayAnnouncementCopy.fullDisclaimer.hasPrefix("Tap to Pay on iPhone requires a supported payment app"))
    for words in [TapToPayAnnouncementCopy.subheadline] + TapToPayAnnouncementCopy.disclaimers {
      XCTAssertFalse(words.contains("Apple Tap to Pay"))
      XCTAssertFalse(words.replacingOccurrences(of: "Tap to Pay on iPhone", with: "").contains("Tap to Pay"))
    }
  }

  @MainActor
  func testEnableNowStartsTheSetup() {
    XCTAssertTrue(TapToPaySetUpScreen.startsSetUp(TapToPaySetUpScreen.params))
    XCTAssertFalse(TapToPaySetUpScreen.startsSetUp([:]))
  }
}
