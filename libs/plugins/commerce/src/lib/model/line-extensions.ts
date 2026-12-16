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
 * Line extensions (AGL-4289): a record ANOTHER plugin keeps about one line —
 * a shopper's design for a printed shirt, an engraving proof, a fitted
 * configuration — carried by the cart line and copied onto the order line.
 *
 * The cart holds only the reference, `{ pluginId, ref }`, the way it holds
 * only ids for everything else. What a line SHOWS of it (a title, a few lines
 * of summary, a preview picture, the files it holds) is answered by the
 * owning plugin's resolver on the server, every time the cart is read and
 * once more when the order is written. The browser never says what a design
 * contains, and nothing here is priced: a design that costs more does so
 * through the product's own add-ons, which commerce prices as it always has.
 *
 * Pure helpers; the cart route and the webhook own the I/O.
 */

/** What a cart line stores: whose record, and which. */
export interface CartLineExtension {
  /** The plugin that keeps the record, e.g. `aglyn.design-studio`. */
  pluginId: string
  /** The record's id in that plugin. Unguessable: whoever holds it may read it. */
  ref: string
}

/** One file a record holds, as a line names it. */
export interface LineExtensionFile {
  name: string
  contentType: string
  /** Bytes, when the owner knows. */
  size?: number
  /** What the file is for, in the owner's words: `Artwork`, `Print file`. */
  label?: string
}

/**
 * What a line shows of a record: answered by the owning plugin's resolver,
 * cleaned by {@link cleanLineExtensionView}, and copied onto the order line
 * as it stood when the order was placed.
 */
export interface LineExtensionView extends CartLineExtension {
  /** A short name for the record: `Custom design`. */
  title: string
  /** A few lines a person reads under the line: `Name: RILEY`, `Number: 27`. */
  summary: string[]
  /**
   * A picture of the record, shown in place of the product's picture.
   * An https address, or a path on the site (`/api/...`) the browser loads.
   */
  previewUrl?: string
  /** The files the record holds, by name; fetched through the owner's own routes. */
  files: LineExtensionFile[]
}

/** The most extensions one line carries. One is the case today; a few leave room. */
export const LINE_EXTENSION_MAX_PER_LINE = 3
/** The most summary lines one extension shows. */
export const LINE_EXTENSION_MAX_SUMMARY = 12
/** The longest summary line, title or file name kept. */
export const LINE_EXTENSION_MAX_TEXT = 200
/** The most files one extension names. */
export const LINE_EXTENSION_MAX_FILES = 40

/** A plugin id: the namespace ids plugins already use (`aglyn.calculator`). */
const PLUGIN_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/
/** A record id: long enough to be unguessable, and one path segment. */
const REF = /^[A-Za-z0-9_-]{16,128}$/

/** Whether a value is a well-formed reference. */
export function isCartLineExtension(value: unknown): value is CartLineExtension {
  if (!value || typeof value !== 'object') return false
  const { pluginId, ref } = value as Record<string, unknown>
  return typeof pluginId === 'string' && PLUGIN_ID.test(pluginId) && typeof ref === 'string' && REF.test(ref)
}

/**
 * The references a request asks for, cleaned: well-formed ones only, one per
 * plugin (a line carries one record of each kind), at most
 * {@link LINE_EXTENSION_MAX_PER_LINE}, sorted so the same set is the same key.
 * Anything malformed is DROPPED here and the caller decides whether an
 * absent extension is a refusal; the cart refuses a request that named one
 * it could not keep, so a shopper never buys a line without the design they
 * made.
 */
export function lineExtensionsFrom(value: unknown): CartLineExtension[] {
  const list = Array.isArray(value) ? value : value ? [value] : []
  const byPlugin = new Map<string, CartLineExtension>()
  for (const item of list.slice(0, LINE_EXTENSION_MAX_PER_LINE * 2)) {
    if (!isCartLineExtension(item)) continue
    if (!byPlugin.has(item.pluginId)) byPlugin.set(item.pluginId, { pluginId: item.pluginId, ref: item.ref })
  }
  return [...byPlugin.values()]
    .sort((a, b) => (a.pluginId < b.pluginId ? -1 : a.pluginId > b.pluginId ? 1 : 0))
    .slice(0, LINE_EXTENSION_MAX_PER_LINE)
}

/** Whether a request named any extension at all, well-formed or not. */
export function requestNamesLineExtensions(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 : Boolean(value)
}

/**
 * The part of a cart line's identity the extensions make: two designs of one
 * shirt are two lines, never one line of two. Empty when there are none, so a
 * line without them keeps the key it always had.
 */
