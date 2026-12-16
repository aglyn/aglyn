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
  SAMPLE_DATA_NOTE,
  readHostSampleData,
} from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { useUser } from '@aglyn/tenant-feature-instance'
import {
  Alert,
  AlertTitle,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from '@mui/material'
import { useSnackbar } from 'notistack'
import { useCallback, useState } from 'react'
import { usePermissionsOnHost } from '../hooks/use-permissions-on-host'

/**
 * The site dashboard's sample-data banner (AGL-4285): shown while the site
 * still holds the samples it was created with, saying what they are and that
 * nothing in them is sent, charged or shown on the live site, with the one
 * "Remove sample data" action.
 *
 * The action is offered to a member holding "Manage site settings"
 * (`site.manage`), the key the route checks; anyone else reads the banner
 * without the button. The banner goes when the site's record of its samples
 * does, which the route clears once every plugin removed its own.
 */
export default function SampleDataBanner(props: {
  hostId: string | null | undefined
  host: Readonly<Record<string, unknown>> | null | undefined
}) {
  const { hostId, host } = props
  const state = readHostSampleData(host)
  const permissions = usePermissionsOnHost(hostId)
  const canRemove = permissions.loaded && permissions.granted['site.manage'] === true
  const { data: user } = useUser()
  const { enqueueSnackbar } = useSnackbar()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const remove = useCallback(async () => {
    if (!hostId) return
    setBusy(true)
    try {
      const response = await authorizedFetch(user, '/api/hosts/sample-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostId }),
      })
      const payload = (await response.json().catch(() => null)) as { error?: string } | null
      if (!response.ok) {
        enqueueSnackbar(payload?.error ?? 'The sample data could not be removed. Try again.', { variant: 'error' })
        return
      }
      enqueueSnackbar('Sample data removed', { variant: 'success' })
      setConfirming(false)
    } catch (error) {
      console.error(error)
      enqueueSnackbar('The sample data could not be removed. Try again.', { variant: 'error' })
    } finally {
      setBusy(false)
    }
  }, [enqueueSnackbar, hostId, user])

  if (!state) return null
  const labels = (state.labels ?? []).map((label) => label.toLowerCase())

  return (
    <>
      <Alert
        severity="info"
        data-testid="sample-data-banner"
        action={
          canRemove ? (
            <Button color="inherit" size="small" onClick={() => setConfirming(true)}>
              {'Remove sample data'}
            </Button>
          ) : undefined
        }
      >
        <AlertTitle>{'This site has sample data'}</AlertTitle>
        {labels.length ? `Sample ${labels.join(', ')} are marked “Sample”. ` : null}
        {SAMPLE_DATA_NOTE}
      </Alert>
      <Dialog open={confirming} onClose={() => (busy ? undefined : setConfirming(false))}>
        <DialogTitle>{'Remove all sample data?'}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {
              'Every record still marked “Sample” on this site is deleted. Anything you edited and saved is yours and stays. This cannot be undone.'
            }
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setConfirming(false)}>
            {'Cancel'}
          </Button>
          <Button color="error" variant="contained" disabled={busy} onClick={() => void remove()}>
            {busy ? 'Removing…' : 'Remove sample data'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
