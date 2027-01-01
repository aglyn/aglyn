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
import Alert from '@mui/material/Alert'
import Autocomplete from '@mui/material/Autocomplete'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import IconButton from '@mui/material/IconButton'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import Tab from '@mui/material/Tab'
import Tabs from '@mui/material/Tabs'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useEffect, useMemo, useRef, useState } from 'react'
import { mdiDeleteOutline } from '../../constants/icons'
import {
  cleanDesignTemplate,
  DEFAULT_MIN_SQUEEZE,
  DESIGN_TEMPLATE_LIMITS,
  viewArtworkFileIds,
  type DesignFontSetting,
  type DesignNamePart,
  type DesignPalette,
  type DesignShowWhen,
  type DesignTemplateData,
  type DesignView,
  type DesignZone,
  type DesignZoneKind,
} from '../../model/template'
import { NOT_A_PROFILE, printTableOf, readPrintProfile } from '../../model/icc-profile'
import { cleanCmyk, cmykWords, printedColor, type Cmyk, type DesignPrintColors } from '../../model/print-color'
import { catalogChoices, useCatalogProducts, type CatalogChoice } from './catalog'
import { ZoneCanvas } from './zone-canvas'

const ZONE_KIND_LABELS: Record<DesignZoneKind, string> = {
  text: 'Text (a name, a line)',
  number: 'Number',
  logo: 'Logos',
  color: 'Color fill',
  image: 'Picture or pattern',
}

const newId = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2, 10)}`

function Icon(props: { path: string }) {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden>
      <path d={props.path} fill="currentColor" />
    </svg>
  )
}

/** What a saved design is called: the product's choices and the template's zones, in the order picked. */
function SavedNameSettings(props: { template: DesignTemplateData; choices: CatalogChoice[]; onChange(parts: DesignNamePart[] | undefined): void }) {
  const { template, choices, onChange } = props
  const zones = template.zones.filter((zone) => zone.kind !== 'logo' && zone.kind !== 'image' && !zone.mirrorOf)
  const picked = template.savedName ?? []
  // A choice the products no longer have stays listed, so it can be taken off.
  const names = [...new Set([...choices.map((choice) => choice.name), ...picked.flatMap((part) => ('choice' in part ? [part.choice] : []))])]
  const parts: DesignNamePart[] = [...names.map((choice) => ({ choice })), ...zones.map((zone) => ({ zoneId: zone.id }))]
  const keyOf = (part: DesignNamePart) => ('choice' in part ? `choice:${part.choice}` : `zone:${part.zoneId}`)
  const labelOf = (part: DesignNamePart) => ('choice' in part ? part.choice : zones.find((zone) => zone.id === part.zoneId)?.label ?? 'Zone')
  const example = picked
    .map((part) => {
      const zone = 'zoneId' in part ? zones.find((entry) => entry.id === part.zoneId) : undefined
      if (zone?.kind === 'number') return `#${zone.placeholder || '24'}`
      if (zone?.kind === 'text') return zone.placeholder || 'RILEY'
      if ('choice' in part) return choices.find((choice) => choice.name === part.choice)?.values[0] ?? part.choice
      return labelOf(part)
    })
    .join(' · ')
    .replace(/ · #/g, ' #')
  return (
    <Autocomplete
      multiple
      size="small"
      options={parts}
      value={picked}
      getOptionLabel={labelOf}
      getOptionKey={keyOf}
      isOptionEqualToValue={(a, b) => keyOf(a) === keyOf(b)}
      groupBy={(part) => ('choice' in part ? 'The shopper’s choices' : 'What they design')}
      onChange={(_, next) => onChange(next.length ? next.slice(0, DESIGN_TEMPLATE_LIMITS.nameParts) : undefined)}
      renderInput={(params) => (
        <TextField
          {...params}
          label="Name saved designs by"
          helperText={example ? `Such as “${example}”. Shoppers can rename a design.` : 'Empty, it is the template’s name with the first words and number. Shoppers can rename a design.'}
        />
      )}
      sx={{ maxWidth: 560 }}
    />
  )
}

/** "Only show this when…": a choice of the template's products and the values that show it. */
function ShowWhenField(props: {
  value: DesignShowWhen | undefined
  choices: CatalogChoice[]
  onChange(next: DesignShowWhen | undefined): void
  /** `and`: a second condition, both must hold (AGL-4333). */
  and?: boolean
}) {
  const { value, choices, onChange, and = false } = props
  const choice = choices.find((entry) => entry.name === value?.option)
  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <TextField
        select
        size="small"
        label={and ? 'And only' : 'Show'}
        value={value?.option ?? ''}
        slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
        onChange={(event) => {
          const option = event.target.value
          const picked = choices.find((entry) => entry.name === option)
          onChange(option && picked ? { option, values: picked.values.slice(0, 1) } : undefined)
        }}
        sx={{ minWidth: 200 }}
        helperText={choices.length ? undefined : 'Pick the template’s products to choose by their options.'}
      >
        <MenuItem value="">{and ? 'No second condition' : 'Always'}</MenuItem>
        {choices.map((entry) => (
          <MenuItem key={entry.name} value={entry.name}>
            {`When ${entry.name} is…`}
            {entry.kind === 'addOn' ? ' (add-on)' : ''}
          </MenuItem>
        ))}
      </TextField>
      {value && (
        <Autocomplete
          multiple
          size="small"
          options={choice?.values ?? value.values}
          value={value.values}
          onChange={(_, values) => onChange(values.length ? { option: value.option, values } : undefined)}
          renderInput={(params) => <TextField {...params} label="Any of" />}
          sx={{ flex: 1, minWidth: 200 }}
        />
      )}
    </Stack>
  )
}

