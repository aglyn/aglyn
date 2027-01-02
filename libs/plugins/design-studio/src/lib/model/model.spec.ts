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

import { artworkWarning, printDpi, svgArtworkReport } from './artwork'
import { designKey, designName, cleanDesign, designFileIds, designProblems, designSummary, zoneLettering } from './design'
import { designFonts, viewPrintSvg } from './print-file'
import { recolorSvg } from './recolor'
import { crc32, zipStored } from './zip'
import { cleanDesignTemplate, templateForProduct, viewArtworkFileId, viewArtworkFileIds, visibleViews, visibleZones } from './template'
import everyField from './template-every-field.fixture.json'

/** A canopy tent: the roof always, the walls only when walls are chosen, sizes by variant. */
const canopy = cleanDesignTemplate({
  name: 'Canopy tent',
  productIds: ['canopy'],
  palettes: [{ id: 'base', name: 'Colors', colors: [{ name: 'Orange', hex: '#C2560C' }, { name: 'Black', hex: '#000000' }, { hex: 'nope' }] }],
  views: [
    { id: 'roof', name: 'Roof', widthIn: 120, heightIn: 120, artworkFileId: 'f_roof' },
    { id: 'wall', name: 'Back wall', widthIn: 120, heightIn: 84, showWhen: { option: 'Walls', values: ['Full', 'Half'] } },
    { id: 'bad', name: 'Huge', widthIn: 99_999, heightIn: -4 },
  ],
  zones: [
    { id: 'roofColor', viewId: 'roof', kind: 'color', label: 'Roof color', paletteId: 'base', required: true, fillTargets: ['roof-base', 'bad id!'] },
    { id: 'roofLogo', viewId: 'roof', kind: 'logo', label: 'Logo on the roof', maxLogos: 4, x: 0.1, y: 0.1, width: 0.8, height: 0.3 },
    { id: 'wallText', viewId: 'wall', kind: 'text', label: 'Business name', maxLength: 30, required: true, paletteId: 'base' },
    { id: 'ghost', viewId: 'nowhere', kind: 'text', label: 'Lost' },
    { id: 'weird', viewId: 'roof', kind: 'sticker', label: 'Unknown kind' },
  ],
})

/** A race car wrap: a number on both sides and sponsor logos, no rights question turned off. */
const wrap = cleanDesignTemplate({
  name: 'Race wrap',
  productIds: ['wrap'],
  views: [{ id: 'left', name: 'Left side', widthIn: 180, heightIn: 48 }],
  zones: [
    { id: 'number', viewId: 'left', kind: 'number', label: 'Race number', maxLength: 3, required: true, fonts: ['Race Numbers'] },
    { id: 'sponsors', viewId: 'left', kind: 'logo', label: 'Sponsor logos', maxLogos: 6 },
  ],
})

describe('design templates (AGL-4288)', () => {
  it('keeps what is valid and drops the rest', () => {
    expect(canopy.views.map((view) => view.id)).toEqual(['roof', 'wall', 'bad'])
    expect(canopy.views[2]).toMatchObject({ widthIn: 600, heightIn: 0.5 })
    expect(canopy.zones.map((zone) => zone.id)).toEqual(['roofColor', 'roofLogo', 'wallText'])
    expect(canopy.zones[0].fillTargets).toEqual(['roof-base'])
    expect(canopy.palettes[0].colors).toEqual([
      { name: 'Orange', hex: '#c2560c' },
      { name: 'Black', hex: '#000000' },
    ])
    expect(canopy.requireLogoRights).toBe(true)
  })

  it('shows a piece only for the choices that include it', () => {
    expect(visibleViews(canopy, { Size: '10x10' }).map((view) => view.id)).toEqual(['roof', 'bad'])
    expect(visibleViews(canopy, { Walls: 'Full' }).map((view) => view.id)).toEqual(['roof', 'wall', 'bad'])
    expect(visibleZones(canopy, 'roof', {}).map((zone) => zone.id)).toEqual(['roofColor', 'roofLogo'])
  })

  it('finds the template a product uses', () => {
    const records = [{ id: 't1', data: canopy }, { id: 't2', data: wrap }]
    expect(templateForProduct(records, 'wrap')?.id).toBe('t2')
    expect(templateForProduct(records, 'shirt')).toBeNull()
  })
})

