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
 * A collection's own entry fields (AGL-4292 follow-up).
 *
 * The collection settings declare them — a name, a label and a type — and
 * every entry of that collection fills them in. The values are stored on the
 * entry as `fields: { <name>: value }`, and render as `{{entry.<name>}}`
 * exactly where the built-in fields do: an entry page, a Collection Entries
 * card, and `{{next.<collection>.<name>}}` on any button or link.
 *
 * Pure: no Firestore, no React. The console, the tenant and the native apps
 * all read the same rules from here.
 */

export const COLLECTION_FIELD_TYPES = [
  'text',
  'number',
  'date',
  'link',
  'image',
] as const
export type CollectionFieldType = (typeof COLLECTION_FIELD_TYPES)[number]

/** The type picker's choices, in the order an owner reaches for them. */
export const COLLECTION_FIELD_TYPE_OPTIONS: ReadonlyArray<{
  value: CollectionFieldType
  label: string
}> = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
  { value: 'link', label: 'Link' },
  { value: 'image', label: 'Image' },
]

export interface CollectionFieldDefinition {
  /** The token name: `{{entry.<name>}}`. Stable; entries are keyed by it. */
  name: string
  /** What the entry editor and the pickers call it. */
  label: string
  type: CollectionFieldType
}

/** A stored value: text, a link, an image reference or `YYYY-MM-DD` as a string; a number as a number. */
export type CollectionEntryFieldValue = string | number

/** How many fields one collection may declare. */
export const COLLECTION_FIELDS_MAX = 30

/** Longest stored text value; a field is a fact, not a second body. */
export const COLLECTION_FIELD_TEXT_MAX = 2000

/**
 * A field name: a letter, then letters and digits, camelCase by convention —
 * the shape a `{{entry.<name>}}` and a `{{next.<collection>.<name>}}` token
 * both accept.
 */
export const COLLECTION_FIELD_NAME_PATTERN = /^[a-z][A-Za-z0-9]{0,39}$/

/**
 * Every name a built-in `{{entry.*}}` token already uses, plus `exists`
 * (`{{next.<collection>.exists}}`). A custom field may not take one, or the
 * two would fight over the same token. `collection-fields.spec.ts` checks
 * this list against the real token map, so a new built-in cannot slip past.
 */
export const COLLECTION_ENTRY_BUILT_IN_FIELD_NAMES: readonly string[] = [
  'title',
  'excerpt',
  'body',
  'coverImage',
  'coverVideo',
  'coverVideoDuration',
  'slug',
  'url',
  'collection',
  'collectionSlug',
  'collectionUrl',
  'date',
  'publishedAt',
  'author',
  'authorBio',
  'authorImage',
  'authorUrl',
  'authorPageUrl',
  'category',
  'tags',
  'seoTitle',
  'seoDescription',
  'exists',
  // Fields the entry document already stores under its own name.
  'shareImage',
  'fields',
  'status',
]

const RESERVED = new Set(
  COLLECTION_ENTRY_BUILT_IN_FIELD_NAMES.map((name) => name.toLowerCase()),
)

/**
 * Why `name` cannot be a field name, in words for the owner, or `undefined`
 * when it can. `taken` is the collection's other field names.
 */
export function collectionFieldNameProblem(
  name: string,
  taken: readonly string[] = [],
): string | undefined {
  if (!name) return 'Give the field a name.'
  if (!COLLECTION_FIELD_NAME_PATTERN.test(name)) {
    return 'Start with a lowercase letter and use only letters and numbers (up to 40), like "raceClass".'
  }
  const lower = name.toLowerCase()
  // `event…` is the event fields' family (AGL-4292), present and future.
  if (RESERVED.has(lower) || lower.startsWith('event')) {
    return `"${name}" is a built-in field. Pick another name.`
  }
  if (taken.some((other) => other.toLowerCase() === lower)) {
    return `Another field is already called "${name}".`
  }
  return undefined
}

