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
  COMMITMENT_MONTHS,
  type BillingTerm,
} from '@aglyn/aglyn/app-utils/billing-term'
import { parseLockdownRefusal, type LockdownRefusalNotice } from '@aglyn/aglyn'
import type { OrgPlan } from '@aglyn/aglyn'
import { AI_CREDITS_PER_BLOCK } from '@aglyn/aglyn/app-utils/ai-credit-blocks'
import {
  ADDON_KINDS,
  addonMaxForPlan,
  addonUnitUsd,
  bundleAddonLabel,
  bundleAddonsParam,
  bundleListPriceCents,
  describeBundleAddon,
  fitBundleAddonsToPlan,
  planSellsAddon,
  TOGGLE_ADDON_KIND_LIST,
  type AddonKind,
  type BundleAddons,
} from '@aglyn/aglyn/app-utils/bundle-intent'
import { useLoading } from '@aglyn/shared-ui-jsx'
import { useSnackbar } from '@aglyn/shared-ui-snackstack'
import {
  Alert,
  Box,
  Button,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useUser } from '@aglyn/tenant-feature-instance'
import { authorizedFetch } from '@aglyn/shared-util-http/authorized-token'
import LockdownNotice from '../lockdown-notice.component'
import { taxExplanation } from '../../utils/tax-explanation'

/** What `/api/billing/checkout` `action: 'preview'` answers with. */
interface QuoteState {
  preview?: {
    subtotalCents: number
    taxCents: number
    totalCents: number
    currency: string
    taxComplete: boolean
    taxReason: string | null
    /** What the discounts took off, positive cents; absent on older payloads. */
    discountCents?: number
  }
  customerTaxExempt?: string | null
  hasTaxId?: boolean
  promotionCodeApplied?: string | null
  /** Stripe's `coupon.duration` for the applied code: `once`, `repeating` or `forever`. */
  promotionCodeDuration?: string | null
  promotionCodeDurationInMonths?: number | null
  /**
   * What the code takes off, sent with the two answers that carry no price
   * (AGL-4157) so the card can show the list total after it.
   */
  promotionCodePercentOff?: number | null
  promotionCodeAmountOffUsd?: number | null
  /**
   * The code takes its discount off the plan's base price alone (AGL-4159):
   * add-ons and usage past the plan's limits bill in full.
   */
  promotionCodeBasePriceOnly?: boolean | null
  needsBillingDetails?: boolean
  needsBillingAddress?: boolean
  /**
   * A one-time website build fee on the first invoice (AGL-4244), read by
   * the server from the proposal or the link. Inside the Stripe figures
   * above when they are there; added to the list total when they are not.
   */
  buildFee?: { amountCents: number; label: string } | null
  /**
   * The credit card fee on this payment, when the saved payment method is a
   * credit card. Inside the Stripe figures above, like the build fee.
   */
  creditCardFee?: { amountCents: number; label: string; percent?: number } | null
}

/** The fee's own row: "Website build · one time". */
function BuildFeeRow({ fee, currency }: { fee: { amountCents: number; label: string }; currency: string }) {
  return (
    <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
      <Typography variant="body2">{`${fee.label} · one time`}</Typography>
      <Typography variant="body2">{money(fee.amountCents, currency)}</Typography>
    </Stack>
  )
}

/** Said under a total that carries a credit card fee. */
export const CREDIT_CARD_FEE_QUOTE_CAPTION =
  'We add this fee because your payment method is a credit card. It applies to credit cards ' +
  'only and is no more than what accepting the card costs us. To pay without it, add a bank ' +
  'account or a debit card under Payment methods and make it your default.'

/** Said under a total that carries a build fee. */
export const BUILD_FEE_QUOTE_CAPTION =
  'The build fee is charged once, with this first payment. The plan renews without it.'

