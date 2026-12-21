/**
 * @license
 * Copyright 2026 Aglyn LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {
  isValidTimeZone,
  zonedDateTime,
  zonedDayKey,
  zonedWallTimeToInstant,
} from '@aglyn/shared-util-timestamp/zoned-time'

/**
 * When a person's daily emails and notifications reach them (AGL-4308).
 *
 * Every scheduled digest (the daily CRM digest, the weekly summary, the
 * weekly insights and the console and push notifications that travel with
 * them) used to go out at one platform-wide UTC hour, which for most people
 * landed around midnight. Each person now picks the hour on their own account
 * ("Send my daily emails and notifications at"), in their own time zone, and
 * the senders run every hour and pick the people whose hour it is.
 *
 * ## Where it is stored
 *
 * `users/{uid}.digestSchedule = { hour, timeZone }`, written by the console's
 * Notification settings and both native apps' Notification settings screens.
 * `users/{uid}.timeZone` is the PROFILE time zone: recorded from the browser
 * or the device the first time a signed-in client sees none, so a person who
 * never opens the settings still gets 6:00 AM where they are rather than
 * where the platform is. A zone chosen in the setting wins over the profile's.
 *
 * ## Why "at or after the hour, once per local day"
 *
 * A sender that matched the hour EXACTLY would miss a person whenever the
 * hourly run was late or dropped, and on the night a 2:00 AM local hour does
 * not exist (spring forward). Due is therefore "the local hour has reached the
 * chosen one and nothing has been sent for this local day": a late run still
 * delivers that day, the repeated 1:00 AM hour of a fall-back night finds the
 * day already stamped, and the day key is the person's local calendar day, so
 * a 23- or 25-hour day is still exactly one day.
 */

/** The field on `users/{uid}` holding the chosen hour and zone. */
export const DIGEST_SCHEDULE_FIELD = 'digestSchedule'

/** The field on `users/{uid}` holding the profile time zone. */
export const PROFILE_TIME_ZONE_FIELD = 'timeZone'

/** 6:00 AM, in the person's own zone, until they choose another hour. */
export const DIGEST_SCHEDULE_DEFAULT_HOUR = 6

/**
 * The zone used when a person has neither chosen one nor had one recorded.
 * The CRM digest's long-standing default, so nobody's delivery moves before
 * a client has recorded their zone.
 */
export const DIGEST_SCHEDULE_FALLBACK_TIME_ZONE = 'America/Chicago'

/** The setting's label, the same words on every surface. */
export const DIGEST_SCHEDULE_LABEL = 'Send my daily emails and notifications at'

/** The setting's explanation, the same words on every surface. */
export const DIGEST_SCHEDULE_DESCRIPTION =
  'Your digests and summaries, by email and as notifications, arrive at this time in your time zone. ' +
  'Weekly ones arrive on Monday at this time.'

/** A person's resolved schedule. */
export interface DigestSchedule {
  /** 0 through 23, local wall-clock hour. */
  hour: number
  /** An IANA zone `Intl` knows. */
  timeZone: string
}

/** Where the resolved zone came from, for the settings page's note. */
export type DigestScheduleZoneSource = 'chosen' | 'profile' | 'fallback'

export interface ResolvedDigestSchedule extends DigestSchedule {
  zoneSource: DigestScheduleZoneSource
}

/** A whole hour 0–23, or `null` for anything else. */
export function digestScheduleHour(value: unknown): number | null {
  const hour = typeof value === 'number' ? value : Number.NaN
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null
}

/**
 * A person's schedule from their user document's fields: the chosen hour (or
 * 6:00 AM), and the chosen zone, else the profile zone, else `fallbackTimeZone`.
 * A stored value `Intl` does not know is treated as absent, never thrown on: a
 * bad field must not take one person's digest (or a whole run) down.
 */
export function resolveDigestSchedule(
  user: Record<string, unknown> | null | undefined,
  fallbackTimeZone: string = DIGEST_SCHEDULE_FALLBACK_TIME_ZONE,
): ResolvedDigestSchedule {
  const stored = (user?.[DIGEST_SCHEDULE_FIELD] ?? null) as Record<string, unknown> | null
  const hour = digestScheduleHour(stored?.['hour']) ?? DIGEST_SCHEDULE_DEFAULT_HOUR
  const chosen = stored?.['timeZone']
  if (isValidTimeZone(chosen)) return { hour, timeZone: chosen, zoneSource: 'chosen' }
  const profile = user?.[PROFILE_TIME_ZONE_FIELD]
  if (isValidTimeZone(profile)) return { hour, timeZone: profile, zoneSource: 'profile' }
  const fallback = isValidTimeZone(fallbackTimeZone)
    ? fallbackTimeZone
    : DIGEST_SCHEDULE_FALLBACK_TIME_ZONE
  return { hour, timeZone: fallback, zoneSource: 'fallback' }
}

