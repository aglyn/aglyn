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

// Imported from BOTH graphs — the staff pages (client) and the App Routes
// that refuse a quote or a discount — so it may import neither entry barrel,
// for the reason `margin-utilization.ts` states at its own head.
import type {
  AglynOrgBilling,
  OrgContractBelowFloorAcknowledgement,
  OrgContractTerms,
  OrgDiscount,
  OrgPlan,
  OrgSeatAddons,
} from '../foundation'
import {
  CONTRACT_ADDITION_RATE_KEYS,
  CONTRACT_ADDON_RATE_KEY,
  CONTRACT_RATE_KEYS,
  STRIPE_PROCESSOR_FEE_PCT,
  type ContractNumericRateKey,
  type ResolvedContractRates,
  ESTIMATED_PAGE_TRANSFER_BYTES,
  INFRA_COGS_PER_SITE_USD,
  METERED_MARKUP,
  ORG_COGS_UNIT_RATES_USD,
  PAGE_VIEW_CDN_REQUEST_COST_USD,
  PLAN_LABELS,
  PLAN_PRICING,
  SELF_SERVE_PLANS,
  applyDiscountUsd,
  checkSeatQuota,
  discountReachMonthlyUsd,
  netOfProcessorFee,
  orgListPriceMonthlyUsd,
  resolveCollaboratorSeatPool,
  resolveContractRates,
  resolveOrgEntitlements,
  type OrgDiscountTerms,
  type ResolvedOrgEntitlements,
} from './plan-entitlements'
import { AI_CREDITS_PER_BLOCK } from './ai-credit-blocks'
import { BILLING_TERMS, billingTermInterval, type BillingTerm } from './billing-term'
import { planQuotaOf } from '../plugin-manager/plugin-plan-entitlements'
import {
  pluginCostAxes,
  pluginUsageBands,
  type ResolvedPluginUsageBand,
} from '../plugin-manager/plugin-usage-axes'

/**
 * WHAT A WORKSPACE COSTS IF IT SPENDS EXACTLY WHAT IT BOUGHT (AGL-3473).
 *
 * `orgMonthlyCogsUsd` prices what an org DID use, from its rollup. Every
 * guard that rated a price against it — the discount guardrail, the
 * enterprise quote card — therefore approved deals on the strength of how
 * little the customer had used so far, and a deal is a promise about the
 * whole allowance. Agency at 20% off read "ok, 75.5%" against its measured
 * month while sitting under what its bands cost at 100%.
 *
 * This is the same multiplication `tier-margin-floor.spec.ts` does for the
 * price list — every band at 100%, at the rates the platform's own model
 * uses — over RESOLVED entitlements, so a staff override, a comp's plan and
 * a purchased add-on all cost what they deliver. That spec holds its own
 * independent model and asserts this function agrees with it on every plan.
 *
 * Two readers, held to it differently. An enterprise quote must clear
 * `FULL_USE_QUOTE_MULTIPLE` × the cost and is refused below it. A coupon or
 * discount is judged on the charges it reaches and WARNED about below 1× —
 * never refused, because a first-month or first-year discount that spends
 * cost to close a deal is a decision staff are allowed to make.
 *
 * ## An unbounded band costs Infinity, never 0
 *
 * A band that is `UNLIMITED` cannot be costed, and every cost model in this
 * repo that scored one as zero reported the largest line item on a plan as
 * contributing nothing. So a non-finite term — or one that is `NaN` because a
 * zero met an infinity — is `Infinity`, the total is `Infinity`, and no price
 * clears it. The term is named in `unbounded` so a refusal or a warning can
 * say which band to bound.
 */

/**
 * What one console seat costs to serve for a month — about 60,000 reads and
 * 10,000 writes at `nam5` list prices, ≈$0.054, carried as $0.06 (the Drive
 * pricing decision of 2026-09-05).
 *
 * NOT in `ORG_COGS_UNIT_RATES_USD`: no rollup meter counts seat-months, so a
 * rate there would be one no axis of `orgMonthlyCogsUsd` reads.
 */
export const SEAT_COGS_USD_PER_MONTH = 0.06

/**
 * Days a daily band is spent at 100% in a month: the one-to-one email cap is
 * a pace per UTC day, and the whole month at that pace is thirty of them.
 */
const DAYS_PER_FULL_MONTH = 30

/** Page views one GB of included bandwidth buys — `pageViewsFromBandwidthGb`'s constant. */
const VIEWS_PER_GB = (1024 * 1024 * 1024) / ESTIMATED_PAGE_TRANSFER_BYTES

/**
 * How many times its full-use cost an enterprise quote must cover, net of
 * Stripe: cost + 30%, the markup every metered overage already carries, so a
 * negotiated deal earns what the price list does.
 */
export const FULL_USE_QUOTE_MULTIPLE = METERED_MARKUP

/**
 * The full-use cost a discounted charge is judged against, net of Stripe: 1×.
 * A discount that spends only the 30% a price carries above cost clears it;
 * one that reaches into the cost is WARNED about, never refused — a coupon is
 * a tool for closing a deal, and staff choose to spend cost on one knowingly.
 */
export const FULL_USE_DISCOUNT_MULTIPLE = 1

export interface FullUseCogsResult {
  /** `measuredUsd` or the per-site floor, whichever is larger; `Infinity` when any band is unbounded. */
  cogsUsd: number
  /** The sum of every term at 100% of its band. */
  measuredUsd: number
  /** `INFRA_COGS_PER_SITE_USD × hostLimit` — the sites sold, not the sites built. */
  floorUsd: number
  /** Every term, in USD a month, for showing the working. */
  breakdown: Record<string, number>
  /** The terms whose band is unbounded, sorted. Empty when the plan can be costed. */
  unbounded: string[]
}

