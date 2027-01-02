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

import type { PluginRecordView, PluginStorage } from '@aglyn/aglyn'
import { cleanDesign, designSummary, liveZones, type DesignData } from '../../model/design'
import { designFonts, safeFileName, viewPrintSvg, type PrintAsset } from '../../model/print-file'
import { cleanDesignTemplate, viewArtworkFileId, visibleViews, type DesignTemplateData } from '../../model/template'
import { zipStored, type ZipEntry } from '../../model/zip'
import { paintView } from '../preview'
import type { StudioFile } from '../studio-context'

/** A design with the template it was made on. */
export interface LoadedDesign {
  record: PluginRecordView
  template: DesignTemplateData
  templateRecord: PluginRecordView
  design: DesignData
}

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

async function asAsset(blob: Blob): Promise<PrintAsset> {
  return blob.type === 'image/svg+xml' ? { kind: 'svg', text: await blob.text() } : { kind: 'raster', dataUrl: await blobToDataUrl(blob) }
}

const extension = (type: string) =>
  ({ 'image/svg+xml': 'svg', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' })[type] ?? 'bin'

/** A Google font's files at the weight the print file uses, when it is one. */
async function googleFontFiles(family: string): Promise<ZipEntry[]> {
  try {
    const css = await fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}:wght@400;700&display=block`)
    if (!css.ok) return []
    const urls = [...new Set([...(await css.text()).matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((match) => match[1]))]
    const entries: ZipEntry[] = []
    for (const [index, url] of urls.slice(0, 6).entries()) {
      const font = await fetch(url)
      if (!font.ok) continue
      const type = url.split('.').pop() ?? 'woff2'
      entries.push({ name: `fonts/${safeFileName(family)}-${index + 1}.${type}`, bytes: new Uint8Array(await font.arrayBuffer()) })
    }
    return entries
  } catch {
    return []
  }
}

/** Reads a design and its template; what went wrong, in words, when it cannot. */
export async function loadDesign(storage: PluginStorage, ref: string): Promise<LoadedDesign | string> {
  const record = await storage.get(ref)
  if ('error' in record) return record.error
  const templateId = String(record.value.data['templateId'] ?? '')
  const templateRecord = await storage.get(templateId)
  if ('error' in templateRecord) return 'The template this design was made on is gone, so it can’t be drawn.'
  const template = cleanDesignTemplate(templateRecord.value.data)
  return { record: record.value, template, templateRecord: templateRecord.value, design: cleanDesign(record.value.data, template) }
}

/** Every file of the print pack: an SVG and a PNG per view, the shopper's files, the fonts, a note. */
async function buildPack(storage: PluginStorage, loaded: LoadedDesign, orderLabel: string): Promise<ZipEntry[]> {
  const { record, template, templateRecord, design } = loaded
  const encoder = new TextEncoder()
  const entries: ZipEntry[] = []
  const assets: Record<string, PrintAsset> = {}
  const studioFiles: Record<string, StudioFile> = {}
  for (const file of record.files) {
    const blob = await storage.readFile(record.id, file.id)
    if (!blob) continue
    assets[file.id] = await asAsset(blob)
    studioFiles[file.id] = { id: file.id, recordId: record.id, name: file.name, contentType: file.contentType, url: URL.createObjectURL(blob) }
    if (file.name !== 'preview.png') entries.push({ name: `customer-files/${safeFileName(file.name.replace(/\.[^.]+$/, ''))}.${extension(file.contentType)}`, bytes: new Uint8Array(await blob.arrayBuffer()) })
  }
  try {
    for (const view of visibleViews(template, design.choices)) {
      const artworkFileId = viewArtworkFileId(view, design.choices)
      const artworkBlob = artworkFileId ? await storage.readFile(templateRecord.id, artworkFileId) : null
      const artwork = artworkBlob ? await asAsset(artworkBlob) : null
      const base = safeFileName(view.name)
      entries.push({ name: `print/${base}.svg`, bytes: encoder.encode(viewPrintSvg({ template, design, view, artwork, files: assets })) })
      const artworkUrl = artworkBlob ? URL.createObjectURL(artworkBlob) : null
      const zones = liveZones(template, design.choices).filter((zone) => zone.viewId === view.id)
      const png = await paintView({ template, view, zones, design, artworkUrl, files: studioFiles, pixels: 2400 })
      if (artworkUrl) URL.revokeObjectURL(artworkUrl)
      if (png) entries.push({ name: `preview/${base}.png`, bytes: new Uint8Array(await png.arrayBuffer()) })
    }
  } finally {
    for (const file of Object.values(studioFiles)) URL.revokeObjectURL(file.url)
  }
  const fonts = designFonts(template, design)
  // A Google font's files ride the pack; a font the shop uploaded to its own
  // theme does not, and the note says to use the shop's copy (AGL-4312).
  const included: string[] = []
  for (const family of fonts) {
    const files = await googleFontFiles(family)
    if (files.length) included.push(family)
    entries.push(...files)
  }
  const ownFonts = fonts.filter((family) => !included.includes(family))
  const note = [
    `${template.name} — ${orderLabel}`,
    '',
    ...designSummary(template, design),
    '',
    template.printColors
      ? `Colors are CMYK values, ${template.printColors.profile ? `by your profile, ${template.printColors.profile.name}` : 'by the standard coated-stock profile'}, or your own where your palette has them. The SVGs hold the screen color.`
      : '',
    'print/      one SVG per printed piece, at its real size in inches with bleed. Text is live text.',
    'preview/    a picture of each piece, as the customer saw it.',
    'customer-files/  the logos and pictures the customer sent, as sent.',
    included.length ? `fonts/      ${included.join(', ')}. Install them before opening the SVGs.` : '',
    ownFonts.length ? `Your own fonts: ${ownFonts.join(', ')}. Install your copy before opening the SVGs.` : '',
    design.logoRights ? 'The customer confirmed they may use the logos they sent.' : '',
  ].filter((line, index, all) => line || all[index - 1])
  entries.push({ name: 'README.txt', bytes: encoder.encode(note.join('\n') + '\n') })
  return entries
}

/** Makes the print pack and hands it to the browser; what went wrong, in words, when it cannot. */
export async function downloadPack(storage: PluginStorage, loaded: LoadedDesign, label: string): Promise<string | null> {
  try {
    const zip = zipStored(await buildPack(storage, loaded, label))
    const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${safeFileName(`${label} ${loaded.template.name}`)}.zip`
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    return null
  } catch {
    return 'The print pack could not be made. Try again.'
  }
}
