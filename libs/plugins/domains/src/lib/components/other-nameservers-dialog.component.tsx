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

import { PLATFORM_BRAND_NAME } from '@aglyn/aglyn/app-utils/platform-brand'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useState } from 'react'
import { DOMAINS_API_ROUTES } from '../constants/bundle-common'
import { MAX_NAMESERVERS, nameserverListProblem, nameserverProblemCopy } from '../model/nameservers'
import { useDomainsFetch } from './domains-api'

/*
 * USE OTHER NAMESERVERS (AGL-4320): one field per nameserver the new DNS
 * provider lists, then a confirm that says what stops applying here.
 */

export interface OtherNameserversDialogProps {
  open: boolean
  orgId: string
  domain: string
  /** Whether the domain serves a site, which then depends on the new provider. */
  siteConnected: boolean
  /** Whether the domain's records are kept here today. */
  ours: boolean
  onClose: () => void
  onDone: (nameservers: string[]) => void
}

export function OtherNameserversDialog(props: OtherNameserversDialogProps) {
  const { open, orgId, domain, siteConnected, ours, onClose, onDone } = props
  const request = useDomainsFetch()
  const { enqueueSnackbar } = useSnackbar()
  const [names, setNames] = useState<string[]>(['', ''])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)

  const problem = nameserverListProblem(names, domain)

  const save = async () => {
    setTouched(true)
    if (problem) return
    setBusy(true)
    setError(null)
    try {
      const answer = await request<{ nameservers: string[] }>(DOMAINS_API_ROUTES.dns, {
        body: { orgId, domain, action: 'use-other-nameservers', nameservers: names },
      })
      enqueueSnackbar(`${domain} is moving to the new nameservers`, { variant: 'success', persist: false })
      onDone(answer.nameservers)
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{'Use other nameservers'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <Typography variant="body2">
            {'Enter the nameservers your DNS provider gives you, one in each box. They look like ns1.provider.com.'}
          </Typography>
          {names.map((name, index) => (
            <TextField
              key={index}
              label={`Nameserver ${index + 1}`}
              value={name}
              onChange={(event) => setNames((current) => current.map((value, at) => (at === index ? event.target.value : value)))}
              disabled={busy}
              size="small"
            />
          ))}
          {names.length < MAX_NAMESERVERS ? (
            <Button size="small" onClick={() => setNames((current) => [...current, ''])} disabled={busy} sx={{ alignSelf: 'flex-start' }}>
              {'Add another nameserver'}
            </Button>
          ) : null}
          {touched && problem ? <Alert severity="error">{nameserverProblemCopy(problem)}</Alert> : null}
          <Alert severity="warning">
            {ours
              ? `Your DNS records stop being kept here. Add the ones you need, such as email (MX) records, at the new provider first, or mail and other services stop working.`
              : `The records at your current DNS provider stop applying. Add the ones you need at the new provider first.`}
          </Alert>
          {siteConnected ? (
            <Typography variant="body2" color="text.secondary">
              {`Your site keeps loading at ${domain} only if the new provider points the domain at it. Copy the records the site needs from its Domain page.`}
            </Typography>
          ) : null}
          <Typography variant="body2" color="text.secondary">
            {`The change can take up to 48 hours to reach everyone. You can come back to ${PLATFORM_BRAND_NAME}’s nameservers at any time.`}
          </Typography>
          {error ? <Alert severity="error">{error}</Alert> : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {'Cancel'}
        </Button>
        <Button variant="contained" color="warning" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Use these nameservers'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
