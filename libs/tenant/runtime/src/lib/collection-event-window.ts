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

import * as Aglyn from '@aglyn/aglyn/server'
import { capRenderWindow } from '@aglyn/tenant-data-admin/render-cache'
import { getPublishedCollectionSource } from './get-collection-content'

/**
 * Holds THIS page's cache window to the moment its date-driven list next
 * changes (AGL-4292).
 *
 * A Collection Entries block showing Upcoming, Past or the Next upcoming
 * event changes on a clock rather than on a write: nothing is published when
 * a race ends, yet that night it has to leave Upcoming and join Past. The
 * page is otherwise cached for the week-long backstop, so without this an
 * event would sit in "Upcoming" for up to seven days after it was over.
 *
 * So the window is the time until the earliest end still ahead, across the
 * collections those blocks show — and only on a page that has such a block.
 * Floored at a minute (an event ending this second should not make a page
 * uncacheable) and rounded up to it, so pages share a handful of windows
 * rather than one per second.
 */
export async function holdUntilNextEventBoundary(
  nodes: Record<string, any>,
  sources: Record<string, Aglyn.CollectionEntriesSource>,
  defaultSlug: string | undefined,
  now: number,
  timeZone?: string,
): Promise<void> {
  let soonest: number | undefined
  for (const node of Object.values(nodes)) {
    if (node?.componentId !== Aglyn.COLLECTION_ENTRIES_COMPONENT_ID) continue
    if (Aglyn.normalizeCollectionEventShow(node.props?.show) === 'all') continue
    const slug = String(node.props?.collectionSlug ?? '').trim() || defaultSlug
    const source = slug ? sources[slug] : undefined
    if (!source) continue
    const boundary = Aglyn.nextEventBoundaryMs(source.entries, now, timeZone)
    if (boundary !== undefined && (soonest === undefined || boundary < soonest)) {
      soonest = boundary
    }
  }
  await holdUntil(soonest, now)
}

/**
 * Caps this page's cache window at `soonest`. Floored at a minute and rounded
 * up to it, so an event ending this second does not make a page uncacheable
 * and pages share a handful of windows rather than one per second.
 */
async function holdUntil(soonest: number | undefined, now: number): Promise<void> {
  if (soonest === undefined) return
  const seconds = Math.max(60, Math.ceil((soonest - now) / 60_000) * 60)
  await capRenderWindow(seconds)
}

/**
 * The next upcoming event of every collection `value` names in a
 * `{{next.<collection>.<field>}}` token (AGL-4292), read once each, and this
 * page's cache held until the soonest of them starts or ends — so a button,
 * a heading or the announcement bar that names "the next race" moves to the
 * following race on its own.
 *
 * A collection that cannot be read counts as having no upcoming event: its
 * tokens render as nothing rather than failing the page.
 */
export async function readNextEventTokenValues(options: {
  hostId: string
  value: unknown
  now?: number
  timeZone?: string
}): Promise<Aglyn.NextEventTokenValues> {
  const slugs = [...Aglyn.nextEventTokenSlugs(options.value)]
  if (!slugs.length) return {}
  const now = options.now ?? Date.now()
  const sources: Record<string, Aglyn.CollectionEntryRecord[]> = {}
  const definitions: Record<string, Aglyn.CollectionFieldDefinition[]> = {}
  await Promise.all(
    slugs.map(async (slug) => {
      try {
        const source = await getPublishedCollectionSource({
          hostId: options.hostId,
          collectionSlug: slug,
        })
        sources[slug] = source.entries
        definitions[slug] = source.collection?.fieldDefinitions ?? []
      } catch (error) {
        console.error('[next-event] could not read collection', slug, error)
        sources[slug] = []
      }
    }),
  )
  const values: Aglyn.NextEventTokenValues = {}
  for (const slug of slugs) {
    values[slug] = Aglyn.nextEventValues(
      slug,
      sources[slug],
      now,
      options.timeZone,
      definitions[slug],
    )
  }
  await holdUntil(Aglyn.nextEventTokensChangeAt(sources, now, options.timeZone), now)
  return values
}

/** A composed tree with its next-event tokens filled in (AGL-4292). */
export async function resolveNextEventTokensInNodes(
  hostId: string,
  nodes: Record<string, any>,
  now: number,
  timeZone?: string,
): Promise<Record<string, any>> {
  const values = await readNextEventTokenValues({ hostId, value: nodes, now, timeZone })
  return Object.keys(values).length
    ? Aglyn.resolveNodesNextEventTokens(nodes, values)
    : nodes
}