export interface FullUseCogsOptions {
  /**
   * Seats bought on top of the plan's — the org-wide manager add-on and the
   * collaborator pool, neither of which `resolveOrgEntitlements` folds into
   * a band.
   */
  extraSeats?: number
}

/** A term that cannot be costed is unbounded, never free. */
function termUsd(value: number): number {
  return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY
}

/**
 * The USD one unit of a plugin's declared band costs.
 *
 * A band sold in a unit OF cost declares that unit's price (`unitCostUsd`).
 * Every other band is priced by the cost axis that records the same rollup
 * field the band is measured by — the meter `orgMonthlyCogsUsd` already
 * prices its usage on — at that axis's `ORG_COGS_UNIT_RATES_USD` rate, or at
 * ×1 where the axis records dollars.
 *
 * ⚑ A band no axis records, or an axis naming a rate core does not carry,
 * THROWS. Pricing it at zero would make a plan cost less than it does, which
 * is the direction that approves a quote.
 */
function declaredBandUnitCostUsd(band: ResolvedPluginUsageBand): number {
  if (typeof band.unitCostUsd === 'number') return band.unitCostUsd
  const measuredBy = [...band.fields, ...(band.fallbackFields ?? [])]
  const axis = pluginCostAxes().find((candidate) =>
    measuredBy.some(
      (field) =>
        candidate.fields.includes(field) ||
        (candidate.fallbackFields ?? []).includes(field),
    ),
  )
  if (!axis) {
    throw new Error(
      `usage band "${band.id}" is measured by no declared cost axis, so its full-use cost has no rate`,
    )
  }
  if (axis.rate === undefined) return 1
  const rate = (ORG_COGS_UNIT_RATES_USD as Record<string, number>)[axis.rate]
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    throw new Error(
      `cost axis "${axis.id}" names the rate "${axis.rate}", which ORG_COGS_UNIT_RATES_USD does not carry`,
    )
  }
  return rate
}

/**
 * Every cost a workspace's RESOLVED bands imply at 100%, per month.
 *
 * The platform's own bands, each at the rate `orgMonthlyCogsUsd` prices its
 * meter on: media storage per site (× `hostLimit`), bandwidth at its weight
 * (`perPageView`) and at its CDN requests (`PAGE_VIEW_CDN_REQUEST_COST_USD`),
 * stored data (`dataStorageMbPerOrg`), API requests and every email the
 * campaign band sends. Then every band a plugin declares
 * (`plugin-usage-axes.ts`), a per-site one expanded by `hostLimit`. Then the
 * two costs no meter records:
 *
 *  - SEATS — every collaborator each site admits on every site
 *    (`membersPerHost × hostLimit`), the org's managers (`managersPerOrg`)
 *    and any bought on top, at `SEAT_COGS_USD_PER_MONTH`;
 *  - ONE-TO-ONE EMAIL — the CRM's daily cap spent every day of the month, at
 *    the rate every other send costs.
 *
 * `INFRA_COGS_PER_SITE_USD × hostLimit` is a FLOOR rather than an added
 * term, exactly as in `orgMonthlyCogsUsd`.
 */
export function fullUseCogs(
  entitlements: ResolvedOrgEntitlements,
  options: FullUseCogsOptions = {},
): FullUseCogsResult {
  const rates = ORG_COGS_UNIT_RATES_USD
  const hosts = entitlements.hostLimit
  const quota = (key: string) => planQuotaOf(entitlements, key)
  const extraSeats = Math.max(0, Number(options.extraSeats ?? 0) || 0)
  const breakdown: Record<string, number> = {
    mediaStorage: termUsd(
      ((hosts * entitlements.storagePerHostMb) / 1024) * rates.storagePerGbMonth,
    ),
    bandwidth: termUsd(entitlements.bandwidthGb * VIEWS_PER_GB * rates.perPageView),
    cdnRequests: termUsd(
      entitlements.bandwidthGb * VIEWS_PER_GB * PAGE_VIEW_CDN_REQUEST_COST_USD,
    ),
    dataStorage: termUsd(
      (entitlements.dataStorageMbPerOrg / 1024) * rates.dataStoragePerGbMonth,
    ),
    apiRequests: termUsd(entitlements.apiRequestsPerMonth * rates.perApiRequest),
    emailSends: termUsd(entitlements.emailSendsPerMonth * rates.perEmailSend),
  }
  for (const band of pluginUsageBands()) {
    // A band behind a feature the org lacks is one it cannot use (AGL-4251):
    // Phone's unlimited minutes belong to the Phone add-on, not to every plan.
    const features = (entitlements as { features?: Record<string, boolean | undefined> }).features
    if (band.feature && features?.[band.feature] !== true) {
      breakdown[band.id] = 0
      continue
    }
    const units = quota(band.entitlement) * (band.perHost ? hosts : 1)
    breakdown[band.id] = termUsd(units * declaredBandUnitCostUsd(band))
  }
  breakdown['seats'] = termUsd(
    (entitlements.membersPerHost * hosts + entitlements.managersPerOrg + extraSeats) *
      SEAT_COGS_USD_PER_MONTH,
  )
  // Read by key, as `checkCrmEmailQuota` reads it: a daily pace is not a
  // monthly band, so no usage-band declaration carries it.
  breakdown['crmEmail'] = termUsd(
    quota('crmEmailsPerDay') * DAYS_PER_FULL_MONTH * rates.perEmailSend,
  )
  const unbounded = Object.entries(breakdown)
    .filter(([, usd]) => !Number.isFinite(usd))
    .map(([term]) => term)
    .sort()
  const measuredUsd = Object.values(breakdown).reduce((sum, usd) => sum + usd, 0)
  const floorUsd = termUsd(Math.max(0, hosts) * INFRA_COGS_PER_SITE_USD)
  return {
    cogsUsd: Math.max(measuredUsd, floorUsd),
    measuredUsd,
    floorUsd,
    breakdown,
    unbounded,
  }
}

