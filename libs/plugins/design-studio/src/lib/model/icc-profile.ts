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

import { encodePrintTable, PRINT_TABLE_SIZE, type PrintTable } from './print-color'

/*==========================================
 * A SHOP'S OWN CMYK PROFILE (AGL-4350): an ICC printer profile read in the
 * console, once, into the small table the shopper's page uses. The profile
 * itself (often megabytes) is never kept or sent to a shopper.
 *
 * It reads what a CMYK printer profile holds: the tables from a color to
 * ink (`B2A`) and from ink back to a color (`A2B`), in the 8-bit, 16-bit
 * and version 4 forms, relative to the paper.
 *=========================================*/

type Vector = number[]
type Stage = (input: Vector) => Vector

const clamp = (value: number) => Math.min(1, Math.max(0, value))

/** One curve sampled evenly from 0 to 1. */
const sampled =
  (values: ArrayLike<number>) =>
  (at: number): number => {
    const place = clamp(at) * (values.length - 1)
    const low = Math.floor(place)
    const high = Math.min(values.length - 1, low + 1)
    return values[low] + (values[high] - values[low]) * (place - low)
  }

/** A grid of outputs, the first input changing slowest, read between its points. */
function grid(sizes: number[], outputs: number, values: ArrayLike<number>): Stage {
  return (input) => {
    const result = new Array<number>(outputs).fill(0)
    const low: number[] = []
    const part: number[] = []
    for (const [index, size] of sizes.entries()) {
      const place = clamp(input[index]) * (size - 1)
      low.push(Math.min(size - 2, Math.floor(place)))
      part.push(place - low[index])
    }
    for (let corner = 0; corner < 1 << sizes.length; corner += 1) {
      let weight = 1
      let at = 0
      for (const [index, size] of sizes.entries()) {
        const up = (corner >> index) & 1
        weight *= up ? part[index] : 1 - part[index]
        at = at * size + low[index] + up
      }
      if (weight) for (let out = 0; out < outputs; out += 1) result[out] += weight * values[at * outputs + out]
    }
    return result
  }
}

const each = (curves: Array<(at: number) => number>): Stage => (input) => input.map((value, index) => curves[index](value))
const chain = (stages: Stage[]): Stage => (input) => stages.reduce((value, stage) => stage(value), input)

const signature = (view: DataView, at: number) =>
  String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3))

/** Every value read is inside the file, or the read throws and the profile is refused. */
function numbers(view: DataView, at: number, count: number, bytes: 1 | 2): Float64Array {
  if (count < 1 || count > 4_000_000) throw new RangeError('table size')
  const values = new Float64Array(count)
  for (let index = 0; index < count; index += 1) {
    values[index] = bytes === 1 ? view.getUint8(at + index) / 255 : view.getUint16(at + index * 2) / 65535
  }
  return values
}

const gridSize = (sizes: number[], outputs: number) => {
  if (sizes.some((size) => size < 2)) throw new RangeError('grid size')
  return sizes.reduce((total, size) => total * size, outputs)
}

/** `mft1` and `mft2`: input curves, a grid, output curves. */
function olderTable(view: DataView, at: number, bytes: 1 | 2): Stage {
  const inputs = view.getUint8(at + 8)
  const outputs = view.getUint8(at + 9)
  const size = view.getUint8(at + 10)
  const inputLength = bytes === 1 ? 256 : view.getUint16(at + 48)
  const outputLength = bytes === 1 ? 256 : view.getUint16(at + 50)
  let place = at + (bytes === 1 ? 48 : 52)
  const curves = (count: number, length: number) =>
    Array.from({ length: count }, () => {
      const values = numbers(view, place, length, bytes)
      place += length * bytes
      return sampled(values)
    })
  const before = curves(inputs, inputLength)
  const sizes = new Array<number>(inputs).fill(size)
  const count = gridSize(sizes, outputs)
  const middle = numbers(view, place, count, bytes)
  place += count * bytes
  return chain([each(before), grid(sizes, outputs, middle), each(curves(outputs, outputLength))])
}

