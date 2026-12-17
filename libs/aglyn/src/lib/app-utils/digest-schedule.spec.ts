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
  dailyDigestDue,
  DIGEST_SCHEDULE_DEFAULT_HOUR,
  DIGEST_SCHEDULE_FALLBACK_TIME_ZONE,
  digestHourLabel,
  digestLocalDay,
  digestLocalMonday,
  nextDigestSendMs,
  resolveDigestSchedule,
  weeklyDigestDue,
  type DigestSchedule,
} from './digest-schedule'

const HOUR = 60 * 60 * 1000
const chicago6: DigestSchedule = { hour: 6, timeZone: 'America/Chicago' }

/**
 * Replays an hourly sender (one tick every hour, on the hour UTC) from
 * `fromIso` for `hours`, stamping the local day on each send the way the
 * routes' markers do, and returns the instants it sent at.
 */
function simulateHourly(
  schedule: DigestSchedule,
  fromIso: string,
  hours: number,
  skip: (tickMs: number) => boolean = () => false,
): number[] {
  const sent: number[] = []
  const start = Date.parse(fromIso)
  // Everything due before the replay starts was delivered: seed the marker.
  const before = dailyDigestDue(start - HOUR, schedule)
  let lastSentDay: string | null = before.due ? before.day : null
  for (let i = 0; i < hours; i += 1) {
    const tick = start + i * HOUR
    if (skip(tick)) continue
    const answer = dailyDigestDue(tick, schedule, lastSentDay)
    if (answer.due) {
      sent.push(tick)
      lastSentDay = answer.day
    }
  }
  return sent
}

const localDays = (ticks: number[], timeZone: string) =>
  ticks.map((tick) => digestLocalDay(tick, { hour: 0, timeZone }))

describe('resolveDigestSchedule (AGL-4308)', () => {
  it('defaults to 6:00 AM in the platform fallback zone when nothing is stored', () => {
    expect(resolveDigestSchedule(undefined)).toEqual({
      hour: DIGEST_SCHEDULE_DEFAULT_HOUR,
      timeZone: DIGEST_SCHEDULE_FALLBACK_TIME_ZONE,
      zoneSource: 'fallback',
    })
    expect(DIGEST_SCHEDULE_DEFAULT_HOUR).toBe(6)
  })

  it('uses the profile zone recorded from the browser or device', () => {
    expect(resolveDigestSchedule({ timeZone: 'Europe/Berlin' })).toEqual({
      hour: 6,
      timeZone: 'Europe/Berlin',
      zoneSource: 'profile',
    })
  })

  it('prefers a chosen zone over the profile zone', () => {
    expect(
      resolveDigestSchedule({
        timeZone: 'Europe/Berlin',
        digestSchedule: { hour: 7, timeZone: 'Asia/Tokyo' },
      }),
    ).toEqual({ hour: 7, timeZone: 'Asia/Tokyo', zoneSource: 'chosen' })
  })

  it('treats a bad hour or an unknown zone as absent, never throws', () => {
    expect(
      resolveDigestSchedule({ digestSchedule: { hour: 24, timeZone: 'Mars/Olympus' }, timeZone: 7 }),
    ).toEqual({ hour: 6, timeZone: DIGEST_SCHEDULE_FALLBACK_TIME_ZONE, zoneSource: 'fallback' })
    expect(resolveDigestSchedule({ digestSchedule: { hour: 6.5 } }).hour).toBe(6)
    expect(resolveDigestSchedule({ digestSchedule: { hour: '7' } }).hour).toBe(6)
    expect(resolveDigestSchedule({ digestSchedule: { hour: 0 } }).hour).toBe(0)
  })

  it('takes the caller fallback (the configured platform zone) when valid', () => {
    expect(resolveDigestSchedule({}, 'Europe/London').timeZone).toBe('Europe/London')
    expect(resolveDigestSchedule({}, 'nope').timeZone).toBe(DIGEST_SCHEDULE_FALLBACK_TIME_ZONE)
  })
})