/** A text zone's starting color: one of its palette's, or black. */
function ColorDefault(props: {
  label: string
  value: string | undefined
  palettes: DesignPalette[]
  paletteId: string | undefined
  onChange(next: string | undefined): void
}) {
  const { label, value, palettes, paletteId, onChange } = props
  const colors = palettes.find((entry) => entry.id === paletteId)?.colors ?? palettes.flatMap((entry) => entry.colors)
  return (
    <TextField select size="small" label={label} value={value ?? ''} onChange={(event) => onChange(event.target.value || undefined)} sx={{ flex: 1 }}>
      <MenuItem value="">Black</MenuItem>
      {colors.map((color) => (
        <MenuItem key={color.hex} value={color.hex}>
          {color.name}
        </MenuItem>
      ))}
    </TextField>
  )
}

function ZoneFields(props: {
  zone: DesignZone
  /** Every zone of the template, for one that repeats another's words. */
  zones: DesignZone[]
  palettes: DesignPalette[]
  choices: CatalogChoice[]
  /** The value the zone's spot is being placed for, when it is placed by a choice. */
  placingFor: string | null
  onPlacingFor(value: string | null): void
  onChange(next: DesignZone): void
  onRemove(): void
}) {
  const { zone, zones, palettes, choices, placingFor, onPlacingFor, onChange, onRemove } = props
  const sources = zones.filter((entry) => entry.id !== zone.id && !entry.mirrorOf && (entry.kind === 'text' || entry.kind === 'number'))
  const placeChoice = choices.find((entry) => entry.name === zone.placeByChoice?.option)
  const set = (patch: Partial<DesignZone>) => onChange({ ...zone, ...patch })
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <TextField size="small" label="What the shopper reads" value={zone.label} onChange={(event) => set({ label: event.target.value })} sx={{ flex: 1 }} />
        <IconButton aria-label={`Remove ${zone.label}`} onClick={onRemove}>
          <Icon path={mdiDeleteOutline.path} />
        </IconButton>
      </Stack>
      <TextField
        select
        size="small"
        label="Kind"
        value={zone.kind}
        onChange={(event) => set({ kind: event.target.value as DesignZoneKind })}
      >
        {Object.entries(ZONE_KIND_LABELS).map(([kind, label]) => (
          <MenuItem key={kind} value={kind}>
            {label}
          </MenuItem>
        ))}
      </TextField>
      {(zone.kind === 'text' || zone.kind === 'number') && (
        <>
          <TextField
            size="small"
            type="number"
            label={zone.kind === 'number' ? 'Most digits' : 'Most characters'}
            value={zone.maxLength ?? ''}
            onChange={(event) => set({ maxLength: Number(event.target.value) || undefined })}
          />
          <TextField
            size="small"
            label="Shown until the shopper types"
            value={zone.placeholder ?? ''}
            onChange={(event) => set({ placeholder: event.target.value })}
          />
          <FormControlLabel
            control={<Switch checked={!!zone.outline} onChange={(event) => set({ outline: event.target.checked || undefined })} />}
            label="The shopper also picks an outline color"
          />
          <Autocomplete
            multiple
            freeSolo
            size="small"
            options={[]}
            value={zone.fonts ?? []}
            onChange={(_, fonts) => set({ fonts: fonts.map(String) })}
            renderInput={(params) => (
              <TextField {...params} label="Fonts allowed" helperText="As your site’s theme names them; the first one is where the letters start. Leave empty to allow the theme’s fonts." />
            )}
          />
        </>
      )}
      {zone.kind === 'logo' && (
        <TextField
          size="small"
          type="number"
          label="How many logos"
          value={zone.maxLogos ?? 1}
          onChange={(event) => set({ maxLogos: Number(event.target.value) || 1 })}
          helperText="If logos cost extra, add a matching add-on to the product: the price is always the product’s own."
        />
      )}
      {zone.kind === 'color' && (
        <Autocomplete
          multiple
          freeSolo
          size="small"
          options={[]}
          value={zone.fillTargets ?? []}
          onChange={(_, targets) => set({ fillTargets: targets.map(String) })}
          renderInput={(params) => (
            <TextField {...params} label="Artwork parts it colors" helperText="The names of the parts in the view’s SVG artwork, as your designer named the layers." />
          )}
        />
      )}
      {zone.kind !== 'logo' && zone.kind !== 'image' && (
        <TextField
          select
          size="small"
          label="Colors to pick from"
          value={zone.paletteId ?? ''}
          onChange={(event) => set({ paletteId: event.target.value || undefined, ...(event.target.value ? {} : { anyColor: undefined }) })}
        >
          <MenuItem value="">Any color</MenuItem>
          {palettes.map((palette) => (
            <MenuItem key={palette.id} value={palette.id}>
              {palette.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {zone.paletteId && zone.kind !== 'logo' && zone.kind !== 'image' && (
        <FormControlLabel
          control={<Switch checked={!!zone.anyColor} onChange={(event) => set({ anyColor: event.target.checked || undefined })} />}
          label="Shoppers may also pick any other color"
        />
      )}
      {(zone.kind === 'text' || zone.kind === 'number') && (
        <Stack direction="row" spacing={1}>
          <ColorDefault label="Letters start as" value={zone.defaultColor} palettes={palettes} paletteId={zone.paletteId} onChange={(defaultColor) => set({ defaultColor })} />
          {zone.outline && (
            <ColorDefault label="Outline starts as" value={zone.defaultOutline} palettes={palettes} paletteId={zone.paletteId} onChange={(defaultOutline) => set({ defaultOutline })} />
          )}
        </Stack>
      )}
      {(zone.kind === 'text' || zone.kind === 'number') && (
        <>
          <TextField
            select
            size="small"
            label="Its words"
            value={zone.mirrorOf ?? ''}
            slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
            onChange={(event) => set({ mirrorOf: event.target.value || undefined })}
            helperText={zone.mirrorOf ? 'It prints the same words, font and colors, with no field of its own: a number on the front that repeats the back’s.' : undefined}
          >
            <MenuItem value="">The shopper types them</MenuItem>
            {sources.map((entry) => (
              <MenuItem key={entry.id} value={entry.id}>
                {`The same as “${entry.label}”`}
              </MenuItem>
            ))}
          </TextField>
          {!zone.mirrorOf && (
            <FormControlLabel
              control={<Switch checked={!!zone.capitals} onChange={(event) => set({ capitals: event.target.checked || undefined })} />}
              label="Print in capitals"
            />
          )}
          <TextField
            size="small"
            type="number"
            label="Letter size (%)"
            value={Math.round((zone.scale ?? 1) * 100)}
            onChange={(event) => set({ scale: Number(event.target.value) / 100 || undefined })}
            helperText="Of the zone’s height. Words too wide for the zone are narrowed, then made smaller."
            slotProps={{ htmlInput: { min: 50, max: 200, step: 5 } }}
          />
        </>
      )}
      {zone.kind === 'logo' && (
        <FormControlLabel
          control={<Switch checked={!!zone.svgOnly} onChange={(event) => set({ svgOnly: event.target.checked || undefined })} />}
          label="Take SVG files only"
        />
      )}
      {!zone.mirrorOf && (
        <FormControlLabel
          control={<Switch checked={zone.required} onChange={(event) => set({ required: event.target.checked })} />}
          label="The shopper must fill it in"
        />
      )}
      <ShowWhenField value={zone.showWhen} choices={choices} onChange={(showWhen) => set({ showWhen, ...(showWhen ? {} : { andWhen: undefined }) })} />
      {zone.showWhen && <ShowWhenField and value={zone.andWhen} choices={choices} onChange={(andWhen) => set({ andWhen })} />}
      <Divider />
      <TextField
        select
        size="small"
        label="Its spot"
        value={zone.placeByChoice?.option ?? ''}
        slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
        onChange={(event) => {
          const option = event.target.value
          set({ placeByChoice: option ? { option, places: {} } : undefined })
          onPlacingFor(null)
        }}
        helperText={zone.placeByChoice ? 'Pick a value, then drag the zone where it prints for that value. A value you don’t place uses the zone’s own spot.' : undefined}
      >
        <MenuItem value="">The same for every choice</MenuItem>
        {choices.map((entry) => (
          <MenuItem key={entry.name} value={entry.name}>
            {`Moves with ${entry.name}`}
          </MenuItem>
        ))}
      </TextField>
      {zone.placeByChoice && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <TextField select size="small" label="Placing it for" value={placingFor ?? ''} slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }} onChange={(event) => onPlacingFor(event.target.value || null)} sx={{ flex: 1 }}>
            <MenuItem value="">Its own spot</MenuItem>
            {(placeChoice?.values ?? Object.keys(zone.placeByChoice.places)).map((value) => (
              <MenuItem key={value} value={value}>
                {zone.placeByChoice?.places[value] ? `${value} (placed)` : value}
              </MenuItem>
            ))}
          </TextField>
          {placingFor && zone.placeByChoice.places[placingFor] && (
            <Button
              size="small"
              onClick={() => {
                const places = { ...zone.placeByChoice!.places }
                delete places[placingFor]
                set({ placeByChoice: { option: zone.placeByChoice!.option, places } })
              }}
            >
              Use its own spot
            </Button>
          )}
        </Stack>
      )}
    </Stack>
  )
}

/** The template's fonts: what shoppers read for each, and how large it draws (AGL-4333). */
function FontSettings(props: { fonts: DesignFontSetting[]; onChange(next: DesignFontSetting[]): void }) {
  const { fonts, onChange } = props
  const set = (index: number, patch: Partial<DesignFontSetting>) => onChange(fonts.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)))
  return (
    <Stack spacing={1.5}>
      <Typography variant="subtitle2">Fonts</Typography>
      <Typography variant="body2" color="text.secondary">
        Name a font as your site’s theme names it. Some fonts draw smaller than others at the same size: raise their size here so every font fills the zone alike.
      </Typography>
      {fonts.map((font, index) => (
        <Stack key={index} direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ alignItems: { md: 'center' } }}>
          <TextField size="small" label="Font" value={font.family} onChange={(event) => set(index, { family: event.target.value })} sx={{ flex: 2, fontFamily: `"${font.family}"` }} />
          <TextField size="small" label="Shoppers read" value={font.label ?? ''} onChange={(event) => set(index, { label: event.target.value || undefined })} sx={{ flex: 1 }} />
          <TextField
            size="small"
            type="number"
            label="Words size (%)"
            value={Math.round((font.wordScale ?? 1) * 100)}
            onChange={(event) => set(index, { wordScale: Number(event.target.value) / 100 || undefined })}
            sx={{ width: 130 }}
          />
          <TextField
            size="small"
            type="number"
            label="Numbers size (%)"
            value={Math.round((font.numberScale ?? 1) * 100)}
            onChange={(event) => set(index, { numberScale: Number(event.target.value) / 100 || undefined })}
            sx={{ width: 140 }}
          />
          <FormControlLabel
            control={<Switch checked={!!font.noSqueeze} onChange={(event) => set(index, { noSqueeze: event.target.checked || undefined })} />}
            label="Never narrow it"
          />
          <IconButton aria-label="Remove font" onClick={() => onChange(fonts.filter((_, at) => at !== index))}>
            <Icon path={mdiDeleteOutline.path} />
          </IconButton>
        </Stack>
      ))}
      <Box>
        <Button onClick={() => onChange([...fonts, { family: '' }])} disabled={fonts.length >= 40}>
          Add a font
        </Button>
      </Box>
    </Stack>
  )
}

