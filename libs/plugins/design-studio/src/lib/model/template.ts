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

import { cleanCmyk, cleanPrintColors, type Cmyk, type DesignPrintColors } from './print-color'

/*==========================================
 * A DESIGN TEMPLATE (AGL-4288): what a shopper designs on.
 *
 * A template is a product's flat print artwork, one VIEW per printed piece
 * (a jersey's front, back and sleeves; a race car's left side, right side
 * and hood; a canopy's roof and walls; a sign's face), and the ZONES on each
 * view a shopper may fill:
 *
 * - `text`   a name, a line of copy: the shopper types it, in a font the
 *            store allows, in a color from the store's palette;
 * - `number` digits only, up to a count (a race or jersey number);
 * - `logo`   one or more uploaded logos (a sponsor panel holds several);
 * - `color`  a part of the artwork the shopper recolors from a palette
 *            (a wrap's base color, a jersey's sleeve);
 * - `image`  one uploaded picture or pattern that fills the zone.
 *
 * A view or a zone may show only for some choices (`showWhen`): a canopy's
 * walls only when walls were chosen, a 10×20 roof only for that size. The
 * choice is the product's own (a variant option or an add-on); nothing here
 * sets a price, and a logo zone's limit is the store's to tie to the add-on
 * that charges for logos.
 *
 * Zone boxes are fractions of their view (0 to 1), so a template survives
 * new artwork of the same proportions. A view's print size is in inches.
 *=========================================*/

export type DesignZoneKind = 'text' | 'number' | 'logo' | 'color' | 'image'

export const DESIGN_ZONE_KINDS: readonly DesignZoneKind[] = ['text', 'number', 'logo', 'color', 'image']

/** Show a view or zone only when the product's choice named `option` is one of `values`. */
export interface DesignShowWhen {
  option: string
  values: string[]
}

export interface DesignColor {
  name: string
  /** `#rrggbb`. */
  hex: string
  /** The shop's own ink values for it (AGL-4350). Absent, they are worked out from `hex`. */
  cmyk?: Cmyk
}

export interface DesignPalette {
  id: string
  name: string
  colors: DesignColor[]
}

export interface DesignView {
  id: string
  /** What a shopper calls it: `Front`, `Left side`, `Roof`. */
  name: string
  /** The template record's file holding this view's flat artwork (SVG, or a PNG/JPEG guide). */
  artworkFileId?: string
  /** Printed size, in inches. */
  widthIn: number
  heightIn: number
  /** Extra artwork past the trim on each side, in inches. */
  bleedIn: number
  showWhen?: DesignShowWhen
  /**
   * Artwork that changes with one of the product's choices (AGL-4301): a
   * jersey's colorways, a sign's materials. Each value names its own file;
   * a value with none shows `artworkFileId`.
   */
  artworkByChoice?: DesignArtworkByChoice
  /** A second condition that must also hold (AGL-4333). */
  andWhen?: DesignShowWhen
}

