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

import { printTableOf, readPrintProfile, type PrintProfile } from './icc-profile'
import { cleanCmyk, cleanPrintColors, encodePrintTable, printedColor } from './print-color'

const standard = { mode: 'cmyk' as const }
const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))

/**
 * The smallest CMYK profile there is: black ink alone, as dark as the color
 * is, in the 16-bit form printers' profiles use.
 */
function blackOnlyProfile(space = 'CMYK'): ArrayBuffer {
  const table = (inputs: number, outputs: number, points: number[][]) => {
    const bytes = new DataView(new ArrayBuffer(52 + (inputs + outputs) * 4 + points.length * outputs * 2))
    'mft2'.split('').forEach((letter, at) => bytes.setUint8(at, letter.charCodeAt(0)))
    bytes.setUint8(8, inputs)
    bytes.setUint8(9, outputs)
    bytes.setUint8(10, 2)
    bytes.setUint16(48, 2)
    bytes.setUint16(50, 2)
    const straight = (count: number) => Array.from({ length: count }, () => [0, 65535]).flat()
    ;[...straight(inputs), ...points.flat(), ...straight(outputs)].forEach((value, at) => bytes.setUint16(52 + at * 2, value))
    return new Uint8Array(bytes.buffer)
  }
  const corners = (inputs: number) => Array.from({ length: 1 << inputs }, (_, at) => Array.from({ length: inputs }, (__, input) => (at >> (inputs - 1 - input)) & 1))
  const toInk = table(3, 4, corners(3).map(([light]) => [0, 0, 0, light ? 0 : 65535]))
  const toColor = table(4, 3, corners(4).map(([, , , black]) => [black ? 0 : 65280, 32768, 32768]))
  const words = 'Test press'
  const name = new Uint8Array([...'desc'.split('').map((letter) => letter.charCodeAt(0)), 0, 0, 0, 0, 0, 0, 0, words.length + 1, ...words.split('').map((letter) => letter.charCodeAt(0)), 0])
  const tags: Array<[string, Uint8Array]> = [['desc', name], ['A2B1', toColor], ['B2A1', toInk]]
  const start = 132 + tags.length * 12
  const file = new Uint8Array(start + tags.reduce((total, [, bytes]) => total + bytes.length, 0))
  const view = new DataView(file.buffer)
  const write = (at: number, letters: string) => letters.split('').forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)))
  write(16, space)
  write(20, 'Lab ')
  write(36, 'acsp')
  view.setUint32(128, tags.length)
  let at = start
  tags.forEach(([tag, bytes], index) => {
    write(132 + index * 12, tag)
    view.setUint32(136 + index * 12, at)
    view.setUint32(140 + index * 12, bytes.length)
    file.set(bytes, at)
    at += bytes.length
  })
  return file.buffer
}

describe('how a picked color prints (AGL-4350)', () => {
  it('leaves a color ink can make about where it was, and moves one it can’t to its own hue', () => {
    channels(printedColor(standard, '#2e8b57').hex).forEach((value, index) => expect(Math.abs(value - channels('#2e8b57')[index])).toBeLessThan(6))
    expect(printedColor(standard, '#ffffff')).toEqual({ cmyk: [0, 0, 0, 0], hex: '#ffffff' })
    // Screen green is brighter than any ink: it stays green, never yellow.
    const [red, green, blue] = channels(printedColor(standard, '#00ff00').hex)
    expect(green).toBeGreaterThan(red + 40)
    expect(green).toBeGreaterThan(blue + 40)
    const [r, , b] = channels(printedColor(standard, '#0000ff').hex)
    expect(b).toBeGreaterThan(r + 60)
  })

  it('hardly moves a color that was already moved', () => {
    for (const hex of ['#00ff00', '#ff00ff', '#0000ff', '#ff8000', '#123456']) {
      const once = printedColor(standard, hex).hex
      const twice = channels(printedColor(standard, once).hex)
      channels(once).forEach((value, index) => expect(Math.abs(value - twice[index])).toBeLessThan(12))
    }
  })

  it('keeps a whole table and whole ink values, and drops anything else', () => {
    const table = encodePrintTable(2, new Array(56).fill(0.5))
    expect(cleanPrintColors({ mode: 'cmyk', profile: { name: ' Our press ', table } })).toEqual({ mode: 'cmyk', profile: { name: 'Our press', table } })
    expect(cleanPrintColors({ mode: 'cmyk', profile: { name: 'Cut off', table: { size: 13, data: table.data } } })).toEqual({ mode: 'cmyk' })
    expect(cleanPrintColors({ mode: 'rgb' })).toBeUndefined()
    expect(cleanCmyk([0, 100.4, 120, -3])).toEqual([0, 100, 100, 0])
    expect(cleanCmyk([1, 2, 3])).toBeUndefined()
    expect(cleanCmyk([1, 2, 3, null])).toBeUndefined()
  })
})

describe('a shop’s own profile (AGL-4350)', () => {
  it('is read into a table that prints by it', () => {
    const profile = readPrintProfile(blackOnlyProfile()) as PrintProfile
    expect(profile.name).toBe('Test press')
    const colors = { mode: 'cmyk' as const, profile: { name: profile.name, table: printTableOf(profile) } }
    expect(cleanPrintColors(colors)).toEqual(colors)
    expect(printedColor(colors, '#ffffff').cmyk).toEqual([0, 0, 0, 0])
    expect(printedColor(colors, '#000000').cmyk).toEqual([0, 0, 0, 100])
    const { cmyk, hex } = printedColor(colors, '#808080')
    expect(cmyk.slice(0, 3)).toEqual([0, 0, 0])
    channels(hex).forEach((value) => expect(Math.abs(value - 128)).toBeLessThan(6))
  })

  it('is refused in words when it is not a CMYK printer profile', () => {
    const files = [new ArrayBuffer(0), new TextEncoder().encode('not a profile at all').buffer as ArrayBuffer, blackOnlyProfile('RGB '), blackOnlyProfile().slice(0, 300)]
    for (const file of files) expect(readPrintProfile(file)).toEqual({ error: expect.stringContaining('not a CMYK printer profile') })
  })
})