/** `fullUseCogs(entitlements).cogsUsd` — the figure every guard compares against. */
export function fullUseMonthlyCogsUsd(
  entitlements: ResolvedOrgEntitlements,
  options: FullUseCogsOptions = {},
): number {
  return fullUseCogs(entitlements, options).cogsUsd
}

/**
 * The full-use cost of an org as it stands: its resolved entitlements, plus
 * the manager and collaborator seats it bought, which no band carries.
 */
export function orgFullUseCogs(
  org: Partial<AglynOrgBilling> | null | undefined,
): FullUseCogsResult {
  return fullUseCogs(resolveOrgEntitlements(org), {
    extraSeats:
      checkSeatQuota(org, 'managers', 0).purchased +
      resolveCollaboratorSeatPool(org).purchased,
  })
}

/** A price rated against what the bands it buys cost at 100%. */
export interface FullUseFloorResult {
  /** The monthly list price before the discount (annual billing as its monthly equivalent). */
  listUsd: number
  /** The same after the discount. */
  discountedUsd: number
  /** The discounted price net of Stripe's fee — what is kept before any cost. */
  netUsd: number
  annual: boolean
  /** `fullUseCogs(…).cogsUsd`; `Infinity` when a band is unbounded. */
  fullUseCogsUsd: number
  /** The multiple of full-use cost the net price must reach. */
  multiple: number
  /** `multiple × fullUseCogsUsd` — the net price the floor asks for. */
  requiredNetUsd: number
  /** `netUsd / fullUseCogsUsd`: 1.30 is cost + 30%. 0 when the cost is unbounded. */
  coverage: number
  ok: boolean
  /** The unbounded terms, when that is why it fails. */
  unbounded: string[]
}

/**
 * A discount as it reaches a MONTH of the price. A percentage scales every
 * charge alike. An amount comes off each CHARGE, and an annual subscription
 * is charged once for twelve months, so it is a twelfth of that a month.
 */
function monthlyDiscount(
  discount: Pick<OrgDiscount, 'percentOff' | 'amountOffUsd'> | null | undefined,
  annual: boolean,
): Pick<OrgDiscount, 'percentOff' | 'amountOffUsd'> | null {
  if (!discount) return null
  if (typeof discount.percentOff === 'number') return { percentOff: discount.percentOff }
  if (typeof discount.amountOffUsd === 'number') {
    return { amountOffUsd: annual ? discount.amountOffUsd / 12 : discount.amountOffUsd }
  }
  return null
}

/**
 * Rate a monthly price — after `discount`, net of Stripe — against `multiple`
 * times a full-use cost. Pure: the callers below bring the price and the cost.
 */
export function rateAgainstFullUse(input: {
  listMonthlyUsd: number
  annual: boolean
  cogs: FullUseCogsResult
  multiple: number
  discount?: Pick<OrgDiscount, 'percentOff' | 'amountOffUsd'> | null
  /**
   * The part of the monthly list price the discount reaches (AGL-4161): the
   * base plan line for a base-price coupon, the rest billing in full.
   * Absent, all of it.
   */
  reachMonthlyUsd?: number
}): FullUseFloorResult {
  const listUsd = Math.max(0, Number(input.listMonthlyUsd) || 0)
  const reachUsd =
    typeof input.reachMonthlyUsd === 'number'
      ? Math.min(listUsd, Math.max(0, input.reachMonthlyUsd))
      : listUsd
  const monthly = monthlyDiscount(input.discount, input.annual)
  const discountedUsd =
    reachUsd >= listUsd
      ? applyDiscountUsd(listUsd, monthly)
      : Math.round((listUsd - reachUsd + applyDiscountUsd(reachUsd, monthly)) * 100) / 100
  const netUsd = netOfProcessorFee(discountedUsd, input.annual)
  const fullUseCogsUsd = input.cogs.cogsUsd
  const requiredNetUsd = input.multiple * fullUseCogsUsd
  const coverage =
    Number.isFinite(fullUseCogsUsd) && fullUseCogsUsd > 0 ? netUsd / fullUseCogsUsd : 0
  return {
    listUsd,
    discountedUsd,
    netUsd,
    annual: input.annual,
    fullUseCogsUsd,
    multiple: input.multiple,
    requiredNetUsd,
    coverage,
    ok: netUsd >= requiredNetUsd,
    unbounded: input.cogs.unbounded,
  }
}

/**
 * An org's subscription after `discount`, against `multiple` × its full-use
 * cost — the enterprise quote floor, where the negotiated `customMonthlyUsd`
 * is the list price. `org` must carry its subscription: a list price of 0
 * rates against nothing and fails, so a caller holding a stale mirror is
 * refused rather than waved through.
 */
export function orgFullUseFloor(
  org: Partial<AglynOrgBilling> | null | undefined,
  options: {
    multiple: number
    discount?: Pick<OrgDiscount, 'percentOff' | 'amountOffUsd'> | null
  },
): FullUseFloorResult {
  return rateAgainstFullUse({
    listMonthlyUsd: orgListPriceMonthlyUsd(org),
    annual: org?.subscription?.interval === 'year',
    cogs: orgFullUseCogs(org),
    multiple: options.multiple,
    discount: options.discount,
  })
}

/** How long a coupon takes its discount off — Stripe's `duration` and `duration_in_months`. */
export interface CouponDuration {
  duration?: string | null
  durationInMonths?: number | null
}