/** A zone's box on its view, each side a fraction of the view (0–1). */
export interface DesignPlace {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Where a zone sits for each value of one choice (AGL-4333): a logo spot that
 * moves with the design picked. What the shopper put in it stays when they
 * switch, because it is still the same zone. A value not listed uses the
 * zone's own box.
 */
export interface DesignPlaceByChoice {
  option: string
  places: Record<string, DesignPlace>
}

/**
 * How one of the template's fonts is offered and drawn (AGL-4333). Fonts
 * that draw smaller than others get a size adjustment, and a font whose
 * letters must not be squeezed only ever shrinks evenly.
 */
export interface DesignFontSetting {
  /** The font as the site's theme names it. */
  family: string
  /** What the shopper reads; the family when empty. */
  label?: string
  /** Size adjustment for words, 1 = as drawn. */
  wordScale?: number
  /** Size adjustment for numbers, 1 = as drawn. */
  numberScale?: number
  /** Never squeeze it sideways to fit: only shrink it evenly. */
  noSqueeze?: boolean
}

export interface DesignArtworkByChoice {
  /** The product option or add-on group the artwork follows. */
  option: string
  /** Choice value → the template record's file. */
  files: Record<string, string>
}

export interface DesignZone {
  id: string
  viewId: string
  kind: DesignZoneKind
  /** What the shopper reads beside the field: `Name on the back`. */
  label: string
  /** The box, as fractions of the view. */
  x: number
  y: number
  width: number
  height: number
  /** Degrees, clockwise. */
  rotation: number
  required: boolean
  showWhen?: DesignShowWhen
  /** `text` and `number`: the longest answer (characters, or digits). */
  maxLength?: number
  /** `text` and `number`: the font families allowed, as the site's theme names them. Empty is any. */
  fonts?: string[]
  /** `text`, `number` and `color`: the palette to pick from. */
  paletteId?: string
  /** With a palette: the shopper may also pick any other color (AGL-4345). */
  anyColor?: boolean
  /** `logo`: how many logos the zone takes. */
  maxLogos?: number
  /** `color`: the ids of the artwork's SVG shapes the color fills. */
  fillTargets?: string[]
  /** `text`/`number`: what fills the zone until the shopper types (shown faded). */
  placeholder?: string
  /** `text`/`number`: a size correction for this zone, 0.5 to 2 (a numbers font drawn small). */
  scale?: number
  /** `text`/`number`: the shopper also picks an outline color, from the zone's palette (AGL-4301). */
  outline?: boolean
  /** `text`/`number`: the letters' color until the shopper picks one, `#rrggbb`. */
  defaultColor?: string
  /** `text`/`number` with `outline`: the outline's color until the shopper picks one. */
  defaultOutline?: string
  /** A second condition that must also hold (AGL-4333). */
  andWhen?: DesignShowWhen
  /** Where the zone sits for each value of one choice (AGL-4333). */
  placeByChoice?: DesignPlaceByChoice
  /**
   * `text`/`number`: prints what another text or number zone says, in its
   * lettering (AGL-4333), such as a small front number that repeats the back
   * number. It has no field of its own.
   */
  mirrorOf?: string
  /** `text`/`number`: words print in capitals (AGL-4333). */
  capitals?: boolean
  /** `logo`: logos must be SVG files (AGL-4333). */
  svgOnly?: boolean
}

/**
 * One part of a saved design's name (AGL-4345): what the shopper chose for a
 * product option, or what they put in one zone.
 */
export type DesignNamePart = { choice: string } | { zoneId: string }

export interface DesignTemplateData {
  name: string
  /** The products this template designs. */
  productIds: string[]
  views: DesignView[]
  zones: DesignZone[]
  palettes: DesignPalette[]
  /** Ask the shopper to confirm they may use the logos they upload. */
  requireLogoRights: boolean
  /** How the template's fonts are offered and drawn (AGL-4333). */
  fonts?: DesignFontSetting[]
  /**
   * How narrow too-wide words may be squeezed before they shrink instead, as a
   * share of their width (AGL-4333). 1 never squeezes.
   */
  minSqueeze?: number
  /**
   * What a saved design is called until the shopper names it (AGL-4345), in
   * order. Absent, it is the template's name and the first words and number
   * the shopper put on it.
   */
  savedName?: DesignNamePart[]
  /**
   * The shop prints in CMYK (AGL-4350): a color the shopper picks moves to
   * the closest one that prints, and the order names colors by their ink.
   */
  printColors?: DesignPrintColors
}

/** How narrow words may be squeezed when a template does not say. */
export const DEFAULT_MIN_SQUEEZE = 0.78

export const DESIGN_TEMPLATE_LIMITS = {
  views: 12,
  zones: 60,
  palettes: 12,
  colors: 48,
  products: 50,
  logosPerZone: 12,
  text: 80,
  name: 80,
  maxInches: 600,
  nameParts: 6,
} as const

const ID = /^[A-Za-z0-9_-]{1,40}$/
const HEX = /^#[0-9a-fA-F]{6}$/

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

const number = (value: unknown, min: number, max: number, fallback: number): number => {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}

const id = (value: unknown): string | null => (typeof value === 'string' && ID.test(value) ? value : null)

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

function cleanShowWhen(value: unknown): DesignShowWhen | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const option = text(raw['option'], DESIGN_TEMPLATE_LIMITS.name)
  const values = list(raw['values'])
    .map((entry) => text(entry, DESIGN_TEMPLATE_LIMITS.name))
    .filter(Boolean)
    .slice(0, 50)
  return option && values.length ? { option, values } : undefined
}

