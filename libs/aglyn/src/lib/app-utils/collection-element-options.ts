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
  The limits and option lists the collection elements read, and nothing that
  runs. Every collection element is its own chunk on a published page, so a
  constant it takes from the entries module brings that module's imports with
  it, once per element (`check:tenant-wire-weight`). A new constant an element
  needs goes here, and a component id in `collection-component-ids`, which
  every element carries. Imports types only.
*/

import type { CollectionFieldType } from './collection-fields'

/**
 * How many events an Upcoming or Past list shows when its Entries limit is
 * blank (AGL-4292). Event lists sit in footers, menus and sidebars, where a
 * season of 30 races must not become 30 rows; a full schedule page sets its
 * own limit, pages, or turns on Load more.
 */
export const COLLECTION_EVENT_LIST_DEFAULT_LIMIT = 5

/** Default/most related posts a Related posts block renders (AGL-582). */
export const COLLECTION_RELATED_DEFAULT_LIMIT = 3

export const COLLECTION_RELATED_MAX = 12

/** Label the unfiltered pill carries when the author never named one. */
export const COLLECTION_ALL_PILL_DEFAULT = 'All'

/**
 * The value that persists "no All pill" (AGL-1336).
 *
 * The attribute documented "clear it to omit that pill" and could not do it:
 * the attributes form strips an emptied text field's KEY (ddf maps an
 * emptied field to its `clearedValue`, final-form's default parse turns
 * `''` into `undefined`, and `updateNodeProps` replaces the props object),
 * so the absent key took {@link COLLECTION_ALL_PILL_DEFAULT} and the pill
 * came straight back. `''` is therefore not a value this field can hold —
 * the same AGL-1191 trap that made the App Bar's "Default" unpersistable.
 *
 * So the field carries this as its `clearedValue`: clearing the box writes
 * the word `none`, which survives the round trip and is honoured here.
 * Deliberately a readable word rather than a magic character — an author who
 * reopens the panel sees `none` in the All-label box and can read what it
 * did. Removing the prop entirely (the ✕ affordance) still means "unset",
 * and restores the default.
 */
export const COLLECTION_ALL_PILL_NONE = 'none'

/**
 * The ONE matcher configuration behind every entry search in the product
 * (AGL-1516/AGL-1525) — the block's toolbar box, its suggestion panel, and
 * the site-wide results page the panel links to.
 *
 * Shared rather than copied because the two halves are joined by a link the
 * reader clicks: the panel's "View all results" hands its query to /search,
 * and if the results page matched more strictly it would answer a visible
 * suggestion with "no results". A typo the panel forgave — "platfrom" — is
 * exactly the query most likely to make that trip.
 *
 * The shape is the icon picker's (use-mdi-icons-fuzzy), tuned once for prose
 * and MEASURED before shipping: the title names the post and the excerpt
 * merely describes it, so they are weighted 0.7/0.3; the default location
 * scoring buries a legitimate mid-sentence hit in a sentence-long excerpt,
 * and the default 0.6 threshold matches "media" against every post on letter
 * soup, so location is ignored and the threshold tightened to 0.3.
 *
 * A plain object, not a Fuse instance: `libs/aglyn` is dependency-light by
 * design, and each consumer already imports Fuse from the vendor bundle.
 */
export const COLLECTION_SEARCH_FUSE_OPTIONS = {
  keys: [
    { name: 'title', weight: 0.7 },
    { name: 'excerpt', weight: 0.3 },
  ],
  includeScore: true,
  shouldSort: true,
  ignoreLocation: true,
  threshold: 0.3,
}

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

export const COLLECTION_SORT_DIRECTIONS = ['asc', 'desc'] as const

export type CollectionSortDirection = (typeof COLLECTION_SORT_DIRECTIONS)[number]

export const COLLECTION_SORT_DIRECTION_OPTIONS: ReadonlyArray<{
  value: CollectionSortDirection
  label: string
}> = [
  { value: 'asc', label: 'Ascending (A→Z, 1→9, oldest first)' },
  { value: 'desc', label: 'Descending (Z→A, 9→1, newest first)' },
]

/**
 * The Sort by value that keeps the collection's own order: newest first, or
 * what Show chose for an event list. Unset means the same. A real value
 * rather than `''`, which the properties panel cannot save (AGL-1453), and a
 * reserved field name, so no custom field can ever take it.
 */
export const COLLECTION_SORT_OWN_ORDER = 'collection'

/** The built-in fields a list can be sorted by. */
export const COLLECTION_SORT_BUILT_IN_OPTIONS: ReadonlyArray<{
  value: string
  label: string
  type: CollectionFieldType
}> = [
  { value: 'publishedAt', label: 'Publish date', type: 'date' },
  { value: 'title', label: 'Title', type: 'text' },
  { value: 'eventStart', label: 'Event start', type: 'date' },
  { value: 'category', label: 'Category', type: 'text' },
  { value: 'author', label: 'Author', type: 'text' },
]
