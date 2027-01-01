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

import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { createContext, forwardRef, useContext, useRef, useState, type ChangeEvent } from 'react'
import { mdiPlus } from '../constants/icons'
import { inkWords, liveZones } from '../model/design'
import { printedColor, type DesignPrintColors } from '../model/print-color'
import { fontLabel, type DesignPalette, type DesignZone } from '../model/template'
import { showsSample, useStudio } from './studio-context'

/** `dragging`: a value from the color picker, which sends one for every move. */
type PickColor = (hex: string, options?: { dragging?: boolean }) => void

/** The words under a color of the shopper's own, where the shop prints in CMYK. */
const PrintNoteContext = createContext<string | undefined>(undefined)

/**
 * What the browser's color picker shows and sends. Where the shop prints in
 * CMYK the design takes the closest color that prints (AGL-4350); the picker
 * keeps the color the shopper pointed at, so it does not jump while dragged.
 */
function useOwnColor(value: string | undefined, print: DesignPrintColors | undefined, onPick: PickColor) {
  const [pointed, setPointed] = useState<string | null>(null)
  const asPrinted = (hex: string) => (print ? printedColor(print, hex).hex : hex)
  return {
    value: (pointed && asPrinted(pointed) === value ? pointed : value) ?? '#000000',
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      const hex = event.target.value.toLowerCase()
      setPointed(hex)
      onPick(asPrinted(hex), { dragging: true })
    },
  }
}

/** Under a color of the shopper's own: the ink it prints with, and that the screen shows about that. */
function PrintNote(props: { ink: string }) {
  const note = useContext(PrintNoteContext)
  return (
    <Typography variant="caption" color="text.secondary" component="p">
      {`${props.ink}. ${note || 'Shown close to how it prints.'}`}
    </Typography>
  )
}

/**
 * The swatch after the palette's own that opens the color picker (AGL-4345):
 * a plus until the shopper picks a color of their own, then that color.
 */
function AnyColorSwatch(props: { palette: DesignPalette; value: string | undefined; label: string; ink: string; print?: DesignPrintColors; onPick: PickColor }) {
  const { palette, value, label, ink, print, onPick } = props
  const picker = useOwnColor(value, print, onPick)
  const own = !!value && !palette.colors.some((color) => color.hex === value)
  return (
    <Box
      component="label"
      title={own ? `Your own color, ${ink || value}` : 'Any other color'}
      sx={{
        position: 'relative',
        display: 'grid',
        placeItems: 'center',
        boxSizing: 'border-box',
        width: 32,
        height: 32,
        borderRadius: '50%',
        border: 2,
        borderStyle: own ? 'solid' : 'dashed',
        borderColor: own ? 'primary.main' : 'text.secondary',
        outline: own ? '2px solid' : 'none',
        outlineColor: 'primary.main',
        outlineOffset: 2,
        bgcolor: own ? value : 'transparent',
        color: 'text.secondary',
        cursor: 'pointer',
        '&:focus-within': { outline: '2px solid', outlineColor: 'primary.main' },
      }}
    >
      {!own && (
        <Box component="svg" viewBox="0 0 24 24" aria-hidden sx={{ width: 18, height: 18 }}>
          <path d={mdiPlus.path} fill="currentColor" />
        </Box>
      )}
      <Box
        component="input"
        type="color"
        aria-label={`${label}: any other color`}
        value={picker.value}
        onChange={picker.onChange}
        sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
      />
    </Box>
  )
}