function ViewFields(props: {
  view: DesignView
  choices: CatalogChoice[]
  onChange(next: DesignView): void
  /** A file for the view's artwork, or for one choice's artwork when `value` is named. */
  onArtwork(file: File, value?: string): void
  onRemove(): void
  uploading: boolean
}) {
  const { view, choices, onChange, onArtwork, onRemove, uploading } = props
  const set = (patch: Partial<DesignView>) => onChange({ ...view, ...patch })
  const input = useRef<HTMLInputElement | null>(null)
  const forValue = useRef<string | undefined>(undefined)
  const byChoice = view.artworkByChoice
  const followed = choices.find((entry) => entry.name === byChoice?.option)
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <TextField size="small" label="View name" value={view.name} onChange={(event) => set({ name: event.target.value })} sx={{ flex: 1 }} />
        <IconButton aria-label={`Remove ${view.name}`} onClick={onRemove}>
          <Icon path={mdiDeleteOutline.path} />
        </IconButton>
      </Stack>
      <Stack direction="row" spacing={1}>
        <TextField size="small" type="number" label="Width (in)" value={view.widthIn} onChange={(event) => set({ widthIn: Number(event.target.value) })} />
        <TextField size="small" type="number" label="Height (in)" value={view.heightIn} onChange={(event) => set({ heightIn: Number(event.target.value) })} />
        <TextField size="small" type="number" label="Bleed (in)" value={view.bleedIn} onChange={(event) => set({ bleedIn: Number(event.target.value) })} />
      </Stack>
      <input
        ref={input}
        type="file"
        hidden
        accept="image/svg+xml,image/png,image/jpeg"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) onArtwork(file, forValue.current)
          event.target.value = ''
        }}
      />
      <Button
        variant="outlined"
        disabled={uploading}
        onClick={() => {
          forValue.current = undefined
          input.current?.click()
        }}
      >
        {uploading ? 'Adding…' : view.artworkFileId ? 'Replace artwork' : 'Add artwork (SVG, PNG or JPEG)'}
      </Button>
      <TextField
        select
        size="small"
        label="Artwork changes with"
        value={byChoice?.option ?? ''}
        onChange={(event) => set({ artworkByChoice: event.target.value ? { option: event.target.value, files: {} } : undefined })}
        helperText="A colorway or material the shopper picks: give each choice its own artwork. Choices with none show the artwork above."
      >
        <MenuItem value="">Nothing: the same artwork for every choice</MenuItem>
        {choices.map((entry) => (
          <MenuItem key={entry.name} value={entry.name}>
            {entry.name}
          </MenuItem>
        ))}
      </TextField>
      {byChoice &&
        (followed?.values ?? Object.keys(byChoice.files)).map((value) => (
          <Stack key={value} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="body2" sx={{ flex: 1 }}>
              {value}
            </Typography>
            <Button
              size="small"
              variant={byChoice.files[value] ? 'text' : 'outlined'}
              disabled={uploading}
              onClick={() => {
                forValue.current = value
                input.current?.click()
              }}
            >
              {byChoice.files[value] ? 'Replace' : 'Add artwork'}
            </Button>
          </Stack>
        ))}
      <ShowWhenField value={view.showWhen} choices={choices} onChange={(showWhen) => set({ showWhen })} />
    </Stack>
  )
}