describe('dailyDigestDue: picking the hour (AGL-4308)', () => {
  it('is not due before the chosen local hour, due at it', () => {
    // 2026-12-16 11:00Z = 05:00 CST; 12:00Z = 06:00 CST.
    expect(dailyDigestDue(Date.parse('2026-12-16T11:00:00Z'), chicago6)).toEqual({
      due: false,
      day: '2026-12-16',
      reason: 'before-hour',
    })
    expect(dailyDigestDue(Date.parse('2026-12-16T12:00:00Z'), chicago6)).toEqual({
      due: true,
      day: '2026-12-16',
    })
  })

  it('is never due at midnight for the default schedule', () => {
    // The bug this fixes: the old sends landed around local midnight.
    expect(dailyDigestDue(Date.parse('2026-12-17T06:00:00Z'), chicago6).due).toBe(false)
  })

  it('is not due twice in one local day, due again the next', () => {
    const at = Date.parse('2026-12-16T15:00:00Z')
    expect(dailyDigestDue(at, chicago6, '2026-12-16')).toMatchObject({ due: false, reason: 'already-sent' })
    expect(dailyDigestDue(at + 24 * HOUR, chicago6, '2026-12-16')).toMatchObject({ due: true, day: '2026-12-17' })
  })

  it('catches up later the same day when the hourly run was late or dropped', () => {
    const sent = simulateHourly(chicago6, '2026-12-16T00:00:00Z', 48, (tick) => {
      const hour = new Date(tick).getUTCHours()
      // Every tick between 11Z and 16Z on the first day is lost.
      return tick < Date.parse('2026-12-17T00:00:00Z') && hour >= 11 && hour <= 16
    })
    expect(localDays(sent, 'America/Chicago')).toEqual(['2026-12-16', '2026-12-17'])
    expect(new Date(sent[0]).toISOString()).toBe('2026-12-16T17:00:00.000Z')
  })

  it('does not resend the day before when the zone is moved west after a send', () => {
    // Sent for Tokyo's 12-17 at 06:00 JST (12-16 21:00Z); then the person
    // switches to Chicago, where it is still 12-16 15:00.
    const tick = Date.parse('2026-12-16T22:00:00Z')
    expect(dailyDigestDue(tick, chicago6, '2026-12-17')).toMatchObject({ due: false, reason: 'already-sent' })
  })

  it('reads the hour in each person’s own zone', () => {
    const tick = Date.parse('2026-12-16T21:00:00Z')
    expect(dailyDigestDue(tick, { hour: 6, timeZone: 'Asia/Tokyo' })).toEqual({ due: true, day: '2026-12-17' })
    // 02:30 IST on 12-17: not yet.
    expect(dailyDigestDue(tick, { hour: 6, timeZone: 'Asia/Kolkata' })).toMatchObject({ due: false, day: '2026-12-17' })
    expect(dailyDigestDue(tick, { hour: 6, timeZone: 'Pacific/Honolulu' })).toEqual({ due: true, day: '2026-12-16' })
    expect(dailyDigestDue(Date.parse('2026-12-16T15:00:00Z'), { hour: 6, timeZone: 'Pacific/Honolulu' }).due).toBe(false)
  })

  it('handles a half-hour zone: due on the first tick at or after the hour', () => {
    // Kolkata is UTC+5:30, so 06:00 IST is 00:30Z; the 01:00Z tick (06:30) sends.
    const sent = simulateHourly({ hour: 6, timeZone: 'Asia/Kolkata' }, '2026-12-15T12:00:00Z', 24)
    expect(sent.map((t) => new Date(t).toISOString())).toEqual(['2026-12-16T01:00:00.000Z'])
  })
})

