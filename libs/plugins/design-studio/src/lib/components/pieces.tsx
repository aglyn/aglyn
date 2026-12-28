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

import { useLinkTarget, type PluginRecordView } from '@aglyn/aglyn'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { forwardRef, useEffect, useState } from 'react'
import { DESIGNS_COLLECTION } from '../constants/bundle-common'
import { cleanDesign, designSummary, liveZones } from '../model/design'
import { showsSample, studioCommandHandlers, studioWaiting, useCommandRef, useStudio } from './studio-context'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rest = { [key: string]: any }

type ButtonVariant = 'contained' | 'outlined' | 'text'
type ButtonSize = 'small' | 'medium' | 'large'

export interface DesignViewSwitcherProps extends Rest {
  /** How the side in front looks, and how the others look (AGL-4310). */
  selectedVariant?: ButtonVariant
  otherVariant?: ButtonVariant
  size?: ButtonSize
  /** Buttons share the row's width. */
  fullWidth?: boolean
  /**
   * The words on a first button that shows every side at once, such as
   * "All" (AGL-4312). Empty, there is no such button.
   */
  allLabel?: string
}

/** View Switcher (AGL-4288): one button per view the shopper's choices show. */
export const DesignViewSwitcher = forwardRef<HTMLDivElement, DesignViewSwitcherProps>((props, ref) => {
  const { selectedVariant = 'contained', otherVariant = 'outlined', size = 'small', fullWidth = false, allLabel, ...rest } = props
  const all = typeof allLabel === 'string' ? allLabel.trim() : ''
  const studio = useStudio()
  const views = studio?.views ?? []
  const shown = studioWaiting(studio) ? [] : showsSample(studio) && !views.length ? [{ id: 'front', name: 'Front' }, { id: 'back', name: 'Back' }] : views
  const rootRef = useCommandRef(ref, studioCommandHandlers(studio))
  return (
    <Box ref={rootRef} {...rest}>
      {/* Buttons, not a toggle group: a site's host shares the basic parts only. */}
      <Stack direction="row" spacing={1} role="group" aria-label="Which side to design" sx={{ flexWrap: 'wrap', gap: 1 }}>
        {all && shown.length > 1 && (
          <Button
            size={size}
            variant={studio?.showingAll ? selectedVariant : otherVariant}
            sx={fullWidth ? { flex: '1 1 0' } : undefined}
            aria-pressed={!!studio?.showingAll}
            onClick={() => studio?.showAll()}
          >
            {all}
          </Button>
        )}
        {shown.map((view) => {
          // With an All button, no single side is lit while every side shows.
          const current = !(all && studio?.showingAll) && (studio?.view?.id ?? 'front') === view.id
          return (
            <Button
              key={view.id}
              size={size}
              variant={current ? selectedVariant : otherVariant}
              sx={fullWidth ? { flex: '1 1 0' } : undefined}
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

export interface DesignChecklistProps extends Rest {
  /** A line above the list, such as "Before you add it to your cart" (AGL-4310). */
  heading?: string
  /** The box's color: a note, or a warning. */
  severity?: 'info' | 'warning'
}

/** Design Checklist (AGL-4288): what is still missing before the design can be bought. */
export const DesignChecklist = forwardRef<HTMLDivElement, DesignChecklistProps>((props, ref) => {
  const { heading, severity = 'info', ...rest } = props
  const studio = useStudio()
  if (studioWaiting(studio)) return null
  // On the canvas it always shows, so it can be picked and styled.
  const canvas = !studio || studio.sample
  const real = showsSample(studio) ? [] : (studio?.problems ?? [])
  const problems = real.length || !canvas ? real : ['Fill in Name.']
  if (!problems.length) return null
  return (
    <Box ref={ref} {...rest}>
      <Alert severity={severity}>
        {heading ? (
          <Typography variant="subtitle2" component="p" sx={{ mb: 0.5 }}>
            {heading}
          </Typography>
        ) : null}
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

export interface DesignSummaryProps extends Rest {
  /** A heading above the lines, such as "Your design" (AGL-4310). */
  heading?: string
}

/** Design Summary (AGL-4288): the design in words, as the order will read it. */
export const DesignSummary = forwardRef<HTMLDivElement, DesignSummaryProps>((props, ref) => {
  const { heading, ...rest } = props
  const studio = useStudio()
  const lines =
    studio?.template && studio.design
      ? designSummary(studio.template, cleanDesign(studio.design, studio.template))
      : showsSample(studio)
        ? ['Name: RILEY', 'Number: 23']
        : []
  return (
    <Box ref={ref} {...rest}>
      {heading ? <Typography variant="subtitle2">{heading}</Typography> : null}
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
  variant?: ButtonVariant
  size?: ButtonSize
  /** What shows once it is saved on this device (AGL-4310). */
  savedText?: string
  /** What shows once it is saved to the shopper's account (AGL-4346). */
  accountSavedText?: string
  /** The page the shopper signs in on: picked, or its address. With neither, sign-in is not offered. */
  screenId?: string
  href?: string
  /** The words that offer it, and the words on its button. */
  signInText?: string
  signInLabel?: string
}

/**
 * The offer to sign in under Save (AGL-4346), on a page a shopper who is not
 * signed in sees. The unfinished design is kept before they leave for it.
 */
function SignInOffer(props: { href: string; text?: string; label?: string; canvas: boolean; onLeave(): Promise<void> }) {
  const { href, text, label, canvas, onLeave } = props
  return (
    <Typography variant="caption" color="text.secondary" component="p">
      {text || 'Sign in to keep your designs on every device.'}{' '}
      <Button
        size="small"
        variant="text"
        href={canvas ? undefined : href}
        onClick={async (event) => {
          if (canvas || event.metaKey || event.ctrlKey || event.shiftKey) return
          event.preventDefault()
          await onLeave().catch(() => undefined)
          globalThis.location.assign(href)
        }}
      >
        {label || 'Sign in'}
      </Button>
    </Typography>
  )
}

/**
 * Save Design (AGL-4288): keeps the design in My designs, in the shopper's
 * account when they are signed in to the site and on this browser when not.
 */
export const DesignSave = forwardRef<HTMLDivElement, DesignSaveProps>((props, ref) => {
  const { label, variant = 'outlined', size = 'medium', savedText, accountSavedText, screenId, href, signInText, signInLabel, ...rest } = props
  const studio = useStudio()
  const signIn = useLinkTarget(screenId, href)
  const [error, setError] = useState<string | null>(null)
  const rootRef = useCommandRef(ref, studioCommandHandlers(studio))
  return (
    <Box ref={rootRef} {...rest}>
      <Stack spacing={1}>
        <Box>
          <Button
            variant={variant}
            size={size}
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
            {studio.signedIn
              ? accountSavedText || 'Saved to your account. Find it under My designs.'
              : savedText || 'Saved. Find it under My designs on this device.'}
          </Typography>
        )}
        {signIn.href && studio && !studio.signedIn && (
          <SignInOffer
            href={signIn.href}
            text={signInText}
            label={signInLabel}
            canvas={studio.sample || !!signIn.suppressNavigation}
            onLeave={studio.keepNow}
          />
        )}
        {error && <Alert severity="error">{error}</Alert>}
      </Stack>
    </Box>
  )
})
DesignSave.displayName = 'AglynDesignSave'

/**
 * My Designs (AGL-4288): the designs the shopper saved on the site, in their
 * account or on this browser, for the product in front. Opening one puts it back in the studio; one an order
 * already holds opens as a copy.
 */
export interface MyDesignsProps extends Rest {
  /** The heading above the list (AGL-4310). */
  heading?: string
  /** The words on each design's button. */
  openLabel?: string
  /** The shopper may name each design (AGL-4345). On unless turned off. */
  allowRename?: boolean
  /** The words on the button that names one. */
  renameLabel?: string
}

/** A design's name being changed, in place of its row. */
function RenameDesign(props: { name: string; onDone(name: string | null): Promise<string | null> }) {
  const { name, onDone } = props
  const [value, setValue] = useState(name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Stack
      component="form"
      spacing={1}
      sx={{ width: '100%', py: 1 }}
      onSubmit={async (event) => {
        event.preventDefault()
        setBusy(true)
        setError(await onDone(value))
        setBusy(false)
      }}
    >
      <TextField
        size="small"
        label="Design name"
        value={value}
        autoFocus
        fullWidth
        onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => event.target.select()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') void onDone(null)
        }}
        slotProps={{ htmlInput: { maxLength: 80 } }}
        error={!!error}
        helperText={error}
      />
      <Stack direction="row" spacing={1}>
        <Button type="submit" size="small" variant="contained" disabled={busy}>
          Save name
        </Button>
        <Button size="small" onClick={() => void onDone(null)}>
          Cancel
        </Button>
      </Stack>
    </Stack>
  )
}

export const MyDesigns = forwardRef<HTMLDivElement, MyDesignsProps>((props, ref) => {
  const { heading, openLabel, allowRename = true, renameLabel, ...rest } = props
  const studio = useStudio()
  const storage = studio?.storage
  const productId = studio?.product?.productId
  const version = studio?.designsVersion
  const [renaming, setRenaming] = useState<string | null>(null)
  const [records, setRecords] = useState<PluginRecordView[]>([])
  useEffect(() => {
    if (!storage || studio?.sample) return undefined
    let live = true
    void storage.mine(DESIGNS_COLLECTION).then((answer) => {
      if (!live || 'error' in answer) return
      // A record with no line was only ever given a file: it was not saved.
      setRecords(answer.value.filter((record) => record.line && (!productId || record.data['productId'] === productId)))
    })
    return () => {
      live = false
    }
  }, [storage, productId, version, studio?.sample])
  if (studio && !studio.sample && !records.length) return null
  return (
    <Box ref={ref} {...rest}>
      <Typography variant="subtitle2">{heading || 'My designs'}</Typography>
      <List dense>
        {(studio?.sample ? [] : records).map((record) => {
          const name = (record.data['title'] as string) || record.line?.title || 'My design'
          if (renaming === record.id) {
            return (
              <ListItem key={record.id} disablePadding>
                <RenameDesign
                  name={name}
                  onDone={async (next) => {
                    const problem = next === null || !studio ? null : await studio.rename(record, next)
                    if (!problem) setRenaming(null)
                    return problem
                  }}
                />
              </ListItem>
            )
          }
          return (
            // A row that wraps: a long name never sits under its buttons on a phone.
            <ListItem key={record.id} disablePadding sx={{ flexWrap: 'wrap', columnGap: 1 }}>
              <ListItemText
                sx={{ flex: '1 1 10rem', minWidth: 0, overflowWrap: 'anywhere' }}
                primary={name}
                secondary={`${record.locked ? 'Ordered · opens as a copy · ' : ''}${new Date(record.updatedAtMs).toLocaleDateString()}`}
              />
              <Stack direction="row" spacing={1}>
                {allowRename && !record.locked && (
                  <Button size="small" variant="text" aria-label={`${renameLabel || 'Rename'} ${name}`} onClick={() => setRenaming(record.id)}>
                    {renameLabel || 'Rename'}
                  </Button>
                )}
                <Button size="small" variant={record.id === studio?.recordId ? 'contained' : 'text'} onClick={() => studio?.open(record)}>
                  {record.id === studio?.recordId ? 'Editing' : openLabel || 'Open'}
                </Button>
              </Stack>
            </ListItem>
          )
        })}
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

export interface DesignUndoProps extends Rest {
  label?: string
  variant?: ButtonVariant
  size?: ButtonSize
}

/** Undo (AGL-4310): steps the design back one change. Greyed out until there is one. */
export const DesignUndo = forwardRef<HTMLDivElement, DesignUndoProps>((props, ref) => {
  const { label, variant = 'text', size = 'medium', ...rest } = props
  const studio = useStudio()
  const rootRef = useCommandRef(ref, studioCommandHandlers(studio))
  if (studioWaiting(studio)) return null
  return (
    <Box ref={rootRef} {...rest}>
      <Button variant={variant} size={size} disabled={!studio?.canUndo} onClick={() => studio?.undo()}>
        {label || 'Undo'}
      </Button>
    </Box>
  )
})
DesignUndo.displayName = 'AglynDesignUndo'

export interface DesignStartOverProps extends Rest {
  label?: string
  variant?: ButtonVariant
  size?: ButtonSize
  /** Ask first (the default): the shopper confirms before the design clears. */
  confirm?: boolean
  question?: string
  yesLabel?: string
  noLabel?: string
}

/**
 * Start Over (AGL-4310): clears the design back to how the template starts
 * it. Asks first, right where the button is, unless the store turns that
 * off; Undo brings the design back either way.
 */
export const DesignStartOver = forwardRef<HTMLDivElement, DesignStartOverProps>((props, ref) => {
  const { label, variant = 'text', size = 'medium', confirm = true, question, yesLabel, noLabel, ...rest } = props
  const studio = useStudio()
  const [asking, setAsking] = useState(false)
  const rootRef = useCommandRef(ref, studioCommandHandlers(studio))
  if (studioWaiting(studio)) return null
  const canvas = !studio || studio.sample
  const clear = () => {
    setAsking(false)
    studio?.startOver()
  }
  return (
    <Box ref={rootRef} {...rest}>
      {asking ? (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1 }} role="group" aria-label={label || 'Start over'}>
          <Typography variant="body2">{question || 'Clear your design and start over?'}</Typography>
          <Button variant="contained" color="error" size={size} onClick={clear}>
            {yesLabel || 'Start over'}
          </Button>
          <Button variant="text" size={size} onClick={() => setAsking(false)} autoFocus>
            {noLabel || 'Keep it'}
          </Button>
        </Stack>
      ) : (
        <Button
          variant={variant}
          size={size}
          disabled={!canvas && !studio?.started}
          onClick={() => (confirm ? setAsking(true) : clear())}
        >
          {label || 'Start over'}
        </Button>
      )}
    </Box>
  )
})
DesignStartOver.displayName = 'AglynDesignStartOver'
