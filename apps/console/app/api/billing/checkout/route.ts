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

import { createHash } from 'node:crypto'
import {
  claimAttempt,
  isCustomPricedPlan,
  isOrgSubscriptionLive,
  PLATFORM_BRAND_NAME,
  planSellsSiteCare,
  pluginRequestFromWeb,
  type AttemptClaim,
  type OrgPlan,
} from '@aglyn/aglyn/server'
// By its own module, not the server barrel route specs stub with a partial
// object.
import {
  PLAN_LABELS,
} from '@aglyn/aglyn/app-utils/plan-entitlements'
import {
  emailUnverifiedResponse,
  featureLockdownRefusal,
  firebaseAdmin,
  isImpersonationSession,
  memberHasOrgPermission,
  readOrgBilling,
  resolveOrgMembership,
} from '@aglyn/tenant-data-admin'
import {
  COMMITMENT_DEFAULT_MESSAGE,
  commitmentOfferedTo,
} from '../../../../utils/server/subscription-commitment'
import {
  INTERNAL_TRAFFIC_PARAM,
  INTERNAL_TRAFFIC_VALUE,
} from '../../../../utils/internal-traffic'
import { configuredPriceFault } from '../../../../utils/stripe-price-fault'
import {
  COMMITMENT_MONTHS,
  COMMITMENT_TERMS_VERSION,
  billingTermInterval,
  commitmentDefaultOutstanding,
  parseBillingTerm,
  type BillingTerm,
} from '@aglyn/aglyn/app-utils/billing-term'
import {
  ADDON_KINDS,
  addonMaxForPlan,
  addonPriceEnvName,
  addonPriceId,
  addonUnitUsd,
  meteredPriceId,
  planPriceIdForTerm,
  type AddonKind,
} from '@aglyn/tenant-data-admin/server/billing-addons'
import {
  bundleAddonLabel,
  parseBundleAddons,
  type BundleAddons,
} from '@aglyn/aglyn/app-utils/bundle-intent'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'
import {
  attachBuildFeeInvoice,
  buildFeeLineParams,
  buildFeeProduct,
  resolveDueBuildFee,
  type DueBuildFee,
} from '@aglyn/tenant-data-admin/server/build-fees'
import {
  BUILD_FEE_METADATA,
  buildFeeSourceKey,
} from '@aglyn/aglyn/app-utils/build-fee'
import {
  CREDIT_CARD_FEE,
  creditCardFeeCents,
  creditCardFeeIsOn,
  creditCardFeePercent,
  creditCardFeeRateCap,
} from '@aglyn/aglyn/app-utils/credit-card-fee'
import {
  creditCardFeeLineParams,
  creditCardFeeProduct,
  payInvoiceWithCardSurcharge,
  payerMayOweCreditCardFee,
  readCreditCardFeePayer,
} from '@aglyn/tenant-data-admin/server/credit-card-fee'
import {
  describeDiscountFullUse,
  orgDiscountFullUse,
} from '@aglyn/aglyn/app-utils/full-use-cost'
// Shared with the plan switch (AGL-4160), so both doors resolve and refuse a
// code by one set of rules.
import {
  resolvePromotionCode,
  type ResolvedPromotionCode,
} from '../../../../utils/server/promotion-code'

// lockdown-423: exempt — the payment recovery path — a billing-locked org must be able to pay
// its way out (AGL-1501 keeps those sessions for exactly this). That exemption is about
// the SCOPE verdict (org/host/user) and it stands: paying an existing subscription rides
// the subscription/invoices routes, untouched. The CHECKOUT feature gate below (AGL-1510)
// is a different question — it refuses only NEW checkout sessions, platform-wide, when
// staff have turned checkout off over a live billing bug.

/**
 * The plans checkout sells, by price (pricing v4, AGL-4126): Starter and Pro.
 * The plans v4 retired were removed outright (AGL-4245), so their
 * `STRIPE_PRICE_*` env (and the per-plan add-on env beside it, which
 * `billing-addons.ts` derives from `SELF_SERVE_PLANS`) is not read; a request
 * naming one finds no price.
 */
const PRICE_ENV: Record<string, string | undefined> = {
  starter: process.env.STRIPE_PRICE_STARTER,
  pro: process.env.STRIPE_PRICE_PRO,
}

/** Annual prices (AGL-269); absent envs make the toggle degrade to 501. */
const YEARLY_PRICE_ENV: Record<string, string | undefined> = {
  starter: process.env.STRIPE_PRICE_STARTER_YEARLY,
  pro: process.env.STRIPE_PRICE_PRO_YEARLY,
}



/**
 * Pinned so the preview and the subscription are priced by the SAME Stripe
 * version. `invoices/upcoming` and the shape of an invoice's tax fields have
 * both moved between versions; letting the account default decide would mean
 * the number shown and the number charged could come from different rules.
 */
const STRIPE_API_VERSION = '2024-06-20'

/** The amounts a customer is shown, in one shape for the preview and the invoice. */
export interface InvoiceAmounts {
  subtotalCents: number
  taxCents: number
  totalCents: number
  currency: string
  /** True when Stripe actually finished computing tax for this address. */
  taxComplete: boolean
  /**
   * Stripe's own `taxability_reason` for the first tax line, when there is
   * one — `reverse_charge`, `customer_exempt`, `standard_rated`,
   * `taxable_basis_reduced` and so on.
   *
   * Carried because a ZERO has four meanings and the customer who cares most
   * cannot tell them apart without it. Reported, never inferred: this is
   * Stripe's verdict, and inventing one of our own would put OUR number in
   * front of a tax authority.
   */
  taxReason: string | null
  /**
   * What the invoice's discounts take off, as a POSITIVE number of cents.
   *
   * `subtotal` is PRE-discount and `total` is POST-discount, so on a
   * discounted invoice the two figures beside each other do not reconcile and
   * no arithmetic available to the reader closes the gap: a $25.00 subtotal,
   * $0.05 of tax and a $0.80 total is three numbers that cannot all be true
   * unless the missing line is named. This is that line, and it is carried
   * for every invoice — zero when nothing was discounted — so a caller can
   * render it on the one rule "show it when it is non-zero" rather than by
   * inferring a discount from a subtotal that failed to add up.
   */
  discountCents: number
}

/**
 * Flatten a Stripe invoice (real or previewed) into the figures the plan card
 * renders.
 *
 * `taxComplete` is separate from the tax amount on purpose. `automatic_tax`
 * answers `requires_location_inputs` when it cannot resolve an address, and in
 * that state the tax is legitimately `0` — indistinguishable from a genuinely
 * untaxed sale unless the status is carried alongside. A total that quietly
 * omits tax is the one number this whole flow exists to get right, so the
 * caller is told whether it is trustworthy rather than left to infer it.
 */
export function describeInvoiceAmounts(invoice: any): InvoiceAmounts {
  // Both spellings: `total_tax_amounts` on the pinned 2024-06-20 version,
  // `total_taxes` on newer ones. Read defensively so a version bump degrades
  // to "no reason given" rather than to a wrong one.
  const taxLines = Array.isArray(invoice?.total_tax_amounts)
    ? invoice.total_tax_amounts
    : Array.isArray(invoice?.total_taxes)
      ? invoice.total_taxes
      : []
  // The same defensive pair for the discount lines. `total_discount_amounts`
  // is the pinned version's spelling; `total_discounts` is read alongside it
  // so a version bump degrades to "no discount line shown" — the figures the
  // customer already sees, minus one explanatory row — rather than to a
  // number invented out of `subtotal - total`, which would also swallow tax
  // and credits and report them as a discount.
  const discountLines = Array.isArray(invoice?.total_discount_amounts)
    ? invoice.total_discount_amounts
    : Array.isArray(invoice?.total_discounts)
      ? invoice.total_discounts
      : []
  return {
    subtotalCents: Number(invoice?.subtotal ?? 0),
    taxCents: Number(invoice?.tax ?? 0),
    totalCents: Number(invoice?.total ?? 0),
    currency: String(invoice?.currency ?? 'usd'),
    taxComplete: invoice?.automatic_tax?.status === 'complete',
    taxReason: taxLines[0]?.taxability_reason ?? null,
    // Summed rather than read off `[0]`: several coupons can stack onto one
    // invoice, and showing only the first would understate the discount while
    // looking exactly as authoritative as the correct figure.
    discountCents: discountLines.reduce(
      (total: number, line: any) => total + Number(line?.amount ?? 0),
      0,
    ),
  }
}

