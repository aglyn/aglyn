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
import Box from '@mui/material/Box'
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DESIGNS_COLLECTION, DRAFTS_COLLECTION, STORAGE_PLUGIN_ID, TEMPLATES_COLLECTION } from '../constants/bundle-common'
import { artworkWarning, svgArtworkReport } from '../model/artwork'
import {
  cleanDesign,
  designFileIds,
  designKey,
  designName,
  designProblems,
  designSummary,
  differsFrom,
  liveZones,
  zoneLettering,
  zoneValue,
  type DesignData,
  type DesignZoneValue,
} from '../model/design'
import { designLayouts } from '../model/print-file'
import { loadFonts, measureLetters } from './measure'
import { designOrigin, forgetLinkedDesign, isCarted, linkedDesign, nameDesign, removeDesign } from './saved-designs'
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
  /**
   * Keeps the design as the shopper works, one unfinished design for each
   * product, and puts it back when they return (AGL-4346).
   */
  autoSave?: boolean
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
/** How long the shopper pauses before the unfinished design is kept. */
const AUTO_SAVE_PAUSE_MS = 2000

const CANNOT_SAVE = 'This design can’t be saved here.'
const COPY_FAILED = 'A file on this design could not be copied. Check your connection and try again.'

const isStarted = (design: DesignData | null): boolean =>
  !!design && (Object.keys(design.values).length > 0 || design.logoRights || !!design.title)

/**
 * A design record's data: the design, and the page and product it was made
 * on (AGL-4348). `inCart` says a cart was given it, so it stays as it is
 * (AGL-4344).
 */
const recordData = (design: DesignData, inCart: boolean, product: StudioProduct | null): Record<string, unknown> => ({
  ...design,
  ...designOrigin(product?.productName),
  ...(inCart ? { inCart: true } : {}),
})

/** The unfinished design as it is kept: the design, the record it came from and where its files are. */
interface DesignDraft {
  design: DesignData
  recordId: string | null
  carted: string | null
  files: StudioFile[]
}