export interface BillingPlanQuoteProps {
  orgId?: string | null
  /** The plan being quoted, or null when nothing is selected. */
  plan: string | null
  interval: BillingTerm
  canManage: boolean
  /**
   * The code Stripe resolved and applied to the quote above, or '' for none.
   *
   * ⚠️ Owned by the page, not by this card. The purchase is made by
   * `startSubscribe` on the Billing page and the code has to reach the body it
   * POSTs; held in this component's own `useState` it reached the preview and
   * nothing else, so the quote re-priced, this card said the total already
   * included the code, and the card was charged the undiscounted amount.
   */
  appliedCode: string
  /**
   * Report what the SERVER applied — never what was typed.
   *
   * The value handed back is `promotionCodeApplied` off the preview, so a
   * code Stripe declined to resolve leaves the page's copy empty and cannot
   * be carried into a purchase as though it had worked. It comes back on the
   * answers with no price too (AGL-4157): a workspace with no card or address
   * yet keeps its link's code for the quote and the purchase that follow.
   */
  onAppliedCodeChange: (code: string) => void
  /**
   * The add-ons quoted with the plan (AGL-3955), owned by the page like the
   * code: the quote prices exactly what the purchase will send. Fitted to the
   * plan here, so a kind it does not sell is never quoted.
   */
  addons?: BundleAddons
  /** Present when the add-ons can be changed here: the switches render. */
  onAddonsChange?: (next: BundleAddons) => void
  /**
   * The add-ons the link named (AGL-4026): only these get a row, so a link
   * for Site Care alone does not offer the Event Calendar too. A row stays
   * once shown, switched off or counted down to zero, so the owner can take
   * it back. Absent, the add-ons in `addons`.
   */
  offered?: readonly AddonKind[]
  /**
   * Present when the cadence can be changed here (AGL-4026): Yearly and
   * Monthly render at the top of the card, and the total follows.
   */
  onIntervalChange?: (interval: BillingTerm) => void
  /**
   * Whether the yearly plan paid monthly is offered here (AGL-4286): the
   * release flag is on for the workspace, or it is already on that term.
   */
  offersYearMonthly?: boolean
  /**
   * A promotion code the link carried (AGL-3955), tried on the first quote.
   * One that Stripe refuses is left off with a one-line notice, never an
   * error: the owner is mid-purchase on a phone.
   */
  initialCoupon?: string | null
  /** A one-line notice from the page: what the link asked for that was left off. */
  linkNotice?: string | null
  /** A line under the total: the bundle's domain, bought after subscribing. */
  footer?: ReactNode
  /**
   * The staff bundle link the owner opened (AGL-4244), sent with each quote
   * so the server prices the build fee its record carries.
   */
  bundleLinkId?: string | null
  /**
   * The build fee the page already knows is due (the proposal's), shown in
   * the list total while no quote has landed: on its way, or refused. Once a
   * quote lands, the server's answer decides whether a fee is charged.
   */
  expectedBuildFee?: { amountCents: number; label: string } | null
  /** The priced total each time the quote lands, or null while there is none. */
  onQuoted?: (preview: { totalCents: number; currency: string } | null) => void
}

const ADDON_ROW_KINDS = TOGGLE_ADDON_KIND_LIST as readonly string[]

/**
 * "$49/mo", "$588/yr", "$15/mo each"; for Aglyn AI credits, the block's
 * terms: "5,000 credits a block · $10/mo each" (AGL-4144).
 */
function addonPrice(
  kind: AddonKind,
  plan: OrgPlan,
  interval: BillingTerm,
): string {
  const unit = addonUnitUsd(kind, plan)
  if (unit == null) return ''
  const each = ADDON_ROW_KINDS.includes(kind) ? '' : ' each'
  const price = interval === 'year' ? `$${unit * 12}/yr${each}` : `$${unit}/mo${each}`
  return kind === 'aiAddon'
    ? `${AI_CREDITS_PER_BLOCK.toLocaleString()} credits a block · ${price}`
    : price
}

function money(cents: number, currency: string): string {
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(cents / 100)
}

/**
 * What a resolved code takes off the list total (AGL-4157), for a card with
 * no Stripe figures yet: a percentage of the whole bundle, or an amount off
 * the charge, never more than the total. Labeled before tax like the total
 * it adjusts.
 *
 * A code limited to the plan's base price (AGL-4159, `basePriceOnly`) is
 * taken off `planCents`, the plan's own list price, and never off the
 * add-ons beside it, which is what Stripe will do with it.
 */
export function listDiscountCents(
  listCents: number,
  terms: {
    percentOff?: number | null
    amountOffUsd?: number | null
    basePriceOnly?: boolean | null
    planCents?: number
  },
): number {
  const base =
    terms.basePriceOnly && typeof terms.planCents === 'number'
      ? Math.min(listCents, terms.planCents)
      : listCents
  if (terms.percentOff) {
    return Math.min(base, Math.round((base * terms.percentOff) / 100))
  }
  if (terms.amountOffUsd) {
    return Math.min(base, Math.round(terms.amountOffUsd * 100))
  }
  return 0
}

/**
 * How long the code's discount lasts, in the sentence under the total, or
 * null when Stripe did not say. A discount that ends is stated with the price
 * it ends at, as the purchase confirm does: `renewal` is the list price of
 * everything quoted, which is what the subscription bills once it ends.
 *
 * A code limited to the plan's base price (AGL-4159) says so, and says what
 * it does not cover: the add-ons and usage past the plan's limits bill as
 * usual from the first charge. A whole-subscription code makes no claim about
 * usage either way.
 */