function Swatches(props: { zone: DesignZone; value: string | undefined; label: string; onPick: PickColor }) {
  const { zone, value, label, onPick } = props
  const template = useStudio()?.template
  const palette = template?.palettes.find((entry) => entry.id === zone.paletteId)
  const print = template?.printColors
  const ink = template && value ? inkWords(template, zone, value) : ''
  const own = !!value && value !== zone.defaultColor && value !== zone.defaultOutline && !palette?.colors.some((color) => color.hex === value)
  const picker = useOwnColor(value, print, onPick)
  if (!palette) {
    return (
      <Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography variant="body2">{label}</Typography>
          <input type="color" aria-label={label} {...picker} />
        </Stack>
        {ink && own && <PrintNote ink={ink} />}
      </Box>
    )
  }
  const swatches = (
    <Box role="radiogroup" aria-label={label} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
      {palette.colors.map((color) => {
        const picked = value === color.hex
        return (
          <Box
            key={color.hex}
            component="button"
            type="button"
            role="radio"
            aria-checked={picked}
            aria-label={color.name}
            title={color.name}
            onClick={() => onPick(color.hex)}
            sx={{
              width: 32,
              height: 32,
              borderRadius: '50%',
              bgcolor: color.hex,
              border: 2,
              borderColor: picked ? 'primary.main' : 'divider',
              outline: picked ? '2px solid' : 'none',
              outlineColor: 'primary.main',
              outlineOffset: 2,
              cursor: 'pointer',
              p: 0,
            }}
          />
        )
      })}
    </Box>
  )
  if (!zone.anyColor) return swatches
  return (
    <Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {swatches}
        <AnyColorSwatch palette={palette} value={value} label={label} ink={ink} print={print} onPick={onPick} />
      </Box>
      {ink && own && <PrintNote ink={ink} />}
    </Box>
  )
}

function TextZoneField(props: { zone: DesignZone }) {
  const { zone } = props
  const studio = useStudio()
  if (!studio?.template || !studio.design) return null
  const value = studio.design.values[zone.id] ?? {}
  const fonts = zone.fonts ?? []
  return (
    <Stack spacing={1}>
      <TextField
        label={zone.label}
        required={zone.required}
        value={value.text ?? ''}
        placeholder={zone.placeholder}
        onChange={(event) => {
          const raw = zone.kind === 'number' ? event.target.value.replace(/[^0-9]/g, '') : event.target.value
          const typed = zone.capitals ? raw.toUpperCase() : raw
          studio.setZoneValue(zone.id, { text: typed.slice(0, zone.maxLength ?? 80) })
        }}
        slotProps={{
          htmlInput: { maxLength: zone.maxLength, inputMode: zone.kind === 'number' ? 'numeric' : 'text', autoCapitalize: zone.capitals ? 'characters' : undefined },
        }}
        helperText={zone.maxLength ? `Up to ${zone.maxLength} ${zone.kind === 'number' ? 'digits' : 'characters'}` : undefined}
      />
      {fonts.length > 1 && (
        <TextField select size="small" label="Font" value={value.font ?? fonts[0]} onChange={(event) => studio.setZoneValue(zone.id, { font: event.target.value || undefined })}>
          {fonts.map((font) => (
            <MenuItem key={font} value={font} sx={{ fontFamily: `"${font}", sans-serif` }}>
              {fontLabel(studio.template, font)}
            </MenuItem>
          ))}
        </TextField>
      )}
      <Swatches zone={zone} value={value.color ?? zone.defaultColor} label={`${zone.label} color`} onPick={(hex, options) => studio.setZoneValue(zone.id, { color: hex }, options)} />
      {zone.outline && (
        <>
          <Typography variant="body2">Outline</Typography>
          <Swatches zone={zone} value={value.outline ?? zone.defaultOutline} label={`${zone.label} outline`} onPick={(hex, options) => studio.setZoneValue(zone.id, { outline: hex }, options)} />
        </>
      )}
    </Stack>
  )
}

function ColorZoneField(props: { zone: DesignZone }) {
  const { zone } = props
  const studio = useStudio()
  if (!studio?.template || !studio.design) return null
  return (
    <Stack spacing={1}>
      <Typography variant="subtitle2">
        {zone.label}
        {zone.required ? ' *' : ''}
      </Typography>
      <Swatches zone={zone} value={studio.design.values[zone.id]?.color} label={zone.label} onPick={(hex, options) => studio.setZoneValue(zone.id, { color: hex }, options)} />
    </Stack>
  )
}

