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

import { PLAN_LABELS, type OrgPlan } from '@aglyn/aglyn'
import { trackEvent } from '@aglyn/aglyn/app-utils/analytics-events'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import { useUser } from '@aglyn/tenant-feature-instance'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { useCallback, useEffect, useState } from 'react'
import {
  CHURN_SURVEY_DETAIL_MAX_LENGTH,
  CHURN_SURVEY_REASONS,
  type ChurnSurveyReason,
  type RetentionSurface,
} from '../../app/api/_lib/retention'
import { DocsHelpTip } from '../docs-help-tip.component'

/**
 * The why-are-you-leaving options, in the order they are offered.
 *
 * Typed `Record<ChurnSurveyReason, string>` on purpose: adding a reason to the
 * closed server set without giving it a label here is a COMPILE error, so the
 * radio list and the set the route validates against cannot drift into a
 * survey that 400s on submit.
 */
const REASON_LABELS: Record<ChurnSurveyReason, string> = {
  too_expensive: "It's too expensive",
  missing_features: 'Missing features I need',
  not_using_enough: "I'm not using it enough",
  switching_provider: "I'm switching to something else",
  technical_issues: 'Technical problems',
  temporary_pause: 'Just pausing for now',
  other: 'Something else',
}

/** The funnel's steps, in order. */
type FunnelStep = 'survey' | 'downsell' | 'payMonthly' | 'winback' | 'confirm'

export interface RetentionFunnelDialogProps {
  open: boolean
  /** Which leave path this is — the survey is stored against it. */
  surface: RetentionSurface
  orgId: string
  /**
   * Whether the downsell/winback steps can be offered at all. An org with no
   * live subscription has nothing to downsell FROM and no subscription to
   * discount, so the funnel is survey → confirm for them.
   */
  subscriptionActive?: boolean
  /**
   * What the org will be over after leaving (AGL-483) — sites, seats,
   * datasets. Stated on the FINAL step, where the decision is actually made.
   * The single pre-funnel confirm used to carry this; moving the decision
   * without moving the warning would have quietly dropped it.
   */
  impact?: string[]
  /**
   * The over-limit summary (AGL-483) for a plan the funnel has not switched to
   * yet — resolved once the survey response names a `downsellPlan` (AGL-2154).
   *
   * A downgrade from the plan GRID builds a deliberate confirm carrying this
   * summary. A downgrade from the funnel fired immediately on one button, so
   * the identical plan change warned from one surface and said nothing on the
   * other — the path where the customer is least attached and most likely to
   * be surprised later. Stated on the downsell STEP, where the decision is
   * made, rather than by stacking a confirm dialog on top of an open dialog.
   *
   * Optional and non-blocking: a caller that cannot compute it, or a
   * computation that fails, must never stop somebody who is trying to leave.
   */
  downsellImpact?(targetPlan: OrgPlan): Promise<string[]>
  /**
   * The 12-month term of a yearly plan paid monthly (AGL-4286), while the
   * workspace is inside it. Cancelling then stops the renewal, not the
   * payments, so the last step says when the plan ends and how many
   * payments are left, and the smaller-plan offer is skipped because a
   * step down is not available until the term's last month.
   */
  commitment?: { endsAt: Date; paymentsLeft: number } | null
  /**
   * The yearly plan paid monthly, offered as a way to stay (AGL-4286). Null
   * when the workspace cannot take it: the option is not on for it, its plan
   * is not sold that way, or it is already on it.
   *
   * `startsOn` is set for a workspace that paid its year up front: the
   * monthly payments start when that year ends, so nothing is charged or
   * credited today. Absent, the workspace pays month to month now and the
   * lower rate starts with this billing month. `statement` is the commitment
   * in the customer's words, the same sentence the Billing page's confirm
   * asks them to tick.
   */
  payMonthly?: {
    planLabel: string
    monthlyUsd: number
    startsOn?: Date | null
    statement: string
  } | null
  /**
   * The plan being left. GA-only: it is what turns "someone churned" into
   * "churn at THIS tier", which is the breakdown that decides whether the
   * funnel is working. Never sent to the retention route — the server reads
   * the plan from the org document rather than trusting the client for it.
   */
  currentPlan?: OrgPlan | null
  onClose(): void
  /**
   * Accept the downsell. The caller performs the plan switch — which is a
   * DOWNGRADE, so it lands at the period end like every other one (AGL-1862).
   * Resolving true closes the funnel as retained.
   */
  onDownsell(targetPlan: OrgPlan): Promise<boolean>
  /**
   * Accept the yearly plan paid monthly. Called only after the customer has
   * ticked the commitment statement. Resolving true closes the funnel as
   * retained.
   */
  onPayMonthly?(): Promise<boolean>
  /**
   * The funnel ran to the end and the customer still wants to leave. The
   * caller performs the cancel/delete, passing `funnelId` so the completion is
   * recorded against the survey instead of as a skip.
   */
  onLeave(funnelId: string | null): Promise<void>
}

