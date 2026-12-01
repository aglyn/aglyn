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
  AI_CREDIT_BLOCK_TERMS,
  AI_CREDIT_BLOCKS_MAX,
  aiAddonName,
  aiCreditBlocksCredits,
  aiCreditBlocksLabel,
  includedAiCreditsPerMonth,
  isCustomPricedPlan,
  PLAN_ENTITLEMENTS,
  PLAN_LABELS,
  PLAN_PRICING,
  planSellsAiCredits,
  planSellsSiteCare,
  type OrgPlan,
} from '@aglyn/aglyn'
import { useConfirmationContext, useLoading } from '@aglyn/shared-ui-jsx'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import AddRoundedIcon from '@mui/icons-material/AddRounded'
import RemoveRoundedIcon from '@mui/icons-material/RemoveRounded'
import {
  Alert,
  Box,
  Button,
  IconButton,
  Link,
  Stack,
  Switch,
  Typography,
} from '@mui/material'
import { useCallback, useEffect, useState } from 'react'
import useBranding from '../../hooks/use-branding'
import useReleaseFlags from '../../hooks/use-release-flags'
import type { ReleaseFlagKey } from '@aglyn/aglyn/app-utils/release-flags'
import { useUser } from '@aglyn/tenant-feature-instance'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import { finishPendingCharge } from '../../utils/finish-pending-charge'

/**
 * Human labels for `org.seatAddons` kinds — shared with the current-plan
 * card's add-on caption.
 */
export const ADDON_LABELS: Record<string, string> = {
  managers: 'manager seats',
  members: 'member seats',
  datasets: 'extra datasets',
  hosts: 'extra sites',
  posRegisters: 'POS registers',
  eventCalendar: 'Event Calendar',
  // Counted in blocks (AGL-4144): "3 Aglyn AI credit blocks".
  aiAddon: `${aiAddonName()} credit blocks`,
  siteCare: 'Site Care',
  phone: 'Phone',
}

/**
 * The org-wide 0/1 kinds. One purchase covers the workspace, so a caption
 * that names them prints the label alone — "Event Calendar", never "1 Event
 * Calendar" — where the seat kinds print their count. Aglyn AI credits are a
 * quantity of blocks since AGL-4144, so they print their count.
 */
export const TOGGLE_ADDON_KINDS: ReadonlySet<string> = new Set([
  'eventCalendar',
  'siteCare',
  'phone',
])

/**
 * The Site Care row's two sentences (AGL-3954): what staff do for the owner,
 * and what the add-on never covers. The second line is there because the
 * likeliest misreading of "we make your changes" is "so my plan's limits no
 * longer apply" — a 26th page or a second site is still an upgrade.
 */
/**
 * The Phone row's sentence (AGL-4251). The pool figures are the phone
 * plugin's (`PHONE_INCLUDED_TEXTS_PER_UNIT`),
 * restated here as words because the billing card never loads a plugin;
 * change both together.
 */
export const PHONE_ADDON_DESCRIPTION =
  'A business number for your workspace: unlimited calls within the US and ' +
  'Canada, forwarded to your team, unlimited voicemail written out as text, ' +
  'and two-way texts with customers. Includes 300 texts a month; more are ' +
  'billed at cost + 30%.'

export const SITE_CARE_DESCRIPTION =
  'We make your site changes for you: hours, prices, photos, a staff ' +
  'member, a seasonal banner, a section on an existing page, up to about an ' +
  'hour of work a month, done within 2 business days. Bigger jobs are ' +
  'quoted first.'
export const SITE_CARE_EXCLUSIONS =
  'What it does not cover: plan limits, new pages or forms, redesigns, ' +
  'brand work, photography, ads.'

/**
 * Why Site Care cannot be bought on a plan that does not sell it, or null
 * where it is sold (AGL-3954). Free has no subscription to carry it, so the
 * reason points at the plan grid; Enterprise arranges it in the agreement.
 */
export function siteCareUnavailableReason(plan: OrgPlan | null): string | null {
  if (planSellsSiteCare(plan)) return null
  return plan === 'enterprise'
    ? `Arranged in your ${PLAN_LABELS.enterprise} agreement rather than here.`
    : 'Site Care is added to a paid plan, and Free has no subscription to carry it.'
}

