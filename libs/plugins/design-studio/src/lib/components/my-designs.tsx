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

import { useLinkTarget, useSite, type PluginRecordView, type PluginStorage } from '@aglyn/aglyn'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { forwardRef, useCallback, useEffect, useMemo, useState } from 'react'
import { LeaveButton } from './leave-button'
import { designHref, designPage, designProductName, isCarted, listedDesigns, nameDesign, removeDesign } from './saved-designs'
import { studioStorage, useStudio } from './studio-context'

export interface MyDesignsProps {
  /** The heading above the list (AGL-4310). */
  heading?: string
  /** The words on each design's button. */
  openLabel?: string
  /** The shopper may name each design (AGL-4345). On unless turned off. */
  allowRename?: boolean
  /** The words on the button that names one. */
  renameLabel?: string
  /** The shopper may delete a design (AGL-4352). On unless turned off. */
  allowDelete?: boolean
  /** The words on the button that deletes one, the question it asks, and the question's answers. */
  deleteLabel?: string
  deleteQuestion?: string
  deleteYesLabel?: string
  deleteNoLabel?: string
  /** What marks the design being edited while it has changes that are not saved (AGL-4351). */
  changesText?: string
  /** A picture of each design beside its name (AGL-4348). */
  showPictures?: boolean
  /** How many to list before the rest are one press away. Empty lists them all. */
  limit?: string | number
  /** The page that lists every design: picked, or its address. */
  screenId?: string
  href?: string
  /** The words on the button that shows the rest. */
  allLabel?: string
  /** Away from a studio, the page a design opens on instead of the one it was saved on. */
  designScreenId?: string
  designHref?: string
  /** Away from a studio, what a signed-in shopper with no designs reads. */
  emptyText?: string
  [key: string]: any // eslint-disable-line @typescript-eslint/no-explicit-any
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

/** The question before a design is deleted, in place of its row. */
function DeleteDesign(props: { question: string; note?: string; yes: string; no: string; onDone(sure: boolean): Promise<string | null> }) {
  const { question, note, yes, no, onDone } = props
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <Stack spacing={1} role="group" aria-label={question} sx={{ width: '100%', py: 1 }}>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
        {question}
      </Typography>
      {note && (
        <Typography variant="caption" color="text.secondary">
          {note}
        </Typography>
      )}
      <Stack direction="row" spacing={1}>
        <Button
          size="small"
          variant="contained"
          color="error"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            const problem = await onDone(true)
            // Gone, the row went with it.
            if (!problem) return
            setError(problem)
            setBusy(false)
          }}
        >
          {yes}
        </Button>
        <Button size="small" autoFocus disabled={busy} onClick={() => void onDone(false)}>
          {no}
        </Button>
      </Stack>
      {error && <Alert severity="error">{error}</Alert>}
    </Stack>
  )
}

/** The shopper's designs on a page with no studio, kept in step with their sign-in. */
function usePageDesigns(away: boolean): { storage: PluginStorage | null; signedIn: boolean; version: number; reload(): void } {
  const { hostId } = useSite()
  const storage = useMemo(() => (away ? studioStorage(hostId ?? '') : null), [away, hostId])
  const onSite = storage?.surface === 'console' ? null : storage
  const [signedIn, setSignedIn] = useState(false)
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((count) => count + 1), [])
  useEffect(() => {
    if (!onSite) return undefined
    setSignedIn(onSite.signedIn())
    return onSite.onSignInChange((now) => {
      setSignedIn(now)
      reload()
    })
  }, [onSite, reload])
  return { storage: onSite, signedIn, version, reload }
}

function DesignPicture(props: { src?: string }) {
  const box = { width: 56, height: 56, flexShrink: 0, borderRadius: 1, bgcolor: 'action.hover' }
  return props.src ? <Box component="img" src={props.src} alt="" loading="lazy" sx={{ ...box, objectFit: 'contain' }} /> : <Box sx={box} />
}

/**
 * My Designs (AGL-4288): the designs the shopper saved on the site, in their
 * account or on this browser. Inside a Design Studio it lists the ones for
 * the product in front, and opening one puts it back in the studio. On any
 * other page, such as the account page, it lists them all, and opening one
 * goes to the page it was made on (AGL-4348). One an order already holds
 * opens as a copy.
 */