/** Which charges a discount reaches on one billing interval. */
export interface DiscountReach {
  /** Stripe's duration, or `unknown` when none is on record — judged as `forever`. */
  duration: 'once' | 'repeating' | 'forever' | 'unknown'
  /** How many charges it comes off; `Infinity` for every one. */
  charges: number
  /** The months one charge pays for: 1 billed monthly, 12 billed annually. */
  monthsPerCharge: 1 | 12
  /** How many of the first twelve months the discounted charges pay for. */
  monthsOfFirstYear: number
}

/**
 * Which charges a coupon of `duration` comes off (AGL-3473).
 *
 * `once` is the first charge: the first month billed monthly, the whole first
 * year billed annually. `repeating` covers the invoices dated within its
 * months of redemption: N monthly charges, or — billed annually — the annual
 * charges that fall inside them, which is the first one for any N up to 12.
 * `forever` is every charge. A duration not on record is judged as
 * `forever`, the reading that cannot understate what a discount gives away.
 */
export function discountReach(
  coupon: CouponDuration | null | undefined,
  annual: boolean,
): DiscountReach {
  const monthsPerCharge = annual ? 12 : 1
  const months = Math.floor(Number(coupon?.durationInMonths))
  if (coupon?.duration === 'once') {
    return { duration: 'once', charges: 1, monthsPerCharge, monthsOfFirstYear: monthsPerCharge }
  }
  if (coupon?.duration === 'repeating' && months >= 1) {
    return annual
      ? { duration: 'repeating', charges: Math.ceil(months / 12), monthsPerCharge, monthsOfFirstYear: 12 }
      : { duration: 'repeating', charges: months, monthsPerCharge, monthsOfFirstYear: Math.min(months, 12) }
  }
  return {
    duration: coupon?.duration === 'forever' ? 'forever' : 'unknown',
    charges: Number.POSITIVE_INFINITY,
    monthsPerCharge,
    monthsOfFirstYear: 12,
  }
}

/**
 * A discount against full-use cost on the charges it actually reaches, and on
 * the first year as a whole. `ok` and `coverage` are one DISCOUNTED charge's:
 * the warning is about the charges a coupon touches, never about the ones it
 * does not.
 */
export interface DiscountFullUseAssessment extends FullUseFloorResult {
  reach: DiscountReach
  /** What one discounted charge keeps, net of Stripe. */
  chargeNetUsd: number
  /** What the months one charge pays for cost at full use. */
  chargeCogsUsd: number
  /** How far under its full-use cost each discounted charge falls; 0 when it clears. */
  chargeUnderCostUsd: number
  /** The first twelve months together: the discounted charges, the rest at list. */
  firstYearNetUsd: number
  firstYearCogsUsd: number
  /** `firstYearNetUsd / firstYearCogsUsd`; 0 when the cost is unbounded. */
  firstYearCoverage: number
  /** How far under twelve months of full-use cost the first year falls; 0 when covered. */
  firstYearUnderCostUsd: number
}

/** `cost − net`, never negative; an unbounded cost is an unbounded shortfall. */
function shortfall(cogsUsd: number, netUsd: number): number {
  if (!Number.isFinite(cogsUsd)) return Number.POSITIVE_INFINITY
  return Math.max(0, Math.round((cogsUsd - netUsd) * 100) / 100)
}

/**
 * Judge a discount on one price against full-use cost — pure: the callers
 * below bring the price, the cost and the coupon.
 */
export function assessDiscountAgainstFullUse(input: {
  listMonthlyUsd: number
  annual: boolean
  cogs: FullUseCogsResult
  discount: Pick<OrgDiscount, 'percentOff' | 'amountOffUsd'> | null | undefined
  duration: CouponDuration | null | undefined
  /** What the discount reaches of the list price (AGL-4161); absent, all of it. */
  reachMonthlyUsd?: number
}): DiscountFullUseAssessment {
  const charge = rateAgainstFullUse({ ...input, multiple: FULL_USE_DISCOUNT_MULTIPLE })
  const undiscounted = rateAgainstFullUse({
    ...input,
    discount: null,
    multiple: FULL_USE_DISCOUNT_MULTIPLE,
  })
  const reach = discountReach(input.duration, input.annual)
  const chargeNetUsd = Math.round(charge.netUsd * reach.monthsPerCharge * 100) / 100
  const chargeCogsUsd = charge.fullUseCogsUsd * reach.monthsPerCharge
  const firstYearNetUsd =
    Math.round(
      (charge.netUsd * reach.monthsOfFirstYear +
        undiscounted.netUsd * (12 - reach.monthsOfFirstYear)) *
        100,
    ) / 100
  const firstYearCogsUsd = charge.fullUseCogsUsd * 12
  return {
    ...charge,
    reach,
    chargeNetUsd,
    chargeCogsUsd,
    chargeUnderCostUsd: shortfall(chargeCogsUsd, chargeNetUsd),
    firstYearNetUsd,
    firstYearCogsUsd,
    firstYearCoverage:
      Number.isFinite(firstYearCogsUsd) && firstYearCogsUsd > 0
        ? firstYearNetUsd / firstYearCogsUsd
        : 0,
    firstYearUnderCostUsd: shortfall(firstYearCogsUsd, firstYearNetUsd),
  }
}

/**
 * A discount on an org as it bills — its plan, overrides, add-ons, interval
 * and the price it pays — against its full-use cost: the warning behind
 * applying a coupon to an org and behind the winback. A list price of 0 (no
 * subscription on record) is reported as such, never as covered. A
 * base-price discount (AGL-4161) comes off the base plan line alone, so the
 * add-ons are judged at the price they bill.
 */