/**
 * The Aglyn AI row's sentence (AGL-2899, AGL-4144): every AI action draws on
 * one pool, the plan's included credits pay for it, and blocks of credits
 * add ON TOP of them. The included figure is the plan's
 * `assistCreditsPerMonth`, the band the blocks are folded onto, so the row
 * and the meter agree.
 */
export function aiAddonDescription(plan: OrgPlan | null): string {
  const pool =
    'Questions, copy, generated pages, emails, campaigns and products all ' +
    'draw on one pool of AI credits.'
  const blocks = `Add blocks on top: ${AI_CREDIT_BLOCK_TERMS}, up to ${AI_CREDIT_BLOCKS_MAX}.`
  // A Custom agreement names its own included credits (AGL-4233), so the
  // plan table's fallback figure is not quoted to it.
  const included =
    plan && !isCustomPricedPlan(plan) ? PLAN_ENTITLEMENTS[plan].assistCreditsPerMonth : 0
  return included > 0 && Number.isFinite(included)
    ? `${pool} Your plan includes ${included.toLocaleString()} a month. ${blocks}`
    : `${pool} ${blocks}`
}

/**
 * What the stepper's count comes to (AGL-4144): the plan's included credits
 * plus blocks × 5,000, the same arithmetic the meter is resolved with
 * (`includedAiCreditsPerMonth`). "With 3 blocks: 15,750 AI credits a month in
 * all." With none, the plan's own figure.
 */
export function aiAddonIncludedLine(plan: OrgPlan | null, blocks: number): string {
  // A Custom contract's blocks (AGL-4233) add to the credits its agreement
  // includes, which the plan table does not know.
  if (isCustomPricedPlan(plan)) {
    return blocks > 0
      ? `With ${aiCreditBlocksLabel(blocks)}: ${aiCreditBlocksCredits(blocks).toLocaleString()} ` +
          "AI credits a month on top of your agreement's."
      : "With no blocks: your agreement's own AI credits."
  }
  const band = plan ? PLAN_ENTITLEMENTS[plan].assistCreditsPerMonth : 0
  const total = includedAiCreditsPerMonth(band, blocks)
  if (!Number.isFinite(total)) return 'Your plan includes unlimited AI credits.'
  const amount = `${total.toLocaleString()} AI credits a month`
  return blocks > 0
    ? `With ${aiCreditBlocksLabel(blocks)}: ${amount} in all.`
    : `With no blocks: ${amount}, your plan's own.`
}

/**
 * How the Aglyn AI row is offered on a plan (AGL-2899, AGL-4144).
 *
 * - `included`: the plan's AI is in its agreement (Enterprise), so there is
 *   nothing to buy and no stepper.
 * - `upgrade`: the plan sells no blocks (Free), so the row points at the plan
 *   grid.
 * - `sold`: every paid self-serve plan — the block stepper.
 *
 * Read from the plan tables rather than from the catalog's `upgradeRequired`,
 * which is true for Free and Enterprise alike: one of those needs an upgrade
 * and the other already has the thing, and the row has to say which.
 */
export function aiAddonOffer(
  plan: OrgPlan | null,
  /** The route's catalog entry: a Custom contract that sells blocks (AGL-4233). */
  entry?: { unitUsd: number | null; max: number } | null,
): 'included' | 'upgrade' | 'sold' {
  if (!plan) return 'upgrade'
  if (planSellsAiCredits(plan)) return 'sold'
  if (isCustomPricedPlan(plan) && entry?.unitUsd != null && entry.max > 0) return 'sold'
  return isCustomPricedPlan(plan) ? 'included' : 'upgrade'
}

/** The route's plan string as an `OrgPlan`, or null for anything else. */
function knownPlan(plan: string | undefined): OrgPlan | null {
  return plan && plan in PLAN_PRICING ? (plan as OrgPlan) : null
}

interface AddonRow {
  kind: string
  label: string
  description: string
  /** A second line under the description: what the add-on leaves out. */
  exclusions?: string
  /** Quantity toggle (0/1) rendered as a switch instead of a stepper. */
  toggle?: boolean
  /**
   * Price the row as the yearly charge on an annual subscription ("$588/yr")
   * rather than the monthly figure, for a flat add-on whose yearly price is
   * a number the customer is quoted elsewhere.
   */
  yearlyPrice?: boolean
  /** Shown only where this release flag is on for the workspace (staff see it as a preview). */
  releaseFlag?: ReleaseFlagKey
}

