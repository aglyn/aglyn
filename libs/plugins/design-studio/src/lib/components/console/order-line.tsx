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

import { pluginStorageFor, type PluginRecordView, type PluginStorage } from '@aglyn/aglyn'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { useMemo, useState } from 'react'
import { STORAGE_PLUGIN_ID } from '../../constants/bundle-common'
import { cleanDesign, designSummary, liveZones, type DesignData } from '../../model/design'
import { designFonts, safeFileName, viewPrintSvg, type PrintAsset } from '../../model/print-file'
import { cleanDesignTemplate, viewArtworkFileId, visibleViews, type DesignTemplateData } from '../../model/template'
import { zipStored, type ZipEntry } from '../../model/zip'
import { paintView } from '../preview'
import type { StudioFile } from '../studio-context'

interface OrderLineProps {
  hostId: string
  line: {
    name: string
    lineItemId: number
    extensions?: ReadonlyArray<{ pluginId: string; ref: string; title: string; previewUrl: string | null }>
  }
  order: { id?: string; number?: string | number }
}

interface Loaded {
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

async function loadDesign(storage: PluginStorage, ref: string): Promise<Loaded | string> {
  const record = await storage.get(ref)
  if ('error' in record) return record.error
  const templateId = String(record.value.data['templateId'] ?? '')
  const templateRecord = await storage.get(templateId)
  if ('error' in templateRecord) return 'The template this design was made on is gone, so it can’t be drawn.'
  const template = cleanDesignTemplate(templateRecord.value.data)
  return { record: record.value, template, templateRecord: templateRecord.value, design: cleanDesign(record.value.data, template) }
}

/** Every file of the print pack: an SVG and a PNG per view, the shopper's files, the fonts, a note. */
async function buildPack(storage: PluginStorage, loaded: Loaded, orderLabel: string): Promise<ZipEntry[]> {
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

/**
 * Under an order line that carries a design (AGL-4288): see it as the
 * customer made it, and download the print pack for the shop.
 */
export function DesignOrderLine(props: OrderLineProps) {
  const { hostId, line, order } = props
  const designs = useMemo(() => (line.extensions ?? []).filter((entry) => entry.pluginId === STORAGE_PLUGIN_ID), [line.extensions])
  const storage = useMemo(() => (hostId ? pluginStorageFor(hostId, STORAGE_PLUGIN_ID) : null), [hostId])
  const [open, setOpen] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!designs.length || !storage) return null
  const orderLabel = `Order ${order.number ?? order.id ?? ''}, ${line.name}`.trim()

  const view = async (ref: string) => {
    setBusy(`view:${ref}`)
    setError(null)
    const loaded = await loadDesign(storage, ref)
    setBusy(null)
    if (typeof loaded === 'string') setError(loaded)
    else setOpen(loaded)
  }

  const download = async (ref: string) => {
    setBusy(`pack:${ref}`)
    setError(null)
    try {
      const loaded = await loadDesign(storage, ref)
      if (typeof loaded === 'string') return setError(loaded)
      const zip = zipStored(await buildPack(storage, loaded, orderLabel))
      const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `${safeFileName(`${orderLabel} ${loaded.template.name}`)}.zip`
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch {
      setError('The print pack could not be made. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Box sx={{ pl: 2, pt: 0.5 }}>
      {designs.map((entry) => (
        <Stack key={entry.ref} direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
          <Button size="small" variant="outlined" disabled={!!busy} onClick={() => void view(entry.ref)}>
            {busy === `view:${entry.ref}` ? 'Opening…' : 'Open design'}
          </Button>
          <Button size="small" variant="contained" disabled={!!busy} onClick={() => void download(entry.ref)}>
            {busy === `pack:${entry.ref}` ? 'Making the print pack…' : 'Download print pack'}
          </Button>
        </Stack>
      ))}
      {error && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {error}
        </Alert>
      )}
      <Dialog open={!!open} onClose={() => setOpen(null)} maxWidth="md" fullWidth>
        <DialogTitle>{open?.template.name ?? 'Design'}</DialogTitle>
        <DialogContent>
          {open && (
            <Stack spacing={2}>
              {open.record.files
                .filter((file) => file.name === 'preview.png')
                .slice(-1)
                .map((file) => (
                  <Box key={file.id} component="img" src={storage.fileUrl(open.record.id, file.id)} alt={`${open.template.name} as the customer designed it`} sx={{ width: '100%', maxHeight: 480, objectFit: 'contain', bgcolor: 'action.hover', borderRadius: 1 }} />
                ))}
              <Box>
                {designSummary(open.template, open.design).map((text) => (
                  <Typography key={text} variant="body2">
                    {text}
                  </Typography>
                ))}
              </Box>
              <Typography variant="caption" color="text.secondary">
                {open.design.logoRights ? 'The customer confirmed they may use the logos they sent.' : 'No logo rights confirmation on this design.'}
              </Typography>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(null)}>Close</Button>
          {open && (
            <Button variant="contained" disabled={!!busy} onClick={() => void download(open.record.id)}>
              Download print pack
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </Box>
  )
}
