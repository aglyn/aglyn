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
  collectionEventTokens,
  collectionEventWindow,
  isEventSchemaType,
  nextEventBoundaryMs,
  normalizeCollectionEntryEvent,
  normalizeCollectionEventShow,
  resolveEventSchemaType,
  selectEventEntries,
  zonedIsoString,
} from './collection-event'
import { collectionEventJsonLd } from './collection-event-json-ld'
import {
  COLLECTION_EVENT_LIST_DEFAULT_LIMIT,
  collectionEntryTokens,
  expandCollectionEntries,
} from './collection-entries'

const CHICAGO = 'America/Chicago'

describe('normalizeCollectionEntryEvent (AGL-4292)', () => {
  it('is undefined without a start date, so an article is never an event', () => {
    expect(normalizeCollectionEntryEvent(undefined)).toBeUndefined()
    expect(normalizeCollectionEntryEvent({ venueName: 'Arena' })).toBeUndefined()
    expect(normalizeCollectionEntryEvent({ startDate: '2026-02-31' })).toBeUndefined()
    expect(normalizeCollectionEntryEvent({ startDate: 'March 14' })).toBeUndefined()
  })

  it('keeps valid fields and drops malformed ones', () => {
    expect(
      normalizeCollectionEntryEvent({
        startDate: '2026-03-14',
        startTime: '25:00',
        endDate: '2026-03-13',
        timeZone: 'Not/AZone',
        status: 'Cancelled',
        currency: 'usd',
        registrationUrl: 'javascript:alert(1)',
        offers: [{ label: 'Adult', price: '$20' }, { price: -1 }, {}, 'x'],
        address: { addressLocality: ' Springfield ', other: 'x' },
        extra: 'dropped',
      }),
    ).toEqual({
      startDate: '2026-03-14',
      status: 'canceled',
      currency: 'USD',
      offers: [{ label: 'Adult', price: 20 }],
      address: { addressLocality: 'Springfield' },
    })
  })
})

describe('event windows and ISO dates', () => {
  it('reads the wall clock in the event zone, across daylight saving', () => {
    // March 14 2026 is after the US DST change (March 8): CDT, -05:00.
    expect(zonedIsoString('2026-03-14', '09:00', CHICAGO)).toBe(
      '2026-03-14T09:00:00-05:00',
    )
    // January is CST, -06:00.
    expect(zonedIsoString('2026-01-10', '19:30', CHICAGO)).toBe(
      '2026-01-10T19:30:00-06:00',
    )
    // All-day boundaries are bare dates.
    expect(zonedIsoString('2026-01-10', undefined, CHICAGO)).toBe('2026-01-10')
  })

  it('runs an event with no end to the end of its start day', () => {
    const window = collectionEventWindow(
      { startDate: '2026-03-14', startTime: '09:00', timeZone: CHICAGO },
      'UTC',
    )
    expect(new Date(window!.startMs).toISOString()).toBe('2026-03-14T14:00:00.000Z')
    expect(new Date(window!.endMs).toISOString()).toBe('2026-03-15T05:00:00.000Z')
    expect(window!.allDay).toBe(false)
  })

  it('falls back to the site zone when the event names none', () => {
    const window = collectionEventWindow({ startDate: '2026-01-10' }, CHICAGO)
    expect(new Date(window!.startMs).toISOString()).toBe('2026-01-10T06:00:00.000Z')
    expect(window!.allDay).toBe(true)
  })
})

