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
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useEffect, useState } from 'react'
import { DESIGNS_COLLECTION } from '../../constants/bundle-common'
import { designProductName, isCarted } from '../saved-designs'
import { DesignDialog } from './design-dialog'
import { downloadPack, loadDesign, type LoadedDesign } from './design-pack'

/** How many the page shows before Show more. */
const PAGE = 50
/** Plugin storage answers this many at most; fewer is the end of the list. */
const READ_SIZE = 200
/** The most reads one visit makes. */
const MOST_READS = 25

const PICTURE_BOX = { width: 72, height: 72, flexShrink: 0, borderRadius: 1, bgcolor: 'action.hover' }

const titleOf = (record: PluginRecordView) => record.line?.title || 'Custom design'

/** Every design shoppers saved, newest first, read a part at a time; `whole` is false when there are more than are read. */
async function everyDesign(storage: PluginStorage): Promise<{ records: PluginRecordView[]; whole: boolean } | { error: string }> {
  const found = new Map<string, PluginRecordView>()
  let after: string | undefined
  let whole = false
  for (let read = 0; read < MOST_READS && !whole; read += 1) {
    const answer = await storage.list(DESIGNS_COLLECTION, { includeDrafts: true, after })
    if ('error' in answer) return { error: answer.error }
    const fresh = answer.value.filter((record) => !found.has(record.id))
    for (const record of fresh) found.set(record.id, record)
    // A platform that does not read past the first ones answers them again.
    whole = !fresh.length || answer.value.length < READ_SIZE
    after = answer.value.map((record) => record.id).sort().pop()
  }
  // One with no line was only ever given a file: it was not saved.
  const records = [...found.values()].filter((record) => record.line).sort((a, b) => b.updatedAtMs - a.updatedAtMs)
  return { records, whole }
}

/**
 * The designs shoppers saved (AGL-4352): staff find one, open it as the
 * shopper made it, and delete one nobody ordered.
 */
export function SavedDesignsList(props: { storage: PluginStorage }) {
  const { storage } = props
  const [records, setRecords] = useState<PluginRecordView[] | null>(null)
  const [whole, setWhole] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [open, setOpen] = useState<LoadedDesign | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<PluginRecordView | null>(null)

  useEffect(() => {
    let live = true
    void everyDesign(storage).then((answer) => {
      if (!live) return
      if ('error' in answer) return setError(answer.error)
      setRecords(answer.records)
      setWhole(answer.whole)
    })
    return () => {
      live = false
    }
  }, [storage])

  const words = search.trim().toLowerCase()
  const matching = (records ?? []).filter((record) =>
    [titleOf(record), designProductName(record), ...(record.line?.summary ?? [])].join(' ').toLowerCase().includes(words),
  )

  const view = async (record: PluginRecordView) => {
    setBusy(record.id)
    setError(null)
    const loaded = await loadDesign(storage, record.id)
    setBusy(null)
    if (typeof loaded === 'string') setError(loaded)
    else setOpen(loaded)
  }
  const download = async (design: LoadedDesign) => {
    setBusy(design.record.id)
    setError(await downloadPack(storage, design, titleOf(design.record)))
    setBusy(null)
  }
  const remove = async (record: PluginRecordView) => {
    setBusy(record.id)
    setError(null)
    // An order may have taken it since the list was read: then it stays.
    const fresh = await storage.get(record.id)
    if (!('error' in fresh) && fresh.value.locked) {
      setRecords((current) => current?.map((entry) => (entry.id === record.id ? fresh.value : entry)) ?? null)
      setError(`${titleOf(record)} is on an order now, so it stays.`)
    } else {
      const answer = await storage.remove(record.id)
      if ('error' in answer && answer.code !== 'missing') setError(answer.error)
      else setRecords((current) => current?.filter((entry) => entry.id !== record.id) ?? null)
    }
    setBusy(null)
    setDeleting(null)
  }

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
        <Typography variant="body1" color="text.secondary" sx={{ flex: 1 }}>
          The designs shoppers saved or added to a cart. One on an order stays with its order.
        </Typography>
        {!!records?.length && (
          <TextField
            size="small"
            label="Find a design"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setShown(PAGE)
            }}
          />
        )}
      </Stack>
      {error && !open && <Alert severity="error">{error}</Alert>}
      {!records && !error && <CircularProgress aria-label="Loading saved designs" />}
      {records && !records.length && <Alert severity="info">No saved designs yet. They show here once a shopper saves one.</Alert>}
      {!!records?.length && !matching.length && <Typography color="text.secondary">No saved design has those words.</Typography>}
      {!whole && <Alert severity="info">This site has more saved designs than fit here, so some are not listed.</Alert>}
      <Stack spacing={1}>
        {matching.slice(0, shown).map((record) => {
          const name = titleOf(record)
          const picture = record.line?.previewFileId
          return (
            <Card key={record.id} variant="outlined">
              <CardContent sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'center' }}>
                {picture ? (
                  <Box component="img" src={storage.fileUrl(record.id, picture)} alt="" loading="lazy" sx={{ ...PICTURE_BOX, objectFit: 'contain' }} />
                ) : (
                  <Box sx={PICTURE_BOX} />
                )}
                <Box sx={{ flex: '1 1 14rem', minWidth: 0, overflowWrap: 'anywhere' }}>
                  <Typography variant="subtitle1">{name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {[designProductName(record), new Date(record.updatedAtMs).toLocaleString()].filter(Boolean).join(' · ')}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {record.line?.summary.join(' · ')}
                  </Typography>
                </Box>
                {record.locked ? <Chip size="small" color="success" label="Ordered" /> : isCarted(record) ? <Chip size="small" label="Added to a cart" /> : null}
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="outlined" disabled={!!busy} aria-label={`Open ${name}`} onClick={() => void view(record)}>
                    Open
                  </Button>
                  {!record.locked && (
                    <Button size="small" color="error" disabled={!!busy} aria-label={`Delete ${name}`} onClick={() => setDeleting(record)}>
                      Delete
                    </Button>
                  )}
                </Stack>
              </CardContent>
            </Card>
          )
        })}
      </Stack>
      {matching.length > shown && (
        <Box>
          <Button onClick={() => setShown((count) => count + PAGE)}>Show more</Button>
        </Box>
      )}
      <DesignDialog
        storage={storage}
        open={open}
        title={open ? titleOf(open.record) : undefined}
        busy={!!busy}
        error={error}
        onDownload={(design) => void download(design)}
        onClose={() => {
          setOpen(null)
          setError(null)
        }}
      />
      <Dialog open={!!deleting} onClose={() => setDeleting(null)}>
        <DialogTitle>{`Delete “${deleting ? titleOf(deleting) : ''}”?`}</DialogTitle>
        <DialogContent>
          <Typography>
            It leaves the shopper’s saved designs too, with the logos they added, and can’t be brought back.
            {deleting && isCarted(deleting) ? ' If it is still in their cart, they will have to design it again to buy it.' : ''}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => setDeleting(null)}>
            Keep it
          </Button>
          <Button color="error" variant="contained" disabled={!!busy} onClick={() => deleting && void remove(deleting)}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  )
}