export function orgDiscountFullUse(
  org: Partial<AglynOrgBilling> | null | undefined,
  discount: OrgDiscountTerms | null | undefined,
  duration: CouponDuration | null | undefined,
): DiscountFullUseAssessment {
  const listMonthlyUsd = orgListPriceMonthlyUsd(org)
  return assessDiscountAgainstFullUse({
    listMonthlyUsd,
    annual: org?.subscription?.interval === 'year',
    cogs: orgFullUseCogs(org),
    discount,
    duration,
    reachMonthlyUsd: discountReachMonthlyUsd(org, discount, listMonthlyUsd),
  })
}

/** One plan and interval a coupon could be redeemed on, judged. */
export interface CouponFullUseCase extends DiscountFullUseAssessment {
  plan: OrgPlan
  /** How often it is charged. */
  interval: 'month' | 'year'
  /**
   * The term it is sold on (AGL-4286). `yearMonthly` is the case with the
   * least cover: the yearly rate, with the card fee paid every month.
   */
  billingTerm: BillingTerm
}

export interface CouponFullUseVerdict {
  /** Every case clears: no discounted charge, on any plan, falls under its full-use cost. */
  ok: boolean
  /** Every paid self-serve plan the coupon reaches, monthly and annual, judged. */
  cases: CouponFullUseCase[]
  /** The case with the least cover — the one the warning leads with. */
  worst: CouponFullUseCase
  /** The cases under full-use cost, as "Agency, annual". */
  under: string[]
  /** The staff warning, with the figures; `null` when every case clears. */
  warning: string | null
}

/**
 * Judge a coupon or promotion code against full-use cost before it is minted
 * (AGL-3473) — a WARNING for staff, never a refusal.
 *
 * A coupon with no plan restriction can be redeemed on any paid self-serve
 * plan, on either interval, by a customer using everything the plan
 * includes; each case is that plan's list price against its own bands at
 * 100%, on the charges `duration` reaches. Enterprise is quoted per deal and
 * never takes a code at checkout; a coupon applied to one is judged on that
 * org.
 *
 * `plans` narrows the cases to the plans a coupon is limited to (AGL-4159): a
 * coupon that takes its discount off one plan's base price is redeemed on
 * that plan only, so the others are not its risk. Each case still prices the
 * plan's own list price, which is exactly the line such a coupon reaches —
 * add-ons and usage past the bands bill in full. A restriction that names no
 * paid self-serve plan is judged on all of them, the cautious reading.
 */
export function rateCouponAgainstFullUse(
  discount: Pick<OrgDiscount, 'percentOff' | 'amountOffUsd'>,
  duration?: CouponDuration | null,
  plans?: readonly OrgPlan[] | null,
): CouponFullUseVerdict {
  const paid = SELF_SERVE_PLANS.filter((plan) => PLAN_PRICING[plan]?.basePriceMonthlyUsd > 0)
  const limited = plans?.length ? paid.filter((plan) => plans.includes(plan)) : []
  const cases: CouponFullUseCase[] = []
  for (const plan of limited.length ? limited : paid) {
    for (const billingTerm of BILLING_TERMS) {
      const interval = billingTermInterval(billingTerm)
      const org = { plan, subscription: { status: 'active', interval, billingTerm } } as never
      cases.push({ plan, interval, billingTerm, ...orgDiscountFullUse(org, discount, duration) })
    }
  }
  const worst = cases.reduce((least, one) => (one.coverage < least.coverage ? one : least))
  const under = cases.filter((one) => !one.ok).map(couponCaseLabel)
  const ok = under.length === 0
  return {
    ok,
    cases,
    worst,
    under,
    warning: ok
      ? null
      : `Under full-use cost on ${under.length} of ${cases.length} plan and billing ` +
        `combinations (${under.join('; ')}). Worst case ` +
        describeDiscountFullUse(worst, couponCaseLabel(worst)),
  }
}

/**
 * The deepest whole percent off a coupon can take with every discounted
 * charge, on every paid self-serve plan, still covering its full-use cost —
 * or `null` when a plan is under it at list price.
 */
export function deepestCouponPercentWithinFullUse(): number | null {
  if (!rateCouponAgainstFullUse({}).ok) return null
  let deepest = 0
  while (deepest < 100 && rateCouponAgainstFullUse({ percentOff: deepest + 1 }).ok) {
    deepest += 1
  }
  return deepest
}

/** Which charges a reach names, in words. */
function chargesReached(reach: DiscountReach): string {
  const annual = reach.monthsPerCharge === 12
  if (reach.duration === 'unknown') return 'every charge (no duration on record)'
  if (!Number.isFinite(reach.charges)) {
    return annual ? 'every annual charge' : 'every monthly charge'
  }
  if (annual) {
    return reach.charges === 1
      ? 'the first annual charge (the whole first year)'
      : `the first ${reach.charges} annual charges`
  }
  return reach.charges === 1
    ? "the first month's charge"
    : `the first ${reach.charges} monthly charges`
}

/**
 * The staff sentence for a discount against full-use cost: which charges it
 * reaches, what each keeps against what its months cost, how far under, and
 * the first year as a whole. Staff-facing only — it names Aglyn's cost.
 */
