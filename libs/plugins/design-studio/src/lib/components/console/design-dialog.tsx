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

import type { PluginStorage } from '@aglyn/aglyn'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { designSummary } from '../../model/design'
import type { LoadedDesign } from './design-pack'

/** A design as the customer made it: its picture, what is on it, and its print pack. */
export function DesignDialog(props: {
  storage: PluginStorage
  open: LoadedDesign | null
  title?: string
  busy: boolean
  error?: string | null
  onDownload(design: LoadedDesign): void
  onClose(): void
}) {
  const { storage, open, title, busy, error, onDownload, onClose } = props
  return (
    <Dialog open={!!open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{title || open?.template.name || 'Design'}</DialogTitle>
      <DialogContent>
        {open && (
          <Stack spacing={2}>
            {open.record.files
              .filter((file) => file.name === 'preview.png')
              .slice(-1)
              .map((file) => (
                <Box
                  key={file.id}
                  component="img"
                  src={storage.fileUrl(open.record.id, file.id)}
                  alt={`${open.template.name} as the customer designed it`}
                  sx={{ width: '100%', maxHeight: 480, objectFit: 'contain', bgcolor: 'action.hover', borderRadius: 1 }}
                />
              ))}
            <Box>
              {designSummary(open.template, open.design).map((text) => (
                <Typography key={text} variant="body2">
                  {text}
                </Typography>
              ))}
            </Box>
            <Typography variant="caption" color="text.secondary">
              {open.design.logoRights ? 'The customer confirmed they may use the logos they sent.' : 'No logo rights confirmation on this design.'}
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        {open && (
          <Button variant="contained" disabled={busy} onClick={() => onDownload(open)}>
            {busy ? 'Making the print pack…' : 'Download print pack'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
