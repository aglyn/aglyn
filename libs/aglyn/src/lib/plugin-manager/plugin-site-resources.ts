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
 * A PLUGIN'S SHARE OF DELETING A SITE (AGL-4003).
 *
 * Deleting a site (`eraseHost`) destroys what the platform holds for it: its
 * document tree, its Storage, its routing, and the organization documents a
 * plugin declares as the site's (`orgCollections` with a `siteField`). Some
 * plugin resources belong to the ORGANIZATION and are shared with sites by a
 * scope list instead — a dataset shared with one site, or with several. Which
 * of those are the site's own, and what becomes of the rest, is the plugin's
 * to say, so the plugin registers a site-resource eraser here:
 *
 * - `preview` lists what deleting the site would take — the resources shared
 *   with this site alone, each with how many items it holds — and how many it
 *   shares with other sites, which stay. The Delete site card shows it before
 *   anyone confirms, so it must change nothing.
 * - `erase` erases the resources shared with this site alone, items and all,
 *   and takes the site off the sharing of the ones it shares with others. It
 *   answers how many it erased.
 *
 * Erasers run in registration order and are ISOLATED, like every trailing
 * cleanup of a site delete: a throw is logged against its plugin and does not
 * stop the next one or the delete. A preview that throws is reported as
 * `null` for its plugin, so the card can say the list is incomplete rather
 * than show an empty one.
 *
 * Registered from a plugin's `serverDeclarations`, so the eraser is in place
 * in every server process that can delete a site.
 */

import { getRegisteringPluginId } from '../app-utils/registering-plugin'
import { runPluginDeclarationsRepair } from './plugin-declarations-repair'
import { PLUGIN_HOST_KEYED_COLLECTIONS } from './first-party-plugins.generated'

export { PLUGIN_HOST_KEYED_COLLECTIONS }

/**
 * A plugin's top-level collection whose documents name one site in a field
 * and no organization (AGL-4214): a POS register's customer-display state, its
 * pairing codes and its tokens. Neither the site's tree nor a workspace sweep
 * by `orgId` reaches them, so the owner declares them in `plugins.config.json`
 * (`hostKeyedCollections`) and `eraseHost` sweeps each by that field. Compiled
 * rather than registered, because a site delete cannot rely on the owner
 * being loaded in the process doing it.
 */
export interface PluginHostKeyedCollection {
  /** The plugin that declared it. */
  pluginId: string
  /** The top-level collection. */
  name: string
  /** The field naming the site a document belongs to. */
  siteField: string
}

/** The site a preview or an erase is about, and the workspace that owns it. */
export interface PluginSiteResourceRequest {
  orgId: string
  hostId: string
}

/** One resource that goes with the site. */
export interface PluginSiteResourceGoing {
  id: string
  /** Its name, as the plugin's own page shows it. */
  name: string
  /** How many items it holds; `null` where they could not be counted. */
  items: number | null
}

/** What deleting the site does to one plugin's resources. */
export interface PluginSiteResourcePreview {
  /** What one resource is called, and several: `['dataset', 'datasets']`. */
  noun: readonly [string, string]
  /** What one of its items is called, and several: `['record', 'records']`. */
  itemNoun: readonly [string, string]
  /** Shared with this site alone: erased with every item. */
  going: PluginSiteResourceGoing[]
  /** Shared with this site and others: they stay, and lose this site. */
  staying: number
}

export interface PluginSiteResourceEraser {
  /** What deleting the site would take. Reads only. */
  preview(request: PluginSiteResourceRequest): Promise<PluginSiteResourcePreview>
  /** Erases the site's own resources; answers how many it erased. */
  erase(request: PluginSiteResourceRequest): Promise<number>
  /**
   * What moving the site to another organization does to the plugin's
   * resources (AGL-4260). Optional: a plugin without one keeps its resources
   * where they are, and the move says nothing about them.
   */
  move?: PluginSiteResourceMover
}

/*==========================================
 * A PLUGIN'S SHARE OF MOVING A SITE (AGL-4260).
 *
 * The same resources a delete erases — the ones shared with the site alone —
 * are the site's own, so a move to another organization takes them along,
 * under the same ids, so every page that names one keeps finding it. The ones
 * it shares with other sites, or with all of them, are the old
 * organization's and stay; a page on the moving site that draws on one goes
 * empty, so the preview names those pages.
 *
 * Three steps around the ownership flip in `transferHost`, so a failure never
 * strands a resource with neither organization:
 *
 * - `copy` BEFORE the flip writes each resource into the destination under
 *   its id and throws on any failure (having removed its partial copies), so
 *   the move is refused with nothing changed;
 * - `finish` AFTER the flip copies again (picking up a write that landed in
 *   between), removes the originals, and takes the site off the sharing of
 *   what stays. It never throws: a failure leaves a duplicate in the old
 *   organization, never a loss;
 * - `undo` removes the copies when the flip itself did not land.
 *=========================================*/

