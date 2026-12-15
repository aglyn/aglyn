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
 * The 12-month commitment of a yearly plan paid monthly (AGL-4286), read off
 * a Stripe subscription. One place, so the subscription route, the webhook
 * and the staff cancel all agree on when a term started, when it ends, and
 * how a pending cancel is written and cleared.
 */

import {
  commitmentEndMs,
  type BillingTerm,
} from '@aglyn/aglyn/app-utils/billing-term'
import { isServerReleaseFlagOnForOrg } from '@aglyn/tenant-data-admin'
import {
  billingTermFromPriceId,
  findPlanItem,
} from '@aglyn/tenant-data-admin/server/billing-addons'

/** The subscription metadata the commitment travels in. */
export const COMMITMENT_METADATA = {
  /** Unix seconds the first term began. Absent: the subscription's own start. */
  startedAt: 'commitmentStartedAt',
  acceptedAt: 'commitmentAcceptedAt',
  acceptedBy: 'commitmentAcceptedBy',
  termsVersion: 'commitmentTermsVersion',
  months: 'commitmentMonths',
  term: 'billingTerm',
} as const

interface StripeSubscriptionLike {
  items?: { data?: Array<{ price?: { id?: string; recurring?: { interval?: string } } }> }
  metadata?: Record<string, string | undefined> | null
  start_date?: number | null
  created?: number | null
  current_period_end?: number | null
  cancel_at?: number | null
  cancel_at_period_end?: boolean | null
}

export interface SubscriptionCommitment {
  /** How the plan is paid for, read from the plan item's PRICE. */
  term: BillingTerm
  /** Whether it is the monthly-paid 12-month commitment. */
  committed: boolean
  /** When the first term began (ms); null when not committed. */
  startedAtMs: number | null
  /** When the current term ends (ms); null when not committed. */
  endsAtMs: number | null
  /**
   * Whether the period being paid for now is the term's last. From then on
   * the period end IS the term end, so a change "at the end of the term" is
   * an ordinary change at the period end.
   */
  inFinalPeriod: boolean
}

/**
 * The term a subscription is on. The price id decides it: `month` and
 * `yearMonthly` both recur monthly, so the interval cannot.
 */
export function subscriptionTerm(subscription: StripeSubscriptionLike): BillingTerm {
  const planItem = findPlanItem(subscription.items?.data ?? [])
  const known = billingTermFromPriceId(planItem?.price?.id)
  if (known) return known
  return planItem?.price?.recurring?.interval === 'year' ? 'year' : 'month'
}

/** A day of slack, so a term end and a period end a few seconds apart match. */
const SAME_BOUNDARY_MS = 24 * 60 * 60 * 1000

export function subscriptionCommitment(
  subscription: StripeSubscriptionLike,
  nowMs: number = Date.now(),
): SubscriptionCommitment {
  const term = subscriptionTerm(subscription)
  if (term !== 'yearMonthly') {
    return { term, committed: false, startedAtMs: null, endsAtMs: null, inFinalPeriod: false }
  }
  const stamped = Number(subscription.metadata?.[COMMITMENT_METADATA.startedAt])
  const startedSeconds =
    Number.isFinite(stamped) && stamped > 0
      ? stamped
      : (subscription.start_date ?? subscription.created ?? null)
  if (!startedSeconds) {
    // A commitment with no start cannot name its end. Treated as in its
    // final period, the reading that never holds a customer past a date
    // nobody can show them.
    return { term, committed: true, startedAtMs: null, endsAtMs: null, inFinalPeriod: true }
  }
  const startedAtMs = startedSeconds * 1000
  const endsAtMs = commitmentEndMs(startedAtMs, nowMs)
  const periodEndMs = (subscription.current_period_end ?? 0) * 1000
  return {
    term,
    committed: true,
    startedAtMs,
    endsAtMs,
    inFinalPeriod: periodEndMs > 0 && periodEndMs >= endsAtMs - SAME_BOUNDARY_MS,
  }
}

/** Whether the subscription is set to end, by either of Stripe's two fields. */
/**
 * The end of the 12-month term (ms) when the subscription is inside one and
 * not in its final period, else `null`. The one question every "may this
 * customer get out now" check asks.
 */
