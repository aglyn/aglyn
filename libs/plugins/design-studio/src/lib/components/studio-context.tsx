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
  definePluginServiceContract,
  pluginStorageFor,
  resolvePluginService,
  subscribeElementCommands,
  type PluginRecordView,
  type PluginStorage,
} from '@aglyn/aglyn'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ForwardedRef } from 'react'
import { STORAGE_PLUGIN_ID } from '../constants/bundle-common'
import type { DesignData, DesignZoneValue } from '../model/design'
import type { DesignTemplateData, DesignView } from '../model/template'

/*==========================================
 * WHAT EVERY DESIGN STUDIO ELEMENT READS (AGL-4288).
 *
 * The Design Studio container holds the design; every piece inside it (the
 * preview, the view switcher, each field, the save button, My designs) is
 * its own element that reads this context, so a store lays the studio out
 * however it likes on the canvas.
 *=========================================*/

/** The product the Design Studio sits in, as commerce's storefront service answers it. */
export interface StudioProduct {
  hostId: string
  dataHostId: string
  productId: string
  productName: string
  variantId: string | null
  options: Record<string, string>
  /** Add-ons chosen, by group name (absent from an older commerce). */
  addOns?: Record<string, string[]>
  ready: boolean
  /** Picks the product's choices by name (absent from an older commerce). */
  choose?(choices: Readonly<Record<string, string | readonly string[]>>): void
}

interface StorefrontProductService {
  useProduct(): StudioProduct | null
  useLineExtensionSource(
    source: { pluginId: string; prepare: () => Promise<{ pluginId: string; ref: string } | null>; revision?: string } | null,
  ): void
}

/**
 * Commerce's storefront service, by its id: a plugin never imports another
 * plugin, so the contract is declared here with the same id and setting.
 */
export const STOREFRONT_PRODUCT_CONTRACT = definePluginServiceContract<StorefrontProductService>(
  'commerce.storefrontProduct',
  { multiple: false },
)

export function storefrontProductService(): StorefrontProductService | null {
  return resolvePluginService(STOREFRONT_PRODUCT_CONTRACT) ?? null
}

/** A file the shopper sent, as the studio knows it. */
export interface StudioFile {
  id: string
  /** The record that holds it. */
  recordId: string
  name: string
  contentType: string
  url: string
  /** What to tell the shopper about how it will print, when anything. */
  warning?: string
}

export type StudioStatus = 'loading' | 'ready' | 'no-template' | 'no-product' | 'failed'

export interface StudioState {
  status: StudioStatus
  /** Why the studio cannot be used, in words a person reads. */
  message?: string
  /** On the Besigner canvas: nothing is saved or bought. */
  sample: boolean
  storage: PluginStorage | null
  product: StudioProduct | null
  templateRecord: PluginRecordView | null
  template: DesignTemplateData | null
  /** The views the shopper's choices show, and the one in front. */
  views: DesignView[]
  view: DesignView | null
  setView(viewId: string): void
  /**
   * Every side at once (AGL-4312): true until the shopper picks one side on a
   * View Switcher, and again after its All button. Previews set to follow the
   * side buttons read it; the view in front stays as it was.
   */
  showingAll: boolean
  showAll(): void
  design: DesignData | null
  /** `dragging`: one of many values from a picker being moved, undone as one change. */
  setZoneValue(zoneId: string, value: DesignZoneValue, options?: { dragging?: boolean }): void
  setLogoRights(confirmed: boolean): void
  setTitle(title: string): void
  /** The files the design holds, by id. */
  files: Record<string, StudioFile>
  /** Sends a file for a zone; answers an error to show, or null. */
  upload(zoneId: string, file: File): Promise<string | null>
  removeFile(zoneId: string, fileId: string): void
  /** What stops the design being bought, first thing first. */
  problems: string[]
  /** Saves to My designs; answers an error to show, or null. */
  save(): Promise<string | null>
  saving: boolean
  savedAt: number | null
  /** A saved design is open and the page has moved on from it (AGL-4351). */
  unsaved: boolean
  /** The design record, once saved. */
  recordId: string | null
  /** Opens one of My designs. */
  open(record: PluginRecordView): void
  /** Names one of My designs, or gives it back its automatic name; answers an error to show, or null. */
  rename(record: PluginRecordView, title: string): Promise<string | null>
  /** Takes one of My designs off the shopper's list (AGL-4352); answers an error to show, or null. */
  remove(record: PluginRecordView): Promise<string | null>
  /** Changes whenever My designs may have. */
  designsVersion: number
  /** The shopper is signed in to the site, so designs are kept in their account (AGL-4346). */
  signedIn: boolean
  /** Keeps the unfinished design now, before the shopper leaves the page. */
  keepNow(): Promise<void>
  /** Draws a view as a PNG, for the cart's picture; answers how to take it back. */
  registerSnapshot(snapshot: () => Promise<Blob | null>): () => void
  /** Whether there is a change to step back from (AGL-4310). */
  canUndo: boolean
  /** Steps the design back one change. */
  undo(): void
  /** Whether the shopper has changed anything since the design started. */
  started: boolean
  /** Clears the design back to the template's starting state; Undo brings it back. */
  startOver(): void
}

