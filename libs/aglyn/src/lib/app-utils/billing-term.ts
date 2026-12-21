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

/**
 * The three ways a self-serve plan is paid for (AGL-4286).
 *
 * | term          | charged      | rate                        | commitment |
 * | ------------- | ------------ | --------------------------- | ---------- |
 * | `month`       | every month  | `basePriceMonthlyUsd`       | none       |
 * | `yearMonthly` | every month  | `basePriceAnnualMonthlyUsd` | 12 months  |
 * | `year`        | once a year  | `basePriceAnnualMonthlyUsd` | 12 months  |
 *
 * Stripe only knows an INTERVAL (`month` | `year`), and until this option
 * shipped the interval was also the whole answer to "which rate does this
 * org pay". `yearMonthly` splits the two: it recurs monthly and pays the
 * yearly rate. So a reader has to say which question it is asking:
 *
 * - "how often is the card charged, which add-on / metered price recurs with
 *   it" → {@link billingTermInterval}
 * - "which base rate, does the yearly saving apply" → {@link isYearlyRateTerm}
 * - "is there a term the customer agreed to stay for" → {@link isCommittedTerm}
 *
 * The values `month` and `year` are deliberately the same strings as the
 * Stripe interval, so everything written before this option (deep links,
 * bundle intents, stored proposals, the org mirror) is already a valid term.
 */
export type BillingTerm = 'month' | 'year' | 'yearMonthly'

/** How often Stripe charges. */
export type BillingTermInterval = 'month' | 'year'

export const BILLING_TERMS: readonly BillingTerm[] = ['month', 'yearMonthly', 'year']

/** Months a `yearMonthly` subscriber agrees to pay for, and each renewal after. */
export const COMMITMENT_MONTHS = 12

/**
 * The wording version a customer accepted at checkout. Bump it whenever the
 * commitment sentence on the confirm step changes in substance, so a stored
 * acceptance names the text it was given against.
 */
export const COMMITMENT_TERMS_VERSION = '2026-12-14'

/** The value a link or request carries for `yearMonthly`. */
const YEAR_MONTHLY_ALIASES = new Set([
  'yearmonthly',
  'year-monthly',
  'year_monthly',
  'yearly-monthly',
  'annual-monthly',
])

/**
 * Reads a term from anything a link, a request body or a stored doc might
 * carry; `null` for anything it does not recognise, so a caller picks its own
 * fallback rather than being told "monthly" for a typo.
 */
export function parseBillingTerm(value: unknown): BillingTerm | null {
  if (typeof value !== 'string') return null
  const raw = value.trim().toLowerCase()
  if (raw === 'month') return 'month'
  if (raw === 'year' || raw === 'annual') return 'year'
  if (YEAR_MONTHLY_ALIASES.has(raw)) return 'yearMonthly'
  return null
}

/**
 * The plans sold at the yearly rate paid monthly. Starter and Pro: the two
 * plans a small business weighs month to month, which is who the option is
 * for. A larger plan is sold monthly or yearly.
 */
export const COMMITMENT_PLANS: readonly string[] = ['starter', 'pro']

/** Whether `plan` is sold at the yearly rate paid monthly. */
export function planOffersYearMonthly(plan: string | null | undefined): boolean {
  return !!plan && COMMITMENT_PLANS.includes(plan)
}

/**
 * The term a plan is actually bought on when `term` is what the page's
 * control says. `yearMonthly` on a plan that is not sold that way is plain
 * `year`: the same rate, paid once, which is the nearest thing that plan
 * offers and what its card then shows.
 */
export function billingTermForPlan(
  plan: string | null | undefined,
  term: BillingTerm,
): BillingTerm {
  return term === 'yearMonthly' && !planOffersYearMonthly(plan) ? 'year' : term
}

/** How often the card is charged on this term. */
export function billingTermInterval(term: BillingTerm): BillingTermInterval {
  return term === 'year' ? 'year' : 'month'
}

/** Whether this term pays the yearly rate (`basePriceAnnualMonthlyUsd`). */
export function isYearlyRateTerm(term: BillingTerm | null | undefined): boolean {
  return term === 'year' || term === 'yearMonthly'
}

/** Whether this term is the monthly-paid 12-month commitment. */
export function isCommittedTerm(term: BillingTerm | null | undefined): boolean {
  return term === 'yearMonthly'
}

/**
 * The term of a mirrored subscription. `billingTerm` is written from
 * 2026-12 on; a subscription mirrored before it has only `interval`, which
 * is then the whole answer.
 */
