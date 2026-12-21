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

import {
  buildRoute,
  isCustomPricedPlan,
  isLiveSubscriptionStatus,
  pluginRequestFromWeb,
  Route,
  SELF_SERVE_PLANS,
  type OrgPlan,
} from '@aglyn/aglyn/server'
// By path: the route's specs stub the `/server` barrel with a partial object.
import {
  PLAN_LABELS,
} from '@aglyn/aglyn/app-utils/plan-entitlements'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  isImpersonationSession,
  memberHasOrgPermission,
  readOrgBilling,
  resolveOrgMembership,
  writeOrgBilling,
} from '@aglyn/tenant-data-admin'
import {
  addonKindFromPriceId,
  addonTargetPriceId,
  addonQuantitiesFromItems,
  findPlanItem,
  isMeteredPriceId,
  meteredPriceId,
  planAndTermFromPriceId,
  planPriceIdForTerm,
} from '@aglyn/tenant-data-admin/server/billing-addons'
import {
  COMMITMENT_MONTHS,
  COMMITMENT_TERMS_VERSION,
  billingTermCadence,
  billingTermInterval,
  commitmentDefaultOutstanding,
  commitmentEndMs,
  parseBillingTerm,
  type BillingTerm,
} from '@aglyn/aglyn/app-utils/billing-term'
import {
  COMMITMENT_METADATA,
  COMMITMENT_DEFAULT_MESSAGE,
  cancelMirror,
  committedTermEndMs,
  commitmentOfferedTo,
  cancelParams,
  clearCancelParams,
  hasPendingCancel,
  subscriptionCommitment,
} from '../../../../utils/server/subscription-commitment'
import {
  buildTargetItems,
  preservePhaseTerms,
  restateExistingPhase,
  writePhaseItems,
} from '../../../../utils/server/billing-schedule'
import {
  CAPACITY_ADDON_KINDS,
  planDowngradeRefusal,
  readCapacityCounts,
} from '../../../../utils/server/capacity-in-use'
import {
  ensureAutomaticTax,
  immediateChargeParams,
  pendingChargeResponse,
  readImmediateCharge,
} from '../../../../utils/server/immediate-charge'
import { RETENTION_COLLECTION, RETENTION_KINDS } from '../../_lib/retention'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'
import { PAYMENT_METHOD_UPDATE_FLOW } from '../../../../utils/update-payment-method-link'
// The resolver checkout uses (AGL-4160): one set of rules for a typed code.
import {
  resolvePromotionCode,
  type ResolvedPromotionCode,
} from '../../../../utils/server/promotion-code'

// lockdown-423: exempt — managing/reactivating the subscription IS the recovery path out of a
// billing lock; part of the surface AGL-1501 keeps sessions alive for.

/**
 * The plans a switch can move TO, by price (pricing v4, AGL-4126): Starter
 * and Pro. The plans v4 retired were removed outright (AGL-4245), so their
 * `STRIPE_PRICE_*` env is not read.
 */
const PRICE_ENV: Record<string, string | undefined> = {
  starter: process.env.STRIPE_PRICE_STARTER,
  pro: process.env.STRIPE_PRICE_PRO,
}

/** Annual prices (AGL-269/532); switches honor the page's toggle. */
const YEARLY_PRICE_ENV: Record<string, string | undefined> = {
  starter: process.env.STRIPE_PRICE_STARTER_YEARLY,
  pro: process.env.STRIPE_PRICE_PRO_YEARLY,
}

async function stripeRequest(
  secretKey: string,
  method: 'GET' | 'POST',
  path: string,
  body?: URLSearchParams,
): Promise<any> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      ...(body
        ? { 'Content-Type': 'application/x-www-form-urlencoded' }
        : {}),
    },
    ...(body ? { body: body.toString() } : {}),
  })
  const payload = await response.json()
  if (!response.ok) {
    throw new Error(payload?.error?.message ?? `Stripe ${path} failed`)
  }
  return payload
}

/**
 * Reverse of `PRICE_ENV`/`YEARLY_PRICE_ENV`: the self-serve plan a configured
 * price id sells, or null for anything else (add-ons, metered, unknown).
 * The downgrade decision (AGL-1862) keys off the plan the subscription is
 * actually priced at, not the org doc's `plan` field, because the org doc
 * lags the webhook and a mirror-lagged read deciding "downgrade" would give
 * an UPGRADE the end-of-cycle treatment — a paying customer told to wait.
 */
function planFromConfiguredPriceId(priceId?: string): OrgPlan | null {
  if (!priceId) return null
  for (const [plan, id] of Object.entries(PRICE_ENV)) {
    if (id && id === priceId) return plan as OrgPlan
  }
  for (const [plan, id] of Object.entries(YEARLY_PRICE_ENV)) {
    if (id && id === priceId) return plan as OrgPlan
  }
  // The yearly-paid-monthly price (AGL-4286), read at call time.
  return planAndTermFromPriceId(priceId)?.plan ?? null
}

/**
 * True when moving `from` → `to` walks DOWN the self-serve ladder (AGL-1862).
 * Unknown tiers (enterprise, custom, unconfigured) are never "down": the
 * asymmetric-friction rule exists to protect paid value we can see, and the
 * fallback for anything we cannot classify is the instant path that has
 * always worked.
 */
function isLadderDowngrade(from: OrgPlan | null, to: string): boolean {
  if (!from) return false
  const ladder = SELF_SERVE_PLANS
  const fromIndex = ladder.indexOf(from)
  const toIndex = ladder.indexOf(to as OrgPlan)
  return fromIndex >= 0 && toIndex >= 0 && toIndex < fromIndex
}

/**
 * Releases the subscription's pending downgrade schedule, if one exists.
 * Returns true when something was released — the caller then clears the
 * `pendingDowngrade` mirror. Releasing (not canceling) keeps the subscription
 * alive on its CURRENT phase's items, which is exactly "keep my plan".
 */
async function releasePendingSchedule(
  secretKey: string,
  subscription: any,
): Promise<boolean> {
  const scheduleId =
    typeof subscription?.schedule === 'string'
      ? subscription.schedule
      : subscription?.schedule?.id
  if (!scheduleId) return false
  await stripeRequest(
    secretKey,
    'POST',
    `subscription_schedules/${encodeURIComponent(String(scheduleId))}/release`,
  )
  return true
}

/**
 * Clears the `pendingDowngrade` mirror — best effort, never fatal (AGL-2151).
 *
 * The downgrade and cancel paths both RELEASE the subscription's schedule
 * before doing anything else, and every step after that release can throw. The
 * outer catch turned that into a generic 502 while the org doc still carried
 * the OLD `pendingDowngrade`, naming a `scheduleId` that no longer exists:
 * Stripe has no pending downgrade, the console insists there is one, and the
 * customer keeps being billed at the higher tier while the page tells them
 * they are dropping to the lower one.
 *
 * That asymmetry is the whole reason this exists. An ABSENT pending downgrade
 * is recoverable — the customer re-requests it and sees it take. A PHANTOM one
 * is invisible as wrong to everybody: to the customer, to support reading the
 * same page, and to any report derived from the mirror. So the failure path
 * clears it rather than leaving it to assert a schedule that is not there.
 * (The inverse of AGL-2144, a COMPLETED downgrade that stayed pending forever —
 * same field, opposite direction.)
 *
 * Swallows its own failure: it runs inside a failure path that is already
 * about to answer 502, and throwing here would replace the real error with a
 * Firestore one.
 */
