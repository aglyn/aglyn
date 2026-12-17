package com.aglyn.core

import com.aglyn.contracts.NotificationDigestSchedule
import java.time.ZonedDateTime
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals

/** "Send my daily emails and notifications at" on Android reads and writes what the console does (AGL-4308). */
class DigestScheduleTest {
  private val spec = NotificationDigestSchedule()
  private fun at(text: String, zone: String) = ZonedDateTime.of(java.time.LocalDateTime.parse(text), ZoneId.of(zone)).toInstant().toEpochMilli()

  @Test fun theChosenHourAndZoneWin() {
    val data = mapOf("digestSchedule" to mapOf("hour" to 8L, "timeZone" to "Europe/Berlin"), "timeZone" to "America/Denver")
    assertEquals(DigestSendTime(8, "Europe/Berlin"), digestSendTime(data, spec) { "Asia/Tokyo" })
  }

  @Test fun sixAmInTheProfileZoneElseTheDevice() {
    assertEquals(DigestSendTime(6, "America/Denver"), digestSendTime(mapOf("timeZone" to "America/Denver"), spec) { "Asia/Tokyo" })
    assertEquals(DigestSendTime(6, "Asia/Tokyo"), digestSendTime(emptyMap(), spec) { "Asia/Tokyo" })
    assertEquals(DigestSendTime(6, "Asia/Tokyo"), digestSendTime(mapOf("timeZone" to "Mars/Base"), spec) { "Asia/Tokyo" })
  }

  @Test fun anHourOutOfRangeFallsBackToSix() {
    assertEquals(6, digestSendTime(mapOf("digestSchedule" to mapOf("hour" to 30)), spec) { "UTC" }.hour)
  }

  @Test fun theWriteIsTheConsolesShape() {
    assertEquals(
      mapOf("digestSchedule" to mapOf("hour" to 7, "timeZone" to "America/Chicago")),
      digestSendTimeWrite(spec, DigestSendTime(7, "America/Chicago")),
    )
  }

  @Test fun hourLabels() {
    assertEquals("12:00 AM", digestHourLabel(0))
    assertEquals("6:00 AM", digestHourLabel(6))
    assertEquals("12:00 PM", digestHourLabel(12))
    assertEquals("11:00 PM", digestHourLabel(23))
  }

  @Test fun nextSendIsTheNextLocalHour() {
    val zone = "America/Chicago"
    assertEquals(at("2026-12-17T06:00", zone), nextDigestSendMs(at("2026-12-16T20:00", zone), DigestSendTime(6, zone)))
    assertEquals(at("2026-12-18T06:00", zone), nextDigestSendMs(at("2026-12-17T06:00", zone), DigestSendTime(6, zone)))
  }

  @Test fun aSkippedSpringForwardHourSendsAtThree() {
    val zone = "America/Chicago"
    // 2027-03-14: 2:00 AM does not exist; the server sends at 3:00 AM.
    assertEquals(at("2027-03-14T03:00", zone), nextDigestSendMs(at("2027-03-13T22:00", zone), DigestSendTime(2, zone)))
  }

  @Test fun theRepeatedFallBackHourIsTheFirstOne() {
    val zone = "America/Chicago"
    // 2026-11-01: 1:00 AM happens twice; the first one sends.
    val first = ZonedDateTime.of(java.time.LocalDateTime.parse("2026-11-01T01:00"), ZoneId.of(zone)).withEarlierOffsetAtOverlap()
    assertEquals(first.toInstant().toEpochMilli(), nextDigestSendMs(at("2026-10-31T22:00", zone), DigestSendTime(1, zone)))
  }
}