const addonRows = (
  brand: string,
  plan: OrgPlan | null,
): readonly AddonRow[] => [
  {
    kind: 'managers',
    label: 'Manager seats',
    description: 'Workspace manager seats beyond the ones your plan includes.',
  },
  {
    kind: 'members',
    label: 'Collaborator seats',
    description:
      'Per-site collaborator (teammate) seats beyond the included count.',
  },
  {
    kind: 'datasets',
    label: 'Extra datasets',
    description: 'Additional shared datasets across your workspace.',
  },
  {
    kind: 'hosts',
    label: 'Extra sites',
    description: 'Publish more sites than your plan includes.',
  },
  {
    kind: 'posRegisters',
    label: 'POS registers',
    description: 'Additional point-of-sale registers/locations.',
  },
  {
    kind: 'eventCalendar',
    label: 'Event Calendar',
    description:
      'The Event Calendar add-on for your whole workspace, supported ' +
      `directly by ${brand}.`,
    toggle: true,
  },
  {
    // Credits by the block (AGL-4144): a stepper from 0 to 30.
    kind: 'aiAddon',
    label: `${aiAddonName(brand)} credits`,
    description: aiAddonDescription(plan),
  },
  {
    kind: 'siteCare',
    label: 'Site Care',
    description: SITE_CARE_DESCRIPTION,
    exclusions: SITE_CARE_EXCLUSIONS,
    toggle: true,
    yearlyPrice: true,
  },
  {
    // Aglyn Phone (AGL-4251): released per workspace, so the row is too.
    kind: 'phone',
    label: 'Phone',
    description: PHONE_ADDON_DESCRIPTION,
    toggle: true,
    releaseFlag: 'release_phone',
  },
]

/** The row title's price suffix: " — $49/mo", " — $588/yr", " — $4/mo each". */
function rowPriceSuffix(
  row: AddonRow,
  unitUsd: number | null | undefined,
  interval: 'month' | 'year',
): string {
  if (unitUsd == null) return ''
  if (row.yearlyPrice && interval === 'year') return ` — $${unitUsd * 12}/yr`
  return ` — $${unitUsd}/mo${row.toggle ? '' : ' each'}`
}

interface AddonsCatalogEntry {
  unitUsd: number | null
  max: number
  configured: boolean
  upgradeRequired: boolean
}

interface AddonsState {
  hasSubscription: boolean
  plan: string
  interval: 'month' | 'year'
  quantities: Record<string, number>
  catalog: Record<string, AddonsCatalogEntry>
}

export interface BillingAddonsCardProps {
  orgId?: string | null
  /** billing.manage: steppers enabled; view-only otherwise. */
  canManage: boolean
}

/**
 * Self-serve add-on management (AGL-529): quantities per add-on kind on
 * the org's subscription, applied through /api/billing/addons with a
 * proration preview + confirm before every change. Renders an upgrade
 * prompt for orgs without a live subscription — add-ons bill on it.
 */
