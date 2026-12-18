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

/**
 * Event collections (AGL-4292): a content collection whose entries are events
 * — races, shows, classes — rather than articles.
 *
 * A collection becomes one by its "Publishes as" setting (`schemaType`
 * `Event` or `SportsEvent`, see `content-schema-type.ts`). Its entries then
 * carry an `event` map, edited as plain form fields in the console, and
 * everything below reads that map:
 *
 *   - the page's `Event` JSON-LD ({@link collectionEventJsonLd}),
 *   - the Collection Entries block's Upcoming / Past / Next upcoming lists
 *     ({@link selectEventEntries}), which move an event from one list to the
 *     other on their own when it ends,
 *   - the `{{entry.event*}}` tokens a template binds
 *     ({@link collectionEventTokens}),
 *   - the site's llms.txt.
 *
 * Nothing here needs the Events Calendar add-on: that plugin is a calendar
 * of its own records, and this is any site's content collection.
 *
 * ## Why dates are stored as the wall clock plus a zone
 *
 * An owner types "March 14, 9:00 AM" for a race in Texas. Stored as an
 * instant, that answer would depend on the zone of whichever browser typed
 * it, and the page would print it back in the zone of whichever server
 * rendered it. Stored as `2026-03-14` + `09:00` + `America/Chicago`, it is
 * exactly what the owner said, it prints exactly that, and the instant is
 * derived only where an instant is needed — the upcoming/past cut and the
 * offset in the JSON-LD.
 */

import { isSupportedTimeZone } from './collection-entry-date'

/** The `schemaType` values that make a collection an event collection. */
export const EVENT_SCHEMA_TYPES = ['Event', 'SportsEvent'] as const
export type EventSchemaType = (typeof EVENT_SCHEMA_TYPES)[number]

/** Is a collection with this `schemaType` an event collection? */
export function isEventSchemaType(value: unknown): value is EventSchemaType {
  return (EVENT_SCHEMA_TYPES as readonly string[]).includes(
    String(value ?? '').trim(),
  )
}

/**
 * The type an event entry publishes as. `SportsEvent` when the collection
 * says so, and also when the site's business is a sports one — a gym, a
 * track, a league — which is what a plain "Event" collection on such a site
 * almost always holds.
 */
export function resolveEventSchemaType(
  collectionSchemaType: unknown,
  businessType?: unknown,
): EventSchemaType {
  if (String(collectionSchemaType ?? '').trim() === 'SportsEvent') {
    return 'SportsEvent'
  }
  return SPORTS_BUSINESS_TYPES.has(String(businessType ?? '').trim())
    ? 'SportsEvent'
    : 'Event'
}

/** The LocalBusiness types (`local-business.ts`) that are sports businesses. */
const SPORTS_BUSINESS_TYPES: ReadonlySet<string> = new Set([
  'SportsActivityLocation',
])

export const COLLECTION_EVENT_STATUSES = [
  { value: 'scheduled', label: 'Scheduled', schema: 'EventScheduled' },
  { value: 'postponed', label: 'Postponed', schema: 'EventPostponed' },
  { value: 'canceled', label: 'Canceled', schema: 'EventCancelled' },
] as const
export type CollectionEventStatus =
  (typeof COLLECTION_EVENT_STATUSES)[number]['value']

/** Most prices one event lists. */
export const COLLECTION_EVENT_OFFERS_MAX = 10

/** The currency a price is in when the entry names none. */
export const COLLECTION_EVENT_CURRENCY_DEFAULT = 'USD'

export interface CollectionEventAddress {
  streetAddress?: string
  addressLocality?: string
  addressRegion?: string
  postalCode?: string
  addressCountry?: string
}

export interface CollectionEventOffer {
  /** What the price is for — "Adult", "Pit pass", "Entry per class". */
  label?: string
  /** The amount, in {@link CollectionEntryEvent.currency}. */
  price?: number
}

