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
  checkDiscountMargin,
  isLiveSubscriptionStatus,
  isOrgWideMember,
  pluginRequestFromWeb,
} from '@aglyn/aglyn/server'
import { latestMeasuredCogsUsd } from '../../_lib/org-cogs'
import {
  emailUnverifiedResponse,
  firebaseAdmin,
  isImpersonationSession,
  memberHasOrgPermission,
  readOrgBilling,
  resolveOrgMembership,
} from '@aglyn/tenant-data-admin'
import {
  assertBoundedWinbackCoupon,
  CHURN_SURVEY_DETAIL_COLLECTION,
  CHURN_SURVEY_DETAIL_MAX_LENGTH,
  CHURN_SURVEY_REASONS,
  churnSurveyDetailExpiry,
  downsellTargetPlan,
  RETENTION_COLLECTION,
  RETENTION_KINDS,
  RETENTION_SURFACES,
  WINBACK_DURATION_MONTHS,
  WINBACK_PERCENT_OFF,
} from '../../_lib/retention'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'
import { orgDiscountFullUse } from '@aglyn/aglyn/app-utils/full-use-cost'
import { mirroredCommitmentTermEndMs } from '@aglyn/aglyn/app-utils/billing-term'
import { committedTermEndMs } from '../../../../utils/server/subscription-commitment'

// lockdown-423: exempt — the retention funnel is part of the LEAVE path
// (survey → downsell → winback → cancel); a billing lockdown must not trap
// an org in a subscription, the same posture as /api/billing/subscription.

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
 * Whether a Stripe subscription already carries a discount (AGL-2117).
 *
 * Both shapes are checked because both are real: `discounts` is the current
 * list-valued field, and `discount` is the singular legacy one that older API
 * versions still return. Reading only the modern name would answer "no
 * discount" for exactly the long-lived subscriptions most likely to hold a
 * promo — the ones this guard exists to protect.
 *
 * A `discounts` array that exists but is empty is not a discount; a live
 * subscription reports `discounts: []` routinely.
 */
function hasExistingDiscount(subscription: any): boolean {
  const list = subscription?.discounts
  if (Array.isArray(list) && list.some((entry: unknown) => Boolean(entry))) {
    return true
  }
  return Boolean(subscription?.discount)
}

/**
 * Cancellation/deletion funnel storage + winback minting (AGL-1863, under
 * AGL-1859 — the twice-given retention directive). billing.manage-gated,
 * POST only:
 *
 * - `survey`  → stores one why-are-you-leaving answer in
 *   `orgs/{orgId}/retention` (Admin-SDK-only — the orgs rules block matches
 *   subcollections by name, so this one is default-deny for every client)
 *   and returns its id as the `funnelId` the cancel/delete endpoints accept.
 * - `winback` → mints THE bounded winback coupon (50% off, 2 months — never
 *   client-chosen, never forever; `assertBoundedWinbackCoupon` throws before
 *   any Stripe call otherwise) and applies it to the org's live
 *   subscription. Once per org, ever: the `retention/winback` doc is
 *   `create()`d as a reservation, so a second mint loses the race at the
 *   database rather than at a code check.
 */
