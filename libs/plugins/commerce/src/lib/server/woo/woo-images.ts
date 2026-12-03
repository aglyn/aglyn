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

/*==========================================
 * AN APP'S PRODUCT IMAGES, COPIED INTO THE SITE'S LIBRARY.
 *
 * WooCommerce downloads every image a product write names by `src` into the
 * store's own media library, and so does this. A picture left on the app's
 * host would not show: such hosts refuse other sites' pages (Tapstitch's
 * answers 403 to any page that is not its own), and a published page loads
 * pictures from the site's own addresses anyway.
 *
 * Each address is fetched once, under the outbound rules every configured
 * address follows (https, a public server, no redirect, a size cap), and
 * added to the site's own library by `addMediaToLibrary`, with every check an
 * upload has. The copy is remembered by its source address, so an app that
 * sends the same pictures on every update adds no second copy. An address
 * already the store's own is kept as it is. A picture that cannot be fetched
 * or is not one is left out, as WooCommerce leaves out an image it cannot
 * sideload; the product is written without it.
 *=========================================*/

import { firebaseAdmin, readConfiguredPublicBytes } from '@aglyn/tenant-data-admin'
import { addMediaToLibrary, isMediaIngestRefusal } from '@aglyn/tenant-data-admin/server/media-ingest'
import { createHash } from 'node:crypto'
import type { WooRequestContext } from './woo-context'

/** The largest picture fetched; a larger one is left out. */
export const WOO_IMAGE_MAX_BYTES = 20 * 1024 * 1024

/** How long one picture's host has to answer. */
export const WOO_IMAGE_TIMEOUT_MS = 15_000

/** Pictures copied for one write; WooCommerce sets no limit, a request must. */
export const WOO_IMAGES_PER_WRITE = 20

/** Remembered copies per store; the oldest go first. */
const REMEMBERED_MAX = 2_000

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** Where the store keeps the copies it made, by source address. */
const copiesDoc = (ctx: Pick<WooRequestContext, 'hostId'>) =>
  firebaseAdmin.app().firestore().collection('hosts').doc(ctx.hostId).collection('wooMeta').doc('images')

/** The key a source address is remembered under. */
export function wooImageKey(src: string): string {
  return createHash('sha256').update(src).digest('hex').slice(0, 32)
}

/**
 * The store's own address for `src` when it is already one: a page-relative
 * library address, or an absolute one on the store's own origin (an app
 * sends back the `src` it was given). `null` for anyone else's address.
 */
export function storeOwnImage(src: string, origin: string): string | null {
  if (src.startsWith('/') && !src.startsWith('//')) return src
  try {
    const url = new URL(src)
    if (url.origin === new URL(origin).origin) return `${url.pathname}${url.search}`
    if (url.hostname === 'firebasestorage.googleapis.com') return src
  } catch {
    return null
  }
  return null
}

/** A file name for the copy, from the product's name and the source's type. */
export function wooImageFileName(productName: string, index: number, contentType: string): string {
  const base = productName.replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'product'
  const extension = contentType === 'image/jpeg' ? 'jpg' : contentType.split('/')[1] || 'img'
  return `${base}-${index + 1}.${extension}`
}

export interface WooImageDeps {
  fetchBytes?: typeof readConfiguredPublicBytes
  addMedia?: typeof addMediaToLibrary
  readCopies?: () => Promise<Record<string, { src: string; address: string; atMs: number }>>
  writeCopies?: (copies: Record<string, { src: string; address: string; atMs: number }>) => Promise<void>
  now?: () => number
}

/**
 * Each source address the write names, as the store's own address: a copy
 * in the site's library, or `null` when it could not be made. Answers in the
 * order given.
 */