function cleanPalette(value: unknown): DesignPalette | null {
  const raw = (value ?? {}) as Record<string, unknown>
  const paletteId = id(raw['id'])
  if (!paletteId) return null
  const colors = list(raw['colors'])
    .map((entry) => {
      const color = (entry ?? {}) as Record<string, unknown>
      const hex = text(color['hex'], 7)
      const cmyk = cleanCmyk(color['cmyk'])
      return HEX.test(hex)
        ? { name: text(color['name'], DESIGN_TEMPLATE_LIMITS.name) || hex, hex: hex.toLowerCase(), ...(cmyk ? { cmyk } : {}) }
        : null
    })
    .filter((entry) => entry !== null)
    .slice(0, DESIGN_TEMPLATE_LIMITS.colors)
  return { id: paletteId, name: text(raw['name'], DESIGN_TEMPLATE_LIMITS.name) || 'Colors', colors }
}

function cleanView(value: unknown): DesignView | null {
  const raw = (value ?? {}) as Record<string, unknown>
  const viewId = id(raw['id'])
  if (!viewId) return null
  const artworkFileId = id(raw['artworkFileId'])
  const showWhen = cleanShowWhen(raw['showWhen'])
  const andWhen = cleanShowWhen(raw['andWhen'])
  const artworkByChoice = cleanArtworkByChoice(raw['artworkByChoice'])
  return {
    id: viewId,
    name: text(raw['name'], DESIGN_TEMPLATE_LIMITS.name) || 'View',
    ...(artworkFileId ? { artworkFileId } : {}),
    widthIn: number(raw['widthIn'], 0.5, DESIGN_TEMPLATE_LIMITS.maxInches, 12),
    heightIn: number(raw['heightIn'], 0.5, DESIGN_TEMPLATE_LIMITS.maxInches, 12),
    bleedIn: number(raw['bleedIn'], 0, 6, 0.125),
    ...(showWhen ? { showWhen } : {}),
    ...(andWhen ? { andWhen } : {}),
    ...(artworkByChoice ? { artworkByChoice } : {}),
  }
}

function cleanArtworkByChoice(value: unknown): DesignArtworkByChoice | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const option = text(raw['option'], DESIGN_TEMPLATE_LIMITS.name)
  const files: Record<string, string> = {}
  const given = raw['files'] && typeof raw['files'] === 'object' ? (raw['files'] as Record<string, unknown>) : {}
  for (const [key, fileId] of Object.entries(given).slice(0, 50)) {
    const name = text(key, DESIGN_TEMPLATE_LIMITS.name)
    const file = id(fileId)
    if (name && file) files[name] = file
  }
  return option && Object.keys(files).length ? { option, files } : undefined
}

function cleanPlace(value: unknown): DesignPlace | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const x = number(raw['x'], 0, 1, 0.25)
  const y = number(raw['y'], 0, 1, 0.25)
  return {
    x,
    y,
    width: number(raw['width'], 0.01, 1 - x, Math.min(0.5, 1 - x)),
    height: number(raw['height'], 0.01, 1 - y, Math.min(0.25, 1 - y)),
  }
}

function cleanPlaceByChoice(value: unknown): DesignPlaceByChoice | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const option = text(raw['option'], DESIGN_TEMPLATE_LIMITS.name)
  const places: Record<string, DesignPlace> = {}
  const given = raw['places'] && typeof raw['places'] === 'object' ? (raw['places'] as Record<string, unknown>) : {}
  for (const [key, entry] of Object.entries(given).slice(0, 50)) {
    const name = text(key, DESIGN_TEMPLATE_LIMITS.name)
    const place = cleanPlace(entry)
    if (name && place) places[name] = place
  }
  return option ? { option, places } : undefined
}