export function describeDiscountFullUse(
  result: DiscountFullUseAssessment,
  subject?: string,
): string {
  const about = subject ? `${subject}: ` : ''
  if (result.unbounded.length) {
    return (
      `${about}cannot be costed — ${result.unbounded.join(', ')} ` +
      `${result.unbounded.length === 1 ? 'is' : 'are'} unbounded, so the full-use cost is too.`
    )
  }
  if (!(result.listUsd > 0)) {
    return `${about}no subscription price is on record to judge the discount against.`
  }
  const each =
    `${chargesReached(result.reach)}: each keeps ${usd(result.chargeNetUsd)} net of ` +
    `Stripe against ${usd(result.chargeCogsUsd)} of full-use cost ` +
    `(${result.coverage.toFixed(2)}×`
  if (result.ok) return `${about}clears full-use cost on ${each}).`
  const year =
    `It touches ${result.reach.monthsOfFirstYear} of the first 12 months; the first ` +
    `year as a whole covers ${result.firstYearCoverage.toFixed(2)}×` +
    (result.firstYearUnderCostUsd > 0
      ? ` (${usd(result.firstYearUnderCostUsd)} under).`
      : '.')
  return (
    `${about}under full-use cost on ${each}, ${usd(result.chargeUnderCostUsd)} under ` +
    `each). ${year}`
  )
}

/** Two decimals, or "unbounded". */
function usd(value: number): string {
  return Number.isFinite(value) ? `$${value.toFixed(2)}` : 'unbounded'
}

/**
 * The sentence an enterprise quote refusal or verdict states: the floor, and
 * the figures that missed it. Staff-facing only — it names Aglyn's cost.
 */
export function describeFullUseFloor(
  result: FullUseFloorResult,
  subject?: string,
): string {
  const floor =
    result.multiple === 1
      ? 'its full-use cost'
      : `${result.multiple.toFixed(2)}× its full-use cost`
  const about = subject ? `${subject}: ` : ''
  if (result.unbounded.length) {
    return (
      `${about}cannot be rated — ${result.unbounded.join(', ')} ` +
      `${result.unbounded.length === 1 ? 'is' : 'are'} unbounded, so the full-use cost is too. ` +
      'Bound the band with an entitlement override first.'
    )
  }
  return (
    `${about}keeps ${usd(result.netUsd)}/mo net of Stripe ` +
    `against ${usd(result.requiredNetUsd)} (${floor}, ${usd(result.fullUseCogsUsd)}) — ` +
    `${result.coverage.toFixed(2)}× full-use cost.`
  )
}

/** "Agency, annual" — how a coupon case names itself. */
export function couponCaseLabel(
  one: Pick<CouponFullUseCase, 'plan' | 'interval'> & { billingTerm?: BillingTerm },
): string {
  const cadence =
    one.billingTerm === 'yearMonthly'
      ? 'yearly paid monthly'
      : one.interval === 'year'
        ? 'annual'
        : 'monthly'
  return `${PLAN_LABELS[one.plan] ?? one.plan}, ${cadence}`
}

/*==========================================================================
 * THE CONTRACT RATE GUARD (AGL-4233)
 *
 * A Custom deal's additions and usage past its contract sell at the rates
 * its rate card names. Each must clear what a quote clears: cost + 30%
 * (`FULL_USE_QUOTE_MULTIPLE`) after Stripe's percentage fee, against what ONE
 * unit of it costs at full use. A rate below that WARNS staff with the
 * figures and saves only when staff acknowledge it (decided 2026-11-30):
 * `settleContractRateCheck` records who accepted which rates, and
 * `contractAdditionFloor` then stops holding customer additions over them.
 *
 * The fixed 30¢ of Stripe's fee is not spread over a per-unit rate: it is
 * charged once per invoice, and the quote floor already carries it.
 *=========================================================================*/

/** One rate on a contract's card, rated against what a unit costs. */
export interface ContractRateCheck {
  key: ContractNumericRateKey
  /** The rate, in its own unit (a month of one add-on, or 1,000 units / a GB-month). */
  rateUsd: number
  /** What one unit costs at full use, in the same unit. `Infinity` when it cannot be costed. */
  unitCostUsd: number
  /** `FULL_USE_QUOTE_MULTIPLE × unitCostUsd / (1 − Stripe's %)`: the lowest rate that clears. */
  floorUsd: number
  ok: boolean
}

export interface ContractRateVerdict {
  ok: boolean
  /** Every rate the card sells (a `null` rate sells nothing and is not rated). */
  checks: ContractRateCheck[]
  failures: ContractRateCheck[]
}

/**
 * The cost of one unit of a usage rate, in the rate's own unit (per 1,000,
 * or per GB-month), at the same unit rates `orgMonthlyCogsUsd` prices.
 */
function usageUnitCostUsd(key: ContractNumericRateKey): number | null {
  const rates = ORG_COGS_UNIT_RATES_USD
  switch (key) {
    case 'extraDataGbMonthlyUsd':
      return rates.dataStoragePerGbMonth
    case 'extraApiRequestsUsdPer1k':
      return rates.perApiRequest * 1000
    case 'extraContactsUsdPer1k':
      return rates.perContactMonth * 1000
    case 'extraEmailSendsUsdPer1k':
      return rates.perEmailSend * 1000
    case 'extraRunsUsdPer1k':
      return rates.perRun * 1000
    // The three pass-through meters, at what a unit PAST the band costs:
    // a billed page view carries its CDN requests as well as its weight,
    // exactly as the published cost + 30% rate prices it.
    case 'mediaStorageGbMonthlyUsd':
      return rates.storagePerGbMonth
    case 'pageViewsUsdPer1k':
      return (rates.perPageView + PAGE_VIEW_CDN_REQUEST_COST_USD) * 1000
    case 'extraFormSubmissionsUsdPer1k':
      return rates.perFormSubmission * 1000
    case 'extraAssistCreditsUsdPer1k': {
      // Read from the AI plugin's declared band, never restated here: core
      // does not import a plugin. Unregistered, the rate cannot be costed,
      // and an uncostable rate fails rather than passing at zero.
      const band = pluginUsageBands().find(
        (candidate) => candidate.entitlement === 'assistCreditsPerMonth',
      )
      return typeof band?.unitCostUsd === 'number'
        ? band.unitCostUsd * 1000
        : Number.POSITIVE_INFINITY
    }
    default:
      return null
  }
}