/** The `event` map on an entry of an event collection. */
export interface CollectionEntryEvent {
  /** `YYYY-MM-DD`, the day it starts where it happens. Required. */
  startDate: string
  /** `HH:mm`, 24-hour; blank for an all-day event. */
  startTime?: string
  /** `YYYY-MM-DD`; blank for an event that ends the day it starts. */
  endDate?: string
  /** `HH:mm`; blank to run to the end of its last day. */
  endTime?: string
  /** IANA zone of the place; blank reads in the site's zone. */
  timeZone?: string
  venueName?: string
  /** Blank fields fall back to the business address where one is needed. */
  address?: CollectionEventAddress
  offers?: CollectionEventOffer[]
  /** ISO 4217; blank is {@link COLLECTION_EVENT_CURRENCY_DEFAULT}. */
  currency?: string
  status?: CollectionEventStatus
  /** Where to register or buy tickets. */
  registrationUrl?: string
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

const dateText = (value: unknown): string => {
  const candidate = text(value, 10)
  const match = DATE.exec(candidate)
  if (!match) return ''
  const [, y, m, d] = match
  const probe = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  // `2026-02-31` parses; it is not a day.
  return probe.getUTCMonth() === Number(m) - 1 ? candidate : ''
}

const timeText = (value: unknown): string => {
  const candidate = text(value, 5)
  return TIME.test(candidate) ? candidate : ''
}

/** A link a visitor may follow: http(s) only. */
const linkText = (value: unknown): string => {
  const candidate = text(value, 2000)
  return /^https?:\/\/\S+$/i.test(candidate) ? candidate : ''
}

const priceNumber = (value: unknown): number | undefined => {
  const raw =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value.replace(/[$,\s]/g, ''))
        : Number.NaN
  if (!Number.isFinite(raw) || raw < 0) return undefined
  return Math.round(raw * 100) / 100
}

/**
 * The stored `event` map, sanitized — or `undefined` when it does not name a
 * start date, which is the one thing that makes an entry an event.
 *
 * Every reader goes through this, so a hand-edited document, an import or a
 * REST write can never put a malformed date into a page's structured data or
 * move an entry between lists by accident. Unknown keys are dropped.
 */
export function normalizeCollectionEntryEvent(
  value: unknown,
): CollectionEntryEvent | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const startDate = dateText(raw['startDate'])
  if (!startDate) return undefined
  const startTime = timeText(raw['startTime'])
  let endDate = dateText(raw['endDate'])
  // An end before the start is a typo, not an event that ends first.
  if (endDate && endDate < startDate) endDate = ''
  const endTime = timeText(raw['endTime'])
  const timeZone = text(raw['timeZone'], 64)
  const rawAddress =
    raw['address'] && typeof raw['address'] === 'object'
      ? (raw['address'] as Record<string, unknown>)
      : {}
  const address: CollectionEventAddress = {}
  const streetAddress = text(rawAddress['streetAddress'], 200)
  const addressLocality = text(rawAddress['addressLocality'], 120)
  const addressRegion = text(rawAddress['addressRegion'], 120)
  const postalCode = text(rawAddress['postalCode'], 40)
  const addressCountry = text(rawAddress['addressCountry'], 120)
  if (streetAddress) address.streetAddress = streetAddress
  if (addressLocality) address.addressLocality = addressLocality
  if (addressRegion) address.addressRegion = addressRegion
  if (postalCode) address.postalCode = postalCode
  if (addressCountry) address.addressCountry = addressCountry
  const offers = (Array.isArray(raw['offers']) ? raw['offers'] : [])
    .map((offer): CollectionEventOffer | null => {
      if (!offer || typeof offer !== 'object') return null
      const label = text((offer as Record<string, unknown>)['label'], 120)
      const price = priceNumber((offer as Record<string, unknown>)['price'])
      if (!label && price === undefined) return null
      return {
        ...(label ? { label } : {}),
        ...(price !== undefined ? { price } : {}),
      }
    })
    .filter((offer): offer is CollectionEventOffer => offer !== null)
    .slice(0, COLLECTION_EVENT_OFFERS_MAX)
  const currency = text(raw['currency'], 3).toUpperCase()
  // The British spelling a hand-typed or imported value may carry reads as
  // the stored one.
  const statusRaw = text(raw['status'], 20)
    .toLowerCase()
    .replace(/^cancelled$/, 'canceled')
  const status = COLLECTION_EVENT_STATUSES.find(
    (option) => option.value === statusRaw,
  )?.value
  const venueName = text(raw['venueName'], 200)
  const registrationUrl = linkText(raw['registrationUrl'])
  return {
    startDate,
    ...(startTime ? { startTime } : {}),
    ...(endDate ? { endDate } : {}),
    ...(endTime ? { endTime } : {}),
    ...(isSupportedTimeZone(timeZone) ? { timeZone } : {}),
    ...(venueName ? { venueName } : {}),
    ...(Object.keys(address).length ? { address } : {}),
    ...(offers.length ? { offers } : {}),
    ...(/^[A-Z]{3}$/.test(currency) ? { currency } : {}),
    ...(status ? { status } : {}),
    ...(registrationUrl ? { registrationUrl } : {}),
  }
}