function cleanFontSetting(value: unknown): DesignFontSetting | null {
  const raw = (value ?? {}) as Record<string, unknown>
  const family = text(raw['family'], DESIGN_TEMPLATE_LIMITS.name)
  if (!family) return null
  const label = text(raw['label'], DESIGN_TEMPLATE_LIMITS.name)
  const wordScale = number(raw['wordScale'], 0.5, 2, 1)
  const numberScale = number(raw['numberScale'], 0.5, 2, 1)
  return {
    family,
    ...(label ? { label } : {}),
    ...(wordScale !== 1 ? { wordScale } : {}),
    ...(numberScale !== 1 ? { numberScale } : {}),
    ...(raw['noSqueeze'] === true ? { noSqueeze: true } : {}),
  }
}

function cleanZone(value: unknown, views: ReadonlySet<string>, palettes: ReadonlySet<string>): DesignZone | null {
  const raw = (value ?? {}) as Record<string, unknown>
  const zoneId = id(raw['id'])
  const viewId = id(raw['viewId'])
  const kind = raw['kind'] as DesignZoneKind
  if (!zoneId || !viewId || !views.has(viewId) || !DESIGN_ZONE_KINDS.includes(kind)) return null
  const x = number(raw['x'], 0, 1, 0.25)
  const y = number(raw['y'], 0, 1, 0.25)
  const zone: DesignZone = {
    id: zoneId,
    viewId,
    kind,
    label: text(raw['label'], DESIGN_TEMPLATE_LIMITS.name) || 'Design',
    x,
    y,
    width: number(raw['width'], 0.01, 1 - x, Math.min(0.5, 1 - x)),
    height: number(raw['height'], 0.01, 1 - y, Math.min(0.25, 1 - y)),
    rotation: number(raw['rotation'], -360, 360, 0),
    required: raw['required'] === true,
  }
  const showWhen = cleanShowWhen(raw['showWhen'])
  if (showWhen) zone.showWhen = showWhen
  const andWhen = cleanShowWhen(raw['andWhen'])
  if (andWhen) zone.andWhen = andWhen
  const placeByChoice = cleanPlaceByChoice(raw['placeByChoice'])
  if (placeByChoice) zone.placeByChoice = placeByChoice
  const paletteId = id(raw['paletteId'])
  if (paletteId && palettes.has(paletteId) && kind !== 'logo' && kind !== 'image') {
    zone.paletteId = paletteId
    if (raw['anyColor'] === true) zone.anyColor = true
  }
  if (kind === 'text' || kind === 'number') {
    zone.maxLength = Math.round(number(raw['maxLength'], 1, kind === 'number' ? 6 : DESIGN_TEMPLATE_LIMITS.text, kind === 'number' ? 3 : 20))
    zone.fonts = list(raw['fonts'])
      .map((entry) => text(entry, DESIGN_TEMPLATE_LIMITS.name))
      .filter(Boolean)
      .slice(0, 20)
    const placeholder = text(raw['placeholder'], DESIGN_TEMPLATE_LIMITS.text)
    if (placeholder) zone.placeholder = placeholder
    zone.scale = number(raw['scale'], 0.5, 2, 1)
    if (raw['outline'] === true) zone.outline = true
    const defaultColor = text(raw['defaultColor'], 7)
    if (HEX.test(defaultColor)) zone.defaultColor = defaultColor.toLowerCase()
    const defaultOutline = text(raw['defaultOutline'], 7)
    if (zone.outline && HEX.test(defaultOutline)) zone.defaultOutline = defaultOutline.toLowerCase()
    if (raw['capitals'] === true) zone.capitals = true
    const mirrorOf = id(raw['mirrorOf'])
    if (mirrorOf && mirrorOf !== zoneId) zone.mirrorOf = mirrorOf
  }
  if (kind === 'logo') zone.maxLogos = Math.round(number(raw['maxLogos'], 1, DESIGN_TEMPLATE_LIMITS.logosPerZone, 1))
  if (kind === 'logo' && raw['svgOnly'] === true) zone.svgOnly = true
  if (kind === 'color') {
    zone.fillTargets = list(raw['fillTargets'])
      .map((entry) => text(entry, 80))
      .filter((entry) => /^[A-Za-z][A-Za-z0-9_:.-]*$/.test(entry))
      .slice(0, 40)
  }
  return zone
}

