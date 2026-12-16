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
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { forwardRef, useEffect, useState } from 'react'
import { DESIGNS_COLLECTION } from '../constants/bundle-common'
import { cleanDesign, designSummary, liveZones } from '../model/design'
import { showsSample, studioCommandHandlers, studioWaiting, useCommandRef, useStudio } from './studio-context'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rest = { [key: string]: any }

/** View Switcher (AGL-4288): one button per view the shopper's choices show. */
export const DesignViewSwitcher = forwardRef<HTMLDivElement, Rest>((props, ref) => {
  const studio = useStudio()
  const views = studio?.views ?? []
  const shown = studioWaiting(studio) ? [] : showsSample(studio) && !views.length ? [{ id: 'front', name: 'Front' }, { id: 'back', name: 'Back' }] : views
  const rootRef = useCommandRef(ref, studioCommandHandlers(studio))
  return (
    <Box ref={rootRef} {...props}>
      {/* Buttons, not a toggle group: a site's host shares the basic parts only. */}
      <Stack direction="row" spacing={1} role="group" aria-label="Which side to design" sx={{ flexWrap: 'wrap', gap: 1 }}>
        {shown.map((view) => {
          const current = (studio?.view?.id ?? 'front') === view.id
          return (
            <Button
              key={view.id}
              size="small"
              variant={current ? 'contained' : 'outlined'}
              aria-pressed={current}
              onClick={() => studio?.setView(view.id)}
            >
              {view.name}
            </Button>
          )
        })}
      </Stack>
    </Box>
  )
})
DesignViewSwitcher.displayName = 'AglynDesignViewSwitcher'

export interface DesignRightsProps extends Rest {
  /** The words beside the box. */
  label?: string
}

/**
 * Logo Rights (AGL-4288): the shopper confirms they may use the logos they
 * add. Shown only when the template asks and the design holds a logo.
 */
export const DesignRights = forwardRef<HTMLDivElement, DesignRightsProps>((props, ref) => {
  const { label, ...rest } = props
  const studio = useStudio()
  const template = studio?.template
  const design = studio?.design
  const words = label || 'I own these logos or have permission to print them.'
  const hasFiles =
    !!template &&
    !!design &&
    liveZones(template, design.choices).some((zone) => (zone.kind === 'logo' || zone.kind === 'image') && design.values[zone.id]?.fileIds?.length)
  // On the canvas it always shows, so it can be picked and styled.
  const canvas = !studio || studio.sample
  if (studioWaiting(studio)) return null
  if (!canvas && (!template?.requireLogoRights || !hasFiles)) return null
  return (
    <Box ref={ref} {...rest}>
      <FormControlLabel
        control={<Checkbox checked={!!design?.logoRights} onChange={(event) => studio?.setLogoRights(event.target.checked)} />}
        label={words}
      />
    </Box>
  )
})
DesignRights.displayName = 'AglynDesignRights'

/** Design Checklist (AGL-4288): what is still missing before the design can be bought. */
export const DesignChecklist = forwardRef<HTMLDivElement, Rest>((props, ref) => {
  const studio = useStudio()
  if (studioWaiting(studio)) return null
  // On the canvas it always shows, so it can be picked and styled.
  const canvas = !studio || studio.sample
  const real = showsSample(studio) ? [] : (studio?.problems ?? [])
  const problems = real.length || !canvas ? real : ['Fill in Name.']
  if (!problems.length) return null
  return (
    <Box ref={ref} {...props}>
      <Alert severity="info">
        <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2 }}>
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </Stack>
      </Alert>
    </Box>
  )
})
DesignChecklist.displayName = 'AglynDesignChecklist'

/** Design Summary (AGL-4288): the design in words, as the order will read it. */
export const DesignSummary = forwardRef<HTMLDivElement, Rest>((props, ref) => {
  const studio = useStudio()
  const lines =
    studio?.template && studio.design
      ? designSummary(studio.template, cleanDesign(studio.design, studio.template))
      : showsSample(studio)
        ? ['Name: RILEY', 'Number: 23']
        : []
  return (
    <Box ref={ref} {...props}>
      {lines.map((line) => (
        <Typography key={line} variant="body2">
          {line}
        </Typography>
      ))}
    </Box>
  )
})
DesignSummary.displayName = 'AglynDesignSummary'

export interface DesignSaveProps extends Rest {
  label?: string
  variant?: 'contained' | 'outlined' | 'text'
}

/** Save Design (AGL-4288): keeps the design in My designs on this browser. */
export const DesignSave = forwardRef<HTMLDivElement, DesignSaveProps>((props, ref) => {
  const { label, variant = 'outlined', ...rest } = props
  const studio = useStudio()
  const [error, setError] = useState<string | null>(null)
  const rootRef = useCommandRef(ref, studioCommandHandlers(studio))
  return (
    <Box ref={rootRef} {...rest}>
      <Stack spacing={1}>
        <Box>
          <Button
            variant={variant}
            disabled={!studio || studio.saving || studio.status !== 'ready'}
            onClick={async () => {
              if (!studio) return
              setError(await studio.save())
            }}
          >
            {studio?.saving ? 'Saving…' : label || 'Save design'}
          </Button>
        </Box>
        {studio?.savedAt && !error && (
          <Typography variant="caption" color="text.secondary">
            Saved. Find it under My designs on this device.
          </Typography>
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </Stack>
    </Box>
  )
})
DesignSave.displayName = 'AglynDesignSave'

/**
 * My Designs (AGL-4288): the designs this browser saved on the site, for the
 * product in front. Opening one puts it back in the studio; one an order
 * already holds opens as a copy.
 */
export const MyDesigns = forwardRef<HTMLDivElement, Rest>((props, ref) => {
  const studio = useStudio()
  const storage = studio?.storage
  const productId = studio?.product?.productId
  const savedAt = studio?.savedAt
  const [records, setRecords] = useState<PluginRecordView[]>([])
  useEffect(() => {
    if (!storage || studio?.sample) return undefined
    let live = true
    void storage.mine(DESIGNS_COLLECTION).then((answer) => {
      if (!live || 'error' in answer) return
      setRecords(answer.value.filter((record) => !productId || record.data['productId'] === productId))
    })
    return () => {
      live = false
    }
  }, [storage, productId, savedAt, studio?.sample])
  if (studio && !studio.sample && !records.length) return null
  return (
    <Box ref={ref} {...props}>
      <Typography variant="subtitle2">My designs</Typography>
      <List dense>
        {(studio?.sample ? [] : records).map((record) => (
          <ListItem
            key={record.id}
            disablePadding
            secondaryAction={
              <Button size="small" variant={record.id === studio?.recordId ? 'contained' : 'text'} onClick={() => studio?.open(record)}>
                {record.id === studio?.recordId ? 'Editing' : 'Open'}
              </Button>
            }
          >
            <ListItemText
              primary={(record.data['title'] as string) || record.line?.title || 'My design'}
              secondary={`${record.locked ? 'Ordered · opens as a copy · ' : ''}${new Date(record.updatedAtMs).toLocaleDateString()}`}
            />
          </ListItem>
        ))}
        {(!studio || studio.sample) && (
          <ListItem disablePadding>
            <ListItemText primary="Team jersey" secondary="Saved designs show here" />
          </ListItem>
        )}
      </List>
    </Box>
  )
})
MyDesigns.displayName = 'AglynMyDesigns'
