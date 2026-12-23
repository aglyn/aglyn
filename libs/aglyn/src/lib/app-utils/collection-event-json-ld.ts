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

/*
  An event page's structured data. Its own module because only the server
  builds it: the entries module that every collection element reads a constant
  from imports `collection-event`, so what lives there weighs on published
  pages (`check:tenant-wire-weight`).
*/

import {
  COLLECTION_EVENT_CURRENCY_DEFAULT,
  COLLECTION_EVENT_STATUSES,
  type CollectionEventAddress,
  collectionEventWindow,
  type EventSchemaType,
  normalizeCollectionEntryEvent,
  zonedIsoString,
} from './collection-event'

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
