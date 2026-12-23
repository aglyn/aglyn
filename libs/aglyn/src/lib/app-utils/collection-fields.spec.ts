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
  COLLECTION_SORT_BUILT_IN_OPTIONS,
  COLLECTION_SORT_OWN_ORDER,
} from './collection-element-options'
import {
  COLLECTION_ENTRIES_COMPONENT_ID,
  collectionEntryTokens,
  expandCollectionEntries,
} from './collection-entries'
import {
  COLLECTION_ENTRY_BUILT_IN_FIELD_NAMES,
  COLLECTION_FIELDS_MAX,
  type CollectionFieldDefinition,
  collectionEntryFieldTokens,
  collectionFieldNameFromLabel,
  collectionFieldNameProblem,
  normalizeCollectionEntryFields,
  normalizeCollectionFieldDefinitions,
  sortCollectionEntries,
} from './collection-fields'
import {
  NEXT_EVENT_TOKEN_PATTERN,
  nextEventValues,
  resolveNextEventText,
} from './next-event-tokens'

const FIELDS: CollectionFieldDefinition[] = [
  { name: 'raceClass', label: 'Class', type: 'text' },
  { name: 'laps', label: 'Laps', type: 'number' },
  { name: 'gatesOpen', label: 'Gates open', type: 'date' },
  { name: 'resultsUrl', label: 'Results', type: 'link' },
  { name: 'sponsorLogo', label: 'Sponsor logo', type: 'image' },
]

describe('collection fields: definitions', () => {
  it('names a field from its label', () => {
    expect(collectionFieldNameFromLabel('Race class')).toBe('raceClass')
    expect(collectionFieldNameFromLabel('  Gate #2 opens! ')).toBe('gate2Opens')
    expect(collectionFieldNameFromLabel('Café hours')).toBe('cafeHours')
    expect(collectionFieldNameFromLabel('2024 season')).toBe('season')
  })

  it('refuses bad, built-in, event-family and duplicate names', () => {
    expect(collectionFieldNameProblem('raceClass')).toBeUndefined()
    expect(collectionFieldNameProblem('')).toMatch(/name/)
    expect(collectionFieldNameProblem('Race')).toMatch(/lowercase/)
    expect(collectionFieldNameProblem('race-class')).toMatch(/letters/)
    expect(collectionFieldNameProblem('title')).toMatch(/built-in/)
    expect(collectionFieldNameProblem('eventVenue')).toMatch(/built-in/)
    expect(collectionFieldNameProblem('eventual')).toMatch(/built-in/)
    expect(collectionFieldNameProblem('laps', ['Laps'])).toMatch(/already/)
  })

  it('reserves every built-in {{entry.*}} token name', () => {
    const builtIn = Object.keys(
      collectionEntryTokens({ title: 'x', slug: 'x' }, 'blog'),
    ).map((key) => key.replace(/^entry\./, ''))
    for (const name of builtIn) {
      expect(collectionFieldNameProblem(name)).toBeDefined()
    }
    expect(COLLECTION_ENTRY_BUILT_IN_FIELD_NAMES).toContain('exists')
  })

  it('also reserves the built-in Sort by names', () => {
    for (const option of COLLECTION_SORT_BUILT_IN_OPTIONS) {
      expect(collectionFieldNameProblem(option.value)).toBeDefined()
    }
  })

  it('sanitizes stored definitions: drops invalid, keeps order, caps', () => {
    expect(
      normalizeCollectionFieldDefinitions([
        { name: 'laps', label: ' Laps ', type: 'number' },
        { name: 'title', label: 'Title', type: 'text' },
        { name: 'laps', label: 'Again', type: 'text' },
        { name: 'sponsor', type: 'bogus' },
        null,
        'x',
      ]),
    ).toEqual([
      { name: 'laps', label: 'Laps', type: 'number' },
      { name: 'sponsor', label: 'sponsor', type: 'text' },
    ])
    expect(normalizeCollectionFieldDefinitions('nope')).toEqual([])
    const many = Array.from({ length: 40 }, (_, index) => ({
      name: `f${index}`,
      type: 'text',
    }))
    expect(normalizeCollectionFieldDefinitions(many)).toHaveLength(
      COLLECTION_FIELDS_MAX,
    )
  })
})

describe('collection fields: entry values', () => {
  it('keeps each value as its type stores it', () => {
    expect(
      normalizeCollectionEntryFields(
        {
          raceClass: ' 250 Pro ',
          laps: '12',
          gatesOpen: '2027-02-30',
          resultsUrl: '',
          sponsorLogo: 'media:org/abc',
          stray: 'kept only without definitions',
        },
        FIELDS,
      ),
    ).toEqual({ raceClass: '250 Pro', laps: 12, sponsorLogo: 'media:org/abc' })
  })

  it('without definitions keeps primitive values under valid names', () => {
    expect(
      normalizeCollectionEntryFields({
        laps: 12,
        raceClass: 'Pro',
        'bad-name': 'x',
        nested: { a: 1 },
        nan: Number.NaN,
      }),
    ).toEqual({ laps: 12, raceClass: 'Pro' })
  })

  it('renders {{entry.<name>}}: every declared field present, dates as dates', () => {
    expect(
      collectionEntryFieldTokens({ laps: 12, gatesOpen: '2027-03-06' }, FIELDS),
    ).toEqual({
      'entry.raceClass': '',
      'entry.laps': '12',
      'entry.gatesOpen': 'Mar 6, 2027',
      'entry.resultsUrl': '',
      'entry.sponsorLogo': '',
    })
  })

  it('rides the full entry token map, and never shadows a built-in', () => {
    const tokens = collectionEntryTokens(
      { title: 'Opener', slug: 'opener', fields: { laps: 12, title: 'nope' } as any },
      'races',
      undefined,
      'UTC',
    )
    expect(tokens['entry.laps']).toBe('12')
    expect(tokens['entry.title']).toBe('Opener')
  })
})