/**
 * What a promotion code does to this purchase against its full-use cost
 * (AGL-3473): the subscription metadata that records the verdict for staff
 * reporting, or none when no code was applied — or the verdict could not be
 * worked out.
 *
 * NEVER a refusal. A code is a sales tool staff hand out to close a deal, and
 * the customer redeeming it at checkout is not the person to tell that it
 * spends cost — no one who could act on that is here. So the code is applied
 * as it always was; the verdict rides on the subscription Stripe creates
 * (one request it was already making) and a code under cost is logged, so
 * staff can read what each discount spent.
 */
function promotionCodeFullUseMetadata(
  plan: OrgPlan,
  interval: 'month' | 'year',
  addons: BundleAddons,
  promo: ResolvedPromotionCode,
  billingTerm: BillingTerm = interval,
): Record<string, string> {
  if (!promo.id) return {}
  try {
    const assessed = orgDiscountFullUse(
      {
        plan,
        subscription: { status: 'active', interval, billingTerm },
        seatAddons: { ...addons },
      } as never,
      {
        percentOff: promo.percentOff ?? undefined,
        amountOffUsd: promo.amountOffUsd ?? undefined,
        // A code limited to the plan's base price (AGL-4159) reaches that
        // line alone (AGL-4161); the add-ons are judged at the price they
        // bill. It resolved for this plan, so the plan is one it reaches.
        ...(promo.limitedToProducts ? { basePriceOnly: true } : {}),
      },
      { duration: promo.duration ?? null, durationInMonths: promo.durationInMonths ?? null },
    )
    if (!assessed.ok) {
      console.info('[billing/checkout] promotion code under full-use cost', {
        code: promo.code,
        plan,
        interval,
        addons,
        verdict: describeDiscountFullUse(assessed),
      })
    }
    return {
      'metadata[full_use_ok]': String(assessed.ok),
      'metadata[full_use_coverage]': assessed.coverage.toFixed(3),
      'metadata[full_use_first_year_coverage]': assessed.firstYearCoverage.toFixed(3),
    }
  } catch (error) {
    console.error('[billing/checkout] full-use verdict unavailable', error)
    return {}
  }
}

/**
 * The add-ons a checkout asks for (AGL-3955): the `addons` map or link form
 * the bundle sends, read by the same parser the link and the proposal use,
 * plus the two flags the Billing page sent before it (`aiAddon`, AGL-2897;
 * `siteCare`, AGL-3954). Aglyn AI is a number of credit blocks (AGL-4144):
 * `ai:3` in the bundle, or `aiAddon: true` for at least one.
 */
function requestedAddons(body: any): {
  addons: BundleAddons
  dropped: string[]
} {
  const parsed = parseBundleAddons(body?.addons)
  const addons: BundleAddons = { ...parsed.addons }
  if (body?.aiAddon === true) addons.aiAddon = Math.max(1, addons.aiAddon ?? 0)
  if (body?.siteCare === true) addons.siteCare = 1
  return { addons, dropped: parsed.dropped }
}

/** The metadata key that records what a checkout subscription was created to sell. */
const CHECKOUT_FINGERPRINT_KEY = 'checkout_fingerprint'

/**
 * What a subscription create would sell, as one short value: its items and
 * quantities, its promotion code and its one-time build fee line.
 *
 * Read off the create's own params rather than rebuilt from the request, so
 * it changes exactly when the subscription Stripe would make changes, and a
 * new kind of line is covered without anyone remembering to add it here.
 */
function checkoutFingerprint(subParams: URLSearchParams): string {
  const selling = [...subParams.entries()]
    .filter(([key]) =>
      key.startsWith('items[') ||
      key.startsWith('discounts[') ||
      key.startsWith('add_invoice_items['),
    )
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('&')
  return createHash('sha256').update(selling).digest('hex').slice(0, 32)
}

/**
 * A subscription create's params as an `invoices/upcoming` query: the same
 * customer, items, discounts and one-time lines, so a figure read off the
 * preview is a figure of the invoice the create will make.
 */
function previewParamsFor(subParams: URLSearchParams): URLSearchParams {
  const preview = new URLSearchParams()
  for (const [key, value] of subParams.entries()) {
    if (key === 'customer' || key === 'automatic_tax[enabled]' || key.startsWith('discounts[')) {
      preview.append(key, value)
    } else if (key.startsWith('items[')) {
      preview.append(`subscription_details[items]${key.slice('items'.length)}`, value)
    } else if (key.startsWith('add_invoice_items[')) {
      preview.append(`invoice_items${key.slice('add_invoice_items'.length)}`, value)
    }
  }
  return preview
}

/** The next free index of a `prefix[n]` list in `params`. */
function nextListIndex(params: URLSearchParams, prefix: string): number {
  let next = 0
  for (const key of params.keys()) {
    if (!key.startsWith(`${prefix}[`)) continue
    const index = Number(key.slice(prefix.length + 1, key.indexOf(']', prefix.length)))
    if (Number.isInteger(index) && index >= next) next = index + 1
  }
  return next
}

/** `invoices/upcoming` for `params`, or null when Stripe refuses. */
async function fetchUpcomingInvoice(secretKey: string, params: URLSearchParams): Promise<any | null> {
  const response = await fetch(`https://api.stripe.com/v1/invoices/upcoming?${params.toString()}`, {
    headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': STRIPE_API_VERSION },
  })
  const invoice = await response.json()
  if (!response.ok) {
    console.error('[billing/checkout] preview failed', invoice?.error?.code)
    return null
  }
  return invoice
}

/**
 * The credit card fee the first invoice carries, or null for none: the fee
 * is off, the method is not a credit card, the address rules it out, or the
 * figures could not be read (a fee is never charged on a guess).
 *
 * `invoice` is the first invoice WITHOUT the fee, read only once the payer
 * is known to owe one, so a bank or debit payer costs no extra Stripe call.
 */
async function firstInvoiceCardFee(
  secretKey: string,
  paymentMethodId: string | null,
  customer: unknown,
  invoice: () => Promise<any | null>,
): Promise<{ amountCents: number; productId: string; percent: number } | null> {
  if (!creditCardFeeIsOn()) return null
  const payer = await readCreditCardFeePayer(paymentMethodId, customer, { secretKey })
  if (!payerMayOweCreditCardFee(payer) || creditCardFeeRateCap(payer.country, payer.state) <= 0) return null
  const product = await creditCardFeeProduct({ secretKey })
  if ('error' in product) {
    console.error('[billing/checkout] credit card fee product unavailable', product.error)
    return null
  }
  const figures = await invoice()
  if (!figures) return null
  const base = Number(figures.total_excluding_tax ?? figures.subtotal ?? 0)
  const amountCents = creditCardFeeCents({ amountCents: base, ...payer })
  return amountCents > 0
    ? { amountCents, productId: product.productId, percent: creditCardFeePercent(amountCents, base) }
    : null
}

/** The PaymentIntent states a new payment method can still be confirmed from. */
const RETRYABLE_INTENT_STATUSES = new Set([
  'requires_payment_method',
  'requires_confirmation',
  'requires_action',
])

/**
 * What to do with the subscriptions an earlier checkout left `incomplete`.
 *
 * - `reuse`: one of them sells exactly what this request sells, and its first
 *   invoice can still be paid. Pay that invoice instead of making another.
 * - `create`: nothing to reuse. Create as before; any leftover that sells
 *   something else has been cancelled.
 * - `busy`: a leftover's first payment is still processing (a bank debit). A
 *   new subscription now could charge the customer twice.
 */
type LeftoverOutcome =
  | { kind: 'reuse'; subscription: any }
  | { kind: 'create' }
  | { kind: 'busy' }

