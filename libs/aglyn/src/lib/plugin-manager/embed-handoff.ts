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
  VISITOR_UPLOAD_MAX_BYTES,
  VISITOR_UPLOAD_MAX_FILES,
} from '../app-utils/visitor-upload'

/*==========================================
 * AN EMBED HANDS WORK TO THE PAGE, AND THE SHOPPER CONFIRMS IT.
 *
 * A sandboxed embed (a Custom HTML block in embed mode) runs with an opaque
 * origin: no cookies, no storage, no way to reach the page or the site's
 * routes. That is the point of the sandbox, and it is never loosened here.
 * What a builder or configurator inside one could not do was give the
 * shopper's finished work to the site: put the item in the cart, send the
 * files to the shop.
 *
 * So the page listens, for ONE message shape, from that block's own frame
 * only, and only where the site's editor switched the block's hand-off on
 * and chose what it may hand over (a product, a form). The page reads the
 * message, asks the plugin that owns each action what it would do, and
 * shows that in Aglyn's own sheet. Nothing runs until the shopper taps the
 * sheet's button. The embed gets back `ok` or an error code, never page
 * data.
 *
 * This module is the generic half: the message format, the gate every
 * message passes, and the registry plugins add actions to. Core knows no
 * action; commerce registers `cart.add` and forms registers `form.submit`,
 * each from its site entry. The block that listens (Custom HTML today) is
 * the transport and the sheet.
 *
 * The message, from the embed (`window.parent.postMessage(message, '*')`):
 *
 *   { aglyn: 'handoff', v: 1, id: 'any-id-1',
 *     actions: [ { action: 'form.submit', payload: {...} },
 *                { action: 'cart.add', payload: {...} } ] }
 *
 * The answer, to the embed's window:
 *
 *   { aglyn: 'handoff-result', v: 1, id: 'any-id-1', ok: true }
 *   { aglyn: 'handoff-result', v: 1, id: 'any-id-1', ok: false, error: 'cancelled' }
 *=========================================*/

/** The envelope's tag, from the embed. */
export const EMBED_HANDOFF_MESSAGE = 'handoff'
/** The envelope's tag, back to the embed. */
export const EMBED_HANDOFF_RESULT = 'handoff-result'
/** The only version of the message there is. */
export const EMBED_HANDOFF_VERSION = 1

/** The most actions one hand-off carries. */
export const EMBED_HANDOFF_MAX_ACTIONS = 4
/** The most files one hand-off carries, across its actions: the visitor upload's own limit. */
export const EMBED_HANDOFF_MAX_FILES = VISITOR_UPLOAD_MAX_FILES
/** The largest file one hand-off carries: the visitor upload's own limit. */
export const EMBED_HANDOFF_MAX_FILE_BYTES = VISITOR_UPLOAD_MAX_BYTES
/** The most characters the text of a hand-off (everything but its files) takes, as JSON. */
export const EMBED_HANDOFF_MAX_TEXT_CHARS = 16_000
/** The deepest a payload nests. */
export const EMBED_HANDOFF_MAX_DEPTH = 4
/** The shortest gap between two hand-offs a block takes, so an embed cannot flood the page with sheets. */
export const EMBED_HANDOFF_MIN_GAP_MS = 1_000

const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/
const ACTION_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/

/**
 * What an embed is told when a hand-off did not happen. A code, never a
 * sentence from the page: the shopper reads the page's own words in the
 * sheet, and the embed only needs to know whether to try again.
 */
export type EmbedHandoffError =
  /** Not a hand-off message this version reads. */
  | 'bad-message'
  /** Over a size or count limit. */
  | 'too-large'
  /** An action the block does not allow, or a record it does not allow. */
  | 'not-allowed'
  /** An action no plugin on this site answers. */
  | 'unknown-action'
  /** A payload the action could not read, or a choice the record does not have. */
  | 'invalid'
  /** Another hand-off is showing, or one came too soon after the last. */
  | 'busy'
  /** The shopper closed the sheet. */
  | 'cancelled'
  /** The site refused it or it could not be sent: the sheet says why. */
  | 'failed'

/** One action, as the embed sends it. */
export interface EmbedHandoffActionRequest {
  action: string
  payload: Record<string, unknown>
}

/** A hand-off, as the embed sends it, after the gate. */
export interface EmbedHandoffMessage {
  id: string
  actions: EmbedHandoffActionRequest[]
}

/** The answer the embed receives. Carries no page data, by design. */
export interface EmbedHandoffResult {
  aglyn: typeof EMBED_HANDOFF_RESULT
  v: typeof EMBED_HANDOFF_VERSION
  id: string | null
  ok: boolean
  error?: EmbedHandoffError
}

export function embedHandoffResult(
  id: string | null,
  error?: EmbedHandoffError,
): EmbedHandoffResult {
  return {
    aglyn: EMBED_HANDOFF_RESULT,
    v: EMBED_HANDOFF_VERSION,
    id,
    ok: !error,
    ...(error ? { error } : {}),
  }
}

