package com.aglyn.core

import com.aglyn.contracts.NotificationDigestSchedule
import com.aglyn.contracts.deviceTimeZone
import com.aglyn.contracts.formatLocalDay
import com.aglyn.contracts.knownTimeZones
import com.aglyn.contracts.localParts

/*
 * "Send my daily emails and notifications at" (AGL-4308), as the console's
 * `resolveDigestSchedule` reads it: the hour and zone the person chose
 * (`users/{uid}.digestSchedule`), else 6:00 AM in their profile zone
 * (`users/{uid}.timeZone`), else in this device's zone.
 */

/** The send time a settings screen shows: an hour 0–23 and an IANA zone. */
data class DigestSendTime(val hour: Int, val timeZone: String)

private fun validZone(zone: Any?): String? = (zone as? String)?.takeIf { it.isNotBlank() && it in knownTimeZones() }

/** The person's send time from their user document [data]. */
fun digestSendTime(
  data: Map<String, Any?>?,
  spec: NotificationDigestSchedule,
  deviceZone: () -> String = { deviceTimeZone() },
): DigestSendTime {
  @Suppress("UNCHECKED_CAST")
  val chosen = data?.get(spec.field) as? Map<String, Any?>
  val hour = (chosen?.get("hour") as? Number)?.toInt()?.takeIf { it in 0..23 } ?: spec.defaultHour
  val zone = validZone(chosen?.get("timeZone"))
    ?: validZone(data?.get(spec.profileTimeZoneField))
    ?: validZone(deviceZone())
    ?: "UTC"
  return DigestSendTime(hour, zone)
}

/** The one-leaf merge the screen writes, the console's shape. */
fun digestSendTimeWrite(spec: NotificationDigestSchedule, time: DigestSendTime): Map<String, Any?> =
  mapOf(spec.field to mapOf("hour" to time.hour, "timeZone" to time.timeZone))

/** "6:00 AM", as the console's `digestHourLabel`. */
fun digestHourLabel(hour: Int): String {
  val h = ((hour % 24) + 24) % 24
  val twelve = if (h % 12 == 0) 12 else h % 12
  return "$twelve:00 ${if (h < 12) "AM" else "PM"}"
}

/**
 * The next moment the daily send can go out after [nowMs]: the first top of
 * the hour whose local hour is the chosen one. On a spring-forward night that
 * skips the chosen hour, the server sends at the next hour, which is the first
 * top of the hour past it, so this steps hour by hour and also accepts the
 * first local hour beyond it on the chosen day.
 */
fun nextDigestSendMs(nowMs: Long, time: DigestSendTime): Long {
  val hourMs = 3_600_000L
  var at = (nowMs / hourMs + 1) * hourMs
  repeat(50) {
    val parts = localParts(at, time.timeZone)
    if (parts.hour == time.hour) return at
    // A skipped hour: the previous reading was before it on the same day and this one is past it.
    val before = localParts(at - hourMs, time.timeZone)
    if (before.dayKey == parts.dayKey && before.hour < time.hour && parts.hour > time.hour) return at
    at += hourMs
  }
  return at
}

/** "Thu, Dec 17, 6:00 AM" for [atMs] in [timeZone]. */
fun digestSendLabel(atMs: Long, timeZone: String): String = formatLocalDay(atMs, "EEE, MMM d, h:mm a", timeZone)