/**
 * Settle the `incomplete` subscriptions a declined or abandoned checkout left
 * on this customer, before this one creates anything.
 *
 * WHY: `payment_behavior: default_incomplete` FINALIZES the first invoice
 * when the subscription is created, before any card is charged, and Stripe
 * Tax bills its fee on every finalized invoice, paid or not. A declined card
 * left that subscription and invoice behind; the Billing page asks for
 * another card, and the next click ran this route again and created a SECOND
 * subscription and invoice. The tax fee was paid on both, and the first sat
 * `incomplete` until Stripe expired it 23 hours later. Paying the invoice
 * that already exists is what a retry is.
 *
 * Only a leftover stamped with THIS checkout's fingerprint is reused, so a
 * customer who changed plan, add-ons, code or fee between attempts gets what
 * they chose now, never what they chose before. A leftover without the stamp
 * predates it and is cancelled like any other mismatch.
 *
 * A lookup Stripe refuses is not a reason to refuse the purchase: the answer
 * is `create`, which is exactly what this route did before.
 */
async function settleLeftoverSubscriptions(options: {
  secretKey: string
  customerId: string
  orgId: string
  fingerprint: string
  stripeVersion: string
  idempotencyKey: string | null
}): Promise<LeftoverOutcome> {
  const { secretKey, customerId, orgId, fingerprint, stripeVersion, idempotencyKey } = options
  const query = new URLSearchParams({
    customer: customerId,
    status: 'incomplete',
    limit: '10',
    'expand[]': 'data.latest_invoice.payment_intent',
  })
  const listed = await fetch(`https://api.stripe.com/v1/subscriptions?${query.toString()}`, {
    headers: { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': stripeVersion },
  })
  const page = await listed.json().catch(() => null)
  if (!listed.ok || !Array.isArray(page?.data)) {
    console.warn('[billing/checkout] incomplete subscription lookup failed', page?.error?.code)
    return { kind: 'create' }
  }
  // The customer is this workspace's, but a subscription another org's
  // metadata names is not this checkout's to touch.
  const leftovers = (page.data as any[]).filter(
    (sub) => sub?.status === 'incomplete' && (!sub?.metadata?.orgId || sub.metadata.orgId === orgId),
  )
  const intentStatus = (sub: any) => String(sub?.latest_invoice?.payment_intent?.status ?? '')
  const reusable = leftovers.find(
    (sub) =>
      sub?.metadata?.[CHECKOUT_FINGERPRINT_KEY] === fingerprint &&
      sub?.latest_invoice?.status === 'open' &&
      RETRYABLE_INTENT_STATUSES.has(intentStatus(sub)),
  )
  if (leftovers.some((sub) => sub !== reusable && intentStatus(sub) === 'processing')) {
    return { kind: 'busy' }
  }
  for (const sub of leftovers) {
    if (sub === reusable) continue
    const cancelled = await fetch(
      `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(String(sub.id))}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Stripe-Version': stripeVersion,
          ...(idempotencyKey ? { 'Idempotency-Key': `${idempotencyKey}-cancel-${sub.id}` } : {}),
        },
      },
    )
    if (!cancelled.ok) {
      // Left to Stripe's own 23-hour expiry rather than blocking a purchase
      // the customer can make right now.
      const body = await cancelled.json().catch(() => null)
      console.warn('[billing/checkout] leftover subscription not cancelled', sub.id, body?.error?.code)
    }
  }
  return reusable ? { kind: 'reuse', subscription: reusable } : { kind: 'create' }
}

/**
 * Creates a Stripe Checkout session for a plan upgrade. Uses Stripe's REST
 * API directly (no SDK dependency); degrades to 501 when Stripe isn't
 * configured so the Billing UI can message it. Auth: Firebase ID token in
 * the Authorization header; the tenant doc is keyed by the caller's uid
 * (billing v1 single-user tenancy).
 */
async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const secretKey = process.env.STRIPE_SECRET_KEY
  const plan = String(body?.plan ?? '')
  // Enterprise is quoted per deal and provisioned by staff (AGL-1110/1118) —
  // it is never sold through checkout. Rejected EXPLICITLY rather than left to
  // fall through the missing-price branch below, which would answer "billing
  // is not configured" (a 501 that reads as our bug) and would start selling
  // the plan the moment someone added a STRIPE_PRICE_ENTERPRISE env.
  if (isCustomPricedPlan(plan as OrgPlan)) {
    return Response.json(
      { error: `${PLAN_LABELS.enterprise} is custom-priced — contact sales.` },
      { status: 400 },
    )
  }
  // Site Care (AGL-3954) is sold on every paid self-serve plan and on
  // nothing else. Refused here, ahead of the price lookup, so a Free request
  // reads as what it is rather than as the "billing is not configured" 501
  // that a plan with no price would otherwise answer.
  const requested = requestedAddons(body)
  // An add-on nobody can name is refused, never silently left off: the
  // Billing page drops what a link misspelled BEFORE it quotes, so anything
  // unknown arriving here is a request that would bill less than it shows.
  if (requested.dropped.length) {
    return Response.json(
      {
        error: `Unknown add-on: ${requested.dropped.join(', ')}.`,
        code: 'unknown_addon',
      },
      { status: 400 },
    )
  }
  const siteCareWanted = (requested.addons.siteCare ?? 0) > 0
  if (siteCareWanted && !planSellsSiteCare(plan)) {
    return Response.json(
      {
        error:
          'Site Care is added to a paid plan. Choose a paid plan to add it — ' +
          'Free has no subscription to carry it.',
        code: 'site_care_needs_paid_plan',
      },
      { status: 400 },
    )
  }
  // Billing term (AGL-269, AGL-4286): `year` maps to the *_YEARLY price ids,
  // `yearMonthly` to the *_YEARLY_MONTHLY ones (the yearly rate, charged
  // monthly on a 12-month commitment). `interval` is how often Stripe
  // charges, which is what every add-on and the metered item recur on.
  const billingTerm: BillingTerm = parseBillingTerm(body?.interval) ?? 'month'
  const interval = billingTermInterval(billingTerm)
  const priceId =
    billingTerm === 'yearMonthly'
      ? planPriceIdForTerm(plan as OrgPlan, 'yearMonthly')
      : interval === 'year'
        ? YEARLY_PRICE_ENV[plan]
        : PRICE_ENV[plan]
  if (secretKey && !priceId && billingTerm === 'yearMonthly') {
    return Response.json(
      {
        error:
          'Billing is not configured for yearly plans paid monthly: ' +
          `STRIPE_PRICE_${plan.toUpperCase()}_YEARLY_MONTHLY is unset.`,
        code: 'commitment_price_unset',
      },
      { status: 501 },
    )
  }
  // The customer agrees to twelve monthly payments before a commitment is
  // sold (AGL-4286). The page shows the sentence and a checkbox; a request
  // without the acceptance is refused here, so no other caller can start a
  // commitment nobody agreed to. A preview charges nothing and needs none.
  if (
    billingTerm === 'yearMonthly' &&
    body?.action !== 'preview' &&
    body?.commitmentAccepted !== true
  ) {
    return Response.json(
      {
        error:
          `This plan is a ${COMMITMENT_MONTHS}-month commitment paid monthly. ` +
          'Confirm that you agree to it to continue.',
        code: 'commitment_not_accepted',
      },
      { status: 400 },
    )
  }
  if (!secretKey || !priceId) {
    return Response.json({
      error:
        'Billing is not configured (missing STRIPE_SECRET_KEY / price ids).',
    }, { status: 501 })
  }
  // The Aglyn AI add-on, bought WITH the plan (AGL-2897). The signup deep
  // link (`?plan=pro&ai=1`) carries it to the Billing page, which posts it
  // here; it becomes a second recurring item on the same subscription, so the
  // webhook mirrors it onto `seatAddons.aiAddon` exactly as a later purchase
  // through `/api/billing/addons` would. Refused rather than dropped when it
  // cannot be priced: a checkout that quietly sold the plan without the
  // add-on the visitor clicked would bill less and deliver less than shown.
  //
  // Since AGL-4144 the add-on is credits BY THE BLOCK: a quantity from 1 to
  // 30, `ai:3` in the bundle's `addons`, `aiAddon: true` alone for one. The
  // retired tiers are refused rather than read as some number of blocks: a
  // request naming one was quoted a tier's price and credits, not a block's.
  if (body?.aiTier != null) {
    return Response.json(
      {
        error: 'AI tiers were replaced by AI credit blocks. Choose a number of blocks instead.',
        code: 'ai_tier_retired',
      },
      { status: 400 },
    )
  }
  const aiBlocks = Math.floor(Number(requested.addons.aiAddon ?? 0))
  const aiAddonWanted = aiBlocks > 0
  if (aiAddonWanted && addonUnitUsd('aiAddon', plan as OrgPlan) === null) {
    return Response.json(
      { error: `This plan does not include ${PLATFORM_BRAND_NAME} AI credits.` },
      { status: 400 },
    )
  }
  const aiBlocksMax = addonMaxForPlan('aiAddon', plan as OrgPlan)
  if (aiBlocks > aiBlocksMax) {
    return Response.json(
      {
        error: `This plan sells at most ${aiBlocksMax} ${PLATFORM_BRAND_NAME} AI credit blocks.`,
        code: 'addon_over_max',
      },
      { status: 400 },
    )
  }
  // Every other add-on Billing sells (AGL-3955), held to what the plan sells
  // and to its ceiling — the same `addonMaxForPlan` the add-ons route sells
  // against after the subscription exists, so the bundle cannot buy at
  // checkout what the add-ons card would refuse a minute later.
  for (const kind of ADDON_KINDS) {
    if (kind === 'aiAddon' || kind === 'siteCare') continue
    const quantity = Math.floor(Number(requested.addons[kind] ?? 0))
    if (!(quantity > 0)) continue
    const max = addonMaxForPlan(kind, plan as OrgPlan)
    if (addonUnitUsd(kind, plan as OrgPlan) === null || max <= 0) {
      return Response.json(
        { error: `${bundleAddonLabel(kind)} is not sold on this plan.`, code: 'addon_not_sold' },
        { status: 400 },
      )
    }
    if (quantity > max) {
      return Response.json(
        {
          error: `This plan sells at most ${max} of ${bundleAddonLabel(kind)}.`,
          code: 'addon_over_max',
        },
        { status: 400 },
      )
    }
  }
  const otherAddonLines: Array<{
    kind: AddonKind
    quantity: number
    priceId: string
    envVar: string
  }> = []
  for (const kind of ADDON_KINDS) {
    if (kind === 'aiAddon' || kind === 'siteCare') continue
    const quantity = Math.floor(Number(requested.addons[kind] ?? 0))
    if (!(quantity > 0)) continue
    const envVar = addonPriceEnvName(kind, plan as OrgPlan, interval) ?? ''
    const addonPrice = addonPriceId(kind, plan as OrgPlan, interval)
    if (!addonPrice) {
      return Response.json({
        error:
          `Billing is not configured: ${envVar || 'its price'} is unset, so ` +
          `${bundleAddonLabel(kind)} cannot be sold on this plan yet.`,
      }, { status: 501 })
    }
    otherAddonLines.push({ kind, quantity, priceId: addonPrice, envVar })
  }
  const aiAddonPriceId = aiAddonWanted
    ? addonPriceId('aiAddon', plan as OrgPlan, interval)
    : null
  if (aiAddonWanted && !aiAddonPriceId) {
    return Response.json({
      error:
        `Billing is not configured: ${addonPriceEnvName('aiAddon', plan as OrgPlan, interval)} ` +
        `is unset, so ${PLATFORM_BRAND_NAME} AI credits cannot be sold yet.`,
    }, { status: 501 })
  }
  // Site Care bought WITH the plan (AGL-3954), the way the AI add-on is: one
  // more recurring item on the same subscription, mirrored onto
  // `seatAddons.siteCare` by the webhook. Flat, so one env per interval.
  const siteCarePriceId = siteCareWanted
    ? addonPriceId('siteCare', plan as OrgPlan, interval)
    : null
  if (siteCareWanted && !siteCarePriceId) {
    return Response.json({
      error:
        'Billing is not configured: STRIPE_PRICE_SITE_CARE' +
        `${interval === 'year' ? '_YEARLY' : ''} is unset, so Site Care ` +
        'cannot be sold yet.',
    }, { status: 501 })
  }

  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })
  // One upgrade attempt, minted by the Billing page (AGL-1697). The
  // subscription_exists guard below covers the SEQUENTIAL duplicate — once
  // the webhook has mirrored a first subscription. This key covers the window
  // before any subscription exists, where a double-click or a lost response
  // used to open two sessions that could both complete.
  const idempotencyKey = String(
    headers['idempotency-key'] ?? headers['Idempotency-Key'] ?? '',
  ).trim().slice(0, 200)

  let claim: AttemptClaim | null = null
  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) {
      return emailUnverifiedResponse()
    }
    // Feature lockdown: CHECKOUT (AGL-1510). Refuses creating a NEW Stripe
    // checkout session while staff have checkout off over a billing bug.
    // The 423 body is explicit that this is NOT a payment failure. The
    // verified `staff` claim is passed for the platform-scope un-panic
    // bypass only — at the feature stage there is deliberately NO staff
    // bypass (`lockdownFeatureStaffBypass('checkout')` = false): a
    // staff-created session is still a real charge against a real card,
    // and no incident-response step needs money to move.
    const locked = await featureLockdownRefusal({
      feature: 'checkout',
      staff: decoded['staff'] === true,
    })
    if (locked) return locked
    // Org metadata (AGL-445): orgId is the only billing key — the webhook
    // mirrors the subscription onto this org doc. Explicit orgId from
    // the workspace-scoped console wins; otherwise the user's first org.
    const orgMembership = await resolveOrgMembership(
      decoded.uid,
      String(body?.orgId ?? '') || null,
    )
    if (!orgMembership) {
      return Response.json({ error: 'No workspace to bill' }, { status: 403 })
    }
    const orgId = orgMembership.orgId
    // Opening a checkout session commits the org to a plan/charge, so it is
    // billing.manage-gated (AGL-511) like subscription management — not just
    // any-member as before.
    if (
      !(await memberHasOrgPermission(orgId, orgMembership.member, 'billing.manage'))
    ) {
      return Response.json({ error: 'billing.manage required' }, { status: 403 })
    }
    // Release gate (AGL-4286): a yearly plan paid monthly is sold only to a
    // workspace the flag is on for, the same audience Billing shows the
    // option to (staff included). 404, as for any released-off feature.
    if (
      billingTerm === 'yearMonthly' &&
      !(await commitmentOfferedTo(orgId, decoded['staff'] === true))
    ) {
      return Response.json({ error: 'Not available' }, { status: 404 })
    }

    // The org's commercial record, read ONCE and used for two decisions
    // (AGL-941, AGL-1697): whether it may open a checkout at all, and which
    // customer that checkout attaches to. Read here rather than inside the
    // params so a Firestore hiccup cannot silently fall back to
    // `customer_email` and mint a duplicate — an absent id is a first
    // subscribe, and only that.
    const billing = await readOrgBilling(orgId)
    const existingCustomerId = billing.stripeCustomerId as string | undefined
    // A commitment that ended early for non-payment is not started again by
    // the customer while its term is still running (AGL-4286). Staff can.
    if (
      billingTerm === 'yearMonthly' &&
      decoded['staff'] !== true &&
      commitmentDefaultOutstanding(billing.subscription, Date.now())
    ) {
      return Response.json(
        { error: COMMITMENT_DEFAULT_MESSAGE, code: 'commitment_default_outstanding' },
        { status: 409 },
      )
    }

    // One workspace, one subscription (AGL-1697). This route opens a
    // `mode: subscription` session and never asked whether the org already
    // had one, so two completed sessions subscribed the same org twice on the
    // same customer — two recurring charges, which the webhook cannot undo
    // because its job is to mirror whatever Stripe reports and it will mirror
    // the second one straight over the first.
    //
    // A guard existed, but only in a React callback: the Billing page sends a
    // plan change through the proration preview + subscription update, "never
    // a second Checkout (AGL-269)". That branch does not survive a stale tab,
    // a second window, a back-button re-submit, or a direct POST — none of
    // which are exotic on a page whose whole purpose is spending money.
    //
    // 409 rather than a silent redirect into the customer portal: the caller
    // asked for something that is not true of this org, and the Billing page
    // can say so. `code` is machine-readable so the client can distinguish
    // this from the payment failures that share the status.
    //
    // `isOrgSubscriptionLive` is deliberately a STATUS test rather than a "has
    // a subscription record" test: the record — and the customer id beside it
    // — survives cancellation, so the naive form would lock every churned
    // workspace out of ever paying us again. `incomplete`, `incomplete_expired`
    // and `unpaid` stay open from the other side: there is no live
    // subscription to protect and a new session is the buyer's only way
    // forward. It is imported rather than spelled out here because the Billing
    // page decides the same thing off the same list, and the two narrowing
    // apart is the double-billing shape (AGL-1715).
    if (isOrgSubscriptionLive(billing)) {
      return Response.json(
        {
          error:
            'This workspace already has a subscription — change plans from ' +
            'Billing instead of starting a new checkout.',
          code: 'subscription_exists',
        },
        { status: 409 },
      )
    }

    // ── The website build fee (AGL-4244) ──
    //
    // A one-time fee staff set on the upgrade proposal or on the bundle link
    // the owner opened, read from Firestore and never from this request: the
    // body names at most WHICH link, and a link for another workspace or one
    // already paid names no fee. Charged once, on the first invoice of the
    // subscription this route makes, priced against a product whose tax code
    // is checked, so Stripe Tax adds sales tax on top exactly as it does for
    // the plan. Resolved here, above the preview, so the quote, the confirm
    // and the charge all carry the same fee.
    const firestore = firebaseAdmin.app().firestore()
    const dueBuildFee: DueBuildFee | null = await resolveDueBuildFee(
      firestore,
      {
        orgId,
        bundleLinkId: typeof body?.bundleLinkId === 'string' ? body.bundleLinkId : null,
      },
      { secretKey },
    )
    const buildFeeLine = dueBuildFee
      ? { amountCents: dueBuildFee.fee.amountCents, label: dueBuildFee.fee.label }
      : null
    // On every answer only when there is a fee, so a quote without one reads
    // exactly as it did before.
    const buildFeeAnswer = buildFeeLine ? { buildFee: buildFeeLine } : {}
    let buildFeeProductId: string | null = null
    if (dueBuildFee) {
      const product = await buildFeeProduct({ secretKey })
      if ('error' in product) {
        console.error('[billing/checkout] build fee product unavailable', product.error)
        return Response.json(
          {
            error:
              'The website build fee cannot be priced just now, so nothing has been ' +
              'charged. Try again in a moment.',
            code: 'build_fee_unpriced',
          },
          { status: 502 },
        )
      }
      buildFeeProductId = product.ok ? product.productId : null
    }

    // ── The purchase, built out of the pieces the customer already has ──
    //
    // There is no checkout step here and no checkout surface. A workspace
    // reaches this point with a payment method and a billing address already
    // on file — both collected by the Billing page's own cards, in our own
    // design — so subscribing is a server-side call against a stored
    // `default_payment_method` rather than a page that collects anything.
    //
    // That is what removed the last Stripe-branded screen. Embedded Checkout
    // put Link and Amazon Pay buttons, a TEST MODE badge and Stripe's own
    // typography in front of a customer mid-upgrade; moving it inline did not
    // help, because the objection was arriving somewhere else, not the
    // container it arrived in. Every payment method it offered is still
    // available — the `PaymentElement` on the Billing page renders Link, bank
    // debits, Cash App and Klarna — they are simply collected before the plan
    // is chosen instead of during it.
    //
    // WHAT IS DELIBERATELY UNCHANGED ABOVE THIS LINE: the checkout feature
    // lockdown, the membership and `billing.manage` checks, the
    // `isOrgSubscriptionLive` duplicate-subscription guard, and the
    // `claimAttempt` below. None of them moved.

    // The PREVIEW, deliberately above the claim: it is read-only and re-run
    // whenever the plan or the promotion code changes, so it must not burn the
    // idempotency key — a customer who compares two plans would otherwise be
    // unable to buy either.
    //
    // This is what shows the tax-inclusive total on the plan card BEFORE
    // anything is clicked. It is reliable here in a way it could never be
    // inside a payment form, because the address is already known rather than
    // being typed as the number recalculates.
    if (String(body?.action ?? '') === 'preview') {
      // The code is resolved FIRST (AGL-4157), above both answers that carry
      // no price. A workspace staff built for a client has no Stripe customer
      // until its owner adds a card, so a proposal's code reached this route
      // on the one quote that returned before reading it: the card showed the
      // list price, reported no code, and the purchase went through without
      // the discount the link promised. A code Stripe refuses is still the
      // 400 it always was, which the link path turns into a one-line notice.
      const promo = await resolvePromotionCode(
        secretKey,
        String(body?.promotionCode ?? ''),
        { plan: plan as OrgPlan, priceId },
      )
      // A code limited to another plan (AGL-4159) is the code's own refusal
      // too — a 400 with no `code` — marked so a link's notice can say why.
      if (promo.error) {
        return Response.json(
          {
            error: promo.error,
            ...(promo.refusal === 'plan' ? { promotionCodeRefusal: 'plan' } : {}),
          },
          { status: promo.refusal === 'unavailable' ? 502 : 400 },
        )
      }
      // What the code is, for a card with no Stripe figures yet: it shows the
      // code and the list total after it, and the page carries the code into
      // the purchase.
      const promotionTerms = promo.id
        ? {
            promotionCodeApplied: promo.code,
            promotionCodeDuration: promo.duration ?? null,
            promotionCodeDurationInMonths: promo.durationInMonths ?? null,
            promotionCodePercentOff: promo.percentOff ?? null,
            promotionCodeAmountOffUsd: promo.amountOffUsd ?? null,
            // Off the plan's base price only (AGL-4159): the card takes it
            // off the plan's list price, never the add-ons.
            promotionCodeBasePriceOnly: Boolean(promo.limitedToProducts),
          }
        : {}
      if (!existingCustomerId) {
        return Response.json(
          { needsBillingDetails: true, ...promotionTerms, ...buildFeeAnswer },
          { status: 200 },
        )
      }
      // The ADDRESS is a prerequisite of the QUOTE, not only of the purchase.
      //
      // Subscribe already refused without one. The preview needed only a
      // customer id, so a quote could be produced for an addressless customer
      // — `automatic_tax` then answers `requires_location_inputs`, the tax is
      // `0`, and the total silently excludes it. Stated as its own check so a
      // future reordering cannot reintroduce an addressless quote by
      // accident.
      const quoteCustomer = await fetch(
        // `tax_ids` expanded on the SAME read the address check already
        // makes. A business tax ID is an input to what Stripe charges — it is
        // what makes reverse charge apply — and it has to be known BEFORE the
        // quote, not discovered on the invoice.
        `https://api.stripe.com/v1/customers/${encodeURIComponent(existingCustomerId)}?expand[]=tax_ids`,
        { headers: { Authorization: `Bearer ${secretKey}` } },
      )
      const quoteCustomerRecord = await quoteCustomer.json()
      if (!quoteCustomerRecord?.address?.country) {
        return Response.json(
          { needsBillingAddress: true, ...promotionTerms, ...buildFeeAnswer },
          { status: 200 },
        )
      }
      const preview = new URLSearchParams({
        customer: existingCustomerId,
        'subscription_details[items][0][price]': priceId,
        'automatic_tax[enabled]': 'true',
      })
      const meteredPreview = meteredPriceId(interval)
      if (meteredPreview) {
        preview.set('subscription_details[items][1][price]', meteredPreview)
      }
      // Add-ons are quoted on the same invoice as the plan, so the total on
      // the card is the total the card is charged. Quantity 1 is the whole
      // add-on, and each takes the next slot after the metered item.
      let nextPreviewItem = meteredPreview ? 2 : 1
      for (const line of [
        ...otherAddonLines,
        ...(aiAddonPriceId ? [{ priceId: aiAddonPriceId, quantity: aiBlocks }] : []),
        ...(siteCarePriceId ? [{ priceId: siteCarePriceId, quantity: 1 }] : []),
      ]) {
        const at = nextPreviewItem++
        preview.set(`subscription_details[items][${at}][price]`, line.priceId)
        preview.set(`subscription_details[items][${at}][quantity]`, String(line.quantity))
      }
      if (promo.id) preview.set('discounts[0][promotion_code]', promo.id)
      // The build fee on the same quote (AGL-4244), as the one-time line the
      // first invoice will carry, so the total shown is the total charged.
      if (dueBuildFee && buildFeeProductId) {
        for (const [key, value] of Object.entries(
          buildFeeLineParams('invoice_items[0]', dueBuildFee.fee, buildFeeProductId),
        )) {
          preview.set(key, value)
        }
      }
      let invoice = await fetchUpcomingInvoice(secretKey, preview)
      if (!invoice) {
        return Response.json(
          { error: 'We could not price that plan just now.' },
          { status: 502 },
        )
      }
      // The credit card fee, quoted BEFORE the purchase on the same figures
      // the purchase reads, as its own line inside the total. The networks
      // require it shown before payment, with a way to pay otherwise.
      const quotedPaymentMethod =
        typeof quoteCustomerRecord?.invoice_settings?.default_payment_method === 'string'
          ? quoteCustomerRecord.invoice_settings.default_payment_method
          : (quoteCustomerRecord?.invoice_settings?.default_payment_method?.id ?? null)
      const quotedCardFee = await firstInvoiceCardFee(
        secretKey,
        quotedPaymentMethod,
        quoteCustomerRecord,
        async () => invoice,
      )
      if (quotedCardFee) {
        for (const [key, value] of Object.entries(
          creditCardFeeLineParams(
            `invoice_items[${nextListIndex(preview, 'invoice_items')}]`,
            quotedCardFee.amountCents,
            quotedCardFee.productId,
          ),
        )) {
          preview.set(key, value)
        }
        const withFee = await fetchUpcomingInvoice(secretKey, preview)
        if (!withFee) {
          return Response.json(
            { error: 'We could not price that plan just now.' },
            { status: 502 },
          )
        }
        invoice = withFee
      }
      return Response.json(
        {
          preview: describeInvoiceAmounts(invoice),
          ...(quotedCardFee
            ? {
                creditCardFee: {
                  amountCents: quotedCardFee.amountCents,
                  label: `${CREDIT_CARD_FEE.label} (${quotedCardFee.percent}%)`,
                  percent: quotedCardFee.percent,
                },
              }
            : {}),
          // Never read anywhere before this. `exempt` and `reverse` are why a
          // legitimately zero tax is zero, and without them the customer who
          // is specifically checking cannot tell it from a bug.
          customerTaxExempt: quoteCustomerRecord?.tax_exempt ?? null,
          // Whether a business tax ID is on file. NOT a claim that one would
          // change this quote — that is Stripe's determination and depends on
          // jurisdiction. It is the fact needed to ask the question at the
          // right moment: before the charge, while the answer can still
          // affect it.
          hasTaxId: Array.isArray(quoteCustomerRecord?.tax_ids?.data)
            ? quoteCustomerRecord.tax_ids.data.length > 0
            : false,
          promotionCodeApplied: promo.id ? promo.code : null,
          // How long the discount lasts, so the purchase confirm can quote the
          // RENEWAL and not only today. Everything above this pair describes
          // the first invoice; a `once` coupon makes the first invoice the one
          // month that does not represent the subscription, and there is no
          // other field on this response from which that can be worked out.
          promotionCodeDuration: promo.id ? (promo.duration ?? null) : null,
          promotionCodeDurationInMonths: promo.id
            ? (promo.durationInMonths ?? null)
            : null,
          // Whether the code reaches the plan's base price alone (AGL-4159),
          // so the card can say add-ons and usage still bill.
          promotionCodeBasePriceOnly: promo.id ? Boolean(promo.limitedToProducts) : null,
          // The build fee inside the figures above (AGL-4244), so the card
          // can show it as its own line, "one time".
          ...buildFeeAnswer,
        },
        { status: 200 },
      )
    }

    // The two things the new flow requires, refused SEPARATELY so the page can
    // say which one is missing. Neither is a payment failure and neither is a
    // dead end: both are cards on the same page, above the plan grid.
    if (!existingCustomerId) {
      return Response.json(
        {
          error:
            'Add a payment method and a billing address before subscribing.',
          code: 'billing_details_required',
        },
        { status: 409 },
      )
    }
    const customerRead = await fetch(
      `https://api.stripe.com/v1/customers/${encodeURIComponent(existingCustomerId)}`,
      { headers: { Authorization: `Bearer ${secretKey}` } },
    )
    const customerRecord = await customerRead.json()
    const defaultPaymentMethod =
      typeof customerRecord?.invoice_settings?.default_payment_method === 'string'
        ? customerRecord.invoice_settings.default_payment_method
        : (customerRecord?.invoice_settings?.default_payment_method?.id ?? null)
    if (!defaultPaymentMethod) {
      return Response.json(
        {
          error:
            'Add a payment method before subscribing — it is charged for the ' +
            'first invoice and every renewal.',
          code: 'payment_method_required',
        },
        { status: 409 },
      )
    }
    if (!customerRecord?.address?.country) {
      // Without an address `automatic_tax` reports `requires_location_inputs`
      // and charges no tax at all — which looks like it worked and puts an
      // untaxed invoice in front of a tax authority.
      return Response.json(
        {
          error:
            'Add a billing address before subscribing — sales tax is ' +
            'calculated from it.',
          code: 'billing_address_required',
        },
        { status: 409 },
      )
    }

    // The promotion code, resolved ABOVE the point of no return: a lookup is
    // a read, and a failed one must not burn the key.
    const promo = await resolvePromotionCode(
      secretKey,
      String(body?.promotionCode ?? ''),
      { plan: plan as OrgPlan, priceId },
    )
    // A code limited to another plan (AGL-4159) would be accepted by Stripe
    // and discount nothing, so the purchase is refused, as the quote was,
    // rather than charged the full price under a code shown as applied.
    if (promo.refusal === 'plan') {
      return Response.json(
        { error: promo.error, promotionCodeRefusal: 'plan' },
        { status: 400 },
      )
    }
    if (promo.refusal === 'unavailable') {
      return Response.json({ error: promo.error }, { status: 502 })
    }

    // Point of no return (AGL-1697): the only thing left is the subscription
    // itself. Every refusal — lockdown, membership, permission, the
    // subscription_exists guard, and the two above — sits above this line, so
    // none of them burns the key; a churned org that is refused today pays
    // with the same button tomorrow.
    const claimed = await claimAttempt(firebaseAdmin.app().firestore(), {
      kind: 'console-checkout',
      scopeId: orgId,
      orgId,
      key: idempotencyKey,
      busyMessage: 'This checkout is already being processed',
    })
    if ('replay' in claimed) {
      return Response.json(claimed.replay.body as object, {
        status: claimed.replay.status,
      })
    }
    claim = claimed.claim

    const subParams = new URLSearchParams({
      customer: existingCustomerId,
      'items[0][price]': priceId,
      default_payment_method: defaultPaymentMethod,
      // A property of the SUBSCRIPTION, never of Checkout — which is why
      // dropping Checkout costs no tax behaviour at all.
      'automatic_tax[enabled]': 'true',
      // Stripe opens the first invoice and its PaymentIntent but charges
      // nothing until it is confirmed. On a saved card Stripe confirms it
      // itself; the status only stays open when an ISSUER demands
      // authentication, which is the one case the page still has to handle.
      payment_behavior: 'default_incomplete',
      'payment_settings[save_default_payment_method]': 'on_subscription',
      'expand[]': 'latest_invoice.payment_intent',
      'metadata[orgId]': orgId,
      'metadata[plan]': plan,
      /*==========================================
       * WHO CLICKED (AGL-118), carried to the only writer that logs.
       *
       * The subscription lifecycle is logged FROM THE WEBHOOK, because the
       * webhook reports what HAPPENED and this route reports what was
       * ATTEMPTED — and because Stripe ends subscriptions on its own, which
       * this route never hears about at all. The cost of that choice is that
       * the webhook has no session and no idea who a person is, so the actor
       * has to travel with the object.
       *
       * `actorAction` travels WITH the uid and is not decoration. Stripe
       * metadata persists on the subscription forever, so a bare `actorUid`
       * stamped here would still be sitting on the object a year later when
       * dunning cancels it — and the webhook would name this person as having
       * cancelled a subscription they did nothing to. Pairing the uid with
       * the act it authorized means a stamp can only ever sign the kind of
       * event it was written for; see the reader in the webhook.
       *
       * `actorEmail` is the address the person had AT THIS CLICK, so the
       * feed can name them the way every console-written entry does. An
       * empty value deletes the key in Stripe, so a stale address never
       * outlives the uid it was stamped beside.
       *=========================================*/
      'metadata[actorUid]': decoded.uid,
      'metadata[actorEmail]': decoded.email ?? '',
      'metadata[actorAction]': 'subscribe',
    })
    // The commitment and who agreed to it (AGL-4286), on the object the
    // charges come from: it is what a payment dispute is answered with, and
    // the webhook mirrors it to the org. `commitmentStartedAt` is stamped by
    // the webhook from the subscription's own start, not from this clock.
    if (billingTerm === 'yearMonthly') {
      subParams.set('metadata[billingTerm]', 'yearMonthly')
      subParams.set('metadata[commitmentMonths]', String(COMMITMENT_MONTHS))
      subParams.set('metadata[commitmentAcceptedAt]', new Date().toISOString())
      subParams.set('metadata[commitmentAcceptedBy]', decoded.uid)
      subParams.set('metadata[commitmentTermsVersion]', COMMITMENT_TERMS_VERSION)
    }
    // The SAME metered item the session attached, resolved the same way, so
    // the interval-matching rule (AGL-1340) holds identically: Stripe rejects
    // mixed `recurring.interval` on one subscription, and each interval has
    // its own metered price.
    const meteredNative = meteredPriceId(interval)
    if (meteredNative) {
      subParams.set('items[1][price]', meteredNative)
    } else if (meteredPriceId(interval === 'year' ? 'month' : 'year')) {
      // Skipped, and SAID so — but only when the OTHER interval is
      // configured. That asymmetry is the actual fault: it means one
      // interval's customers are billed for overage and the other's silently
      // are not, which is invisible from every screen. Both unset is Stripe
      // simply being unprovisioned and warning on it would train everyone to
      // ignore the warning.
      console.warn('[billing/checkout] metered usage item not attached', {
        orgId,
        plan,
        interval,
        reason: `${
          interval === 'year'
            ? 'STRIPE_PRICE_METERED_YEARLY'
            : 'STRIPE_PRICE_METERED'
        } is unset while the other interval's metered price IS set, so ${interval}ly subscriptions accrue usage that reaches no invoice`,
      })
    }
    // The Aglyn AI add-on item (AGL-2897), after the metered item so the plan
    // and metered positions the price-fault reader names stay where they are.
    // Interval-matched through `addonPriceId`, for the reason the metered
    // item is: one `recurring.interval` per subscription.
    let nextItem = meteredNative ? 2 : 1
    // The bundle's other add-ons (AGL-3955) first, each at its quantity, so
    // the AI and Site Care items keep their order after them.
    const otherAddonItems: Array<{ index: number; envVar: string }> = []
    for (const line of otherAddonLines) {
      const index = nextItem++
      subParams.set(`items[${index}][price]`, line.priceId)
      subParams.set(`items[${index}][quantity]`, String(line.quantity))
      otherAddonItems.push({ index, envVar: line.envVar })
    }
    let aiAddonItemIndex: number | null = null
    if (aiAddonPriceId) {
      aiAddonItemIndex = nextItem++
      subParams.set(`items[${aiAddonItemIndex}][price]`, aiAddonPriceId)
      subParams.set(`items[${aiAddonItemIndex}][quantity]`, String(aiBlocks))
    }
    // Site Care (AGL-3954) takes the slot after it, for the same reason: the
    // positions the price-fault reader names are the positions used here.
    let siteCareItemIndex: number | null = null
    if (siteCarePriceId) {
      siteCareItemIndex = nextItem++
      subParams.set(`items[${siteCareItemIndex}][price]`, siteCarePriceId)
      subParams.set(`items[${siteCareItemIndex}][quantity]`, '1')
    }
    // The attribution metadata the session put on `subscription_data`, now set
    // directly on the subscription — same destination, one hop fewer. Both are
    // client-supplied and neither is accepted on trust.
    if (/^\d+\.\d+$/.test(String(body?.gaClientId ?? ''))) {
      subParams.set('metadata[ga_client_id]', String(body.gaClientId))
    }
    if (body?.internalTraffic === true) {
      subParams.set(`metadata[${INTERNAL_TRAFFIC_PARAM}]`, INTERNAL_TRAFFIC_VALUE)
    }
    if (promo.id) subParams.set('discounts[0][promotion_code]', promo.id)
    // The build fee on the FIRST invoice only (AGL-4244): `add_invoice_items`
    // is a one-time line Stripe adds to the invoice this call creates and to
    // no renewal. Its source rides the subscription's metadata, which the
    // webhook's `invoice.paid` reads to record it paid.
    if (dueBuildFee && buildFeeProductId) {
      for (const [key, value] of Object.entries(
        buildFeeLineParams('add_invoice_items[0]', dueBuildFee.fee, buildFeeProductId),
      )) {
        subParams.set(key, value)
      }
      subParams.set(`metadata[${BUILD_FEE_METADATA.cents}]`, String(dueBuildFee.fee.amountCents))
      subParams.set(`metadata[${BUILD_FEE_METADATA.source}]`, buildFeeSourceKey(dueBuildFee.source))
    }
    for (const [key, value] of Object.entries(
      promotionCodeFullUseMetadata(
        plan as OrgPlan,
        interval,
        {
          ...Object.fromEntries(otherAddonLines.map((line) => [line.kind, line.quantity])),
          ...(aiAddonWanted ? { aiAddon: aiBlocks } : {}),
          ...(siteCareWanted ? { siteCare: 1 } : {}),
        },
        promo,
        billingTerm,
      ),
    )) {
      subParams.set(key, value)
    }

    // The credit card fee on the FIRST invoice, the amount the quote showed:
    // read off a preview of this very create, and added as one more
    // one-time line before the fingerprint, so a retry on another payment
    // method is a different sale. A fee that cannot be priced is left off,
    // never guessed: the payer then pays the listed price.
    const cardFee = await firstInvoiceCardFee(
      secretKey,
      defaultPaymentMethod,
      customerRecord,
      () => fetchUpcomingInvoice(secretKey, previewParamsFor(subParams)),
    )
    if (cardFee) {
      for (const [key, value] of Object.entries(
        creditCardFeeLineParams(
          `add_invoice_items[${nextListIndex(subParams, 'add_invoice_items')}]`,
          cardFee.amountCents,
          cardFee.productId,
        ),
      )) {
        subParams.set(key, value)
      }
      subParams.set('metadata[credit_card_fee_cents]', String(cardFee.amountCents))
    }

    // ── A retry pays the invoice the last attempt already made ──
    //
    // Stamped on every subscription this route creates, so the next attempt
    // can tell whether a leftover `incomplete` one sells the same thing.
    const fingerprint = checkoutFingerprint(subParams)
    subParams.set(`metadata[${CHECKOUT_FINGERPRINT_KEY}]`, fingerprint)
    const leftover = await settleLeftoverSubscriptions({
      secretKey,
      customerId: existingCustomerId,
      orgId,
      fingerprint,
      stripeVersion: STRIPE_API_VERSION,
      idempotencyKey: claim.stripeKey ?? null,
    })
    if (leftover.kind === 'busy') {
      // Nothing was created or charged, so the key goes back for the next
      // click once the earlier payment settles.
      await claim.release()
      claim = null
      return Response.json(
        {
          error:
            'An earlier payment for this workspace is still processing. ' +
            'Wait for it to finish before subscribing again.',
          code: 'payment_processing',
        },
        { status: 409 },
      )
    }
    const reusing = leftover.kind === 'reuse'

    const created = reusing
      ? null
      : await fetch('https://api.stripe.com/v1/subscriptions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Stripe-Version': STRIPE_API_VERSION,
            // The same Stripe-side replay protection the session had, on the
            // same claim key: a lost response cannot open a second
            // subscription.
            ...(claim.stripeKey ? { 'Idempotency-Key': claim.stripeKey } : {}),
          },
          body: subParams.toString(),
        })
    const subscription = created
      ? await created.json()
      : leftover.kind === 'reuse'
        ? leftover.subscription
        : null
    if (created && !created.ok) {
      console.error('[billing/checkout] subscription failed', subscription?.error)
      // Stripe answered, so nothing needs reconciling — hand the key back and
      // let the same button work once the config or the network does.
      await claim.release()
      claim = null
      const missing = configuredPriceFault(
        subscription?.error,
        plan,
        interval,
        aiAddonItemIndex,
        siteCareItemIndex,
        otherAddonItems,
        billingTerm,
      )
      if (missing) return Response.json({ error: missing }, { status: 501 })
      return Response.json(
        { error: 'Could not start the subscription. Nothing has been charged.' },
        { status: 502 },
      )
    }
    const invoice = subscription?.latest_invoice ?? null
    let intent = invoice?.payment_intent ?? null
    // The first invoice, stamped on the fee's source (AGL-4244), so a later
    // checkout asks Stripe whether it was paid before it would charge again.
    if (dueBuildFee && invoice?.id) {
      await attachBuildFeeInvoice(firestore, {
        orgId,
        source: dueBuildFee.source,
        invoiceId: String(invoice.id),
        subscriptionId: String(subscription?.id ?? ''),
      })
    }

    // ── The confirm, SERVER-SIDE, and nothing works without it ──
    //
    // `payment_behavior: default_incomplete` deliberately leaves the first
    // invoice's PaymentIntent unconfirmed: Stripe opens it and charges
    // nothing. On a stored payment method there is no form to submit and no
    // data to gather, so the confirm is ours to make — and until it is made
    // the intent sits at `requires_confirmation`, the subscription sits at
    // `incomplete`, and no money moves.
    //
    // It has to happen HERE rather than in the browser. `handleNextAction` —
    // the one method this flow can use, because a server-confirmed intent has
    // no Payment Element behind it — is defined for `requires_action` alone
    // and THROWS an `IntegrationError` on anything else. Driven against a
    // real test-mode subscription, `requires_confirmation` produced
    // "The PaymentIntent supplied is not in the requires_action state", which
    // the page catches as a generic failure: an ordinary card never activated
    // and a 3DS card never reached its challenge.
    //
    // Confirming here also produces the ONLY status from which SCA makes
    // sense. An ordinary card goes straight to `succeeded` and the
    // subscription is active; a card whose issuer wants authentication moves
    // to `requires_action` with a next action attached, which is exactly what
    // the browser is handed below.
    //
    // ⚠️ This still grants nothing. `succeeded` here means Stripe accepted the
    // charge, and the plan is mirrored onto the org by the webhook and by
    // nothing in this handler.
    //
    // A REUSED first invoice is confirmed from any state a new card can still
    // pay it from, and with the card on file NOW: the one its intent holds is
    // the card that was declined. Paying it saves that card as the
    // subscription's default, as a first payment always has
    // (`save_default_payment_method: on_subscription`).
    //
    // AN INVOICE CARRYING THE CREDIT CARD FEE is not confirmed this way.
    // Stripe cannot flag a surcharge on an invoice's own payment, and Visa
    // requires it flagged (Core Rules 5.5.1.7), so the invoice is paid by our
    // own PaymentIntent with `amount_details[surcharge]` = the fee, attached
    // to the invoice before it is confirmed; Stripe then cancels the
    // invoice's own intent and the subscription activates exactly as below.
    // A 3-D Secure challenge comes back as `requires_action` on OUR intent,
    // which the page finishes the same way; a decline cancels our intent and
    // is reported as `declined`, so the retry reuses this invoice.
    const confirmBody = new URLSearchParams({ 'expand[]': 'payment_method' })
    if (reusing) confirmBody.set('payment_method', defaultPaymentMethod)
    const payable =
      intent?.id &&
      (intent?.status === 'requires_confirmation' ||
        (reusing && RETRYABLE_INTENT_STATUSES.has(String(intent?.status))))
    if (payable && cardFee && invoice?.id && defaultPaymentMethod) {
      const customerId =
        typeof invoice.customer === 'string' ? invoice.customer : String(invoice.customer?.id ?? '')
      const surcharged = await payInvoiceWithCardSurcharge(
        {
          invoiceId: String(invoice.id),
          customerId,
          paymentMethodId: defaultPaymentMethod,
          amountCents: Number(invoice.amount_remaining ?? invoice.amount_due ?? 0),
          surchargeCents: cardFee.amountCents,
          offSession: false,
          idempotencyKey: claim.stripeKey ?? `aglyn-checkout-${String(invoice.id)}-${Date.now()}`,
        },
        { secretKey },
      )
      if (surcharged.kind === 'failed') {
        console.error('[billing/checkout] surcharge payment failed', surcharged.error)
        intent = { ...intent, status: 'requires_payment_method' }
      } else if (surcharged.kind === 'declined') {
        console.error('[billing/checkout] surcharge payment declined', surcharged.code)
        intent = { ...intent, status: 'requires_payment_method' }
      } else if (surcharged.kind === 'requires_action') {
        intent = { id: surcharged.paymentIntentId, status: 'requires_action', client_secret: surcharged.clientSecret }
      } else {
        intent = { id: surcharged.paymentIntentId, status: 'succeeded' }
        // Our own intent does not run `save_default_payment_method`, so a
        // reused subscription is pointed at the card that just paid.
        if (reusing && subscription?.id) {
          await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(String(subscription.id))}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${secretKey}`,
              'Content-Type': 'application/x-www-form-urlencoded',
              'Stripe-Version': STRIPE_API_VERSION,
            },
            body: new URLSearchParams({ default_payment_method: defaultPaymentMethod }).toString(),
          }).catch((error) => console.error('[billing/checkout] default payment method not saved', error))
        }
      }
    } else if (payable) {
      const confirmed = await fetch(
        `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(
          String(intent.id),
        )}/confirm`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${secretKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Stripe-Version': STRIPE_API_VERSION,
            // Same claim, distinct operation. Without its own suffix a retry
            // would present the subscription's key to a different endpoint,
            // which Stripe rejects outright.
            ...(claim.stripeKey
              ? { 'Idempotency-Key': `${claim.stripeKey}-confirm` }
              : {}),
          },
          body: confirmBody.toString(),
        },
      )
      const confirmedIntent = await confirmed.json()
      if (confirmed.ok) {
        intent = confirmedIntent
      } else {
        // Stripe refused the confirm outright — a hard decline, a method that
        // vanished between the two calls. Reported through the SAME
        // `declined` branch a failed charge uses rather than as a server
        // fault, because from the customer's side it is the same event and
        // the subscription is `incomplete` either way.
        console.error(
          '[billing/checkout] intent confirm failed',
          confirmedIntent?.error?.code,
        )
        intent = { ...intent, status: 'requires_payment_method' }
      }
    }

    // An issuer demanding authentication is the ONE Stripe-rendered thing the
    // customer may still see, and it is the bank's, not a checkout page.
    //
    // Handled explicitly rather than left to the webhook: a subscription that
    // stays `incomplete` because nobody dealt with this status is a customer
    // who believes they subscribed and did not. The client secret goes back so
    // the page can run `handleNextAction`; the plan itself is still granted by
    // the webhook and by nothing here.
    //
    // `requires_action` ALONE, now that the confirm above has run.
    // `requires_confirmation` used to be treated as the same thing, which is
    // what sent an unconfirmable intent to a method that refuses them.
    const requiresAction = intent?.status === 'requires_action'
    const payload = {
      // The status AT CREATION, which the confirm above may already have moved
      // past. Left as Stripe first reported it rather than re-read, because
      // nothing may act on it: what the org is entitled to is decided by the
      // webhook, and a fresher number here would only be a more convincing
      // reason for some future caller to trust the wrong source.
      subscriptionStatus: String(subscription?.status ?? ''),
      invoice: describeInvoiceAmounts(invoice),
      ...buildFeeAnswer,
      ...(requiresAction && intent?.client_secret
        ? { requiresAction: true, paymentClientSecret: intent.client_secret }
        : {}),
      // A first invoice that failed outright — a declined saved card. Named so
      // the page can say "your card was declined" rather than "checkout
      // failed", which is the opposite of what happened.
      ...(intent?.status === 'requires_payment_method'
        ? { declined: true }
        : {}),
    }
    await claim.record(200, payload)
    return Response.json(payload, { status: 200 })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993); null for
    // anything else, which is logged and keeps its 500.
    const unauthenticated = invalidIdTokenResponse(error)
    if (!unauthenticated) console.error(error)
    // Release on the way out so a transient failure does not strand the key
    // (AGL-1691's rule): no local writes happened, and a session Stripe did
    // create replays under the re-derived digest.
    await claim?.release()
    return unauthenticated ?? Response.json({ error: 'Checkout failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