function readDraft(data: Record<string, unknown>, template: DesignTemplateData): DesignDraft {
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
  const files = (Array.isArray(data['files']) ? data['files'] : []).flatMap((entry): StudioFile[] => {
    const raw = (entry ?? {}) as Record<string, unknown>
    const id = text(raw['id'])
    const recordId = text(raw['recordId'])
    const warning = text(raw['warning'])
    return id && recordId
      ? [{ id, recordId, name: text(raw['name']) ?? 'File', contentType: text(raw['contentType']) ?? '', url: '', ...(warning ? { warning } : {}) }]
      : []
  })
  return { design: cleanDesign(data['design'], template), recordId: text(data['recordId']), carted: text(data['carted']), files }
}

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
  const { templateId: pinnedTemplateId, autoSave = false, children, ...rest } = props
  const service = useMemo(() => storefrontProductService(), [])
  // The service's hooks are called on every render, the same ones each time.
  const product = service ? service.useProduct() : null
  const sample = !product?.hostId
  const siteId = product?.hostId || product?.dataHostId || ''
  const storage = useMemo(() => studioStorage(siteId), [siteId])

  const [status, setStatus] = useState<StudioStatus>('loading')
  const [message, setMessage] = useState<string | undefined>()
  const [templateRecord, setTemplateRecord] = useState<PluginRecordView | null>(null)
  /** The product the template was looked up for: until it is the one in front, no kept design is read against it (AGL-4348). */
  const [templateFor, setTemplateFor] = useState<string | undefined>()
  const template: DesignTemplateData | null = useMemo(
    () => (templateRecord ? cleanDesignTemplate(templateRecord.data) : null),
    [templateRecord],
  )
  const [design, setDesign] = useState<DesignData | null>(null)
  // The design as it is now, for work that runs after the render that asked
  // for it: a save waiting its turn saves what the shopper sees by then.
  const designNow = useRef<DesignData | null>(null)
  const put = useCallback((next: DesignData | null) => {
    designNow.current = next
    setDesign(next)
  }, [])
  const [files, setFiles] = useState<Record<string, StudioFile>>({})
  const filesNow = useRef<Record<string, StudioFile>>({})
  const putFiles = useCallback((next: Record<string, StudioFile>) => {
    filesNow.current = next
    setFiles(next)
  }, [])
  const [recordId, setRecordId] = useState<string | null>(null)
  /**
   * The design record in hand, and what it held when it went in the cart
   * (AGL-4344). The cart and the order read the record, so from then on it
   * stays that design: a change is saved as a new one.
   */
  const record = useRef<{ id: string | null; carted: string | null }>({ id: null, carted: null })
  const putRecord = useCallback((id: string | null, carted: string | null) => {
    record.current = { id, carted }
    setRecordId(id)
  }, [])
  /**
   * The design in hand as it is saved in My designs, to say when the page has
   * moved on from it (AGL-4351). Null for one never saved: a record made only
   * to hold a file is not a saved design.
   */
  const [savedDesign, setSavedDesign] = useState<DesignData | null>(null)
  const [viewId, setViewId] = useState<string | null>(null)
  const [showingAll, setShowingAll] = useState(true)
  const pickView = useCallback((id: string) => {
    setViewId(id)
    setShowingAll(false)
  }, [])
  const showAll = useCallback(() => setShowingAll(true), [])
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [designsVersion, setDesignsVersion] = useState(0)
  const designsChanged = useCallback(() => setDesignsVersion((version) => version + 1), [])
  const snapshot = useRef<(() => Promise<Blob | null>) | null>(null)

  // Changes the shopper makes, counted: the store stops saying "Added" once
  // what is on the page is not what was added (AGL-4344).
  const [changes, setChanges] = useState(0)
  const changed = useCallback(() => {
    setChanges((count) => count + 1)
    setSavedAt(null)
  }, [])

  // Undo (AGL-4310): the designs before each change, newest last. Typing in
  // one field counts as one change until the shopper pauses or moves on.
  const past = useRef<DesignData[]>([])
  const lastChange = useRef<{ key: string; at: number } | null>(null)
  const [pastCount, setPastCount] = useState(0)
  const change = useCallback(
    (update: (current: DesignData) => DesignData, key?: string) => {
      const current = designNow.current
      if (!current) return
      const next = update(current)
      if (next === current) return
      const now = Date.now()
      const typing = !!key && lastChange.current?.key === key && now - lastChange.current.at < UNDO_PAUSE_MS
      lastChange.current = key ? { key, at: now } : null
      if (!typing) {
        past.current = [...past.current, current].slice(-UNDO_LIMIT)
        setPastCount(past.current.length)
      }
      put(next)
      changed()
    },
    [put, changed],
  )
  const forgetHistory = useCallback(() => {
    past.current = []
    lastChange.current = null
    setPastCount(0)
  }, [])

  // The template: the one pinned, else the first published one made for the product.
  const productId = product?.productId
  const hasProduct = !!product
  useEffect(() => {
    if (!storage) {
      setStatus(hasProduct || !service ? 'no-product' : 'loading')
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
      const records = answer.value.map((entry) => ({ ...entry, data: cleanDesignTemplate(entry.data) }))
      const found = pinnedTemplateId
        ? records.find((entry) => entry.id === pinnedTemplateId) ?? null
        : productId
          ? templateForProduct(records, productId)
          : records[0] ?? null
      const raw = found ? answer.value.find((entry) => entry.id === found.id) ?? null : null
      setTemplateRecord(raw)
      setTemplateFor(productId)
      setStatus(raw ? 'ready' : 'no-template')
    })
    return () => {
      live = false
    }
  }, [storage, pinnedTemplateId, productId, hasProduct, service])

  const latest = useRef({ product, template, templateRecord, storage })
  latest.current = { product, template, templateRecord, storage }

  // A fresh design for the template, keeping what the shopper typed when the template stays.
  useEffect(() => {
    if (!templateRecord || designNow.current?.templateId === templateRecord.id) return
    forgetHistory()
    put(emptyDesign(templateRecord.id, latest.current.product))
  }, [templateRecord, forgetHistory, put])

  // The product's choices decide which pieces show.
  const choicesKey = JSON.stringify(productChoices(product))
  useEffect(() => {
    const current = designNow.current
    if (current) put({ ...current, choices: JSON.parse(choicesKey), productId: productId ?? current.productId })
  }, [choicesKey, productId, templateRecord, put])

  const views = useMemo(() => (template && design ? visibleViews(template, design.choices) : []), [template, design])
  const view = views.find((entry) => entry.id === viewId) ?? views[0] ?? null
  const problems = useMemo(() => (template && design ? designProblems(template, design) : []), [template, design])

  const setZoneValue = useCallback(
    (zoneId: string, value: DesignZoneValue, options?: { dragging?: boolean }) => {
      // Only text is typed a letter at a time, and only a color picker is
      // dragged; a swatch or a font pick is its own change.
      const typed = Object.keys(value).length === 1 && 'text' in value
      change(
        (current) => ({ ...current, values: { ...current.values, [zoneId]: { ...current.values[zoneId], ...value } } }),
        typed ? `text:${zoneId}` : options?.dragging ? `${Object.keys(value)[0]}:${zoneId}` : undefined,
      )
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
    const current = designNow.current
    put(current ? { ...previous, choices: current.choices, productId: current.productId } : previous)
    changed()
  }, [put, changed])

  /*------------------------------------------
   * Saving. One thing at a time, in the order asked: an upload, a save and
   * an auto-save each finish before the next begins, so two of them never
   * make two records of one design.
   *-----------------------------------------*/
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const inTurn = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(task)
    queue.current = run.catch(() => undefined)
    return run
  }, [])

  /**
   * Gives a record its own copy of every file the design uses that another
   * record holds: the one it was copied from, or one an order has now.
   */
  const adoptFiles = useCallback(async (storageNow: PluginStorage, targetId: string): Promise<{ moved: boolean } | { error: string }> => {
    const renamed: Record<string, string | null> = {}
    for (const fileId of designFileIds(designNow.current ?? emptyDesign('', null))) {
      const known = filesNow.current[fileId]
      if (!known || known.recordId === targetId) continue
      try {
        const response = await fetch(known.url)
        if (response.status === 404 || response.status === 410) {
          renamed[fileId] = null
          continue
        }
        if (!response.ok) return { error: COPY_FAILED }
        const sent = await storageNow.upload(targetId, Object.assign(await response.blob(), { name: known.name }))
        if ('error' in sent) return { error: sent.error }
        renamed[fileId] = sent.file.id
        putFiles({
          ...filesNow.current,
          [sent.file.id]: { ...known, id: sent.file.id, recordId: targetId, url: storageNow.fileUrl(targetId, sent.file.id) },
        })
      } catch {
        return { error: COPY_FAILED }
      }
    }
    if (!Object.keys(renamed).length) return { moved: false }
    const rename = (entry: DesignData): DesignData => ({
      ...entry,
      values: Object.fromEntries(
        Object.entries(entry.values).map(([zoneId, value]) => [
          zoneId,
          value.fileIds
            ? { ...value, fileIds: value.fileIds.map((id) => (id in renamed ? renamed[id] : id)).filter((id): id is string => !!id) }
            : value,
        ]),
      ),
    })
    if (designNow.current) put(rename(designNow.current))
    past.current = past.current.map(rename)
    const gone = Object.entries(renamed).find(([, to]) => to === null)
    if (gone) return { error: `${filesNow.current[gone[0]]?.name ?? 'A file'} is no longer here, so it was taken off the design. Add it again.` }
    return { moved: true }
  }, [put, putFiles])

  /**
   * The design record: made on first need, and made anew when the one in
   * hand is in the cart as another design, on an order, or gone.
   */
  const ensureRecord = useCallback(async (toHoldFile = false): Promise<{ id: string; design: DesignData } | { error: string }> => {
    const { storage: storageNow, template: templateNow, product: productNow } = latest.current
    const clean = () => cleanDesign(designNow.current, templateNow as DesignTemplateData)
    if (!storageNow || !templateNow || !designNow.current) return { error: CANNOT_SAVE }
    const inHand = record.current
    let id = inHand.id && (inHand.carted === null || inHand.carted === designKey(clean())) ? inHand.id : null
    if (id && toHoldFile) {
      // The record only takes the file: what is saved in it stays as it is
      // until the shopper saves (AGL-4351).
      const held = await storageNow.get(id)
      if (!('error' in held) && !held.value.locked) return { id, design: clean() }
      if ('error' in held && held.code !== 'missing') return { error: held.error }
      id = null
    }
    if (id) {
      const answer = await storageNow.update(id, { data: recordData(clean(), inHand.carted !== null, productNow) })
      if ('error' in answer) {
        if (answer.code !== 'locked' && answer.code !== 'missing') return { error: answer.error }
        id = null
      }
    }
    if (!id) {
      const made = await storageNow.create({ collection: DESIGNS_COLLECTION, data: recordData(clean(), false, productNow) })
      if ('error' in made) return { error: made.error }
      id = made.value.id
      putRecord(id, null)
      setSavedDesign(null)
    }
    const adopted = await adoptFiles(storageNow, id)
    if ('error' in adopted) return adopted
    if (adopted.moved) {
      const answer = await storageNow.update(id, { data: recordData(clean(), record.current.carted !== null, productNow) })
      if ('error' in answer) return { error: answer.error }
    }
    return { id, design: clean() }
  }, [adoptFiles, putRecord])

  const upload = useCallback(
    (zoneId: string, file: File): Promise<string | null> => {
      if (sample) return Promise.resolve('Files are added on your live site, not in the editor.')
      const zone = template?.zones.find((entry) => entry.id === zoneId)
      if (!storage || !zone || !view) return Promise.resolve('This can’t take a file right now.')
      if (zone.svgOnly && file.type !== 'image/svg+xml' && !/\.svg$/i.test(file.name)) {
        return Promise.resolve('This spot takes SVG files only. Ask your designer for an SVG of the logo.')
      }
      return inTurn(async () => {
        const held = await ensureRecord(true)
        if ('error' in held) return held.error
        const sent = await storage.upload(held.id, file)
        if ('error' in sent) return sent.error
        const owner = template?.views.find((entry) => entry.id === zone.viewId) ?? view
        const inches = { width: zone.width * owner.widthIn, height: zone.height * owner.heightIn }
        const warning =
          file.type === 'image/svg+xml'
            ? artworkWarning({ contentType: file.type, svgReport: svgArtworkReport(await file.text()) }, inches)
            : artworkWarning({ contentType: file.type, pixels: (await imagePixels(file)) ?? undefined }, inches)
        putFiles({
          ...filesNow.current,
          [sent.file.id]: {
            id: sent.file.id,
            recordId: held.id,
            name: sent.file.name,
            contentType: sent.file.contentType,
            url: storage.fileUrl(held.id, sent.file.id),
            ...(warning ? { warning } : {}),
          },
        })
        change((current) => {
          const max = zone.kind === 'logo' ? zone.maxLogos ?? 1 : 1
          const existing = zone.kind === 'logo' ? current.values[zoneId]?.fileIds ?? [] : []
          return { ...current, values: { ...current.values, [zoneId]: { fileIds: [...existing, sent.file.id].slice(-max) } } }
        })
        return null
      })
    },
    [sample, template, storage, view, inTurn, ensureRecord, putFiles, change],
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

  /*------------------------------------------
   * The unfinished design (AGL-4346): one for each product, kept as the
   * shopper works and put back when they return. It names the files rather
   * than holding them, so keeping it costs one small write.
   *-----------------------------------------*/
  const draftId = useRef<string | null>(null)
  /** What was last saved, kept or opened: nothing is kept again until it changes. */
  const keptKey = useRef<string | null>(null)
  const keepKey = (value: DesignData) => `${designKey(value)}${value.title ?? ''}`

  const forgetDraft = useCallback(async () => {
    const id = draftId.current
    draftId.current = null
    if (id) await latest.current.storage?.remove(id)
  }, [])

  const keepDraft = useCallback(async () => {
    const { storage: storageNow, template: templateNow } = latest.current
    if (!storageNow || !templateNow || !isStarted(designNow.current)) return
    const clean = cleanDesign(designNow.current, templateNow)
    const key = keepKey(clean)
    if (key === keptKey.current) return
    const data: DesignDraft = {
      design: clean,
      recordId: record.current.id,
      carted: record.current.carted,
      files: designFileIds(clean).flatMap((id) => (filesNow.current[id] ? [filesNow.current[id]] : [])),
    }
    const body = { ...data, templateId: clean.templateId, productId: clean.productId } as unknown as Record<string, unknown>
    if (draftId.current) {
      const answer = await storageNow.update(draftId.current, { data: body })
      if (!('error' in answer)) keptKey.current = key
      if (!('error' in answer) || answer.code !== 'missing') return
      draftId.current = null
    }
    const made = await storageNow.create({ collection: DRAFTS_COLLECTION, data: body })
    if ('error' in made) return
    draftId.current = made.value.id
    keptKey.current = key
  }, [])

  const started = isStarted(design)
  useEffect(() => {
    if (!autoSave || sample || status !== 'ready' || !started) return undefined
    const timer = setTimeout(() => void inTurn(keepDraft), AUTO_SAVE_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [autoSave, sample, status, started, design, inTurn, keepDraft])
  /**
   * Keeps the unfinished design now, before the page is left for the sign-in
   * page. A studio that keeps none as the shopper works keeps this one, once.
   */
  const keepNow = useCallback(async () => {
    if (!sample) await inTurn(keepDraft)
  }, [sample, inTurn, keepDraft])

  /** Saves the design, its line and, when the preview can draw one, a fresh picture of it. */
  const persist = useCallback(
    async (forCart: boolean): Promise<{ id: string } | { error: string }> => {
      const { storage: storageNow, template: templateNow, product: productNow } = latest.current
      if (!storageNow || !templateNow) return { error: CANNOT_SAVE }
      const held = await ensureRecord()
      if ('error' in held) return held
      let previewFileId: string | undefined
      const picture = snapshot.current ? await snapshot.current().catch(() => null) : null
      if (picture) {
        const sent = await storageNow.upload(held.id, Object.assign(picture, { name: 'preview.png' }) as Blob & { name: string })
        if (sent.ok) previewFileId = sent.file.id
      }
      // How the words sit with the fonts loaded here, so the print file prints them the same way (AGL-4333).
      await loadFonts(liveZones(templateNow, held.design.choices).map((zone) => zoneLettering(zone, zoneValue(held.design, zone)).font))
      const layouts = designLayouts(templateNow, held.design, measureLetters)
      const clean: DesignData = { ...held.design }
      delete clean.layouts
      if (Object.keys(layouts).length) clean.layouts = layouts
      const carted = forCart || record.current.carted !== null
      const answer = await storageNow.update(held.id, {
        data: recordData(clean, carted, productNow ?? null),
        line: {
          title: clean.title || designName(templateNow, clean),
          summary: designSummary(templateNow, clean),
          ...(productNow?.productId ? { productId: productNow.productId } : {}),
          ...(previewFileId ? { previewFileId } : {}),
        },
      })
      if ('error' in answer) return { error: answer.error }
      if (carted) putRecord(held.id, designKey(clean))
      // A preview from before this one is not the design any more. A file
      // Undo could still bring back stays.
      const undoable = [...past.current, ...(designNow.current ? [designNow.current] : [])].flatMap(designFileIds)
      const keep = new Set([...designFileIds(clean), ...undoable, ...(previewFileId ? [previewFileId] : [])])
      for (const file of answer.value.files) {
        if (!keep.has(file.id)) void storageNow.removeFile(held.id, file.id)
      }
      // It is a saved design now, so it is not the unfinished one.
      keptKey.current = keepKey(clean)
      setSavedDesign(clean)
      await forgetDraft()
      designsChanged()
      return { id: held.id }
    },
    [ensureRecord, putRecord, forgetDraft, designsChanged],
  )

  const save = useCallback(async (): Promise<string | null> => {
    if (sample) return 'Designs are saved on your live site, not in the editor.'
    setSaving(true)
    try {
      const saved = await inTurn(() => persist(false))
      if ('error' in saved) return saved.error
      setSavedAt(Date.now())
      return null
    } finally {
      setSaving(false)
    }
  }, [sample, inTurn, persist])

  /** Puts a kept design in the studio, with the product's choices it was made for. */
  const show = useCallback(
    (next: DesignData, held: StudioFile[]) => {
      const productNow = latest.current.product
      putFiles({ ...filesNow.current, ...Object.fromEntries(held.map((file) => [file.id, file])) })
      change(() => ({ ...next, choices: productNow ? productChoices(productNow) : next.choices, productId: productNow?.productId || next.productId }))
      productNow?.choose?.(next.choices)
    },
    [change, putFiles],
  )

  const open = useCallback(
    (chosen: PluginRecordView) => {
      if (!template || !storage) return
      const next = cleanDesign(chosen.data, template)
      putRecord(chosen.locked ? null : chosen.id, isCarted(chosen) ? designKey(next) : null)
      keptKey.current = keepKey(next)
      setSavedDesign(chosen.locked ? null : next)
      show(
        next,
        chosen.files.map((file) => ({
          id: file.id,
          recordId: chosen.id,
          name: file.name,
          contentType: file.contentType,
          url: storage.fileUrl(chosen.id, file.id),
        })),
      )
    },
    [template, storage, putRecord, show],
  )

  const rename = useCallback(
    (chosen: PluginRecordView, title: string): Promise<string | null> =>
      inTurn(async () => {
        if (!template || !storage) return CANNOT_SAVE
        const named = await nameDesign(storage, chosen, title, template)
        if ('error' in named) return named.error
        const words = named.title
        const current = designNow.current
        if (current && record.current.id === chosen.id) {
          const next = { ...current }
          delete next.title
          if (words) next.title = words
          const unchanged = keptKey.current === keepKey(cleanDesign(current, template))
          put(next)
          if (unchanged) keptKey.current = keepKey(cleanDesign(next, template))
          setSavedDesign((saved) => {
            if (!saved) return saved
            const renamed = { ...saved }
            delete renamed.title
            if (words) renamed.title = words
            return renamed
          })
        }
        designsChanged()
        return null
      }),
    [inTurn, template, storage, put, designsChanged],
  )

  /**
   * Takes a design off the shopper's list (AGL-4352). The one being edited
   * goes from the page too: its files went with it, so there is nothing Undo
   * could bring back whole.
   */
  const remove = useCallback(
    (chosen: PluginRecordView): Promise<string | null> =>
      inTurn(async () => {
        if (!templateRecord || !storage) return CANNOT_SAVE
        const gone = await removeDesign(storage, chosen)
        if ('error' in gone) return gone.error
        if (record.current.id === chosen.id) {
          await forgetDraft()
          forgetHistory()
          putRecord(null, null)
          setSavedDesign(null)
          keptKey.current = null
          put(emptyDesign(templateRecord.id, latest.current.product))
          changed()
        }
        designsChanged()
        return null
      }),
    [inTurn, templateRecord, storage, forgetDraft, forgetHistory, putRecord, put, changed, designsChanged],
  )

  /**
   * Start over (AGL-4310): the design as the template starts it, the first
   * side in front. A saved design stays in My designs; the next save makes a
   * new one. Undo brings back what was cleared.
   */
  const startOver = useCallback(() => {
    if (!templateRecord) return
    change((current) => ({ ...emptyDesign(templateRecord.id, latest.current.product), choices: current.choices }))
    putRecord(null, null)
    setSavedDesign(null)
    keptKey.current = null
    void inTurn(forgetDraft)
    setViewId(null)
    setShowingAll(true)
  }, [templateRecord, change, putRecord, inTurn, forgetDraft])

  /*------------------------------------------
   * The shopper's account (AGL-4346)
   *-----------------------------------------*/
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  useEffect(() => {
    if (!storage || sample) return undefined
    setSignedIn(storage.signedIn?.() === true)
    return storage.onSignInChange?.(setSignedIn)
  }, [storage, sample])

  // Signing out puts the account's design away, so the next person on this
  // computer does not find it on the page.
  const wasSignedIn = useRef(false)
  useEffect(() => {
    if (wasSignedIn.current && signedIn === false && templateRecord) {
      forgetHistory()
      putRecord(null, null)
      setSavedDesign(null)
      putFiles({})
      draftId.current = null
      keptKey.current = null
      put(emptyDesign(templateRecord.id, latest.current.product))
      changed()
    }
    wasSignedIn.current = signedIn === true
    if (signedIn !== null) designsChanged()
  }, [signedIn, templateRecord, forgetHistory, putRecord, putFiles, put, changed, designsChanged])

  // The unfinished design comes back when the shopper does. Reading it also
  // moves what this browser made before they signed in to their account.
  const templateId = templateFor === productId ? templateRecord?.id : undefined
  useEffect(() => {
    if (!storage || sample || !templateId || !productId || signedIn === null) return undefined
    let live = true
    void inTurn(async () => {
      const answer = await storage.mine(DRAFTS_COLLECTION)
      const templateNow = latest.current.template
      if (!live || 'error' in answer || !templateNow) return
      const [newest, ...older] = answer.value
        .filter((entry) => entry.data['productId'] === productId && entry.data['templateId'] === templateId)
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      // One for each product: a second, from another device, gives way.
      for (const entry of older) if (entry.id !== draftId.current) void storage.remove(entry.id)
      if (!newest || draftId.current === newest.id) return
      const replaced = draftId.current
      draftId.current = newest.id
      if (replaced) void storage.remove(replaced)
      // What is on the page already is what the shopper is working on.
      if (isStarted(designNow.current)) return
      const draft = readDraft(newest.data, templateNow)
      const held = draft.recordId ? await storage.get(draft.recordId) : null
      if (!live || isStarted(designNow.current)) return
      const usable = held && !('error' in held) && !held.value.locked ? held.value.id : null
      putRecord(usable, usable ? draft.carted : null)
      // One with no line was only ever given a file: it was not saved.
      setSavedDesign(usable && held && !('error' in held) && held.value.line ? cleanDesign(held.value.data, templateNow) : null)
      keptKey.current = keepKey(draft.design)
      show(draft.design, draft.files.map((file) => ({ ...file, url: storage.fileUrl(file.recordId, file.id) })))
      forgetHistory()
      if (!autoSave) await forgetDraft()
    })
    return () => {
      live = false
    }
  }, [storage, sample, templateId, productId, signedIn, autoSave, inTurn, putRecord, show, forgetHistory, forgetDraft])

  // A design opened from another page, such as the account page, is named in
  // the address (AGL-4348). It opens over the unfinished one, which Undo
  // brings back.
  const linkRead = useRef(false)
  useEffect(() => {
    if (!storage || sample || !templateId || !productId || signedIn === null || linkRead.current) return
    linkRead.current = true
    const id = linkedDesign()
    if (!id) return
    void inTurn(async () => {
      const answer = await storage.get(id)
      if ('error' in answer) return
      const chosen = answer.value
      if (chosen.collection !== DESIGNS_COLLECTION || chosen.data['productId'] !== productId) return
      const unfinished = isStarted(designNow.current)
      open(chosen)
      if (!unfinished) forgetHistory()
      forgetLinkedDesign()
    })
  }, [storage, sample, templateId, productId, signedIn, inTurn, open, forgetHistory])

  // The line: when the shopper adds to cart, the design is saved and named on it.
  const prepare = useCallback(async () => {
    const templateNow = latest.current.template
    if (!designNow.current || !templateNow) return null
    const saved = await inTurn(async () => {
      const blocking = designProblems(templateNow, designNow.current as DesignData)
      return blocking.length ? { error: blocking[0] } : persist(true)
    })
    if ('error' in saved) throw new Error(saved.error)
    return { pluginId: STORAGE_PLUGIN_ID, ref: saved.id }
  }, [inTurn, persist])
  const source = useMemo(
    () => (status === 'ready' && !sample ? { pluginId: STORAGE_PLUGIN_ID, prepare, revision: String(changes) } : null),
    [status, sample, prepare, changes],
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

  // One in the cart that has since been changed is saved as a design of its
  // own, so the one it started from is not the one being edited.
  const { carted } = record.current
  const movedOn = carted !== null && !!design && !!template && designKey(cleanDesign(design, template)) !== carted
  const unsaved = !!recordId && !movedOn && !!savedDesign && !!design && !!template && differsFrom(savedDesign, cleanDesign(design, template))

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
    unsaved,
    recordId: movedOn ? null : recordId,
    open,
    rename,
    remove,
    designsVersion,
    signedIn: signedIn === true,
    keepNow,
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