async function clearPendingDowngradeMirror(
  orgId: string,
  status: unknown,
  extra: Record<string, unknown> = {},
): Promise<void> {
  try {
    await writeOrgBilling(orgId, {
      subscription: { status, pendingDowngrade: null, ...extra },
    } as never)
  } catch (error) {
    console.error(
      '[billing/subscription] could not clear the pendingDowngrade mirror after a failed schedule swap — it may now assert a released schedule',
      { orgId, error },
    )
  }
}

/**
 * The org's live subscription, if any — the one a switch/cancel/resume is
 * legal against.
 *
 * "Live" is `isLiveSubscriptionStatus`, the single list in `org-billing-doc.ts`
 * (AGL-1715), not a local triple: this route and `/api/billing/checkout` are
 * the two halves of one decision, and them narrowing apart is how an org ends
 * up with two subscriptions (AGL-1697).
 */
async function activeSubscription(
  secretKey: string,
  customerId: string,
): Promise<any | null> {
  const subscriptions = await stripeRequest(
    secretKey,
    'GET',
    `subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=5`,
  )
  return (
    (subscriptions?.data ?? []).find((subscription: any) =>
      isLiveSubscriptionStatus(subscription?.status),
    ) ?? null
  )
}

/**
 * Subscription management (AGL-269), billing.manage-gated:
 * - `cancel`   → cancel_at_period_end (plan runs out at renewal)
 * - `resume`   → clears a pending cancelation
 * - `preview`  → what switching plan costs, via Stripe's upcoming-invoice
 *   preview of the invoice the switch would raise NOW (`always_invoice`).
 *   `prorationCents` is the cost of the change; when it is positive the
 *   switch charges it immediately and `chargedNowCents` is the amount taken,
 *   tax included (AGL-3358). A credit still rides the next invoice.
 * - `switch`   → UP the ladder: updates the subscription item to the
 *   target plan's price, today (an existing subscription never goes through
 *   Checkout again); per-plan add-on items re-price to the target plan in the
 *   same update, dropping kinds it doesn't sell (AGL-528). A switch that
 *   costs more is invoiced and charged at once, and only APPLIES once that
 *   invoice is paid (AGL-3358) — a declined or 3DS-pending charge leaves the
 *   org on the plan it paid for and answers `paymentPending` with what the
 *   page needs to finish it. DOWN the ladder (AGL-1862): a subscription schedule moves
 *   the org at the CURRENT PERIOD END — no immediate re-price, no
 *   proration credit — and mirrors `subscription.pendingDowngrade`.
 *   Switching to the current plan releases a pending downgrade ("keep my
 *   plan"). 501 without Stripe env.
 *   `preview` and `switch` take an optional `promotionCode` (AGL-4160),
 *   resolved and refused by checkout's own resolver. On a move UP it
 *   REPLACES the subscription's discounts (`discounts[0][promotion_code]`)
 *   and the preview prices with it. A move down is refused with a code: it
 *   lands at the period end on a schedule, and a code offered for it would
 *   either wait unseen for weeks or reach the plan being left. So is a
 *   "switch" to the plan and cadence already held, which changes nothing a
 *   code could ride on.
 * - `portal`   → a Stripe Billing Portal session URL (AGL-275) for
 *   payment-method management; works even without an active
 *   subscription so past-due orgs can fix their card. With
 *   `flow: 'payment_method_update'` the session opens straight on Stripe's
 *   add-a-payment-method step and returns to Billing once it is done
 *   (AGL-3442); any other `flow` is refused.
 */