/** The site, the organization it leaves and the one it joins. */
export interface PluginSiteResourceMoveRequest extends PluginSiteResourceRequest {
  toOrgId: string
}

/** One resource that stays with the old organization, and what that costs the site. */
export interface PluginSiteResourceStaying {
  id: string
  name: string
  /** `sites`: shared with this site and others; `all`: with every site. */
  sharedWith: 'sites' | 'all'
  /** The site's pages that draw on it, by address; they go empty after the move. */
  pages: string[]
}

/** What moving the site does to one plugin's resources. */
export interface PluginSiteResourceMovePreview {
  noun: readonly [string, string]
  itemNoun: readonly [string, string]
  /** Shared with this site alone: they move, ids and items intact. */
  moving: PluginSiteResourceGoing[]
  /**
   * What stays: every resource that names the site with others, and those
   * shared with every site that the site's pages draw on.
   */
  staying: PluginSiteResourceStaying[]
  /** Reasons the move cannot run, e.g. an id already taken in the destination. */
  refusals: string[]
  /** What is true after the move that staff should say out loud. */
  notes: string[]
}

export interface PluginSiteResourceMover {
  /** Reads only. */
  preview(request: PluginSiteResourceMoveRequest): Promise<PluginSiteResourceMovePreview>
  /** Before the flip. Throws on failure, with its partial copies removed. */
  copy(request: PluginSiteResourceMoveRequest): Promise<number>
  /** After the flip. Never throws. */
  finish(request: PluginSiteResourceMoveRequest): Promise<void>
  /** The flip did not land: remove the copies. Never throws. */
  undo(request: PluginSiteResourceMoveRequest): Promise<void>
}

interface Registration {
  pluginId: string
  eraser: PluginSiteResourceEraser
}

/**
 * One list per process, on `globalThis` (AGL-3464): the app registers its
 * plugins' declarations from `instrumentation.ts`, which Next compiles apart
 * from the route that deletes a site, and a module-scoped list is filled in
 * one copy and read empty in the other.
 */
const ERASERS_KEY = Symbol.for('@aglyn/aglyn:plugin-site-resource-erasers')

const globalScope = globalThis as typeof globalThis & {
  [ERASERS_KEY]?: Registration[]
}

const registrations: Registration[] =
  globalScope[ERASERS_KEY] ?? (globalScope[ERASERS_KEY] = [])

/**
 * Registers a plugin's site-resource eraser. Owner = the loader's marker
 * inside a register fn, else `options.pluginId`; an eraser with neither
 * throws. One per plugin: registering again replaces the plugin's earlier
 * eraser in place, so a module evaluated twice does not erase twice.
 */
export function registerPluginSiteResourceEraser(
  eraser: PluginSiteResourceEraser,
  options?: { pluginId?: string },
): void {
  const pluginId = (getRegisteringPluginId() ?? options?.pluginId ?? '').trim()
  if (!pluginId) {
    throw new Error(
      'a plugin site-resource eraser was registered with no owner: pass ' +
        '{ pluginId } when registering outside a plugin register fn',
    )
  }
  if (typeof eraser?.preview !== 'function' || typeof eraser?.erase !== 'function') {
    throw new Error('a site-resource eraser needs a preview and an erase function')
  }
  if (
    eraser.move &&
    (['preview', 'copy', 'finish', 'undo'] as const).some(
      (step) => typeof eraser.move?.[step] !== 'function',
    )
  ) {
    throw new Error('a site-resource mover needs preview, copy, finish and undo functions')
  }
  const index = registrations.findIndex((entry) => entry.pluginId === pluginId)
  if (index >= 0) registrations[index] = { pluginId, eraser }
  else registrations.push({ pluginId, eraser })
}

/**
 * The erasers in place, after running the app's boot step once when none is:
 * a boot whose declarations failed must not read as a workspace with nothing
 * shared with the site.
 */
async function registered(): Promise<Registration[]> {
  if (!registrations.length) {
    await runPluginDeclarationsRepair().catch((error: unknown) => {
      console.error('[plugins] the declarations repair failed before a site delete', error)
    })
  }
  return [...registrations]
}

