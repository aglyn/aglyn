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
}

export interface DesignTemplateData {
  name: string
  /** The products this template designs. */
  productIds: string[]
  views: DesignView[]
  zones: DesignZone[]
  palettes: DesignPalette[]
  /** Ask the shopper to confirm they may use the logos they upload. */
  requireLogoRights: boolean
}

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
      return HEX.test(hex) ? { name: text(color['name'], DESIGN_TEMPLATE_LIMITS.name) || hex, hex: hex.toLowerCase() } : null
    })
    .filter((entry): entry is DesignColor => !!entry)
    .slice(0, DESIGN_TEMPLATE_LIMITS.colors)
  return { id: paletteId, name: text(raw['name'], DESIGN_TEMPLATE_LIMITS.name) || 'Colors', colors }
}

function cleanView(value: unknown): DesignView | null {
  const raw = (value ?? {}) as Record<string, unknown>
  const viewId = id(raw['id'])
  if (!viewId) return null
  const artworkFileId = id(raw['artworkFileId'])
  const showWhen = cleanShowWhen(raw['showWhen'])
  const artworkByChoice = cleanArtworkByChoice(raw['artworkByChoice'])
  return {
    id: viewId,
    name: text(raw['name'], DESIGN_TEMPLATE_LIMITS.name) || 'View',
    ...(artworkFileId ? { artworkFileId } : {}),
    widthIn: number(raw['widthIn'], 0.5, DESIGN_TEMPLATE_LIMITS.maxInches, 12),
    heightIn: number(raw['heightIn'], 0.5, DESIGN_TEMPLATE_LIMITS.maxInches, 12),
    bleedIn: number(raw['bleedIn'], 0, 6, 0.125),
    ...(showWhen ? { showWhen } : {}),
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
  const paletteId = id(raw['paletteId'])
  if (paletteId && palettes.has(paletteId) && kind !== 'logo' && kind !== 'image') zone.paletteId = paletteId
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
  }
  if (kind === 'logo') zone.maxLogos = Math.round(number(raw['maxLogos'], 1, DESIGN_TEMPLATE_LIMITS.logosPerZone, 1))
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
  const zones = list(raw['zones'])
    .map((zone) => cleanZone(zone, viewIds, paletteIds))
    .filter(unique)
    .slice(0, DESIGN_TEMPLATE_LIMITS.zones)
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
  return template.views.filter((view) => showsFor(view.showWhen, choices))
}

/** The zones a shopper fills on one view, for their choices. */
export function visibleZones(
  template: DesignTemplateData,
  viewId: string,
  choices: DesignChoices,
): DesignZone[] {
  return template.zones.filter((zone) => zone.viewId === viewId && showsFor(zone.showWhen, choices))
}

/** The template a product uses, from a site's published templates. */
export function templateForProduct<T extends { data: DesignTemplateData }>(templates: readonly T[], productId: string): T | null {
  return templates.find((template) => template.data.productIds.includes(productId)) ?? null
}
