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

import type { AglynOrgBilling } from '@aglyn/aglyn'
import { describeBundle } from '@aglyn/aglyn/app-utils/bundle-intent'
import { buildFeeDraftProblem, withBuildFee } from '@aglyn/aglyn/app-utils/build-fee'
import { isLiveSubscriptionStatus } from '@aglyn/aglyn/app-utils/org-billing-doc'
import {
  readUpgradeProposal,
  UPGRADE_PROPOSAL_NOTE_MAX,
  upgradeProposalSummary,
} from '@aglyn/aglyn/app-utils/upgrade-proposal'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { useUser } from '@aglyn/tenant-feature-instance'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material'
import { useState } from 'react'
import {
  bundleDraftBody,
  bundleDraftFromProposal,
  DEFAULT_BUNDLE_DRAFT,
  StaffBundleFields,
  type BundleDraft,
} from './staff-bundle-fields.component'
import { StaffBuildFeeFields } from './staff-build-fee-fields.component'

const ASK_TO_UPGRADE_HELP =
  "The owner is emailed, and the workspace's billing managers see " +
  'the plan, with its add-ons, cadence and coupon, on the org ' +
  'home and on Billing, preselected, until a subscription is ' +
  'live. A sales-trial comp clears itself when they subscribe. ' +
  'For a workspace that already subscribes, propose another plan ' +
  'or cadence: it stands until they switch to it, its coupon ' +
  'replaces their current discount on the switch, and add-ons ' +
  'are bought from Billing’s add-ons card as usual.'

export interface StaffOrgUpgradeProposalProps {
  orgId: string
  /** The org document as the staff page read it — the proposal rides on it. */
  org?: Partial<AglynOrgBilling> | null
  /** Called after a propose or withdraw, so the page re-reads the org. */
  onChanged?: () => void
}

/**
 * Ask a workspace to upgrade, or withdraw the ask (AGL-3466) — on the staff
 * organization page and the staff site page.
 *
 * The step after the evaluation: a client handed a workspace looks around
 * first, with no upgrade asked of them, and staff decide when to ask.
 * Proposing emails the owner and puts a card with the plan preselected in
 * front of the workspace's billing managers until a subscription is live.
 * A comp granted for the evaluation can stay on: the client can still start
 * the subscription for the very tier they are comped on, and the trial comp
 * clears itself when they do. A workspace that already subscribes can be
 * asked to change plan or cadence (AGL-4160); its card stands until the
 * subscription moves to it, and the coupon is applied to the switch.
 *
 * A standing proposal can be CHANGED in place (AGL-4278): the dialog opens on
 * what is stored, and saving emails nobody. Withdrawing and proposing again
 * mails the owner a second time, which is what this is for avoiding.
 */