/**
 * The cancellation/deletion funnel (AGL-1863, under AGL-1859 — the * twice-given directive: commitment over churn).
 *
 * Four steps, in order, for BOTH leave paths: a short why-are-you-leaving
 * survey whose answer is stored org-scoped; a downsell to a smaller PAID
 * tier; a time-boxed winback discount; and only then the cancel/delete
 * itself, effective end-of-cycle.
 *
 * Two rules this component exists to honour:
 *
 * - It is a funnel, NOT a trap. Every step has a visible way past it, the
 *   dialog can be closed at any point, and a failure anywhere falls THROUGH
 *   to the leave step rather than stranding someone who wants out. A
 *   retention flow that can strand a customer is a support incident and a
 *   chargeback, not a save.
 * - Every offer's terms come from the SERVER (the survey response says which
 *   tier to downsell to and what the discount is). Nothing here decides a
 *   price.
 */
export function RetentionFunnelDialog({
  open,
  surface,
  orgId,
  subscriptionActive = false,
  impact = [],
  downsellImpact,
  currentPlan = null,
  commitment = null,
  payMonthly = null,
  onClose,
  onDownsell,
  onPayMonthly,
  onLeave,
}: RetentionFunnelDialogProps) {
  const { data: user } = useUser()
  const { enqueueSnackbar } = useSnackbar()
  const [step, setStep] = useState<FunnelStep>('survey')
  const [reason, setReason] = useState<ChurnSurveyReason | ''>('')
  const [detail, setDetail] = useState('')
  const [busy, setBusy] = useState(false)
  const [funnelId, setFunnelId] = useState<string | null>(null)
  const [downsellPlan, setDownsellPlan] = useState<OrgPlan | null>(null)
  const [downsellOverLimit, setDownsellOverLimit] = useState<string[]>([])
  const [payMonthlyAgreed, setPayMonthlyAgreed] = useState(false)
  // Offered only where there is a subscription to keep and a way to take it.
  const offersPayMonthly = Boolean(
    subscriptionActive && payMonthly && onPayMonthly && !commitment,
  )
  const [winback, setWinback] = useState<{
    percentOff: number
    months: number
  } | null>(null)

  // Every reopen starts a fresh funnel — a second cancel attempt that resumed
  // at the confirm step with a stale funnelId would attribute the new
  // departure to the old survey.
  useEffect(() => {
    if (!open) return
    setStep('survey')
    setReason('')
    setDetail('')
    setFunnelId(null)
    setDownsellPlan(null)
    setDownsellOverLimit([])
    setPayMonthlyAgreed(false)
    setWinback(null)
    setBusy(false)
  }, [open])

  const retentionRequest = useCallback(
    async (body: Record<string, unknown>) => {
      const response = await authorizedFetch(user, '/api/billing/retention', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, ...body }),
      })
      const payload = await response.json().catch(() => ({}))
      return { ok: response.ok, status: response.status, payload }
    },
    [user, orgId],
  )

  const submitSurvey = useCallback(async () => {
    if (!reason) return
    setBusy(true)
    try {
      const { ok, payload } = await retentionRequest({
        action: 'survey',
        surface,
        reason,
        ...(detail.trim() ? { detail: detail.trim() } : {}),
      })
      // A failed survey must not block the exit — record nothing and carry on
      // through the offers. The funnelId stays null, so the eventual cancel
      // records itself as funnel-skipped, which is the honest answer.
      const id = ok && typeof payload?.funnelId === 'string' ? payload.funnelId : null
      setFunnelId(id)
      // The funnel's DENOMINATOR (AGL-1859). Fired on the answer, not on the
      // dialog opening: an abandoned dialog is not a survey, and counting it
      // as one would deflate every downstream rate. The closed `reason` goes
      // to GA; the free-text `detail` deliberately does not — it is customer
      // prose, and it belongs in Firestore where the data loop reads it.
      trackEvent('churn_survey_submitted', {
        reason,
        surface,
        ...(currentPlan ? { plan: currentPlan } : {}),
      })
      const target = ok ? (payload?.downsellPlan as OrgPlan | null) : null
      setDownsellPlan(target)
      // Computed here, not on the step, so the warning is on screen the first
      // time the customer sees the offer rather than appearing under their
      // cursor a moment later. Failure is swallowed: a funnel is not a trap,
      // and an unreadable count must not block the exit.
      if (target && downsellImpact) {
        setDownsellOverLimit(
          await downsellImpact(target).catch(() => [] as string[]),
        )
      }
      if (ok && payload?.winbackAvailable) {
        setWinback({
          percentOff: Number(payload.winbackPercentOff),
          months: Number(payload.winbackDurationMonths),
        })
      }
      // Steps with nothing to offer are skipped rather than shown empty.
      if (subscriptionActive && target && !commitment) setStep('downsell')
      else if (offersPayMonthly) setStep('payMonthly')
      else if (subscriptionActive && ok && payload?.winbackAvailable) setStep('winback')
      else setStep('confirm')
    } finally {
      setBusy(false)
    }
  }, [
    reason,
    detail,
    surface,
    subscriptionActive,
    retentionRequest,
    currentPlan,
    downsellImpact,
    offersPayMonthly,
    commitment,
  ])

  const acceptPayMonthly = useCallback(async () => {
    if (!onPayMonthly || !payMonthlyAgreed) return
    setBusy(true)
    try {
      // Resolves false when the change did not happen, and the funnel stays
      // open on the offer rather than reporting a save that did not occur.
      if (await onPayMonthly()) onClose()
    } finally {
      setBusy(false)
    }
  }, [onPayMonthly, payMonthlyAgreed, onClose])

  const acceptDownsell = useCallback(async () => {
    if (!downsellPlan) return
    setBusy(true)
    try {
      const retained = await onDownsell(downsellPlan)
      // Only on a switch that actually happened — `onDownsell` resolves false
      // when the plan change failed, and reporting a save that did not occur
      // would credit the funnel with a customer who is still leaving.
      if (retained) {
        trackEvent('downsell_accepted', {
          from_plan: currentPlan ?? 'unknown',
          to_plan: downsellPlan,
          surface,
        })
        onClose()
      }
    } finally {
      setBusy(false)
    }
  }, [downsellPlan, onDownsell, onClose, surface, currentPlan])

  const acceptWinback = useCallback(async () => {
    setBusy(true)
    try {
      const { ok, payload } = await retentionRequest({
        action: 'winback',
        ...(funnelId ? { funnelId } : {}),
      })
      if (ok) {
        // The SERVER's numbers, not the constants this component could have
        // read: what was actually minted is the only honest answer, and the
        // margin question ("what did this save cost?") is answered wrong by
        // anything else.
        // Reported only when both terms are real numbers (AGL-1865).
        // `sanitizeEventParams` passes numbers through untouched, so
        // `Number(undefined)` would land a NaN in GA and poison the average
        // discount — the one number the margin question is asked of. Omitting
        // the params instead is no better: the taxonomy requires them because
        // a save recorded without its price reads as a FREE save. So a save
        // whose price we cannot state is not recorded as a priced save at all.
        // The customer's discount is applied either way; only the telemetry
        // abstains.
        const percentOff = Number(payload?.percentOff)
        const durationMonths = Number(payload?.durationMonths)
        if (Number.isFinite(percentOff) && Number.isFinite(durationMonths)) {
          trackEvent('winback_discount_accepted', {
            percent_off: percentOff,
            duration_months: durationMonths,
            surface,
            ...(currentPlan ? { plan: currentPlan } : {}),
          })
        }
        enqueueSnackbar(
          `Discount applied — ${payload?.percentOff}% off for the next ` +
            `${payload?.durationMonths} months.`,
          { variant: 'success', persist: false },
        )
        onClose()
        return
      }
      // The offer could not be applied (already used, or Stripe refused).
      // Say so once and move to the exit — never loop someone who is trying
      // to leave back through an offer that cannot be granted.
      enqueueSnackbar(payload?.error ?? 'That offer could not be applied.', {
        variant: 'warning',
        persist: false,
      })
      setStep('confirm')
    } finally {
      setBusy(false)
    }
  }, [retentionRequest, funnelId, enqueueSnackbar, onClose, surface, currentPlan])

  const leave = useCallback(async () => {
    setBusy(true)
    try {
      await onLeave(funnelId)
      // The NUMERATOR. `funnel_completed` mirrors the inverse of the
      // `funnelSkipped` marker the routes write, so the GA funnel and the
      // Firestore record cannot disagree about how many departures were ever
      // surveyed. It is true here whenever a funnelId survived the survey —
      // a failed survey leaves it null and this reports the skip honestly.
      trackEvent('cancellation_completed', {
        surface,
        funnel_completed: Boolean(funnelId),
        ...(currentPlan ? { plan: currentPlan } : {}),
      })
      onClose()
    } finally {
      setBusy(false)
    }
  }, [onLeave, funnelId, onClose, surface, currentPlan])

  /** Past the offers, to the exit. */
  const skipToNext = useCallback(() => {
    if (step === 'downsell' && offersPayMonthly) setStep('payMonthly')
    else if (step !== 'winback' && winback && subscriptionActive) setStep('winback')
    else setStep('confirm')
  }, [step, winback, subscriptionActive, offersPayMonthly])

  const leaving =
    surface === 'account_delete' ? 'delete this organization' : 'cancel'

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      {step === 'survey' && (
        <>
          <DialogTitle>Before you go — what went wrong?</DialogTitle>
          <DialogContent>
            <DialogContentText sx={{ mb: 2 }}>
              One question, and it genuinely shapes what we build next.
            </DialogContentText>
            <RadioGroup
              value={reason}
              onChange={(event) =>
                setReason(event.target.value as ChurnSurveyReason)
              }
            >
              {CHURN_SURVEY_REASONS.map((value) => (
                <FormControlLabel
                  key={value}
                  value={value}
                  control={<Radio />}
                  label={REASON_LABELS[value]}
                />
              ))}
            </RadioGroup>
            <TextField
              fullWidth
              multiline
              minRows={2}
              sx={{ mt: 2 }}
              label="Anything else? (optional)"
              value={detail}
              // Bounded in the input as well as on the server, so the cap is
              // something you can see rather than something that silently
              // truncates what you typed.
              slotProps={{ htmlInput: { maxLength: CHURN_SURVEY_DETAIL_MAX_LENGTH } }}
              onChange={(event) => setDetail(event.target.value)}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose} disabled={busy}>
              Never mind
            </Button>
            <Button onClick={submitSurvey} disabled={!reason || busy}>
              Continue
            </Button>
          </DialogActions>
        </>
      )}

      {step === 'downsell' && downsellPlan && (
        <>
          <DialogTitle>Would a smaller plan work better?</DialogTitle>
          <DialogContent>
            <Stack spacing={2}>
              <DialogContentText>
                {PLAN_LABELS?.[downsellPlan] ?? downsellPlan} costs less and
                keeps your sites, data and team exactly where they are.
              </DialogContentText>
              <Alert severity="info">
                Moving down takes effect at the end of your current billing
                period — you keep everything you have already paid for until
                then.
              </Alert>
              {/* The same warning the plan grid's confirm carries (AGL-483),
                  on the step where this decision is actually made (AGL-2154).
                  Nothing is deleted by a downgrade — that sentence is the
                  point of showing it rather than hiding it. */}
              {downsellOverLimit.length ? (
                <Alert severity="warning">
                  {`You'll be over the ${
                    PLAN_LABELS?.[downsellPlan] ?? downsellPlan
                  } plan on: ${downsellOverLimit.join('; ')}. Nothing is ` +
                    'deleted and these keep working, but you won\'t be able ' +
                    "to add more until you're back under the limit."}
                </Alert>
              ) : null}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={skipToNext} disabled={busy}>
              No thanks, continue
            </Button>
            <Button variant="contained" onClick={acceptDownsell} disabled={busy}>
              Switch to {PLAN_LABELS?.[downsellPlan] ?? downsellPlan}
            </Button>
          </DialogActions>
        </>
      )}

      {step === 'payMonthly' && payMonthly && (
        <>
          <DialogTitle>Would paying monthly work better?</DialogTitle>
          <DialogContent>
            <Stack spacing={2}>
              <DialogContentText>
                {payMonthly.startsOn
                  ? `Keep ${payMonthly.planLabel} at the yearly price and pay it ` +
                    `month by month: $${payMonthly.monthlyUsd} a month, starting ` +
                    `${payMonthly.startsOn.toLocaleDateString(undefined, {
                      year: 'numeric',
                      month: 'long',
                      day: 'numeric',
                    })}, in place of one payment for the year.`
                  : `Keep ${payMonthly.planLabel} at the yearly price, paid month ` +
                    `by month: $${payMonthly.monthlyUsd} a month on a 12-month ` +
                    'commitment, in place of the monthly price.'}
              </DialogContentText>
              {payMonthly.startsOn ? (
                <Alert severity="info">
                  Nothing is charged today and nothing changes yet. The year you
                  have paid for runs to the end, and the monthly payments start
                  then.
                </Alert>
              ) : null}
              <FormControlLabel
                control={
                  <Checkbox
                    checked={payMonthlyAgreed}
                    onChange={(event) => setPayMonthlyAgreed(event.target.checked)}
                    disabled={busy}
                  />
                }
                label={payMonthly.statement}
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={skipToNext} disabled={busy}>
              No thanks, continue
            </Button>
            <Button
              variant="contained"
              onClick={acceptPayMonthly}
              disabled={busy || !payMonthlyAgreed}
            >
              Pay monthly
            </Button>
          </DialogActions>
        </>
      )}

      {step === 'winback' && winback && (
        <>
          <DialogTitle>Stay for {winback.percentOff}% off?</DialogTitle>
          <DialogContent>
            <Stack spacing={2}>
              <DialogContentText>
                Keep your current plan at {winback.percentOff}% off for the
                next {winback.months} months.
              </DialogContentText>
              {/* The bound is stated, not buried: after the discount runs out
                  the plan returns to its normal price, and someone deciding
                  whether to stay deserves to know that now. */}
              <Typography variant="body2" color="text.secondary">
                After {winback.months} months your plan returns to its regular
                price. One offer per organization.
              </Typography>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setStep('confirm')} disabled={busy}>
              No thanks, continue
            </Button>
            <Button variant="contained" onClick={acceptWinback} disabled={busy}>
              Apply the discount
            </Button>
          </DialogActions>
        </>
      )}

      {step === 'confirm' && (
        <>
          {/* The one help tip in this dialog, and it belongs on THIS step
              (AGL-1943). The earlier steps each explain themselves in a
              sentence; this is where an irreversible decision is made, and
              it is the step whose consequences a sentence cannot carry —
              what survives, what stops, what "end of the paid period"
              actually means for the plan you are on. AGL-1220's rule: a tip
              is earned only where the inline line cannot tell the whole
              story, and four question marks in one four-step dialog is the
              noise that issue warned about. */}
          <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            {surface === 'account_delete'
              ? 'Delete this organization?'
              : 'Cancel your subscription?'}
            <DocsHelpTip
              topic="downgradingAndCanceling"
              anchor={
                surface === 'account_delete'
                  ? '#confirm-deletion'
                  : '#canceling-your-subscription'
              }
            />
          </DialogTitle>
          <DialogContent>
            <Stack spacing={2}>
              <DialogContentText>
                {surface === 'account_delete'
                  ? 'This starts the deletion of this organization and everything in it. You can cancel the request during the grace period.'
                  : commitment
                    ? `Your plan is on a 12-month commitment that runs to ${commitment.endsAt.toLocaleDateString()}. ` +
                      'Cancelling stops it from renewing. The plan stays active and is billed monthly until then' +
                      (commitment.paymentsLeft > 0
                        ? ` (${commitment.paymentsLeft} ${commitment.paymentsLeft === 1 ? 'payment' : 'payments'} left)`
                        : '') +
                      ', then this organization moves to the Free plan. Nothing is deleted, and you can resume any time before it ends.'
                    : 'Your plan stays active until the end of the paid period, then this organization moves to the Free plan. Nothing is deleted, and you can resume any time before it ends.'}
              </DialogContentText>
              {impact.length ? (
                <Alert severity="warning">
                  {`You'll be over the Free plan on: ${impact.join('; ')}. ` +
                    'Nothing is deleted and these keep working, but you ' +
                    "won't be able to add more until you're back under the " +
                    'limit.'}
                </Alert>
              ) : null}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose} disabled={busy}>
              Keep my plan
            </Button>
            <Button color="error" onClick={leave} disabled={busy}>
              Yes, {leaving}
            </Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  )
}

export default RetentionFunnelDialog
