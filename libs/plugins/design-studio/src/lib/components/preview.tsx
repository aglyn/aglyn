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

import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import { createContext, forwardRef, useContext, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { liveZones, zoneLettering, zoneValue, type DesignData } from '../model/design'
import { layoutLetters, printedText, restoreLayout } from '../model/lettering'
import { cssFont, loadFonts, measureLetters, useMeasure } from './measure'
import { recolorSvg } from '../model/recolor'
import { viewArtworkFileId, type DesignChoices, type DesignTemplateData, type DesignView, type DesignZone } from '../model/template'
import { useStudio, type StudioFile } from './studio-context'

/** The side a Design Side holds, for the previews inside it (AGL-4312). */
const SideContext = createContext<string | null>(null)

/*==========================================
 * DRAWING A VIEW (AGL-4288): the same layers on the page and on a canvas.
 *=========================================*/

/** The color fills a design puts on a view's artwork: part id → `#rrggbb`. */
export function viewFills(template: DesignTemplateData, design: DesignData, viewId: string): Record<string, string> {
  const fills: Record<string, string> = {}
  for (const zone of liveZones(template, design.choices)) {
    const color = design.values[zone.id]?.color
    if (zone.viewId !== viewId || zone.kind !== 'color' || !color) continue
    for (const target of zone.fillTargets ?? []) fills[target] = color
  }
  return fills
}

/** The artwork of a view as an address an `<img>` can show, recolored for the design. */
export function useViewArtwork(view: DesignView | null, fills: Record<string, string>, choices: DesignChoices = {}): string | null {
  const studio = useStudio()
  const storage = studio?.storage
  const templateId = studio?.templateRecord?.id
  const fileId = view ? viewArtworkFileId(view, choices) : undefined
  const [source, setSource] = useState<{ svg: string | null; blob: Blob | null } | null>(null)
  useEffect(() => {
    if (!storage || !templateId || !fileId) {
      setSource(null)
      return undefined
    }
    let live = true
    void storage.readFile(templateId, fileId).then(async (blob) => {
      if (!live) return
      if (!blob) return setSource(null)
      setSource(blob.type === 'image/svg+xml' ? { svg: await blob.text(), blob: null } : { svg: null, blob })
    })
    return () => {
      live = false
    }
  }, [storage, templateId, fileId])
  const fillsKey = JSON.stringify(fills)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!source) {
      setUrl(null)
      return undefined
    }
    const blob = source.svg ? new Blob([recolorSvg(source.svg, JSON.parse(fillsKey))], { type: 'image/svg+xml' }) : source.blob
    if (!blob) return undefined
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [source, fillsKey])
  return url
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = src
  })

function drawContain(context: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, width: number, height: number) {
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight)
  const drawnWidth = image.naturalWidth * scale
  const drawnHeight = image.naturalHeight * scale
  context.drawImage(image, x + (width - drawnWidth) / 2, y + (height - drawnHeight) / 2, drawnWidth, drawnHeight)
}

