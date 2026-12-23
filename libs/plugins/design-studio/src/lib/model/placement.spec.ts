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

import { cleanDesign, designProblems, designSummary, liveZones, zoneValue } from './design'
import { layoutLetters, restoreLayout, saveLayout, type MeasureLetters } from './lettering'
import { designLayouts, viewPrintSvg } from './print-file'
import { cleanDesignTemplate, fontLabel, visibleZones } from './template'

/*==========================================
 * AGL-4333: zones that move with a choice, a second condition, a zone that
 * repeats another's words, per-font size settings and the narrow-then-shrink
 * fit. A jersey kit sold in several designs is the example.
 *=========================================*/

const kit = cleanDesignTemplate({
  name: 'Jersey',
  productIds: ['jersey'],
  minSqueeze: 0.78,
  fonts: [
    { family: 'Race', label: 'Race' },
    { family: 'Tag Script', label: 'Tag', wordScale: 1.32, numberScale: 1.3, noSqueeze: true },
    { family: 'Tag Script', label: 'Duplicate' },
    { family: '' },
  ],
  views: [
    { id: 'front', name: 'Front', widthIn: 20, heightIn: 28 },
    { id: 'back', name: 'Back', widthIn: 20, heightIn: 28 },
  ],
  zones: [
    { id: 'name', viewId: 'back', kind: 'text', label: 'Name', maxLength: 14, capitals: true, fonts: ['Race', 'Tag Script'], x: 0.15, y: 0.13, width: 0.7, height: 0.09 },
    { id: 'number', viewId: 'back', kind: 'number', label: 'Number', maxLength: 3, required: true, fonts: ['Race'], x: 0.19, y: 0.29, width: 0.62, height: 0.24 },
    {
      id: 'frontNumber',
      viewId: 'front',
      kind: 'number',
      label: 'Front number',
      mirrorOf: 'number',
      required: true,
      x: 0.4,
      y: 0.16,
      width: 0.18,
      height: 0.05,
      showWhen: { option: 'Front number', values: ['Yes'] },
      placeByChoice: { option: 'Design', places: { Strike: { x: 0.37, y: 0.13, width: 0.26, height: 0.03 }, Bogus: { x: 2, y: 0, width: 0.1, height: 0.1 } } },
    },
    {
      id: 'neck',
      viewId: 'front',
      kind: 'logo',
      label: 'Neck logo',
      svgOnly: true,
      x: 0.38,
      y: 0.16,
      width: 0.24,
      height: 0.05,
      showWhen: { option: 'Design', values: ['Nova', 'Surge'] },
      andWhen: { option: 'Front number', values: ['No'] },
    },
    { id: 'echo', viewId: 'front', kind: 'text', label: 'Echo of a logo', mirrorOf: 'neck' },
  ],
})

describe('choices that move and hide zones (AGL-4333)', () => {
  it('keeps the new settings and drops what does not hold', () => {
    expect(kit.fonts?.map((font) => font.family)).toEqual(['Race', 'Tag Script'])
    expect(kit.minSqueeze).toBeUndefined()
    const front = kit.zones.find((zone) => zone.id === 'frontNumber')
    expect(front?.mirrorOf).toBe('number')
    expect(front?.placeByChoice?.places['Strike']).toEqual({ x: 0.37, y: 0.13, width: 0.26, height: 0.03 })
    // A spot off the piece is brought back onto it.
    expect(front?.placeByChoice?.places['Bogus']?.x).toBeLessThanOrEqual(1)
    expect(kit.zones.find((zone) => zone.id === 'echo')?.mirrorOf).toBeUndefined()
    expect(kit.zones.find((zone) => zone.id === 'neck')?.svgOnly).toBe(true)
    expect(fontLabel(kit, 'Tag Script')).toBe('Tag')
    expect(fontLabel(kit, 'Elsewhere')).toBe('Elsewhere')
  })

  it('shows a zone only when both of its conditions hold', () => {
    const ids = (choices: Record<string, string>) => [...visibleZones(kit, 'front', choices), ...visibleZones(kit, 'back', choices)].map((zone) => zone.id)
    expect(ids({ Design: 'Nova', 'Front number': 'No' })).toContain('neck')
    expect(ids({ Design: 'Nova', 'Front number': 'Yes' })).not.toContain('neck')
    expect(ids({ Design: 'Strike', 'Front number': 'No' })).not.toContain('neck')
  })

  it('places a zone where the picked value says, else where it sits', () => {
    const at = (design: string) => visibleZones(kit, 'front', { Design: design, 'Front number': 'Yes' }).find((zone) => zone.id === 'frontNumber')
    expect(at('Strike')).toMatchObject({ x: 0.37, y: 0.13, width: 0.26, height: 0.03 })
    expect(at('Nova')).toMatchObject({ x: 0.4, y: 0.16, width: 0.18, height: 0.05 })
  })

  it('repeats the words of the zone it mirrors, never asking for them', () => {
    const design = cleanDesign({ templateId: 't', productId: 'jersey', choices: { Design: 'Nova', 'Front number': 'Yes' }, values: { number: { text: '23', color: '#ffffff' } } }, kit)
    const front = liveZones(kit, design.choices).find((zone) => zone.id === 'frontNumber')!
    expect(zoneValue(design, front)?.text).toBe('23')
    expect(front.required).toBe(false)
    expect(front.fonts).toEqual(['Race'])
    expect(designProblems(kit, design)).toEqual([])
    expect(designSummary(kit, design).filter((line) => line.includes('23'))).toHaveLength(1)
  })

  it('prints a mirrored number on the front', () => {
    const design = cleanDesign({ templateId: 't', productId: 'jersey', choices: { Design: 'Nova', 'Front number': 'Yes' }, values: { number: { text: '23' } } }, kit)
    const svg = viewPrintSvg({ template: kit, design, view: kit.views[0], artwork: null, files: {} })
    expect(svg).toContain('>23</text>')
  })
})