describe('selectEventEntries — Upcoming / Past / Next (AGL-4292)', () => {
  const event = (startDate: string, extra: Record<string, unknown> = {}) => ({
    startDate,
    timeZone: CHICAGO,
    ...extra,
  })
  const entries = [
    { slug: 'article' },
    { slug: 'april', event: event('2026-04-11') },
    { slug: 'jan', event: event('2026-01-10') },
    { slug: 'march', event: event('2026-03-14', { endDate: '2026-03-15' }) },
    { slug: 'dec', event: event('2025-12-05') },
  ]
  // Saturday March 14 2026, noon in Chicago: the March event is under way.
  const now = Date.parse('2026-03-14T17:00:00Z')

  it('lists events that have not ended, soonest first', () => {
    expect(
      selectEventEntries(entries, 'upcoming', now, 'UTC').map((e) => e.slug),
    ).toEqual(['march', 'april'])
  })

  it('lists past events most recent first, and never an undated entry', () => {
    expect(
      selectEventEntries(entries, 'past', now, 'UTC').map((e) => e.slug),
    ).toEqual(['jan', 'dec'])
  })

  it('next is the first upcoming event alone', () => {
    expect(
      selectEventEntries(entries, 'next', now, 'UTC').map((e) => e.slug),
    ).toEqual(['march'])
  })

  it('moves an event to past the moment its last day ends', () => {
    const afterMarch = Date.parse('2026-03-16T05:00:00Z') // Mar 16 00:00 CDT
    expect(
      selectEventEntries(entries, 'next', afterMarch, 'UTC').map((e) => e.slug),
    ).toEqual(['april'])
    expect(
      selectEventEntries(entries, 'past', afterMarch, 'UTC').map((e) => e.slug),
    ).toEqual(['march', 'jan', 'dec'])
  })

  it('all keeps the input order and entries', () => {
    expect(selectEventEntries(entries, 'all', now)).toEqual(entries)
    expect(normalizeCollectionEventShow('')).toBe('all')
    expect(normalizeCollectionEventShow('bogus')).toBe('all')
    expect(normalizeCollectionEventShow('next')).toBe('next')
  })

  it('names the next boundary as the earliest end still ahead', () => {
    expect(new Date(nextEventBoundaryMs(entries, now, 'UTC')!).toISOString()).toBe(
      '2026-03-16T05:00:00.000Z',
    )
    expect(nextEventBoundaryMs(entries, Date.parse('2027-01-01'), 'UTC')).toBeUndefined()
  })
})

describe('expandCollectionEntries with Show (AGL-4292)', () => {
  it('repeats the next upcoming entry only, with its event tokens', () => {
    const nodes = {
      list: {
        $id: 'list',
        componentId: 'collectionEntries',
        props: { collectionSlug: 'races', show: 'next' },
        nodes: ['card'],
      },
      card: {
        $id: 'card',
        componentId: 'text',
        parentId: 'list',
        props: { children: '{{entry.title}} — {{entry.eventDates}}' },
      },
    } as any
    const out = expandCollectionEntries(
      nodes,
      {
        races: {
          slug: 'races',
          entries: [
            { title: 'Spring Race', slug: 'spring', event: { startDate: '2026-04-11', startTime: '10:00', timeZone: CHICAGO } },
            { title: 'Winter Race', slug: 'winter', event: { startDate: '2026-01-10', timeZone: CHICAGO } },
          ],
        },
      },
      undefined,
      'UTC',
      Date.parse('2026-03-01T00:00:00Z'),
    ) as any
    expect(out.list.nodes).toHaveLength(1)
    expect(out[out.list.nodes[0]].props.children).toBe(
      'Spring Race — Sat, Apr 11, 2026, 10:00 AM',
    )
  })
})