function FileZoneField(props: { zone: DesignZone }) {
  const { zone } = props
  const studio = useStudio()
  const input = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!studio?.design) return null
  const ids = studio.design.values[zone.id]?.fileIds ?? []
  const max = zone.kind === 'logo' ? zone.maxLogos ?? 1 : 1
  const full = ids.length >= max
  return (
    <Stack spacing={1}>
      <Typography variant="subtitle2">
        {zone.label}
        {zone.required ? ' *' : ''}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
        {ids.map((fileId) => (
          <Chip key={fileId} label={studio.files[fileId]?.name ?? 'File'} onDelete={() => studio.removeFile(zone.id, fileId)} />
        ))}
      </Stack>
      {ids.map((fileId) =>
        studio.files[fileId]?.warning ? (
          <Alert key={`${fileId}-warning`} severity="warning">
            {studio.files[fileId]?.warning}
          </Alert>
        ) : null,
      )}
      <input
        ref={input}
        type="file"
        hidden
        accept={zone.svgOnly ? 'image/svg+xml,.svg' : 'image/svg+xml,image/png,image/jpeg,image/webp'}
        onChange={async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          setBusy(true)
          setError(null)
          const problem = await studio.upload(zone.id, file)
          setBusy(false)
          setError(problem)
        }}
      />
      <Box>
        <Button variant="outlined" disabled={busy || (full && zone.kind === 'logo')} onClick={() => input.current?.click()}>
          {busy ? 'Adding…' : zone.kind === 'image' && ids.length ? 'Replace picture' : zone.kind === 'image' ? 'Add a picture' : full ? (max === 1 ? 'One logo at most' : `Up to ${max} logos`) : 'Add a logo'}
        </Button>
      </Box>
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  )
}

/** The field for one zone, by its kind. */
export function ZoneField(props: { zone: DesignZone }) {
  const { zone } = props
  if (zone.kind === 'text' || zone.kind === 'number') return <TextZoneField zone={zone} />
  if (zone.kind === 'color') return <ColorZoneField zone={zone} />
  return <FileZoneField zone={zone} />
}

export interface DesignFieldsProps {
  /** `view`: the fields of the view in front. `all`: every field, view by view. */
  show?: 'view' | 'all'
  /** Only the field whose name (as the template words it) is this. */
  field?: string
  /** After the ink of a color of the shopper's own, where the template prints in CMYK (AGL-4350). */
  printNote?: string
  [key: string]: any // eslint-disable-line @typescript-eslint/no-explicit-any
}

/**
 * Design Fields (AGL-4288): where the shopper types, picks colors and adds
 * logos, one field per zone. Name one field to place it on its own.
 */
export const DesignFields = forwardRef<HTMLDivElement, DesignFieldsProps>((props, ref) => {
  const { show = 'view', field, printNote, ...rest } = props
  const studio = useStudio()
  if (!studio?.template || !studio.design) {
    if (!showsSample(studio)) return <Box ref={ref} {...rest} />
    return (
      <Box ref={ref} {...rest}>
        <Stack spacing={1}>
          <TextField label="Name" disabled placeholder="RILEY" />
          <TextField label="Number" disabled placeholder="23" />
        </Stack>
      </Box>
    )
  }
  // A zone that repeats another's words has no field of its own (AGL-4333).
  const zones = liveZones(studio.template, studio.design.choices).filter(
    (zone) => !zone.mirrorOf && (show === 'all' || zone.viewId === studio.view?.id) && (!field || zone.label.trim().toLowerCase() === field.trim().toLowerCase()),
  )
  return (
    <PrintNoteContext.Provider value={printNote}>
      <Box ref={ref} {...rest}>
        <Stack spacing={2}>
          {zones.map((zone) => (
            <ZoneField key={zone.id} zone={zone} />
          ))}
        </Stack>
      </Box>
    </PrintNoteContext.Provider>
  )
})
DesignFields.displayName = 'AglynDesignFields'