/**
 * Whether the shop prints in CMYK (AGL-4350), and by whose profile. A profile
 * is read here, once, into the small table the template keeps.
 */
function PrintColorSettings(props: { value: DesignPrintColors | undefined; onChange(next: DesignPrintColors | undefined): void }) {
  const { value, onChange } = props
  const input = useRef<HTMLInputElement | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const read = async (file: File) => {
    setReading(true)
    setError(null)
    try {
      const profile = readPrintProfile(await file.arrayBuffer())
      if ('error' in profile) setError(profile.error)
      else onChange({ mode: 'cmyk', profile: { name: profile.name, table: printTableOf(profile) } })
    } catch {
      setError(NOT_A_PROFILE)
    } finally {
      setReading(false)
    }
  }
  return (
    <Stack spacing={1}>
      <FormControlLabel
        control={<Switch checked={!!value} onChange={(event) => onChange(event.target.checked ? { mode: 'cmyk' } : undefined)} />}
        label="We print in CMYK"
      />
      <Typography variant="body2" color="text.secondary">
        A color a shopper picks moves to the closest one you can print, so they see about what they get. Orders and print packs name every color by its
        CMYK values. Your artwork and palette colors look the same as before.
      </Typography>
      {value && (
        <>
          <Typography variant="body2">{value.profile ? `Your profile: ${value.profile.name}` : 'The standard profile, for coated stock'}</Typography>
          <input
            ref={input}
            type="file"
            hidden
            aria-label="CMYK profile"
            accept=".icc,.icm"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void read(file)
            }}
          />
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Button size="small" variant="outlined" disabled={reading} onClick={() => input.current?.click()}>
              {reading ? 'Reading…' : value.profile ? 'Replace the profile' : 'Use your own profile'}
            </Button>
            {value.profile && (
              <Button size="small" onClick={() => onChange({ mode: 'cmyk' })}>
                Use the standard profile
              </Button>
            )}
          </Stack>
          <Typography variant="caption" color="text.secondary">
            Your printer can give you their CMYK ICC profile (.icc or .icm). Screens differ, so a color is close, never exact.
          </Typography>
        </>
      )}
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  )
}