/** The person's local calendar day (`YYYY-MM-DD`) at `nowMs`: a daily digest's marker key. */
export function digestLocalDay(nowMs: number, schedule: DigestSchedule): string {
  return zonedDayKey(nowMs, schedule.timeZone)
}

export interface DigestDue {
  due: boolean
  /** The local day this send would be stamped under. */
  day: string
  /** Why not, when not. */
  reason?: 'before-hour' | 'already-sent'
}

/**
 * Whether a daily digest is due for this person at `nowMs`: their local hour
 * has reached the chosen hour, and `lastSentDay` (the local day of their last
 * digest, if any) is earlier than today. "Earlier", not "different": a person
 * who moves to a zone where it is still yesterday is not sent yesterday's again.
 */
export function dailyDigestDue(
  nowMs: number,
  schedule: DigestSchedule,
  lastSentDay?: string | null,
): DigestDue {
  const local = zonedDateTime(nowMs, schedule.timeZone)
  const day = digestLocalDay(nowMs, schedule)
  if (lastSentDay && lastSentDay >= day) return { due: false, day, reason: 'already-sent' }
  if (local.hour < schedule.hour) return { due: false, day, reason: 'before-hour' }
  return { due: true, day }
}

/** ISO weekday of the local day, Monday 1 through Sunday 7. */
function isoWeekday(weekday: number): number {
  return weekday === 0 ? 7 : weekday
}

/**
 * The person's local Monday of the week `nowMs` falls in, as a `Date` at UTC
 * midnight of that calendar date — the anchor a weekly digest computes its
 * period from, so every person's "last week" is their own Monday's.
 */
export function digestLocalMonday(nowMs: number, schedule: DigestSchedule): Date {
  const local = zonedDateTime(nowMs, schedule.timeZone)
  const today = Date.UTC(local.year, local.month - 1, local.day)
  return new Date(today - (isoWeekday(local.weekday) - 1) * 24 * 60 * 60 * 1000)
}

/**
 * Whether a weekly digest (sent on Mondays) is due for this person at
 * `nowMs`: on their local Monday once the chosen hour has come, or any later
 * day of the same local week (a missed Monday is delivered late rather than
 * lost). Whether this week's was already sent is the caller's marker, keyed by
 * the week {@link digestLocalMonday} anchors.
 */
export function weeklyDigestDue(nowMs: number, schedule: DigestSchedule): boolean {
  const local = zonedDateTime(nowMs, schedule.timeZone)
  const weekday = isoWeekday(local.weekday)
  return weekday > 1 || local.hour >= schedule.hour
}

/**
 * The next instant the person's hour begins, strictly after `nowMs`. On a
 * spring-forward day whose chosen hour does not exist, the instant the clock
 * jumps to (the hourly run delivers then).
 */
export function nextDigestSendMs(nowMs: number, schedule: DigestSchedule): number {
  const local = zonedDateTime(nowMs, schedule.timeZone)
  for (let offset = 0; offset <= 2; offset += 1) {
    const date = new Date(Date.UTC(local.year, local.month - 1, local.day + offset))
    const at = zonedWallTimeToInstant(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour: schedule.hour,
        minute: 0,
      },
      schedule.timeZone,
    )
    if (at > nowMs) return at
  }
  return nowMs + 24 * 60 * 60 * 1000
}

/** `6` as "6:00 AM", `13` as "1:00 PM": the hour as the picker shows it. */
export function digestHourLabel(hour: number): string {
  const h = digestScheduleHour(hour) ?? DIGEST_SCHEDULE_DEFAULT_HOUR
  const suffix = h < 12 ? 'AM' : 'PM'
  const twelve = h % 12 === 0 ? 12 : h % 12
  return `${twelve}:00 ${suffix}`
}

/** The 24 choices the picker offers, midnight first. */
export const DIGEST_SCHEDULE_HOURS: readonly number[] = Array.from({ length: 24 }, (_, hour) => hour)