async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const secretKey = process.env.STRIPE_SECRET_KEY
  if (!secretKey) {
    return Response.json({ error: 'Billing is not configured' }, { status: 501 })
  }
  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })
  const orgId = String(body?.orgId ?? '')
  const action = String(body?.action ?? '')
  // The one portal flow a caller may ask for. Named rather than passed
  // through, so a caller cannot open the subscription-update or cancel flows
  // that bypass the plan switch and the retention funnel.
  const flow = body?.flow == null ? null : String(body.flow)
  if (
    !orgId ||
    !['cancel', 'resume', 'preview', 'switch', 'portal'].includes(action) ||
    (flow !== null &&
      (action !== 'portal' || flow !== PAYMENT_METHOD_UPDATE_FLOW))
  ) {
    return Response.json({ error: 'Bad request' }, { status: 400 })
  }

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) {
      return emailUnverifiedResponse()
    }
    const isStaff = decoded['staff'] === true
    const actor = await resolveOrgMembership(decoded.uid, orgId)
    if (
      !isStaff &&
      !(await memberHasOrgPermission(orgId, actor?.member, 'billing.manage'))
    ) {
      return Response.json({ error: 'billing.manage required' }, { status: 403 })
    }
    const org = await firebaseAdmin
      .app()
      .firestore()
      .collection('orgs')
      .doc(orgId)
      .get()
    // `stripeCustomerId` moved to `orgs/{orgId}/billing/stripe` (AGL-1028).
    // `readOrgBilling` falls back to the org doc, so this keeps working for orgs
    // the backfill has not reached.
    const customerId = (await readOrgBilling(orgId)).stripeCustomerId
    if (!customerId) {
      return Response.json({ error: 'No billing account yet' }, { status: 409 })
    }

    if (action === 'portal') {
      // Billing portal (AGL-275): no subscription requirement — orgs fix
      // failing cards here even after a subscription dies.
      const origin = headers.origin ?? `https://${headers.host}`
      // Billing moved under the org slug (AGL-621), so `/org/billing` is a
      // dead route — returning from the portal landed on a 404.
      const orgSlug = org.get('slug') as string | undefined
      const returnUrl = `${origin}${
        orgSlug ? buildRoute(Route.MANAGE_BILLING, { orgSlug }) : '/'
      }`
      const params = new URLSearchParams({
        customer: String(customerId),
        return_url: returnUrl,
      })
      // Inside a 12-month commitment the portal opens on "add a payment
      // method" and nothing else (AGL-4286). Stripe's full portal can cancel
      // a subscription, switch its plan and remove cards, each of which
      // would end the commitment outside the rules this route applies.
      const portalSubscription =
        flow === PAYMENT_METHOD_UPDATE_FLOW
          ? null
          : await activeSubscription(secretKey, String(customerId))
      const committedInTerm =
        !!portalSubscription && committedTermEndMs(portalSubscription) !== null
      if (flow === PAYMENT_METHOD_UPDATE_FLOW || committedInTerm) {
        // Straight to "add a payment method", with the rest of the portal
        // hidden, and back to Billing the moment it is saved rather than on
        // to the portal's home page. The new method becomes the customer's
        // default; the webhook's `customer.updated` branch moves the
        // subscription onto it, because Stripe's flow does not.
        params.set('flow_data[type]', PAYMENT_METHOD_UPDATE_FLOW)
        params.set('flow_data[after_completion][type]', 'redirect')
        params.set('flow_data[after_completion][redirect][return_url]', returnUrl)
      }
      const session = await stripeRequest(
        secretKey,
        'POST',
        'billing_portal/sessions',
        params,
      )
      return Response.json({ url: session.url }, { status: 200 })
    }

    const subscription = await activeSubscription(secretKey, String(customerId))
    if (!subscription) {
      return Response.json({ error: 'No active subscription' }, { status: 409 })
    }

    if (action === 'cancel' || action === 'resume') {
      // A pending downgrade schedule and cancel-at-period-end must not race
      // (AGL-1862): a schedule flipping the price at the same instant the
      // subscription ends produces whichever Stripe applied last. Cancel and
      // resume both release it — cancel because the org is leaving, resume
      // because "keep my subscription" should mean the plan they can see.
      const releasedSchedule = await releasePendingSchedule(
        secretKey,
        subscription,
      )
      let updated: any
      try {
        updated = await stripeRequest(
          secretKey,
          'POST',
          `subscriptions/${subscription.id}`,
          new URLSearchParams({
            // A yearly plan paid monthly ends at the END OF ITS 12-MONTH
            // TERM, not at the next monthly renewal (AGL-4286): cancelling
            // stops the renewal and the plan keeps billing until then.
            // Everything else ends at the period end. Resume clears
            // whichever of Stripe's two fields holds the cancel.
            ...(action === 'cancel'
              ? cancelParams(subscription)
              : clearCancelParams(subscription)),
            // Re-stamped on THIS call (AGL-118), not left as whoever last
            // switched plans. The stamp names the person who performed the
            // most recent console act on this subscription and says which
            // act it was; a cancel that inherited a `switch` stamp would
            // hand the webhook a uid it must not attribute, and one that
            // inherited nothing would leave a deliberate cancellation
            // looking Stripe-initiated.
            'metadata[actorUid]': decoded.uid,
            'metadata[actorEmail]': decoded.email ?? '',
            'metadata[actorAction]': action,
          }),
        )
      } catch (error) {
        // The schedule is already gone; only the mirror can still be wrong
        // (AGL-2151). Clear it before the 502 so it cannot go on naming a
        // released schedule.
        if (releasedSchedule) {
          await clearPendingDowngradeMirror(org.ref.id, subscription.status)
        }
        throw error
      }
      // Mirror onto the billing doc so the plan card reflects it immediately
      // (the webhook confirms on the next event). Writes through
      // `writeOrgBilling` (AGL-1028) — writing `subscription` straight onto the
      // org doc here would leave the manager-gated copy stale, which a backfill
      // cannot fix because it only repairs history.
      await writeOrgBilling(org.ref.id, {
        subscription: {
          status: updated.status ?? subscription.status,
          ...cancelMirror(updated),
          ...(releasedSchedule ? { pendingDowngrade: null } : {}),
        },
      } as never)
      if (action === 'cancel') {
        // Funnel accounting (AGL-1863). The retention funnel is not a wall —
        // a direct API cancel still works, because Stripe-dashboard/support
        // cancellations must keep working — but it is not invisible either:
        // a cancel that did not come through the funnel is RECORDED as
        // funnel-skipped, so the churn numbers can never silently exclude
        // the cancels that bypassed the survey. Best-effort: the marker must
        // never break a cancel.
        const funnelId =
          typeof body?.funnelId === 'string' && body.funnelId
            ? String(body.funnelId)
            : null
        try {
          await firebaseAdmin
            .app()
            .firestore()
            .collection('orgs')
            .doc(orgId)
            .collection(RETENTION_COLLECTION)
            .doc()
            .create({
              kind: RETENTION_KINDS.cancel,
              surface: 'subscription_cancel',
              funnelSkipped: !funnelId,
              ...(funnelId ? { funnelId } : {}),
              plan: (org.get('plan') as string | undefined) ?? null,
              uid: decoded.uid,
              createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
            })
        } catch {
          // Marker write failed — the cancel itself already succeeded.
        }
      }
      return Response.json({
        ok: true,
        ...cancelMirror(updated),
        currentPeriodEnd: updated.current_period_end
          ? new Date(updated.current_period_end * 1000).toISOString()
          : null,
        // When the plan actually ends: the term end for a commitment, the
        // period end otherwise. The page says this date, never the next
        // monthly renewal, to someone who has eleven payments left.
        endsAt: updated.cancel_at
          ? new Date(updated.cancel_at * 1000).toISOString()
          : updated.current_period_end
            ? new Date(updated.current_period_end * 1000).toISOString()
            : null,
      }, { status: 200 })
    }

    // Preview/switch share the target resolution.
    const targetPlan = String(body?.plan ?? '')
    // Same rule as checkout (AGL-1110/1118): an enterprise agreement is never
    // entered — or previewed — through the self-serve plan switcher. Staff
    // provision it via /api/admin/enterprise-billing.
    if (isCustomPricedPlan(targetPlan as OrgPlan)) {
      return Response.json(
        { error: `${PLAN_LABELS.enterprise} is custom-priced — contact sales.` },
        { status: 400 },
      )
    }
    // Free is a real rung of `SELF_SERVE_PLANS` and `isLadderDowngrade` would
    // happily classify `pro → free` as a downgrade, but `PRICE_ENV` has no
    // `free` entry — so the request fell through to "Unknown target plan",
    // which is both wrong and useless (AGL-2156). Nothing prevented a user
    // reaching it except a disabled button on one card. Say the true thing
    // instead: there is no Free price because moving to Free IS the cancel.
    if (targetPlan === 'free') {
      return Response.json(
        {
          error:
            'Moving to Free means canceling your subscription — it runs to ' +
            'the end of the period you have already paid for.',
          code: 'cancel_required',
        },
        { status: 400 },
      )
    }
    const items: any[] = subscription.items?.data ?? []
    // The base plan item, matched on its known plan price id (AGL-1340).
    // This was "the item no add-on price claims" (AGL-528) — identification
    // by elimination, which hands back an add-on or the metered item as soon
    // as the subscription carries something the add-on map doesn't
    // recognise, and then this route RE-PRICES that item as if it were the
    // plan.
    const planItem = findPlanItem<any>(items)
    const itemId = planItem?.id
    // Billing interval (AGL-532): the page's monthly/annual toggle rides
    // the request; absent, the subscription keeps its current interval.
    const currentInterval: 'month' | 'year' =
      planItem?.price?.recurring?.interval === 'year' ? 'year' : 'month'
    // The TERM (AGL-4286): `month` and `yearMonthly` both recur monthly, so
    // the price id, not the interval, says which the subscription is on. The
    // request's `interval` carries a term; absent, the subscription keeps
    // the one it has.
    const commitment = subscriptionCommitment(subscription)
    const currentTerm: BillingTerm = commitment.term
    // `interval: 'month'` on a committed subscription is ambiguous: it is
    // also Stripe's interval for that subscription, which is what a client
    // written before this option (every shipped native build) echoes back
    // when it means "the plan's own cadence". Read that way it would move a
    // customer off their yearly rate on any plan change. So leaving the
    // commitment for plain monthly has to be asked for in so many words
    // (`leaveCommitment`), and a bare `month` keeps the term.
    const requestedTerm = parseBillingTerm(body?.interval)
    const targetTerm: BillingTerm =
      requestedTerm === 'month' &&
      currentTerm === 'yearMonthly' &&
      body?.leaveCommitment !== true
        ? 'yearMonthly'
        : (requestedTerm ?? currentTerm)
    const targetInterval: 'month' | 'year' = billingTermInterval(targetTerm)
    const targetPrice =
      targetTerm === 'yearMonthly'
        ? (planPriceIdForTerm(targetPlan as OrgPlan, 'yearMonthly') ?? undefined)
        : (targetInterval === 'year' ? YEARLY_PRICE_ENV : PRICE_ENV)[targetPlan]
    if (!targetPrice) {
      return Response.json({ error: 'Unknown target plan' }, { status: 400 })
    }

    // Asymmetric friction (AGL-1862): where the target sits relative to the
    // plan the subscription is PRICED at decides the mechanics below —
    // upgrades apply today with prorations, downgrades wait for the period
    // end on a subscription schedule. Priced-at, not org-doc `plan`: the
    // mirror lags the webhook, and misreading an upgrade as a downgrade
    // would make a paying customer wait a cycle for MORE capability.
    const currentPlan =
      planFromConfiguredPriceId(planItem?.price?.id) ??
      ((org.get('plan') as OrgPlan | undefined) ?? null)
    const downgrade = isLadderDowngrade(currentPlan, targetPlan)
    const periodEndIso = subscription.current_period_end
      ? new Date(subscription.current_period_end * 1000).toISOString()
      : null

    // INSIDE A 12-MONTH TERM (AGL-4286). The customer agreed to twelve
    // monthly payments at the yearly rate, so until the term's last period a
    // change may only keep or raise what was agreed: a bigger plan on the
    // same term, or paying the year up front. Stepping down, or leaving for
    // plain monthly, waits for the last period, where the period end IS the
    // term end and the ordinary end-of-period mechanics below apply.
    // Refused, not scheduled: a schedule spanning several billing periods is
    // a second owner of the subscription for months, and "cancel" already
    // says the true thing (the plan runs to the end of the term).
    const leavesTheTerm = targetTerm === 'month'
    if (commitment.committed && !commitment.inFinalPeriod && (downgrade || leavesTheTerm)) {
      const endsAt = commitment.endsAtMs ? new Date(commitment.endsAtMs).toISOString() : null
      const endsOn = commitment.endsAtMs
        ? new Date(commitment.endsAtMs).toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            timeZone: 'UTC',
          })
        : 'the end of the term'
      return Response.json(
        {
          error:
            `Your plan is a ${COMMITMENT_MONTHS}-month commitment that runs to ${endsOn}. ` +
            'You can move to a larger plan or pay the year up front at any time. ' +
            'A smaller plan or plain monthly billing is available in the last month of the term.',
          code: 'commitment_in_term',
          commitmentEndsAt: endsAt,
        },
        { status: 409 },
      )
    }
    // ENTERING a commitment needs the customer's agreement to it, exactly as
    // at checkout. A preview changes nothing and needs none.
    const entersCommitment = targetTerm === 'yearMonthly' && currentTerm !== 'yearMonthly'
    // FROM A YEAR ALREADY PAID FOR (AGL-4286). A workspace that paid its year
    // up front and picks the yearly plan paid monthly starts the monthly
    // payments when that year is over, never today. Applied today, Stripe
    // would restart the billing period and hand the unused months back as
    // account credit: money already taken walking back out, and a second
    // charge for time the customer had bought. So the move is scheduled for
    // the period end exactly as a move to a smaller plan is: nothing is
    // charged or credited now, the paid year runs its course, and the first
    // monthly payment and the 12-month term both start where it ends. That
    // holds whatever plan is picked with it; a bigger plan wanted today is
    // taken on the yearly plan first.
    const startsAfterPaidYear = currentTerm === 'year' && targetTerm === 'yearMonthly'
    // Everything that lands at the period end on a subscription schedule.
    const atPeriodEnd = downgrade || startsAfterPaidYear
    // Release gate, as at checkout: entering a commitment is offered only
    // where the flag is on. A subscription already on one is never gated.
    if (
      entersCommitment &&
      !(await commitmentOfferedTo(orgId, isStaff))
    ) {
      return Response.json({ error: 'Not available' }, { status: 404 })
    }
    // A commitment that ended early for non-payment is not started again by
    // the customer while its term is still running. Staff can.
    if (
      entersCommitment &&
      !isStaff &&
      commitmentDefaultOutstanding((await readOrgBilling(orgId)).subscription, Date.now())
    ) {
      return Response.json(
        { error: COMMITMENT_DEFAULT_MESSAGE, code: 'commitment_default_outstanding' },
        { status: 409 },
      )
    }
    if (entersCommitment && action === 'switch' && body?.commitmentAccepted !== true) {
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
    // What a subscription ENTERING a commitment is stamped with. `startedAt`
    // is where the term counts from: the start of the month already being
    // paid for when the cadence stays monthly (so the term ends on a billing
    // date), now when it changes, because Stripe restarts the billing period
    // on an interval change, and the period end for a smaller plan, which is
    // when its schedule phase starts.
    const commitmentStartsAtSeconds = atPeriodEnd
      ? (subscription.current_period_end ?? Date.now() / 1000)
      : targetInterval === currentInterval
        ? (subscription.current_period_start ?? Date.now() / 1000)
        : Date.now() / 1000
    // The end of the term this change would start, for the confirm to state
    // before the customer agrees to it.
    const enteringCommitmentEndsAt = entersCommitment
      ? new Date(
          commitmentEndMs(commitmentStartsAtSeconds * 1000, commitmentStartsAtSeconds * 1000),
        ).toISOString()
      : null
    const commitmentMetadata = (): Record<string, string> =>
      entersCommitment
        ? {
            [COMMITMENT_METADATA.term]: 'yearMonthly',
            [COMMITMENT_METADATA.months]: String(COMMITMENT_MONTHS),
            [COMMITMENT_METADATA.startedAt]: String(Math.round(commitmentStartsAtSeconds)),
            [COMMITMENT_METADATA.acceptedAt]: new Date().toISOString(),
            [COMMITMENT_METADATA.acceptedBy]: decoded.uid,
            [COMMITMENT_METADATA.termsVersion]: COMMITMENT_TERMS_VERSION,
          }
        : {}

    // THE OFFER'S CODE, ON A LIVE SUBSCRIPTION (AGL-4160). A workspace that
    // already subscribes and is offered another plan with a code — a staff
    // proposal, a Billing link — used to be switched with its old discount
    // kept and the offered code ignored, so the new plan billed at list.
    // Resolved by checkout's own resolver, so an unknown code, an expired
    // one and one limited to another plan's base price (AGL-4159) are
    // refused here exactly as they are there, before anything is priced.
    const typedCode = String(body?.promotionCode ?? '').trim()
    let promo: ResolvedPromotionCode = {}
    if (typedCode) {
      const targetLabel = PLAN_LABELS[targetPlan as OrgPlan] ?? targetPlan
      if (targetPlan === currentPlan && targetTerm === currentTerm) {
        return Response.json(
          {
            error:
              `You are already on ${targetLabel}, ` +
              `${billingTermCadence(targetTerm)}. A code applies ` +
              'when you change plan or billing cadence.',
            code: 'promotion_code_needs_change',
          },
          { status: 400 },
        )
      }
      if (downgrade) {
        return Response.json(
          {
            error:
              `A code applies to a move up. The move down to ${targetLabel} ` +
              'happens at the end of your billing period and keeps the ' +
              'discount you have now, so it is made without a code.',
            code: 'promotion_code_on_downgrade',
          },
          { status: 400 },
        )
      }
      if (startsAfterPaidYear) {
        return Response.json(
          {
            error:
              'A code applies to a change that starts today. This one starts ' +
              'when the year you have paid for ends and keeps the discount ' +
              'you have now, so it is made without a code.',
            code: 'promotion_code_on_scheduled_change',
          },
          { status: 400 },
        )
      }
      promo = await resolvePromotionCode(secretKey, typedCode, {
        plan: targetPlan as OrgPlan,
        priceId: targetPrice,
      })
      if (promo.error) {
        // The code's own refusal carries no `code`, as checkout's does.
        return Response.json(
          {
            error: promo.error,
            ...(promo.refusal === 'plan' ? { promotionCodeRefusal: 'plan' } : {}),
          },
          { status: promo.refusal === 'unavailable' ? 502 : 400 },
        )
      }
    }
    // What the code is, for the confirm: the terms it brings, and whether it
    // takes the place of a discount the subscription carries now.
    const existingDiscounts = Array.isArray(subscription?.discounts)
      ? subscription.discounts.filter(Boolean).length
      : subscription?.discount
        ? 1
        : 0
    const promotionTerms = promo.id
      ? {
          promotionCodeApplied: promo.code,
          promotionCodeDuration: promo.duration ?? null,
          promotionCodeDurationInMonths: promo.durationInMonths ?? null,
          promotionCodePercentOff: promo.percentOff ?? null,
          promotionCodeAmountOffUsd: promo.amountOffUsd ?? null,
          promotionCodeBasePriceOnly: Boolean(promo.limitedToProducts),
          promotionCodeReplacesDiscount: existingDiscounts > 0,
        }
      : {}

    // Switching to the plan you are already on is only meaningful as "keep my
    // plan" — the undo for a pending downgrade. Release the schedule and
    // clear the mirror; without one it is a no-op, said honestly.
    // ...and only when the INTERVAL is unchanged too (AGL-2156). Keyed on the
    // plan alone, a `pro/month → pro/year` switch answered `ok: true` having
    // changed nothing, and the page snackbarred "Plan switched to pro" over an
    // untouched subscription. Latent while the current tier's button is
    // disabled, but it closed the only server path an annual-conversion UI
    // could use — and annual conversion (AGL-532) is a retention lever. A
    // same-tier interval change now falls through to the switch below, which
    // re-prices the plan item, the add-ons and the metered item onto the
    // target interval together (Stripe rejects a subscription whose items mix
    // intervals).
    if (
      action === 'switch' &&
      targetPlan === currentPlan &&
      // The TERM, not the interval: `pro/month → pro/yearMonthly` keeps the
      // interval and changes the price and the commitment (AGL-4286).
      targetTerm === currentTerm
    ) {
      const released = await releasePendingSchedule(secretKey, subscription)
      if (released) {
        await writeOrgBilling(org.ref.id, {
          subscription: {
            status: subscription.status,
            pendingDowngrade: null,
          },
        } as never)
      }
      return Response.json(
        { ok: true, plan: targetPlan, releasedPendingDowngrade: released },
        { status: 200 },
      )
    }

    // A DOWNGRADE IS AN ADD-ON REDUCTION ONE LEVEL UP, and gets the same
    // answer: you cannot drop capacity you are standing on.
    //
    // `/api/billing/addons` refuses shrinking a purchase below what its
    // capacity is carrying. A plan change moves the SAME capacity by moving
    // what the plan includes, so "buy Pro, make eight datasets, drop to
    // Starter, keep the eight" was the identical leak through a different
    // door. Nothing here revokes anything — the org keeps every dataset,
    // every site and every teammate; the plan change is what waits.
    //
    // Measured with `over-limit.ts`, the same comparison the plan grid and the
    // retention funnel already show the customer BEFORE they choose. Two
    // calculations would eventually disagree, and a refusal that contradicts
    // the warning that preceded it is worse than either alone.
    //
    // `switch` only. `preview` still answers, because a customer is entitled
    // to see what a plan costs before being told they cannot have it yet, and
    // because the surfaces that render the over-limit list call it.
    if (action === 'switch' && downgrade) {
      const refusal = planDowngradeRefusal(
        await readCapacityCounts({
          orgId,
          org: org.data(),
          kinds: CAPACITY_ADDON_KINDS,
        }),
        targetPlan as OrgPlan,
      )
      if (refusal) return Response.json(refusal, { status: 409 })
    }

    // The shared metered price (AGL-635), interval-matched to the target
    // (AGL-1340/1280) — resolved here because BOTH the delta below and the
    // absolute phase list further down need it.
    const metered = meteredPriceId(targetInterval)

    // The absolute item list this subscription becomes on the target plan.
    // ONE derivation (AGL-2150): it is what a schedule phase is written from,
    // and it is also the single place `droppedAddons` and the unrecognised
    // items are named, so the delta below and the phase list cannot report
    // different answers about what a switch costs the customer.
    const targetItems = buildTargetItems(items, {
      targetPlan: targetPlan as OrgPlan,
      targetInterval,
      targetPlanPrice: targetPrice,
      meteredPrice: metered,
    })
    const dropped = targetItems.droppedAddons
    // Add-ons the target plan sells, but not in the quantity the org holds.
    //
    // Reported for the same reason `droppedAddons` is: the alternative was
    // silence. `checkSeatQuota`/`checkDatasetQuota` apply `Math.min(…, max)`
    // at the point of USE, so an org that moved to a smaller plan kept paying
    // for the full quantity and received the capped one — billing for
    // capacity that was never delivered, with nothing said anywhere.
    //
    // `buildTargetItems` reduces the Stripe line item itself, so the invoice
    // follows the delivery. This carries the fact to the caller so the confirm
    // can say it BEFORE the customer agrees, rather than leaving them to
    // notice a smaller number later.
    const clamped = targetItems.clampedAddons
    // Items neither path can classify. The instant switch leaves them alone
    // and the schedule now carries them through verbatim — but "carried
    // through" is a claim, and until AGL-2150 the only report on this
    // subscription was `droppedAddons`, which lists RECOGNISED kinds only and
    // therefore read as complete while saying nothing about the line items it
    // could not name. A legacy add-on whose env var was rotated, a price
    // attached by hand in the dashboard, a negotiated line, or the flat
    // POS/event-calendar add-ons in an environment that does not configure
    // those env names all land here. Said out loud, and returned.
    const unrecognizedItems = targetItems.unrecognizedPriceIds
    if (unrecognizedItems.length) {
      console.warn('[billing/subscription] subscription carries items this route cannot classify', {
        orgId,
        subscriptionId: subscription.id,
        currentPlan,
        targetPlan,
        targetInterval,
        priceIds: unrecognizedItems,
        note:
          'carried through unchanged; they are neither the plan item, the ' +
          'metered item, nor a price any STRIPE_PRICE_*_EXTRA_*/flat add-on ' +
          'env currently resolves to',
      })
    }

    // Per-plan add-on items (seats/members/datasets/hosts) re-price to
    // the target plan in the same update (AGL-528); kinds the target
    // doesn't sell are dropped and reported. Flat add-ons re-resolve too
    // so every item follows the target interval (one per subscription).
    // A DELTA, deliberately: anything not named here is left exactly where
    // it is, which is the posture the schedule phase now matches.
    const itemChanges: Array<Array<[string, string]>> = [
      [['id', String(itemId)], ['price', targetPrice]],
    ]
    for (const item of items) {
      const kind = addonKindFromPriceId(item?.price?.id)
      if (!kind) continue
      // Flat add-ons (Aglyn AI credit blocks among them, AGL-4144) only follow
      // the interval; per-plan kinds re-price to the target plan.
      const target = addonTargetPriceId(kind, targetPlan as OrgPlan, targetInterval, item?.price?.id)
      if (target === item?.price?.id) continue
      if (target) {
        itemChanges.push([['id', String(item.id)], ['price', target]])
      } else {
        itemChanges.push([['id', String(item.id)], ['deleted', 'true']])
      }
    }

    // Ensure the shared metered price (AGL-635) rides the subscription so
    // usage overage — storage AND API requests, reported to the
    // aglyn_metered_usage Billing Meter — can bill. Subscriptions created
    // before the checkout attachment lack it, so a plan switch is where
    // they gain it. A new item (no id, no quantity) — Stripe adds it; it
    // bills $0 until usage is reported, so it never moves the proration
    // preview. Skipped when already present or Stripe is unprovisioned.
    //
    // INTERVAL-MATCHED (AGL-1340, completed in AGL-1280). Stripe rejects a
    // subscription whose items mix `recurring.interval` — verified read-only
    // against live Stripe: Starter yearly + monthly metered fails with "All
    // prices on a subscription must have the same recurring.interval".
    //
    // So the metered item is re-priced to follow the target interval, exactly
    // as the add-on items above are. Matching on `isMeteredPriceId` rather
    // than on the target id is the whole point: on an interval SWITCH the
    // item present recurs on the OTHER interval, and an equality check
    // against the target would miss it, add a second metered item, and make
    // the update mix intervals — the precise crash this is avoiding.
    const meteredItem = items.find((item: any) =>
      isMeteredPriceId(item?.price?.id),
    )
    if (metered) {
      if (!meteredItem) {
        itemChanges.push([['price', metered]])
      } else if (meteredItem?.price?.id !== metered) {
        itemChanges.push([['id', String(meteredItem.id)], ['price', metered]])
      }
    } else {
      // No metered price configured for the target interval. An item already
      // on the subscription therefore recurs on the other one, and LEAVING
      // it would 502 the switch outright, so it has to go — a customer who
      // cannot change plan is worse than one whose overage stops accruing.
      if (meteredItem) {
        itemChanges.push([['id', String(meteredItem.id)], ['deleted', 'true']])
      }
      // Said out loud, but only when the OTHER interval IS configured — that
      // asymmetry is the real fault, and it is invisible from every screen.
      // Both unset is Stripe simply unprovisioned; warning on it would train
      // everyone to ignore the warning.
      if (meteredPriceId(targetInterval === 'year' ? 'month' : 'year')) {
        console.warn('[billing/subscription] metered usage item not attached', {
          orgId,
          targetPlan,
          targetInterval,
          reason: `${
            targetInterval === 'year'
              ? 'STRIPE_PRICE_METERED_YEARLY'
              : 'STRIPE_PRICE_METERED'
          } is unset while the other interval's metered price IS set, so ${targetInterval}ly subscriptions accrue usage that reaches no invoice`,
          removedMismatchedMeteredItem: Boolean(meteredItem),
        })
      }
    }

    if (action === 'switch' && atPeriodEnd) {
      // Downgrades are END-OF-CYCLE (AGL-1862): the customer keeps everything
      // they paid for until renewal, and no proration credit walks the paid
      // amount back out the door. A subscription schedule owns the transition —
      // phase 0 restates the current items for the rest of the paid period,
      // phase 1 is the target plan from the period end. `cancel_at_period_end`
      // semantics, but for a plan move.
      //
      // A fresh schedule per downgrade: releasing any prior one first keeps
      // exactly one owner of the period-end transition.
      await releasePendingSchedule(secretKey, subscription)
      // A pending CANCEL and a pending DOWNGRADE cannot both be true
      // (AGL-2151). The cancel→downgrade direction was handled — cancel
      // releases a pending schedule — but not the reverse: this branch never
      // looked at `cancel_at_period_end`, so an org that had cancelled and
      // then picked a smaller plan either 502'd out of the schedule create or
      // ended up cancelling AND flipping phase at the same instant, with the
      // billing page rendering both chips.
      //
      // It CLEARS the cancel rather than refusing the downgrade, and that
      // choice is the retention context: this path is reached straight out of
      // the funnel — someone cancelled, changed their mind, and is trying to
      // stay on something smaller. Refusing a customer who is in the act of
      // staying, and making them find "resume" first, loses the save the whole
      // funnel exists to make. Refusing is the safer-looking option and the
      // worse outcome. The confirm copy says so before they click.
      const clearedPendingCancel = hasPendingCancel(subscription)
      try {
        if (clearedPendingCancel) {
          await stripeRequest(
            secretKey,
            'POST',
            `subscriptions/${subscription.id}`,
            new URLSearchParams(clearCancelParams(subscription)),
          )
        }
        const schedule = await stripeRequest(
          secretKey,
          'POST',
          'subscription_schedules',
          new URLSearchParams({ from_subscription: subscription.id }),
        )
        const params = new URLSearchParams({
          end_behavior: 'release',
          // Nothing prorates: phase 0 is what they already bought, phase 1
          // starts a clean period at the new price.
          proration_behavior: 'none',
        })
        // Phase 0: the present, restated in full. Updating a schedule REPLACES
        // the whole phase list, so anything not written back is gone — and
        // writing back price, quantity and the window alone silently dropped
        // the customer's DISCOUNT, their trial, and the tax configuration
        // (AGL-2146): a downgrade quietly cancelling a coupon nobody said
        // anything about, including the winback the retention funnel had just
        // minted to keep them.
        //
        // `restateExistingPhase` is that restatement, shared with the add-on
        // path (AGL-2150) so there is ONE definition of "preserve this phase"
        // and a term added to it cannot be preserved on one path and dropped on
        // the other. It carries the two this branch had open-coded past: each
        // item's `tax_rates`, and the phase `metadata`.
        const currentPhase = schedule?.phases?.[0] ?? {}
        restateExistingPhase(params, 0, currentPhase)
        // Onto the TARGET phase, the terms that outlive a plan change. This is
        // the parity that matters: an instant upgrade never touches the
        // subscription's discounts, so a downgrade must not end one either — a
        // time-boxed coupon keeps running its remaining months across the plan
        // change, exactly as it would have without a schedule. `current: false`
        // withholds the trial (it must not restart at the flip) and the tax
        // flag (phase 1 sets its own, below).
        preservePhaseTerms(params, 1, currentPhase, { current: false })
        // Phase 1: the target plan. Add-ons re-price to the target's rates
        // exactly as an instant switch would (AGL-528); kinds it doesn't sell
        // are dropped and reported. The interval-matched metered item rides
        // along (AGL-635/1340) so overage keeps billing after the flip.
        //
        // Anything else on the subscription is carried through VERBATIM
        // (AGL-2150). A phase is an ABSOLUTE list, so building it from the
        // recognised kinds alone deleted every unclassified item at the flip —
        // at renewal, with no log line and no field in the response naming it.
        writePhaseItems(params, 1, targetItems.items)
        params.set('phases[1][iterations]', '1')
        // The phase metadata is what the webhook's subscription.updated mirror
        // reads (`object.metadata.plan` first) when the phase flips at period
        // end — without it the subscription keeps the OLD metadata and the org
        // doc's plan never moves.
        params.set('phases[1][metadata][plan]', targetPlan)
        params.set('phases[1][metadata][orgId]', orgId)
        // On the PHASE, so the actor rides the flip (AGL-118). The event the
        // webhook logs happens at period end, weeks after this request is
        // over and with nobody present — and the person who scheduled it is
        // genuinely its actor. Phase metadata replaces the subscription's at
        // the flip, so this also retires the stamp that authorized whatever
        // came before it.
        params.set('phases[1][metadata][actorUid]', decoded.uid)
        params.set('phases[1][metadata][actorEmail]', decoded.email ?? '')
        params.set('phases[1][metadata][actorAction]', downgrade ? 'downgrade' : 'switch')
        // A smaller plan taken on the yearly-paid-monthly term (AGL-4286):
        // the commitment starts when the phase does, at the period end.
        for (const [key, value] of Object.entries(commitmentMetadata())) {
          params.set(`phases[1][metadata][${key}]`, value)
        }
        // Same tax posture as an instant switch (AGL-1537).
        params.set('phases[1][automatic_tax][enabled]', 'true')
        await stripeRequest(
          secretKey,
          'POST',
          `subscription_schedules/${schedule.id}`,
          params,
        )
        // The org doc's `plan` deliberately does NOT change — entitlements run
        // at the paid tier until the period ends and the webhook mirrors the
        // phase flip. Only the manager-gated pending marker moves.
        await writeOrgBilling(org.ref.id, {
          subscription: {
            status: subscription.status,
            ...(clearedPendingCancel ? { cancelAtPeriodEnd: false, cancelAt: null } : {}),
            pendingDowngrade: {
              plan: targetPlan,
              interval: targetInterval,
              billingTerm: targetTerm,
              effectiveAt: periodEndIso,
              scheduleId: String(schedule.id),
            },
          },
        } as never)
        return Response.json({
          ok: true,
          scheduled: true,
          plan: currentPlan,
          pendingPlan: targetPlan,
          effectiveAt: periodEndIso,
          droppedAddons: dropped,
      clampedAddons: clamped,
          unrecognizedItems,
          clearedPendingCancel,
        }, { status: 200 })
      } catch (error) {
        // Everything above ran AFTER the old schedule was released, so on any
        // failure the mirror is the only thing left asserting a downgrade that
        // does not exist (AGL-2151). Clear it — and state the cancel as
        // cleared if that is what we did, so the mirror stays true to Stripe
        // in the failure path too. The customer lands back on their current
        // plan, no longer cancelling, with a 502 telling them the change
        // failed: recoverable by re-requesting either one, and visible.
        await clearPendingDowngradeMirror(
          org.ref.id,
          subscription.status,
          clearedPendingCancel ? { cancelAtPeriodEnd: false, cancelAt: null } : {},
        )
        throw error
      }
    }

    // What the change costs, priced by Stripe the way the switch below would
    // raise it. ONE derivation for the preview action and for the switch's
    // own decision to charge (AGL-3358), so the confirm can never quote a
    // number the switch then computes differently.
    const itemsQuery = itemChanges
      .map((change, index) =>
        change
          .map(([key, value]) =>
            `&subscription_items[${index}][${key}]=` +
              encodeURIComponent(value))
          .join(''))
      .join('')
    const priceChange = async () => {
      const preview = await stripeRequest(
        secretKey,
        'GET',
        `invoices/upcoming?customer=${encodeURIComponent(String(customerId))}` +
          `&subscription=${encodeURIComponent(subscription.id)}` +
          itemsQuery +
          // The invoice an upgrade raises NOW (AGL-3358), not the renewal with
          // the proration folded into it. `amount_due` is then the figure that
          // leaves the card, and the proration lines are this change's alone:
          // pending items left over from earlier changes ride the renewal and
          // are not swept into it (measured in test mode).
          `&subscription_proration_behavior=always_invoice` +
          // Preview under the same tax setting the switch will apply
          // (AGL-1537) — otherwise a taxed customer is quoted one number and
          // charged another.
          `&automatic_tax[enabled]=true` +
          // The offer's code (AGL-4160), in place of the discounts the
          // subscription carries — the preview's `discounts` replaces what it
          // would otherwise inherit, as the switch below replaces them.
          (promo.id
            ? `&discounts[0][promotion_code]=${encodeURIComponent(promo.id)}`
            : ''),
      )
      // What the switch COSTS: the proration lines alone, positive when the
      // move bills the difference, negative when it issues a credit. Derived
      // exactly as `/api/billing/addons` derives it, because both routes are
      // previewing the same Stripe mechanic on the same subscription and the
      // two answering differently is indistinguishable from a pricing bug.
      const prorationLines = (preview?.lines?.data ?? []).filter(
        (line: any) => line?.proration,
      )
      const prorationCents = prorationLines.reduce(
        (sum: number, line: any) => sum + Number(line?.amount ?? 0),
        0,
      )
      return { preview, prorationLines, prorationCents }
    }

    if (action === 'switch') {
      // A change that costs more is PAID FOR before it is granted (AGL-3358).
      //
      // Priced first, before anything on the subscription moves, so a failure
      // here leaves the pending downgrade and the pending cancel untouched.
      // Positive proration is the whole test: a ladder upgrade, a month→year
      // move, an add-on re-pricing upward. A switch that nets a credit (a
      // cheaper tier on a longer interval, say) owes nothing today and keeps
      // the behavior it always had — credit on the next invoice.
      const { prorationCents } = await priceChange()
      const chargesNow = prorationCents > 0
      // An upgrade lands TODAY (the frictionless direction) — but a pending
      // downgrade schedule would re-flip the price at period end, so it is
      // released first and its mirror cleared below.
      const releasedSchedule = await releasePendingSchedule(
        secretKey,
        subscription,
      )
      // Same contradiction as the downgrade branch (AGL-2151), same answer:
      // somebody buying MORE is not leaving, so an upgrade clears a pending
      // cancel instead of applying on top of one. Only sent when there is one
      // to clear, so this changes nothing for every other switch.
      const clearedPendingCancel = hasPendingCancel(subscription)
      // A cancel held in `cancel_at` (a commitment's term end, AGL-4286) is
      // cleared in a call of its own: a charged upgrade is held as a pending
      // update, and Stripe documents `cancel_at_period_end` as allowed there
      // but not `cancel_at`.
      const clearsCancelAt = clearedPendingCancel && subscription.cancel_at_period_end !== true
      if (clearsCancelAt) {
        await stripeRequest(
          secretKey,
          'POST',
          `subscriptions/${subscription.id}`,
          new URLSearchParams(clearCancelParams(subscription)),
        )
      }
      const params = new URLSearchParams({
        ...(clearedPendingCancel && !clearsCancelAt ? { cancel_at_period_end: 'false' } : {}),
        // Entering a commitment (AGL-4286): see `commitmentMetadata`.
        ...Object.fromEntries(
          Object.entries(commitmentMetadata()).map(([key, value]) => [
            `metadata[${key}]`,
            value,
          ]),
        ),
        ...(chargesNow
          ? // Invoice and charge the difference now, and hold the change —
            // items, metadata and the cancel clear alike — in
            // `pending_update` until that invoice is paid. `automatic_tax` is
            // refused alongside `pending_if_incomplete`, so it goes in a
            // call of its own below.
            immediateChargeParams(subscription)
          : {
              proration_behavior: 'create_prorations',
              // Stripe Tax (AGL-1537): checkout has created subscriptions with
              // automatic tax since AGL-1133, but a subscription created
              // BEFORE that keeps billing untaxed forever unless an update
              // turns it on — and this route is where existing subscriptions
              // get updated. On a subscription that already has it, this is a
              // no-op.
              'automatic_tax[enabled]': 'true',
            }),
        'metadata[plan]': targetPlan,
        'metadata[orgId]': orgId,
        // AGL-118, as at checkout: the uid and the act it authorized, so the
        // webhook can attribute the plan change this call causes and nothing
        // else.
        'metadata[actorUid]': decoded.uid,
        'metadata[actorEmail]': decoded.email ?? '',
        'metadata[actorAction]': 'switch',
      })
      itemChanges.forEach((change, index) => {
        for (const [key, value] of change) {
          params.set(`items[${index}][${key}]`, value)
        }
      })
      // The offer's code (AGL-4160) REPLACES the subscription's discounts:
      // `discounts` is an absolute list. On a charged upgrade it rides the
      // pending update with the items, so the discount changes only when the
      // plan does — once the invoice is paid.
      if (promo.id) params.set('discounts[0][promotion_code]', promo.id)
      // The invoice the charge raised, on the same call that raises it.
      if (chargesNow) params.set('expand[]', 'latest_invoice.payment_intent')
      let updated: any
      try {
        if (chargesNow) {
          await ensureAutomaticTax(
            (method, path, body) => stripeRequest(secretKey, method, path, body),
            subscription,
          )
        }
        updated = await stripeRequest(
          secretKey,
          'POST',
          `subscriptions/${subscription.id}`,
          params,
        )
      } catch (error) {
        // The schedule was already released above (AGL-2151).
        if (releasedSchedule) {
          await clearPendingDowngradeMirror(org.ref.id, subscription.status)
        }
        throw error
      }
      const charge = chargesNow ? readImmediateCharge(updated) : null
      if (charge && !charge.applied) {
        // NOTHING IS GRANTED. The charge was declined or is waiting on the
        // customer's bank, so Stripe is holding the switch and the
        // subscription is still on the plan that was paid for — which is
        // exactly what the org doc keeps saying. `plan` is not written here,
        // and the webhook cannot write it either: the live subscription's
        // items and `metadata.plan` are unchanged until the invoice is paid.
        //
        // Only the released schedule is mirrored, because that release DID
        // happen and a mirror still naming it would be a phantom (AGL-2151).
        if (releasedSchedule) {
          await writeOrgBilling(org.ref.id, {
            subscription: {
              status: updated?.status ?? subscription.status,
              pendingDowngrade: null,
            },
          } as never)
        }
        console.warn('[billing/subscription] upgrade held until its invoice is paid', {
          orgId,
          subscriptionId: subscription.id,
          currentPlan,
          targetPlan,
          requiresAction: charge.requiresAction,
          declined: charge.declined,
        })
        return Response.json({
          ok: false,
          plan: currentPlan,
          pendingPlan: targetPlan,
          ...promotionTerms,
          ...pendingChargeResponse(charge),
          droppedAddons: dropped,
          clampedAddons: clamped,
          unrecognizedItems,
        }, { status: 200 })
      }
      // Mirror immediately; the webhook confirms on the next event. `plan`
      // stays on the org doc (feature gating reads it); the commercial keys go
      // to the manager-gated billing doc (AGL-1028). Reached on a charged
      // upgrade only once Stripe has applied it, which it does only once paid.
      await org.ref.set({ plan: targetPlan }, { merge: true })
      await writeOrgBilling(org.ref.id, {
        seatAddons: addonQuantitiesFromItems(updated?.items?.data ?? []),
        subscription: {
          status: updated.status ?? subscription.status,
          priceId: targetPrice,
          interval: targetInterval,
          billingTerm: targetTerm,
          // Left the commitment: the mirror says so now. Entered one: the
          // webhook mirrors it from the subscription's own metadata.
          ...(targetTerm !== 'yearMonthly' ? { commitment: null } : {}),
          ...(clearedPendingCancel ? { cancelAtPeriodEnd: false, cancelAt: null } : {}),
          ...(releasedSchedule ? { pendingDowngrade: null } : {}),
        },
      } as never)
      return Response.json({
        ok: true,
        plan: targetPlan,
        ...promotionTerms,
        ...(charge
          ? {
              chargedNowCents: charge.amountDueCents,
              chargeCurrency: charge.currency,
            }
          : {}),
        droppedAddons: dropped,
        clampedAddons: clamped,
        unrecognizedItems,
        clearedPendingCancel,
      }, { status: 200 })
    }

    if (atPeriodEnd) {
      // A downgrade has no proration preview to fetch: nothing is due today,
      // and quoting Stripe's upcoming invoice here would show the credit an
      // INSTANT switch would have issued — the exact number this flow exists
      // not to offer.
      return Response.json({
        amountDueCents: 0,
        // Nothing prorates on a scheduled downgrade: phase 0 restates what
        // the customer already bought and phase 1 opens a clean period, so
        // the cost of the change is zero on both readings of the word.
        prorationCents: 0,
        chargesNow: false,
        chargedNowCents: 0,
        currency: subscription.currency ?? 'usd',
        periodEnd: periodEndIso,
        droppedAddons: dropped,
        clampedAddons: clamped,
        unrecognizedItems,
        // `downgrade` is the move to a smaller plan; `atPeriodEnd` is every
        // change that waits for the period end, which also covers a paid
        // year moving to the yearly plan paid monthly on the same plan.
        downgrade,
        atPeriodEnd: true,
        ...(enteringCommitmentEndsAt ? { commitmentEndsAt: enteringCommitmentEndsAt } : {}),
      }, { status: 200 })
    }

    const { preview, prorationLines, prorationCents } = await priceChange()
    // The same test the switch applies: a positive proration is charged the
    // moment the customer confirms, and the confirm has to say so, with the
    // amount (AGL-3358). `amount_due` of the `always_invoice` preview is that
    // invoice — the proration plus its tax, less any account credit.
    const chargesNow = prorationCents > 0
    // The TAX ON THE CHANGE, and only on the change.
    //
    // `automatic_tax` was already enabled on this preview, so Stripe computed
    // the tax — the response simply never carried it, and the confirm dialog
    // quoted a bare proration as though a mid-cycle switch were untaxed. A
    // charge quoted without its tax is an incomplete number presented as
    // final, which is the same failure the plan quote was fixed for.
    //
    // Summed from the PRORATION LINES' own `tax_amounts`, never from the
    // invoice's `tax`: on a switch that changes the billing interval the
    // invoice also carries the next period's recurring charge, and adding its
    // tax to a proration would overstate the change by a period's tax.
    const prorationTaxCents = prorationLines.reduce(
      (sum: number, line: any) =>
        sum +
        (line?.tax_amounts ?? []).reduce(
          (lineSum: number, tax: any) => lineSum + Number(tax?.amount ?? 0),
          0,
        ),
      0,
    )
    return Response.json({
      // The term a change into the yearly plan paid monthly would start
      // (AGL-4286), so the confirm can name its last day.
      ...(enteringCommitmentEndsAt ? { commitmentEndsAt: enteringCommitmentEndsAt } : {}),
      amountDueCents: preview?.amount_due ?? 0,
      prorationCents,
      prorationTaxCents,
      chargesNow,
      chargedNowCents: chargesNow ? Number(preview?.amount_due ?? 0) : 0,
      // Whether Stripe finished computing it. `requires_location_inputs`
      // yields a tax of 0 that is indistinguishable from a real zero unless
      // the status travels with it.
      taxComplete: preview?.automatic_tax?.status === 'complete',
      // Stripe's own verdict for the change's tax, so a zero can be explained
      // rather than presented bare.
      taxReason:
        prorationLines
          .flatMap((line: any) => line?.tax_amounts ?? [])
          .find((tax: any) => tax?.taxability_reason)?.taxability_reason ??
        null,
      currency: preview?.currency ?? 'usd',
      // The renewal a credit lands on. Read off the subscription rather than
      // the preview: an `always_invoice` preview is the invoice raised now,
      // and its own period says nothing about when the next one is.
      periodEnd:
        periodEndIso ??
        (preview?.period_end
          ? new Date(preview.period_end * 1000).toISOString()
          : null),
      droppedAddons: dropped,
      clampedAddons: clamped,
      unrecognizedItems,
      ...promotionTerms,
    }, { status: 200 })
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error(error)
    return Response.json({ error: 'Subscription operation failed' }, { status: 502 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
