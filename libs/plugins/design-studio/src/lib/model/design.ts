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

import { cmykWords, printedColor } from './print-color'
import {
  fontLabel,
  resolveZone,
  showsForBoth,
  visibleViews,
  type DesignChoices,
  type DesignTemplateData,
  type DesignZone,
} from './template'

/*==========================================
 * A SHOPPER'S DESIGN (AGL-4288): what they put on a template.
 *
 * Kept as the shopper's own record in the platform's plugin storage
 * (collection `designs`), with the uploaded logos and a preview picture as
 * its files. What an order line shows of it (`line`) is written here, from
 * the template's own labels, so staff read "Name on the back: RILEY", never
 * a zone id.
 *=========================================*/

/** What the shopper put in one zone. */
export interface DesignZoneValue {
  /** `text` and `number`. */
  text?: string
  /** `text` and `number`: the font family. */
  font?: string
  /** `text`, `number` and `color`: `#rrggbb`. */
  color?: string
  /** `text` and `number`, when the zone offers one: the outline's `#rrggbb` (AGL-4301). */
  outline?: string
  /** `logo` and `image`: the design record's file ids, in order. */
  fileIds?: string[]
}

export interface DesignData {
  /** The template record it was made on. */
  templateId: string
  productId: string
  /** The product's choices when it was saved: option name → value, add-on group → chosen names. */
  choices: Record<string, string | string[]>
  values: Record<string, DesignZoneValue>
  /** The shopper confirmed they may use the logos they uploaded. */
  logoRights: boolean
  /** The shopper's own name for it, in My designs. */
  title?: string
  /**
   * How each zone's words sat in the shopper's own browser, with the fonts
   * loaded (AGL-4333): the print file prints them the same way.
   */
  layouts?: Record<string, SavedLetterLayout>
}

/** A zone's words as laid out, each length a share of the zone's height (AGL-4333). */
export interface SavedLetterLayout {
  /** The words it was laid out for, as printed; a layout for other words is not used. */
  text: string
  size: number
  squeeze: number
  dx: number
  dy: number
  /** `dy` is from the baseline, else from the line box's middle. */
  baseline: boolean
}

const HEX = /^#[0-9a-fA-F]{6}$/
const DIGITS = /^[0-9]+$/

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''

