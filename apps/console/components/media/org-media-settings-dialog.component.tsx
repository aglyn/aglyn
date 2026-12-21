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

'use client'

import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Stack,
} from '@mui/material'
import OrgDefaultSharingCard from './org-default-sharing-card.component'
import OrgMediaCompressionCard from './org-media-compression-card.component'

/**
 * The workspace's media settings, opened from Settings on the Library card
 * of the organization Media page: Default sharing for new media (AGL-1048,
 * AGL-3662) and Compress images on upload (AGL-4259).
 *
 * They were two cards stacked above the library, which put the library
 * itself below the fold. Each one saves the moment it is changed, as it did
 * as a card, so the dialog has nothing to submit and only closes.
 */
export function OrgMediaSettingsDialog(props: {
  open: boolean
  onClose: () => void
}) {
  const { open, onClose } = props
  return (
    <Dialog
      open={open}
      onClose={onClose}
      aria-labelledby="org-media-settings-title"
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle id="org-media-settings-title">{'Media settings'}</DialogTitle>
      <DialogContent>
        <Stack spacing={3} divider={<Divider flexItem />} sx={{ pt: 1 }}>
          <OrgDefaultSharingCard kind="media" bare />
          <OrgMediaCompressionCard bare />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{'Done'}</Button>
      </DialogActions>
    </Dialog>
  )
}
OrgMediaSettingsDialog.displayName = 'OrgMediaSettingsDialog'

export default OrgMediaSettingsDialog
