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

import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useMemo, useState } from 'react'
import { DOMAINS_API_ROUTES } from '../constants/bundle-common'
import { recordHostLabel, type DnsRecordView } from '../model/dns-records'
import {
  describePlannedRecord,
  EMAIL_PROVIDER_LABELS,
  EMAIL_PROVIDERS,
  invalidEmailSetup,
  planEmailSetup,
  type EmailProvider,
} from '../model/email-presets'
import { useDomainsFetch } from './domains-api'

/*
 * SET UP EMAIL (AGL-4319): pick the provider, see every record it adds,
 * replaces and leaves alone, confirm. The list is the same plan the route
 * carries out, so nothing is written that the owner didn't see first.
 */

export interface EmailSetupDialogProps {
  open: boolean
  orgId: string
  domain: string
  records: readonly DnsRecordView[]
  onClose: () => void
  /** Saved: close and show the new records. */
  onDone: () => void
  /** Refused part-way: show the records as they are now, dialog still open. */
  onRecordsChanged: () => void
}

export function EmailSetupDialog(props: EmailSetupDialogProps) {
  const { open, orgId, domain, records, onClose, onDone, onRecordsChanged } = props
  const request = useDomainsFetch()
  const { enqueueSnackbar } = useSnackbar()
  const [provider, setProvider] = useState<EmailProvider>('google-workspace')
  const [mailServer, setMailServer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const invalid = invalidEmailSetup({ provider, mailServer }, domain)
  const plan = useMemo(
    () => (invalid.length ? null : planEmailSetup({ provider, mailServer }, domain, records)),
    [invalid.length, provider, mailServer, domain, records],
  )
  const label = EMAIL_PROVIDER_LABELS[provider]

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      await request(DOMAINS_API_ROUTES.dns, {
        body: { orgId, domain, action: 'email-setup', provider, ...(provider === 'microsoft-365' ? { mailServer } : {}) },
      })
      enqueueSnackbar(`${label} email records added`, { variant: 'success', persist: false })
      onDone()
    } catch (caught) {
      setError((caught as Error).message)
      // Part of it may have been written; show the records as they are now.
      onRecordsChanged()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{'Set up email'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <Typography variant="body2">
            {`Adds the records your email provider needs so mail sent to @${domain} reaches its inboxes.`}
          </Typography>
          <RadioGroup
            aria-label="Email provider"
            value={provider}
            onChange={(event) => setProvider(event.target.value as EmailProvider)}
          >
            {EMAIL_PROVIDERS.map((id) => (
              <FormControlLabel key={id} value={id} control={<Radio size="small" />} label={EMAIL_PROVIDER_LABELS[id]} disabled={busy} />
            ))}
          </RadioGroup>
          {provider === 'microsoft-365' ? (
            <TextField
              label="Mail server address"
              value={mailServer}
              onChange={(event) => setMailServer(event.target.value)}
              disabled={busy}
              size="small"
              placeholder={`${domain.replace(/\./g, '-')}.mail.protection.outlook.com`}
              helperText="Copy it from the MX record on Microsoft 365’s domain setup page (“Points to address”)."
            />
          ) : null}
          {plan ? (
            <Stack spacing={1}>
              <Typography variant="subtitle2" component="h4">
                {'These records will be added'}
              </Typography>
              <Stack component="ul" spacing={0.5} sx={{ m: 0, pl: 2.5 }}>
                {plan.add.map((record) => (
                  <Typography key={`${record.type}-${record.name}-${record.value}`} component="li" variant="body2">
                    {describePlannedRecord(record, domain)}
                  </Typography>
                ))}
              </Stack>
              {plan.replace.length ? (
                <Alert severity="warning">
                  {`Your current mail servers (${plan.replace.map((record) => record.value).join(', ')}) will be removed, so mail goes to ${label} only.`}
                </Alert>
              ) : null}
              {plan.kept.map(({ reason, record }) => (
                <Alert key={record.id} severity="info">
                  {reason === 'spf-exists'
                    ? `${domain} already has a sender policy (SPF) record, so it’s kept. A domain can have only one: add ${label} to it by editing it, or ask whoever set it up.`
                    : `${recordHostLabel(record.name, domain)} already has a record, so it’s kept.`}
                </Alert>
              ))}
              <Typography variant="body2" color="text.secondary">
                {`${label} may also ask you to add a verification (TXT) record that’s unique to your account. Copy it from ${label}’s setup page and add it with Add record.`}
              </Typography>
            </Stack>
          ) : null}
          {error ? <Alert severity="error">{error}</Alert> : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {'Cancel'}
        </Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || !plan}>
          {busy ? 'Adding…' : 'Add records'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
