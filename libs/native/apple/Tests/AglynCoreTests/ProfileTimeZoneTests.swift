// Copyright 2026 Aglyn LLC
// SPDX-License-Identifier: Apache-2.0

import AglynContracts
import XCTest

@testable import AglynCore

/// The profile time zone (AGL-4308): the device's zone is recorded once when the account has none, so the daily
/// emails and notifications default to 6:00 AM where the person is; a zone already stored is never overwritten.
@MainActor
final class ProfileTimeZoneTests: XCTestCase {
  private func settle() async {
    for _ in 0..<5 { await Task.yield() }
  }

  func testRecordsTheDeviceZoneWhenTheAccountHasNone() async throws {
    let reader = SitePinsTests.RecordingReader()
    let store = AccountPreferencesStore(uid: "u1", reader: reader)
    store.deviceTimeZone = { "Europe/Berlin" }
    store.recordProfileTimeZoneIfMissing([:])
    await settle()
    let write = try XCTUnwrap(reader.writes.last)
    XCTAssertEqual(write.path, ["users", "u1"])
    XCTAssertEqual(write.fields["timeZone"] as? String, "Europe/Berlin")
    XCTAssertTrue(write.merge)
    // Once a session: a second snapshot writes nothing more.
    store.recordProfileTimeZoneIfMissing([:])
    await settle()
    XCTAssertEqual(reader.writes.count, 1)
  }

  func testNeverOverwritesAStoredZone() async {
    let reader = SitePinsTests.RecordingReader()
    let store = AccountPreferencesStore(uid: "u1", reader: reader)
    store.deviceTimeZone = { "Europe/Berlin" }
    store.recordProfileTimeZoneIfMissing(["timeZone": "America/Denver"])
    await settle()
    XCTAssertTrue(reader.writes.isEmpty)
  }

  func testTheCatalogCarriesTheSetting() {
    let spec = NotificationCatalog.shared.digestSchedule
    XCTAssertEqual(spec?.field, "digestSchedule")
    XCTAssertEqual(spec?.profileTimeZoneField, "timeZone")
    XCTAssertEqual(spec?.defaultHour, 6)
    XCTAssertEqual(spec?.label, "Send my daily emails and notifications at")
  }
}
