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
  type CollectionEntryRecord,
  collectionEntryTokens,
} from './collection-entries'
import type { CollectionFieldDefinition } from './collection-fields'
import { nextEventBoundaryMs, selectEventEntries } from './collection-event'

/**
 * "The next event" anywhere on a site (AGL-4292).
 *
 * `{{next.<collection>.<field>}}` names a field of the next upcoming entry of
 * one event collection: `{{next.races.title}}`, `{{next.races.url}}`,
 * `{{next.races.eventDates}}`. It works in ANY text or link: a header button,
 * a footer link, a section heading, the announcement bar. The field names are
 * the entry template's own (`{{entry.title}}` → `{{next.races.title}}`), so
 * nothing new has to be learned.
 *
 * Nothing about it is stored on the element: the page resolves the token
 * when it renders, and holds its cache only until that event is over. So when
 * an event passes, every button and bar that named "the next race" moves to
 * the following one without anyone editing anything.
 *
 * With no upcoming event a token renders as nothing, and `exists` is empty,
 * so copy can tell the two cases apart.
 */
export const NEXT_EVENT_TOKEN_PATTERN =
  /\{\{\s*next\.([a-z0-9][a-z0-9_-]*)\.([A-Za-z][A-Za-z0-9]*)\s*\}\}/g

/**
 * The fields a picker offers for "the next event" of a collection, in the
 * order an owner reaches for them. Any `{{entry.*}}` field works when typed.
 */
export const NEXT_EVENT_FIELDS: ReadonlyArray<{ field: string; label: string }> = [
  { field: 'title', label: 'Event name' },
  { field: 'eventDates', label: 'Dates' },
  { field: 'url', label: 'Link to its page' },
  { field: 'eventStartDate', label: 'Start date' },
  { field: 'eventStartTime', label: 'Start time' },
  { field: 'eventVenue', label: 'Venue' },
  { field: 'eventAddress', label: 'Address' },
  { field: 'eventPrice', label: 'Price' },
  { field: 'eventRegistrationUrl', label: 'Registration link' },
  { field: 'eventStatus', label: 'Status' },
  { field: 'coverImage', label: 'Cover image' },
]

/** One collection's next-event token for one field. */
export const nextEventToken = (slug: string, field: string): string =>
  `{{next.${slug}.${field}}}`

/** The upcoming event a slug's tokens read from, or null when there is none. */
export type NextEventTokenValues = Record<string, Record<string, string> | null>

/** The collection slugs any string inside `value` names in a next-event token. */
export function nextEventTokenSlugs(value: unknown, into = new Set<string>()): Set<string> {
  if (typeof value === 'string') {
    if (!value.includes('{{')) return into
    for (const match of value.matchAll(NEXT_EVENT_TOKEN_PATTERN)) into.add(match[1])
    return into
  }
  if (Array.isArray(value)) {
    for (const entry of value) nextEventTokenSlugs(entry, into)
    return into
  }
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) nextEventTokenSlugs(entry, into)
  }
  return into
}

/**
 * The next upcoming entry of one collection, as the values its tokens read:
 * every `{{entry.*}}` value keyed by the bare field name, plus `exists`.
 * `null` when nothing is ahead. The collection's own fields (AGL-4292
 * follow-up) ride along: `{{next.races.raceClass}}`.
 */
export function nextEventValues(
  slug: string,
  entries: readonly CollectionEntryRecord[],
  now: number,
  timeZone?: string,
  fieldDefinitions?: readonly CollectionFieldDefinition[],
): Record<string, string> | null {
  const [next] = selectEventEntries(entries, 'next', now, timeZone)
  if (!next) return null
  const values: Record<string, string> = { exists: 'true' }
  for (const [key, value] of Object.entries(
    collectionEntryTokens(next, slug, undefined, timeZone, fieldDefinitions),
  )) {
    if (key.startsWith('entry.')) values[key.slice('entry.'.length)] = value
  }
  return values
}

/**
 * When the tokens of these collections next change: the soonest start or end
 * still ahead. The page holding them is cached no longer than that.
 */
export function nextEventTokensChangeAt(
  sources: Record<string, readonly CollectionEntryRecord[]>,
  now: number,
  timeZone?: string,
): number | undefined {
  let soonest: number | undefined
  for (const entries of Object.values(sources)) {
    const boundary = nextEventBoundaryMs(entries, now, timeZone)
    if (boundary !== undefined && (soonest === undefined || boundary < soonest)) {
      soonest = boundary
    }
  }
  return soonest
}

/**
 * Text with every next-event token filled in. A slug with no upcoming event,
 * or a field the entry does not have, renders as nothing — never as the token.
 */
export function resolveNextEventText(text: string, values: NextEventTokenValues): string {
  if (typeof text !== 'string' || !text.includes('{{')) return text
  return text.replace(
    NEXT_EVENT_TOKEN_PATTERN,
    (_, slug: string, field: string) => values[slug]?.[field] ?? '',
  )
}

function substitute(value: unknown, values: NextEventTokenValues): unknown {
  if (typeof value === 'string') return resolveNextEventText(value, values)
  if (Array.isArray(value)) return value.map((entry) => substitute(entry, values))
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) next[key] = substitute(entry, values)
    return next
  }
  return value
}

/** Every node's props with next-event tokens filled in; untouched nodes kept. */
export function resolveNodesNextEventTokens<N extends { props?: unknown }>(
  nodes: Record<string, N>,
  values: NextEventTokenValues,
): Record<string, N> {
  const next: Record<string, N> = {}
  for (const [id, node] of Object.entries(nodes)) {
    next[id] =
      node?.props && nextEventTokenSlugs(node.props).size
        ? ({ ...node, props: substitute(node.props, values) } as N)
        : node
  }
  return next
}