export function committedTermEndMs(
  subscription: StripeSubscriptionLike,
  nowMs: number = Date.now(),
): number | null {
  const commitment = subscriptionCommitment(subscription, nowMs)
  return commitment.committed && commitment.endsAtMs && !commitment.inFinalPeriod
    ? commitment.endsAtMs
    : null
}

/** Reasons Stripe gives for an ended subscription that mean the payments stopped. */
export const COMMITMENT_DEFAULT_REASONS: readonly string[] = [
  'payment_failed',
  'payment_disputed',
]

export function hasPendingCancel(subscription: StripeSubscriptionLike): boolean {
  return subscription.cancel_at_period_end === true || !!subscription.cancel_at
}

/**
 * The params that set a subscription to stop renewing.
 *
 * A committed subscription ends at the END OF ITS TERM (`cancel_at`): it
 * stays on and keeps billing monthly until then. Everything else, and a
 * commitment already in its last period, ends at the period end. Stripe
 * refuses the two fields together, so exactly one is sent.
 */
export function cancelParams(
  subscription: StripeSubscriptionLike,
  nowMs: number = Date.now(),
): Record<string, string> {
  const commitment = subscriptionCommitment(subscription, nowMs)
  if (commitment.committed && commitment.endsAtMs && !commitment.inFinalPeriod) {
    return { cancel_at: String(Math.round(commitment.endsAtMs / 1000)) }
  }
  return { cancel_at_period_end: 'true' }
}

/** The params that clear a pending cancel, whichever field holds it. */
export function clearCancelParams(
  subscription: StripeSubscriptionLike,
): Record<string, string> {
  if (subscription.cancel_at && subscription.cancel_at_period_end !== true) {
    return { cancel_at: '' }
  }
  return { cancel_at_period_end: 'false' }
}

/** The org mirror's cancel fields for a subscription Stripe just returned. */
export function cancelMirror(subscription: StripeSubscriptionLike): {
  cancelAtPeriodEnd: boolean
  cancelAt: string | null
} {
  return {
    // "A cancel is pending", which is what every reader of this flag asks.
    cancelAtPeriodEnd: hasPendingCancel(subscription),
    cancelAt: subscription.cancel_at
      ? new Date(subscription.cancel_at * 1000).toISOString()
      : null,
  }
}

/** The org mirror's `commitment` for a subscription, or `null` when it has none. */
export function commitmentMirror(subscription: StripeSubscriptionLike): {
  startedAt: string
  termEndsAt: string | null
  acceptedAt: string | null
  acceptedByUid: string | null
  termsVersion: string | null
} | null {
  const commitment = subscriptionCommitment(subscription)
  if (!commitment.committed || !commitment.startedAtMs) return null
  const metadata = subscription.metadata ?? {}
  return {
    startedAt: new Date(commitment.startedAtMs).toISOString(),
    // The end of the term it is in now. Derived, and rewritten by every
    // mirror write (each monthly invoice is one), so a reader that cannot
    // do the month arithmetic itself (the native apps) can show the date.
    termEndsAt: commitment.endsAtMs ? new Date(commitment.endsAtMs).toISOString() : null,
    acceptedAt: metadata[COMMITMENT_METADATA.acceptedAt] || null,
    acceptedByUid: metadata[COMMITMENT_METADATA.acceptedBy] || null,
    termsVersion: metadata[COMMITMENT_METADATA.termsVersion] || null,
  }
}

/**
 * Whether a workspace may ENTER a yearly plan paid monthly: the option's
 * release flag is on for it, or staff are acting. The checkout and the plan
 * switch ask this before starting a commitment and nothing asks it for a
 * subscription already on one, because the flag gates the offer and never
 * the honouring of a term a customer agreed to.
 */
export async function commitmentOfferedTo(
  orgId: string,
  isStaff: boolean,
): Promise<boolean> {
  if (isStaff) return true
  return isServerReleaseFlagOnForOrg('release_yearly_paid_monthly', orgId)
}

/** What a customer is told when an earlier commitment ended with payments outstanding. */
export const COMMITMENT_DEFAULT_MESSAGE =
  'A yearly plan paid monthly on this workspace ended early with payments ' +
  'outstanding, so it cannot be started again here. Monthly and yearly are ' +
  'available, or contact support to set it up again.'