/** `curv` and `para` curves, one after another, each on a four-byte boundary. */
function newerCurves(view: DataView, start: number, count: number): Array<(at: number) => number> {
  let at = start
  return Array.from({ length: count }, () => {
    const kind = signature(view, at)
    let curve: (value: number) => number
    let used: number
    if (kind === 'curv') {
      const length = view.getUint32(at + 8)
      if (length === 0) curve = (value) => value
      else if (length === 1) {
        const gamma = view.getUint16(at + 12) / 256
        curve = (value) => clamp(value) ** gamma
      } else curve = sampled(numbers(view, at + 12, length, 2))
      used = 12 + length * 2
    } else if (kind === 'para') {
      const type = view.getUint16(at + 8)
      const total = [1, 3, 4, 5, 7][type]
      if (!total) throw new RangeError('curve type')
      const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length: total }, (_, index) => view.getInt32(at + 12 + index * 4) / 65536)
      const power = (value: number) => Math.max(0, a * value + b) ** g
      curve = (value) => {
        if (type === 0) return clamp(value) ** g
        if (type === 1) return value >= -b / a ? power(value) : 0
        if (type === 2) return value >= -b / a ? power(value) + c : c
        return value >= d ? power(value) + e : c * value + f
      }
      used = 12 + total * 4
    } else throw new RangeError('curve kind')
    at += Math.ceil(used / 4) * 4
    return curve
  })
}

/** `mAB ` and `mBA ` (version 4): curves, a grid, more curves, a matrix, last curves. */
function newerTable(view: DataView, at: number, toInk: boolean): Stage {
  const inputs = view.getUint8(at + 8)
  const outputs = view.getUint8(at + 9)
  const [b, matrix, m, clut, a] = [12, 16, 20, 24, 28].map((offset) => view.getUint32(at + offset))
  const color = toInk ? inputs : outputs
  const ink = toInk ? outputs : inputs
  const stages: Stage[] = []
  if (a) stages.push(each(newerCurves(view, at + a, ink)))
  if (clut) {
    const sizes = Array.from({ length: inputs }, (_, index) => view.getUint8(at + clut + index))
    const bytes = view.getUint8(at + clut + 16) === 1 ? 1 : 2
    stages.push(grid(sizes, outputs, numbers(view, at + clut + 20, gridSize(sizes, outputs), bytes)))
  }
  if (m) stages.push(each(newerCurves(view, at + m, color)))
  if (matrix) {
    const e = Array.from({ length: 12 }, (_, index) => view.getInt32(at + matrix + index * 4) / 65536)
    stages.push(([x, y, z]) => [0, 1, 2].map((row) => clamp(e[row * 3] * x + e[row * 3 + 1] * y + e[row * 3 + 2] * z + e[9 + row])))
  }
  if (b) stages.push(each(newerCurves(view, at + b, color)))
  // Ink to color runs from the ink's side; color to ink runs back.
  return chain(toInk ? stages.reverse() : stages)
}

/** How a table writes a Lab color, from 0 to 1, by the table's own form. */
function labCoding(kind: string): { write(lab: Vector): Vector; read(coded: Vector): Vector } {
  // The 16-bit form of old puts white at 0xFF00, not 0xFFFF.
  const [light, step, zero] = kind === 'mft2' ? [65280 / 65535, 256 / 65535, 32768 / 65535] : [1, 1 / 255, 128 / 255]
  return {
    write: ([l, a, b]) => [clamp((l / 100) * light), clamp(a * step + zero), clamp(b * step + zero)],
    read: ([l, a, b]) => [Math.min(100, (l / light) * 100), (a - zero) / step, (b - zero) / step],
  }
}

/*------------------------------------------
 * Between the screen's color and Lab, on the white a profile is measured by
 *-----------------------------------------*/

