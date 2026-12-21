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

import * as Aglyn from '@aglyn/aglyn'

/**
 * The `srcSet` and `sizes` a storefront product photo carries, so the browser
 * fetches the resized WebP copy that fits the box instead of the original
 * upload.
 *
 * Every commerce image used to name only the bare CDN url, which the CDN
 * answers with the original: a shop that imported its catalog got 0.6–1.4 MB
 * PNGs in a 360px grid card, about 11 MB for one collection page, where the
 * 640px WebP copy of the same photo is ~55 KB. The Image element has carried
 * a `srcSet` since AGL-175; the store surfaces never did.
 *
 * `sizes` is the width the photo renders at, per breakpoint, written by each
 * caller from its own grid. Every caller also gives the `<img>` a CSS width
 * (CardMedia's own `width: 100%`, or a fixed thumbnail edge), which is what
 * `mediaCdnSrcSet` asks for: with `w` descriptors and no CSS width the image
 * would be laid out at `sizes`.
 *
 * A url that is not ours (a hotlinked photo) has no variants, so it gets
 * neither attribute and renders exactly as before.
 */
export function storeImageSizing(
  src: string | undefined | null,
  sizes: string,
  /**
   * The photo's own pixel width, when the server read it off the library
   * document (`readMediaImageFacts`): the list then stops at the photo's real
   * size instead of offering copies larger than it (AGL-3486).
   */
  sourceWidth?: number | null,
): { srcSet?: string; sizes?: string } {
  const srcSet = Aglyn.mediaCdnSrcSet(src, { sourceWidth })
  return srcSet ? { srcSet, sizes } : {}
}

/**
 * `sizes` for a card in a grid of `columns` columns at `md` and up and
 * `narrowColumns` below it. Overstates by the page gutter, which only ever
 * picks the next step up, never a blurry one.
 */
export function gridImageSizes(columns: number, narrowColumns: number): string {
  const wide = Math.max(1, Math.round(columns))
  const narrow = Math.max(1, Math.round(narrowColumns))
  return `(min-width: 900px) ${Math.ceil(100 / wide)}vw, ${Math.ceil(100 / narrow)}vw`
}
