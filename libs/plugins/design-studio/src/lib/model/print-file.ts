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

import { liveZones, zoneLettering, zoneValue, type DesignData, type SavedLetterLayout } from './design'
import { layoutLetters, printedText, restoreLayout, saveLayout, type MeasureLetters } from './lettering'
import { recolorSvg } from './recolor'
import type { DesignTemplateData, DesignView } from './template'

/*==========================================
 * A VIEW'S PRINT FILE (AGL-4288): one SVG at its real size.
 *
 * The page is the view's trim size plus its bleed on every side, in inches.
 * The artwork fills the trim and is stretched to the bleed edge; text stays
 * live text in its font (the pack carries the font files), and vector logos
 * stay vector: an SVG logo is placed as SVG, never as a picture of one.
 *=========================================*/

/** A file the print file places: an SVG's text, or a picture as a `data:` address. */
export type PrintAsset = { kind: 'svg'; text: string } | { kind: 'raster'; dataUrl: string }

const escapeText = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** An SVG document's root, placed in a box of the page: its own prolog and size dropped. */
export function nestSvg(svg: string, box: { x: number; y: number; width: number; height: number }, fit: 'meet' | 'slice' | 'none'): string {
  const body = svg.replace(/<\?xml[^>]*\?>/g, '').replace(/<!DOCTYPE[^>]*>/gi, '').trim()
  const open = /<svg\b([^>]*)>/i.exec(body)
  if (!open) return ''
  const attrs = open[1]
    .replace(/\s(x|y|width|height|preserveAspectRatio)=("[^"]*"|'[^']*')/g, '')
    .trim()
  let viewBox = ''
  if (!/viewBox=/.test(attrs)) {
    const width = /\swidth=["']([\d.]+)/.exec(open[1])?.[1]
    const height = /\sheight=["']([\d.]+)/.exec(open[1])?.[1]
    if (width && height) viewBox = ` viewBox="0 0 ${width} ${height}"`
  }
  const aspect = fit === 'none' ? 'none' : `xMidYMid ${fit}`
  return `<svg ${attrs}${viewBox} x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" preserveAspectRatio="${aspect}">${body.slice(open.index + open[0].length)}`
}

function place(asset: PrintAsset, box: { x: number; y: number; width: number; height: number }, fit: 'meet' | 'slice' | 'none'): string {
  if (asset.kind === 'svg') return nestSvg(asset.text, box, fit)
  const aspect = fit === 'none' ? 'none' : `xMidYMid ${fit}`
  return `<image href="${asset.dataUrl}" x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" preserveAspectRatio="${aspect}"/>`
}

const round = (value: number) => Math.round(value * 1000) / 1000

/** The print file of one view, as SVG text. Units are inches. */
export function viewPrintSvg(input: {
  template: DesignTemplateData
  design: DesignData
  view: DesignView
  artwork: PrintAsset | null
  files: Readonly<Record<string, PrintAsset>>
  /** Measures the fonts, so words fit and center as the preview shows them (AGL-4333). */
  measure?: MeasureLetters
}): string {
  const { template, design, view, artwork, files, measure } = input
  const bleed = view.bleedIn
  const pageWidth = round(view.widthIn + bleed * 2)
  const pageHeight = round(view.heightIn + bleed * 2)
  const zones = liveZones(template, design.choices).filter((zone) => zone.viewId === view.id)
  const fills: Record<string, string> = {}
  for (const zone of zones) {
    const color = design.values[zone.id]?.color
    if (zone.kind === 'color' && color) for (const target of zone.fillTargets ?? []) fills[target] = color
  }
  const parts: string[] = []
  if (artwork) {
    const recolored: PrintAsset = artwork.kind === 'svg' ? { kind: 'svg', text: recolorSvg(artwork.text, fills) } : artwork
    parts.push(place(recolored, { x: 0, y: 0, width: pageWidth, height: pageHeight }, 'none'))
  }
  for (const zone of zones) {
    const value = zoneValue(design, zone)
    if (!value) continue
    const box = {
      x: round(bleed + zone.x * view.widthIn),
      y: round(bleed + zone.y * view.heightIn),
      width: round(zone.width * view.widthIn),
      height: round(zone.height * view.heightIn),
    }
    const turn = zone.rotation ? ` transform="rotate(${zone.rotation} ${round(box.x + box.width / 2)} ${round(box.y + box.height / 2)})"` : ''
    if ((zone.kind === 'text' || zone.kind === 'number') && value.text) {
      const drawn = zoneLettering(zone, value)
      // As the shopper's browser laid it out, with the fonts loaded; else measured or estimated here.
      const saved = design.layouts?.[zone.id]
      const laid = saved && saved.text === printedText(zone, value.text)
        ? restoreLayout(saved, box.height)
        : layoutLetters({ template, zone, text: value.text, font: drawn.font, box, measure })
      const fontSize = round(laid.fontSize)
      const middle = round(box.x + box.width / 2)
      const outline = drawn.outline
        ? ` stroke="${drawn.outline}" stroke-width="${round(fontSize * 0.14)}" stroke-linejoin="round" paint-order="stroke"`
        : ''
      // The squeeze is a sideways scale about the zone's middle, so the letters stay live text.
      const squeeze = laid.squeeze < 1 ? ` transform="matrix(${round(laid.squeeze)} 0 0 1 ${round(middle * (1 - laid.squeeze))} 0)"` : ''
      parts.push(
        `<g${turn}><text x="${round(middle + laid.dx)}" y="${round(box.y + box.height / 2 + laid.dy)}" text-anchor="middle"` +
          `${laid.onBaseline ? '' : ' dominant-baseline="central"'}${squeeze}` +
          ` font-family="${escapeText(drawn.font ?? 'sans-serif')}" font-weight="${drawn.font ? 400 : 700}" font-size="${fontSize}" fill="${drawn.color}"${outline}` +
          `>${escapeText(laid.text)}</text></g>`,
      )
    }
    if ((zone.kind === 'logo' || zone.kind === 'image') && value.fileIds?.length) {
      const slot = box.width / value.fileIds.length
      const placed = value.fileIds
        .map((fileId, index) => {
          const asset = files[fileId]
          return asset ? place(asset, { x: round(box.x + slot * index), y: box.y, width: round(slot), height: box.height }, zone.kind === 'image' ? 'slice' : 'meet') : ''
        })
        .join('')
      parts.push(`<g${turn}>${placed}</g>`)
    }
  }
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${pageWidth}in" height="${pageHeight}in" viewBox="0 0 ${pageWidth} ${pageHeight}">\n` +
    `<title>${escapeText(`${template.name}: ${view.name} (${view.widthIn} x ${view.heightIn} in, ${bleed} in bleed)`)}</title>\n` +
    parts.join('\n') +
    `\n</svg>\n`
  )
}

/** A file name a print shop's folder can hold. */
export const safeFileName = (value: string) => value.replace(/[^A-Za-z0-9 ._-]+/g, '').replace(/\s+/g, '-').slice(0, 60) || 'file'

/** The font families a design prints with, once each: the shopper's picks and the defaults. */
export function designFonts(template: DesignTemplateData, design: DesignData): string[] {
  const fonts = liveZones(template, design.choices)
    .filter((zone) => (zone.kind === 'text' || zone.kind === 'number') && zoneValue(design, zone)?.text)
    .map((zone) => zoneLettering(zone, zoneValue(design, zone)).font)
  return [...new Set(fonts.filter((font): font is string => !!font))]
}

/**
 * How every zone's words sit, measured with the fonts the shopper's browser
 * loaded, to keep with the design (AGL-4333).
 */
export function designLayouts(template: DesignTemplateData, design: DesignData, measure: MeasureLetters): Record<string, SavedLetterLayout> {
  const layouts: Record<string, SavedLetterLayout> = {}
  for (const zone of liveZones(template, design.choices)) {
    if (zone.kind !== 'text' && zone.kind !== 'number') continue
    const value = zoneValue(design, zone)
    const view = template.views.find((entry) => entry.id === zone.viewId)
    if (!value?.text || !view) continue
    const box = { width: zone.width * view.widthIn, height: zone.height * view.heightIn }
    if (!(box.height > 0)) continue
    const laid = layoutLetters({ template, zone, text: value.text, font: zoneLettering(zone, value).font, box, measure })
    if (laid.onBaseline) layouts[zone.id] = saveLayout(laid, box.height)
  }
  return layouts
}
