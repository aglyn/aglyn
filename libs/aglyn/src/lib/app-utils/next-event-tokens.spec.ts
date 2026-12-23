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
  nextEventTokensChangeAt,
  nextEventTokenSlugs,
  nextEventValues,
  resolveNextEventText,
  resolveNodesNextEventTokens,
} from './next-event-tokens'

const ENTRIES = [
  { $id: 'a', title: 'Opener', slug: 'opener', event: { startDate: '2027-03-06', timeZone: 'UTC' } },
  { $id: 'b', title: 'Round Two', slug: 'round-two', event: { startDate: '2027-03-13', timeZone: 'UTC' } },
  { $id: 'c', title: 'Finale', slug: 'finale', event: { startDate: '2027-03-20', timeZone: 'UTC' } },
] as any[]

const at = (iso: string) => Date.parse(iso)

describe('next-event tokens (AGL-4292)', () => {
  it('finds the collections a tree names, anywhere in its props', () => {
    const slugs = nextEventTokenSlugs({
      header: { props: { label: 'Next: {{next.races.title}}', href: '{{next.races.url}}' } },
      footer: { props: { items: [{ text: '{{next.classes.eventDates}}' }] } },
      other: { props: { text: '{{entry.title}} {{host.name}}' } },
    })
    expect([...slugs].sort()).toEqual(['classes', 'races'])
  })

  it('reads the next upcoming event, and moves on once it ends', () => {
    const before = nextEventValues('races', ENTRIES, at('2027-03-07T12:00:00Z'), 'UTC')
    expect(before?.title).toBe('Round Two')
    expect(before?.url).toBe('/races/round-two')
    expect(before?.eventDates).toBeTruthy()
    // An all-day event runs to the end of its day, then the next one is up.
    expect(
      nextEventValues('races', ENTRIES, at('2027-03-13T23:00:00Z'), 'UTC')?.title,
    ).toBe('Round Two')
    expect(
      nextEventValues('races', ENTRIES, at('2027-03-14T00:00:01Z'), 'UTC')?.title,
    ).toBe('Finale')
    expect(nextEventValues('races', ENTRIES, at('2027-04-01T00:00:00Z'), 'UTC')).toBeNull()
  })

  it('fills every button and link, and empties them when nothing is ahead', () => {
    const nodes = {
      button: { props: { children: 'Next: {{next.races.title}}', href: '{{next.races.url}}' } },
      plain: { props: { children: 'Hello' } },
    }
    const values = { races: nextEventValues('races', ENTRIES, at('2027-03-07T00:00:00Z'), 'UTC') }
    const filled = resolveNodesNextEventTokens(nodes, values)
    expect(filled.button.props).toEqual({ children: 'Next: Round Two', href: '/races/round-two' })
    expect(filled.plain).toBe(nodes.plain)

    expect(resolveNextEventText('Next: {{next.races.title}}', { races: null })).toBe('Next: ')
    expect(resolveNextEventText('{{next.races.nope}}|{{next.other.title}}', values)).toBe('|')
  })

  it('says when the tokens next change: when the next event ends', () => {
    const now = at('2027-03-07T12:00:00Z')
    expect(nextEventTokensChangeAt({ races: ENTRIES }, now, 'UTC')).toBe(at('2027-03-14T00:00:00Z'))
    expect(nextEventTokensChangeAt({ races: [] }, now, 'UTC')).toBeUndefined()
  })
})