export default function BillingAddonsCardComponent({
  orgId,
  canManage,
}: BillingAddonsCardProps) {
  const { data: user } = useUser()
  // Org-scoped billing copy names the org's RESOLVED product name (AGL-2319).
  const { branding } = useBranding()
  const { enqueueSnackbar } = useSnackbar()
  const { queueLoading } = useLoading()
  const { confirm } = useConfirmationContext()
  const releaseFlags = useReleaseFlags()
  // A released-per-workspace add-on's row (Phone, AGL-4251): the customer
  // sees it once the flag is on for them; staff see it as a preview.
  const releaseVisible = (key: ReleaseFlagKey) =>
    releaseFlags.isStaff || releaseFlags.flags[key]?.released === true
  const [state, setState] = useState<AddonsState | null>(null)
  const [drafts, setDrafts] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  /**
   * Three outcomes, not two (AGL-1380). `state === null` used to render
   * "Plan add-ons appear here once billing is configured" — a claim about
   * this org's billing setup, made identically whether Stripe really is
   * switched off on this deployment, the request failed, or nothing had
   * come back yet. A paying org whose add-ons request 500s was told its
   * billing does not exist, with no retry and no way to tell the difference.
   */
  const [loadState, setLoadState] = useState<
    'pending' | 'error' | 'unconfigured' | 'loaded'
  >('pending')
  /** Bumped by Retry to re-run the load effect. */
  const [retryNonce, setRetryNonce] = useState(0)

  /**
   * The request with its failure reason intact. `addonsRequest` below
   * collapses every failure to `null` because its callers only need "do not
   * proceed"; the loader needs to tell a 501 — billing is genuinely off on
   * this deployment, a fact we learned — from anything else, which is a fact
   * we failed to learn.
   */
  const sendAddonsRequest = useCallback(
    async (
      body: Record<string, unknown>,
    ): Promise<{
      ok: boolean
      payload?: any
      /** Only meaningful when `ok` is false. */
      reason?: 'unconfigured' | 'failed'
      // Flat rather than a discriminated union on purpose: `strictNullChecks`
      // is off repo-wide, and narrowing a union by a boolean discriminant
      // does not survive that (TS2339 on the false leg).
    }> => {
      const response = await authorizedFetch(user, '/api/billing/addons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orgId, ...body }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 501) {
        enqueueSnackbar(
          'Billing is not configured yet — Stripe keys are pending.',
          { variant: 'info', persist: false },
        )
        return { ok: false, reason: 'unconfigured' }
      }
      if (!response.ok) {
        enqueueSnackbar(payload?.error ?? 'Plan add-on request failed', {
          variant: 'warning',
          persist: false,
        })
        return { ok: false, reason: 'failed' }
      }
      return { ok: true, payload }
    },
    [user, orgId, enqueueSnackbar],
  )

  const addonsRequest = useCallback(
    async (body: Record<string, unknown>) => {
      const outcome = await sendAddonsRequest(body)
      return outcome.ok ? outcome.payload : null
    },
    [sendAddonsRequest],
  )

  useEffect(() => {
    if (!orgId || !user) return
    let cancelled = false
    setLoadState('pending')
    sendAddonsRequest({ action: 'get' })
      .then((outcome) => {
        if (cancelled) return
        if (outcome.ok) {
          setState(outcome.payload as AddonsState)
          setDrafts({})
          setLoadState('loaded')
          return
        }
        setLoadState(outcome.reason === 'unconfigured' ? 'unconfigured' : 'error')
      })
      // A rejected fetch — offline, a wedged route — never reached the
      // snackbar inside the request at all, so this is the only place it can
      // become something the card can render.
      .catch(() => {
        if (!cancelled) setLoadState('error')
      })
    return () => {
      cancelled = true
    }
  }, [orgId, user, sendAddonsRequest, retryNonce])

  const applyChange = useCallback(
    async (row: AddonRow, quantity: number) => {
      if (!state) return
      // Credit blocks are counted as blocks in the confirm (AGL-4144).
      const isAiBlocks = row.kind === 'aiAddon'
      setBusy(true)
      try {
        // The loading overlay must drop BEFORE the confirm dialog opens —
        // it sits above the dialog and swallows the Confirm click
        // (AGL-535); handleUpgrade on the page dequeues the same way.
        const dequeuePreview = queueLoading()
        let preview: any
        try {
          preview = await addonsRequest({
            action: 'preview',
            kind: row.kind,
            quantity,
          })
        } finally {
          dequeuePreview()
        }
        if (!preview) return
        const unitUsd = state.catalog[row.kind]?.unitUsd ?? 0
        const monthlyUsd = quantity * (unitUsd ?? 0)
        // The true cost of this change: proration lines only (AGL-535) —
        // upcoming.amount_due is the whole next invoice, and nothing is
        // charged today with create_prorations.
        const prorationCents = Number(
          preview.prorationCents ?? preview.amountDueCents ?? 0,
        )
        const currency = String(preview.currency ?? 'usd').toUpperCase()
        const prorationUsd = (Math.abs(prorationCents) / 100).toFixed(2)
        // What actually leaves the account today, tax included — not the
        // pre-tax proration. Added capacity is invoiced immediately, so this
        // confirm is the last thing before a card is charged and the figure on
        // it has to be the figure taken. A REMOVAL still raises no charge:
        // there is nothing to collect, and the unused time returns as credit.
        const chargedNowCents = Number(preview.chargedNowCents ?? 0)
        const chargedNowUsd = (Math.abs(chargedNowCents) / 100).toFixed(2)
        const taxIncluded = Number(preview.taxCents ?? 0) > 0
        const taxCaveat =
          preview.taxComplete === false
            ? ', plus sales tax — Stripe could not finish calculating tax for ' +
              'your billing address, so your invoice may be higher'
            : taxIncluded
              ? ' including tax'
              : ''
        // A reduction is stated as what it is: nothing today, and the capacity
        // keeps working until the period the customer already paid for ends.
        // Saying "credits back" here would promise a refund that is not coming
        // — the change costs nothing in either direction.
        const effectiveOn = preview.effectiveAt
          ? new Date(String(preview.effectiveAt)).toLocaleDateString()
          : null
        const accepted = await confirm({
          title: isAiBlocks
            ? `${row.label}: ${aiCreditBlocksLabel(quantity)}?`
            : `${row.label}: ${quantity}?`,
          description:
            (preview.defersToPeriodEnd
              ? `Nothing is charged and nothing is refunded. You keep ` +
                'this capacity for the rest of the period you have paid ' +
                'for' +
                (effectiveOn ? `, and it ends on ${effectiveOn}` : '') +
                '. From then: '
              : preview.onNextInvoice
                ? // A Custom contract paid by invoice (AGL-4233): nothing is
                  // charged now; the prorated amount joins the next invoice.
                  `$${prorationUsd} ${currency}, plus any sales tax, will be ` +
                  'added to your next invoice, prorated for the rest of this ' +
                  'period. You can use it as soon as you confirm. Ongoing: '
                : `$${chargedNowUsd} ${currency}${taxCaveat} will be charged to ` +
                  `your card now, prorated for the rest of this period. Ongoing: `) +
            (quantity === 0
              ? 'nothing — this add-on is removed.'
              : `$${monthlyUsd}/mo` +
                (state.interval === 'year'
                  ? ` (billed yearly with your plan)`
                  : '') +
                // What the blocks buy, on top of the plan's own credits.
                (isAiBlocks
                  ? `, adding ${aiCreditBlocksCredits(quantity).toLocaleString()} AI credits a ` +
                    "month on top of your plan's"
                  : '') +
                '.'),
          confirmationText: 'Confirm change',
        })
          .then(() => true)
          .catch(() => false)
        if (!accepted) return
        const dequeueSet = queueLoading()
        try {
          const applied = await addonsRequest({
            action: 'set',
            kind: row.kind,
            quantity,
          })
          // The charge did not go through on the spot (AGL-3358): the bank
          // wants the customer to confirm it, or the card was declined.
          // Stripe holds the new quantity until the invoice is paid, so the
          // card keeps showing what the workspace has now. A confirmed
          // challenge pays it; the reload picks up what Stripe then applies.
          if (applied?.paymentPending) {
            const finished = await finishPendingCharge(
              applied,
              'the change takes effect',
            )
            if (!finished.confirmed) {
              enqueueSnackbar(finished.message, {
                variant: 'warning',
                persist: false,
              })
              return
            }
            setRetryNonce((nonce) => nonce + 1)
            enqueueSnackbar(`Payment confirmed. ${row.label} updated.`, {
              variant: 'success',
              persist: false,
            })
            return
          }
          if (applied?.quantities) {
            setState((previous) =>
              previous
                ? { ...previous, quantities: applied.quantities }
                : previous)
            setDrafts((previous) => {
              const next = { ...previous }
              delete next[row.kind]
              return next
            })
            /*
             * The purchase succeeded and the card was charged, but the
             * PENDING plan change's item list could not be refreshed — so
             * at the period end the schedule applies its stale list and
             * this add-on silently disappears while the customer keeps
             * being billed for the plan they scheduled.
             *
             * The route reports this deliberately ("loudly, because the
             * consequence is silent and deferred") and the card threw the
             * flag away, which made the loud report a server log nobody
             * reads. A success toast here is worse than no toast: it tells
             * the customer the one thing that is about to stop being true.
             *
             * `persist: true` because it is the only notice of a change
             * that lands weeks later, and there is a real action to take.
             */
            // A deferred change (a reduction, a removal) applies at the
            // period end, so the card still shows what is held: say when.
            const pending = applied.pendingAddonChange
            const pendingOn = pending?.effectiveAt
              ? new Date(String(pending.effectiveAt)).toLocaleDateString()
              : null
            if (pending && pendingOn) {
              enqueueSnackbar(
                quantity === 0
                  ? `${row.label} ends on ${pendingOn}.`
                  : `${row.label} changes on ${pendingOn}.`,
                { variant: 'success', persist: false },
              )
            } else if (applied.scheduleRefreshFailed) {
              enqueueSnackbar(
                `${row.label} was purchased, but your scheduled plan ` +
                  'change did not pick it up — it will be dropped at the ' +
                  'end of this billing period. Contact support to keep it.',
                { variant: 'warning', persist: true },
              )
            } else {
              enqueueSnackbar(`${row.label} updated`, {
                variant: 'success',
                persist: false,
              })
            }
          }
        } finally {
          dequeueSet()
        }
      } finally {
        setBusy(false)
      }
    },
    [state, addonsRequest, confirm, queueLoading, enqueueSnackbar],
  )

  if (loadState === 'error') {
    // Not "billing is not configured" — that is a claim about this org that
    // we failed to check. Nothing below renders, so no quantity can be
    // acted on against a subscription we could not read (AGL-1380).
    return (
      <Alert
        severity="error"
        action={
          <Button
            color="inherit"
            size="small"
            onClick={() => setRetryNonce((n) => n + 1)}
          >
            {'Retry'}
          </Button>
        }
      >
        {'We couldn’t load your plan add-ons. This says nothing about your ' +
          'billing — we could not reach it to find out. Nothing has changed.'}
      </Alert>
    )
  }

  if (loadState === 'unconfigured') {
    // Earned, not assumed: the route answered 501, so billing really is off
    // on this deployment.
    return (
      <Typography variant="body2" color="text.secondary">
        {'Plan add-ons appear here once billing is configured.'}
      </Typography>
    )
  }

  if (!state) {
    return (
      <Typography variant="body2" color="text.secondary">
        {'Checking your plan add-ons…'}
      </Typography>
    )
  }

  // NO SUBSCRIPTION: show the add-ons DISABLED with the reason, rather than
  // replacing them with a sentence (AGL-2405).
  //
  // Hiding them made the console contradict itself. The plan cards below
  // advertise "+$4/extra" team seats, and the collaborator toast says "buy
  // another in Billing → Add-ons to assign more" — and Add-ons then said
  // "pick a plan below first" to an org whose plan card reads "Current plan".
  // An admin cannot tell from that whether the feature is missing, broken, or
  // just unavailable to them.
  //
  // It is also not a rare state: an org whose plan came from a staff override
  // or a comped Enterprise contract has a plan and no self-serve subscription,
  // and that is supported rather than accidental. The catalogue is what the
  // plan grants; whether it can be BOUGHT here is a separate question, and the
  // card should answer both.
  const noSubscription = !state.hasSubscription
  const plan = knownPlan(state.plan)

  return (
    <Stack spacing={2}>
      {noSubscription ? (
        <Alert severity="info">
          {'Add-ons bill onto an active plan subscription. This workspace does ' +
            `not have one — either its plan is managed by ${branding.productName}, ` +
            'or checkout ' +
            'has not been completed — so these are shown for reference and ' +
            'cannot be changed here. Contact support to adjust them.'}
        </Alert>
      ) : null}
      {addonRows(branding.productName, plan)
        .filter((row) => !row.releaseFlag || releaseVisible(row.releaseFlag))
        .map((row) => {
        const entry = state.catalog[row.kind]
        const current = state.quantities[row.kind] ?? 0
        const draft = drafts[row.kind] ?? current
        const purchasable = Boolean(entry) &&
          !entry.upgradeRequired &&
          entry.configured &&
          // Belt as well as braces: the write route refuses without a
          // subscription anyway, so an enabled control here could only ever
          // produce a failed request.
          !noSubscription
        const changed = draft !== current
        // The AI add-on row on a plan that cannot buy it says WHICH way it
        // cannot — Enterprise already has it, Free upgrades to a plan that
        // sells it — where the catalog marks both `upgradeRequired`.
        const aiOffer = row.kind === 'aiAddon' ? aiAddonOffer(plan, entry) : 'sold'
        // Site Care on a plan that does not sell it keeps its switch, shown
        // off and disabled, with the reason beside it: a prerequisite is
        // shown, never hidden.
        // What one step of the stepper is: a seat, or a block of credits.
        const unitName = row.kind === 'aiAddon' ? `block of ${row.label}` : row.label
        const siteCareBlocked =
          row.kind === 'siteCare' ? siteCareUnavailableReason(plan) : null
        return (
          <Stack
            useFlexGap
            key={row.kind}
            direction="row"
            spacing={2}
            sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1 }}
          >
            <Box sx={{ flex: 1, minWidth: 220 }}>
              <Typography variant="subtitle2">
                {row.label}
                {/* The AI row states its block terms in the description. */}
                {row.kind === 'aiAddon'
                  ? ''
                  : rowPriceSuffix(row, entry?.unitUsd, state.interval)}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {row.description}
              </Typography>
              {/* The credits the stepper's count comes to (AGL-4144), moving
                  with the draft so the owner sees what Apply buys. */}
              {row.kind === 'aiAddon' && aiOffer === 'sold' ? (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mt: 0.5 }}
                >
                  {aiAddonIncludedLine(plan, draft)}
                </Typography>
              ) : null}
              {row.exclusions ? (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', mt: 0.5 }}
                >
                  {row.exclusions}
                </Typography>
              ) : null}
            </Box>
            {siteCareBlocked ? (
              <Stack
                direction="row"
                spacing={1}
                sx={{ alignItems: 'center', maxWidth: 360 }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="caption" color="text.secondary">
                    {siteCareBlocked}
                  </Typography>
                  {plan === 'enterprise' ? null : (
                    <Link
                      href="#plans"
                      variant="caption"
                      color="primary"
                      underline="hover"
                      sx={{ display: 'block' }}
                    >
                      {'Choose a paid plan'}
                    </Link>
                  )}
                </Box>
                <Switch
                  checked={false}
                  disabled
                  slotProps={{ input: { 'aria-label': row.label } }}
                />
              </Stack>
            ) : aiOffer === 'included' ? (
              <Typography variant="caption" color="text.secondary">
                {'Included in your plan'}
              </Typography>
            ) : aiOffer === 'upgrade' ? (
              <Link
                href="#plans"
                variant="caption"
                color="primary"
                underline="hover"
              >
                {`Upgrade your plan to add ${aiAddonName(branding.productName)}`}
              </Link>
            ) : !purchasable ? (
              <Typography variant="caption" color="text.secondary">
                {entry?.upgradeRequired
                  ? 'Upgrade your plan to add these'
                  : noSubscription
                    ? 'Needs an active subscription'
                    : 'Not configured'}
              </Typography>
            ) : row.toggle ? (
              <Switch
                checked={draft >= 1}
                disabled={!canManage || busy}
                onChange={(event) =>
                  void applyChange(row, event.target.checked ? 1 : 0)}
                slotProps={{ input: { 'aria-label': row.label } }}
              />
            ) : (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <IconButton
                  size="small"
                  aria-label={`Remove one ${unitName}`}
                  disabled={!canManage || busy || draft <= 0}
                  onClick={() =>
                    setDrafts((previous) => ({
                      ...previous,
                      [row.kind]: Math.max(0, draft - 1),
                    }))}
                >
                  <RemoveRoundedIcon fontSize="inherit" />
                </IconButton>
                <Typography
                  variant="subtitle2"
                  sx={{ minWidth: 24, textAlign: 'center' }}
                >
                  {draft}
                </Typography>
                <IconButton
                  size="small"
                  aria-label={`Add one ${unitName}`}
                  disabled={!canManage || busy || draft >= entry.max}
                  onClick={() =>
                    setDrafts((previous) => ({
                      ...previous,
                      [row.kind]: Math.min(entry.max, draft + 1),
                    }))}
                >
                  <AddRoundedIcon fontSize="inherit" />
                </IconButton>
                {changed ? (
                  <Button
                    size="small"
                    variant="outlined"
                    color="primary"
                    disabled={!canManage || busy}
                    onClick={() => void applyChange(row, draft)}
                  >
                    {draft === 0 ? 'Remove' : 'Apply'}
                  </Button>
                ) : null}
              </Stack>
            )}
          </Stack>
        )
      })}
      <Typography variant="caption" color="text.secondary">
        {'Changes prorate onto your current billing period. Seat and ' +
          'dataset add-ons stop at your plan\'s hard cap — beyond it, ' +
          'upgrade the plan instead.'}
      </Typography>
    </Stack>
  )
}
