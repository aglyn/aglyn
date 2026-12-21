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
import Typography from '@mui/material/Typography'
import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { DesignView, DesignZone } from '../../model/template'

export interface ZoneCanvasProps {
  view: DesignView
  zones: DesignZone[]
  artworkUrl: string | null
  selectedZoneId: string | null
  onSelect(zoneId: string): void
  onChange(zoneId: string, box: Pick<DesignZone, 'x' | 'y' | 'width' | 'height'>): void
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const round = (value: number) => Math.round(value * 1000) / 1000

/**
 * One view's artwork with its zones drawn on it (AGL-4288). Drag a zone to
 * move it, drag its corner to size it: the store places zones by eye, never
 * by typing coordinates.
 */
export function ZoneCanvas(props: ZoneCanvasProps) {
  const { view, zones, artworkUrl, selectedZoneId, onSelect, onChange } = props
  const frame = useRef<HTMLDivElement | null>(null)

  const startDrag = (event: ReactPointerEvent, zone: DesignZone, mode: 'move' | 'size') => {
    event.preventDefault()
    event.stopPropagation()
    onSelect(zone.id)
    const bounds = frame.current?.getBoundingClientRect()
    if (!bounds) return
    const start = { x: event.clientX, y: event.clientY, zone: { ...zone } }
    const target = event.currentTarget as HTMLElement
    target.setPointerCapture?.(event.pointerId)
    const move = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - start.x) / bounds.width
      const dy = (moveEvent.clientY - start.y) / bounds.height
      if (mode === 'move') {
        onChange(zone.id, {
          x: round(clamp(start.zone.x + dx, 0, 1 - start.zone.width)),
          y: round(clamp(start.zone.y + dy, 0, 1 - start.zone.height)),
          width: start.zone.width,
          height: start.zone.height,
        })
      } else {
        onChange(zone.id, {
          x: start.zone.x,
          y: start.zone.y,
          width: round(clamp(start.zone.width + dx, 0.02, 1 - start.zone.x)),
          height: round(clamp(start.zone.height + dy, 0.02, 1 - start.zone.y)),
        })
      }
    }
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
  }

  return (
    <Box
      ref={frame}
      sx={{
        position: 'relative',
        width: '100%',
        aspectRatio: `${view.widthIn} / ${view.heightIn}`,
        maxHeight: 520,
        bgcolor: 'grey.100',
        border: 1,
        borderColor: 'divider',
        borderRadius: 1,
        overflow: 'hidden',
        touchAction: 'none',
        backgroundImage: artworkUrl ? `url("${artworkUrl}")` : undefined,
        backgroundSize: 'contain',
        backgroundRepeat: 'no-repeat',
        backgroundPosition: 'center',
      }}
    >
      {!artworkUrl && (
        <Typography variant="body2" color="text.secondary" sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', p: 2, textAlign: 'center' }}>
          Add this view’s artwork to see it here.
        </Typography>
      )}
      {zones.map((zone) => {
        const selected = zone.id === selectedZoneId
        return (
          <Box
            key={zone.id}
            role="button"
            aria-label={`${zone.label}: drag to move`}
            tabIndex={0}
            onPointerDown={(event) => startDrag(event, zone, 'move')}
            onKeyDown={(event) => {
              const step = event.shiftKey ? 0.05 : 0.01
              const moves: Record<string, [number, number]> = {
                ArrowLeft: [-step, 0],
                ArrowRight: [step, 0],
                ArrowUp: [0, -step],
                ArrowDown: [0, step],
              }
              const delta = moves[event.key]
              if (!delta) return
              event.preventDefault()
              onChange(zone.id, {
                x: round(clamp(zone.x + delta[0], 0, 1 - zone.width)),
                y: round(clamp(zone.y + delta[1], 0, 1 - zone.height)),
                width: zone.width,
                height: zone.height,
              })
            }}
            sx={{
              position: 'absolute',
              left: `${zone.x * 100}%`,
              top: `${zone.y * 100}%`,
              width: `${zone.width * 100}%`,
              height: `${zone.height * 100}%`,
              transform: zone.rotation ? `rotate(${zone.rotation}deg)` : undefined,
              border: 2,
              borderStyle: selected ? 'solid' : 'dashed',
              borderColor: selected ? 'primary.main' : 'secondary.main',
              bgcolor: selected ? 'rgba(25, 118, 210, 0.12)' : 'rgba(156, 39, 176, 0.08)',
              cursor: 'move',
              outline: 'none',
              '&:focus-visible': { boxShadow: 3 },
            }}
          >
            <Typography
              variant="caption"
              sx={{ position: 'absolute', top: 0, left: 0, px: 0.5, bgcolor: 'background.paper', lineHeight: 1.4, pointerEvents: 'none' }}
            >
              {zone.label}
            </Typography>
            <Box
              aria-label={`${zone.label}: drag to size`}
              onPointerDown={(event) => startDrag(event, zone, 'size')}
              sx={{ position: 'absolute', right: -6, bottom: -6, width: 12, height: 12, bgcolor: 'primary.main', borderRadius: '2px', cursor: 'nwse-resize' }}
            />
          </Box>
        )
      })}
    </Box>
  )
}
