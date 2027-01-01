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

import { pluginStorageFor } from '@aglyn/aglyn'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import { useMemo, useState } from 'react'
import { STORAGE_PLUGIN_ID } from '../../constants/bundle-common'
import { DesignDialog } from './design-dialog'
import { downloadPack, loadDesign, type LoadedDesign } from './design-pack'

interface OrderLineProps {
  hostId: string
  line: {
    name: string
    lineItemId: number
    extensions?: ReadonlyArray<{ pluginId: string; ref: string; title: string; previewUrl: string | null }>
  }
  order: { id?: string; number?: string | number }
}

/**
 * Under an order line that carries a design (AGL-4288): see it as the
 * customer made it, and download the print pack for the shop.
 */
export function DesignOrderLine(props: OrderLineProps) {
  const { hostId, line, order } = props
  const designs = useMemo(() => (line.extensions ?? []).filter((entry) => entry.pluginId === STORAGE_PLUGIN_ID), [line.extensions])
  const storage = useMemo(() => (hostId ? pluginStorageFor(hostId, STORAGE_PLUGIN_ID) : null), [hostId])
  const [open, setOpen] = useState<LoadedDesign | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!designs.length || !storage) return null
  const orderLabel = `Order ${order.number ?? order.id ?? ''}, ${line.name}`.trim()

  const view = async (ref: string) => {
    setBusy(`view:${ref}`)
    setError(null)
    const loaded = await loadDesign(storage, ref)
    setBusy(null)
    if (typeof loaded === 'string') setError(loaded)
    else setOpen(loaded)
  }

  const download = async (ref: string) => {
    setBusy(`pack:${ref}`)
    setError(null)
    const loaded = await loadDesign(storage, ref)
    setError(typeof loaded === 'string' ? loaded : await downloadPack(storage, loaded, orderLabel))
    setBusy(null)
  }

  return (
    <Box sx={{ pl: 2, pt: 0.5 }}>
      {designs.map((entry) => (
        <Stack key={entry.ref} direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
          <Button size="small" variant="outlined" disabled={!!busy} onClick={() => void view(entry.ref)}>
            {busy === `view:${entry.ref}` ? 'Opening…' : 'Open design'}
          </Button>
          <Button size="small" variant="contained" disabled={!!busy} onClick={() => void download(entry.ref)}>
            {busy === `pack:${entry.ref}` ? 'Making the print pack…' : 'Download print pack'}
          </Button>
        </Stack>
      ))}
      {error && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {error}
        </Alert>
      )}
      <DesignDialog
        storage={storage}
        open={open}
        busy={!!busy}
        onDownload={(design) => void download(design.record.id)}
        onClose={() => setOpen(null)}
      />
    </Box>
  )
}