/** Letters as wide as they are tall times 0.5, ink from the baseline up to 0.7 of the size. */
const measure: MeasureLetters = (text, _font, size) => ({ left: (text.length * size * 0.5) / 2, right: (text.length * size * 0.5) / 2 + size * 0.02, ascent: size * 0.7, descent: 0 })

describe('fitting words to a zone (AGL-4333)', () => {
  const zone = { kind: 'text' as const, capitals: true }
  const box = { width: 10, height: 2 }

  it('prints in capitals and centers on the drawn letters', () => {
    const laid = layoutLetters({ template: kit, zone, text: 'ace', font: 'Race', box, measure })
    expect(laid.text).toBe('ACE')
    expect(laid.fontSize).toBeCloseTo(1.6)
    expect(laid.squeeze).toBe(1)
    expect(laid.onBaseline).toBe(true)
    expect(laid.dx).toBeCloseTo(-0.016)
    expect(laid.dy).toBeCloseTo(0.56)
  })

  it('narrows a wide name first, then makes it smaller', () => {
    const box = { width: 8, height: 2 }
    const narrowed = layoutLetters({ template: kit, zone, text: 'ABCDEFGHIJK', font: 'Race', box, measure })
    expect(narrowed.fontSize).toBeCloseTo(1.6)
    expect(narrowed.squeeze).toBeGreaterThan(0.78)
    const shrunk = layoutLetters({ template: kit, zone, text: 'ABCDEFGHIJKLMN', font: 'Race', box, measure })
    expect(shrunk.squeeze).toBe(0.78)
    expect(shrunk.fontSize).toBeLessThan(1.6)
  })

  it('draws a small font larger and never narrows one marked so', () => {
    const tag = layoutLetters({ template: kit, zone, text: 'AB', font: 'Tag Script', box, measure })
    expect(tag.fontSize).toBeCloseTo(1.6 * 1.32)
    const wide = layoutLetters({ template: kit, zone, text: 'ABCDEFGHIJKLMN', font: 'Tag Script', box, measure })
    expect(wide.squeeze).toBe(1)
    expect(wide.fontSize).toBeLessThan(1.6 * 1.32)
  })

  it('estimates and centers on the line box when it cannot measure', () => {
    const laid = layoutLetters({ template: kit, zone, text: 'ab', font: 'Race', box })
    expect(laid).toMatchObject({ text: 'AB', squeeze: 1, dx: 0, dy: 0, onBaseline: false })
  })

  it('keeps a layout at any size and prints it as the shopper saw it', () => {
    const laid = layoutLetters({ template: kit, zone, text: 'ace', font: 'Race', box, measure })
    const back = restoreLayout(saveLayout(laid, box.height), 4)
    expect(back.fontSize).toBeCloseTo(laid.fontSize * 2, 3)
    const design = cleanDesign(
      { templateId: 't', productId: 'jersey', choices: {}, values: { name: { text: 'ace' }, number: { text: '7' } } },
      kit,
    )
    const layouts = designLayouts(kit, design, measure)
    expect(Object.keys(layouts).sort()).toEqual(['name', 'number'])
    const kept = cleanDesign({ ...design, layouts: { ...layouts, bogus: layouts['name'], number: { ...layouts['number'], size: 99 } } }, kit)
    expect(Object.keys(kept.layouts ?? {})).toEqual(['name'])
    const svg = viewPrintSvg({ template: kit, design: kept, view: kit.views[1], artwork: null, files: {} })
    expect(svg).toContain('>ACE</text>')
    expect(svg).not.toContain('dominant-baseline="central">ACE')
  })
})