/** The org as it bills once its contract is live: Custom, on a live subscription. */
function contractPricedOrg(
  org: Partial<AglynOrgBilling> | null | undefined,
  seatAddons?: OrgSeatAddons,
): Partial<AglynOrgBilling> {
  return {
    ...(org ?? {}),
    plan: 'enterprise',
    seatAddons: seatAddons ?? org?.seatAddons ?? {},
    subscription: {
      ...(org?.subscription ?? {}),
      status: 'active',
    },
    billingStatus: 'active',
  } as Partial<AglynOrgBilling>
}

/**
 * What one more unit of an add-on costs at full use on THIS org — the
 * difference its bands make when the purchase resolves, so a site carries
 * every per-site band the contract sets and a seat costs what a seat does.
 * The per-site floor counts too: whichever of the measured cost and the
 * floor moves more is the unit's cost.
 */
export function contractAdditionUnitCostUsd(
  org: Partial<AglynOrgBilling> | null | undefined,
  kind: keyof OrgSeatAddons,
): number {
  const base = contractPricedOrg(org)
  const addons = { ...(base.seatAddons ?? {}) } as Record<string, number>
  const before = orgFullUseCogs(base)
  addons[kind] = Math.max(0, Number(addons[kind] ?? 0) || 0) + 1
  const after = orgFullUseCogs(contractPricedOrg(org, addons as OrgSeatAddons))
  const measured = after.measuredUsd - before.measuredUsd
  const floor = after.floorUsd - before.floorUsd
  // A block of AI credits costs its credits, whether or not the AI plugin's
  // seat add-on is registered to fold them into the band where this runs.
  const credits =
    kind === 'aiAddon'
      ? (AI_CREDITS_PER_BLOCK * (usageUnitCostUsd('extraAssistCreditsUsdPer1k') ?? Infinity)) / 1000
      : 0
  const cost = Math.max(measured, floor, credits)
  return Number.isFinite(cost) ? Math.max(0, cost) : Number.POSITIVE_INFINITY
}

/** The lowest rate that clears cost + 30% net of Stripe's percentage fee. */
function contractRateFloorUsd(unitCostUsd: number): number {
  return (FULL_USE_QUOTE_MULTIPLE * unitCostUsd) / (1 - STRIPE_PROCESSOR_FEE_PCT)
}

/**
 * Rate every rate on a contract's card against what a unit costs (AGL-4233).
 * `org` is the workspace the card is for, with its contracted overrides —
 * an extra site costs what that contract's per-site bands cost.
 */
export function checkContractRates(
  org: Partial<AglynOrgBilling> | null | undefined,
  rates: ResolvedContractRates,
): ContractRateVerdict {
  const kindByKey = new Map(
    (Object.entries(CONTRACT_ADDON_RATE_KEY) as Array<[keyof OrgSeatAddons, ContractNumericRateKey]>)
      .map(([kind, key]) => [key, kind]),
  )
  const checks: ContractRateCheck[] = []
  for (const key of CONTRACT_RATE_KEYS) {
    const rateUsd = rates[key]
    if (rateUsd === null || rateUsd === undefined) continue
    const kind = kindByKey.get(key)
    const unitCostUsd = kind
      ? contractAdditionUnitCostUsd(org, kind)
      : (usageUnitCostUsd(key) ?? Number.POSITIVE_INFINITY)
    const floorUsd = contractRateFloorUsd(unitCostUsd)
    checks.push({
      key,
      rateUsd,
      unitCostUsd,
      floorUsd,
      ok: Number.isFinite(floorUsd) && rateUsd >= floorUsd - 1e-9,
    })
  }
  const failures = checks.filter((check) => !check.ok)
  return { ok: failures.length === 0, checks, failures }
}

/** How a rate key reads to staff. */
export const CONTRACT_RATE_LABELS: Readonly<Record<ContractNumericRateKey, string>> = {
  extraHostMonthlyUsd: 'Extra site (per month)',
  extraSeatMonthlyUsd: 'Team seat (per month)',
  extraCollaboratorMonthlyUsd: 'Collaborator (per month)',
  extraDatasetMonthlyUsd: 'Dataset (per month)',
  posRegisterMonthlyUsd: 'POS register (per month)',
  aiCreditBlockMonthlyUsd: 'AI credit block (per month)',
  extraDataGbMonthlyUsd: 'Stored data (per GB-month)',
  extraApiRequestsUsdPer1k: 'API requests (per 1,000)',
  extraAssistCreditsUsdPer1k: 'AI credits (per 1,000)',
  extraContactsUsdPer1k: 'CRM records (per 1,000)',
  extraEmailSendsUsdPer1k: 'Marketing email (per 1,000)',
  extraRunsUsdPer1k: 'Workflow and action runs (per 1,000)',
  pageViewsUsdPer1k: 'Page views (per 1,000)',
  mediaStorageGbMonthlyUsd: 'Media storage (per GB-month)',
  extraFormSubmissionsUsdPer1k: 'Form submissions (per 1,000)',
}

/** A per-unit rate in USD, to the cent, or to four places under a dollar. */
function rateText(value: number): string {
  if (!Number.isFinite(value)) return 'unbounded'
  if (Math.abs(value) >= 1) return `$${value.toFixed(2)}`
  // Four places, trimmed back to no fewer than two: $0.10, $0.0349.
  return `$${value.toFixed(4).replace(/0{1,2}$/, '')}`
}