/** A design as stored or sent, made safe against its template. */
export function cleanDesign(value: unknown, template: DesignTemplateData): DesignData {
  const raw = (value ?? {}) as Record<string, unknown>
  const rawValues = (raw['values'] ?? {}) as Record<string, unknown>
  const choices: Record<string, string | string[]> = {}
  for (const [key, entry] of Object.entries((raw['choices'] ?? {}) as Record<string, unknown>).slice(0, 30)) {
    const name = text(key, 80)
    if (!name) continue
    if (Array.isArray(entry)) {
      const values = entry.map((value) => text(value, 80)).filter(Boolean).slice(0, 20)
      if (values.length) choices[name] = values
    } else {
      const value = text(entry, 80)
      if (value) choices[name] = value
    }
  }
  const values: Record<string, DesignZoneValue> = {}
  for (const zone of template.zones) {
    const entry = (rawValues[zone.id] ?? null) as Record<string, unknown> | null
    if (!entry || typeof entry !== 'object') continue
    const next: DesignZoneValue = {}
    if (zone.kind === 'text' || zone.kind === 'number') {
      const typed = text(entry['text'], zone.maxLength ?? 80)
      if (typed && (zone.kind === 'text' || DIGITS.test(typed))) next.text = typed
      const font = text(entry['font'], 80)
      if (font && (!zone.fonts?.length || zone.fonts.includes(font))) next.font = font
    }
    if (zone.kind !== 'logo' && zone.kind !== 'image') {
      const color = text(entry['color'], 7)
      if (HEX.test(color) && paletteHas(template, zone, color)) next.color = color.toLowerCase()
    }
    if (zone.outline && (zone.kind === 'text' || zone.kind === 'number')) {
      const outline = text(entry['outline'], 7)
      if (HEX.test(outline) && paletteHas(template, zone, outline)) next.outline = outline.toLowerCase()
    }
    if (zone.kind === 'logo' || zone.kind === 'image') {
      const max = zone.kind === 'logo' ? zone.maxLogos ?? 1 : 1
      const ids = Array.isArray(entry['fileIds']) ? entry['fileIds'] : []
      const fileIds = ids.filter((file): file is string => typeof file === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(file)).slice(0, max)
      if (fileIds.length) next.fileIds = fileIds
    }
    if (Object.keys(next).length) values[zone.id] = next
  }
  const title = text(raw['title'], 80)
  const layouts: Record<string, SavedLetterLayout> = {}
  const rawLayouts = raw['layouts'] && typeof raw['layouts'] === 'object' ? (raw['layouts'] as Record<string, unknown>) : {}
  const lettered = new Set(template.zones.filter((zone) => zone.kind === 'text' || zone.kind === 'number').map((zone) => zone.id))
  const finite = (entry: unknown, min: number, max: number) => typeof entry === 'number' && Number.isFinite(entry) && entry >= min && entry <= max
  for (const [zoneId, entry] of Object.entries(rawLayouts)) {
    if (!lettered.has(zoneId) || !entry || typeof entry !== 'object') continue
    const laid = entry as Record<string, unknown>
    if (finite(laid['size'], 0.01, 4) && finite(laid['squeeze'], 0.1, 1) && finite(laid['dx'], -10, 10) && finite(laid['dy'], -10, 10)) {
      layouts[zoneId] = {
        text: typeof laid['text'] === 'string' ? laid['text'].slice(0, 60) : '',
        size: laid['size'] as number,
        squeeze: laid['squeeze'] as number,
        dx: laid['dx'] as number,
        dy: laid['dy'] as number,
        baseline: laid['baseline'] === true,
      }
    }
  }
  return {
    templateId: text(raw['templateId'], 128),
    productId: text(raw['productId'], 128),
    choices,
    values,
    logoRights: raw['logoRights'] === true,
    ...(title ? { title } : {}),
    ...(Object.keys(layouts).length ? { layouts } : {}),
  }
}

function paletteHas(template: DesignTemplateData, zone: DesignZone, hex: string): boolean {
  if (!zone.paletteId || zone.anyColor) return true
  const palette = template.palettes.find((entry) => entry.id === zone.paletteId)
  return !palette || palette.colors.some((color) => color.hex === hex.toLowerCase())
}

/**
 * How a text or number zone's letters are drawn (AGL-4301): the shopper's
 * picks, else the template's defaults (the first font allowed, the zone's
 * default colors). What the preview shows is what the print file prints.
 */
export function zoneLettering(zone: DesignZone, value: DesignZoneValue | undefined): { font?: string; color: string; outline?: string } {
  const font = value?.font ?? zone.fonts?.[0]
  const outline = zone.outline ? value?.outline ?? zone.defaultOutline : undefined
  return { ...(font ? { font } : {}), color: value?.color ?? zone.defaultColor ?? '#000000', ...(outline ? { outline } : {}) }
}

/** The zones that count for the shopper's choices: on a view they see, and shown themselves. */
export function liveZones(template: DesignTemplateData, choices: DesignChoices): DesignZone[] {
  const views = new Set(visibleViews(template, choices).map((view) => view.id))
  return template.zones
    .filter((zone) => views.has(zone.viewId) && showsForBoth(zone, choices))
    .map((zone) => resolveZone(template, zone, choices))
}

/** What a zone shows: its own value, or for a mirror the value of the zone it repeats (AGL-4333). */
export function zoneValue(design: DesignData, zone: Pick<DesignZone, 'id' | 'mirrorOf'>): DesignZoneValue | undefined {
  return design.values[zone.mirrorOf ?? zone.id]
}