export async function copyWooImages(
  ctx: Pick<WooRequestContext, 'hostId' | 'origin' | 'api' | 'grantId'>,
  productName: string,
  sources: readonly string[],
  deps: WooImageDeps = {},
): Promise<Map<string, string | null>> {
  const fetchBytes = deps.fetchBytes ?? readConfiguredPublicBytes
  const addMedia = deps.addMedia ?? addMediaToLibrary
  const now = deps.now ?? Date.now
  const readCopies =
    deps.readCopies ?? (async () => ((await copiesDoc(ctx).get()).data()?.['copies'] ?? {}) as Record<string, { src: string; address: string; atMs: number }>)
  const writeCopies = deps.writeCopies ?? (async (copies) => void (await copiesDoc(ctx).set({ copies })))
  const answers = new Map<string, string | null>()
  const wanted = [...new Set(sources)]
  const outside = wanted.filter((src) => {
    const own = storeOwnImage(src, ctx.origin)
    if (own) answers.set(src, own)
    return !own
  })
  if (!outside.length) return answers
  const copies = await readCopies().catch(() => ({}) as Record<string, { src: string; address: string; atMs: number }>)
  let added = false
  let copied = 0
  for (const [index, src] of outside.entries()) {
    const key = wooImageKey(src)
    const known = copies[key]
    if (known?.src === src && known.address) {
      answers.set(src, known.address)
      continue
    }
    if (copied >= WOO_IMAGES_PER_WRITE) {
      answers.set(src, null)
      continue
    }
    copied += 1
    const address = await copyOne(ctx, productName, index, src, fetchBytes, addMedia)
    answers.set(src, address)
    if (address) {
      copies[key] = { src, address, atMs: now() }
      added = true
    }
  }
  if (added) {
    const kept = Object.entries(copies)
      .sort(([, a], [, b]) => b.atMs - a.atMs)
      .slice(0, REMEMBERED_MAX)
    await writeCopies(Object.fromEntries(kept)).catch(() => undefined)
  }
  return answers
}

async function copyOne(
  ctx: Pick<WooRequestContext, 'hostId' | 'api' | 'grantId'>,
  productName: string,
  index: number,
  src: string,
  fetchBytes: typeof readConfiguredPublicBytes,
  addMedia: typeof addMediaToLibrary,
): Promise<string | null> {
  let read: Awaited<ReturnType<typeof readConfiguredPublicBytes>>
  try {
    read = await fetchBytes(src, { method: 'GET', signal: AbortSignal.timeout(WOO_IMAGE_TIMEOUT_MS) }, { maxBytes: WOO_IMAGE_MAX_BYTES })
  } catch {
    return null
  }
  if (!('status' in read) || read.status < 200 || read.status >= 300 || !read.bytes?.length) return null
  if (!IMAGE_TYPES.has(read.contentType)) return null
  const scopeRef = ctx.api.firestore.collection('hosts').doc(ctx.hostId)
  const result = await addMedia({
    firestore: ctx.api.firestore,
    org: ctx.api.org,
    orgId: ctx.api.orgId,
    scope: { collection: 'hosts', base: `hosts/${ctx.hostId}`, hostId: ctx.hostId, cdnScope: ctx.hostId },
    scopeRef,
    bytes: read.bytes,
    contentType: read.contentType,
    fileName: wooImageFileName(productName, index, read.contentType),
    alt: productName.slice(0, 500) || null,
    uploadedBy: `woo:${ctx.grantId}`,
  }).catch(() => null)
  if (!result || isMediaIngestRefusal(result)) return null
  return result.cdnPath || result.url || null
}

/**
 * A product's `mediaUrls` from the copies made for its sources, in order and
 * once each. A library address is page-relative (`/api/media/cdn/…`) and a
 * product takes http(s) URLs only, so each is written on the store's own
 * origin; written relative, the product write refused the whole update.
 * A source with no copy is dropped rather than hotlinked.
 */
export function libraryImageUrls(sources: string[], copies: Map<string, string | null>, origin: string): string[] {
  const urls: string[] = []
  for (const src of sources) {
    const address = copies.get(src)
    if (!address) continue
    let url: string
    try {
      url = new URL(address, origin).href
    } catch {
      continue
    }
    if (!urls.includes(url)) urls.push(url)
  }
  return urls
}