export function codeDurationSentence(
  code: string,
  duration: string | null | undefined,
  months: number | null | undefined,
  renewal: string,
  basePriceOnly = false,
): string | null {
  const what = basePriceOnly ? ' covers the plan’s base price' : ' applies'
  const rest = basePriceOnly
    ? ' Add-ons and usage past the plan’s limits bill as usual.'
    : ''
  if (duration === 'forever') {
    return `Code ${code}${what} for as long as you subscribe.${rest}`
  }
  if (duration === 'once') {
    return basePriceOnly
      ? `Code ${code}${what} on the first charge only; after it, ${renewal}.${rest}`
      : `Code ${code} applies to the first charge only; after it, ${renewal}.`
  }
  if (duration === 'repeating' && months) {
    return `Code ${code}${what} for the first ${months} months; after that, ${renewal}.${rest}`
  }
  return null
}

/**
 * What this plan will actually cost, tax included, BEFORE anything is charged.
 *
 * ## Why this exists at all
 *
 * Checkout displayed the tax as the address was typed, and deleting Checkout
 * deleted that. Rebuilding it as a client-side sum would be worse than
 * nothing: a total our arithmetic produced and Stripe's invoice then
 * contradicts is the number that ends up in front of a tax authority. So the
 * figures come from Stripe's own invoice preview, and the only thing computed
 * here is which sentence explains them.
 *
 * ## The total before tax (AGL-4026)
 *
 * What the paragraph above rules out is a TAX figure of our own. A total at
 * list price, labeled before tax, is a different claim: it is the sum of the
 * prices on /pricing for exactly what is switched on, and the card shows it
 * whenever Stripe has no figures for the bundle as it stands — no billing
 * address yet, a quote on its way, a quote that failed — so an owner opening
 * a link always sees what the bundle costs and sees it move as they change
 * it. Stripe's figures replace it as soon as they land. Designed in the
 * Figma file "Aglyn Console (web)" (gSzLG5uHiuBFJ5AK1Mr6KE), frame 6:110.
 *
 * ## The zero that has four meanings
 *
 * `taxCents: 0` can mean reverse charge applied, the customer is exempt, the
 * jurisdiction charges nothing — or that Stripe could not compute it at all,
 * because `automatic_tax` answers `requires_location_inputs` with a tax of
 * zero. The last one is not a quote, it is a guess, and it is the one a
 * customer would discover on the invoice. `taxExplanation` separates them and
 * says which; a total that is not final is not shown as one.
 *
 * ## The promotion code
 *
 * Checkout's "Add promotion code" box was the only way a code could be
 * redeemed, and it went with the panel. This is its replacement, on the
 * resolve-then-apply path the route already had: `discounts[0][promotion_code]`
 * takes the code's ID, never the string a customer types, so the server looks
 * it up and reports whether it resolved. An invalid or expired code says so
 * HERE — before anything is charged — rather than failing at the purchase.
 */