/** Paints one view as the shopper sees it, `pixels` wide, to a PNG. */
export async function paintView(input: {
  template: DesignTemplateData
  view: DesignView
  zones: DesignZone[]
  design: DesignData
  artworkUrl: string | null
  files: Record<string, StudioFile>
  pixels?: number
}): Promise<Blob | null> {
  const { template, view, zones, design, artworkUrl, files } = input
  await loadFonts(zones.map((zone) => zoneLettering(zone, zoneValue(design, zone)).font))
  const width = input.pixels ?? 1200
  const height = Math.round((width * view.heightIn) / view.widthIn)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  const artwork = artworkUrl ? await loadImage(artworkUrl) : null
  if (artwork) drawContain(context, artwork, 0, 0, width, height)
  for (const zone of zones) {
    const value = zoneValue(design, zone)
    const box = { x: zone.x * width, y: zone.y * height, width: zone.width * width, height: zone.height * height }
    context.save()
    if (zone.rotation) {
      context.translate(box.x + box.width / 2, box.y + box.height / 2)
      context.rotate((zone.rotation * Math.PI) / 180)
      context.translate(-(box.x + box.width / 2), -(box.y + box.height / 2))
    }
    if ((zone.kind === 'text' || zone.kind === 'number') && value?.text) {
      const drawn = zoneLettering(zone, value)
      // As the shopper's browser laid the words out when it saved them, else measured here.
      const saved = design.layouts?.[zone.id]
      const laid =
        saved && saved.text === printedText(zone, value.text)
          ? restoreLayout(saved, box.height)
          : layoutLetters({ template, zone, text: value.text, font: drawn.font, box, measure: measureLetters })
      context.font = cssFont(drawn.font, laid.fontSize)
      context.textAlign = 'center'
      context.textBaseline = laid.onBaseline ? 'alphabetic' : 'middle'
      // Squeezed sideways about the zone's middle.
      context.translate(box.x + box.width / 2, 0)
      context.scale(laid.squeeze, 1)
      const y = box.y + box.height / 2 + laid.dy
      if (drawn.outline) {
        context.lineJoin = 'round'
        context.lineWidth = laid.fontSize * 0.14
        context.strokeStyle = drawn.outline
        context.strokeText(laid.text, laid.dx, y)
      }
      context.fillStyle = drawn.color
      context.fillText(laid.text, laid.dx, y)
    }
    if ((zone.kind === 'logo' || zone.kind === 'image') && value?.fileIds?.length) {
      const slot = box.width / value.fileIds.length
      for (const [index, fileId] of value.fileIds.entries()) {
        const file = files[fileId]
        const image = file ? await loadImage(file.url) : null
        if (image) drawContain(context, image, box.x + slot * index, box.y, slot, box.height)
      }
    }
    context.restore()
  }
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'))
}

/** One zone drawn over the artwork, as the shopper fills it. */
function ZoneLayer(props: {
  template: DesignTemplateData
  zone: DesignZone
  design: DesignData
  files: Record<string, StudioFile>
  showEmpty: boolean
  /** Sample words at full strength, and no empty logo boxes (AGL-4312). */
  sample?: boolean
  /** The view's width over its height, so a zone keeps its printed shape. */
  viewAspect: number
}) {
  const { template, zone, design, files, showEmpty, sample, viewAspect } = props
  const value = zoneValue(design, zone)
  const lettering = zone.kind === 'text' || zone.kind === 'number' ? zoneLettering(zone, value) : null
  const measure = useMeasure(lettering?.font)
  const box = {
    position: 'absolute' as const,
    left: `${zone.x * 100}%`,
    top: `${zone.y * 100}%`,
    width: `${zone.width * 100}%`,
    height: `${zone.height * 100}%`,
    transform: zone.rotation ? `rotate(${zone.rotation}deg)` : undefined,
    pointerEvents: 'none' as const,
  }
  if (zone.kind === 'text' || zone.kind === 'number') {
    const typed = value?.text ?? ''
    // Sample words (AGL-4312) are the template's own placeholder only, never
    // the field's name: "YOURNAME", not "Name on jersey".
    const shown = typed || (showEmpty ? (sample ? zone.placeholder ?? '' : zone.placeholder ?? zone.label) : '')
    if (!shown) return null
    // An SVG of the box's own printed proportions, so the words fit it at any
    // size. A zone's width and height are fractions of the view, and a view is
    // rarely square: a valance is ten times wider than it is tall.
    const aspect = 1000
    const boxHeight = (aspect * zone.height) / Math.max(zone.width * viewAspect, 0.001)
    const drawn = lettering ?? zoneLettering(zone, value)
    const laid = layoutLetters({ template, zone, text: shown, font: drawn.font, box: { width: aspect, height: boxHeight }, measure })
    const fontSize = laid.fontSize
    const middle = aspect / 2
    return (
      <Box sx={box}>
        <svg viewBox={`0 0 ${aspect} ${boxHeight}`} width="100%" height="100%" preserveAspectRatio="xMidYMid meet" aria-hidden>
          <text
            x={middle + laid.dx}
            y={boxHeight / 2 + laid.dy}
            textAnchor="middle"
            dominantBaseline={laid.onBaseline ? undefined : 'central'}
            transform={laid.squeeze < 1 ? `matrix(${laid.squeeze} 0 0 1 ${middle * (1 - laid.squeeze)} 0)` : undefined}
            fontSize={fontSize}
            fontWeight={drawn.font ? 400 : 700}
            fontFamily={drawn.font ? `"${drawn.font}", sans-serif` : 'inherit'}
            fill={drawn.color}
            {...(drawn.outline
              ? { stroke: drawn.outline, strokeWidth: fontSize * 0.14, strokeLinejoin: 'round' as const, paintOrder: 'stroke' }
              : {})}
            opacity={typed || sample ? 1 : 0.35}
          >
            {laid.text}
          </text>
        </svg>
      </Box>
    )
  }
  if (zone.kind === 'logo' || zone.kind === 'image') {
    const ids = value?.fileIds ?? []
    if (!ids.length) {
      return showEmpty && !sample ? <Box sx={{ ...box, border: '1px dashed', borderColor: 'text.disabled', opacity: 0.6 }} /> : null
    }
    return (
      <Box sx={{ ...box, display: 'flex', gap: '2%' }}>
        {ids.map((fileId) =>
          files[fileId] ? (
            <Box
              key={fileId}
              component="img"
              src={files[fileId].url}
              alt=""
              sx={{ flex: 1, minWidth: 0, height: '100%', objectFit: zone.kind === 'image' ? 'cover' : 'contain' }}
            />
          ) : null,
        )}
      </Box>
    )
  }
  return null
}