const filled = (zone: DesignZone, value: DesignZoneValue | undefined): boolean => {
  if (!value) return false
  if (zone.kind === 'text' || zone.kind === 'number') return !!value.text
  if (zone.kind === 'color') return !!value.color
  return !!value.fileIds?.length
}

/**
 * What stops the design being bought, in words the shopper reads, first
 * thing first: an empty required zone, logos without the rights confirmed.
 * Empty when it is ready.
 */
export function designProblems(template: DesignTemplateData, design: DesignData): string[] {
  const problems: string[] = []
  const zones = liveZones(template, design.choices)
  for (const zone of zones) {
    if (zone.mirrorOf) continue
    if (zone.required && !filled(zone, design.values[zone.id])) {
      problems.push(
        zone.kind === 'logo' || zone.kind === 'image'
          ? `Add a file for ${zone.label}.`
          : zone.kind === 'color'
            ? `Pick a color for ${zone.label}.`
            : `Fill in ${zone.label}.`,
      )
    }
  }
  const hasLogos = zones.some((zone) => (zone.kind === 'logo' || zone.kind === 'image') && filled(zone, design.values[zone.id]))
  if (hasLogos && template.requireLogoRights && !design.logoRights) {
    problems.push('Confirm you have the rights to use the logos you added.')
  }
  return problems
}

/** The ink a color prints with, `C72 M12 Y82 K1`; empty unless the shop prints in CMYK (AGL-4350). */
export function inkWords(template: DesignTemplateData, zone: Pick<DesignZone, 'paletteId'>, hex: string): string {
  if (!template.printColors) return ''
  const own = template.palettes.find((entry) => entry.id === zone.paletteId)?.colors.find((color) => color.hex === hex)?.cmyk
  return cmykWords(own ?? printedColor(template.printColors, hex).cmyk)
}

/**
 * A color in words (AGL-4350): its name in the palette, or that the shopper
 * picked their own, with its code; the ink instead of the code where the
 * shop prints in CMYK.
 */
function colorWords(template: DesignTemplateData, zone: DesignZone, hex: string): { name: string; code: string } {
  const palette = template.palettes.find((entry) => entry.id === zone.paletteId)
  const listed = palette?.colors.find((color) => color.hex === hex)?.name
  // A default outside the palette is the shop's color, not one the shopper picked.
  const name = listed ?? (hex === zone.defaultColor || hex === zone.defaultOutline ? '' : 'Custom color')
  return { name, code: inkWords(template, zone, hex) || (listed ? '' : hex) }
}

/** `Red`, or `Custom color (#2e8b57)`. */
const colorAlone = (template: DesignTemplateData, zone: DesignZone, hex: string, ink = true): string => {
  const { name, code } = colorWords(ink ? template : { ...template, printColors: undefined }, zone, hex)
  return name && code ? `${name} (${code})` : name || code
}

/** The same inside a list that is already in brackets: `custom color #2e8b57`. */
const colorListed = (template: DesignTemplateData, zone: DesignZone, hex: string): string => {
  const { name, code } = colorWords(template, zone, hex)
  return [name === 'Custom color' ? 'custom color' : name, code].filter(Boolean).join(' ')
}

/**
 * The lines an order shows under the product: one per filled zone, in the
 * template's order, worded with the template's labels.
 */