export function subscriptionBillingTerm(
  subscription:
    | { billingTerm?: string | null; interval?: string | null }
    | null
    | undefined,
): BillingTerm {
  return (
    parseBillingTerm(subscription?.billingTerm) ??
    parseBillingTerm(subscription?.interval) ??
    'month'
  )
}

/** Adds whole calendar months in UTC, clamping to the month's last day. */
function addMonthsUtc(ms: number, months: number): number {
  const date = new Date(ms)
  const day = date.getUTCDate()
  const target = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth() + months,
      1,
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
    ),
  )
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate()
  target.setUTCDate(Math.min(day, lastDay))
  return target.getTime()
}

/**
 * When the current 12-month term ends: the first whole multiple of
 * {@link COMMITMENT_MONTHS} after `startedAtMs` that is still ahead of
 * `nowMs`. A subscription in its second year is in its second term, so the
 * answer rolls forward by itself and nothing has to be rewritten at renewal.
 *
 * Computed with the same month arithmetic Stripe bills on (same day of the
 * month, clamped), so the term end lands on a billing date and a
 * `cancel_at` set to it does not prorate a part month.
 */
export function commitmentEndMs(startedAtMs: number, nowMs: number): number {
  if (!Number.isFinite(startedAtMs)) return NaN
  let terms = 1
  let end = addMonthsUtc(startedAtMs, COMMITMENT_MONTHS)
  // 100 terms is a century; the bound only stops a bad input from spinning.
  while (end <= nowMs && terms < 100) {
    terms += 1
    end = addMonthsUtc(startedAtMs, COMMITMENT_MONTHS * terms)
  }
  return end
}

/** Monthly payments still to come before the term ends, counting none twice. */
export function commitmentPaymentsLeft(
  startedAtMs: number,
  nowMs: number,
): number {
  const end = commitmentEndMs(startedAtMs, nowMs)
  if (!Number.isFinite(end)) return 0
  let left = 0
  // Payment dates are the monthly anniversaries strictly after now and
  // strictly before the term end (the end itself is the renewal, not a
  // payment of this term).
  for (let month = 1; month < COMMITMENT_MONTHS * 100; month += 1) {
    const at = addMonthsUtc(startedAtMs, month)
    if (at >= end) break
    if (at > nowMs) left += 1
  }
  return left
}

/** "Monthly", "Yearly, paid monthly", "Yearly": the option's name in a control. */
export function billingTermLabel(term: BillingTerm): string {
  if (term === 'year') return 'Yearly'
  if (term === 'yearMonthly') return 'Yearly, paid monthly'
  return 'Monthly'
}

/** "billed monthly", "billed monthly for 12 months", "billed yearly". */
export function billingTermCadence(term: BillingTerm): string {
  if (term === 'year') return 'billed yearly'
  if (term === 'yearMonthly') {
    return `billed monthly on a ${COMMITMENT_MONTHS}-month commitment`
  }
  return 'billed monthly'
}

/**
 * How close to the term end a committed subscription counts as "in its last
 * month" when only the mirror is at hand (no Stripe period to compare).
 */
export const COMMITMENT_FINAL_WINDOW_MS = 31 * 24 * 60 * 60 * 1000

/** The parts of the mirrored subscription the commitment checks read. */
export interface MirroredCommitmentSubscription {
  status?: string | null
  billingTerm?: string | null
  commitment?: { termEndsAt?: string | null } | null
  commitmentDefault?: { termEndsAt?: string | null } | null
}

/**
 * The end of the 12-month term (ms) when the mirrored subscription is inside
 * one and not yet in its last month, else `null`.
 *
 * Read from the mirror, for routes that decide without calling Stripe:
 * deleting the workspace and the cancel funnel's offers. An ended
 * subscription is never "in term": what it still owes is
 * `commitmentDefaultOutstanding`.
 */
export function mirroredCommitmentTermEndMs(
  subscription: MirroredCommitmentSubscription | null | undefined,
  nowMs: number,
): number | null {
  if (!subscription || subscription.billingTerm !== 'yearMonthly') return null
  if (subscription.status === 'canceled') return null
  const end = Date.parse(String(subscription.commitment?.termEndsAt ?? ''))
  if (!Number.isFinite(end)) return null
  return end - nowMs > COMMITMENT_FINAL_WINDOW_MS ? end : null
}

/**
 * Whether a commitment on this workspace ended early for non-payment and the
 * term it was in has not yet run out. While it has not, the workspace cannot
 * start another yearly plan paid monthly on its own.
 */
export function commitmentDefaultOutstanding(
  subscription: MirroredCommitmentSubscription | null | undefined,
  nowMs: number,
): boolean {
  const end = Date.parse(String(subscription?.commitmentDefault?.termEndsAt ?? ''))
  return Number.isFinite(end) && end > nowMs
}