export const MyDesigns = forwardRef<HTMLDivElement, MyDesignsProps>((props, ref) => {
  const {
    heading,
    openLabel,
    allowRename = true,
    renameLabel,
    allowDelete = true,
    deleteLabel,
    deleteQuestion,
    deleteYesLabel,
    deleteNoLabel,
    changesText,
    showPictures = false,
    limit,
    screenId,
    href,
    allLabel,
    designScreenId,
    designHref: designAddress,
    emptyText,
    ...rest
  } = props
  const studio = useStudio()
  const page = usePageDesigns(!studio)
  const every = useLinkTarget(screenId, href)
  const opensOn = useLinkTarget(designScreenId, designAddress)
  const storage = studio ? studio.storage : page.storage
  const sample = studio ? studio.sample : !storage
  const productId = studio?.product?.productId
  const version = studio ? studio.designsVersion : page.version
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [showingEvery, setShowingEvery] = useState(false)
  const [records, setRecords] = useState<PluginRecordView[] | null>(null)
  useEffect(() => {
    if (!storage || sample) return undefined
    let live = true
    void listedDesigns(storage).then((answer) => {
      if (!live || 'error' in answer) return
      setRecords(answer.value.filter((record) => !productId || record.data['productId'] === productId))
    })
    return () => {
      live = false
    }
  }, [storage, productId, version, sample])

  const saved = sample ? [] : records ?? []
  if (!sample && !saved.length && (studio || !records || !page.signedIn)) return null
  const most = Math.floor(Number(limit)) || 0
  const listed = most > 0 && !showingEvery ? saved.slice(0, most) : saved
  const canvas = sample || !!every.suppressNavigation

  const rename = async (record: PluginRecordView, title: string): Promise<string | null> => {
    if (studio) return studio.rename(record, title)
    if (!storage) return null
    const named = await nameDesign(storage, record, title)
    if ('error' in named) return named.error
    page.reload()
    return null
  }

  const remove = async (record: PluginRecordView): Promise<string | null> => {
    if (studio) return studio.remove(record)
    if (!storage) return null
    const gone = await removeDesign(storage, record)
    if ('error' in gone) return gone.error
    page.reload()
    return null
  }

  return (
    <Box ref={ref} {...rest}>
      <Typography variant="subtitle2">{heading || 'My designs'}</Typography>
      {!sample && !saved.length && (
        <Typography variant="body2" color="text.secondary">
          {emptyText || 'No saved designs yet.'}
        </Typography>
      )}
      <List dense>
        {listed.map((record) => {
          const name = (record.data['title'] as string) || record.line?.title || 'My design'
          if (renaming === record.id) {
            return (
              <ListItem key={record.id} disablePadding>
                <RenameDesign
                  name={name}
                  onDone={async (next) => {
                    const problem = next === null ? null : await rename(record, next)
                    if (!problem) setRenaming(null)
                    return problem
                  }}
                />
              </ListItem>
            )
          }
          if (deleting === record.id) {
            return (
              <ListItem key={record.id} disablePadding>
                <DeleteDesign
                  question={deleteQuestion || `Delete “${name}”?`}
                  note={record.locked ? 'Your order keeps it.' : isCarted(record) ? 'If it is in your cart, it stays there.' : undefined}
                  yes={deleteYesLabel || 'Delete'}
                  no={deleteNoLabel || 'Keep it'}
                  onDone={async (sure) => {
                    const problem = sure ? await remove(record) : null
                    if (!problem) {
                      setDeleting(null)
                      if (sure) setRecords((current) => current?.filter((entry) => entry.id !== record.id) ?? null)
                    }
                    return problem
                  }}
                />
              </ListItem>
            )
          }
          const picture = record.line?.previewFileId
          const goesTo = studio ? null : opensOn.href || designPage(record)
          const about = [
            studio?.unsaved && record.id === studio.recordId ? changesText || 'Unsaved changes' : '',
            record.locked ? 'Ordered · opens as a copy' : '',
            studio ? '' : designProductName(record),
            new Date(record.updatedAtMs).toLocaleDateString(),
          ]
          return (
            // A row that wraps: a long name never sits under its buttons on a phone.
            <ListItem key={record.id} disablePadding sx={{ flexWrap: 'wrap', columnGap: 1, ...(showPictures ? { py: 0.5 } : {}) }}>
              {showPictures && <DesignPicture src={picture ? storage?.fileUrl(record.id, picture) : undefined} />}
              <ListItemText
                sx={{ flex: '1 1 10rem', minWidth: 0, overflowWrap: 'anywhere' }}
                primary={name}
                secondary={about.filter(Boolean).join(' · ')}
              />
              <Stack direction="row" spacing={1}>
                {allowRename && !record.locked && (
                  <Button size="small" variant="text" aria-label={`${renameLabel || 'Rename'} ${name}`} onClick={() => setRenaming(record.id)}>
                    {renameLabel || 'Rename'}
                  </Button>
                )}
                {allowDelete && (
                  <Button size="small" variant="text" color="error" aria-label={`${deleteLabel || 'Delete'} ${name}`} onClick={() => setDeleting(record.id)}>
                    {deleteLabel || 'Delete'}
                  </Button>
                )}
                {studio && (
                  <Button size="small" variant={record.id === studio.recordId ? 'contained' : 'text'} onClick={() => studio.open(record)}>
                    {record.id === studio.recordId ? 'Editing' : openLabel || 'Open'}
                  </Button>
                )}
                {goesTo && (
                  <Button size="small" variant="text" aria-label={`${openLabel || 'Open'} ${name}`} href={designHref(goesTo, record.id)}>
                    {openLabel || 'Open'}
                  </Button>
                )}
              </Stack>
            </ListItem>
          )
        })}
        {sample && (
          <ListItem disablePadding sx={{ columnGap: 1 }}>
            {showPictures && <DesignPicture />}
            <ListItemText primary="Team jersey" secondary="Saved designs show here" />
          </ListItem>
        )}
      </List>
      {every.href ? (
        <LeaveButton href={every.href} canvas={canvas} onLeave={studio?.keepNow}>
          {allLabel || 'See all my designs'}
        </LeaveButton>
      ) : listed.length < saved.length ? (
        <Button size="small" variant="text" onClick={() => setShowingEvery(true)}>
          {allLabel || 'See all my designs'}
        </Button>
      ) : null}
    </Box>
  )
})
MyDesigns.displayName = 'AglynMyDesigns'
