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
 * WHAT A SHOPPER'S FILE WILL PRINT LIKE (AGL-4288).
 *
 * Two questions, answered in the browser before a logo is placed, so the
 * shopper hears it while they can still send a better file:
 *
 * - an SVG that only wraps a picture (an `<image>` and no shapes) prints
 *   as that picture, not as sharp vector art;
 * - a picture (PNG, JPEG, or one inside an SVG) prints sharp only with
 *   enough pixels for the size it is printed at.
 *=========================================*/

export interface SvgArtworkReport {
  /** It holds at least one embedded or linked picture. */
  hasRaster: boolean
  /** It holds pictures and no shapes or text of its own: a picture in an SVG wrapper. */
  rasterOnly: boolean
}

const SHAPES = /<(path|rect|circle|ellipse|line|polyline|polygon|text|use)\b/i
const IMAGES = /<image\b/i

/** Reads an SVG's text for pictures and shapes. Never runs it. */
export function svgArtworkReport(svg: string): SvgArtworkReport {
  const hasRaster = IMAGES.test(svg)
  return { hasRaster, rasterOnly: hasRaster && !SHAPES.test(svg) }
}

/** Pixels per inch a picture prints at when it fills a box of the given inches. */
export function printDpi(pixels: { width: number; height: number }, inches: { width: number; height: number }): number {
  if (!(pixels.width > 0 && pixels.height > 0 && inches.width > 0 && inches.height > 0)) return 0
  return Math.floor(Math.min(pixels.width / inches.width, pixels.height / inches.height))
}

/**
 * Below this a picture prints soft. Large-format work (a wrap seen from ten
 * feet) gets by on less than a shirt seen at arm's length, so the floor
 * falls as the print grows.
 */
export function minimumPrintDpi(inches: { width: number; height: number }): number {
  const longest = Math.max(inches.width, inches.height)
  if (longest >= 48) return 72
  if (longest >= 18) return 100
  return 150
}

/** What the shopper reads about a file, or null when it will print well. */
export function artworkWarning(
  file: { contentType: string; svgReport?: SvgArtworkReport; pixels?: { width: number; height: number } },
  inches: { width: number; height: number },
): string | null {
  if (file.contentType === 'image/svg+xml') {
    if (file.svgReport?.rasterOnly) {
      return 'This SVG is a picture inside an SVG file, so it prints like a picture. For the sharpest print, send the original vector logo.'
    }
    return null
  }
  if (file.pixels) {
    const dpi = printDpi(file.pixels, inches)
    if (dpi > 0 && dpi < minimumPrintDpi(inches)) {
      return `This picture is small for its spot and may print blurry (about ${dpi} pixels per inch). Send a larger file or an SVG if you have one.`
    }
  }
  return null
}