/** One plugin's preview, or `null` where its preview failed. */
export interface PluginSiteResourcePreviewRow {
  pluginId: string
  preview: PluginSiteResourcePreview | null
}

/**
 * Every plugin's preview, in registration order. Never throws: a preview that
 * fails is logged and answered as `null` for its plugin.
 */
export async function previewPluginSiteResources(
  request: PluginSiteResourceRequest,
): Promise<PluginSiteResourcePreviewRow[]> {
  const rows: PluginSiteResourcePreviewRow[] = []
  for (const { pluginId, eraser } of await registered()) {
    try {
      rows.push({ pluginId, preview: await eraser.preview(request) })
    } catch (error) {
      console.error(
        `[plugins] ${pluginId} could not list what goes with site ${request.hostId}`,
        error,
      )
      rows.push({ pluginId, preview: null })
    }
  }
  return rows
}

/**
 * Runs every eraser, in registration order, and answers how many resources
 * each erased by plugin id, or `null` for one that threw. Never throws.
 */
export async function erasePluginSiteResources(
  request: PluginSiteResourceRequest,
): Promise<Record<string, number | null>> {
  const erased: Record<string, number | null> = {}
  for (const { pluginId, eraser } of await registered()) {
    try {
      erased[pluginId] = await eraser.erase(request)
    } catch (error) {
      erased[pluginId] = null
      console.error(`[plugins] ${pluginId} failed to erase site ${request.hostId}'s resources`, error)
    }
  }
  return erased
}

/** One plugin's move preview, or `null` where it failed. */
export interface PluginSiteResourceMovePreviewRow {
  pluginId: string
  preview: PluginSiteResourceMovePreview | null
}

/**
 * Every plugin's move preview (AGL-4260), in registration order. Never
 * throws: a preview that fails is answered as `null` for its plugin, which the
 * transfer plan treats as a refusal — a move must not run on a list it could
 * not read.
 */
export async function previewPluginSiteResourceMoves(
  request: PluginSiteResourceMoveRequest,
): Promise<PluginSiteResourceMovePreviewRow[]> {
  const rows: PluginSiteResourceMovePreviewRow[] = []
  for (const { pluginId, eraser } of await registered()) {
    if (!eraser.move) continue
    try {
      rows.push({ pluginId, preview: await eraser.move.preview(request) })
    } catch (error) {
      console.error(
        `[plugins] ${pluginId} could not list what moves with site ${request.hostId}`,
        error,
      )
      rows.push({ pluginId, preview: null })
    }
  }
  return rows
}

/**
 * Copies every plugin's site resources into the destination, before the
 * flip. Throws on the first failure, after undoing every plugin that copied.
 * Answers how many each copied.
 */
export async function copyPluginSiteResources(
  request: PluginSiteResourceMoveRequest,
): Promise<Record<string, number>> {
  const copied: Record<string, number> = {}
  const done: PluginSiteResourceMover[] = []
  for (const { pluginId, eraser } of await registered()) {
    if (!eraser.move) continue
    try {
      copied[pluginId] = await eraser.move.copy(request)
      done.push(eraser.move)
    } catch (error) {
      // The failing plugin removed its own partial copies; undo the rest.
      for (const mover of done) await mover.undo(request).catch((): void => undefined)
      throw error
    }
  }
  return copied
}

/** After the flip: every plugin removes its originals. Never throws. */
export async function finishPluginSiteResourceMoves(
  request: PluginSiteResourceMoveRequest,
): Promise<void> {
  for (const { pluginId, eraser } of await registered()) {
    if (!eraser.move) continue
    await eraser.move.finish(request).catch((error: unknown) => {
      console.error(`[plugins] ${pluginId} did not finish moving site ${request.hostId}'s resources`, error)
    })
  }
}

/** The flip did not land: every plugin removes its copies. Never throws. */
export async function undoPluginSiteResourceMoves(
  request: PluginSiteResourceMoveRequest,
): Promise<void> {
  for (const { pluginId, eraser } of await registered()) {
    if (!eraser.move) continue
    await eraser.move.undo(request).catch((error: unknown) => {
      console.error(`[plugins] ${pluginId} did not undo site ${request.hostId}'s copies`, error)
    })
  }
}

/** The plugins with a site-resource eraser, in the order they run. */
export function listPluginSiteResourceErasers(): string[] {
  return registrations.map((entry) => entry.pluginId)
}

/** Test seam: forget every eraser. */
export function resetPluginSiteResourceErasersForTests(): void {
  registrations.length = 0
}