const WHITE = [0.9642, 1, 0.8249]
const TO_XYZ = [0.4360747, 0.3850649, 0.1430804, 0.2225045, 0.7168786, 0.0606169, 0.0139322, 0.0971045, 0.7141733]
const TO_RGB = [3.1338561, -1.6168667, -0.4906146, -0.9787684, 1.9161415, 0.033454, 0.0719453, -0.2289914, 1.4052427]
const times = (matrix: number[], [x, y, z]: Vector): Vector =>
  [0, 3, 6].map((row) => matrix[row] * x + matrix[row + 1] * y + matrix[row + 2] * z)

/** A screen color, each part 0 to 1, as Lab. */
export function screenToLab(rgb: Vector): Vector {
  const linear = rgb.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  const [x, y, z] = times(TO_XYZ, linear).map((value, index) => {
    const share = value / WHITE[index]
    return share > 216 / 24389 ? Math.cbrt(share) : (share * (24389 / 27) + 16) / 116
  })
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

/** A Lab color as the screen shows it, held inside what a screen can. */
export function labToScreen([l, a, b]: Vector): Vector {
  const y = (l + 16) / 116
  const xyz = [y + a / 500, y, y - b / 200].map(
    (value, index) => (value ** 3 > 216 / 24389 ? value ** 3 : (116 * value - 16) / (24389 / 27)) * WHITE[index],
  )
  return times(TO_RGB, xyz).map((value) => {
    const held = clamp(value)
    return held <= 0.0031308 ? held * 12.92 : 1.055 * held ** (1 / 2.4) - 0.055
  })
}

/** What a profile answers: a screen color's ink, and an ink's screen color. */
export interface PrintProfile {
  name: string
  toInk(rgb: Vector): Vector
  toScreen(ink: Vector): Vector
}

export const NOT_A_PROFILE = 'That file is not a CMYK printer profile. Ask your printer for their CMYK ICC profile (.icc or .icm).'

/** The profile's own name: the plain form of older profiles, or the first translation of newer ones. */
function profileName(view: DataView, at: number): string {
  const kind = signature(view, at)
  let words = ''
  if (kind === 'desc') {
    const length = view.getUint32(at + 8)
    for (let index = 0; index < Math.min(length, 200); index += 1) words += String.fromCharCode(view.getUint8(at + 12 + index))
  } else if (kind === 'mluc' && view.getUint32(at + 8) > 0) {
    const length = view.getUint32(at + 20)
    const start = at + view.getUint32(at + 24)
    for (let index = 0; index < Math.min(length, 400); index += 2) words += String.fromCharCode(view.getUint16(start + index))
  }
  // eslint-disable-next-line no-control-regex -- control characters are what is removed
  return words.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80)
}

/** Reads a CMYK printer profile; an error in words when the file is not one. */
export function readPrintProfile(bytes: ArrayBuffer): PrintProfile | { error: string } {
  try {
    const view = new DataView(bytes)
    if (signature(view, 36) !== 'acsp' || signature(view, 16) !== 'CMYK' || signature(view, 20) !== 'Lab ') return { error: NOT_A_PROFILE }
    const tags = new Map<string, number>()
    const count = Math.min(200, view.getUint32(128))
    for (let index = 0; index < count; index += 1) tags.set(signature(view, 132 + index * 12), view.getUint32(136 + index * 12))
    const table = (names: string[], toInk: boolean) => {
      const at = names.map((name) => tags.get(name)).find((entry) => entry !== undefined)
      if (at === undefined) return null
      const kind = signature(view, at)
      const [inputs, outputs] = [view.getUint8(at + 8), view.getUint8(at + 9)]
      if (inputs !== (toInk ? 3 : 4) || outputs !== (toInk ? 4 : 3)) return null
      const run =
        kind === 'mft1' ? olderTable(view, at, 1) : kind === 'mft2' ? olderTable(view, at, 2) : kind === (toInk ? 'mBA ' : 'mAB ') ? newerTable(view, at, toInk) : null
      return run ? { run, coding: labCoding(kind) } : null
    }
    // Relative to the paper first; the table for pictures where a profile has no other.
    const ink = table(['B2A1', 'B2A0'], true)
    const color = table(['A2B1', 'A2B0'], false)
    if (!ink || !color) return { error: NOT_A_PROFILE }
    const named = tags.get('desc')
    return {
      name: (named === undefined ? '' : profileName(view, named)) || 'Your profile',
      toInk: (rgb) => ink.run(ink.coding.write(screenToLab(rgb))).map(clamp),
      toScreen: (inks) => labToScreen(color.coding.read(color.run(inks.map(clamp)))),
    }
  } catch {
    // A read past the end of a cut-off or made-up file.
    return { error: NOT_A_PROFILE }
  }
}

