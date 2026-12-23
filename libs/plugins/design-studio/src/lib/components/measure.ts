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

import { useEffect, useState } from 'react'
import type { LetterMetrics, MeasureLetters } from '../model/lettering'

/*==========================================
 * MEASURING LETTERS IN THE BROWSER (AGL-4333): how wide and tall a font
 * really draws some words, for the layout in model/lettering.ts.
 *=========================================*/

/** Measured at this size and scaled, so a size in inches measures as well as one in pixels. */
const MEASURE_SIZE = 100

let canvas: HTMLCanvasElement | null = null

/** The CSS font for a family, as the preview draws it. */
export const cssFont = (font: string | undefined, size: number) => `${font ? 400 : 700} ${size}px ${font ? `"${font}", sans-serif` : 'sans-serif'}`

/** Measures words in the browser; null on the server or without a canvas. */
export const measureLetters: MeasureLetters = (text, font, size) => {
  if (typeof document === 'undefined' || !text) return null
  canvas ??= document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return null
  context.font = cssFont(font, MEASURE_SIZE)
  context.textAlign = 'center'
  context.textBaseline = 'alphabetic'
  const metrics = context.measureText(text)
  const ratio = size / MEASURE_SIZE
  const measured: LetterMetrics = {
    left: metrics.actualBoundingBoxLeft * ratio,
    right: metrics.actualBoundingBoxRight * ratio,
    ascent: metrics.actualBoundingBoxAscent * ratio,
    descent: metrics.actualBoundingBoxDescent * ratio,
  }
  return measured.left + measured.right > 0 ? measured : null
}

/** Waits for the fonts to load, so they measure as they draw. */
export async function loadFonts(fonts: readonly (string | undefined)[]): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return
  await Promise.all([...new Set(fonts)].filter(Boolean).map((font) => document.fonts.load(cssFont(font, MEASURE_SIZE)).catch(() => [])))
}

/**
 * The browser's measure once a font has loaded, else nothing: the server and
 * the first paint estimate the same way, and the letters settle when the
 * font arrives.
 */
export function useMeasure(font: string | undefined): MeasureLetters | undefined {
  const [ready, setReady] = useState<string | null>(null)
  const key = font ?? ''
  useEffect(() => {
    let live = true
    void loadFonts([font]).then(() => {
      if (live) setReady(key)
    })
    return () => {
      live = false
    }
  }, [font, key])
  return ready === key ? measureLetters : undefined
}