async function handler(request: Request): Promise<Response> {
  const { method, body, headers: rawHeaders } = await pluginRequestFromWeb(request)
  const headers = rawHeaders as Partial<Record<string, string>>
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const authorization = headers.authorization ?? ''
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : undefined
  if (!idToken) return Response.json({ error: 'Unauthenticated' }, { status: 401 })
  const orgId = String(body?.orgId ?? '')
  const action = String(body?.action ?? '')
  if (!orgId || !['survey', 'winback'].includes(action)) {
    return Response.json({ error: 'Bad request' }, { status: 400 })
  }

  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (!decoded.email_verified && !isImpersonationSession(decoded)) {
      return emailUnverifiedResponse()
    }
    const isStaff = decoded['staff'] === true
    const actor = await resolveOrgMembership(decoded.uid, orgId)
    /*
     * ORG-WIDE, and then the permission.
     *
     * A permission answers WHAT KIND OF ACTION, never WHICH RESOURCES, and a
     * site collaborator is an `orgs/{id}/members` document like any other — a
     * custom role or a per-member override can carry `billing.manage` on a
     * host-scoped document, which a bare permission check admits. Cancelling
     * or discounting the ORGANIZATION's subscription is not something a
     * collaborator on one of its sites has a claim on. Same guard as
     * `email-ceiling` and `usage-budget`, for the same reason.
     */
    if (
      !isStaff &&
      (!isOrgWideMember(actor?.member) ||
        !(await memberHasOrgPermission(orgId, actor?.member, 'billing.manage')))
    ) {
      return Response.json({ error: 'billing.manage required' }, { status: 403 })
    }
    const firestore = firebaseAdmin.app().firestore()
    const orgRef = firestore.collection('orgs').doc(orgId)
    const orgSnapshot = await orgRef.get()
    if (!orgSnapshot.exists) {
      return Response.json({ error: 'Unknown organization' }, { status: 404 })
    }
    const retention = orgRef.collection(RETENTION_COLLECTION)

    if (action === 'survey') {
      const surface = String(body?.surface ?? '')
      const reason = String(body?.reason ?? '')
      if (!(RETENTION_SURFACES as readonly string[]).includes(surface)) {
        return Response.json({ error: 'Unknown surface' }, { status: 400 })
      }
      if (!(CHURN_SURVEY_REASONS as readonly string[]).includes(reason)) {
        return Response.json({ error: 'Unknown reason' }, { status: 400 })
      }
      // Bounded free text; absent stays absent (never a hole of `undefined`,
      // which Firestore rejects).
      const rawDetail = typeof body?.detail === 'string' ? body.detail.trim() : ''
      const detail = rawDetail.slice(0, CHURN_SURVEY_DETAIL_MAX_LENGTH)
      const plan = (orgSnapshot.get('plan') as string | undefined) ?? null
      const surveyRef = retention.doc()
      await surveyRef.create({
        kind: RETENTION_KINDS.survey,
        surface,
        reason,
        plan,
        uid: decoded.uid,
        createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
      })
      // The free text lives in its own document so it can expire without
      // taking the reason breakdown with it (AGL-1978). Written SECOND and
      // not batched deliberately: if this write fails the survey still
      // stands and the funnel keeps its number, which is the correct
      // direction to fail in. A batch would trade that for atomicity nobody
      // needs — the two are joined by id, and a detail with no survey is the
      // combination that would actually be wrong.
      if (detail) {
        await orgRef
          .collection(CHURN_SURVEY_DETAIL_COLLECTION)
          .doc(surveyRef.id)
          .create({
            detail,
            createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
            expiresAt: churnSurveyDetailExpiry(),
          })
      }
      // The next two steps' TERMS ride the survey response rather than being
      // decided in the browser. The dialog renders what it is told: which tier
      // to offer, what the discount is, and whether the org still has its one
      // winback. A client that computed any of these would eventually offer a
      // tier the server refuses, or a discount the guard will not mint.
      const winbackUsed = (await retention.doc('winback').get()).exists
      // Inside a 12-month commitment a cancel ends nothing early, so there
      // is nothing to win back and no discount is offered (AGL-4286).
      const committedInTerm =
        mirroredCommitmentTermEndMs((await readOrgBilling(orgId)).subscription, Date.now()) !== null
      return Response.json(
        {
          ok: true,
          funnelId: surveyRef.id,
          downsellPlan: downsellTargetPlan(plan),
          winbackAvailable: !winbackUsed && !committedInTerm,
          winbackPercentOff: WINBACK_PERCENT_OFF,
          winbackDurationMonths: WINBACK_DURATION_MONTHS,
        },
        { status: 200 },
      )
    }

    // --- winback -----------------------------------------------------------
    const secretKey = process.env.STRIPE_SECRET_KEY
    if (!secretKey) {
      return Response.json({ error: 'Billing is not configured' }, { status: 501 })
    }
    const billing = await readOrgBilling(orgId)
    const customerId = billing.stripeCustomerId
    if (!customerId) {
      return Response.json({ error: 'No billing account yet' }, { status: 409 })
    }
    const subscriptions = await stripeRequest(
      secretKey,
      'GET',
      `subscriptions?customer=${encodeURIComponent(String(customerId))}&status=all&limit=5`,
    )
    const subscription = (subscriptions?.data ?? []).find((entry: any) =>
      isLiveSubscriptionStatus(entry?.status),
    )
    if (!subscription) {
      return Response.json({ error: 'No active subscription' }, { status: 409 })
    }
    // A subscription that already carries a discount is refused rather than
    // overwritten (AGL-2117). The apply below sets `discounts[0][coupon]`, and
    // Stripe's `discounts` parameter SETS the list — it does not append. On a
    // customer who checked out with a promotion code (checkout sends
    // `allow_promotion_codes`) that write silently deletes the promo they
    // were promised: they take 50% for two months, lose whatever months
    // remained, and land on full list price at month three — a price rise
    // nobody agreed to, delivered by the flow whose whole job is retention.
    //
    // Refused, not stacked. Stacking the winback on top of an existing large
    // discount walks toward the free account `assertBoundedWinbackCoupon`
    // exists to make impossible, and a retained org still has to cover its
    // costs. Checked BEFORE the reservation below so the org keeps its one
    // shot without needing the reservation released.
    // No winback inside a 12-month commitment (AGL-4286): the plan runs to
    // the end of the term whatever the customer answers, so the discount
    // would buy nothing. Checked on the Stripe subscription itself, so a
    // direct POST gets the same answer the funnel's survey step gave.
    if (committedTermEndMs(subscription) !== null) {
      return Response.json(
        {
          error:
            'This plan is a 12-month commitment, so the offer is not available on it.',
          code: 'commitment_in_term',
        },
        { status: 409 },
      )
    }
    if (hasExistingDiscount(subscription)) {
      return Response.json(
        {
          error:
            'This subscription already has a discount applied — the winback ' +
            'offer would replace it. Contact support to change the discount.',
        },
        { status: 409 },
      )
    }

    // THE MARGIN GUARDRAIL, which this path did not have (AGL-2118).
    //
    // Every OTHER way a discount reaches a live subscription runs
    // `checkDiscountMargin` against the org that will bear it —
    // `api/admin/org-discount` blocks on a `block` rating unless staff pass
    // `confirmBelowFloor`. This route mints a real Stripe coupon and applies
    // it to a real subscription with nobody in the loop at all, and it was the
    // ONLY such path: `assertBoundedWinbackCoupon` checks the SHAPE of two
    // module constants and cannot fail on today's values, so it proved nothing
    // about whether the resulting subscription still covers what the org costs
    // to serve.
    //
    // Rated against the org's MEASURED cost, exactly as the staff route does,
    // because the flat per-site estimate is the wrong input for the org shape
    // that reaches a cancel dialog: heavy usage is a common reason to leave.
    //
    // NO OVERRIDE PARAMETER. `confirmBelowFloor` exists on the staff route
    // because a human with a name is choosing to go underwater for a reason
    // they record. There is no equivalent here — a customer clicking "keep my
    // discount" is not an approval — so a `block` verdict simply refuses the
    // offer and the funnel falls back to the downsell, which is the cheaper
    // plan and therefore the honest thing to sell someone whose usage will not
    // support a discounted one.
    //
    // SHAPE FIRST, then economics (AGL-2118). `assertBoundedWinbackCoupon`
    // used to run only inside the mint block, after the one-shot reservation
    // was taken and with a delete-on-throw to give it back. Hoisted here it
    // refuses before anything is written at all, and it keeps its place ahead
    // of the margin verdict so an unbounded-constants edit still surfaces as
    // the loud 502 its own guard asserts rather than as a quiet 409 about
    // margin. It stays in the mint block too — it is pure, and the mint site
    // is where the promise is written down.
    assertBoundedWinbackCoupon({
      percentOff: WINBACK_PERCENT_OFF,
      duration: 'repeating',
      durationInMonths: WINBACK_DURATION_MONTHS,
    })

    // The subscription STATUS and INTERVAL come from the Stripe object fetched
    // above, not from the org doc's mirror, and that is what keeps the check
    // from being inert. `checkDiscountMargin` prices through
    // `orgListPriceMonthlyUsd`, which returns **0** for an org whose
    // `subscription.status` is missing or dead — and 0 gross rates every
    // discount `ok`. The webhook mirror can lag or have been missed entirely
    // (AGL-1763 records orphaned subscriptions for exactly that reason), so a
    // guardrail reading the mirror alone would pass hardest on the orgs whose
    // records are worst. Stripe just told us this subscription is live; use
    // that. The interval decides which of the two base prices is list.
    const stripeInterval = ((subscription?.items?.data ?? []) as any[]).find(
      (item) => item?.price?.recurring?.interval,
    )?.price?.recurring?.interval
    const orgForMargin = {
      ...(orgSnapshot.data() ?? {}),
      subscription: {
        ...((orgSnapshot.get('subscription') as Record<string, unknown>) ?? {}),
        status: String(subscription?.status ?? ''),
        ...(stripeInterval ? { interval: String(stripeInterval) } : {}),
      },
    }
    const measuredCogsUsd = await latestMeasuredCogsUsd(orgId)
    const marginRating = checkDiscountMargin(
      orgForMargin as never,
      { percentOff: WINBACK_PERCENT_OFF },
      { measuredCogsUsd },
    )
    if (marginRating.rating === 'block') {
      return Response.json(
        {
          error:
            'This workspace costs more to run than a discounted subscription ' +
            'would cover, so the winback offer is not available. Switching to ' +
            'a smaller plan is the better fit.',
          code: 'margin_floor',
          /*
           * THE VERDICT, NOT THE WORKING.
           *
           * `DiscountMarginResult` carries `infraCogsUsd` — what this org
           * costs US, with its Assist provider spend folded in by
           * `latestMeasuredCogsUsd` — plus `marginPct` and `floorPct`, which
           * are our margin and the floor we underwrite to. This response goes
           * to the customer, so the whole object would publish all three
           * inside the very message telling them they are unprofitable.
           *
           * The customer needs to know the offer is refused, which is the
           * `code` and the message. Staff need the arithmetic, and have it on
           * `/admin/margin-utilization` and the org detail page.
           */
          rating: marginRating.rating,
        },
        { status: 409 },
      )
    }

    // The full-use verdict, for staff reporting (AGL-3473): the org using
    // every band it bought, on the months the winback discounts, on the same
    // Stripe-truth subscription the guardrail read. Recorded on the applied
    // winback, never enforced and never in the customer's response — and
    // worked out before anything is minted, so a fault in it cannot strand
    // an applied coupon behind a released reservation.
    let fullUse: Record<string, unknown> | null = null
    try {
      const assessed = orgDiscountFullUse(
        {
          ...orgForMargin,
          ...billing,
          subscription: {
            ...((billing.subscription ?? {}) as Record<string, unknown>),
            ...orgForMargin.subscription,
          },
        } as never,
        { percentOff: WINBACK_PERCENT_OFF },
        { duration: 'repeating', durationInMonths: WINBACK_DURATION_MONTHS },
      )
      fullUse = {
        fullUseOk: assessed.ok,
        fullUseCoverage: Math.round(assessed.coverage * 1000) / 1000,
        fullUseFirstYearCoverage: Math.round(assessed.firstYearCoverage * 1000) / 1000,
      }
    } catch (error) {
      console.error('[billing/retention] full-use verdict unavailable', error)
    }

    const funnelId = typeof body?.funnelId === 'string' ? body.funnelId : null
    // One winback per org, EVER — reserved by `create()` on a fixed doc id,
    // which is atomic at the database: two racing requests cannot both win,
    // and an org cannot re-run the funnel every other month for a permanent
    // half-price subscription (that would be the forever coupon with extra
    // steps).
    const winbackRef = retention.doc('winback')
    try {
      await winbackRef.create({
        kind: RETENTION_KINDS.winbackReserved,
        uid: decoded.uid,
        ...(funnelId ? { funnelId } : {}),
        createdAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
      })
    } catch {
      return Response.json(
        { error: 'The winback offer has already been used for this organization' },
        { status: 409 },
      )
    }

    try {
      // The guard runs BEFORE any Stripe call, on the exact shape about to be
      // minted. Constants, not request fields — but the assert stays in the
      // live path so a future edit that unbounds the constants fails every
      // request loudly instead of minting quietly.
      assertBoundedWinbackCoupon({
        percentOff: WINBACK_PERCENT_OFF,
        duration: 'repeating',
        durationInMonths: WINBACK_DURATION_MONTHS,
      })
      const coupon = await stripeRequest(
        secretKey,
        'POST',
        'coupons',
        new URLSearchParams({
          percent_off: String(WINBACK_PERCENT_OFF),
          duration: 'repeating',
          duration_in_months: String(WINBACK_DURATION_MONTHS),
          name: `Winback ${WINBACK_PERCENT_OFF}% × ${WINBACK_DURATION_MONTHS}mo`,
          'metadata[orgId]': orgId,
          'metadata[source]': 'retention_funnel',
          ...(funnelId ? { 'metadata[funnelId]': funnelId } : {}),
          // Single-use even if it leaks: it is applied server-side below,
          // never handed to the customer as a code.
          max_redemptions: '1',
        }),
      )
      await stripeRequest(
        secretKey,
        'POST',
        `subscriptions/${subscription.id}`,
        new URLSearchParams({ 'discounts[0][coupon]': String(coupon.id) }),
      )
      await winbackRef.set(
        {
          kind: RETENTION_KINDS.winbackApplied,
          couponId: String(coupon.id),
          percentOff: WINBACK_PERCENT_OFF,
          durationMonths: WINBACK_DURATION_MONTHS,
          ...(fullUse ?? {}),
          appliedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true },
      )
      return Response.json({
        ok: true,
        percentOff: WINBACK_PERCENT_OFF,
        durationMonths: WINBACK_DURATION_MONTHS,
      }, { status: 200 })
    } catch (error) {
      // The reservation must not survive a failed mint/apply — the offer was
      // never delivered, so the org keeps its one shot.
      await winbackRef.delete().catch(() => undefined)
      throw error
    }
  } catch (error) {
    // A refused credential is a 401, not a fault of ours (AGL-1993). Null
    // for anything else, so a real failure keeps the answer below.
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error(error)
    return Response.json({ error: 'Retention operation failed' }, { status: 502 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