/** A palette color's ink as the shop types it: four numbers, in any wording. Empty, they are worked out. */
function CmykField(props: { name: string; value: Cmyk | undefined; workedOut: Cmyk; onChange(next: Cmyk | undefined): void }) {
  const { name, value, workedOut, onChange } = props
  const [typed, setTyped] = useState(value ? cmykWords(value) : '')
  const [wrong, setWrong] = useState(false)
  return (
    <TextField
      size="small"
      label="CMYK"
      value={typed}
      placeholder={cmykWords(workedOut)}
      error={wrong}
      helperText={wrong ? 'Four numbers from 0 to 100' : undefined}
      onChange={(event) => {
        const words = event.target.value
        setTyped(words)
        const parts = (words.match(/\d+(\.\d+)?/g) ?? []).map(Number)
        const next = parts.length === 4 && parts.every((part) => part <= 100) ? cleanCmyk(parts) : undefined
        setWrong(!!words.trim() && !next)
        onChange(next)
      }}
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-label': `${name} CMYK` } }}
      sx={{ width: { xs: '100%', sm: 190 } }}
    />
  )
}

function PaletteFields(props: { palette: DesignPalette; print: DesignPrintColors | undefined; onChange(next: DesignPalette): void; onRemove(): void }) {
  const { palette, print, onChange, onRemove } = props
  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <TextField size="small" label="Palette name" value={palette.name} onChange={(event) => onChange({ ...palette, name: event.target.value })} sx={{ flex: 1 }} />
        <IconButton aria-label={`Remove ${palette.name}`} onClick={onRemove}>
          <Icon path={mdiDeleteOutline.path} />
        </IconButton>
      </Stack>
      {palette.colors.map((color, index) => (
        <Stack key={index} direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: { xs: 'wrap', sm: 'nowrap' } }}>
          <input
            type="color"
            aria-label={`${color.name} color`}
            value={color.hex}
            onChange={(event) =>
              onChange({ ...palette, colors: palette.colors.map((entry, at) => (at === index ? { ...entry, hex: event.target.value } : entry)) })
            }
            style={{ width: 40, height: 32, border: 'none', background: 'none' }}
          />
          <TextField
            size="small"
            label="Color name"
            value={color.name}
            onChange={(event) =>
              onChange({ ...palette, colors: palette.colors.map((entry, at) => (at === index ? { ...entry, name: event.target.value } : entry)) })
            }
            sx={{ flex: 1 }}
          />
          {print && (
            <CmykField
              // Its own words again when the colors around it move up.
              key={palette.colors.length}
              name={color.name}
              value={color.cmyk}
              workedOut={printedColor(print, color.hex).cmyk}
              onChange={(cmyk) => onChange({ ...palette, colors: palette.colors.map((entry, at) => (at === index ? { ...entry, cmyk } : entry)) })}
            />
          )}
          <IconButton aria-label={`Remove ${color.name}`} onClick={() => onChange({ ...palette, colors: palette.colors.filter((_, at) => at !== index) })}>
            <Icon path={mdiDeleteOutline.path} />
          </IconButton>
        </Stack>
      ))}
      <Button
        size="small"
        disabled={palette.colors.length >= DESIGN_TEMPLATE_LIMITS.colors}
        onClick={() => onChange({ ...palette, colors: [...palette.colors, { name: 'New color', hex: '#000000' }] })}
      >
        Add a color
      </Button>
    </Stack>
  )
}

