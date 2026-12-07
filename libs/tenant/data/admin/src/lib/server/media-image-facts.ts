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

// By path rather than through a barrel, as `get-media-asset-facts.ts` does:
// every `@aglyn/aglyn` barrel re-exports into published pages.
import {
  MEDIA_ASSET_FACT_FIELDS,
  type MediaAssetDocument,
  mediaAssetDocumentPath,
  mediaAssetFactsFromDocument,
} from '@aglyn/aglyn/app-utils/media-asset-facts'
import {
  isMediaRef,
  mediaCdnVersionToken,
  mediaRefFromCdnPath,
  mediaRefFromStorageUrl,
  parseMediaRef,
} from '@aglyn/aglyn/app-utils/media-ref'
import { firebaseAdmin } from './firebase-admin'

/**
 * What a picture's library document says about it NOW, for a surface that
 * stores the picture as a plain value (a product's photos, a stay's, a
 * service's) rather than as a page node the composition already reads.
 */
export interface MediaImageFacts {
  /**
   * The asset's content hash. Passed to `siteRelativeMediaSrc` as `version`,
   * it makes the URL the VERSIONED one (AGL-3485), which the browser keeps for
   * a year instead of asking again every minute.
   */
  version?: string
  /**
   * The asset's own pixel width. Passed to `mediaCdnSrcSet` as `sourceWidth`,
   * it ends the candidate list at the photo's real size (AGL-3486), so a
   * retina screen is not offered a 1920 copy of a 449-pixel photo.
   */
  width?: number
}

/**
 * How many documents ONE call reads. Sized for a page of a storefront grid
 * plus a product's gallery; a value past it simply keeps its stable URL,
 * which is how every store photo rendered before this.
 */
export const MEDIA_IMAGE_FACTS_PER_READ = 100

/** The library reference a stored picture value names, or null. */
function referenceOf(value: string): { scope: string; mediaId: string } | null {
  // `isMediaRef` is a guard on `string`, so its false branch would narrow
  // `value` to `never`; the url forms are read off a copy.
  const url = String(value)
  if (isMediaRef(value)) return parseMediaRef(value)
  // A stored CDN url may carry a query (`?w=`) or an origin; neither changes
  // which asset it names.
  const stored =
    mediaRefFromStorageUrl(url) ?? mediaRefFromCdnPath(url.split(/[?#]/)[0])
  return stored ? parseMediaRef(stored) : null
}

/**
 * The current facts of each stored picture value `hostId`'s pages show, keyed
 * by the value exactly as it was handed in, in ONE projected `getAll`.
 *
 * Why store photos need this: a page's Image element is given its asset's
 * content hash by the composition (`get-media-asset-facts.ts`) and renders
 * the versioned URL. A product's photos are not page nodes, so they rendered
 * the stable URL, which the browser may keep for only 60 seconds. Every visit
 * and every grid-to-product click asked for every photo again, and on a quiet
 * site most of those asks go past the edge to the origin, which takes
 * 0.5–2.5 s a photo (measured 2026-12-07).
 *
 * The same verdict as the composition decides which values answer
 * (`mediaAssetFactsFromDocument`): a live, public asset this site may be
 * shown. Anything else, a hotlinked URL, a deleted or private asset, a failed
 * read, gets no entry and keeps its stable URL. Fail-open, because a
 * Firestore fault must never strip a storefront of its photos.
 *
 * A stale token is safe by the CDN's own contract: a `v=` that no longer names
 * the current bytes is answered with the current bytes under the stable URL's
 * short policy, so a replaced photo shows its new picture, never a year of
 * the old one.
 */
export async function readMediaImageFacts(options: {
  hostId: string
  values: Iterable<string | null | undefined>
}): Promise<Map<string, MediaImageFacts>> {
  const { hostId } = options
  const out = new Map<string, MediaImageFacts>()
  /** One read per DOCUMENT, however many values name it. */
  const documents = new Map<
    string,
    { scope: string; values: string[] }[]
  >()
  for (const value of options.values) {
    if (typeof value !== 'string' || !value) continue
    const ref = referenceOf(value)
    if (!ref) continue
    const path = mediaAssetDocumentPath(ref)
    if (!path) continue
    const named = documents.get(path)
    if (named) {
      const same = named.find((entry) => entry.scope === ref.scope)
      if (same) {
        if (!same.values.includes(value)) same.values.push(value)
      } else named.push({ scope: ref.scope, values: [value] })
    } else if (documents.size < MEDIA_IMAGE_FACTS_PER_READ) {
      documents.set(path, [{ scope: ref.scope, values: [value] }])
    }
  }
  if (!documents.size) return out
  try {
    const firestore = firebaseAdmin.app().firestore()
    const paths = [...documents.keys()]
    const snapshots = await firestore.getAll(
      ...paths.map((path) => firestore.doc(path)),
      { fieldMask: [...MEDIA_ASSET_FACT_FIELDS] },
    )
    snapshots.forEach((snapshot, index) => {
      if (!snapshot.exists) return
      const document: MediaAssetDocument = {}
      for (const field of MEDIA_ASSET_FACT_FIELDS) {
        document[field] = snapshot.get(field)
      }
      for (const { scope, values } of documents.get(paths[index]) ?? []) {
        const found = mediaAssetFactsFromDocument(document, { scope }, hostId)
        if (!found) continue
        const facts: MediaImageFacts = {
          ...(mediaCdnVersionToken(found.contentHash)
            ? { version: found.contentHash as string }
            : {}),
          ...(typeof found.width === 'number' &&
          Number.isFinite(found.width) &&
          found.width > 0
            ? { width: Math.round(found.width) }
            : {}),
        }
        if (!facts.version && !facts.width) continue
        for (const value of values) out.set(value, facts)
      }
    })
    return out
  } catch (error) {
    console.error(
      '[media-image-facts] read failed; pictures keep their stable URLs',
      error,
    )
    return new Map()
  }
}