export interface DesignPreviewProps {
  /** Draw an outline and the field's name where nothing is filled in yet. */
  showEmptyZones?: boolean
  /**
   * Always show this side, by its name on the template ("Back"), instead of
   * the one in front: several previews then show every side at once (AGL-4301).
   */
  viewName?: string
  /**
   * Where nothing is filled in, draw the template's sample words at full
   * strength in the field's own lettering, and no box for an empty logo
   * spot: the side looks finished before the shopper types (AGL-4312).
   */
  sampleWords?: boolean
  [key: string]: any // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * The Design Preview (AGL-4288): the view in front, as the shopper has
 * designed it so far. It also paints the picture the cart and the order show.
 */
export const DesignPreview = forwardRef<HTMLDivElement, DesignPreviewProps>((props, ref) => {
  const { showEmptyZones = true, viewName, sampleWords = false, ...rest } = props
  const studio = useStudio()
  const template = studio?.template ?? null
  const design = studio?.design ?? null
  // Inside a Design Side, the side it holds unless this preview names its own.
  const side = useContext(SideContext)
  const named = typeof viewName === 'string' && viewName.trim() ? viewName : side
  const wanted = named ? named.trim().toLowerCase() : ''
  const pinned = wanted ? studio?.views.find((entry) => entry.name.trim().toLowerCase() === wanted) ?? null : null
  // A side the shopper's choices hide shows nothing, rather than another side.
  const view = wanted ? pinned : studio?.view ?? null
  const fills = useMemo(() => (template && design && view ? viewFills(template, design, view.id) : {}), [template, design, view])
  const artworkUrl = useViewArtwork(view, fills, design?.choices)
  const zones = useMemo(
    () => (template && design && view ? liveZones(template, design.choices).filter((zone) => zone.viewId === view.id) : []),
    [template, design, view],
  )
  const files = studio?.files
  const registerSnapshot = studio?.registerSnapshot
  useEffect(() => {
    if (!registerSnapshot || !view || !design || !template) return undefined
    // A pinned side gives the cart its picture only when it is the first side.
    if (wanted && view.id !== studio?.views[0]?.id) return undefined
    return registerSnapshot(() => paintView({ template, view, zones, design, artworkUrl, files: files ?? {} }))
  }, [registerSnapshot, template, view, zones, design, artworkUrl, files, wanted, studio?.views])

  if (!studio) {
    return (
      <Box ref={ref} {...rest}>
        <Typography variant="body2" color="text.secondary">
          Place this inside a Design Studio.
        </Typography>
      </Box>
    )
  }
  // A pinned side the shopper's choices hide takes no room.
  if (wanted && template && design && !view) {
    return <Box ref={ref} {...rest} sx={[...(Array.isArray(rest['sx']) ? rest['sx'] : [rest['sx']]), { display: 'none' }]} />
  }
  if (!view || !design || !template) {
    return (
      <Box ref={ref} {...rest} sx={[{ aspectRatio: '4 / 3', bgcolor: 'action.hover', borderRadius: 1, display: 'grid', placeItems: 'center' }, ...(Array.isArray(rest['sx']) ? rest['sx'] : [rest['sx']])]}>
        <Typography variant="body2" color="text.secondary">
          {studio.status === 'loading' ? 'Loading the design…' : studio.message ?? 'Your design shows here.'}
        </Typography>
      </Box>
    )
  }
  return (
    <Box ref={ref} {...rest}>
      <Box
        role="img"
        aria-label={`${template.name}, ${view.name}`}
        sx={{ position: 'relative', width: '100%', aspectRatio: `${view.widthIn} / ${view.heightIn}`, overflow: 'hidden' }}
      >
        {artworkUrl && <Box component="img" src={artworkUrl} alt="" sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />}
        {zones.map((zone) => (
          <ZoneLayer
            key={zone.id}
            template={template}
            zone={zone}
            design={design}
            files={studio.files}
            showEmpty={showEmptyZones}
            sample={sampleWords}
            viewAspect={view.widthIn / Math.max(view.heightIn, 0.001)}
          />
        ))}
      </Box>
    </Box>
  )
})
DesignPreview.displayName = 'AglynDesignPreview'

export interface DesignSideProps {
  /** The side, by its name on the template ("Back"). */
  viewName?: string
  /**
   * Show only while a View Switcher is on All or on this side. Off, the side
   * always shows.
   */
  followViews?: boolean
  /**
   * While every side shows, clicking this one opens it alone (AGL-4345), as
   * its button on the View Switcher does.
   */
  clickToOpen?: boolean
  children?: ReactNode
  [key: string]: any // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * Design Side (AGL-4312): one side of the product and whatever is laid out
 * with it (its preview, its name, a note), shown and put away together. A
 * preview inside it shows this side. It takes no room while the shopper's
 * choices hide the side, or, following the side buttons, while another side
 * is picked.
 */
export const DesignSide = forwardRef<HTMLDivElement, DesignSideProps>((props, ref) => {
  const { viewName, followViews = true, clickToOpen = false, children, ...rest } = props
  const studio = useStudio()
  const wanted = typeof viewName === 'string' ? viewName.trim().toLowerCase() : ''
  const view = wanted ? studio?.views.find((entry) => entry.name.trim().toLowerCase() === wanted) ?? null : null
  const ready = !!studio?.template && !!studio?.design
  const hidden =
    !!studio && ready && !!wanted && (!view || (followViews && !studio.showingAll && studio.view?.id !== view.id))
  // Never on the canvas, where a click picks the element.
  const opens = clickToOpen && followViews && !!studio && !studio.sample && studio.showingAll && !!view && studio.views.length > 1
  return (
    <SideContext.Provider value={wanted ? viewName ?? null : null}>
      <Box
        ref={ref}
        {...rest}
        {...(opens
          ? {
              onClick: (event: MouseEvent<HTMLElement>) => {
                rest['onClick']?.(event)
                // A link or a button laid out in the side still does its own job.
                const pressed = (event.target as HTMLElement).closest('a, button, input, select, textarea, label')
                if (!pressed || !event.currentTarget.contains(pressed)) studio.setView(view.id)
              },
            }
          : {})}
        sx={[
          ...(Array.isArray(rest['sx']) ? rest['sx'] : [rest['sx']]),
          hidden ? { display: 'none' } : {},
          opens ? { position: 'relative', cursor: 'pointer' } : {},
        ]}
      >
        {children}
        {/* The same thing from a keyboard: out of sight until it is reached. */}
        {opens && (
          <Button
            size="small"
            variant="contained"
            onClick={() => studio.setView(view.id)}
            sx={{ position: 'absolute', top: 8, left: 8, zIndex: 1, '&:not(:focus-visible)': { opacity: 0, pointerEvents: 'none' } }}
          >
            {`Open ${view.name}`}
          </Button>
        )}
      </Box>
    </SideContext.Provider>
  )
})
DesignSide.displayName = 'AglynDesignSide'