export function designSummary(template: DesignTemplateData, design: DesignData): string[] {
  const lines: string[] = []
  for (const zone of liveZones(template, design.choices)) {
    // A mirror repeats a zone already listed.
    if (zone.mirrorOf) continue
    const value = design.values[zone.id]
    if (!filled(zone, value) || !value) continue
    if (zone.kind === 'text' || zone.kind === 'number') {
      const drawn = zoneLettering(zone, value)
      const extras = [
        drawn.font ? fontLabel(template, drawn.font) : '',
        value.color || zone.defaultColor ? colorListed(template, zone, drawn.color) : '',
        drawn.outline ? `${colorListed(template, zone, drawn.outline)} outline` : '',
      ].filter(Boolean)
      lines.push(`${zone.label}: ${zone.capitals ? value.text?.toUpperCase() : value.text}${extras.length ? ` (${extras.join(', ')})` : ''}`)
    } else if (zone.kind === 'color') {
      lines.push(`${zone.label}: ${colorAlone(template, zone, value.color as string)}`)
    } else {
      const count = value.fileIds?.length ?? 0
      lines.push(`${zone.label}: ${count === 1 ? '1 file' : `${count} files`}`)
    }
  }
  return lines.slice(0, 12)
}

/**
 * What a design is called until the shopper names it (AGL-4345): the parts
 * the template lists, else its own name with the first words and number the
 * shopper put on it (`Team jersey · RILEY #23`). A number reads as part of
 * the words before it.
 */
export function designName(template: DesignTemplateData, design: DesignData): string {
  const zones = liveZones(template, design.choices).filter((zone) => !zone.mirrorOf)
  const written = (zone: DesignZone | undefined): string => {
    const value = zone ? design.values[zone.id] : undefined
    if (!zone || !filled(zone, value) || !value) return ''
    if (zone.kind === 'number') return `#${value.text}`
    if (zone.kind === 'text') return (zone.capitals ? value.text?.toUpperCase() : value.text) ?? ''
    return zone.kind === 'color' ? colorAlone(template, zone, value.color as string, false) : ''
  }
  const parts: Array<{ words: string; kind: 'text' | 'number' | 'other' }> = []
  const addZone = (zone: DesignZone | undefined) =>
    parts.push({ words: written(zone), kind: zone?.kind === 'text' || zone?.kind === 'number' ? zone.kind : 'other' })
  if (template.savedName?.length) {
    for (const part of template.savedName) {
      if ('zoneId' in part) addZone(zones.find((zone) => zone.id === part.zoneId))
      else {
        const chosen = design.choices[part.choice]
        parts.push({ words: Array.isArray(chosen) ? chosen.join(', ') : ((chosen as string | undefined) ?? ''), kind: 'other' })
      }
    }
  } else {
    parts.push({ words: template.name, kind: 'other' })
    addZone(zones.find((zone) => zone.kind === 'text' && written(zone)))
    addZone(zones.find((zone) => zone.kind === 'number' && written(zone)))
  }
  const shown = parts.filter((part) => part.words)
  const name = shown.reduce(
    (line, part, at) => `${line}${at === 0 ? '' : part.kind === 'number' && shown[at - 1].kind === 'text' ? ' ' : ' · '}${part.words}`,
    '',
  )
  return name.slice(0, 80).trim() || template.name || 'Custom design'
}

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, entry]) => [key, sorted(entry)]),
        )
      : value

/**
 * What a design is, as one string (AGL-4344): two designs with the same key
 * print the same. Its name and how its letters were measured are left out,
 * and the order its parts were stored in does not matter.
 */
export function designKey(design: DesignData): string {
  const { templateId, productId, choices, values, logoRights } = design
  return JSON.stringify(sorted({ templateId, productId, choices, values, logoRights }))
}

/**
 * Whether a design differs from the one saved (AGL-4351): what is on it, its
 * name, or a choice the saved one was made for. A choice the product gained
 * since is the store's change, not the shopper's.
 */
export function differsFrom(saved: DesignData, design: DesignData): boolean {
  if ((saved.title ?? '') !== (design.title ?? '')) return true
  const choices = Object.fromEntries(Object.keys(saved.choices).flatMap((name) => (name in design.choices ? [[name, design.choices[name]]] : [])))
  return designKey({ ...design, choices }) !== designKey(saved)
}

/** Every file a design uses, once each. */
export function designFileIds(design: DesignData): string[] {
  return [...new Set(Object.values(design.values).flatMap((value) => value.fileIds ?? []))]
}
