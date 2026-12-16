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

import { pluginRecordFileUrl } from '@aglyn/aglyn/app-utils/plugin-records'
import { resolvePluginServices } from '@aglyn/aglyn/plugin-manager/plugin-services'
import {
  LINE_EXTENSION_RESOLVER_CONTRACT,
  type LineExtensionResolver,
} from '../contracts'
import * as CommerceModel from '../model'

/**
 * The server half of line extensions (AGL-4289): asking the owning plugin
 * what a cart line's records show, and telling it when the shopper starts
 * paying for them. See `model/line-extensions.ts`.
 */

/** The resolver registered for a plugin's records, or null when none is. */
export function lineExtensionResolverFor(pluginId: string): LineExtensionResolver | null {
  for (const registration of resolvePluginServices(LINE_EXTENSION_RESOLVER_CONTRACT)) {
    try {
      if (registration.impl.handles(pluginId)) return registration.impl
    } catch {
      // A resolver that cannot say is one that does not answer.
    }
  }
  // Nothing registered for it: the records the platform keeps for plugins
  // (AGL-4291), which is how a marketplace plugin, with no server code of
  // its own, puts a record on a line.
  return pluginRecordLineResolver
}

/**
 * A line's record from the platform's plugin storage (AGL-4291): the record
 * must be the named plugin's, on this site, carry what a line shows of it
 * (`line`), and, when it names a product, be for this one. The plugin must
 * still run on the site. Its preview is one of its own files, served by the
 * site; its text is the record's, cleaned again by the caller.
 */
export const pluginRecordLineResolver: LineExtensionResolver = {
  handles: () => true,
  async resolve(request) {
    const stored = await import('./plugin-record-line')
    const found = await stored.readStoredRecordLine({ hostId: request.hostId, pluginId: request.pluginId, recordId: request.ref })
    if (!found) return null
    if (found.line.productId && found.line.productId !== request.productId) return null
    if (!(await stored.sitePluginAllowed(request.hostId, request.pluginId))) return null
    const preview = found.line.previewFileId ? found.files.find((file) => file.id === found.line.previewFileId) : undefined
    return {
      title: found.line.title,
      summary: found.line.summary,
      ...(preview ? { previewUrl: pluginRecordFileUrl(request.hostId, request.ref, preview.id) } : {}),
      files: found.files.map((file) => ({ name: file.name, contentType: file.contentType, size: file.size })),
    }
  },
  async lock(request) {
    const stored = await import('./plugin-record-line')
    await stored.lockStoredRecord({ hostId: request.hostId, pluginId: request.pluginId, recordId: request.ref, checkoutId: request.checkoutId })
  },
}

/**
 * What a line's extensions show, each asked of its owner. `null` when any one
 * does not resolve — no resolver, a record the owner does not hold for this
 * site and product, or a resolver that failed — because a line must never be
 * bought without the record the shopper made for it. An empty list for a line
 * that carries none.
 */
export async function resolveLineExtensions(
  hostId: string,
  line: Pick<CommerceModel.CartLine, 'productId' | 'variantId' | 'extensions'>,
): Promise<CommerceModel.LineExtensionView[] | null> {
  const references = CommerceModel.lineExtensionsFrom(line.extensions)
  if (!references.length) return []
  const views: CommerceModel.LineExtensionView[] = []
  for (const reference of references) {
    const resolver = lineExtensionResolverFor(reference.pluginId)
    if (!resolver) return null
    try {
      const answer = await resolver.resolve({
        hostId,
        pluginId: reference.pluginId,
        ref: reference.ref,
        productId: line.productId,
        ...(line.variantId ? { variantId: line.variantId } : {}),
      })
      const view = answer ? CommerceModel.cleanLineExtensionView(reference, answer) : null
      if (!view) return null
      views.push(view)
    } catch (error) {
      console.warn('Line extension resolve failed', reference.pluginId, error)
      return null
    }
  }
  return views
}

/**
 * Tells each line's owners the shopper is paying for their records now
 * (`checkoutId`: the session being paid). Best effort and never throws: a
 * lock that failed leaves a record editable, which the order's own snapshot
 * of it (written by the webhook) makes harmless to history.
 */
export async function lockLineExtensions(
  hostId: string,
  lines: ReadonlyArray<Pick<CommerceModel.CartLine, 'extensions'>>,
  checkoutId: string,
): Promise<void> {
  const references = lines.flatMap((line) => CommerceModel.lineExtensionsFrom(line.extensions))
  await Promise.all(
    references.map(async (reference) => {
      const resolver = lineExtensionResolverFor(reference.pluginId)
      if (!resolver?.lock) return
      try {
        await resolver.lock({ hostId, pluginId: reference.pluginId, ref: reference.ref, checkoutId })
      } catch (error) {
        console.warn('Line extension lock failed', reference.pluginId, error)
      }
    }),
  )
}

/** The cart route's refusal when a named extension did not resolve. */
export const LINE_EXTENSION_REFUSED_MESSAGE =
  'This item’s design could not be found. Open it again and add it to your cart from there.'