export const StudioContext = createContext<StudioState | null>(null)

export function useStudio(): StudioState | null {
  return useContext(StudioContext)
}

/**
 * Whether a piece shows its sample (a made-up name and number) instead of the
 * real design: alone in the elements list, or on a canvas whose product has
 * no template yet. Never while a template loads, so a shopper is never shown
 * fields the product does not have.
 */
export function showsSample(studio: StudioState | null): boolean {
  return !studio || (studio.sample && studio.status !== 'loading' && !studio.template)
}

/** While the template loads, a piece holds its place and shows nothing. */
export function studioWaiting(studio: StudioState | null): boolean {
  return studio?.status === 'loading'
}

/** The plugin's storage on a site. */
export function studioStorage(hostId: string): PluginStorage | null {
  return hostId ? pluginStorageFor(hostId, STORAGE_PLUGIN_ID) : null
}

/** The commands the studio's pieces answer from the Interactions panel (AGL-4288). */
export const STUDIO_COMMANDS = {
  next: { id: 'next-view', label: 'Show the next side' },
  previous: { id: 'previous-view', label: 'Show the previous side' },
  save: { id: 'save-design', label: 'Save the design' },
  undo: { id: 'undo-design', label: 'Undo the last change' },
  startOver: { id: 'start-over', label: 'Start the design over' },
} as const

/** The handlers for the studio's commands, from its state. */
export function studioCommandHandlers(studio: StudioState | null): Record<string, () => void> {
  const step = (by: number) => () => {
    const views = studio?.views ?? []
    if (!studio || views.length < 2) return
    const at = Math.max(0, views.findIndex((view) => view.id === studio.view?.id))
    studio.setView(views[(at + by + views.length) % views.length].id)
  }
  return {
    [STUDIO_COMMANDS.next.id]: step(1),
    [STUDIO_COMMANDS.previous.id]: step(-1),
    [STUDIO_COMMANDS.save.id]: () => void studio?.save(),
    [STUDIO_COMMANDS.undo.id]: () => studio?.undo(),
    [STUDIO_COMMANDS.startOver.id]: () => studio?.startOver(),
  }
}

/**
 * A ref for an element's root that also answers the commands sent to it: the
 * forwarded ref still gets the element. `handlers` may change every render.
 */
export function useCommandRef<T extends HTMLElement>(
  forwarded: ForwardedRef<T>,
  handlers: Record<string, () => void>,
): (node: T | null) => void {
  const [element, setElement] = useState<T | null>(null)
  const latest = useRef(handlers)
  latest.current = handlers
  useEffect(() => {
    if (!element) return undefined
    return subscribeElementCommands(element, (command) => {
      const run = latest.current[command]
      if (!run) return false
      run()
      return true
    })
  }, [element])
  return useCallback(
    (node: T | null) => {
      setElement(node)
      if (typeof forwarded === 'function') forwarded(node)
      else if (forwarded) forwarded.current = node
    },
    [forwarded],
  )
}