describe('a long event list stays short (AGL-4292)', () => {
  // Twelve races, one a week from 2026-04-04, all still ahead.
  const races = Array.from({ length: 12 }, (_, index) => ({
    title: `Round ${index + 1}`,
    slug: `round-${index + 1}`,
    event: {
      startDate: new Date(Date.UTC(2026, 3, 4 + index * 7))
        .toISOString()
        .slice(0, 10),
      timeZone: CHICAGO,
    },
  }))
  const expand = (props: Record<string, unknown>, extraTemplate = false) =>
    expandCollectionEntries(
      {
        list: {
          $id: 'list',
          componentId: 'collectionEntries',
          props: { collectionSlug: 'races', ...props },
          nodes: extraTemplate ? ['card', 'rule'] : ['card'],
        },
        card: {
          $id: 'card',
          componentId: 'text',
          parentId: 'list',
          props: { children: '{{entry.title}}' },
        },
        rule: { $id: 'rule', componentId: 'divider', parentId: 'list', props: {} },
      } as any,
      { races: { slug: 'races', entries: races } },
      undefined,
      'UTC',
      Date.parse('2026-03-01T00:00:00Z'),
    ) as any
  const titles = (out: any) =>
    out.list.nodes
      .map((id: string) => out[id].props.children)
      .filter(Boolean)

  it('shows the compact default on an Upcoming list with no limit', () => {
    const out = expand({ show: 'upcoming' })
    expect(COLLECTION_EVENT_LIST_DEFAULT_LIMIT).toBe(5)
    expect(titles(out)).toEqual(['Round 1', 'Round 2', 'Round 3', 'Round 4', 'Round 5'])
    expect(out.list.props).not.toHaveProperty('loadMoreShown')
    expect(out.list.props).not.toHaveProperty('seeAllHref')
  })

  it('takes the owner\'s limit, as typed in the number field', () => {
    expect(titles(expand({ show: 'upcoming', entriesLimit: '3' }))).toEqual([
      'Round 1',
      'Round 2',
      'Round 3',
    ])
    expect(titles(expand({ show: 'upcoming', entriesLimit: 8 }))).toHaveLength(8)
  })

  it('leaves an All entries list unlimited, as before', () => {
    expect(titles(expand({}))).toHaveLength(12)
  })

  it('pages by the limit when Load more is on, holding every entry', () => {
    const out = expand({ show: 'upcoming', entriesLimit: '4', loadMore: true }, true)
    expect(titles(out)).toHaveLength(12)
    expect(out.list.props.loadMoreShown).toBe(4)
    // A card and a divider per entry: the component reveals whole groups.
    expect(out.list.props.loadMoreGroup).toBe(2)
    expect(out.list.nodes).toHaveLength(24)
  })

  it('stamps no Load more when everything already fits', () => {
    const out = expand({ show: 'upcoming', entriesLimit: '20', loadMore: true })
    expect(titles(out)).toHaveLength(12)
    expect(out.list.props).not.toHaveProperty('loadMoreShown')
  })

  it('leaves paging to Entries per page when both are set', () => {
    const out = expand({ show: 'upcoming', perPage: '6', loadMore: true })
    expect(titles(out)).toHaveLength(6)
    expect(out.list.props).not.toHaveProperty('loadMoreShown')
  })

  it("links See all to the collection's own list page", () => {
    const out = expand({ show: 'upcoming', seeAll: true })
    expect(out.list.props.seeAllHref).toBe('/races')
    expect(titles(out)).toHaveLength(5)
  })
})

describe('collectionEventTokens', () => {
  it('fills every event token, and blanks them on an article', () => {
    const tokens = collectionEventTokens(
      {
        startDate: '2026-03-14',
        startTime: '09:00',
        endDate: '2026-03-15',
        endTime: '17:00',
        timeZone: CHICAGO,
        venueName: 'Riverside Arena',
        address: { streetAddress: '1 Main St', addressLocality: 'Springfield', addressRegion: 'IL', postalCode: '62701' },
        offers: [{ label: 'Adult', price: 20 }, { label: 'Kids', price: 10 }],
        registrationUrl: 'https://example.com/register',
        status: 'postponed',
      },
      'UTC',
    )
    expect(tokens).toMatchObject({
      'entry.eventDates': 'Sat, Mar 14, 2026 – Sun, Mar 15, 2026',
      'entry.eventStartTime': '9:00 AM',
      'entry.eventEndTime': '5:00 PM',
      'entry.eventStartIso': '2026-03-14T09:00:00-05:00',
      'entry.eventEndIso': '2026-03-15T17:00:00-05:00',
      'entry.eventVenue': 'Riverside Arena',
      'entry.eventAddress': '1 Main St, Springfield, IL 62701',
      'entry.eventPrice': 'Adult $20 · Kids $10',
      'entry.eventPriceFrom': '$10',
      'entry.eventRegistrationUrl': 'https://example.com/register',
      'entry.eventStatus': 'Postponed',
    })
    const blank = collectionEntryTokens({ title: 'Post', slug: 'post' }, 'blog')
    expect(blank['entry.eventDates']).toBe('')
    expect(blank['entry.eventRegistrationUrl']).toBe('')
  })
})