export interface TemplateEditorProps {
  hostId: string
  storage: PluginStorage
  record: PluginRecordView
  onSaved(record: PluginRecordView): void
  onClose(): void
}

/** One template: its products, its views and their zones, its palettes (AGL-4288). */
export function TemplateEditor(props: TemplateEditorProps) {
  const { hostId, storage, record, onSaved, onClose } = props
  const [template, setTemplate] = useState<DesignTemplateData>(() => cleanDesignTemplate(record.data))
  const [published, setPublished] = useState(record.published)
  const [tab, setTab] = useState<'views' | 'colors' | 'settings'>('views')
  const [viewId, setViewId] = useState<string | null>(template.views[0]?.id ?? null)
  const [zoneId, setZoneId] = useState<string | null>(null)
  // The value a zone placed by a choice is being placed for (AGL-4333).
  const [placingFor, setPlacingFor] = useState<string | null>(null)
  const [artwork, setArtwork] = useState<Record<string, string>>({})
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const { products } = useCatalogProducts(hostId)
  const choices = useMemo(() => catalogChoices(products, template.productIds), [products, template.productIds])

  const update = (next: DesignTemplateData) => {
    setTemplate(next)
    setDirty(true)
  }

  // Each view's artwork, read as the member (a draft's files are not public).
  const artworkKey = template.views.map((view) => viewArtworkFileIds(view).join('+')).join(',')
  useEffect(() => {
    let live = true
    const urls: string[] = []
    void (async () => {
      const next: Record<string, string> = {}
      for (const fileId of template.views.flatMap(viewArtworkFileIds)) {
        const blob = await storage.readFile(record.id, fileId)
        if (!blob) continue
        const url = URL.createObjectURL(blob)
        urls.push(url)
        next[fileId] = url
      }
      if (live) setArtwork(next)
    })()
    return () => {
      live = false
      for (const url of urls) URL.revokeObjectURL(url)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artworkKey, record.id, storage])

  const view = template.views.find((entry) => entry.id === viewId) ?? template.views[0] ?? null
  const viewZones = view ? template.zones.filter((zone) => zone.viewId === view.id) : []
  const zone = viewZones.find((entry) => entry.id === zoneId) ?? null
  // The picked zone drawn where it prints for the value being placed.
  const placing = zone?.placeByChoice && placingFor ? zone.placeByChoice.places[placingFor] ?? null : null
  const canvasZones = viewZones.map((entry) => (placing && entry.id === zone?.id ? { ...entry, ...placing } : entry))

  const setView = (next: DesignView) => update({ ...template, views: template.views.map((entry) => (entry.id === next.id ? next : entry)) })
  const setZone = (next: DesignZone) => update({ ...template, zones: template.zones.map((entry) => (entry.id === next.id ? next : entry)) })

  const addView = () => {
    const next: DesignView = { id: newId('v'), name: `View ${template.views.length + 1}`, widthIn: 12, heightIn: 12, bleedIn: 0.125 }
    update({ ...template, views: [...template.views, next] })
    setViewId(next.id)
  }
  const addZone = (kind: DesignZoneKind) => {
    if (!view) return
    const next: DesignZone = {
      id: newId('z'),
      viewId: view.id,
      kind,
      label: kind === 'number' ? 'Number' : kind === 'logo' ? 'Logo' : kind === 'color' ? 'Color' : kind === 'image' ? 'Picture' : 'Name',
      x: 0.3,
      y: 0.3,
      width: 0.4,
      height: kind === 'text' ? 0.12 : 0.25,
      rotation: 0,
      required: false,
      ...(kind === 'number' ? { maxLength: 3 } : kind === 'text' ? { maxLength: 20 } : kind === 'logo' ? { maxLogos: 1 } : {}),
    }
    update({ ...template, zones: [...template.zones, next] })
    setZoneId(next.id)
  }

  const uploadArtwork = async (file: File, value?: string) => {
    if (!view) return
    setUploading(true)
    setError(null)
    try {
      const sent = await storage.upload(record.id, file)
      if ('error' in sent) {
        setError(sent.error)
        return
      }
      if (value && view.artworkByChoice) {
        setView({ ...view, artworkByChoice: { ...view.artworkByChoice, files: { ...view.artworkByChoice.files, [value]: sent.file.id } } })
      } else {
        setView({ ...view, artworkFileId: sent.file.id })
      }
    } finally {
      setUploading(false)
    }
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const clean = cleanDesignTemplate(template)
      const answer = await storage.update(record.id, { data: clean as unknown as Record<string, unknown>, published })
      if ('error' in answer) {
        setError(answer.error)
        return
      }
      // Artwork no view uses any more is let go.
      const used = new Set(clean.views.flatMap(viewArtworkFileIds))
      for (const file of answer.value.files) if (!used.has(file.id)) void storage.removeFile(record.id, file.id)
      setTemplate(clean)
      setDirty(false)
      onSaved(answer.value)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
        <TextField label="Template name" value={template.name} onChange={(event) => update({ ...template, name: event.target.value })} sx={{ flex: 1 }} />
        <FormControlLabel
          control={
            <Switch
              checked={published}
              onChange={(event) => {
                setPublished(event.target.checked)
                setDirty(true)
              }}
            />
          }
          label={published ? 'Live on your site' : 'Draft'}
        />
        <Button onClick={onClose}>Back</Button>
        <Button variant="contained" disabled={saving || !dirty} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </Stack>
      <Autocomplete
        multiple
        options={products.map((product) => product.id)}
        getOptionLabel={(id) => products.find((product) => product.id === id)?.name ?? 'A product no longer in the store'}
        value={template.productIds}
        onChange={(_, productIds) => update({ ...template, productIds })}
        renderInput={(params) => (
          <TextField {...params} label="Products designed on this template" helperText="Put a Design Studio on these products’ page to use it." />
        )}
      />
      {error && <Alert severity="error">{error}</Alert>}
      <Tabs value={tab} onChange={(_, next) => setTab(next)}>
        <Tab value="views" label="Views and zones" />
        <Tab value="colors" label="Colors" />
        <Tab value="settings" label="Settings" />
      </Tabs>
      {tab === 'views' && (
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ alignItems: 'flex-start' }}>
          <Stack spacing={1} sx={{ width: { md: 220 }, flexShrink: 0 }}>
            {template.views.map((entry) => (
              <Button key={entry.id} variant={entry.id === view?.id ? 'contained' : 'text'} onClick={() => setViewId(entry.id)} sx={{ justifyContent: 'flex-start' }}>
                {entry.name}
              </Button>
            ))}
            <Button disabled={template.views.length >= DESIGN_TEMPLATE_LIMITS.views} onClick={addView}>
              Add a view
            </Button>
          </Stack>
          {view ? (
            <Stack spacing={2} sx={{ flex: 1, minWidth: 0 }}>
              <ZoneCanvas
                view={view}
                zones={canvasZones}
                artworkUrl={(() => {
                  // The default artwork, or the first choice's when there is none.
                  const fileId = view.artworkFileId ?? viewArtworkFileIds(view)[0]
                  return fileId ? artwork[fileId] ?? null : null
                })()}
                selectedZoneId={zone?.id ?? null}
                onSelect={(id) => {
                  if (id !== zoneId) setPlacingFor(null)
                  setZoneId(id)
                }}
                onChange={(id, box) => {
                  const current = template.zones.find((entry) => entry.id === id)
                  if (!current) return
                  if (current.placeByChoice && placingFor && id === zone?.id) {
                    const places = { ...current.placeByChoice.places, [placingFor]: { x: box.x, y: box.y, width: box.width, height: box.height } }
                    setZone({ ...current, placeByChoice: { option: current.placeByChoice.option, places } })
                  } else setZone({ ...current, ...box })
                }}
              />
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {(Object.keys(ZONE_KIND_LABELS) as DesignZoneKind[]).map((kind) => (
                  <Button key={kind} size="small" variant="outlined" disabled={template.zones.length >= DESIGN_TEMPLATE_LIMITS.zones} onClick={() => addZone(kind)}>
                    {`Add ${ZONE_KIND_LABELS[kind].split(' (')[0].toLowerCase()}`}
                  </Button>
                ))}
              </Stack>
              <Stack direction={{ xs: 'column', lg: 'row' }} spacing={2} sx={{ alignItems: 'flex-start' }}>
                <Card variant="outlined" sx={{ flex: 1, width: '100%' }}>
                  <CardContent>
                    <Typography variant="subtitle2" gutterBottom>
                      This view
                    </Typography>
                    <ViewFields
                      view={view}
                      choices={choices}
                      uploading={uploading}
                      onChange={setView}
                      onArtwork={(file) => void uploadArtwork(file)}
                      onRemove={() => {
                        update({
                          ...template,
                          views: template.views.filter((entry) => entry.id !== view.id),
                          zones: template.zones.filter((entry) => entry.viewId !== view.id),
                        })
                        setViewId(null)
                      }}
                    />
                  </CardContent>
                </Card>
                <Card variant="outlined" sx={{ flex: 1, width: '100%' }}>
                  <CardContent>
                    <Typography variant="subtitle2" gutterBottom>
                      {zone ? 'This zone' : 'Zones'}
                    </Typography>
                    {zone ? (
                      <ZoneFields
                        zone={zone}
                        zones={template.zones}
                        palettes={template.palettes}
                        choices={choices}
                        placingFor={placingFor}
                        onPlacingFor={setPlacingFor}
                        onChange={setZone}
                        onRemove={() => {
                          update({ ...template, zones: template.zones.filter((entry) => entry.id !== zone.id) })
                          setZoneId(null)
                        }}
                      />
                    ) : (
                      <Typography variant="body2" color="text.secondary">
                        {viewZones.length ? 'Pick a zone on the artwork to change it.' : 'Add a zone, then drag it where it prints.'}
                      </Typography>
                    )}
                  </CardContent>
                </Card>
              </Stack>
            </Stack>
          ) : (
            <Alert severity="info" sx={{ flex: 1 }}>
              Add a view for each printed piece: a shirt’s front and back, a car’s sides, a tent’s roof and walls.
            </Alert>
          )}
        </Stack>
      )}
      {tab === 'colors' && (
        <Stack spacing={2}>
          <Card variant="outlined">
            <CardContent>
              <PrintColorSettings value={template.printColors} onChange={(printColors) => update({ ...template, printColors })} />
            </CardContent>
          </Card>
          {template.palettes.map((palette) => (
            <Card key={palette.id} variant="outlined">
              <CardContent>
                <PaletteFields
                  palette={palette}
                  print={template.printColors}
                  onChange={(next) => update({ ...template, palettes: template.palettes.map((entry) => (entry.id === next.id ? next : entry)) })}
                  onRemove={() =>
                    update({
                      ...template,
                      palettes: template.palettes.filter((entry) => entry.id !== palette.id),
                      zones: template.zones.map((entry) => (entry.paletteId === palette.id ? { ...entry, paletteId: undefined, anyColor: undefined } : entry)),
                    })
                  }
                />
              </CardContent>
            </Card>
          ))}
          <Box>
            <Button
              disabled={template.palettes.length >= DESIGN_TEMPLATE_LIMITS.palettes}
              onClick={() => update({ ...template, palettes: [...template.palettes, { id: newId('p'), name: 'Colors', colors: [{ name: 'Black', hex: '#000000' }, { name: 'White', hex: '#ffffff' }] }] })}
            >
              Add a palette
            </Button>
          </Box>
        </Stack>
      )}
      {tab === 'settings' && (
        <Stack spacing={1}>
          <FormControlLabel
            control={<Switch checked={template.requireLogoRights} onChange={(event) => update({ ...template, requireLogoRights: event.target.checked })} />}
            label="Ask shoppers to confirm they may use the logos they upload"
          />
          <TextField
            size="small"
            type="number"
            label="Narrow words to (%)"
            value={Math.round((template.minSqueeze ?? DEFAULT_MIN_SQUEEZE) * 100)}
            onChange={(event) => update({ ...template, minSqueeze: Number(event.target.value) / 100 || undefined })}
            helperText="Words too wide for their zone are first narrowed down to this share of their width, then made smaller."
            slotProps={{ htmlInput: { min: 50, max: 100, step: 1 } }}
            sx={{ maxWidth: 360 }}
          />
          <Divider />
          <SavedNameSettings template={template} choices={choices} onChange={(savedName) => update({ ...template, savedName })} />
          <Divider />
          <FontSettings fonts={template.fonts ?? []} onChange={(fonts) => update({ ...template, fonts })} />
          <Divider />
          <Typography variant="body2" color="text.secondary">
            Prices never come from a template. A design is bought at the product’s price, with the options and add-ons the shopper chose.
          </Typography>
        </Stack>
      )}
    </Stack>
  )
}