describe('designs (AGL-4288)', () => {
  it('holds a design to its template', () => {
    const design = cleanDesign(
      {
        templateId: 't2',
        productId: 'wrap',
        values: {
          number: { text: '1234', font: 'Comic Sans' },
          sponsors: { fileIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
          stray: { text: 'x' },
        },
      },
      wrap,
    )
    // Four digits are past the limit of three, so nothing is kept; a font the zone does not allow is dropped.
    expect(design.values['number']).toEqual({ text: '123' })
    expect(design.values['sponsors']?.fileIds).toHaveLength(6)
    expect(design.values['stray']).toBeUndefined()
    expect(designFileIds(design)).toHaveLength(6)
  })

  it('refuses letters in a number zone and colors outside the palette', () => {
    const design = cleanDesign(
      { values: { number: { text: 'ABC' }, roofColor: { color: '#123456' } } },
      { ...wrap, zones: [...wrap.zones, ...canopy.zones], palettes: canopy.palettes },
    )
    expect(design.values).toEqual({})
  })

  it('says what is missing, only for the pieces the shopper chose', () => {
    const roofOnly = cleanDesign({ choices: {}, values: {} }, canopy)
    expect(designProblems(canopy, roofOnly)).toEqual(['Pick a color for Roof color.'])
    const withWalls = cleanDesign({ choices: { Walls: 'Half' }, values: { roofColor: { color: '#000000' }, roofLogo: { fileIds: ['logo1'] } } }, canopy)
    expect(designProblems(canopy, withWalls)).toEqual([
      'Fill in Business name.',
      'Confirm you have the rights to use the logos you added.',
    ])
  })

  it('writes the order lines with the template’s own words', () => {
    const design = cleanDesign(
      {
        choices: { Walls: 'Full' },
        values: { roofColor: { color: '#C2560C' }, roofLogo: { fileIds: ['a', 'b'] }, wallText: { text: 'All  In', color: '#000000' } },
        logoRights: true,
      },
      canopy,
    )
    expect(designProblems(canopy, design)).toEqual([])
    expect(designSummary(canopy, design)).toEqual(['Roof color: Orange', 'Logo on the roof: 2 files', 'Business name: All In (Black)'])
  })

  it('says a color is the shopper’s own, and the ink where the shop prints in CMYK (AGL-4350)', () => {
    const kit = (more: Record<string, unknown> = {}, cmyk?: number[]) =>
      cleanDesignTemplate({
        name: 'Kit',
        palettes: [{ id: 'p', name: 'Kit', colors: [{ name: 'Red', hex: '#D00000', cmyk }] }],
        views: [{ id: 'v', name: 'Front', widthIn: 10, heightIn: 10 }],
        zones: [
          { id: 'base', viewId: 'v', kind: 'color', label: 'Base', paletteId: 'p', anyColor: true },
          { id: 'name', viewId: 'v', kind: 'text', label: 'Name', paletteId: 'p', anyColor: true, outline: true, defaultOutline: '#ffffff' },
        ],
        savedName: [{ zoneId: 'base' }],
        ...more,
      })
    const lines = (template: ReturnType<typeof kit>, color: string) =>
      designSummary(template, cleanDesign({ values: { base: { color }, name: { text: 'RILEY', color } } }, template))
    expect(lines(kit(), '#2e8b57')).toEqual(['Base: Custom color (#2e8b57)', 'Name: RILEY (custom color #2e8b57, #ffffff outline)'])
    expect(lines(kit(), '#d00000')[0]).toBe('Base: Red')
    const print = { printColors: { mode: 'cmyk' } }
    expect(lines(kit(print), '#2e8b57')[0]).toMatch(/^Base: Custom color \(C\d+ M\d+ Y\d+ K\d+\)$/)
    expect(lines(kit(print, [0, 100, 95, 5]), '#d00000')).toEqual(['Base: Red (C0 M100 Y95 K5)', 'Name: RILEY (Red C0 M100 Y95 K5, C0 M0 Y0 K0 outline)'])
    // A name stays short: the code, never the ink.
    expect(designName(kit(print), cleanDesign({ values: { base: { color: '#2e8b57' } } }, kit(print)))).toBe('Custom color (#2e8b57)')
  })
})

describe('artwork checks (AGL-4288)', () => {
  it('tells a picture wrapped in an SVG from vector art', () => {
    expect(svgArtworkReport('<svg><image href="data:image/png;base64,AAA"/></svg>')).toEqual({ hasRaster: true, rasterOnly: true })
    expect(svgArtworkReport('<svg><path d="M0 0"/><image href="x.png"/></svg>')).toEqual({ hasRaster: true, rasterOnly: false })
    expect(svgArtworkReport('<svg><path d="M0 0"/></svg>')).toEqual({ hasRaster: false, rasterOnly: false })
  })

  it('warns about a picture too small for its print size, less strictly for large format', () => {
    expect(printDpi({ width: 600, height: 300 }, { width: 4, height: 2 })).toBe(150)
    expect(artworkWarning({ contentType: 'image/png', pixels: { width: 400, height: 200 } }, { width: 4, height: 2 })).toMatch(/100 pixels per inch/)
    expect(artworkWarning({ contentType: 'image/png', pixels: { width: 4500, height: 1200 } }, { width: 60, height: 15 })).toBeNull()
    expect(
      artworkWarning({ contentType: 'image/svg+xml', svgReport: { hasRaster: true, rasterOnly: true } }, { width: 4, height: 2 }),
    ).toMatch(/picture inside an SVG/)
  })
})

describe('add-on choices (AGL-4288)', () => {
  it('shows a piece when its add-on is among the chosen ones', () => {
    expect(visibleViews(canopy, { Walls: ['Half', 'Flag'] }).map((view) => view.id)).toContain('wall')
    expect(visibleViews(canopy, { Walls: [] }).map((view) => view.id)).not.toContain('wall')
    expect(cleanDesign({ choices: { Walls: ['Full', ''], Size: '10x10' } }, canopy).choices).toEqual({ Walls: ['Full'], Size: '10x10' })
  })
})


describe('color fills (AGL-4288)', () => {
  it('fills the named parts and leaves the rest', () => {
    const svg = '<svg><path id="base" fill="#fff" d="M0"/><g id="trim" style="stroke:red;fill:blue"><path d="M1"/></g><path id="other" fill="#111"/></svg>'
    const out = recolorSvg(svg, { base: '#c2560c', trim: '#000000', 'bad"id': '#000000' })
    expect(out).toContain('<path id="base" d="M0" fill="#c2560c"/>')
    expect(out).toContain('<g id="trim" style="stroke:red;" fill="#000000">')
    expect(out).toContain('<path id="other" fill="#111"/>')
  })
})

describe('print files (AGL-4288)', () => {
  it('lays a view out at its real size, text live, SVG logos as vector', () => {
    const design = cleanDesign(
      { values: { number: { text: '27', font: 'Race Numbers' }, sponsors: { fileIds: ['logo1', 'pic1'] } } },
      wrap,
    )
    const svg = viewPrintSvg({
      template: wrap,
      design,
      view: wrap.views[0],
      artwork: { kind: 'svg', text: '<?xml version="1.0"?><svg width="100" height="20"><rect id="base"/></svg>' },
      files: {
        logo1: { kind: 'svg', text: '<svg viewBox="0 0 10 10"><path d="M0 0"/></svg>' },
        pic1: { kind: 'raster', dataUrl: 'data:image/png;base64,AAAA' },
      },
    })
    expect(svg).toContain('width="180.25in" height="48.25in"')
    expect(svg).toContain('>27</text>')
    expect(svg).toContain('font-family="Race Numbers"')
    expect(svg).toContain('<path d="M0 0"/>')
    expect(svg).toContain('href="data:image/png;base64,AAAA"')
    expect(svg).toContain('viewBox="0 0 100 20"')
    expect(svg.match(/<\?xml/g)).toHaveLength(1)
  })

  it('picks a view’s artwork by the shopper’s choice, and keeps an outline from the palette (AGL-4301)', () => {
    const kit = cleanDesignTemplate({
      name: 'Kit',
      views: [{ id: 'front', name: 'Front', artworkFileId: 'plain', artworkByChoice: { option: 'Design', files: { Crimson: 'red', Toxic: 'green', bad: '../x' } } }],
      palettes: [{ id: 'p', colors: [{ name: 'White', hex: '#ffffff' }, { name: 'Black', hex: '#141414' }] }],
      zones: [{ id: 'name', viewId: 'front', kind: 'text', label: 'Name', outline: true, paletteId: 'p' }],
    })
    const [front] = kit.views
    expect(front.artworkByChoice).toEqual({ option: 'Design', files: { Crimson: 'red', Toxic: 'green' } })
    expect(viewArtworkFileId(front, { Design: 'Toxic' })).toBe('green')
    expect(viewArtworkFileId(front, { Design: 'Holo' })).toBe('plain')
    expect(viewArtworkFileIds(front)).toEqual(['plain', 'red', 'green'])
    const design = cleanDesign({ values: { name: { text: 'RILEY', color: '#ffffff', outline: '#141414' } } }, kit)
    expect(design.values['name'].outline).toBe('#141414')
    expect(cleanDesign({ values: { name: { text: 'RILEY', outline: '#123456' } } }, kit).values['name'].outline).toBeUndefined()
    expect(designSummary(kit, design)).toEqual(['Name: RILEY (White, Black outline)'])
    const svg = viewPrintSvg({ template: kit, design, view: front, artwork: null, files: {} })
    expect(svg).toContain('stroke="#141414"')
    expect(svg).toContain('paint-order="stroke"')
  })

  it('draws lettering in the template’s defaults until the shopper picks (AGL-4301)', () => {
    const kit = cleanDesignTemplate({
      views: [{ id: 'back', name: 'Back' }],
      palettes: [{ id: 'p', colors: [{ name: 'White', hex: '#ffffff' }, { name: 'Black', hex: '#141414' }] }],
      zones: [
        { id: 'num', viewId: 'back', kind: 'number', label: 'Number', outline: true, paletteId: 'p', fonts: ['Race Number', 'One Shot'], defaultColor: '#FFFFFF', defaultOutline: '#141414' },
      ],
    })
    const design = cleanDesign({ values: { num: { text: '27' } } }, kit)
    expect(zoneLettering(kit.zones[0], design.values['num'])).toEqual({ font: 'Race Number', color: '#ffffff', outline: '#141414' })
    expect(designSummary(kit, design)).toEqual(['Number: 27 (Race Number, White, Black outline)'])
    expect(designFonts(kit, design)).toEqual(['Race Number'])
    const svg = viewPrintSvg({ template: kit, design, view: kit.views[0], artwork: null, files: {} })
    expect(svg).toContain('font-family="Race Number" font-weight="400"')
    expect(svg).toContain('fill="#ffffff" stroke="#141414"')
  })

  it('keeps a color outside the palette only where the zone allows it (AGL-4345)', () => {
    const kit = (anyColor: boolean) =>
      cleanDesignTemplate({
        views: [{ id: 'back', name: 'Back' }],
        palettes: [{ id: 'p', colors: [{ name: 'White', hex: '#ffffff' }] }],
        zones: [{ id: 'base', viewId: 'back', kind: 'color', label: 'Base', paletteId: 'p', anyColor }],
      })
    const color = (anyColor: boolean) => cleanDesign({ values: { base: { color: '#12AB34' } } }, kit(anyColor)).values['base']?.color
    expect(color(true)).toBe('#12ab34')
    expect(color(false)).toBeUndefined()
    expect(kit(false).zones[0]).not.toHaveProperty('anyColor')
    // With no palette every color is allowed already, so there is nothing to keep.
    expect(cleanDesignTemplate({ views: [{ id: 'v', name: 'V' }], zones: [{ id: 'z', viewId: 'v', kind: 'color', anyColor: true }] }).zones[0]).not.toHaveProperty('anyColor')
  })

  it('names a design by the template’s parts, or by its name and first words (AGL-4345)', () => {
    const kit = (savedName?: unknown) =>
      cleanDesignTemplate({
        name: 'Team jersey',
        views: [{ id: 'back', name: 'Back' }],
        zones: [
          { id: 'name', viewId: 'back', kind: 'text', label: 'Name', capitals: true },
          { id: 'num', viewId: 'back', kind: 'number', label: 'Number' },
          { id: 'logo', viewId: 'back', kind: 'logo', label: 'Logo' },
        ],
        savedName,
      })
    const parts = [{ choice: 'Design' }, { zoneId: 'name' }, { zoneId: 'num' }, { zoneId: 'logo' }, { zoneId: 'gone' }]
    expect(kit(parts).savedName).toEqual(parts.slice(0, 3))
    expect(kit([])).not.toHaveProperty('savedName')
    const named = (template: ReturnType<typeof kit>, values: Record<string, unknown>) =>
      designName(template, cleanDesign({ choices: { Design: 'Strike Shadow' }, values }, template))
    const full = { name: { text: 'sampey' }, num: { text: '24' } }
    expect(named(kit(parts), full)).toBe('Strike Shadow · SAMPEY #24')
    expect(named(kit(parts), { num: { text: '24' } })).toBe('Strike Shadow · #24')
    expect(named(kit(), full)).toBe('Team jersey · SAMPEY #24')
    expect(named(kit(), {})).toBe('Team jersey')
  })

  it('tells two designs apart by what prints, not by name or order (AGL-4344)', () => {
    const design = { templateId: 't', productId: 'p', choices: { A: '1', B: '2' }, values: { x: { text: 'ONE' } }, logoRights: false }
    expect(designKey({ ...design, choices: { B: '2', A: '1' }, title: 'Race day' })).toBe(designKey(design))
    expect(designKey({ ...design, values: { x: { text: 'TWO' } } })).not.toBe(designKey(design))
  })

  it('reads every setting of the template the native save tests use (AGL-4354)', () => {
    // The apps' suites prove a save keeps each setting in this file, so what it holds has to be real settings.
    expect(everyField).toMatchObject(cleanDesignTemplate(everyField))
  })

  it('zips files a zip reader can list', () => {
    const bytes = zipStored([{ name: 'a.txt', bytes: new TextEncoder().encode('hello') }])
    expect(new DataView(bytes.buffer).getUint32(0, true)).toBe(0x04034b50)
    expect(crc32(new TextEncoder().encode('hello'))).toBe(0x3610a686)
  })
})
