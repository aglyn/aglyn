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

import type { PluginRecordView, PluginStorage, PluginStorageResult } from '@aglyn/aglyn'
import { DESIGNS_COLLECTION, HIDDEN_COLLECTION, TEMPLATES_COLLECTION } from '../constants/bundle-common'
import { cleanDesign, designName } from '../model/design'
import { cleanDesignTemplate, type DesignTemplateData } from '../model/template'

/*==========================================
 * A SAVED DESIGN AWAY FROM ITS STUDIO (AGL-4348).
 *
 * My designs also sits on pages with no studio, such as the shopper's
 * account page. There a design is opened by going to the page it was made
 * on, which the record remembers, with the design named in the address.
 *=========================================*/

/** A cart was given it, so the cart and the order read it from here on (AGL-4344). */
export const isCarted = (record: PluginRecordView): boolean => record.data['inCart'] === true
const isHeld = (record: PluginRecordView) => record.locked || isCarted(record)

/** The most ids one list keeps: a shopper's designs are listed 200 at a time. */
const HIDDEN_LIMIT = 400
const hiddenIds = (record: PluginRecordView): string[] =>
  Array.isArray(record.data['designs']) ? record.data['designs'].filter((id): id is string => typeof id === 'string') : []

/** The designs on the shopper's list: what they saved, less what they took off it (AGL-4352). */
export async function listedDesigns(storage: PluginStorage): Promise<PluginStorageResult<PluginRecordView[]>> {
  const answer = await storage.mine(DESIGNS_COLLECTION)
  if ('error' in answer) return answer
  // A record with no line was only ever given a file: it was not saved.
  const saved = answer.value.filter((record) => record.line)
  if (!saved.some(isHeld)) return { ok: true, value: saved }
  const hidden = await storage.mine(HIDDEN_COLLECTION)
  const gone = new Set('error' in hidden ? [] : hidden.value.flatMap(hiddenIds))
  return { ok: true, value: saved.filter((record) => !gone.has(record.id)) }
}

/**
 * Takes a design off the shopper's list (AGL-4352). One nothing else holds is
 * deleted, with its files. One a cart or an order reads stays for them, and
 * is only named as taken off.
 */
export async function removeDesign(storage: PluginStorage, record: PluginRecordView): Promise<PluginStorageResult<true>> {
  // What the list showed may be old: another tab may have put it in a cart since.
  const fresh = await storage.get(record.id)
  if ('error' in fresh) return fresh.code === 'missing' ? { ok: true, value: true } : fresh
  if (!isHeld(fresh.value)) {
    const answer = await storage.remove(record.id)
    if (!('error' in answer) || answer.code === 'missing') return { ok: true, value: true }
    if (answer.code !== 'locked') return answer
  }
  const lists = await storage.mine(HIDDEN_COLLECTION)
  if ('error' in lists) return lists
  const [list] = lists.value
  const answer = list
    ? await storage.update(list.id, { data: { designs: [...new Set([...hiddenIds(list), record.id])].slice(-HIDDEN_LIMIT) } })
    : await storage.create({ collection: HIDDEN_COLLECTION, data: { designs: [record.id] } })
  return 'error' in answer ? answer : { ok: true, value: true }
}

/** The address's parameter that names the design to open. */
export const DESIGN_PARAM = 'design'

/** What a design record remembers of where it was made. */
export function designOrigin(productName?: string): { page?: string; productName?: string } {
  const page = globalThis.location?.pathname
  return { ...(page ? { page } : {}), ...(productName ? { productName } : {}) }
}

/** The page a design was made on: a path on this site, never another site's address. */
export function designPage(record: PluginRecordView): string | null {
  const page = record.data['page']
  return typeof page === 'string' && /^\/(?![/\\])/.test(page) ? page : null
}

export function designProductName(record: PluginRecordView): string {
  const name = record.data['productName']
  return typeof name === 'string' ? name : ''
}

/** A page's address with a design named in it. */
export function designHref(page: string, recordId: string): string {
  const here = globalThis.location?.origin ?? 'http://localhost'
  const url = new URL(page, here)
  url.searchParams.set(DESIGN_PARAM, recordId)
  return url.origin === here ? `${url.pathname}${url.search}${url.hash}` : url.href
}

/** The design the address names. */
export function linkedDesign(): string | null {
  return new URLSearchParams(globalThis.location?.search ?? '').get(DESIGN_PARAM) || null
}

/** Takes the design out of the address, so a reload brings back what the shopper has now. */
export function forgetLinkedDesign(): void {
  const url = new URL(globalThis.location.href)
  url.searchParams.delete(DESIGN_PARAM)
  globalThis.history.replaceState(globalThis.history.state, '', url)
}

/**
 * Names a saved design, or gives it back its automatic name when `title` is
 * blank. Without a template in hand, the design's own is read for that name.
 */
export async function nameDesign(
  storage: PluginStorage,
  record: PluginRecordView,
  title: string,
  inHand?: DesignTemplateData | null,
): Promise<{ title: string } | { error: string }> {
  const words = title.replace(/\s+/g, ' ').trim().slice(0, 80)
  const data = { ...record.data }
  delete data['title']
  if (words) data['title'] = words
  let shown = words
  if (!shown) {
    let template = inHand ?? null
    if (!template) {
      const answer = await storage.list(TEMPLATES_COLLECTION)
      const own = 'error' in answer ? undefined : answer.value.find((entry) => entry.id === data['templateId'])
      template = own ? cleanDesignTemplate(own.data) : null
    }
    if (!template) return { error: 'Type a name for this design.' }
    shown = designName(template, cleanDesign(data, template))
  }
  const answer = await storage.update(record.id, { data, line: { ...(record.line ?? { summary: [] }), title: shown } })
  return 'error' in answer ? { error: answer.error } : { title: words }
}