describe('collectionEventJsonLd (AGL-4292)', () => {
  const base = {
    type: 'Event' as const,
    name: 'Spring Race',
    description: 'Round one of the series.',
    url: 'https://example.com/races/spring',
    images: ['https://example.com/cover.jpg'],
    siteTimeZone: 'UTC',
    organizer: {
      '@type': 'Organization',
      name: 'Example Racing',
      url: 'https://example.com',
      logo: 'https://example.com/logo.png',
    },
    fallbackAddress: {
      streetAddress: '9 Office Rd',
      addressLocality: 'Springfield',
      addressRegion: 'IL',
    },
    inLanguage: 'en-US',
  }

  it('builds a complete Event from the entry fields', () => {
    expect(
      collectionEventJsonLd({
        ...base,
        event: {
          startDate: '2026-04-11',
          startTime: '10:00',
          endTime: '18:00',
          timeZone: CHICAGO,
          venueName: 'Riverside Arena',
          address: { streetAddress: '1 Main St', addressLocality: 'Springfield', addressRegion: 'IL', postalCode: '62701', addressCountry: 'US' },
          offers: [{ label: 'Adult', price: 20 }, { label: 'Kids', price: 10 }],
          registrationUrl: 'https://example.com/register',
        },
      }),
    ).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: 'Spring Race',
      description: 'Round one of the series.',
      startDate: '2026-04-11T10:00:00-05:00',
      endDate: '2026-04-11T18:00:00-05:00',
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      location: {
        '@type': 'Place',
        name: 'Riverside Arena',
        address: {
          '@type': 'PostalAddress',
          streetAddress: '1 Main St',
          addressLocality: 'Springfield',
          addressRegion: 'IL',
          postalCode: '62701',
          addressCountry: 'US',
        },
      },
      image: ['https://example.com/cover.jpg'],
      url: 'https://example.com/races/spring',
      organizer: {
        '@type': 'Organization',
        name: 'Example Racing',
        url: 'https://example.com',
        logo: 'https://example.com/logo.png',
      },
      offers: [
        {
          '@type': 'Offer',
          name: 'Adult',
          price: '20.00',
          priceCurrency: 'USD',
          url: 'https://example.com/register',
          availability: 'https://schema.org/InStock',
        },
        {
          '@type': 'Offer',
          name: 'Kids',
          price: '10.00',
          priceCurrency: 'USD',
          url: 'https://example.com/register',
          availability: 'https://schema.org/InStock',
        },
      ],
      inLanguage: 'en-US',
    })
  })

  it('uses the business address and name when the event gives no venue', () => {
    const ld = collectionEventJsonLd({
      ...base,
      event: { startDate: '2026-04-11', status: 'canceled' },
    })!
    expect(ld['startDate']).toBe('2026-04-11')
    expect(ld['endDate']).toBe('2026-04-11')
    expect(ld['eventStatus']).toBe('https://schema.org/EventCancelled')
    expect(ld['location']).toEqual({
      '@type': 'Place',
      name: 'Example Racing',
      address: {
        '@type': 'PostalAddress',
        streetAddress: '9 Office Rd',
        addressLocality: 'Springfield',
        addressRegion: 'IL',
      },
    })
    expect(ld['offers']).toBeUndefined()
  })

  it('publishes a single price as one Offer', () => {
    const ld = collectionEventJsonLd({
      ...base,
      event: { startDate: '2026-04-11', offers: [{ price: 0 }], currency: 'CAD' },
    })!
    expect(ld['offers']).toMatchObject({ price: '0.00', priceCurrency: 'CAD', url: base.url })
  })

  it('publishes nothing for an entry with no event date', () => {
    expect(collectionEventJsonLd({ ...base, event: {} })).toBeUndefined()
  })
})

describe('event schema types', () => {
  it('knows which collections are event collections', () => {
    expect(isEventSchemaType('Event')).toBe(true)
    expect(isEventSchemaType('SportsEvent')).toBe(true)
    expect(isEventSchemaType('BlogPosting')).toBe(false)
  })

  it('publishes SportsEvent when chosen, or when the business is a sports one', () => {
    expect(resolveEventSchemaType('SportsEvent')).toBe('SportsEvent')
    expect(resolveEventSchemaType('Event', 'SportsActivityLocation')).toBe('SportsEvent')
    expect(resolveEventSchemaType('Event', 'Restaurant')).toBe('Event')
  })
})
