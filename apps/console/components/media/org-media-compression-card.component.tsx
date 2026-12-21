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
  compressesImagesOnUpload,
  MEDIA_COMPRESS_ON_UPLOAD_FIELD,
  MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION,
} from '@aglyn/aglyn/app-utils/media-upload-compression'
import { permissionRefusalText } from '@aglyn/aglyn/app-utils/org-permissions'
import { CardDisplay } from '@aglyn/shared-ui-jsx'
import { BlockedControl } from '@aglyn/shared-ui-jsx/components/blocked-control.component'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  FormControlLabel,
  FormHelperText,
  Skeleton,
  Stack,
  Switch,
  Typography,
} from '@mui/material'
import { useState } from 'react'
import { docsHelp } from '../../constants/docs-links'
import useCurrentOrg from '../../hooks/use-current-org'
import useOrgPermissions from '../../hooks/use-org-permissions'
import useOrgSettingsRequest from '../../hooks/use-org-settings-request'

/** What each state does, said beside the switch. */
export const MEDIA_COMPRESSION_ON_TEXT =
  'On: images (JPEG, PNG, WebP) are resized to at most 2560 pixels on their ' +
  'longest side and compressed when you upload them. Details such as the ' +
  'title, caption, creator and copyright are kept; the location is removed.'
export const MEDIA_COMPRESSION_OFF_TEXT =
  'Off: files are stored exactly as uploaded, which uses more storage.'

/**
 * The workspace's "Compress images on upload" (AGL-4259), on the
 * organization Media page, in the Library card's Settings dialog beside
 * Default sharing.
 *
 * Changing it asks "Organization settings" and "Upload images without
 * compression" (`org.uploadUncompressedMedia`) — the permissions the route
 * checks, never a role, so a custom role or a member's own permissions move
 * this control the way they move the server. The value is read from the org
 * document with `compressesImagesOnUpload`, the same reader every upload
 * door uses, so the switch and the behavior cannot disagree.
 */
export function OrgMediaCompressionCard(props: {
  /** Without a card around it, for the Media settings dialog. */
  bare?: boolean
}) {
  const { org, ready: orgReady } = useCurrentOrg()
  const { enqueueSnackbar } = useSnackbar()
  const settingsRequest = useOrgSettingsRequest()
  const orgPermissions = useOrgPermissions()
  const missing = !orgPermissions.can('org.settings')
    ? 'org.settings'
    : !orgPermissions.can(MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION)
      ? MEDIA_UPLOAD_UNCOMPRESSED_PERMISSION
      : null
  const canManage = orgPermissions.loaded && !missing
  const refused = orgPermissions.loaded && Boolean(missing)
  const [busy, setBusy] = useState(false)
  const compress = compressesImagesOnUpload(org as never)

  const handleChange = async (next: boolean) => {
    setBusy(true)
    try {
      await settingsRequest({
        action: 'set-compress-images-on-upload',
        [MEDIA_COMPRESS_ON_UPLOAD_FIELD]: next,
      })
      enqueueSnackbar(
        next ? 'Images will be compressed on upload' : 'Images will be stored as uploaded',
        { variant: 'success', persist: false },
      )
    } catch (error: any) {
      enqueueSnackbar(error?.message ?? 'Saving the setting failed', { variant: 'error' })
    } finally {
      setBusy(false)
    }
  }

  const control = (
    <Stack spacing={1} sx={{ maxWidth: 560 }}>
      {!orgReady ? (
        <Skeleton variant="rounded" height={40} />
      ) : (
        <BlockedControl
          blocked={refused}
          reason={permissionRefusalText(missing ?? 'org.settings')}
        >
          <FormControlLabel
            control={
              <Switch
                checked={compress}
                disabled={!canManage || busy}
                onChange={(event) => void handleChange(event.target.checked)}
              />
            }
            label="Compress images on upload"
          />
        </BlockedControl>
      )}
      <FormHelperText sx={{ mt: 0 }}>{MEDIA_COMPRESSION_ON_TEXT}</FormHelperText>
      <FormHelperText sx={{ mt: 0 }}>
        {MEDIA_COMPRESSION_OFF_TEXT + ' Only affects images uploaded from now on.'}
      </FormHelperText>
    </Stack>
  )

  if (props.bare) {
    return (
      <Stack spacing={1} component="section">
        <Typography variant="subtitle1" component="h3">
          {'Image compression'}
        </Typography>
        {control}
      </Stack>
    )
  }

  return (
    <CardDisplay
      header="Image compression"
      help={docsHelp('media', {
        anchor: '#compress-images-on-upload',
        excerpt:
          'Decides whether new images are resized and compressed when they ' +
          'are uploaded. Files already in the library are not changed.',
      })}
      contentGutterX
      contentGutterY
      sx={{ mb: 3 }}
    >
      {control}
    </CardDisplay>
  )
}
OrgMediaCompressionCard.displayName = 'OrgMediaCompressionCard'

export default OrgMediaCompressionCard
