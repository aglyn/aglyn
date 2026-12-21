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

import type { SavedLetterLayout } from './design'
import { DEFAULT_MIN_SQUEEZE, fontSetting, type DesignTemplateData, type DesignZone } from './template'

/*==========================================
 * HOW WORDS SIT IN A ZONE (AGL-4333): one layout for the live preview, the
 * preview picture and the print file, so what the shopper sees is what prints.
 *
 * - The size is the zone's height, times the zone's own size correction,
 *   times the font's adjustment for words or numbers.
 * - Words too wide for the zone are first squeezed sideways, down to the
 *   template's narrowest (78% unless it says otherwise), then shrink evenly.
 *   A font marked "no squeeze" only shrinks.
 * - The words are centered on the letters as drawn, not on the font's line
 *   box, so a font with drips or tall capitals still sits in the middle.
 *
 * Measuring needs the font itself, which only a browser has. Without a
 * measurement the layout estimates the width and centers on the line box.
 *==========================================*/

/** What a font draws for some words at one size, in the same units as the size. */
export interface LetterMetrics {
  /** From the anchor (the words' middle) to the leftmost ink. */
  left: number
  /** From the anchor to the rightmost ink. */
  right: number
  /** From the baseline up to the highest ink. */
  ascent: number
  /** From the baseline down to the lowest ink. */
  descent: number
}

/** Measures words in a font at a size, or null when it can't. */
export type MeasureLetters = (text: string, font: string | undefined, size: number) => LetterMetrics | null

export interface LetterLayout {
  /** The words as they print (in capitals when the zone says so). */
  text: string
  fontSize: number
  /** How much the words are squeezed sideways, 1 = not at all. */
  squeeze: number
  /** Where the anchor sits from the zone's middle, before the squeeze. */
  dx: number
  dy: number
  /** True when `dy` is from the baseline; false when it is from the middle of the line box. */
  onBaseline: boolean
}

/** The words a zone prints, as they print. */
export function printedText(zone: Pick<DesignZone, 'capitals'>, text: string): string {
  return zone.capitals ? text.toUpperCase() : text
}

export function layoutLetters(input: {
  template: Pick<DesignTemplateData, 'fonts' | 'minSqueeze'>
  zone: Pick<DesignZone, 'kind' | 'scale' | 'capitals'>
  text: string
  font: string | undefined
  box: { width: number; height: number }
  measure?: MeasureLetters
}): LetterLayout {
  const { template, zone, font, box, measure } = input
  const text = printedText(zone, input.text)
  const setting = fontSetting(template as DesignTemplateData, font)
  const adjustment = (zone.kind === 'number' ? setting?.numberScale : setting?.wordScale) ?? 1
  const base = box.height * 0.8 * (zone.scale ?? 1) * adjustment
  const minSqueeze = setting?.noSqueeze ? 1 : template.minSqueeze ?? DEFAULT_MIN_SQUEEZE
  const metrics = base > 0 && text ? measure?.(text, font, base) ?? null : null
  // Fonts average a little over half an em a letter; good enough to fit by
  // before the browser can measure.
  const width = metrics ? metrics.left + metrics.right : text.length * base * 0.6
  let squeeze = 1
  let fontSize = base
  if (width > box.width && width > 0) {
    squeeze = Math.max(minSqueeze, box.width / width)
    if (width * squeeze > box.width) fontSize = (base * box.width) / (width * squeeze)
  }
  const ratio = base > 0 ? fontSize / base : 1
  if (!metrics) return { text, fontSize, squeeze, dx: 0, dy: 0, onBaseline: false }
  return {
    text,
    fontSize,
    squeeze,
    dx: ((metrics.left - metrics.right) / 2) * ratio,
    dy: ((metrics.ascent - metrics.descent) / 2) * ratio,
    onBaseline: true,
  }
}

/** A layout to keep with the design, each length a share of the zone's height. */
export function saveLayout(laid: LetterLayout, boxHeight: number): SavedLetterLayout {
  const share = (value: number) => Math.round((value / boxHeight) * 10000) / 10000
  return { text: laid.text, size: share(laid.fontSize), squeeze: Math.round(laid.squeeze * 10000) / 10000, dx: share(laid.dx), dy: share(laid.dy), baseline: laid.onBaseline }
}

/** A kept layout at a zone's size. */
export function restoreLayout(saved: SavedLetterLayout, boxHeight: number): LetterLayout {
  return {
    text: saved.text,
    fontSize: saved.size * boxHeight,
    squeeze: saved.squeeze,
    dx: saved.dx * boxHeight,
    dy: saved.dy * boxHeight,
    onBaseline: saved.baseline,
  }
}