/**
 * A screen color as lightness and two opponent colors that keep a hue
 * straight as it fades (Oklab): in Lab a blue losing strength turns purple.
 */
function evenHue(rgb: Vector): Vector {
  const [r, g, b] = rgb.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ].map((value) => value * 100)
}

/** How far apart two such colors look, a change of hue counting most and of strength least. */
function apart([l, a, b]: Vector, [m, c, d]: Vector): number {
  const strength = Math.hypot(a, b) - Math.hypot(c, d)
  const hue = Math.max(0, (a - c) ** 2 + (b - d) ** 2 - strength ** 2)
  return 0.35 * (l - m) ** 2 + strength ** 2 + 3 * hue
}

/** Ink a press can hold on paper, all four together: more smears. */
const MOST_INK = 3.2
/** The ink a search starts from: every mix of cyan, magenta and yellow in quarters. */
const STARTS = Array.from({ length: 125 }, (_, at): Vector => [Math.floor(at / 25) / 4, (Math.floor(at / 5) % 5) / 4, (at % 5) / 4, 0])

/**
 * The ink that prints closest to a screen color. The profile's own answer,
 * where ink can make the color. Where it cannot, a profile's table often
 * drifts to another hue (a bright green to yellow), so the closest is looked
 * for instead: the same hue first, then how light it is, then how strong.
 */
function closestInk(profile: PrintProfile, starts: Array<{ ink: Vector; seen: Vector }>, rgb: Vector): Vector {
  let ink = profile.toInk(rgb)
  const lab = screenToLab(rgb)
  const printed = screenToLab(profile.toScreen(ink))
  // A near black is the profile's own: a search would pile every ink on it.
  if (lab[0] < 15 || Math.hypot(...lab.map((value, index) => value - printed[index])) < 4) return ink
  const wanted = evenHue(rgb)
  const seen = (inks: Vector) => evenHue(profile.toScreen(inks))
  let best = apart(wanted, seen(ink))
  for (const start of starts) {
    const distance = apart(wanted, start.seen)
    if (distance < best) [ink, best] = [start.ink, distance]
  }
  for (let step = 0.125; step > 0.004; step /= 2) {
    for (let moved = true; moved; ) {
      moved = false
      for (let channel = 0; channel < 4; channel += 1) {
        for (const by of [step, -step]) {
          const next = ink.map((value, index) => (index === channel ? clamp(value + by) : value))
          if (next.reduce((total, value) => total + value, 0) > MOST_INK) continue
          const distance = apart(wanted, seen(next))
          if (distance < best - 0.01) {
            ink = next
            best = distance
            moved = true
          }
        }
      }
    }
  }
  return ink
}

/** The small table a template keeps of a profile. */
export function printTableOf(profile: PrintProfile, size = PRINT_TABLE_SIZE): PrintTable {
  const values: number[] = []
  const step = (at: number) => at / (size - 1)
  const starts = STARTS.map((ink) => ({ ink, seen: evenHue(profile.toScreen(ink)) }))
  for (let r = 0; r < size; r += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let b = 0; b < size; b += 1) {
        const inks = closestInk(profile, starts, [step(r), step(g), step(b)])
        values.push(...inks, ...profile.toScreen(inks))
      }
    }
  }
  return encodePrintTable(size, values)
}