export function StaffOrgUpgradeProposal(props: StaffOrgUpgradeProposalProps) {
  const { orgId, org, onChanged } = props
  const { data: user } = useUser()
  const { enqueueSnackbar } = useSnackbar()
  const standing = readUpgradeProposal(org)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<BundleDraft>(DEFAULT_BUNDLE_DRAFT)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  // Whether the dialog is changing the standing proposal rather than asking.
  const [revising, setRevising] = useState(false)
  // A change mails nobody unless staff turn this on.
  const [notify, setNotify] = useState(false)
  // A subscriber is asked to CHANGE plan (AGL-4160): its first invoice is
  // behind it, so no build fee can ride the proposal (AGL-4244).
  const subscriptionLive = isLiveSubscriptionStatus(org?.billingStatus)

  const call = async (body: Record<string, unknown>): Promise<Record<string, unknown> | null> => {
    setBusy(true)
    try {
      const response = await authorizedFetch(user, '/api/admin/org-upgrade-proposal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, ...body }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        enqueueSnackbar(payload?.error ?? 'The request failed', {
          variant: 'warning',
          persist: false,
        })
        return null
      }
      return payload
    } finally {
      setBusy(false)
    }
  }

  const propose = async () => {
    const drafted = bundleDraftBody(draft)
    // A paying workspace's fee is refused by the server; it is never sent.
    const { buildFee, ...rest } = drafted
    const bundle = subscriptionLive ? rest : drafted
    const payload = await call({ action: 'propose', ...bundle, note })
    if (!payload) return
    const what = withBuildFee(describeBundle(bundle), subscriptionLive ? null : (buildFee ?? null))
    enqueueSnackbar(
      payload['emailed']
        ? `Proposed ${what} — the owner was emailed`
        : `Proposed ${what} — no email went out; they will see it in the console`,
      { variant: 'success' },
    )
    setOpen(false)
    setNote('')
    onChanged?.()
  }

  const openChange = () => {
    if (!standing) return
    setDraft(bundleDraftFromProposal(standing))
    setNote(standing.note ?? '')
    setRevising(true)
    setNotify(false)
    setOpen(true)
  }

  const revise = async () => {
    const drafted = bundleDraftBody(draft)
    const { buildFee, ...rest } = drafted
    const bundle = subscriptionLive ? rest : drafted
    const payload = await call({ action: 'revise', ...bundle, note, ...(notify ? { notify: true } : {}) })
    if (!payload) return
    const what = withBuildFee(describeBundle(bundle), subscriptionLive ? null : (buildFee ?? null))
    enqueueSnackbar(
      payload['emailed']
        ? `Proposal changed to ${what}. The current owner was emailed`
        : `Proposal changed to ${what}. No email was sent`,
      { variant: 'success' },
    )
    setOpen(false)
    setNote('')
    onChanged?.()
  }

  const withdraw = async () => {
    if (!(await call({ action: 'withdraw' }))) return
    enqueueSnackbar('Proposal withdrawn', { variant: 'success' })
    onChanged?.()
  }

  return (
    <>
      {standing ? (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography variant="body2" sx={{ flexGrow: 1 }}>
            {`Proposed: ${withBuildFee(upgradeProposalSummary(standing), standing.buildFee)}` +
              (standing.proposedAt
                ? ` (${new Date(standing.proposedAt).toLocaleDateString()})`
                : '')}
          </Typography>
          {/* Once the workspace pays, a change of plan goes through Billing. */}
          {subscriptionLive ? null : (
            <Button size="small" disabled={busy} onClick={openChange}>
              {'Change proposal'}
            </Button>
          )}
          <Button size="small" color="error" disabled={busy} onClick={() => void withdraw()}>
            {'Withdraw proposal'}
          </Button>
        </Stack>
      ) : (
        <Button
          size="small"
          variant="outlined"
          onClick={() => {
            setRevising(false)
            setOpen(true)
          }}
          sx={{ alignSelf: 'flex-start' }}
        >
          {'Ask to upgrade'}
        </Button>
      )}
      <Dialog
        open={open}
        onClose={() => (busy ? undefined : setOpen(false))}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>{revising ? 'Change proposal' : 'Ask to upgrade'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <DialogContentText>
              {revising
                ? 'No email is sent unless you turn it on below. The owner sees ' +
                  'the changed plan, add-ons, cadence, coupon, build fee and note ' +
                  'on the org home and on Billing the next time they load, whether ' +
                  'or not they have accepted the hand-off yet, and the button in ' +
                  'the email they already have opens this bundle instead of the ' +
                  'old one. Once they subscribe, the plan is changed from Billing.'
                : ASK_TO_UPGRADE_HELP}
            </DialogContentText>
            <StaffBundleFields value={draft} onChange={setDraft} disabled={busy} />
            <StaffBuildFeeFields
              orgId={orgId}
              draft={draft}
              onChange={setDraft}
              disabled={busy}
              subscriptionLive={subscriptionLive}
            />
            <TextField
              size="small"
              label="Note to the owner (optional)"
              value={note}
              onChange={(event) =>
                setNote(event.target.value.slice(0, UPGRADE_PROPOSAL_NOTE_MAX))
              }
              multiline
              minRows={2}
            />
            {revising ? (
              <FormControlLabel
                sx={{ m: 0 }}
                control={
                  <Switch
                    size="small"
                    checked={notify}
                    disabled={busy}
                    onChange={(event) => setNotify(event.target.checked)}
                  />
                }
                label={
                  <Typography variant="body2">
                    {'Email the current owner about the change'}
                    <Typography component="span" variant="body2" color="text.secondary">
                      {' · until an invited owner accepts, that is still whoever handed it off'}
                    </Typography>
                  </Typography>
                }
              />
            ) : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setOpen(false)}>
            {'Cancel'}
          </Button>
          <Button
            variant="contained"
            disabled={busy || (!subscriptionLive && !!buildFeeDraftProblem(draft.buildFee))}
            onClick={() => void (revising ? revise() : propose())}
          >
            {revising
              ? busy
                ? 'Saving…'
                : notify
                  ? 'Save and email'
                  : 'Save, no email'
              : busy
                ? 'Sending…'
                : 'Propose plan'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

export default StaffOrgUpgradeProposal