/* ── Wall clock ↔ instant ───────────────────────────────────────────────── */

const offsetFormatters = new Map<string, Intl.DateTimeFormat>()

/** How far `zone` is ahead of UTC at `epochMs`, in ms. */
function zoneOffsetMs(epochMs: number, zone: string): number {
  let formatter = offsetFormatters.get(zone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    offsetFormatters.set(zone, formatter)
  }
  const parts: Record<string, number> = {}
  for (const part of formatter.formatToParts(new Date(epochMs))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  const asUtc = Date.UTC(
    parts['year'],
    parts['month'] - 1,
    parts['day'],
    parts['hour'],
    parts['minute'],
    parts['second'],
  )
  return asUtc - Math.floor(epochMs / 1000) * 1000
}

/**
 * The instant a wall-clock `date` + `time` names in `zone`. Two passes, so a
 * time on the far side of a daylight-saving change still lands on the offset
 * in force at that time rather than the one a day earlier.
 */
export function zonedWallClockToEpochMs(
  date: string,
  time: string,
  zone: string,
): number | undefined {
  const day = DATE.exec(date)
  if (!day) return undefined
  const clock = TIME.exec(time || '00:00')
  if (!clock) return undefined
  const guess = Date.UTC(
    Number(day[1]),
    Number(day[2]) - 1,
    Number(day[3]),
    Number(clock[1]),
    Number(clock[2]),
  )
  const safeZone = isSupportedTimeZone(zone) ? zone : 'UTC'
  const first = guess - zoneOffsetMs(guess, safeZone)
  const second = guess - zoneOffsetMs(first, safeZone)
  return second
}

const nextDay = (date: string): string => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

/** When an event starts and ends, as instants, in the zone it happens in. */
export interface CollectionEventWindow {
  startMs: number
  endMs: number
  /** No start time: the event is all of its days. */
  allDay: boolean
  zone: string
}

/**
 * The instants an event occupies.
 *
 * An event with no end runs to the end of its start day, and one whose end
 * names a day and no time runs to the end of that day — so a race day stays
 * "upcoming" until the day is over, which is what a visitor checking the
 * schedule that morning expects, rather than dropping into "past" at 9:01.
 */
export function collectionEventWindow(
  event: CollectionEntryEvent | undefined,
  siteTimeZone?: string,
): CollectionEventWindow | undefined {
  if (!event?.startDate) return undefined
  const zone =
    event.timeZone && isSupportedTimeZone(event.timeZone)
      ? event.timeZone
      : siteTimeZone && isSupportedTimeZone(siteTimeZone)
        ? siteTimeZone
        : 'UTC'
  const startMs = zonedWallClockToEpochMs(
    event.startDate,
    event.startTime ?? '',
    zone,
  )
  if (startMs === undefined) return undefined
  const lastDay = event.endDate || event.startDate
  let endMs =
    event.endTime
      ? zonedWallClockToEpochMs(lastDay, event.endTime, zone)
      : zonedWallClockToEpochMs(nextDay(lastDay), '00:00', zone)
  if (endMs === undefined || endMs < startMs) {
    endMs = zonedWallClockToEpochMs(nextDay(lastDay), '00:00', zone) ?? startMs
  }
  return { startMs, endMs, allDay: !event.startTime, zone }
}

/**
 * ISO 8601 for a wall clock in a zone: `2026-03-14T09:00:00-05:00`, or the
 * bare date for an all-day boundary — the two forms schema.org's `startDate`
 * and `endDate` accept.
 */
export function zonedIsoString(
  date: string,
  time: string | undefined,
  zone: string,
): string {
  if (!time) return date
  const epochMs = zonedWallClockToEpochMs(date, time, zone)
  if (epochMs === undefined) return date
  const offsetMinutes = Math.round(zoneOffsetMs(epochMs, zone) / 60000)
  const sign = offsetMinutes < 0 ? '-' : '+'
  const abs = Math.abs(offsetMinutes)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${date}T${time}:00${sign}${hh}:${mm}`
}

/* ── Lists ──────────────────────────────────────────────────────────────── */

/**
 * What a Collection Entries block shows of an event collection.
 *
 * `all` keeps the collection's own order, newest first — the default, and
 * what every block authored before this keeps doing. Every value is truthy:
 * a Besigner select cannot persist `''`, so an author who tried another
 * mode would have no way back (AGL-1453).
 */
export const COLLECTION_EVENT_SHOW_OPTIONS = [
  { value: 'all', label: 'All entries' },
  { value: 'upcoming', label: 'Upcoming events, soonest first' },
  { value: 'past', label: 'Past events, most recent first' },
  { value: 'next', label: 'Next upcoming event only' },
] as const
export type CollectionEventShow =
  (typeof COLLECTION_EVENT_SHOW_OPTIONS)[number]['value']

export function normalizeCollectionEventShow(
  value: unknown,
): CollectionEventShow {
  const wanted = String(value ?? '').trim()
  return (
    COLLECTION_EVENT_SHOW_OPTIONS.find((option) => option.value === wanted)
      ?.value ?? 'all'
  )
}

/** The fields {@link selectEventEntries} reads off an entry. */
export interface EventCarryingEntry {
  event?: CollectionEntryEvent | null
}

/**
 * The entries a date-driven list shows, in the order it shows them.
 *
 * `upcoming` is every event that has not ENDED, soonest start first; `past`
 * every one that has, latest start first; `next` the first upcoming one
 * alone. An entry with no event date belongs to neither list. `all` returns
 * the input untouched.
 *
 * `now` is an argument so the rule is testable and so one render cuts every
 * list at the same instant.
 */
export function selectEventEntries<T extends EventCarryingEntry>(
  entries: readonly T[],
  show: CollectionEventShow,
  now: number,
  siteTimeZone?: string,
): T[] {
  if (show === 'all') return [...entries]
  const timed = entries
    .map((entry) => ({
      entry,
      window: collectionEventWindow(
        normalizeCollectionEntryEvent(entry.event),
        siteTimeZone,
      ),
    }))
    .filter(
      (row): row is { entry: T; window: CollectionEventWindow } =>
        row.window !== undefined,
    )
  if (show === 'past') {
    return timed
      .filter((row) => row.window.endMs <= now)
      .sort((a, b) => b.window.startMs - a.window.startMs)
      .map((row) => row.entry)
  }
  const upcoming = timed
    .filter((row) => row.window.endMs > now)
    .sort((a, b) => a.window.startMs - b.window.startMs)
    .map((row) => row.entry)
  return show === 'next' ? upcoming.slice(0, 1) : upcoming
}

/**
 * The next instant at which some entry moves from Upcoming to Past — the
 * earliest end still ahead of `now` — or `undefined` when none will.
 *
 * A cached page holding a date-driven list is correct until exactly then, so
 * the render holds that page's cache window to it and no longer.
 */
export function nextEventBoundaryMs(
  entries: readonly EventCarryingEntry[],
  now: number,
  siteTimeZone?: string,
): number | undefined {
  let soonest: number | undefined
  for (const entry of entries) {
    const window = collectionEventWindow(
      normalizeCollectionEntryEvent(entry.event),
      siteTimeZone,
    )
    if (!window || window.endMs <= now) continue
    if (soonest === undefined || window.endMs < soonest) soonest = window.endMs
  }
  return soonest
}

/* ── Display values and tokens ──────────────────────────────────────────── */

const DISPLAY_LOCALE = 'en-US'

const formatDay = (epochMs: number, zone: string): string =>
  new Intl.DateTimeFormat(DISPLAY_LOCALE, {
    timeZone: zone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(epochMs))

const formatClock = (epochMs: number, zone: string): string =>
  new Intl.DateTimeFormat(DISPLAY_LOCALE, {
    timeZone: zone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(epochMs))

/** One line of a postal address: "12 Main St, Springfield, IL 62701". */
export function collectionEventAddressLine(
  address: CollectionEventAddress | undefined,
): string {
  if (!address) return ''
  const regionPostal = [address.addressRegion, address.postalCode]
    .filter(Boolean)
    .join(' ')
  return [
    address.streetAddress,
    address.addressLocality,
    regionPostal,
    address.addressCountry,
  ]
    .filter(Boolean)
    .join(', ')
}

/** "$20" or "$12.50" in the event's currency. */
export function formatCollectionEventPrice(
  price: number,
  currency?: string,
): string {
  if (price === 0) return 'Free'
  try {
    return new Intl.NumberFormat(DISPLAY_LOCALE, {
      style: 'currency',
      currency: currency || COLLECTION_EVENT_CURRENCY_DEFAULT,
      minimumFractionDigits: Number.isInteger(price) ? 0 : 2,
    }).format(price)
  } catch {
    return String(price)
  }
}

/** Every `{{entry.event*}}` token, so the catalog and the map share names. */
export const COLLECTION_EVENT_TOKEN_KEYS = [
  'entry.eventDates',
  'entry.eventStartDate',
  'entry.eventStartTime',
  'entry.eventEndDate',
  'entry.eventEndTime',
  'entry.eventStartIso',
  'entry.eventEndIso',
  'entry.eventVenue',
  'entry.eventAddress',
  'entry.eventPrice',
  'entry.eventPriceFrom',
  'entry.eventRegistrationUrl',
  'entry.eventStatus',
] as const

/**
 * The `{{entry.event*}}` values for one entry — every key present, blank when
 * the entry is not an event, so a token in a template never renders as
 * literal braces on an entry that lacks it.
 */
export function collectionEventTokens(
  value: unknown,
  siteTimeZone?: string,
): Record<(typeof COLLECTION_EVENT_TOKEN_KEYS)[number], string> {
  const tokens = Object.fromEntries(
    COLLECTION_EVENT_TOKEN_KEYS.map((key) => [key, '']),
  ) as Record<(typeof COLLECTION_EVENT_TOKEN_KEYS)[number], string>
  const event = normalizeCollectionEntryEvent(value)
  const window = collectionEventWindow(event, siteTimeZone)
  if (!event || !window) return tokens
  const { zone } = window
  const startDay = formatDay(window.startMs, zone)
  const lastDay = event.endDate || event.startDate
  const lastDayLabel =
    lastDay === event.startDate
      ? startDay
      : formatDay(
          zonedWallClockToEpochMs(lastDay, '12:00', zone) ?? window.endMs,
          zone,
        )
  const startTime = event.startTime ? formatClock(window.startMs, zone) : ''
  const endTime = event.endTime ? formatClock(window.endMs, zone) : ''
  tokens['entry.eventStartDate'] = startDay
  tokens['entry.eventStartTime'] = startTime
  tokens['entry.eventEndDate'] = lastDayLabel
  tokens['entry.eventEndTime'] = endTime
  tokens['entry.eventDates'] =
    lastDayLabel === startDay
      ? [startDay, [startTime, endTime].filter(Boolean).join(' – ')]
          .filter(Boolean)
          .join(', ')
      : `${startDay} – ${lastDayLabel}`
  tokens['entry.eventStartIso'] = zonedIsoString(
    event.startDate,
    event.startTime,
    zone,
  )
  tokens['entry.eventEndIso'] = zonedIsoString(lastDay, event.endTime, zone)
  tokens['entry.eventVenue'] = event.venueName ?? ''
  const addressLine = collectionEventAddressLine(event.address)
  tokens['entry.eventAddress'] = addressLine
  const offers = event.offers ?? []
  tokens['entry.eventPrice'] = offers
    .map((offer) =>
      [
        offer.label,
        offer.price !== undefined
          ? formatCollectionEventPrice(offer.price, event.currency)
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    )
    .join(' · ')
  const prices = offers
    .map((offer) => offer.price)
    .filter((price): price is number => price !== undefined)
  tokens['entry.eventPriceFrom'] = prices.length
    ? formatCollectionEventPrice(Math.min(...prices), event.currency)
    : ''
  tokens['entry.eventRegistrationUrl'] = event.registrationUrl ?? ''
  tokens['entry.eventStatus'] =
    COLLECTION_EVENT_STATUSES.find(
      (option) => option.value === (event.status ?? 'scheduled'),
    )?.label ?? ''
  return tokens
}

/* ── Structured data ────────────────────────────────────────────────────── */

export interface CollectionEventJsonLdOptions {
  /** The entry's stored `event` map. */
  event: unknown
  /** `Event` or `SportsEvent` — see {@link resolveEventSchemaType}. */
  type: EventSchemaType
  name: string
  description?: string
  /** The entry's own absolute URL — its canonical. */
  url?: string
  /** Absolute image URLs (the cover). */
  images?: string[]
  /** The site's zone, for an event that names none. */
  siteTimeZone?: string
  /**
   * The business that runs the event: its name, url and logo. The site
   * entity, as the page's own `Organization` node describes it.
   */
  organizer?: { '@type'?: string; name?: string; url?: string; logo?: string }
  /**
   * The business address, used field by field where the event's own venue
   * address is blank — most events of a small promoter happen at the same
   * place the business is listed at.
   */
  fallbackAddress?: CollectionEventAddress
  /** The page language. */
  inLanguage?: string
}

/**
 * The page's `Event` / `SportsEvent` node, or `undefined` when the entry has
 * no event date (an entry that is not an event publishes nothing claiming it
 * is one).
 *
 * Built for Google's event results and for assistants answering "when is the
 * next race": `startDate`/`endDate` with the zone's offset, `location` as a
 * `Place` with a `PostalAddress`, the business as `organizer`, `offers` with
 * a price and currency, `eventStatus`, `eventAttendanceMode`, `image`, `url`.
 */
export function collectionEventJsonLd(
  options: CollectionEventJsonLdOptions,
): Record<string, unknown> | undefined {
  const event = normalizeCollectionEntryEvent(options.event)
  const window = collectionEventWindow(event, options.siteTimeZone)
  if (!event || !window) return undefined
  const { zone } = window
  const lastDay = event.endDate || event.startDate
  // A street from the business but a town from the event would be an
  // address nobody wrote, so the fallback applies only when the event gives
  // no address of its own at all.
  const address = event.address ? event.address : options.fallbackAddress
  const addressFields = Object.entries(address ?? {}).filter(
    ([, fieldValue]) => typeof fieldValue === 'string' && fieldValue,
  )
  const placeName = event.venueName || options.organizer?.name
  const location =
    placeName || addressFields.length
      ? {
          '@type': 'Place',
          ...(placeName ? { name: placeName } : {}),
          ...(addressFields.length
            ? {
                address: {
                  '@type': 'PostalAddress',
                  ...Object.fromEntries(addressFields),
                },
              }
            : {}),
        }
      : undefined
  const currency = event.currency || COLLECTION_EVENT_CURRENCY_DEFAULT
  const offerUrl = event.registrationUrl || options.url
  const offers = (event.offers ?? [])
    .filter((offer) => offer.price !== undefined)
    .map((offer) => ({
      '@type': 'Offer',
      ...(offer.label ? { name: offer.label } : {}),
      price: (offer.price as number).toFixed(2),
      priceCurrency: currency,
      ...(offerUrl ? { url: offerUrl } : {}),
      availability: 'https://schema.org/InStock',
    }))
  const statusSchema =
    COLLECTION_EVENT_STATUSES.find(
      (option) => option.value === (event.status ?? 'scheduled'),
    )?.schema ?? 'EventScheduled'
  const organizer = options.organizer?.name
    ? {
        '@type': options.organizer['@type'] || 'Organization',
        name: options.organizer.name,
        ...(options.organizer.url ? { url: options.organizer.url } : {}),
        ...(options.organizer.logo ? { logo: options.organizer.logo } : {}),
      }
    : undefined
  const images = (options.images ?? []).filter(Boolean)
  return {
    '@context': 'https://schema.org',
    '@type': options.type,
    name: options.name,
    ...(options.description ? { description: options.description } : {}),
    startDate: zonedIsoString(event.startDate, event.startTime, zone),
    endDate: zonedIsoString(lastDay, event.endTime, zone),
    eventStatus: `https://schema.org/${statusSchema}`,
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    ...(location ? { location } : {}),
    ...(images.length ? { image: images } : {}),
    ...(options.url ? { url: options.url } : {}),
    ...(organizer ? { organizer } : {}),
    ...(offers.length === 1
      ? { offers: offers[0] }
      : offers.length
        ? { offers }
        : {}),
    ...(options.inLanguage ? { inLanguage: options.inLanguage } : {}),
  }
}