export default function BillingPlanQuoteComponent({
  orgId,
  plan,
  interval,
  canManage,
  appliedCode,
  onAppliedCodeChange,
  addons,
  onAddonsChange,
  offered,
  onIntervalChange,
  offersYearMonthly,
  initialCoupon,
  linkNotice,
  footer,
  onQuoted,
  bundleLinkId,
  expectedBuildFee,
}: BillingPlanQuoteProps) {
  const knownPlan = plan ? (plan as OrgPlan) : null
  const quotedAddons = knownPlan ? fitBundleAddonsToPlan(addons, knownPlan).addons : {}
  // A stable key for the effect below: the add-ons as the link writes them,
  // the AI credit blocks included.
  const addonsKey = bundleAddonsParam(quotedAddons)
  // The link's code is tried once, on the first quote, and then belongs to
  // the box like any typed code.
  const linkCoupon = useRef<string | null>(initialCoupon?.trim() || null)
  // The link's code while its answer has not landed yet. Only the newest
  // quote's answer lands, so a re-quote sent before it (the page settling
  // its interval right after the card mounts) would otherwise go out with
  // no code and the code's own answer would be dropped as stale: a proposal
  // with a base-price-free code showed the plan's list price. A re-quote
  // carries this code until an answer for it lands.
  const linkCodeInFlight = useRef<string | null>(null)
  const [couponNotice, setCouponNotice] = useState<string | null>(null)
  const { data: user } = useUser()
  // Keyed by presence, not identity: a refreshed token object is the same
  // signed-in user and must not re-quote.
  const userReady = Boolean(user)
  const { enqueueSnackbar } = useSnackbar()
  const { queueLoading } = useLoading()
  const [quote, setQuote] = useState<QuoteState | null>(null)
  const [codeInput, setCodeInput] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  /**
   * A checkout feature lockdown, held PARSED rather than flattened (AGL-1558).
   *
   * The quote rides `/api/billing/checkout`, which staff can lock over a live
   * billing bug. The customer reading a 423 here is mid-purchase and wondering
   * whether they were charged, and the two fields a snackbar cannot carry —
   * the support address and the expected-back line — are exactly the two that
   * answer that.
   */
  const [lockdown, setLockdown] = useState<LockdownRefusalNotice | null>(null)

  // The quote asked for last. A count typed digit by digit asks for one
  // quote per digit, and only the newest answer may land (AGL-4026).
  const quoteSeq = useRef(0)
  const fetchQuote = useCallback(
    // `carried`: the code the page already holds, re-quoted on a new plan or
    // interval. One limited to another plan (AGL-4159) is left off with a
    // notice, as a link's is, rather than left applied to a plan it is not
    // for — a quote with no figures shows no code box to remove it from.
    async (promotionCode: string, fromLink = false, carried = false) => {
      if (!orgId || !plan || !user) return
      const mine = ++quoteSeq.current
      setBusy(true)
      setFailed(false)
      try {
        const response = await authorizedFetch(user, '/api/billing/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'preview',
            orgId,
            plan,
            interval,
            promotionCode,
            // Quoted on the same invoice as the plan, so the total shown is
            // the total charged (AGL-3955).
            ...(addonsKey ? { addons: quotedAddons } : {}),
            // The link's build fee is read from its record (AGL-4244).
            ...(bundleLinkId ? { bundleLinkId } : {}),
          }),
        })
        const payload = await response.json().catch(() => ({}))
        if (mine !== quoteSeq.current) return
        // The link's code has its answer: applied or refused, it is settled.
        if (fromLink && promotionCode === linkCodeInFlight.current) {
          linkCodeInFlight.current = null
        }
        const locked = parseLockdownRefusal(response.status, payload)
        if (locked) return void setLockdown(locked)
        // The link's code did not resolve: say so in one line and quote
        // without it, rather than greeting the owner with an error. Only the
        // code's own refusal, which carries no `code`: an add-on refusal
        // (`unknown_addon`, `addon_over_max`…) is not the coupon's fault.
        // A code limited to another plan says which plan it is for.
        const planRefusal = payload?.promotionCodeRefusal === 'plan'
        if (
          !response.ok &&
          response.status === 400 &&
          (fromLink || (carried && planRefusal)) &&
          promotionCode &&
          !payload?.code
        ) {
          setCouponNotice(
            planRefusal
              ? `The code ${promotionCode}${fromLink ? ' from your link' : ''} ` +
                  `was left off. ${payload?.error ?? ''}`.trim()
              : `The code ${promotionCode} from your link is not valid or has ` +
                  'expired, so it was left off.',
          )
          onAppliedCodeChange('')
          setBusy(false)
          return void fetchQuoteRef.current?.('', false)
        }
        if (!response.ok) {
          // The server's own sentence for a code it does not recognize; the
          // generic fallback survives for everything that is not a lockdown.
          const message = payload?.error ?? 'We could not price that plan.'
          setCodeError(message)
          enqueueSnackbar(message, { variant: 'warning', persist: false })
          return
        }
        setCodeError(null)
        setQuote(payload as QuoteState)
        onAppliedCodeChange(payload?.promotionCodeApplied ?? '')
        if (payload?.preview) {
          onQuoted?.({
            totalCents: Number(payload.preview.totalCents ?? 0),
            currency: String(payload.preview.currency ?? 'usd'),
          })
        } else {
          onQuoted?.(null)
        }
      } catch {
        if (mine !== quoteSeq.current) return
        setFailed(true)
        onQuoted?.(null)
      } finally {
        if (mine === quoteSeq.current) setBusy(false)
      }
    },
    // `quotedAddons` is keyed by `addonsKey`: a fresh object every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orgId, plan, interval, addonsKey, bundleLinkId, user, enqueueSnackbar, onAppliedCodeChange, onQuoted],
  )
  const fetchQuoteRef = useRef<
    ((code: string, fromLink?: boolean, carried?: boolean) => Promise<void>) | null
  >(null)
  fetchQuoteRef.current = fetchQuote

  useEffect(() => {
    // Re-quoted when the plan, the interval or the add-ons change. The
    // preview is deliberately above the idempotency claim on the server, so
    // comparing two plans cannot burn the key that pays for one. The link's
    // coupon is tried on the first quote only.
    //
    // Only once the quote can actually be sent. The card can mount before the
    // signed-in user (or the org) has loaded, and `fetchQuote` returns
    // without a request then. This effect used to spend the link's code on
    // that empty call and never re-run, so a proposal opened from the menu
    // got no first quote and every later one went out without its code: a
    // base-price-free partner code showed the plan's list price.
    if (!plan || !orgId || !user) return
    // Stripe's figures were for the bundle as it was. Until the new ones
    // land, the card shows the list total for the bundle as it is now.
    setQuote(null)
    onQuoted?.(null)
    const fromLink = linkCoupon.current ?? linkCodeInFlight.current
    linkCoupon.current = null
    if (fromLink && !appliedCode) {
      linkCodeInFlight.current = fromLink
      setCodeInput(fromLink)
      void fetchQuote(fromLink, true)
      return
    }
    void fetchQuote(appliedCode, false, Boolean(appliedCode))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, interval, addonsKey, orgId, userReady])

  // A code that reaches the card after it mounted (the proposal's, read
  // after the page first rendered, or changed while it is open) is tried
  // the way a link's is, unless the owner already holds a code.
  const lastInitialCoupon = useRef<string | null>(initialCoupon?.trim() || null)
  useEffect(() => {
    const next = initialCoupon?.trim() || null
    if (next === lastInitialCoupon.current) return
    lastInitialCoupon.current = next
    if (!next || appliedCode) return
    if (!plan || !orgId || !user) {
      // The effect above tries it once the quote can be sent.
      linkCoupon.current = next
      return
    }
    linkCodeInFlight.current = next
    setCodeInput(next)
    void fetchQuote(next, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCoupon])

  if (!plan) return null

  /*
   * What the link asked for that is not here (AGL-3955), in one line each:
   * an add-on nobody sells under that name or the plan does not carry, and a
   * code Stripe would not resolve. Never an error page.
   */
  const notices =
    linkNotice || couponNotice ? (
      <Stack spacing={1}>
        {linkNotice ? <Alert severity="info">{linkNotice}</Alert> : null}
        {couponNotice ? (
          <Alert severity="info" onClose={() => setCouponNotice(null)}>
            {couponNotice}
          </Alert>
        ) : null}
      </Stack>
    ) : null

  /*
   * The add-ons the link named (AGL-3955, AGL-4026), and only those: an
   * org-wide add-on as a switch, a counted one as a count (Aglyn AI credits
   * in blocks, AGL-4144). A row stays once shown, so switching an add-on off or
   * counting it down to zero can be undone. Each change re-quotes, and the
   * purchase sends exactly what is on.
   */
  const offeredKinds = offered ?? ADDON_KINDS.filter((kind) => (quotedAddons[kind] ?? 0) > 0)
  const addonKinds = knownPlan
    ? ADDON_KINDS.filter((kind) => offeredKinds.includes(kind) && planSellsAddon(kind, knownPlan))
    : []
  const toggleKinds = addonKinds.filter((kind) => ADDON_ROW_KINDS.includes(kind))
  const countedKinds = addonKinds.filter((kind) => !ADDON_ROW_KINDS.includes(kind))
  const setQuantity = (kind: AddonKind, quantity: number) => {
    if (!knownPlan || !onAddonsChange) return
    const next: BundleAddons = { ...quotedAddons }
    if (quantity > 0) next[kind] = Math.min(quantity, addonMaxForPlan(kind, knownPlan))
    else delete next[kind]
    onAddonsChange(next)
  }
  const switchRow = (kind: AddonKind, plan: OrgPlan) => {
    const quantity = quotedAddons[kind] ?? 0
    return (
      <FormControlLabel
        key={kind}
        disabled={busy || !canManage}
        control={
          <Switch
            size="small"
            checked={quantity > 0}
            onChange={(event) => setQuantity(kind, event.target.checked ? 1 : 0)}
          />
        }
        label={
          <Typography variant="body2">
            {describeBundleAddon(kind, Math.max(1, quantity))}
            <Typography component="span" variant="body2" color="text.secondary">
              {` · ${addonPrice(kind, plan, interval)}`}
            </Typography>
          </Typography>
        }
      />
    )
  }
  // A count is typed digit by digit, so it is never disabled while a quote
  // is on its way; the newest quote wins (`quoteSeq`).
  const countField = (kind: AddonKind, plan: OrgPlan) => (
    <TextField
      key={kind}
      size="small"
      type="number"
      label={kind === 'aiAddon' ? `${bundleAddonLabel(kind)}s` : bundleAddonLabel(kind)}
      helperText={addonPrice(kind, plan, interval)}
      value={quotedAddons[kind] ?? 0}
      disabled={!canManage}
      onChange={(event) =>
        setQuantity(kind, Math.max(0, Math.floor(Number(event.target.value) || 0)))
      }
      slotProps={{ htmlInput: { min: 0, max: addonMaxForPlan(kind, plan), step: 1 } }}
      sx={{ width: (theme) => theme.spacing(kind === 'aiAddon' ? 26 : 18) }}
    />
  )
  const addonRows =
    knownPlan && onAddonsChange && addonKinds.length ? (
      <Stack spacing={0}>
        <Typography variant="overline" color="text.secondary">
          {'Add-ons'}
        </Typography>
        {toggleKinds.map((kind) => switchRow(kind, knownPlan))}
        {countedKinds.length ? (
          <Stack direction="row" useFlexGap spacing={1.5} sx={{ flexWrap: 'wrap', pt: 1.5 }}>
            {countedKinds.map((kind) => countField(kind, knownPlan))}
          </Stack>
        ) : null}
      </Stack>
    ) : null

  /* Yearly or Monthly, where the total is (AGL-4026). */
  const cadence = onIntervalChange ? (
    <Stack spacing={0.5}>
    <ToggleButtonGroup
      exclusive
      size="small"
      color="primary"
      value={interval}
      onChange={(_event, next) => (next ? onIntervalChange(next) : undefined)}
      aria-label="Billing cadence"
    >
      <ToggleButton value="year">{'Yearly'}</ToggleButton>
      {offersYearMonthly || interval === 'yearMonthly' ? (
        <ToggleButton value="yearMonthly">{'Yearly, paid monthly'}</ToggleButton>
      ) : null}
      <ToggleButton value="month">{'Monthly'}</ToggleButton>
    </ToggleButtonGroup>
    {interval === 'yearMonthly' ? (
      <Typography variant="caption" color="text.secondary">
        {`The yearly price, charged each month. A ${COMMITMENT_MONTHS}-month commitment: ` +
          'if you cancel, the plan stays on and is billed until the term ends.'}
      </Typography>
    ) : null}
    </Stack>
  ) : interval === 'yearMonthly' ? (
    <Typography variant="caption" color="text.secondary">
      {`The yearly price, charged each month on a ${COMMITMENT_MONTHS}-month commitment.`}
    </Typography>
  ) : null

  if (lockdown) {
    return <LockdownNotice notice={lockdown} onClose={() => setLockdown(null)} />
  }

  const preview = failed ? undefined : quote?.preview
  if (!preview) {
    // No figures from Stripe for the bundle as it stands: no billing address
    // yet, the quote still on its way, or a quote that failed. The card still
    // says what the bundle costs, at list price and labeled before tax
    // (AGL-4026), and the figure moves with every change.
    const needsDetails = !!(quote?.needsBillingDetails || quote?.needsBillingAddress)
    const per = interval === 'year' ? '/yr' : '/mo'
    const listCents = knownPlan
      ? bundleListPriceCents({ plan: knownPlan, interval, addons: quotedAddons })
      : 0
    // The code the server resolved on an answer with no price (AGL-4157): a
    // workspace with no Stripe customer or no address yet. Shown with what it
    // takes off, so the owner a proposal sent here sees the price they were
    // offered before they add a card.
    const listCode = !failed ? (quote?.promotionCodeApplied ?? '') : ''
    // A code for the plan's base price alone (AGL-4159) comes off the plan's
    // own list price, never the add-ons.
    const basePriceOnly = quote?.promotionCodeBasePriceOnly === true
    const listDiscount = listCode
      ? listDiscountCents(listCents, {
          percentOff: quote?.promotionCodePercentOff,
          amountOffUsd: quote?.promotionCodeAmountOffUsd,
          basePriceOnly,
          planCents:
            basePriceOnly && knownPlan
              ? bundleListPriceCents({ plan: knownPlan, interval, addons: {} })
              : undefined,
        })
      : 0
    // A build fee is charged once, with this first payment (AGL-4244). The
    // server's answer decides it once one lands; until then (the quote on
    // its way, or one that failed) the fee the page knows is due is shown,
    // so the list total never reads as the plan alone.
    const listFee = quote && !failed ? (quote.buildFee ?? null) : (expectedBuildFee ?? null)
    // A discount that ends, or a one-time fee, makes the total the first
    // charge, not the price per period, so it carries no "/yr".
    const totalPer =
      listFee || (listDiscount > 0 && quote?.promotionCodeDuration !== 'forever') ? '' : per
    const codeSentence =
      listDiscount > 0
        ? codeDurationSentence(
            listCode,
            quote?.promotionCodeDuration,
            quote?.promotionCodeDurationInMonths,
            money(listCents, 'usd') + per,
            basePriceOnly,
          )
        : null
    return (
      <Stack spacing={1.5}>
        {notices}
        {cadence}
        {addonRows}
        {knownPlan ? (
          <Stack spacing={0.5}>
            {listFee ? (
              <>
                <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                  <Typography variant="body2">{'Plan'}</Typography>
                  <Typography variant="body2">{money(listCents, 'usd') + per}</Typography>
                </Stack>
                <BuildFeeRow fee={listFee} currency="usd" />
              </>
            ) : null}
            {listDiscount > 0 ? (
              <>
                <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                  <Typography variant="body2">{'Subtotal'}</Typography>
                  <Typography variant="body2">{money(listCents, 'usd') + per}</Typography>
                </Stack>
                <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
                  <Typography variant="body2">{`Discount (${listCode})`}</Typography>
                  <Typography variant="body2" color="success.main">
                    {`−${money(listDiscount, 'usd')}`}
                  </Typography>
                </Stack>
              </>
            ) : null}
            <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
              <Typography variant="body2" sx={{ fontWeight: 'bold' }}>
                {'Total before tax'}
              </Typography>
              <Typography variant="body2" sx={{ fontWeight: 'bold' }}>
                {money(listCents - listDiscount + (listFee?.amountCents ?? 0), 'usd') + totalPer}
              </Typography>
            </Stack>
            {codeSentence ? (
              <Typography variant="caption" color="success.main">
                {codeSentence}
              </Typography>
            ) : null}
            {listFee ? (
              <Typography variant="caption" color="text.secondary">
                {BUILD_FEE_QUOTE_CAPTION}
              </Typography>
            ) : null}
            <Typography variant="caption" color={failed ? 'warning.main' : 'text.secondary'}>
              {failed
                ? 'We could not get the total with tax from Stripe just now. Nothing has been charged.'
                : needsDetails
                  ? 'Add your billing address to see the total with tax; Pay asks for anything missing.'
                  : busy
                    ? 'Getting the total with tax from Stripe…'
                    : 'Tax is added from your billing address when you pay.'}
            </Typography>
          </Stack>
        ) : null}
        {footer}
      </Stack>
    )
  }

  const tax = taxExplanation({
    taxComplete: preview.taxComplete,
    taxCents: preview.taxCents,
    taxReason: preview.taxReason,
    customerTaxExempt: quote?.customerTaxExempt,
  })
  // Stripe's `subtotal` is PRE-discount and its `total` is POST-discount, so
  // the rows below cannot be made to add up while the discount is missing from
  // them: $25.00 subtotal, $0.05 tax and a $0.80 total is a card that asks the
  // reader to believe arithmetic that does not work. `?? 0` is the honest
  // reading of a payload without the field — no discount row rather than a
  // fabricated one.
  const discountCents = preview.discountCents ?? 0

  return (
    <Stack spacing={1.5}>
      {notices}
      {cadence}
      {addonRows}
      {/* The build fee as its own line (AGL-4244). It is inside Stripe's
          subtotal below, which is why it is named rather than added. */}
      {quote?.buildFee ? <BuildFeeRow fee={quote.buildFee} currency={preview.currency} /> : null}
      {/* The credit card fee as its own line, shown BEFORE payment, as the
          card networks require; inside Stripe's subtotal like the build fee. */}
      {quote?.creditCardFee ? (
        <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
          <Typography variant="body2">{quote.creditCardFee.label}</Typography>
          <Typography variant="body2">
            {money(quote.creditCardFee.amountCents, preview.currency)}
          </Typography>
        </Stack>
      ) : null}
      <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
        <Typography variant="body2">{'Subtotal'}</Typography>
        <Typography variant="body2">
          {money(preview.subtotalCents, preview.currency)}
        </Typography>
      </Stack>
      {/* The line that makes the other three reconcile. Rendered only when
          something was actually discounted, and labelled with the code that
          did it so the row names its own cause. */}
      {discountCents > 0 ? (
        <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
          <Typography variant="body2">
            {appliedCode ? `Discount (${appliedCode})` : 'Discount'}
          </Typography>
          <Typography variant="body2" color="success.main">
            {`−${money(discountCents, preview.currency)}`}
          </Typography>
        </Stack>
      ) : null}
      <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
        <Typography variant="body2">{'Tax'}</Typography>
        <Typography variant="body2">
          {/* A dash, not "$0.00", when Stripe has not computed it. Printing a
              zero would be a claim nobody checked. */}
          {tax.totalIsFinal ? money(preview.taxCents, preview.currency) : '—'}
        </Typography>
      </Stack>
      <Divider />
      <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
        <Typography variant="body2" sx={{ fontWeight: 'bold' }}>
          {tax.totalIsFinal ? 'Total today' : 'Total before tax'}
        </Typography>
        <Typography variant="body2" sx={{ fontWeight: 'bold' }}>
          {money(preview.totalCents, preview.currency)}
        </Typography>
      </Stack>
      {/* The sentence that makes a zero legible. Always shown, including when
          tax WAS charged — an unexplained figure is the same problem in the
          other direction. */}
      <Typography
        variant="caption"
        color={tax.totalIsFinal ? 'text.secondary' : 'warning.main'}
      >
        {tax.sentence}
      </Typography>
      {quote?.buildFee ? (
        <Typography variant="caption" color="text.secondary">
          {BUILD_FEE_QUOTE_CAPTION}
        </Typography>
      ) : null}
      {quote?.creditCardFee ? (
        <Typography variant="caption" color="text.secondary">
          {CREDIT_CARD_FEE_QUOTE_CAPTION}
        </Typography>
      ) : null}

      {/*
        The tax ID prompt, positioned where it can still change the outcome.
        A business tax ID is an input to what Stripe charges — it is what makes
        reverse charge apply — and the card that collects one sits further down
        this same page. A customer who finds it AFTER subscribing has already
        paid VAT that would have been zeroed.

        Shown only when tax is actually being charged and no ID is on file.
        Deliberately does NOT promise the tax will drop: whether a registration
        changes the outcome is Stripe's determination and depends on
        jurisdiction, so this raises the question rather than answering it.
      */}
      {footer}

      {tax.kind === 'charged' && quote?.hasTaxId === false ? (
        <Alert severity="info">
          {'Registered for VAT, GST or a similar business tax? Add your tax ID ' +
            'in Billing before you subscribe — in some countries it changes ' +
            'what you are charged, and it can only affect invoices issued ' +
            'after it is on file.'}
        </Alert>
      ) : null}

      {canManage ? (
        <Box>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
            <TextField
              label="Promotion code"
              size="small"
              value={codeInput}
              disabled={busy}
              onChange={(event) => setCodeInput(event.target.value)}
              slotProps={{ htmlInput: { 'aria-label': 'Promotion code' } }}
            />
            <Button
              size="small"
              disabled={busy || !codeInput.trim()}
              onClick={() => {
                const dequeue = queueLoading()
                void fetchQuote(codeInput.trim()).finally(dequeue)
              }}
              sx={{ mt: 0.5 }}
            >
              {'Apply'}
            </Button>
            {/*
              The way back OFF a code, which Apply cannot be.

              Apply is disabled on an empty box, so once a code resolved there
              was no gesture that removed it — harmless while the code only
              re-priced a quote, and not harmless now that it decides what the
              card is charged. A customer who applied the wrong one of two
              codes could otherwise only get rid of it by leaving the page.

              Re-quotes with an empty code, so the total, the discount row and
              the page's copy of the applied code are all re-established by the
              SERVER rather than cleared locally into a state Stripe never
              agreed to.
            */}
            {appliedCode ? (
              <Button
                size="small"
                color="inherit"
                disabled={busy}
                onClick={() => {
                  setCodeInput('')
                  const dequeue = queueLoading()
                  void fetchQuote('').finally(dequeue)
                }}
                sx={{ mt: 0.5 }}
              >
                {'Remove'}
              </Button>
            ) : null}
          </Stack>
          {codeError ? (
            <Alert severity="warning" sx={{ mt: 1 }} onClose={() => setCodeError(null)}>
              {codeError}
            </Alert>
          ) : null}
          {appliedCode ? (
            <Typography variant="caption" color="success.main" sx={{ display: 'block', mt: 1 }}>
              {quote?.promotionCodeBasePriceOnly === true
                ? `Code ${appliedCode} applied to the plan’s base price — the total ` +
                  'above already includes it. Add-ons and usage past the plan’s ' +
                  'limits bill as usual.'
                : `Code ${appliedCode} applied — the total above already includes it.`}
            </Typography>
          ) : null}
        </Box>
      ) : null}
    </Stack>
  )
}
