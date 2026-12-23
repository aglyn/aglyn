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

import type { PluginRecordView } from '@aglyn/aglyn'
import Box from '@mui/material/Box'
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DESIGNS_COLLECTION, STORAGE_PLUGIN_ID, TEMPLATES_COLLECTION } from '../constants/bundle-common'
import { artworkWarning, svgArtworkReport } from '../model/artwork'
import { cleanDesign, designFileIds, designProblems, designSummary, liveZones, zoneLettering, zoneValue, type DesignData, type DesignZoneValue } from '../model/design'
import { designLayouts } from '../model/print-file'
import { loadFonts, measureLetters } from './measure'
import { cleanDesignTemplate, templateForProduct, visibleViews, type DesignTemplateData } from '../model/template'
import {
  storefrontProductService,
  studioCommandHandlers,
  studioStorage,
  useCommandRef,
  StudioContext,
  type StudioFile,
  type StudioProduct,
  type StudioState,
  type StudioStatus,
} from './studio-context'

export interface DesignStudioProps {
  /** A template to use instead of the one made for the product. */
  templateId?: string
  children?: ReactNode
  [key: string]: any // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** The product's choices as a template reads them: variant options, then add-ons. */
export const productChoices = (product: StudioProduct | null): Record<string, string | string[]> => ({
  ...(product?.options ?? {}),
  ...(product?.addOns ?? {}),
})

const emptyDesign = (templateId: string, product: StudioProduct | null): DesignData => ({
  templateId,
  productId: product?.productId ?? '',
  choices: productChoices(product),
  values: {},
  logoRights: false,
})

/** How many changes Undo remembers. */
const UNDO_LIMIT = 50
/** A pause in typing longer than this starts a new change to undo. */
const UNDO_PAUSE_MS = 1000

/** Reads a picture's pixel size in the browser; null when it cannot. */
async function imagePixels(file: Blob): Promise<{ width: number; height: number } | null> {
  if (typeof createImageBitmap !== 'function') return null
  try {
    const bitmap = await createImageBitmap(file)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close?.()
    return size
  } catch {
    return null
  }
}

/**
 * The Design Studio container (AGL-4288): placed inside a Product element,
 * it finds the template made for that product, holds the shopper's design,
 * and puts it on the line Add to cart and Buy now send. Everything a shopper
 * sees is the elements placed inside it.
 */
export const DesignStudio = forwardRef<HTMLDivElement, DesignStudioProps>((props, ref) => {
  const { templateId: pinnedTemplateId, children, ...rest } = props
  const service = useMemo(() => storefrontProductService(), [])
  // The service's hooks are called on every render, the same ones each time.
  const product = service ? service.useProduct() : null
  const sample = !product?.hostId
  const siteId = product?.hostId || product?.dataHostId || ''
  const storage = useMemo(() => studioStorage(siteId), [siteId])

  const [status, setStatus] = useState<StudioStatus>('loading')
  const [message, setMessage] = useState<string | undefined>()
  const [templateRecord, setTemplateRecord] = useState<PluginRecordView | null>(null)
  const template: DesignTemplateData | null = useMemo(
    () => (templateRecord ? cleanDesignTemplate(templateRecord.data) : null),
    [templateRecord],
  )
  const [design, setDesign] = useState<DesignData | null>(null)
  const [files, setFiles] = useState<Record<string, StudioFile>>({})
  const [recordId, setRecordId] = useState<string | null>(null)
  const [viewId, setViewId] = useState<string | null>(null)
  const [showingAll, setShowingAll] = useState(true)
  const pickView = useCallback((id: string) => {
    setViewId(id)
    setShowingAll(false)
  }, [])
  const showAll = useCallback(() => setShowingAll(true), [])
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const snapshot = useRef<(() => Promise<Blob | null>) | null>(null)

  // Undo (AGL-4310): the designs before each change, newest last. Typing in
  // one field counts as one change until the shopper pauses or moves on.
  const past = useRef<DesignData[]>([])
  const lastChange = useRef<{ key: string; at: number } | null>(null)
  const [pastCount, setPastCount] = useState(0)
  const change = useCallback((update: (current: DesignData) => DesignData, key?: string) => {
    setDesign((current) => {
      if (!current) return current
      const next = update(current)
      if (next === current) return current
      const now = Date.now()
      const typing = !!key && lastChange.current?.key === key && now - lastChange.current.at < UNDO_PAUSE_MS
      lastChange.current = key ? { key, at: now } : null
      if (!typing) {
        past.current = [...past.current, current].slice(-UNDO_LIMIT)
        setPastCount(past.current.length)
      }
      return next
    })
  }, [])
  const forgetHistory = useCallback(() => {
    past.current = []
    lastChange.current = null
    setPastCount(0)
  }, [])

  // The template: the one pinned, else the first published one made for the product.
  useEffect(() => {
    if (!storage) {
      setStatus(product || !service ? 'no-product' : 'loading')
      return undefined
    }
    let live = true
    setStatus('loading')
    void storage.list(TEMPLATES_COLLECTION).then((answer) => {
      if (!live) return
      if ('error' in answer) {
        setStatus('failed')
        setMessage(answer.error)
        return
      }
      const records = answer.value.map((record) => ({ ...record, data: cleanDesignTemplate(record.data) }))
      const found = pinnedTemplateId
        ? records.find((record) => record.id === pinnedTemplateId) ?? null
        : product?.productId
          ? templateForProduct(records, product.productId)
          : records[0] ?? null
      const raw = found ? answer.value.find((record) => record.id === found.id) ?? null : null
      setTemplateRecord(raw)
      setStatus(raw ? 'ready' : 'no-template')
    })
    return () => {
      live = false
    }
  }, [storage, pinnedTemplateId, product?.productId, product, service])

  // A fresh design for the template, keeping what the shopper typed when the template stays.
  useEffect(() => {
    if (!templateRecord) return
    setDesign((current) => {
      if (current && current.templateId === templateRecord.id) return current
      forgetHistory()
      return emptyDesign(templateRecord.id, product)
    })
  }, [templateRecord, product, forgetHistory])

  // The product's choices decide which pieces show.
  const choicesKey = JSON.stringify(productChoices(product))
  useEffect(() => {
    setDesign((current) =>
      current ? { ...current, choices: JSON.parse(choicesKey), productId: product?.productId ?? current.productId } : current,
    )
  }, [choicesKey, product?.productId])

  const views = useMemo(() => (template && design ? visibleViews(template, design.choices) : []), [template, design])
  const view = views.find((entry) => entry.id === viewId) ?? views[0] ?? null
  const problems = useMemo(() => (template && design ? designProblems(template, design) : []), [template, design])

  const setZoneValue = useCallback(
    (zoneId: string, value: DesignZoneValue) => {
      // Only text is typed a letter at a time; a color or font pick is its own change.
      const typed = Object.keys(value).length === 1 && 'text' in value
      change((current) => ({ ...current, values: { ...current.values, [zoneId]: { ...current.values[zoneId], ...value } } }), typed ? `text:${zoneId}` : undefined)
    },
    [change],
  )
  const setLogoRights = useCallback((confirmed: boolean) => {
    change((current) => ({ ...current, logoRights: confirmed }))
  }, [change])
  const setTitle = useCallback((title: string) => {
    change((current) => ({ ...current, title }), 'title')
  }, [change])
  const undo = useCallback(() => {
    const previous = past.current[past.current.length - 1]
    if (!previous) return
    past.current = past.current.slice(0, -1)
    lastChange.current = null
    setPastCount(past.current.length)
    // The product's choices stay as picked now: they are the store's, not the design's.
    setDesign((current) => (current ? { ...previous, choices: current.choices, productId: current.productId } : previous))
  }, [])

  /**
   * The record whose files the design's file ids name: the design record, or
   * the one it was copied from (an order holds it, or it was opened from My
   * designs after an order took it).
   */
  const [filesRecordId, setFilesRecordId] = useState<string | null>(null)

  /** The design record: made on first need, copied when an order already holds it. */
  const ensureRecord = useCallback(async (): Promise<{ id: string; design: DesignData } | { error: string }> => {
    if (!storage || !design || !template) return { error: 'This design can’t be saved here.' }
    let clean = cleanDesign(design, template)
    if (recordId) {
      const answer = await storage.update(recordId, { data: clean as unknown as Record<string, unknown> })
      if (!('error' in answer)) return { id: recordId, design: clean }
      if (answer.code !== 'locked') return { error: answer.error }
    }
    const made = await storage.create({ collection: DESIGNS_COLLECTION, data: clean as unknown as Record<string, unknown> })
    if ('error' in made) return { error: made.error }
    const from = filesRecordId ?? recordId
    if (from && from !== made.value.id) {
      // A copy holds its own files: each one the design uses is sent again.
      const moved: Record<string, string> = {}
      for (const fileId of designFileIds(clean)) {
        try {
          const response = await fetch(storage.fileUrl(from, fileId))
          if (!response.ok) continue
          const known = files[fileId]
          const blob = Object.assign(await response.blob(), { name: known?.name ?? 'file' })
          const sent = await storage.upload(made.value.id, blob)
          if (sent.ok) moved[fileId] = sent.file.id
        } catch {
          // A file that could not be carried over is left off the copy.
        }
      }
      clean = {
        ...clean,
        values: Object.fromEntries(
          Object.entries(clean.values).map(([zoneId, value]) => [
            zoneId,
            value.fileIds ? { ...value, fileIds: value.fileIds.map((id) => moved[id]).filter((id): id is string => !!id) } : value,
          ]),
        ),
      }
      setFiles((current) =>
        Object.fromEntries(
          Object.entries(current).flatMap(([id, file]) =>
            moved[id] ? [[moved[id], { ...file, id: moved[id], url: storage.fileUrl(made.value.id, moved[id]) }]] : [],
          ),
        ),
      )
      setDesign(clean)
      await storage.update(made.value.id, { data: clean as unknown as Record<string, unknown> })
    }
    setRecordId(made.value.id)
    setFilesRecordId(made.value.id)
    return { id: made.value.id, design: clean }
  }, [storage, design, template, recordId, filesRecordId, files])

  const upload = useCallback(
    async (zoneId: string, file: File): Promise<string | null> => {
      if (sample) return 'Files are added on your live site, not in the editor.'
      const zone = template?.zones.find((entry) => entry.id === zoneId)
      if (!storage || !zone || !view) return 'This can’t take a file right now.'
      if (zone.svgOnly && file.type !== 'image/svg+xml' && !/\.svg$/i.test(file.name)) return 'This spot takes SVG files only. Ask your designer for an SVG of the logo.'
      const record = await ensureRecord()
      if ('error' in record) return record.error
      const sent = await storage.upload(record.id, file)
      if ('error' in sent) return sent.error
      const owner = template?.views.find((entry) => entry.id === zone.viewId) ?? view
      const inches = { width: zone.width * owner.widthIn, height: zone.height * owner.heightIn }
      const warning =
        file.type === 'image/svg+xml'
          ? artworkWarning({ contentType: file.type, svgReport: svgArtworkReport(await file.text()) }, inches)
          : artworkWarning({ contentType: file.type, pixels: (await imagePixels(file)) ?? undefined }, inches)
      setFiles((current) => ({
        ...current,
        [sent.file.id]: {
          id: sent.file.id,
          name: sent.file.name,
          contentType: sent.file.contentType,
          url: storage.fileUrl(record.id, sent.file.id),
          ...(warning ? { warning } : {}),
        },
      }))
      change((current) => {
        const max = zone.kind === 'logo' ? zone.maxLogos ?? 1 : 1
        const existing = zone.kind === 'logo' ? current.values[zoneId]?.fileIds ?? [] : []
        return { ...current, values: { ...current.values, [zoneId]: { fileIds: [...existing, sent.file.id].slice(-max) } } }
      })
      return null
    },
    [sample, template, storage, view, ensureRecord, change],
  )

  const removeFile = useCallback((zoneId: string, fileId: string) => {
    change((current) => ({
      ...current,
      values: {
        ...current.values,
        [zoneId]: { fileIds: (current.values[zoneId]?.fileIds ?? []).filter((id) => id !== fileId) },
      },
    }))
  }, [change])

  /** Saves the design, its line and, when the preview can draw one, a fresh picture of it. */
  const persist = useCallback(
    async (): Promise<{ id: string } | { error: string }> => {
      if (!storage || !design || !template || !templateRecord) return { error: 'This design can’t be saved here.' }
      const record = await ensureRecord()
      if ('error' in record) return record
      let previewFileId: string | undefined
      const picture = snapshot.current ? await snapshot.current().catch(() => null) : null
      if (picture) {
        const sent = await storage.upload(record.id, Object.assign(picture, { name: 'preview.png' }) as Blob & { name: string })
        if (sent.ok) previewFileId = sent.file.id
      }
      // How the words sit with the fonts loaded here, so the print file prints them the same way (AGL-4333).
      await loadFonts(liveZones(template, record.design.choices).map((zone) => zoneLettering(zone, zoneValue(record.design, zone)).font))
      const layouts = designLayouts(template, record.design, measureLetters)
      const clean: DesignData = { ...record.design }
      delete clean.layouts
      if (Object.keys(layouts).length) clean.layouts = layouts
      const answer = await storage.update(record.id, {
        data: clean as unknown as Record<string, unknown>,
        line: {
          title: clean.title || template.name || 'Custom design',
          summary: designSummary(template, clean),
          ...(product?.productId ? { productId: product.productId } : {}),
          ...(previewFileId ? { previewFileId } : {}),
        },
      })
      if ('error' in answer) return { error: answer.error }
      // A preview from before this one is not the design any more.
      const keep = new Set([...designFileIds(clean), ...(previewFileId ? [previewFileId] : [])])
      for (const file of answer.value.files) {
        if (!keep.has(file.id)) void storage.removeFile(record.id, file.id)
      }
      return { id: record.id }
    },
    [storage, design, template, templateRecord, ensureRecord, product?.productId],
  )

  const save = useCallback(async (): Promise<string | null> => {
    if (sample) return 'Designs are saved on your live site, not in the editor.'
    setSaving(true)
    try {
      const saved = await persist()
      if ('error' in saved) return saved.error
      setSavedAt(Date.now())
      return null
    } finally {
      setSaving(false)
    }
  }, [sample, persist])

  const open = useCallback(
    (record: PluginRecordView) => {
      if (!template || !storage) return
      const next = cleanDesign(record.data, template)
      setRecordId(record.locked ? null : record.id)
      setFilesRecordId(record.id)
      change(() => ({ ...next, choices: product ? productChoices(product) : next.choices }))
      setFiles(
        Object.fromEntries(
          record.files.map((file) => [
            file.id,
            { id: file.id, name: file.name, contentType: file.contentType, url: storage.fileUrl(record.id, file.id) },
          ]),
        ),
      )
    },
    [template, storage, product, change],
  )

  /**
   * Start over (AGL-4310): the design as the template starts it, the first
   * side in front. A saved design stays in My designs; the next save makes a
   * new one. Undo brings back what was cleared.
   */
  const startOver = useCallback(() => {
    if (!templateRecord) return
    change((current) => {
      const fresh = emptyDesign(templateRecord.id, product)
      return { ...fresh, choices: current.choices }
    })
    setRecordId(null)
    setViewId(null)
    setShowingAll(true)
    setSavedAt(null)
  }, [templateRecord, product, change])
  const started = !!design && (Object.keys(design.values).length > 0 || design.logoRights || !!design.title)

  // The line: when the shopper adds to cart, the design is saved and named on it.
  const prepare = useCallback(async () => {
    if (!design || !template) return null
    const blocking = designProblems(template, design)
    if (blocking.length) throw new Error(blocking[0])
    const saved = await persist()
    if ('error' in saved) throw new Error(saved.error)
    return { pluginId: STORAGE_PLUGIN_ID, ref: saved.id }
  }, [design, template, persist])
  const source = useMemo(
    () => (status === 'ready' && !sample ? { pluginId: STORAGE_PLUGIN_ID, prepare } : null),
    [status, sample, prepare],
  )
  if (service) service.useLineExtensionSource(source)

  const registerSnapshot = useCallback((next: () => Promise<Blob | null>) => {
    snapshot.current = next
    // Only the preview that registered last clears it: two previews on one
    // page (a side pinned in each) never unset each other.
    return () => {
      if (snapshot.current === next) snapshot.current = null
    }
  }, [])

  const state: StudioState = {
    status,
    message,
    sample,
    storage,
    product,
    templateRecord,
    template,
    views,
    view,
    setView: pickView,
    showingAll,
    showAll,
    design,
    setZoneValue,
    setLogoRights,
    setTitle,
    files,
    upload,
    removeFile,
    problems,
    save,
    saving,
    savedAt,
    recordId,
    open,
    registerSnapshot,
    canUndo: pastCount > 0,
    undo,
    started,
    startOver,
  }

  const rootRef = useCommandRef(ref, studioCommandHandlers(state))

  return (
    <StudioContext.Provider value={state}>
      <Box ref={rootRef} {...rest}>
        {children}
      </Box>
    </StudioContext.Provider>
  )
})
DesignStudio.displayName = 'AglynDesignStudio'