/** Whether a value is a file the structured clone carried: a Blob (a File is one). */
export function isEmbedHandoffFile(value: unknown): value is Blob {
  return typeof Blob !== 'undefined' && value instanceof Blob
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

interface PayloadTally {
  files: number
  textChars: number
  fileTooLarge: boolean
  shapeBad: boolean
}

/**
 * Walks a payload: only strings, finite numbers, booleans, null, plain
 * objects, arrays and files are taken, no deeper than the limit. Anything
 * else the structured clone can carry (a Map, a Date, an ArrayBuffer) is a
 * message this version does not read.
 */
function tallyPayload(value: unknown, depth: number, tally: PayloadTally): void {
  if (tally.shapeBad) return
  if (value === null || typeof value === 'boolean') {
    tally.textChars += 5
    return
  }
  if (typeof value === 'string') {
    tally.textChars += value.length + 2
    return
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) tally.shapeBad = true
    tally.textChars += 16
    return
  }
  if (isEmbedHandoffFile(value)) {
    tally.files += 1
    if (value.size > EMBED_HANDOFF_MAX_FILE_BYTES) tally.fileTooLarge = true
    return
  }
  if (depth >= EMBED_HANDOFF_MAX_DEPTH) {
    tally.shapeBad = true
    return
  }
  if (Array.isArray(value)) {
    tally.textChars += 2
    for (const entry of value) tallyPayload(entry, depth + 1, tally)
    return
  }
  if (isPlainObject(value)) {
    tally.textChars += 2
    for (const [key, entry] of Object.entries(value)) {
      tally.textChars += key.length + 3
      tallyPayload(entry, depth + 1, tally)
    }
    return
  }
  tally.shapeBad = true
}

export type EmbedHandoffRead =
  | { ok: true; message: EmbedHandoffMessage }
  | { ok: false; id: string | null; error: EmbedHandoffError }

/**
 * Reads a `message` event's data as a hand-off, or says why not. Pure: the
 * frame check is the caller's ({@link isFromFrame}), since only the caller
 * holds the frame.
 *
 * Returns `null` for data that is not addressed to the hand-off at all
 * (another script's messages on the same page), so the caller ignores it
 * without answering.
 */
export function readEmbedHandoffMessage(data: unknown): EmbedHandoffRead | null {
  if (!isPlainObject(data) || data['aglyn'] !== EMBED_HANDOFF_MESSAGE) return null
  const id = typeof data['id'] === 'string' && ID_PATTERN.test(data['id']) ? data['id'] : null
  if (data['v'] !== EMBED_HANDOFF_VERSION || !id) return { ok: false, id, error: 'bad-message' }
  const actions = data['actions']
  if (!Array.isArray(actions) || actions.length === 0) return { ok: false, id, error: 'bad-message' }
  if (actions.length > EMBED_HANDOFF_MAX_ACTIONS) return { ok: false, id, error: 'too-large' }
  const read: EmbedHandoffActionRequest[] = []
  const tally: PayloadTally = { files: 0, textChars: 0, fileTooLarge: false, shapeBad: false }
  for (const entry of actions) {
    if (!isPlainObject(entry)) return { ok: false, id, error: 'bad-message' }
    const action = entry['action']
    const payload = entry['payload'] ?? {}
    if (typeof action !== 'string' || !ACTION_PATTERN.test(action) || action.length > 64) {
      return { ok: false, id, error: 'bad-message' }
    }
    if (!isPlainObject(payload)) return { ok: false, id, error: 'bad-message' }
    tallyPayload(payload, 0, tally)
    read.push({ action, payload })
  }
  if (tally.shapeBad) return { ok: false, id, error: 'bad-message' }
  if (
    tally.fileTooLarge ||
    tally.files > EMBED_HANDOFF_MAX_FILES ||
    tally.textChars > EMBED_HANDOFF_MAX_TEXT_CHARS
  ) {
    return { ok: false, id, error: 'too-large' }
  }
  return { ok: true, message: { id, actions: read } }
}

/**
 * Whether a `message` event came from this block's own frame. The origin of
 * a sandboxed frame is `"null"` for every sandboxed frame on the web, so it
 * proves nothing; the event's `source` is the frame's own window, which no
 * other frame, tab or opener can be.
 */
export function isFromFrame(
  event: Pick<MessageEvent, 'source'>,
  frame: Pick<HTMLIFrameElement, 'contentWindow'> | null | undefined,
): boolean {
  const own = frame?.contentWindow
  return Boolean(own) && event.source === own
}

/*==========================================
 * THE ACTIONS PLUGINS ADD.
 *=========================================*/

/** What an action is given to work with: the site, and the site's fetch (the visitor's cookies). */
export interface EmbedHandoffContext {
  hostId: string
  siteFetch: typeof fetch
}

/** What the sheet shows for one action, in the page's own words. */
export interface EmbedHandoffSummary {
  /** "Custom Kit", "Send your design to the shop". */
  title: string
  /** "Size: M", "Name: RIVERA", "Kit #: 1042". */
  lines: string[]
  /** The files it sends, as the shopper named them. */
  files?: Array<{ name: string; size: number }>
  /** What it costs, as the server answered it: "$189.00". */
  priceLabel?: string
  /** The verb for the sheet's button when this is the hand-off's last cart action: "Add to cart". */
  confirmLabel?: string
}