/** A template as stored or sent, made whole and safe: unknown fields dropped, every number in range. */
export function cleanDesignTemplate(value: unknown): DesignTemplateData {
  const raw = (value ?? {}) as Record<string, unknown>
  const seen = new Set<string>()
  const unique = <T extends { id: string }>(entry: T | null): entry is T => {
    if (!entry || seen.has(entry.id)) return false
    seen.add(entry.id)
    return true
  }
  const palettes = list(raw['palettes']).map(cleanPalette).filter(unique).slice(0, DESIGN_TEMPLATE_LIMITS.palettes)
  seen.clear()
  const views = list(raw['views']).map(cleanView).filter(unique).slice(0, DESIGN_TEMPLATE_LIMITS.views)
  seen.clear()
  const viewIds = new Set(views.map((view) => view.id))
  const paletteIds = new Set(palettes.map((palette) => palette.id))
  const cleaned = list(raw['zones'])
    .map((zone) => cleanZone(zone, viewIds, paletteIds))
    .filter(unique)
    .slice(0, DESIGN_TEMPLATE_LIMITS.zones)
  // A zone mirrors only a text or number zone that is not a mirror itself.
  const sources = new Set(cleaned.filter((zone) => (zone.kind === 'text' || zone.kind === 'number') && !zone.mirrorOf).map((zone) => zone.id))
  const zones = cleaned.map((zone) => {
    if (!zone.mirrorOf || sources.has(zone.mirrorOf)) return zone
    const next = { ...zone }
    delete next.mirrorOf
    return next
  })
  const families = new Set<string>()
  const fonts: DesignFontSetting[] = []
  for (const entry of list(raw['fonts']).map(cleanFontSetting)) {
    if (!entry || families.has(entry.family) || fonts.length >= 40) continue
    families.add(entry.family)
    fonts.push(entry)
  }
  const named = new Set(zones.filter((zone) => !zone.mirrorOf && zone.kind !== 'logo' && zone.kind !== 'image').map((zone) => zone.id))
  const savedName: DesignNamePart[] = []
  for (const entry of list(raw['savedName'])) {
    const part = (entry ?? {}) as Record<string, unknown>
    const choice = text(part['choice'], DESIGN_TEMPLATE_LIMITS.name)
    const zoneId = id(part['zoneId'])
    if (choice) savedName.push({ choice })
    else if (zoneId && named.has(zoneId)) savedName.push({ zoneId })
    if (savedName.length >= DESIGN_TEMPLATE_LIMITS.nameParts) break
  }
  const printColors = cleanPrintColors(raw['printColors'])
  const minSqueeze = number(raw['minSqueeze'], 0.5, 1, DEFAULT_MIN_SQUEEZE)
  const productIds = [...new Set(list(raw['productIds']).map((entry) => text(entry, 128)).filter((entry) => /^[^/]{1,128}$/.test(entry)))].slice(
    0,
    DESIGN_TEMPLATE_LIMITS.products,
  )
  return {
    name: text(raw['name'], DESIGN_TEMPLATE_LIMITS.name) || 'Template',
    productIds,
    views,
    zones,
    palettes,
    requireLogoRights: raw['requireLogoRights'] !== false,
    ...(fonts.length ? { fonts } : {}),
    ...(minSqueeze !== DEFAULT_MIN_SQUEEZE ? { minSqueeze } : {}),
    ...(savedName.length ? { savedName } : {}),
    ...(printColors ? { printColors } : {}),
  }
}

/**
 * The product's choices: each variant option's chosen value, and each add-on
 * group's chosen options (`{ Size: '10x20', Walls: ['Full'] }`).
 */