describe('dailyDigestDue across DST (AGL-4308)', () => {
  it('spring forward (US, 2027-03-14): exactly one send a day, at 6:00 local, around the change', () => {
    const sent = simulateHourly(chicago6, '2027-03-12T00:00:00Z', 24 * 5)
    expect(localDays(sent, 'America/Chicago')).toEqual([
      '2027-03-12',
      '2027-03-13',
      '2027-03-14',
      '2027-03-15',
      '2027-03-16',
    ])
    // 06:00 CST = 12:00Z before; 06:00 CDT = 11:00Z from the change on.
    expect(sent.map((t) => new Date(t).toISOString().slice(11, 16))).toEqual([
      '12:00',
      '12:00',
      '11:00',
      '11:00',
      '11:00',
    ])
  })

  it('fall back (US, 2026-11-01): the repeated hour never sends twice', () => {
    const sent = simulateHourly({ hour: 1, timeZone: 'America/Chicago' }, '2026-10-30T00:00:00Z', 24 * 5)
    const days = localDays(sent, 'America/Chicago')
    expect(days).toEqual(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03'])
    expect(new Set(days).size).toBe(days.length)
  })

  it('spring forward with a chosen hour that does not exist (2:00 AM): delivered at 3:00, not skipped', () => {
    const sent = simulateHourly({ hour: 2, timeZone: 'America/New_York' }, '2027-03-13T00:00:00Z', 72)
    expect(localDays(sent, 'America/New_York')).toEqual(['2027-03-13', '2027-03-14', '2027-03-15'])
    // 2027-03-14 02:00 EST does not exist; 03:00 EDT = 07:00Z.
    expect(new Date(sent[1]).toISOString()).toBe('2027-03-14T07:00:00.000Z')
  })

  it('Europe (2027-03-28 and 2026-10-25): one send per local day, a whole year of ticks', () => {
    const sent = simulateHourly({ hour: 6, timeZone: 'Europe/London' }, '2026-06-01T00:00:00Z', 24 * 365)
    const days = localDays(sent, 'Europe/London')
    expect(days.length).toBe(365)
    expect(new Set(days).size).toBe(365)
    // Every send is at 06:00 local.
    for (const tick of sent) {
      expect(
        new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hourCycle: 'h23' }).format(tick),
      ).toBe('06')
    }
  })

  it('southern hemisphere (Sydney) and a zone with no DST: no duplicates, no gaps over a year', () => {
    for (const timeZone of ['Australia/Sydney', 'America/Phoenix', 'Asia/Kolkata']) {
      const sent = simulateHourly({ hour: 6, timeZone }, '2026-01-01T00:00:00Z', 24 * 365)
      const days = localDays(sent, timeZone)
      expect(new Set(days).size).toBe(days.length)
      expect(days.length).toBeGreaterThanOrEqual(364)
    }
  })
})

describe('weekly digests (AGL-4308)', () => {
  it('anchors on the person’s local Monday', () => {
    // 2026-12-20 is a Sunday; at 22:00Z it is Monday 12-21 in Tokyo.
    const tick = Date.parse('2026-12-20T22:00:00Z')
    expect(digestLocalMonday(tick, { hour: 6, timeZone: 'Asia/Tokyo' }).toISOString()).toBe('2026-12-21T00:00:00.000Z')
    expect(digestLocalMonday(tick, chicago6).toISOString()).toBe('2026-12-14T00:00:00.000Z')
  })

  it('is due on Monday from the chosen hour, and on later days of the week as catch-up', () => {
    expect(weeklyDigestDue(Date.parse('2026-12-21T11:00:00Z'), chicago6)).toBe(false) // Mon 05:00 CST
    expect(weeklyDigestDue(Date.parse('2026-12-21T12:00:00Z'), chicago6)).toBe(true) // Mon 06:00 CST
    expect(weeklyDigestDue(Date.parse('2026-12-23T03:00:00Z'), chicago6)).toBe(true) // Tue 21:00 CST
    expect(weeklyDigestDue(Date.parse('2026-12-27T20:00:00Z'), chicago6)).toBe(true) // Sun
  })
})

describe('nextDigestSendMs and labels (AGL-4308)', () => {
  it('is the next local hour start, across the spring-forward gap', () => {
    expect(new Date(nextDigestSendMs(Date.parse('2026-12-16T13:00:00Z'), chicago6)).toISOString()).toBe(
      '2026-12-17T12:00:00.000Z',
    )
    expect(new Date(nextDigestSendMs(Date.parse('2026-12-16T05:00:00Z'), chicago6)).toISOString()).toBe(
      '2026-12-16T12:00:00.000Z',
    )
    expect(
      new Date(
        nextDigestSendMs(Date.parse('2027-03-14T05:00:00Z'), { hour: 2, timeZone: 'America/New_York' }),
      ).toISOString(),
    ).toBe('2027-03-14T07:00:00.000Z')
  })

  it('labels hours as the picker shows them', () => {
    expect([0, 6, 12, 13, 23].map(digestHourLabel)).toEqual(['12:00 AM', '6:00 AM', '12:00 PM', '1:00 PM', '11:00 PM'])
  })
})