/** What a committed action leaves behind for the sheet. */
export interface EmbedHandoffDone {
  /** The action put something in the cart, so the sheet offers Checkout. */
  cart?: boolean
}

export type EmbedHandoffCommit = () => Promise<
  { ok: true; done?: EmbedHandoffDone } | { ok: false; message: string }
>

/** A prepared action: what the sheet shows, and what the tap runs. */
export type EmbedHandoffPrepared =
  | { ok: true; summary: EmbedHandoffSummary; commit: EmbedHandoffCommit }
  | { ok: false; error: EmbedHandoffError; message: string }

export interface EmbedHandoffActionDefinition {
  /** The plugin that answers the action. */
  pluginId: string
  /** Its name in the message: `cart.add`. */
  action: string
  /**
   * The entity-picker kind (`plugins.config.json` `entityPickers`) whose
   * chosen record on the block allows this action: `products`, `forms`. An
   * action the block names no record of that kind for is not allowed.
   */
  allowKind: string
  /**
   * Reads the payload and checks it against the one record the block allows.
   * Pure and synchronous: anything that needs the network is `prepare`'s.
   * Nothing here has run anything.
   */
  read(
    payload: Record<string, unknown>,
    allowedId: string,
  ): { ok: true; value: unknown } | { ok: false; error: EmbedHandoffError }
  /**
   * Looks up what the action would do (a product's price, from the server)
   * and returns the sheet's summary and the commit the tap runs. Reads only;
   * writes nothing.
   */
  prepare(value: unknown, context: EmbedHandoffContext): Promise<EmbedHandoffPrepared>
}

const actions = new Map<string, EmbedHandoffActionDefinition>()

/**
 * Adds an action a hand-off may name. Any plugin may add one, from its site
 * entry. The first registration of a name wins, so a later plugin cannot take
 * over an action another one answers.
 */
export function registerEmbedHandoffAction(definition: EmbedHandoffActionDefinition): void {
  if (!ACTION_PATTERN.test(definition.action)) {
    throw new Error(`Embed hand-off action "${definition.action}" is not a valid name`)
  }
  if (actions.has(definition.action)) return
  actions.set(definition.action, definition)
}

export function getEmbedHandoffAction(action: string): EmbedHandoffActionDefinition | undefined {
  return actions.get(action)
}

export function listEmbedHandoffActions(): readonly EmbedHandoffActionDefinition[] {
  return [...actions.values()]
}

/** Test seam. */
export function resetEmbedHandoffActionsForTests(): void {
  actions.clear()
}

/** What a block allows: per entity-picker kind, the one record it chose. */
export type EmbedHandoffAllowance = Readonly<Record<string, string | undefined>>

export interface EmbedHandoffPlannedAction {
  definition: EmbedHandoffActionDefinition
  value: unknown
}

/**
 * Checks every action of a message against the registry and the block's
 * allowance, before anything is looked up. One action refused refuses the
 * whole hand-off: a shopper is never shown half of what the embed asked for.
 */
export function planEmbedHandoff(
  message: EmbedHandoffMessage,
  allowance: EmbedHandoffAllowance,
  lookup: (action: string) => EmbedHandoffActionDefinition | undefined = getEmbedHandoffAction,
): { ok: true; planned: EmbedHandoffPlannedAction[] } | { ok: false; error: EmbedHandoffError } {
  const planned: EmbedHandoffPlannedAction[] = []
  for (const request of message.actions) {
    const definition = lookup(request.action)
    if (!definition) return { ok: false, error: 'unknown-action' }
    const allowedId = allowance[definition.allowKind]
    if (!allowedId) return { ok: false, error: 'not-allowed' }
    const read = definition.read(request.payload, allowedId)
    if ('error' in read) return { ok: false, error: read.error }
    planned.push({ definition, value: read.value })
  }
  return { ok: true, planned }
}

/*==========================================
 * LOADING THE PLUGINS THAT ANSWER.
 *
 * A published page loads a plugin's site code only where it places one of
 * that plugin's elements (`required-site-plugins.ts`). A page whose only
 * element is the embed has none of commerce's or forms' code, so the actions
 * they register are not there. The page that renders the site hands this
 * module a loader, and the block asks it for the plugins whose records it
 * allows, when a hand-off arrives: the code loads for the shopper who used
 * the embed, and for nobody else. The loader only ever loads plugins the
 * site has switched on.
 *=========================================*/

type EmbedHandoffPluginLoader = (pluginIds: readonly string[]) => Promise<void>

let pluginLoader: EmbedHandoffPluginLoader | null = null

/** Set by the surface that renders a published page. */
export function setEmbedHandoffPluginLoader(loader: EmbedHandoffPluginLoader | null): void {
  pluginLoader = loader
}

/** Loads the plugins named, where a loader is set; resolves either way. */
export async function ensureEmbedHandoffPlugins(pluginIds: readonly string[]): Promise<void> {
  if (!pluginLoader || pluginIds.length === 0) return
  await pluginLoader(pluginIds).catch((): void => undefined)
}