export function lineExtensionKey(extensions: readonly CartLineExtension[] | undefined): string {
  if (!extensions?.length) return ''
  return extensions.map((item) => `${item.pluginId}=${item.ref}`).join('&')
}

/** Text a person reads: no control characters, one line, bounded. */
function cleanText(value: unknown, max = LINE_EXTENSION_MAX_TEXT): string {
  if (typeof value !== 'string') return ''
  return value
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/**
 * A preview address the storefront may draw: https anywhere, or a path on the
 * site itself. Never `javascript:`, `data:` or a protocol-relative `//host`,
 * which would let a resolver's answer point a shopper's browser anywhere.
 */
export function isLineExtensionPreviewUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false
  if (value.startsWith('/') && !value.startsWith('//')) return /^\/[A-Za-z0-9/_.~%?&=:+-]*$/.test(value)
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * A resolver's answer, made safe to store and show: text cleaned and
 * bounded, the preview kept only when it is an address the storefront may
 * draw, files named by name and type only. The reference is the one the line
 * asked for, never one the resolver answered with.
 */
export function cleanLineExtensionView(
  reference: CartLineExtension,
  answer: unknown,
): LineExtensionView | null {
  if (!answer || typeof answer !== 'object') return null
  const raw = answer as Record<string, unknown>
  const title = cleanText(raw['title']) || 'Details'
  const summary = (Array.isArray(raw['summary']) ? raw['summary'] : [])
    .map((line) => cleanText(line))
    .filter(Boolean)
    .slice(0, LINE_EXTENSION_MAX_SUMMARY)
  const files = (Array.isArray(raw['files']) ? raw['files'] : [])
    .map((file): LineExtensionFile | null => {
      if (!file || typeof file !== 'object') return null
      const entry = file as Record<string, unknown>
      const name = cleanText(entry['name'])
      const contentType = cleanText(entry['contentType'], 120)
      if (!name || !contentType) return null
      const size = Number(entry['size'])
      const label = cleanText(entry['label'], 60)
      return {
        name,
        contentType,
        ...(Number.isSafeInteger(size) && size >= 0 ? { size } : {}),
        ...(label ? { label } : {}),
      }
    })
    .filter((file): file is LineExtensionFile => Boolean(file))
    .slice(0, LINE_EXTENSION_MAX_FILES)
  const previewUrl = isLineExtensionPreviewUrl(raw['previewUrl']) ? raw['previewUrl'] : undefined
  return {
    pluginId: reference.pluginId,
    ref: reference.ref,
    title,
    summary,
    ...(previewUrl ? { previewUrl } : {}),
    files,
  }
}

/** The lines a person reads for a line's extensions, e.g. in a receipt. */
export function lineExtensionText(views: readonly LineExtensionView[] | undefined): string[] {
  return (views ?? []).flatMap((view) => [view.title, ...view.summary.map((line) => `  ${line}`)])
}

/** One line of text for a line's extensions, e.g. beside its name in an email. */
export function lineExtensionInline(views: readonly LineExtensionView[] | undefined): string {
  return (views ?? [])
    .map((view) => (view.summary.length ? `${view.title}: ${view.summary.join(', ')}` : view.title))
    .join('; ')
}

/**
 * The `extensions` an order line keeps: what its records showed when it was
 * bought, or — when one no longer resolved — its bare reference, so staff can
 * still find the record the shopper paid for. Empty for a line with none.
 */
export function lineExtensionsOnOrder(
  references: readonly CartLineExtension[] | undefined,
  views: readonly LineExtensionView[] | null | undefined,
): { extensions?: LineExtensionView[] } {
  if (views?.length) return { extensions: [...views] }
  const kept = lineExtensionsFrom(references)
  if (!kept.length) return {}
  return {
    extensions: kept.map((reference) => ({ ...reference, title: 'Details', summary: [], files: [] })),
  }
}

/**
 * A line's references as one payment-session metadata value (buy now, which
 * has no cart to read back): `pluginId=ref&pluginId=ref`. A processor holds
 * 500 characters a value, which three references always fit in.
 */
export function encodeLineExtensions(extensions: readonly CartLineExtension[] | undefined): string {
  return lineExtensionKey(lineExtensionsFrom(extensions))
}

/** The references {@link encodeLineExtensions} wrote; malformed parts dropped. */
export function decodeLineExtensions(value: unknown): CartLineExtension[] {
  if (typeof value !== 'string' || !value) return []
  return lineExtensionsFrom(
    value.split('&').map((part) => {
      const at = part.lastIndexOf('=')
      return at > 0 ? { pluginId: part.slice(0, at), ref: part.slice(at + 1) } : null
    }),
  )
}
