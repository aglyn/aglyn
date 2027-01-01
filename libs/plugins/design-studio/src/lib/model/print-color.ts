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

import { STANDARD_PRINT_TABLE } from './standard-print-table.generated'

/*==========================================
 * HOW A PICKED COLOR PRINTS (AGL-4350).
 *
 * Ink cannot make every color a screen shows. A template whose shop prints
 * in CMYK moves a color the shopper picks to the closest one that prints,
 * and names every color on the order by its ink: cyan, magenta, yellow and
 * black, each 0 to 100.
 *
 * The conversion is a table: for an even grid of screen colors, the ink that
 * prints closest, and the screen color that ink looks like. A color between
 * the grid's points is read between them. The standard table ships with the
 * plugin; a shop's own profile is read into one in the console
 * (`icc-profile.ts`).
 *=========================================*/

/** Cyan, magenta, yellow, black: percent, 0 to 100. */
export type Cmyk = [number, number, number, number]

export interface PrintTable {
  /** Grid points along each of red, green and blue. */
  size: number
  /** Seven bytes a point, as base64: ink (4), then the screen color it looks like (3). Red changes slowest. */
  data: string
}

/** A template's print colors: on, with the shop's own profile when it gave one. */
export interface DesignPrintColors {
  mode: 'cmyk'
  /** The shop's own profile, by its name, as its table. Absent, the standard one. */
  profile?: { name: string; table: PrintTable }
}

export const PRINT_TABLE_SIZE = 13
const POINT_BYTES = 7
const CHANNELS = 3

export function encodePrintTable(size: number, values: readonly number[]): PrintTable {
  let bytes = ''
  for (const value of values) bytes += String.fromCharCode(Math.round(Math.min(1, Math.max(0, value)) * 255))
  return { size, data: btoa(bytes) }
}

/** A table as stored or sent; undefined when it is not whole. */
export function cleanPrintTable(value: unknown): PrintTable | undefined {
  const raw = (value ?? {}) as Record<string, unknown>
  const { size, data } = raw
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 2 || size > 17 || typeof data !== 'string') return undefined
  const length = Math.ceil((size ** CHANNELS * POINT_BYTES) / 3) * 4
  return data.length === length && /^[A-Za-z0-9+/]+={0,2}$/.test(data) ? { size, data } : undefined
}

export function cleanPrintColors(value: unknown): DesignPrintColors | undefined {
  const raw = (value ?? {}) as Record<string, unknown>
  if (raw['mode'] !== 'cmyk') return undefined
  const profile = (raw['profile'] ?? {}) as Record<string, unknown>
  const table = cleanPrintTable(profile['table'])
  const name = typeof profile['name'] === 'string' ? profile['name'].trim().slice(0, 80) : ''
  return { mode: 'cmyk', ...(table ? { profile: { name: name || 'Your profile', table } } : {}) }
}

/** Ink percentages as typed or stored; undefined unless all four are there. */
export function cleanCmyk(value: unknown): Cmyk | undefined {
  if (!Array.isArray(value) || value.length !== 4) return undefined
  const parts = value.map((part) => (typeof part === 'number' && Number.isFinite(part) ? Math.round(Math.min(100, Math.max(0, part))) : null))
  return parts.includes(null) ? undefined : (parts as Cmyk)
}

export const cmykWords = ([c, m, y, k]: Cmyk): string => `C${c} M${m} Y${y} K${k}`

const opened = new Map<string, Uint8Array>()
function bytesOf(table: PrintTable): Uint8Array {
  let bytes = opened.get(table.data)
  if (!bytes) {
    bytes = Uint8Array.from(atob(table.data), (letter) => letter.charCodeAt(0))
    // The page uses one table; an editor trying profiles does not keep them all.
    if (opened.size > 4) opened.clear()
    opened.set(table.data, bytes)
  }
  return bytes
}

/** How a screen color prints: the ink, and what that ink looks like on the screen. */
export function printedColor(colors: DesignPrintColors, hex: string): { cmyk: Cmyk; hex: string } {
  const table = colors.profile?.table ?? STANDARD_PRINT_TABLE
  const bytes = bytesOf(table)
  const { size } = table
  const low: number[] = []
  const part: number[] = []
  for (let channel = 0; channel < CHANNELS; channel += 1) {
    const place = (parseInt(hex.slice(1 + channel * 2, 3 + channel * 2), 16) / 255) * (size - 1)
    low.push(Math.min(size - 2, Math.floor(place)))
    part.push(place - low[channel])
  }
  const mixed = new Array<number>(POINT_BYTES).fill(0)
  for (let corner = 0; corner < 1 << CHANNELS; corner += 1) {
    let weight = 1
    let at = 0
    for (let channel = 0; channel < CHANNELS; channel += 1) {
      const up = (corner >> channel) & 1
      weight *= up ? part[channel] : 1 - part[channel]
      at = at * size + low[channel] + up
    }
    if (weight) for (let index = 0; index < POINT_BYTES; index += 1) mixed[index] += weight * bytes[at * POINT_BYTES + index]
  }
  const cmyk = mixed.slice(0, 4).map((value) => Math.round((value / 255) * 100)) as Cmyk
  const screen = mixed.slice(4).map((value) => Math.round(value).toString(16).padStart(2, '0'))
  return { cmyk, hex: `#${screen.join('')}` }
}