export type DesignChoices = Readonly<Record<string, string | readonly string[]>>

/** Whether a `showWhen` holds for the product's choices. */
export function showsFor(showWhen: DesignShowWhen | undefined, choices: DesignChoices): boolean {
  if (!showWhen) return true
  const chosen = choices[showWhen.option]
  const picked = typeof chosen === 'string' ? [chosen] : Array.isArray(chosen) ? chosen : []
  return picked.some((value) => showWhen.values.includes(value))
}

/** Whether a view or zone shows for the product's choices: both of its conditions hold (AGL-4333). */
export function showsForBoth(piece: { showWhen?: DesignShowWhen; andWhen?: DesignShowWhen }, choices: DesignChoices): boolean {
  return showsFor(piece.showWhen, choices) && showsFor(piece.andWhen, choices)
}

const pickedValues = (choices: DesignChoices, option: string): readonly string[] => {
  const chosen = choices[option]
  return typeof chosen === 'string' ? [chosen] : Array.isArray(chosen) ? chosen : []
}

/**
 * A zone as it shows for the shopper's choices (AGL-4333): at its place for
 * the value picked, and a mirror drawn with the lettering of the zone it
 * repeats. Its own id stays, so what the shopper put in it is kept.
 */
export function resolveZone(template: DesignTemplateData, zone: DesignZone, choices: DesignChoices): DesignZone {
  let next = zone
  const byChoice = zone.placeByChoice
  if (byChoice) {
    const value = pickedValues(choices, byChoice.option).find((entry) => byChoice.places[entry])
    if (value) next = { ...next, ...byChoice.places[value] }
  }
  if (zone.mirrorOf) {
    const source = template.zones.find((entry) => entry.id === zone.mirrorOf)
    if (source) {
      const { fonts, outline, defaultColor, defaultOutline, paletteId, placeholder, capitals, maxLength } = source
      next = { ...next, fonts, outline, defaultColor, defaultOutline, paletteId, placeholder, capitals, maxLength, required: false }
    }
  }
  return next
}

/** How one font is offered and drawn; null when the template says nothing of it. */
export function fontSetting(template: DesignTemplateData, family: string | undefined): DesignFontSetting | null {
  return family ? template.fonts?.find((entry) => entry.family === family) ?? null : null
}

/** What the shopper reads for a font. */
export function fontLabel(template: DesignTemplateData, family: string): string {
  return fontSetting(template, family)?.label || family
}

/** The artwork file a view shows for the shopper's choices (AGL-4301). */
export function viewArtworkFileId(view: DesignView, choices: DesignChoices): string | undefined {
  const byChoice = view.artworkByChoice
  if (byChoice) {
    const chosen = choices[byChoice.option]
    const picked = typeof chosen === 'string' ? [chosen] : Array.isArray(chosen) ? chosen : []
    for (const value of picked) if (byChoice.files[value]) return byChoice.files[value]
  }
  return view.artworkFileId
}

/** Every artwork file a view may show. */
export function viewArtworkFileIds(view: DesignView): string[] {
  return [...new Set([view.artworkFileId, ...Object.values(view.artworkByChoice?.files ?? {})].filter((file): file is string => !!file))]
}

/** The views a shopper sees for their choices, in the template's order. */
export function visibleViews(template: DesignTemplateData, choices: DesignChoices): DesignView[] {
  return template.views.filter((view) => showsForBoth(view, choices))
}

/** The zones a shopper fills on one view, for their choices. */
export function visibleZones(
  template: DesignTemplateData,
  viewId: string,
  choices: DesignChoices,
): DesignZone[] {
  return template.zones
    .filter((zone) => zone.viewId === viewId && showsForBoth(zone, choices))
    .map((zone) => resolveZone(template, zone, choices))
}

/** The template a product uses, from a site's published templates. */
export function templateForProduct<T extends { data: DesignTemplateData }>(templates: readonly T[], productId: string): T | null {
  return templates.find((template) => template.data.productIds.includes(productId)) ?? null
}