describe('collection fields: next event', () => {
  const ENTRIES = [
    {
      title: 'Opener',
      slug: 'opener',
      event: { startDate: '2027-03-06', timeZone: 'UTC' },
      fields: { raceClass: 'Amateur', laps: 8 },
    },
    {
      title: 'Round Two',
      slug: 'round-two',
      event: { startDate: '2027-03-13', timeZone: 'UTC' },
      fields: { laps: 10 },
    },
  ] as any[]

  it('accepts field names with digits in the token', () => {
    expect(
      new RegExp(NEXT_EVENT_TOKEN_PATTERN.source).test('{{next.races.round2Class}}'),
    ).toBe(true)
  })

  it('fills {{next.<collection>.<field>}} from the next event, blank when it has none', () => {
    const values = {
      races: nextEventValues('races', ENTRIES, Date.parse('2027-03-07T12:00:00Z'), 'UTC', FIELDS),
    }
    expect(
      resolveNextEventText(
        '{{next.races.title}}: {{next.races.laps}} laps [{{next.races.raceClass}}]',
        values,
      ),
    ).toBe('Round Two: 10 laps []')
  })
})

describe('collection fields: sort', () => {
  const entries: Array<{
    title: string
    publishedAt: { seconds: number } | null
    fields?: Record<string, string | number>
  }> = [
    { title: 'Bravo', publishedAt: { seconds: 300 }, fields: { laps: 10, gatesOpen: '2027-05-01' } },
    { title: 'alpha', publishedAt: { seconds: 100 }, fields: { laps: 2 } },
    { title: 'Charlie', publishedAt: { seconds: 200 }, fields: { laps: 30, gatesOpen: '2027-04-01' } },
    { title: 'Delta', publishedAt: null },
  ]
  const titles = (list: Array<{ title?: string }>) => list.map((entry) => entry.title)

  it('sorts by a number field numerically, empties last either way', () => {
    expect(titles(sortCollectionEntries(entries, 'laps', 'asc', { definitions: FIELDS }))).toEqual(
      ['alpha', 'Bravo', 'Charlie', 'Delta'],
    )
    expect(titles(sortCollectionEntries(entries, 'laps', 'desc', { definitions: FIELDS }))).toEqual(
      ['Charlie', 'Bravo', 'alpha', 'Delta'],
    )
  })

  it('sorts by a date field and by built-ins', () => {
    expect(
      titles(sortCollectionEntries(entries, 'gatesOpen', 'asc', { definitions: FIELDS })),
    ).toEqual(['Charlie', 'Bravo', 'alpha', 'Delta'])
    expect(titles(sortCollectionEntries(entries, 'title', 'asc'))).toEqual([
      'alpha',
      'Bravo',
      'Charlie',
      'Delta',
    ])
    expect(titles(sortCollectionEntries(entries, 'publishedAt', 'desc'))).toEqual([
      'Bravo',
      'Charlie',
      'alpha',
      'Delta',
    ])
  })

  it('leaves the order alone for a blank or invalid field, and never mutates', () => {
    const before = titles(entries)
    expect(titles(sortCollectionEntries(entries, '', 'asc'))).toEqual(before)
    // The saved "Collection order" choice, whatever direction is left behind.
    expect(titles(sortCollectionEntries(entries, COLLECTION_SORT_OWN_ORDER, 'desc'))).toEqual(
      before,
    )
    expect(COLLECTION_ENTRY_BUILT_IN_FIELD_NAMES).toContain(COLLECTION_SORT_OWN_ORDER)
    expect(titles(sortCollectionEntries(entries, 'not a name', 'asc'))).toEqual(before)
    sortCollectionEntries(entries, 'title', 'desc')
    expect(titles(entries)).toEqual(before)
  })

  it('a Collection Entries block applies Sort by before its limit', () => {
    const nodes: Record<string, any> = {
      list: {
        $id: 'list',
        componentId: COLLECTION_ENTRIES_COMPONENT_ID,
        props: { collectionSlug: 'races', sortBy: 'laps', sortDirection: 'desc', entriesLimit: 2 },
        nodes: ['card'],
      },
      card: { $id: 'card', componentId: 'text', parentId: 'list', props: { text: '{{entry.title}} {{entry.laps}}' } },
    }
    const expanded = expandCollectionEntries(nodes as any, {
      races: { slug: 'races', entries: entries as any, fieldDefinitions: FIELDS },
    })
    const texts = (expanded['list'].nodes as string[]).map(
      (id) => (expanded[id].props as any).text,
    )
    expect(texts).toEqual(['Charlie 30', 'Bravo 10'])
  })
})