/** A field name made from a label: "Race class" → `raceClass`. */
export function collectionFieldNameFromLabel(label: string): string {
  const words = String(label ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const camel = words
    .map((word, index) =>
      index === 0
        ? word.toLowerCase()
        : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
    )
    .join('')
    .replace(/^[0-9]+/, '')
  return (camel.charAt(0).toLowerCase() + camel.slice(1)).slice(0, 40)
}

export function isCollectionFieldType(value: unknown): value is CollectionFieldType {
  return (
    typeof value === 'string' &&
    (COLLECTION_FIELD_TYPES as readonly string[]).includes(value)
  )
}

/**
 * The collection's declared fields, sanitized: a valid, unreserved, unique
 * name and a known type survive, in the order declared, up to
 * {@link COLLECTION_FIELDS_MAX}. A blank label reads as the name.
 */
export function normalizeCollectionFieldDefinitions(
  value: unknown,
): CollectionFieldDefinition[] {
  if (!Array.isArray(value)) return []
  const out: CollectionFieldDefinition[] = []
  for (const item of value) {
    if (out.length >= COLLECTION_FIELDS_MAX) break
    if (!item || typeof item !== 'object') continue
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (
      collectionFieldNameProblem(
        name,
        out.map((field) => field.name),
      )
    ) {
      continue
    }
    const type = isCollectionFieldType(item.type) ? item.type : 'text'
    const label =
      typeof item.label === 'string' && item.label.trim()
        ? item.label.trim().slice(0, 80)
        : name
    out.push({ name, label, type })
  }
  return out
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

function isRealDate(value: string): boolean {
  const match = DATE_ONLY.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

/**
 * One value as its type stores it, or `undefined` when there is nothing
 * worth storing: a number that is not one, a date that is not `YYYY-MM-DD`,
 * blank text. A number typed as text ("12") is kept as the number.
 */
export function normalizeCollectionEntryFieldValue(
  type: CollectionFieldType,
  value: unknown,
): CollectionEntryFieldValue | undefined {
  if (type === 'number') {
    const number =
      typeof value === 'number'
        ? value
        : typeof value === 'string' && value.trim()
          ? Number(value.trim())
          : NaN
    return Number.isFinite(number) ? number : undefined
  }
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const text = String(value).trim()
  if (!text) return undefined
  if (type === 'date') return isRealDate(text) ? text : undefined
  return text.slice(0, COLLECTION_FIELD_TEXT_MAX)
}

/**
 * An entry's stored `fields`, sanitized.
 *
 * With the collection's definitions: only declared fields, each as its type
 * stores it. Without them (a reader that does not have the collection doc):
 * every string or finite-number value under a valid name, as stored.
 */
export function normalizeCollectionEntryFields(
  value: unknown,
  definitions?: readonly CollectionFieldDefinition[],
): Record<string, CollectionEntryFieldValue> {
  const out: Record<string, CollectionEntryFieldValue> = {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out
  const raw = value as Record<string, unknown>
  if (definitions) {
    for (const field of definitions) {
      const normalized = normalizeCollectionEntryFieldValue(field.type, raw[field.name])
      if (normalized !== undefined) out[field.name] = normalized
    }
    return out
  }
  for (const [name, item] of Object.entries(raw)) {
    if (!COLLECTION_FIELD_NAME_PATTERN.test(name)) continue
    if (typeof item === 'number' && Number.isFinite(item)) out[name] = item
    else if (typeof item === 'string') {
      out[name] = item.slice(0, COLLECTION_FIELD_TEXT_MAX)
    }
  }
  return out
}

/** "Mar 3, 2027" for `2027-03-03` — a calendar day, so no zone shifts it. */
export function formatCollectionFieldDate(value: string): string {
  if (!isRealDate(value)) return value
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day)))
}

/**
 * The `{{entry.<name>}}` values of one entry's own fields.
 *
 * With definitions, every declared field is present (blank when the entry
 * left it empty), so a shared template never prints literal braces, and a
 * date reads as a date. Without them, whatever the entry stores, as text.
 */
export function collectionEntryFieldTokens(
  fields: Record<string, CollectionEntryFieldValue> | undefined,
  definitions?: readonly CollectionFieldDefinition[],
): Record<string, string> {
  const tokens: Record<string, string> = {}
  if (definitions) {
    for (const field of definitions) {
      const value = fields?.[field.name]
      tokens[`entry.${field.name}`] =
        value === undefined
          ? ''
          : field.type === 'date'
            ? formatCollectionFieldDate(String(value))
            : String(value)
    }
    return tokens
  }
  for (const [name, value] of Object.entries(fields ?? {})) {
    if (RESERVED.has(name.toLowerCase()) || name.toLowerCase().startsWith('event')) {
      continue
    }
    tokens[`entry.${name}`] = String(value)
  }
  return tokens
}

/* ── Sorting a list by a field ───────────────────────────────────────────── */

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
 * The built-in fields a list can be sorted by. `''` keeps the collection's
 * own order: newest first, or what Show chose for an event list.
 */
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

/** The fewest fields a sortable entry needs. */
export interface SortableCollectionEntry {
  title?: string
  publishedAt?: { seconds: number } | null
  authorName?: string
  category?: string
  event?: { startDate?: string; startTime?: string } | null
  fields?: Record<string, CollectionEntryFieldValue>
}

export function normalizeCollectionSortDirection(
  value: unknown,
): CollectionSortDirection {
  return value === 'desc' ? 'desc' : 'asc'
}

type SortKey = { kind: 'number'; value: number } | { kind: 'text'; value: string }

function sortKey(
  entry: SortableCollectionEntry,
  sortBy: string,
  type: CollectionFieldType | undefined,
  categoryName?: (entry: SortableCollectionEntry) => string | undefined,
): SortKey | undefined {
  switch (sortBy) {
    case 'publishedAt': {
      const seconds = entry.publishedAt?.seconds
      return typeof seconds === 'number' ? { kind: 'number', value: seconds } : undefined
    }
    case 'title':
      return entry.title?.trim() ? { kind: 'text', value: entry.title.trim() } : undefined
    case 'author':
      return entry.authorName?.trim()
        ? { kind: 'text', value: entry.authorName.trim() }
        : undefined
    case 'category': {
      const name = (categoryName?.(entry) ?? entry.category ?? '').trim()
      return name ? { kind: 'text', value: name } : undefined
    }
    case 'eventStart': {
      const start = entry.event?.startDate
      if (!start) return undefined
      // `YYYY-MM-DD HH:mm` orders as text; an all-day event sorts first that day.
      return { kind: 'text', value: `${start} ${entry.event?.startTime ?? ''}` }
    }
  }
  const value = entry.fields?.[sortBy]
  if (value === undefined || value === '') return undefined
  if (type === 'number' || typeof value === 'number') {
    const number = Number(value)
    return Number.isFinite(number) ? { kind: 'number', value: number } : undefined
  }
  return { kind: 'text', value: String(value) }
}

const textCollator = new Intl.Collator('en-US', {
  numeric: true,
  sensitivity: 'base',
})

/**
 * `entries` ordered by one field, built-in or the collection's own. Entries
 * that have no value for it keep their order and go last either way, so a
 * half-filled field never pushes the filled ones off the first page. Stable;
 * never mutates. An unknown or blank `sortBy` returns the list as it came.
 */
export function sortCollectionEntries<T extends SortableCollectionEntry>(
  entries: readonly T[],
  sortBy: unknown,
  direction: unknown,
  options: {
    definitions?: readonly CollectionFieldDefinition[]
    categoryName?: (entry: T) => string | undefined
  } = {},
): T[] {
  const field = typeof sortBy === 'string' ? sortBy.trim() : ''
  if (!field) return [...entries]
  const builtIn = COLLECTION_SORT_BUILT_IN_OPTIONS.find((option) => option.value === field)
  const custom = options.definitions?.find((definition) => definition.name === field)
  // A name nothing declares still sorts by what entries store under it, so a
  // block keeps its order while a field is renamed back and forth.
  if (!builtIn && !COLLECTION_FIELD_NAME_PATTERN.test(field)) return [...entries]
  const type = builtIn?.type ?? custom?.type
  const sign = normalizeCollectionSortDirection(direction) === 'desc' ? -1 : 1
  const keyed = entries.map((entry, index) => ({
    entry,
    index,
    key: sortKey(
      entry,
      field,
      type,
      options.categoryName as
        | ((entry: SortableCollectionEntry) => string | undefined)
        | undefined,
    ),
  }))
  keyed.sort((a, b) => {
    if (!a.key || !b.key) {
      if (a.key) return -1
      if (b.key) return 1
      return a.index - b.index
    }
    let order: number
    if (a.key.kind === 'number' && b.key.kind === 'number') {
      order = a.key.value - b.key.value
    } else {
      order = textCollator.compare(String(a.key.value), String(b.key.value))
    }
    return order ? order * sign : a.index - b.index
  })
  return keyed.map((item) => item.entry)
}