/** The staff sentence a below-floor rate card states. Staff-facing: it names Aglyn's cost. */
export function describeContractRateFailures(verdict: ContractRateVerdict): string {
  return verdict.failures
    .map((check) =>
      Number.isFinite(check.floorUsd)
        ? `${CONTRACT_RATE_LABELS[check.key]} at ${rateText(check.rateUsd)} is under ` +
          `${rateText(check.floorUsd)} (${FULL_USE_QUOTE_MULTIPLE.toFixed(2)}× a unit's full-use cost of ` +
          `${rateText(check.unitCostUsd)}, net of Stripe)`
        : `${CONTRACT_RATE_LABELS[check.key]} cannot be rated — a unit's full-use cost is unbounded. ` +
          'Bound its band with an entitlement override first',
    )
    .join('; ')
}

/**
 * What a staff save does with the guard's verdict (AGL-4233, decided
 * 2026-11-30: WARN BUT ALLOW).
 *
 * - Every rate clears: saved, and any earlier acknowledgement is dropped.
 * - Some rate is under its floor and staff did not acknowledge it: refused
 *   with the figures (`contract_rate_floor`, `acknowledgeable: true`), so the
 *   panel can show the warning and ask again.
 * - Staff acknowledged it: saved, with `belowFloorAcknowledged` naming who,
 *   when, and each rate under its floor as it stood.
 * - A rate whose unit cost is UNBOUNDED cannot be acknowledged: there is no
 *   figure to accept, and the fix is bounding that band first.
 */
export type SettledContractRateCheck =
  | {
      ok: true
      terms: OrgContractTerms
      belowFloor: boolean
      error?: undefined
      code?: undefined
      acknowledgeable?: undefined
    }
  | {
      ok: false
      error: string
      code: 'contract_rate_floor'
      acknowledgeable: boolean
      check: ContractRateVerdict
      terms?: undefined
      belowFloor?: undefined
    }

export function settleContractRateCheck(
  terms: OrgContractTerms,
  check: ContractRateVerdict,
  options: { acknowledge: boolean; byUid: string; nowMs?: number },
): SettledContractRateCheck {
  const rest: OrgContractTerms = { ...terms }
  delete rest.belowFloorAcknowledged
  if (check.ok) return { ok: true, terms: rest, belowFloor: false }
  const acknowledgeable = check.failures.every((failure) => Number.isFinite(failure.floorUsd))
  if (!options.acknowledge || !acknowledgeable) {
    return {
      ok: false,
      code: 'contract_rate_floor',
      acknowledgeable,
      check,
      error: acknowledgeable
        ? `These rates are under the contract floor: ${describeContractRateFailures(check)}. ` +
          'Save again to accept them below the floor.'
        : `These rates cannot be rated: ${describeContractRateFailures(check)}.`,
    }
  }
  const acknowledgement: OrgContractBelowFloorAcknowledgement = {
    byUid: options.byUid,
    atMs: options.nowMs ?? Date.now(),
    rates: Object.fromEntries(
      check.failures.map((failure) => [
        failure.key,
        {
          rateUsd: failure.rateUsd,
          floorUsd: Math.round(failure.floorUsd * 10_000) / 10_000,
          unitCostUsd: Math.round(failure.unitCostUsd * 10_000) / 10_000,
        },
      ]),
    ),
  }
  return { ok: true, terms: { ...rest, belowFloorAcknowledged: acknowledgement }, belowFloor: true }
}

/**
 * The org as the addition hold rates it: every addition rate staff accepted
 * below its floor is lifted TO that floor, so the margin staff knowingly gave
 * up is not counted against the customer. A rate that has moved since it was
 * accepted is not lifted.
 */
function withAcknowledgedRatesAtFloor(
  org: Partial<AglynOrgBilling> | null | undefined,
): Partial<AglynOrgBilling> | null | undefined {
  const contract = org?.entitlements?.contract as OrgContractTerms | undefined
  const accepted = contract?.belowFloorAcknowledged?.rates
  if (!org || !contract || !accepted) return org
  const rates: Record<string, unknown> = { ...(contract.rates ?? {}) }
  // Compared on the RESOLVED rate: a Pro default accepted below its floor
  // is not stored on the card, and is lifted all the same.
  const resolved = resolveContractRates(contract.rates)
  let lifted = false
  for (const key of CONTRACT_ADDITION_RATE_KEYS) {
    const entry = accepted[key]
    if (!entry || !Number.isFinite(entry.floorUsd)) continue
    if (resolved[key] !== entry.rateUsd) continue
    rates[key] = entry.floorUsd
    lifted = true
  }
  if (!lifted) return org
  return {
    ...org,
    entitlements: {
      ...org.entitlements,
      contract: { ...contract, rates: rates as OrgContractTerms['rates'] },
    },
  } as Partial<AglynOrgBilling>
}

/**
 * The whole contract after an addition, against the quote floor (AGL-4233):
 * the negotiated base plus every addition at the contract's rates, against
 * `FULL_USE_QUOTE_MULTIPLE` × the full-use cost of everything it then sells.
 *
 * A rate staff saved below its floor on purpose is rated AT its floor here
 * (`withAcknowledgedRatesAtFloor`), so an addition is held only for a
 * shortfall staff did not accept: a base under the quote floor, a band or a
 * cost that moved, or a default rate that fell under its floor since.
 */
export function contractAdditionFloor(
  org: Partial<AglynOrgBilling> | null | undefined,
  seatAddons: OrgSeatAddons,
): FullUseFloorResult {
  return orgFullUseFloor(
    {
      ...(withAcknowledgedRatesAtFloor(org) ?? {}),
      seatAddons,
    },
    { multiple: FULL_USE_QUOTE_MULTIPLE },
  )
}
