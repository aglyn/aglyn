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

// `after()`, never a bare `void promise` (AGL-2346). AGL-1133 measured on
// production that fire-and-forget work scheduled in a route handler simply does
// not run: the serverless function can be frozen the moment the response is
// sent. Every GA4 beacon below is revenue reporting, so a silent drop is a
// wrong number rather than a missing nicety.
import { after } from 'next/server'

// DID THIS DELIVERY DO ANYTHING? (AGL-1954) Every other signal on this route
// describes the REQUEST — the 200, Stripe's `delivery_success`, the
// idempotency claim — and all three read green for a handler that answers 200
// and drops the work. The ledger records what actually COMMITTED, and the
// classifier separates "moved nothing" from "correctly moved nothing".
import {
  isBlankAddress,
  normalizeAddress,
  buildRoute,
  classifyDeliveryLag,
  classifyWebhookDelivery,
  createWebhookEffectLedger,
  NOTIFICATION_TYPE_LABELS,
  observeWrites,
  formatOperatorAlertAmount,
  Route,
  runBillingWebhookHandlers,
} from '@aglyn/aglyn/server'
// By its own module, not the server barrel the route specs stub with a
// partial object (AGL-4245).
import {
  normalizeStoredPlan,
  storedPlanLabel,
} from '@aglyn/aglyn/app-utils/plan-entitlements'
import {
  findOrgIdByStripeCustomer,
  firebaseAdmin,
  logOrgActivity,
  sendGa4Purchase,
  sendGa4Refund,
  sendGa4SubscriptionCancelled,
  notifyOrgAdmins,
  notifyRiskEvent,
  notifyStaff,
  raiseOperatorAlert,
  settleSubscriptionStart,
  updateExisting,
  writeOrgBilling,
} from '@aglyn/tenant-data-admin'
import { isPluginSale } from '@aglyn/aglyn/app-utils/plugin-sale'
import { addCreditCardFeeToRenewal, settleRenewalCardFee } from '@aglyn/tenant-data-admin/server/credit-card-fee'
import { isLiveSubscriptionStatus } from '@aglyn/aglyn/app-utils/org-billing-doc'
import { runPluginEventHandlers } from '@aglyn/aglyn/server'
// The branch decision, kept in its own module so it can be exercised without
// a signed payload, an idempotency claim and a Firestore double standing
// between a test and the question it is asking (AGL-118).
import { subscriptionActivityEntry } from './subscription-activity'
import {
  billingNoticeWorkspace,
  dunningCancellationNotice,
  invoiceNotice,
  invoiceNoticeLink,
} from './customer-billing-notices'
import { revalidateOrgHosts } from '../../../../utils/server/tenant-revalidate'
import {
  INTERNAL_TRAFFIC_PARAM,
  INTERNAL_TRAFFIC_VALUE,
} from '../../../../utils/internal-traffic'
import { serverPluginLoader } from '../../../../utils/server-plugin-loader'
import { stripeCustomerIdentityParams } from '../../../../utils/stripe-customer-identity'
import {
  addonQuantitiesFromItems,
  findPlanItem,
  planFromPriceId,
} from '@aglyn/tenant-data-admin/server/billing-addons'
import { billingTermFromPriceId } from '@aglyn/tenant-data-admin/server/billing-addons'
import {
  COMMITMENT_DEFAULT_REASONS,
  cancelMirror,
  commitmentMirror,
  committedTermEndMs,
  subscriptionCommitment,
} from '../../../../utils/server/subscription-commitment'
import { commitmentPaymentsLeft } from '@aglyn/aglyn/app-utils/billing-term'
import {
  backfillMeteredItem,
  meteredBackfillDecision,
} from '../../../../utils/server/metered-backfill'
import {
  endContractUsageSubscription,
  ensureContractUsageSubscription,
} from '../../../../utils/server/contract-billing'
import { refreshScheduleTargetPhase } from '../../../../utils/server/billing-schedule'
import {
  heldUpdateApplied,
  stripeCallWithKey,
} from '../../../../utils/server/immediate-charge'
import {
  invoiceClosedBeforeFirstPayment,
  platformInvoiceRevenue,
} from '../../../../utils/server/platform-revenue'
import {
  defaultPaymentMethodChange,
  describeStripePaymentMethod,
  moveSubscriptionsOntoDefault,
} from '../../_lib/stripe-payment-method'
// The annual-mix metric's only input (AGL-1640) — three-state on purpose, and
// specced per branch, because a wrong `billing_interval` is indistinguishable
// from a right one in every report that reads it.
import {
  billingIntervalFromInvoice,
  selectSubscriptionLine,
} from '../../../../utils/server/billing-interval'
// Signature verification lives in `utils/server/stripe-signature` so it can be
// driven directly by spec — it is the security boundary this whole route sits
// behind, and it must handle the MULTIPLE `v1` signatures a secret roll sends
// (AGL-1552).
import { verifyStripeSignature } from '../../../../utils/server/stripe-signature'
// The ENVIRONMENT gate (AGL-2040). Signature verification proves an event came
// from Stripe; it says nothing about WHICH Stripe. Both destinations point
// here on purpose (AGL-547), so this route must ask separately.
import {
  deploymentLivemode,
  eventLivemode,
  livemodeDecision,
} from '../../../../utils/server/stripe-livemode'
import { addAdminAudit } from '@aglyn/tenant-data-admin/server/admin-audit-write'
import { recordSiteCareProjectPayment } from '@aglyn/tenant-data-admin/server/site-care-projects'
import { recordBuildFeePayment } from '@aglyn/tenant-data-admin/server/build-fees'
import {
  BUILD_FEE_METADATA,
  parseBuildFeeSourceKey,
} from '@aglyn/aglyn/app-utils/build-fee'
// The leaf, not the barrel: the webhook's specs substitute the barrel, and
// the row a fraud signal files must be the real one under them (AGL-3356).
import {
  type PaymentFraudCardChecks,
  type PaymentFraudSignal,
  type PaymentFraudSignalKind,
  readStripeChargeForSignal,
  recordPaymentFraudSignal,
  recordSellerFraudSignal,
} from '@aglyn/tenant-data-admin/server/payment-fraud-signal'
// The automatic payment-fraud hold (AGL-3767): its state is the lib's, its
// locks the console's.
import {
  chargeEvidence,
  chargeFraudTrigger,
  isPaymentFraudHeld,
  recordWorkspaceChargeFailure,
} from '@aglyn/tenant-data-admin/server/payment-fraud-hold'
import {
  placePaymentFraudHold,
  workspaceFraudSignalResponder,
} from '../../../../utils/server/payment-fraud-hold'
// What a mirrored coupon reaches (AGL-4161): a base price, or the whole bill.
import type { OrgPlan } from '@aglyn/aglyn/foundation'
import { COUPON_PLAN_CHOICES } from '../../../../utils/coupon-list-query'
import {
  couponLimitedProducts,
  plansForProducts,
  readPlanProducts,
} from '../../../../utils/server/coupon-plan-products'

// lockdown-423: exempt — Stripe server callback, no user caller — and the very path a lapsed
// org PAYS through; a 423 here would block the recovery it needs.



/**
 * `planFromPriceId` (AGL-68 — the fallback for subscriptions whose metadata
 * lacks `plan`, e.g. ones edited in the Stripe dashboard) used to be a
 * second copy of the price→plan map right here, with its own hand-written
 * plan list. It now comes from `utils/server/billing-addons`, which is the
 * one place the `STRIPE_PRICE_*` env names are spelled out (AGL-1340), so a
 * new tier cannot be added to one list and forgotten in the other.
 */

/**
 * The coupon riding a subscription, from either the legacy single `discount`
 * or the newer `discounts[]` array (AGL-1105). Returns the coupon object and
 * the promotion-code id, or null when the subscription carries no discount —
 * which is also how a removed coupon converges (the mirror is cleared).
 */
function subscriptionCoupon(object: any): {
  coupon: any
  promotionCodeId: string | null
} | null {
  const discount =
    object?.discount ??
    (Array.isArray(object?.discounts)
      ? object.discounts.find(
          (entry: any) => entry && typeof entry === 'object' && entry.coupon,
        )
      : null)
  const coupon = discount?.coupon
  if (!coupon || typeof coupon !== 'object' || !coupon.id) return null
  const promo = discount?.promotion_code
  return {
    coupon,
    promotionCodeId:
      typeof promo === 'string' ? promo : (promo?.id ?? null),
  }
}

/**
 * What a subscription's coupon reaches, for the `org.discount` mirror
 * (AGL-4161): the base price of these plans (`basePriceOnly`), or the whole
 * bill. Staff net MRR reads it, so a base-price coupon is taken off the base
 * plan line and the add-ons count in full.
 *
 * Stripe answers `applies_to` only when it is EXPANDED, and an event never
 * expands anything, so the coupon is read back once with it — and not again
 * while the mirror already holds the answer for the same coupon. Null when
 * it cannot be told (no Stripe key here, or Stripe did not answer): the caller
 * then leaves the mirror as it was for the same coupon, and as a
 * whole-subscription discount, the reading every older mirror has, for a new
 * one.
 */
async function mirroredCouponReach(
  coupon: any,
  existing: any,
): Promise<{ basePriceOnly: boolean; appliesToPlans?: OrgPlan[] } | null> {
  if (existing?.couponId === coupon?.id && typeof existing?.basePriceOnly === 'boolean') {
    return {
      basePriceOnly: existing.basePriceOnly,
      ...(Array.isArray(existing.appliesToPlans) ? { appliesToPlans: existing.appliesToPlans } : {}),
    }
  }
  const secretKey = process.env.STRIPE_SECRET_KEY
  let products = couponLimitedProducts(coupon)
  if (!products && !(coupon && 'applies_to' in coupon)) {
    if (!secretKey) return null
    try {
      const response = await fetch(
        `https://api.stripe.com/v1/coupons/${encodeURIComponent(String(coupon.id))}?expand[]=applies_to`,
        { headers: { Authorization: `Bearer ${secretKey}` } },
      )
      if (!response.ok) return null
      products = couponLimitedProducts(await response.json())
    } catch (error) {
      console.warn('[billing/webhook] coupon applies_to unreadable; mirrored as before', error)
      return null
    }
  }
  if (!products) return { basePriceOnly: false }
  if (!secretKey) return { basePriceOnly: true }
  const { products: planProducts, faults } = await readPlanProducts(secretKey, COUPON_PLAN_CHOICES)
  return {
    basePriceOnly: true,
    ...(faults.length
      ? {}
      : { appliesToPlans: plansForProducts(products, planProducts, COUPON_PLAN_CHOICES) }),
  }
}

/**
 * Refuse-and-record (AGL-1763): a subscription whose `metadata.orgId` names no
 * workspace we hold.
 *
 * Refusing is the whole point — the alternative is what this fixed. A merge-set
 * against a missing `orgs/{orgId}` CREATES it, holding a paid `plan` and
 * nothing else: no owner, no members, no slug, invisible to every console list
 * that filters on them, and yet counted by the MRR roll-up and honoured by
 * every feature gate, all of which read `org.plan`.
 *
 * But a silent refusal is the AGL-1760 failure shape in the other direction:
 * the subscription is REAL and billing on Stripe's side, so dropping the event
 * without a trace leaves a customer paying for a workspace that does not
 * exist, with nothing anywhere to reconcile against. So the event is recorded
 * where staff already look — `adminAudit`, the append-only surface the audit
 * page (AGL-203) lists newest-first — with a system actor, the form
 * `reap-plugin-artifacts` and `sso-jit` already write from non-staff paths.
 *
 * The caller still answers 200. This is a PERMANENT condition, not a transient
 * one: the org id is stamped at checkout, which requires an existing org, so a
 * miss means the workspace was erased or the metadata is wrong — and neither
 * heals on a redelivery. A 500 would un-claim the event (AGL-498) and buy
 * several days of identical retries that all end here, then silence.
 *
 * Best-effort, like every other write on this path: the `console.error` is the
 * floor, and a failed audit append must not 500 a billing webhook.
 */
/**
 * A Stripe object's metadata as a plain string map (AGL-3011).
 *
 * Stripe sends metadata as an object of strings, but a hand-built fixture,
 * an older API version or a redelivery of a malformed event can send
 * anything. This narrows whatever arrived to the shape the plugin event
 * declares, dropping what will not narrow rather than handing a plugin a
 * value it would have to re-check.
 */
function invoiceEventMetadata(object: any): Record<string, string> {
  const raw = object?.metadata
  if (!raw || typeof raw !== 'object') return {}
  const metadata: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') metadata[key] = value
    else if (typeof value === 'number' || typeof value === 'boolean') {
      metadata[key] = String(value)
    }
  }
  return metadata
}

/**
 * The TYPE of a customer's default payment method (AGL-3011).
 *
 * `null` means the customer has no default; `undefined` means we could not
 * find out — Stripe is unconfigured, the call failed, or the answer did not
 * parse. The two are different answers and the caller must not collapse
 * them: one is a fact about the workspace, the other is a fact about us.
 *
 * Expanded in the request rather than followed with a second call, because
 * an unexpanded default arrives as a bare id string and
 * `describeStripePaymentMethod` deliberately refuses to read one as a method.
 */
/**
 * The id of another LIVE subscription that this workspace pays on, when the
 * event's own subscription is not live, so its event must not be mirrored.
 * `null` when the event's subscription is live, when there is no such
 * sibling, or when Stripe cannot be read: an unreadable list keeps the
 * mirror exactly as it was before this guard, never stops a real
 * cancellation from landing.
 */
async function supersedingSubscriptionId(
  object: any,
  type: string,
  orgId: string,
): Promise<string | null> {
  const status =
    type === 'customer.subscription.deleted' ? 'canceled' : String(object?.status ?? '')
  if (isLiveSubscriptionStatus(status)) return null
  const customerId =
    typeof object?.customer === 'string' ? object.customer : object?.customer?.id
  const secretKey = process.env.STRIPE_SECRET_KEY
  if (!customerId || !secretKey) return null
  try {
    const response = await fetch(
      `https://api.stripe.com/v1/subscriptions?customer=${encodeURIComponent(customerId)}` +
        '&status=all&limit=100',
      { headers: { Authorization: `Bearer ${secretKey}` } },
    )
    if (!response.ok) return null
    const list: any = await response.json()
    const sibling = (list?.data ?? []).find(
      (sub: any) =>
        sub?.id !== object?.id &&
        String(sub?.metadata?.orgId ?? '') === orgId &&
        isLiveSubscriptionStatus(String(sub?.status ?? '')),
    )
    return sibling ? String(sibling.id) : null
  } catch (error) {
    console.error('[billing/webhook] listing the customer\'s subscriptions failed', customerId, error)
    return null
  }
}

async function readDefaultPaymentMethodType(
  customerId: string,
): Promise<string | null | undefined> {
  const secretKey = process.env.STRIPE_SECRET_KEY
  if (!secretKey) return undefined
  try {
    const response = await fetch(
      `https://api.stripe.com/v1/customers/${encodeURIComponent(customerId)}` +
        '?expand[]=invoice_settings.default_payment_method',
      { headers: { Authorization: `Bearer ${secretKey}` } },
    )
    if (!response.ok) return undefined
    const customer: any = await response.json()
    const raw = customer?.invoice_settings?.default_payment_method
    if (raw === null || raw === undefined) return null
    return describeStripePaymentMethod(raw)?.type ?? null
  } catch (error) {
    console.error(
      '[billing/webhook] reading the default payment method failed',
      customerId,
      error,
    )
    return undefined
  }
}

async function recordOrphanedSubscription(entry: {
  orgId: string
  reason: 'no-such-org' | 'erased-mid-handler'
  eventType: string
  subscriptionId: string | null
  stripeCustomerId: string | null
  plan: string
}): Promise<void> {
  console.error(
    '[billing/webhook] subscription metadata names no workspace',
    entry,
  )
  await addAdminAudit(firebaseAdmin.app().firestore(), {
    actorUid: 'system:stripe-webhook',
    action: 'billing.orphanedSubscription',
    target: `orgs/${entry.orgId}`,
    before: null,
    after: { ...entry },
    at: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
  })
    .catch(() => undefined)
  // The customer is still being charged for a workspace that is gone, and
  // only a person can cancel or refund it (AGL-3377).
  await raiseOperatorAlert('billing.orphanedSubscription', {
    dedupeKey: entry.subscriptionId || `${entry.orgId}:${entry.stripeCustomerId ?? ''}`,
    context: {
      orgId: entry.orgId,
      subscriptionId: entry.subscriptionId,
      customerId: entry.stripeCustomerId,
      plan: entry.plan,
      eventType: entry.eventType,
      reason:
        entry.reason === 'no-such-org'
          ? 'does not exist'
          : 'was erased while the event was being applied',
    },
  })
}

/**
 * The workspace, amount and card checks behind a fraud signal's charge
 * (AGL-3356).
 *
 * A subscription invoice's `platformRevenue` row first — the same ownership
 * test the dispute branch uses, by payment intent and then by charge — and
 * then one READ of the charge from Stripe for the card's own checks, whose
 * customer resolves a charge no row names through the `stripeCustomers`
 * index. Never throws: a signal whose subject cannot be read is still filed,
 * saying so.
 */
async function fraudSignalSubject(
  firestore: FirebaseFirestore.Firestore,
  input: {
    chargeId: string
    paymentIntentId: string
    /**
     * `event.account` when the Connect destination delivered the event
     * (AGL-3360): the seller, if a charge ever lived on its account.
     */
    connectAccount: string | null
  },
): Promise<{
  orgId: string | null
  amountCents: number | null
  currency: string | null
  checks: PaymentFraudCardChecks | null
  /**
   * The connected account the charge paid — a site's own sale (AGL-3360).
   * Null for a charge that paid only the platform.
   */
  sellerAccountId: string | null
}> {
  let orgId: string | null = null
  let amountCents: number | null = null
  try {
    const revenue = firestore.collection('platformRevenue')
    for (const [field, value] of [
      ['paymentIntentId', input.paymentIntentId],
      ['chargeId', input.chargeId],
    ] as const) {
      if (orgId || !value) continue
      const found = (await revenue.where(field, '==', value).limit(1).get())
        .docs[0]
      if (found) {
        orgId = String(found.get('orgId') ?? '') || null
        const gross = Number(found.get('grossCents'))
        amountCents = Number.isFinite(gross) ? gross : null
      }
    }
  } catch {
    // The row lookup is a courtesy; the charge read below can still answer.
  }
  const charge = await readStripeChargeForSignal(input.chargeId, {
    secretKey: process.env.STRIPE_SECRET_KEY,
  })
  if (!orgId && charge?.customerId) {
    orgId = await findOrgIdByStripeCustomer(charge.customerId).catch(() => null)
  }
  return {
    orgId,
    amountCents: amountCents ?? charge?.amountCents ?? null,
    currency: charge?.currency ?? null,
    checks: charge?.checks ?? null,
    sellerAccountId: charge?.sellerAccountId ?? input.connectAccount ?? null,
  }
}

/**
 * The workspaces owning `hostIds` (AGL-3360), read off the host documents,
 * which carry `orgId` (AGL-233). A courtesy for the seller-pattern row's
 * prose, so it never throws.
 */
async function orgIdsForHosts(
  firestore: FirebaseFirestore.Firestore,
  hostIds: readonly string[],
): Promise<string[]> {
  const orgIds: string[] = []
  for (const hostId of hostIds) {
    try {
      const orgId = String(
        (await firestore.collection('hosts').doc(hostId).get()).get('orgId') ?? '',
      )
      if (orgId && !orgIds.includes(orgId)) orgIds.push(orgId)
    } catch {
      // The row still names the account and the site.
    }
  }
  return orgIds
}

/**
 * Stripe webhook: syncs subscription lifecycle onto the org doc
 * (`orgs/{orgId}.plan/subscription/stripeCustomerId`). The org id travels
 * in the subscription metadata set at checkout (`metadata[orgId]`,
 * AGL-445). Entitlements resolve from the plan at read time
 * (`resolveOrgEntitlements`), so no entitlement fan-out is needed here.
 */
async function handler(request: Request): Promise<Response> {
  // Stripe signs the RAW body: read the exact bytes off the Web request
  // (nothing else may consume the stream first) — no bodyParser config
  // needed on the App Router.
  const method = request.method
  const headers = Object.fromEntries(request.headers) as Partial<
    Record<string, string>
  >
  if (method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 })
  }
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  // Test-mode fallback (AGL-547): the test-mode webhook endpoint signs with
  // its own secret, so deliveries for test-mode tenant checkouts verify
  // against STRIPE_WEBHOOK_SECRET_TEST when the live secret rejects (or is
  // unset). Secrets are never logged.
  const testSecret = process.env.STRIPE_WEBHOOK_SECRET_TEST
  // The CONNECT destination signs with its OWN secret (AGL-2122). Stripe
  // delivers connected-account events (`account.updated` — the input to
  // AGL-1997's Connect-readiness refresh) only to a destination created with
  // `connect: true`, and that destination has a separate signing key. Without
  // this arm, standing the destination up would 400 every one of its
  // deliveries on signature — the exact AGL-1551 shape, behind a green
  // "Active" badge, for the one event stream nothing else can supply.
  const connectSecret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET
  if (!secret && !testSecret && !connectSecret) {
    return Response.json({ error: 'Billing is not configured.' }, { status: 501 })
  }

  const payload = Buffer.from(await request.arrayBuffer())
  const signatureHeader = String(headers['stripe-signature'] ?? '')
  const verified =
    (secret
      ? verifyStripeSignature(payload, signatureHeader, secret)
      : false) ||
    (testSecret
      ? verifyStripeSignature(payload, signatureHeader, testSecret)
      : false) ||
    (connectSecret
      ? verifyStripeSignature(payload, signatureHeader, connectSecret)
      : false)
  if (!verified) {
    // One refused request is noise anyone on the internet can make; several
    // SIGNED ones inside the window are a rolled secret, and every billing
    // event is being dropped while it lasts (AGL-3377). Deduped and
    // thresholded by the registry, so this costs one state write per miss.
    if (signatureHeader) {
      await raiseOperatorAlert('billing.webhookSignatureRejected', {
        dedupeKey: 'signature',
      })
    }
    return Response.json({ error: 'Invalid signature' }, { status: 400 })
  }

  let event: any
  try {
    event = JSON.parse(payload.toString('utf8'))
  } catch {
    return Response.json({ error: 'Invalid payload' }, { status: 400 })
  }
  const type = String(event?.type ?? '')
  const object = event?.data?.object ?? {}

  // THE ENVIRONMENT GATE (AGL-2040), and its position is the point.
  //
  // Here — after JSON.parse, BEFORE the idempotency claim below — so a
  // refused event leaves NO TRACE. Placed after the claim it would still
  // stamp a document, and `stripeEvents` would go on accumulating test-mode
  // rehearsals; placed after dispatch it would not be a gate at all.
  //
  // On 2026-08-18 five test-mode dispute/refund events reached this route and
  // ran the money-reversal dispatch against production Firestore. They moved
  // nothing only because `marketplacePurchases`, `platformRevenue` and the
  // order collections are still empty pre-launch. Both of the joins that
  // matter are payment-intent-keyed, so once those collections fill, a
  // rehearsal carrying a copied payment-intent id would revoke a paid
  // install, reverse a real order, write a false row into the AGL-1811 tax
  // record and send a real merchant a chargeback alert.
  //
  // 200, not 4xx: an event's `livemode` never changes, so a retry would
  // re-reach this same refusal for days and then leave the destination
  // looking broken. `ignored` names the reason for the Stripe dashboard and
  // for the AGL-1906 audit.
  const decision = livemodeDecision({
    deploymentLivemode: deploymentLivemode(process.env),
    eventLivemode: eventLivemode(event),
  })
  if (decision.outcome === 'refuse') {
    // The only trace a refusal leaves, and deliberately not a Firestore
    // write: the collection must stay clean for the guard to mean anything.
    console.warn('[billing/webhook] refusing an event from the other Stripe environment', {
      eventId: String(event?.id ?? ''),
      type,
      eventLivemode: eventLivemode(event),
      deploymentLivemode: deploymentLivemode(process.env),
    })
    return Response.json({ received: true, ignored: decision.reason }, { status: 200 })
  }

  // Idempotency (AGL-498): claim the Stripe event id before running any side
  // effects so a redelivery (or a replayed request) can't re-apply the
  // non-idempotent handlers (inventory / gift-card / coupon decrements).
  // create() is atomic, so a concurrent duplicate loses the race; on failure
  // below we delete the marker so Stripe's retry still re-runs.
  //
  // The collection is environment-scoped (AGL-2040): a test-mode deployment
  // claims into `stripeEventsTest`, so `stripeEvents` stays a pure record of
  // LIVE traffic for anything that scans it rather than joining by id. That
  // is bookkeeping — the gate above is the control.
  const eventId = String(event?.id ?? '')
  const eventRef = eventId
    ? firebaseAdmin
        .app()
        .firestore()
        .collection(decision.claimCollection)
        .doc(eventId)
    : null
  if (eventRef) {
    /*==========================================
     * DID THIS DELIVERY ONLY LAND ON A RETRY? (AGL-2039 / AGL-1948)
     *
     * The last blind spot in the billing alarm, and the one that made
     * AGL-1906's "0.00% error rate" read as a flat contradiction of the
     * Stripe Dashboard's 30%. Neither was wrong: `delivery_success=false` is
     * a TERMINAL-state filter over EVENTS, so an event that 400s three times
     * and then succeeds is a clean `true`; the Dashboard's denominator is
     * delivery ATTEMPTS, and it counted the three. The three were AGL-1551.
     *
     * The attempt history is recoverable from our own side exactly once: the
     * claim below is written by the attempt that actually GOT THROUGH, so the
     * distance from `event.created` to now IS the delivery lag, and a lag of
     * minutes means earlier attempts failed. Decided HERE rather than by the
     * health probe reading `receivedAt` off every claim in the window, because
     * that would turn a `.count()` aggregation on a public unauthenticated
     * endpoint into a document scan. Same trade as `inertAtMs` (AGL-1954):
     * decide once at write time, aggregate a marker field at read time.
     *
     * `retriedAtMs` is a SEPARATE numeric field for the same reason
     * `inertAtMs` is — the `processed` aggregation ranges over `receivedAt`,
     * and a marker sharing that field would inflate the count beside it. A
     * range on one field is served by the automatic single-field index, so
     * this needs no `firebase-firestore.indexes.json` change.
     *
     * `classifyDeliveryLag` answers `unknown` — and stamps NOTHING — for an
     * absent, zero or non-numeric `created`. That is load-bearing:
     * `strictNullChecks` is off, so `event?.created ?? 0` would subtract to a
     * lag of ~1.7 billion seconds and mark every delivery a retry forever.
     *=========================================*/
    const receivedAt = new Date()
    const lag = classifyDeliveryLag({
      eventCreatedSeconds: event?.created,
      receivedAtMs: receivedAt.getTime(),
    })
    if (lag.attempt === 'retried') {
      console.warn(
        '[billing/webhook] a delivery only landed on a RETRY — earlier attempt(s) failed',
        { eventId, type, lagSeconds: Math.round(lag.lagSeconds) },
      )
    }
    try {
      await eventRef.create({
        type,
        receivedAt,
        // Present ONLY on a delivery measured as late, so an ordinary claim
        // stays `{ type, receivedAt }` and the two aggregations cannot
        // contaminate each other.
        ...(lag.attempt === 'retried'
          ? {
              retriedAtMs: receivedAt.getTime(),
              retriedType: type,
              deliveryLagSeconds: Math.round(lag.lagSeconds),
            }
          : {}),
      })
    } catch {
      // A held claim from a PARTIAL failure is not an ordinary duplicate
      // (AGL-2157): it means an earlier delivery of this event ran side
      // effects and then threw, and the claim is being kept on purpose so a
      // redelivery cannot re-apply them. Still a 200 — Stripe must stop
      // retrying an event no automatic retry can make safe — but it says so
      // in the log rather than reading as a routine replay.
      const held = await eventRef
        .get()
        .then((snapshot) => snapshot.get('failedAfterEffects') === true)
        .catch(() => false)
      if (held) {
        console.warn(
          '[billing/webhook] refusing a redelivery of a PARTIALLY APPLIED event',
          { eventId, type },
        )
      }
      return Response.json(
        { received: true, duplicate: true, ...(held ? { held: true } : {}) },
        { status: 200 },
      )
    }
  }

  /**
   * Has anything irreversible been able to land yet? (AGL-2157)
   *
   * The bug: the catch below deleted the idempotency marker on EVERY throw,
   * including a throw raised after a non-idempotent side effect had already
   * been applied (an inventory decrement, a gift-card balance, a coupon
   * redemption counter). Deleting the claim un-claims the event, so Stripe's
   * redelivery re-runs the whole dispatch and re-applies it. The marker is
   * the only thing standing between a retry and a double decrement, and it
   * was being dropped precisely when it was doing its job.
   *
   * NOT every throw is like that, which is why this is a flag and not a
   * blanket "never release". A failure raised before any dispatch began —
   * `serverPluginLoader.ensureAll` unable to load the console API surfaces,
   * for instance — landed nothing at all, and for those the redelivery path
   * must keep working exactly as it does today.
   *
   * Flipped at the TOP of each branch rather than beside each write, and
   * that is deliberate: once control is inside a handling branch this route
   * cannot know which of its writes committed before the throw, so "a branch
   * was entered" is the honest granularity. Erring toward holding the claim
   * is the safe direction — a held claim is a visible incident, an
   * unclaimed one is a silent duplicate charge.
   */
  let dispatchEntered = false

  /**
   * WHAT THIS DELIVERY ACTUALLY COMMITTED (AGL-1954).
   *
   * `dispatchEntered` above answers "did control reach a branch", which is
   * the AGL-2157 question and deliberately coarse. It is NOT the question
   * here: in the AGL-1798 shape control reached everything it was supposed
   * to and there was simply no work registered, so "a branch was entered"
   * reads exactly as it does on a healthy delivery.
   *
   * So each branch reports one of two things and never neither:
   *
   * * `effect(name)` — AFTER a durable write commits, so a throw between the
   *   two cannot claim an effect that never landed.
   * * `skip(reason)` — when the branch consciously decides the event is not
   *   its business. This is the half that stops the alarm firing on every
   *   tenant shopper's subscription and every marketplace refund, i.e. the
   *   half that stops it being muted.
   *
   * Falling off the end having said neither is `inert`, and inert is the
   * defect: an event we went out of our way to subscribe to arrived, and
   * nothing in this process can account for it.
   */
  const ledger = createWebhookEffectLedger()

  /**
   * The route's own Firestore handle, wrapped so every write it COMMITS
   * lands in the ledger (AGL-1954).
   *
   * Deliberately not the same handle the idempotency claim above is made
   * through: the claim is written on every delivery, so counting it would
   * make every delivery look like it did something — the exact blindness
   * this is here to remove.
   *
   * A function rather than a value because the branches below each open
   * their own handle inline, and rewriting them into one shared const would
   * be a far larger diff across a file that is the security boundary for
   * every Stripe delivery.
   */
  const observed = () =>
    observeWrites(firebaseAdmin.app().firestore(), ledger)

  /**
   * Did any branch on THIS ROUTE take the event? (AGL-1954)
   *
   * `checkout.session.completed` is subscribed, required, and has no branch
   * here at all — commerce, marketplace and bookings own it end to end
   * inside their own handlers, writing through their own Firestore handles
   * that this route cannot see. A delivery of one is not evidence of
   * anything from where this code stands, in either direction.
   *
   * So it is recorded as a deliberate skip rather than left to fall through
   * into `inert`, which would fire the alarm on the single most common event
   * we receive. The honest close for that half is `claimed` on the plugin
   * handlers — the AGL-2429 mechanism exists but is wired only for
   * `charge.dispute.*` today — and it belongs in those plugins, not here.
   */
  let routeHandled = false

  try {
    if (
      type === 'customer.subscription.created' ||
      type === 'customer.subscription.updated' ||
      type === 'customer.subscription.deleted'
    ) {
      dispatchEntered = true // AGL-2157
      routeHandled = true // AGL-1954
      const orgId = object?.metadata?.orgId
      const orgRef = orgId
        ? observed().collection('orgs').doc(String(orgId))
        : null
      // THE EXISTENCE CHECK (AGL-1763), and it is ONE read, hoisted rather
      // than added. `metadata.orgId` is caller data: Stripe echoes back
      // whatever checkout stamped, and a dashboard-edited, hand-migrated or
      // stale subscription can name a workspace that is gone or never was.
      // `if (orgId)` only proved the string was non-empty.
      //
      // The block below already read this document twice — for the existing
      // `discount` and for the customer-identity stamp — each conditionally,
      // neither checking `.exists`. Both now come off this snapshot, so a
      // subscription event costs at most one org read where it used to cost up
      // to two. Reading before the writes is safe because nothing here touches
      // `name`, `slug` or `discount`.
      // NOT OURS, and it says so (AGL-1954). A tenant shopper's product
      // subscription carries no `metadata.orgId` naming one of OUR
      // workspaces, so this branch correctly moves nothing — and an alarm
      // that could not tell that from a broken mirror would fire on ordinary
      // merchant traffic until somebody muted it.
      if (!orgRef) ledger.skip('subscription-names-no-workspace')
      const orgSnapshot = orgRef ? await orgRef.get() : null
      if (orgRef && !orgSnapshot?.exists) {
        await recordOrphanedSubscription({
          orgId: String(orgId),
          reason: 'no-such-org',
          eventType: type,
          subscriptionId: object?.id ? String(object.id) : null,
          stripeCustomerId:
            typeof object?.customer === 'string' ? object.customer : null,
          plan: String(object?.metadata?.plan ?? ''),
        })
        // An orphan record IS an effect — the delivery produced a durable,
        // readable statement about an unreconcilable paying customer. Naming
        // it here is also what keeps the AGL-1954 alarm off a shape the
        // route already handles deliberately.
        ledger.effect('orphan-recorded')
      }
      // A DEAD SUBSCRIPTION NEVER SPEAKS FOR A WORKSPACE THAT PAYS ON ANOTHER
      // ONE. A checkout that fails and is retried leaves the first attempt
      // `incomplete`; Stripe expires it 23 hours later, and that event used
      // to mirror `plan: 'free'` over the paid subscription the retry
      // created. Seen in production 2026-12-05: Pro + Site Care paid in
      // full, shown as Free a day later. Only a subscription that is not
      // live can be outranked, and only by a live one for the same
      // workspace on the same customer.
      const superseded =
        orgRef && orgSnapshot?.exists
          ? await supersedingSubscriptionId(object, type, String(orgId))
          : null
      if (superseded) ledger.skip('subscription-superseded-by-a-live-one')
      if (orgRef && orgSnapshot?.exists && !superseded) {
        const canceled = type === 'customer.subscription.deleted'
        const items: any[] = object?.items?.data ?? []
        // With add-on items on the subscription (AGL-526), items[0] is no
        // longer necessarily the plan item — `findPlanItem` matches a known
        // plan price id first and only then falls back (AGL-1340), so a
        // metered or add-on item can never supply the `priceId` and
        // `interval` mirrored below. metadata.plan (set at checkout/switch)
        // still wins for the plan itself, read through `normalizeStoredPlan`
        // so an id from before the retired plans were removed (AGL-4245)
        // mirrors as Pro and an unknown one falls to the price.
        const planItem = findPlanItem<any>(items)
        const priceId = planItem?.price?.id
        const plan = canceled
          ? 'free'
          : (normalizeStoredPlan(object?.metadata?.plan) ?? planFromPriceId(priceId) ?? 'free')
        // Discount mirror (AGL-1105): reflect the coupon on the subscription
        // onto org.discount so the net-of-discount billing figure is right
        // whether the discount was staff-applied or self-serve-redeemed at
        // checkout (`orgMonthlyRevenueUsd` reads org.discount). A
        // canceled or coupon-less subscription clears it (like the add-on
        // zeros). Staff-set `appliedBy`/`reason` survive a resync — Stripe
        // does not carry them — so the audit context is not overwritten by
        // the periodic subscription.updated events.
        //
        // Written as DOTTED FIELD PATHS rather than a nested `discount` map,
        // because the write below is now an `update()`. A merge-set accepts a
        // delete sentinel at any depth; `update()` accepts one only at the top
        // level of its patch (`@google-cloud/firestore` validates with
        // `allowDeletes: 'root'`, and a nested one throws INVALID_ARGUMENT — a
        // 500, not a silent miss). A dotted path IS top-level, and it merges
        // field-by-field exactly as the nested map under `{ merge: true }`
        // did, so the staff-set keys still survive a resync.
        const del = firebaseAdmin.firestore.FieldValue.delete()
        let discountUpdate: Record<string, unknown> = { discount: del }
        const found = canceled ? null : subscriptionCoupon(object)
        if (found) {
          const existing = (orgSnapshot.get('discount') as any) ?? {}
          const { coupon, promotionCodeId } = found
          // What the coupon reaches (AGL-4161). Unknown for the coupon
          // already mirrored leaves its fields alone; unknown for a new one
          // clears them, so a base-price flag never outlives its coupon.
          const reach = await mirroredCouponReach(coupon, existing)
          const reachUpdate = reach
            ? {
                'discount.basePriceOnly': reach.basePriceOnly,
                'discount.appliesToPlans': reach.appliesToPlans ?? del,
              }
            : existing.couponId === coupon.id
              ? {}
              : { 'discount.basePriceOnly': del, 'discount.appliesToPlans': del }
          discountUpdate = {
            ...reachUpdate,
            'discount.couponId': String(coupon.id),
            'discount.percentOff':
              coupon.percent_off != null ? Number(coupon.percent_off) : del,
            'discount.amountOffUsd':
              coupon.amount_off != null ? Number(coupon.amount_off) / 100 : del,
            'discount.code': coupon.name ? String(coupon.name) : del,
            'discount.promotionCodeId': promotionCodeId ?? del,
            'discount.appliedBy': existing.appliedBy ?? 'system',
            'discount.appliedAt':
              existing.appliedAt ??
              firebaseAdmin.firestore.FieldValue.serverTimestamp(),
            ...(existing.reason ? { 'discount.reason': existing.reason } : {}),
          }
        }
        // Custom enterprise price mirror (AGL-1110): an enterprise deal bills
        // on an ad-hoc Stripe price, not a plan SKU, so PLAN_PRICING would
        // under-report its MRR. The staff provisioning flow stamps
        // `metadata.custom='true'`; when set, mirror the plan item's recurring
        // amount as a monthly-normalized figure (annual ÷ 12) onto
        // `subscription.customMonthlyUsd` so `orgMonthlyRevenueUsd` reads the
        // real number. A standard plan or a cancellation clears it.
        const isYearly = planItem?.price?.recurring?.interval === 'year'
        const billingTerm =
          billingTermFromPriceId(priceId) ?? (isYearly ? 'year' : 'month')
        const unitAmount = Number(planItem?.price?.unit_amount ?? 0)
        const del2 = firebaseAdmin.firestore.FieldValue.delete()
        const customMonthlyUsd =
          !canceled &&
          object?.metadata?.custom === 'true' &&
          unitAmount > 0
            ? Math.round((unitAmount / 100 / (isYearly ? 12 : 1)) * 100) / 100
            : del2
        // Normalized to a string id: Stripe sends `customer` as an id here,
        // but an expanded object would otherwise be stored verbatim — and the
        // `stripeCustomers` reverse index below is keyed by the id, so an
        // object would silently produce no index entry (AGL-1028).
        const stripeCustomerId =
          typeof object?.customer === 'string'
            ? object.customer
            : ((object?.customer as { id?: string } | null)?.id ?? null)
        // What stays on the org doc: the plan every console surface gates
        // features on, and the discount the MRR roll-up reads.
        //
        // SECOND LINE OF DEFENCE (AGL-1763), for the window the read above
        // cannot close: a GDPR erasure landing between the check and the
        // write. `update()` rejects on a missing document where a merge-set
        // creates one, so the phantom is unreachable by any argument, race
        // included. `updateExisting` distinguishes that rejection from every
        // other failure — a `.catch(() => …)` here would read a permission or
        // transport error as "the org is gone" and record a lie.
        // Read BEFORE the mirror lands, so the comparison below is against
        // what the tenant's cached pages were actually rendered from.
        const previousPlan = String(orgSnapshot?.get('plan') ?? '')
        const mirrored = await updateExisting(orgRef, { plan, ...discountUpdate })
        // Make an upgrade or downgrade reach ALREADY-CACHED pages (AGL-1152).
        //
        // `showBranding` is computed in the tenant loader from `org.plan`, so
        // until this existed a customer who paid to remove the free-tier badge
        // kept seeing it on every cached page until that page next happened to
        // re-render — which on a quiet site can be a long time, and is longer
        // still now the ISR window is the hour-long backstop rather than 60s.
        //
        // ONLY on an actual transition. Stripe re-delivers and the webhook is
        // idempotent, so mirroring the same plan again is the common case and
        // must not fan a site-wide cache drop out across every host each time.
        if (mirrored && previousPlan !== String(plan)) {
          /*
           * NO SENDING DOMAIN IS CLAIMED ON AN UPGRADE.
           *
           * This transition used to claim a dedicated subdomain for every site
           * in the org, on the reasoning that the spend should track revenue
           * rather than signups. It does track revenue — and that is the
           * problem, because revenue is what the platform is trying to grow
           * while the provider's domain allowance is a bounded resource that
           * grows only by purchase. The demand curve and the supply curve
           * were tied to opposite things.
           *
           * A merchant asks for one from the sending domains card instead. The
           * upgrade already gives them what an upgrade should: the pool keeps
           * carrying their transactional mail, and `customSendingDomain` now
           * lets them send as a name they already own, which costs our zone
           * nothing and gives their recipients their brand rather than ours.
           */
          // No `ledger.effect()` beside it, per AGL-1954's rule directly
          // above: this is a cache hint over HTTP, not a committed write, and
          // a hand-written claim would outlive the call it names. The org
          // update that triggered it already reaches the ledger from inside
          // `updateExisting`, so the delivery is correctly 'acted' regardless.
          const fanout = await revalidateOrgHosts(observed(), String(orgId))
          if (fanout.some((result) => result.reason !== 'ok')) {
            console.warn(
              JSON.stringify({
                tag: 'AGL-1152:plan-change-revalidate-partial',
                orgId: String(orgId),
                from: previousPlan,
                to: String(plan),
                failed: fanout
                  .filter((result) => result.reason !== 'ok')
                  .map((result) => ({ hostId: result.hostId, reason: result.reason })),
              }),
            )
          }
        }
        // NOT noted here, deliberately (AGL-1954). `updateExisting` writes
        // through the OBSERVED handle above, so `orgs.update` reaches the
        // ledger from inside the call that commits it. A note beside this
        // line would survive the write being removed — and a mirror that
        // silently stops landing while `updateExisting` still answers true
        // is precisely the 200-that-did-nothing this is trying to catch.
        if (!mirrored) {
          await recordOrphanedSubscription({
            orgId: String(orgId),
            reason: 'erased-mid-handler',
            eventType: type,
            subscriptionId: object?.id ? String(object.id) : null,
            stripeCustomerId,
            plan: String(plan),
          })
          ledger.effect('orphan-recorded')
        }
        // What moved behind `canManageOrg()` (AGL-1028). This also mirrors a
        // bare `billingStatus` string back onto the org doc for the dunning
        // banner, and maintains the customer -> org index the
        // `invoice.payment_failed` branch below resolves through.
        //
        // Gated on the mirror having landed, because these are the only other
        // FIRESTORE writes in this block and both re-open the hole otherwise:
        // `writeOrgBilling` merge-sets `billingStatus` straight back onto the
        // org doc, and it stamps `stripeCustomers/{customerId} -> orgId`,
        // which is what the invoice branch below resolves through — so an
        // index entry pointing at an erased workspace would keep sending every
        // later invoice event back to it. The two Stripe-side steps that
        // follow write nothing here and are left to run: they are best-effort
        // and self-healing by contract.
        // A downgrade that has LANDED must stop being "pending" (AGL-2144).
        // `writeOrgBilling` merge-sets, and a merge preserves nested keys it
        // does not mention — so `subscription.pendingDowngrade` survived the
        // flip verbatim and nothing else ever cleared it: the two clears in
        // /api/billing/subscription cover release and "keep my plan", and no
        // `subscription_schedule.*` event is handled anywhere. The org doc was
        // left reading `plan: 'starter'` AND `pendingDowngrade: { plan:
        // 'starter', effectiveAt: <a date now in the past> }`, forever, which
        // the billing page renders as a warning chip saying it "moves to
        // starter" on an org already on Starter, next to a prominent
        // "Keep my current plan" button offering to undo something that
        // already happened.
        //
        // Detected by a POSITIVE signal rather than the absence of a schedule.
        // Phase 1 stamps `metadata[plan]` with the target tier, so once the
        // phase flips the mirrored plan EQUALS the pending target and the
        // downgrade is provably done. Keying on `!object.schedule` instead
        // would clear on any out-of-order `subscription.updated` that predates
        // the schedule being attached — dropping a downgrade the customer had
        // actually scheduled, silently, in the wrong direction.
        // Read off the nested `subscription` map rather than through a dotted
        // field path: dot notation is a DocumentSnapshot nicety, and depending
        // on it here would make this branch untestable against any double that
        // models `get()` as the plain field lookup it mostly is.
        const pendingDowngradePlan =
          ((orgSnapshot.get('subscription') as any)?.pendingDowngrade?.plan as
            | string
            | undefined) ?? null
        // A cancellation clears it too: there is no subscription left to
        // move down.
        const downgradeLanded =
          pendingDowngradePlan !== null && (canceled || pendingDowngradePlan === plan)
        // Add-on quantities sync from the items (AGL-527): Stripe is the
        // source of truth; explicit zeros make removals, dashboard edits, and
        // full cancellations all converge.
        // Aglyn AI credit blocks (AGL-4144) sync the same way: the block
        // item's quantity IS `seatAddons.aiAddon`.
        const seatAddons = addonQuantitiesFromItems(canceled ? [] : items)
        if (mirrored) {
          // A 12-MONTH COMMITMENT THAT ENDED BEFORE ITS TERM (AGL-4286).
          //
          // The console never ends one early: a cancel is dated to the term
          // end, and the portal, the last card and the workspace delete are
          // closed inside a term. What is left is Stripe ending it: the
          // installments failed until Stripe gave up, a payment was disputed,
          // or somebody cancelled it in the dashboard. The Terms say the rest
          // of the term is still owed, and nothing can collect it from here,
          // so the fact is recorded and a person is told.
          //
          // The term is read as of two days BEFORE the end. A plan that ends
          // exactly on its anniversary, which is every ordinary end of a
          // commitment, would otherwise be read as day one of the next term
          // and reported as eleven installments short.
          const endedAtMs = canceled
            ? Number(object?.ended_at ?? object?.canceled_at ?? 0) * 1000 || Date.now()
            : 0
          const endedCommitment = canceled
            ? subscriptionCommitment(object, endedAtMs - 2 * 24 * 60 * 60 * 1000)
            : null
          const endedEarly =
            !!endedCommitment?.committed &&
            !!endedCommitment.startedAtMs &&
            !!endedCommitment.endsAtMs &&
            !endedCommitment.inFinalPeriod &&
            endedCommitment.endsAtMs - endedAtMs > 2 * 24 * 60 * 60 * 1000
          const endReason =
            typeof object?.cancellation_details?.reason === 'string'
              ? String(object.cancellation_details.reason)
              : 'unknown'
          const paymentsLeft = endedEarly
            ? commitmentPaymentsLeft(endedCommitment!.startedAtMs!, endedAtMs) +
              // The installment Stripe gave up on was never paid either.
              (endReason === 'payment_failed' ? 1 : 0)
            : 0
          // Marked as a default only when the PAYMENTS stopped. A cancel a
          // person made in Stripe is staff releasing the customer.
          const commitmentDefault =
            endedEarly && COMMITMENT_DEFAULT_REASONS.includes(endReason)
              ? {
                  termEndsAt: new Date(endedCommitment!.endsAtMs!).toISOString(),
                  endedAt: new Date(endedAtMs).toISOString(),
                  reason: endReason,
                  paymentsLeft,
                }
              : null
          await writeOrgBilling(String(orgId), {
            stripeCustomerId,
            seatAddons,
            subscription: {
              status: canceled ? 'canceled' : (object?.status ?? 'active'),
              // WHY it ended (AGL-1877). Stripe states it on the deleted
              // event and nothing here read it, so a workspace Stripe gave
              // up on after a month of failed retries and one that clicked
              // Cancel were the same row: same `status: 'canceled'`, same
              // `plan: 'free'`, no way to tell them apart afterwards.
              //
              // Measured on the test account with a test clock rather than
              // assumed: a failed renewal retries five times over 21.08 days
              // and then Stripe CANCELS, sending
              // `cancellation_details.reason: 'payment_failed'`. It never
              // passes through `unpaid`, which is why the delinquent state
              // this field names could not be observed any other way.
              //
              // Explicitly `null` when not cancelled so a resubscribe
              // CONVERGES — `writeOrgBilling` merge-sets, and a stale
              // `'payment_failed'` surviving a new subscription would make
              // the auto-lock predicate read a paying org as delinquent.
              canceledReason: canceled
                ? (typeof object?.cancellation_details?.reason === 'string'
                    ? object.cancellation_details.reason
                    : null)
                : null,
              priceId: priceId ?? null,
              // Billing interval (AGL-532): the Billing page's monthly/
              // annual toggle initializes from this mirror.
              interval: isYearly ? 'year' : 'month',
              // How the plan is paid for (AGL-4286), from the PRICE: a
              // yearly plan paid monthly recurs monthly, so the interval
              // above cannot say it. Every reader that asks "which rate" or
              // "is there a term" reads this.
              billingTerm,
              // The 12-month commitment, or `null` so a subscription that
              // left one (or ended) converges.
              commitment: canceled ? null : commitmentMirror(object),
              // A pending end, by either of Stripe's fields. Mirrored here
              // so a cancel made in Stripe's own portal or dashboard reaches
              // the Billing page too, not only one made through the console.
              ...(canceled
                ? { cancelAtPeriodEnd: false, cancelAt: null }
                : cancelMirror(object)),
              customMonthlyUsd,
              currentPeriodEnd: object?.current_period_end
                ? new Date(object.current_period_end * 1000)
                : null,
              ...(downgradeLanded ? { pendingDowngrade: null } : {}),
              ...(commitmentDefault ? { commitmentDefault } : {}),
            },
          } as never)
          if (endedEarly) {
            const endsOn = (ms: number) =>
              new Date(ms).toLocaleDateString('en-US', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                timeZone: 'UTC',
              })
            const context = {
              orgId: String(orgId),
              orgName: (orgSnapshot.get('name') as string | undefined) ?? String(orgId),
              plan: previousPlan || 'a paid plan',
              subscriptionId: String(object?.id ?? ''),
              reason: endReason.replace(/_/g, ' '),
              paymentsLeft: String(paymentsLeft),
              termEndsOn: endsOn(endedCommitment!.endsAtMs!),
              endedOn: endsOn(endedAtMs),
            }
            // Best effort, both: a failed audit or alert must not make
            // Stripe retry an event whose mirror already landed.
            await addAdminAudit(observed(), {
              actorUid: 'system:stripe-webhook',
              action: 'billing.commitmentEndedEarly',
              target: `orgs/${String(orgId)}`,
              before: null,
              after: { ...context, markedDefault: !!commitmentDefault },
              at: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
            }).catch(() => undefined)
            await raiseOperatorAlert('billing.commitmentEndedEarly', {
              dedupeKey: String(object?.id ?? orgId),
              context,
            })
          }
          // A CANCEL MADE IN STRIPE, INSIDE A COMMITMENT (AGL-4286).
          //
          // The console dates a committed cancel to the term end (`cancel_at`).
          // `cancel_at_period_end` on one therefore came from Stripe itself,
          // the portal or the dashboard, and would end the plan at the next
          // payment date with the rest of the term unpaid. It is moved to the
          // term end, the same result the console's own cancel gives. Staff
          // who mean to release a customer cancel the subscription NOW from
          // the admin console, which this never touches.
          const movedTermEndMs =
            type === 'customer.subscription.updated' && object?.cancel_at_period_end === true
              ? committedTermEndMs(object)
              : null
          if (movedTermEndMs !== null && object?.id && process.env.STRIPE_SECRET_KEY) {
            try {
              const update = (params: Record<string, string>) =>
                fetch(
                  `https://api.stripe.com/v1/subscriptions/${encodeURIComponent(String(object.id))}`,
                  {
                    method: 'POST',
                    headers: {
                      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
                      'Content-Type': 'application/x-www-form-urlencoded',
                    },
                    body: new URLSearchParams(params).toString(),
                  },
                )
              // Two writes, in this order: Stripe refuses a date while
              // `cancel_at_period_end` is set. If the second fails the plan
              // simply keeps renewing, which loses the customer's cancel but
              // never the commitment, and the alert below is not raised.
              const cleared = await update({ cancel_at_period_end: 'false' })
              const dated = cleared.ok
                ? await update({ cancel_at: String(Math.round(movedTermEndMs / 1000)) })
                : cleared
              if (dated.ok) {
                const context = {
                  orgId: String(orgId),
                  orgName: (orgSnapshot.get('name') as string | undefined) ?? String(orgId),
                  subscriptionId: String(object.id),
                  termEndsOn: new Date(movedTermEndMs).toLocaleDateString('en-US', {
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric',
                    timeZone: 'UTC',
                  }),
                }
                await addAdminAudit(observed(), {
                  actorUid: 'system:stripe-webhook',
                  action: 'billing.commitmentCancelMoved',
                  target: `orgs/${String(orgId)}`,
                  before: { cancelAtPeriodEnd: true },
                  after: { ...context, cancelAt: new Date(movedTermEndMs).toISOString() },
                  at: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
                }).catch(() => undefined)
                await raiseOperatorAlert('billing.commitmentCancelMoved', {
                  dedupeKey: String(object.id),
                  context,
                })
              } else {
                console.error(
                  '[billing/webhook] could not move a committed cancel to the term end',
                  { orgId, subscriptionId: object.id, status: dated.status },
                )
              }
            } catch (error) {
              console.error(
                '[billing/webhook] could not move a committed cancel to the term end',
                { orgId, subscriptionId: object?.id, error },
              )
            }
          }
          // A live subscription settles what the sale was waiting on
          // (AGL-3466): the standing upgrade proposal, and a comp granted for
          // a sales trial, which would otherwise wait dormant and hand the
          // tier back for free if this subscription ended. Comps granted for
          // any other reason are left alone. After the mirror, so the status
          // it acts on is the one that landed; best-effort, because a
          // delivery Stripe retries for a cleanup is worse than a cleanup the
          // next delivery repeats — the step is idempotent.
          const mirroredStatus = canceled ? 'canceled' : String(object?.status ?? 'active')
          if (isLiveSubscriptionStatus(mirroredStatus)) {
            try {
              const settled = await settleSubscriptionStart(String(orgId), {
                status: mirroredStatus,
                subscriptionId: object?.id ? String(object.id) : null,
                // A plan change proposed to a subscriber (AGL-4160) settles
                // only once the subscription is on its plan and cadence.
                plan: String(plan),
                interval: billingTerm,
              })
              if (settled.proposalCleared || settled.trialCompRemoved) {
                ledger.effect('subscription-start-settled')
              }
            } catch (error) {
              console.error('[billing webhook] settling the subscription start failed', error)
            }
          }
          // The AI add-on leaving at a period end, or arriving by any path
          // the add-ons route did not mirror itself, in the workspace's own
          // feed (AGL-2929). Nobody is present at a Stripe flip, and the row
          // says so rather than naming whoever last touched billing. The
          // helper compares the mirrors and writes nothing on a redelivery.
          const previousSeatAddons = orgSnapshot.get('seatAddons') as
            | Record<string, number>
            | undefined
          const heldAiAddon = Number(previousSeatAddons?.aiAddon ?? 0) > 0
          const holdsAiAddon = Number(seatAddons.aiAddon ?? 0) > 0
          if (heldAiAddon !== holdsAiAddon) {
            await runPluginEventHandlers('org.seatAddons.changed', {
              orgId: String(orgId),
              actor: { uid: null, email: null },
              before: previousSeatAddons as never,
              after: seatAddons,
            })
          }
        }

        /*==========================================
         * THE SUBSCRIPTION LIFECYCLE, IN THE CUSTOMER'S OWN FEED (AGL-118).
         *
         * Until this, none of it was anywhere a customer could see: signing
         * up, upgrading, downgrading and being cancelled by Stripe all
         * mirrored onto the org doc and appeared in no log at all. An org
         * whose plan silently became `free` had nothing to read that said
         * when, or why, or whether a person did it.
         *
         * WHY THIS LINE. It is past both mirrors, so the entry describes a
         * state that has landed — `updateExisting` has moved `plan` and
         * `writeOrgBilling` has moved the commercial record. It is inside the
         * org-resolved block, so a tenant shopper's product subscription
         * (which carries no `metadata.orgId` naming one of OUR workspaces)
         * can never write into a merchant's workspace feed. And it is gated
         * on `mirrored`, because a workspace erased mid-handler has no feed
         * left to file anything under.
         *
         * WHY MOST DELIVERIES WRITE NOTHING. `subscriptionActivityEntry`
         * answers null unless the plan actually moved or the subscription
         * ended. Stripe re-delivers `customer.subscription.updated` for every
         * renewal, metered item attach and payment-method change, and a row
         * on each would bury the four events a year that matter under a
         * monthly drip saying nothing changed.
         *
         * Redelivery is covered upstream: this route claims each event id in
         * `stripeEvents` before dispatch, so a retried delivery short-circuits
         * and cannot write the entry twice.
         *=========================================*/
        if (mirrored) {
          const entry = subscriptionActivityEntry({
            canceled,
            previousPlan,
            plan: String(plan),
            cancellationReason:
              typeof object?.cancellation_details?.reason === 'string'
                ? object.cancellation_details.reason
                : null,
            cancellationComment:
              typeof object?.cancellation_details?.comment === 'string'
                ? object.cancellation_details.comment
                : null,
            metadata: object?.metadata,
          })
          if (entry) {
            await logOrgActivity(
              String(orgId),
              // The address is the one STAMPED at the console act, or none.
              // It is never resolved from the uid here: that lookup answers
              // with whoever holds the uid TODAY — a different claim from
              // "this is the address that acted".
              { uid: entry.actorUid, email: entry.actorEmail },
              entry.action,
              {
                type: 'subscription',
                ...(object?.id ? { id: String(object.id) } : {}),
                name: entry.plan,
              },
              entry.staffActorId ? { staffActorId: entry.staffActorId } : undefined,
            )
            // No `ledger.effect()` beside it, per the AGL-1954 rule this file
            // states above: `logOrgActivity` swallows its own failures and
            // resolves either way, so a hand-written claim here would go on
            // asserting a write that had silently stopped landing. The
            // delivery is already `acted` — this branch runs only when the
            // org mirror committed through the observed handle.

            /*
             * AND TELL STAFF, on the same transition (AGL-3267).
             *
             * Hung off `entry` deliberately rather than off the event type.
             * `subscriptionActivityEntry` is the thing that already knows a
             * renewal from a real move — Stripe re-delivers
             * `customer.subscription.updated` for every renewal, metered
             * attach and card change — so keying staff off the raw event
             * would put a "plan changed" in the feed every month for a
             * workspace whose plan had not moved since it signed up. Nothing
             * else here has to learn that rule, and the two records cannot
             * drift into disagreeing about what happened.
             *
             * The org is named in the BODY, not carried as `orgId`: a staff
             * notification is platform-wide, and giving it a scope would make
             * it answerable to a per-workspace preference that has nothing to
             * do with it (see `notificationChannelEnabled`).
             *
             * Its own `catch`, like the welcome mail and the workspace
             * announcement: a billing mirror that failed because we could not
             * tell ourselves about it would be the worst trade in the route.
             */
            try {
              const staffType =
                entry.kind === 'started'
                  ? 'staff.subscriptionStarted'
                  : entry.kind === 'canceled'
                    ? 'staff.subscriptionCanceled'
                    : 'staff.planChanged'
              const workspace = (orgSnapshot.get('name') as string) ?? String(orgId)
              // Plans by the name the pricing page prints, never the id: this
              // sentence is emailed as well as listed (AGL-3367).
              const plan = (id: unknown): string => storedPlanLabel(String(id))
              const body =
                entry.kind === 'started'
                  ? `${workspace} subscribed to the ${plan(entry.plan)} plan.`
                  : entry.kind === 'canceled'
                    ? // WHY it ended, in the sentence — the same distinction
                      // AGL-1877 put on the org doc. A workspace Stripe gave
                      // up on after a month of retries and one that clicked
                      // Cancel need different follow-up, and a feed that
                      // renders them identically sends staff to the wrong one.
                      `${workspace} canceled${
                        object?.cancellation_details?.reason === 'payment_failed'
                          ? ' after failed payments'
                          : ''
                      }, leaving the ${plan(previousPlan)} plan.`
                    : `${workspace} moved from ${plan(previousPlan)} to ${plan(entry.plan)}.`
              await notifyStaff({
                type: staffType,
                title: NOTIFICATION_TYPE_LABELS[staffType],
                body,
                link: buildRoute(Route.ADMIN_ORG_DETAIL, { orgId: String(orgId) }),
              })
            } catch (staffError) {
              console.error('staff subscription notification skipped', staffError)
            }
          }
        }

        // GA4 churn (AGL-1851): the funnel instruments every step INTO
        // revenue and, until this, nothing on the way out —
        // `customer.subscription.deleted` mirrored `plan: 'free'` onto the
        // org and told GA nothing, so churn rate, plan-tier churn mix and
        // tenure-at-cancellation were unanswerable. Server-side for the same
        // reason `purchase` is: a subscription ends with no browser present
        // (period-end portal cancellations, dunning exhaustion).
        //
        // Inside the org-resolved block deliberately — the same claiming
        // rule as revenue. A tenant shopper's product subscription carries
        // no `metadata.orgId` naming one of OUR workspaces, so it never
        // reaches here and a merchant's churn cannot report as ours.
        //
        // The params describe the subscription being LEFT: `plan` from the
        // metadata/price (never the `'free'` the mirror writes), the
        // interval from the plan item, and whole-day tenure from `created`
        // to when it actually ended. Fire-and-forget, like every analytics
        // call on this route.
        if (canceled) {
          const createdAt = Number(object?.created ?? 0)
          const endedAt = Number(
            object?.ended_at ?? object?.canceled_at ?? Math.floor(Date.now() / 1000),
          )
          const interval = planItem?.price?.recurring?.interval
          after(() => sendGa4SubscriptionCancelled({
            plan: String(
              object?.metadata?.plan ?? planFromPriceId(priceId) ?? 'unknown',
            ),
            ...(interval === 'year'
              ? { billingInterval: 'annual' as const }
              : interval === 'month'
                ? { billingInterval: 'monthly' as const }
                : {}),
            ...(createdAt > 0 && endedAt >= createdAt
              ? { tenureDays: Math.round((endedAt - createdAt) / 86400) }
              : {}),
            // Checkout stamps the browser's GA client id on the
            // subscription's own metadata; a dashboard-created or pre-AGL-1561
            // subscription falls back to the synthesized customer id, exactly
            // as a renewal's `purchase` does.
            clientId: object?.metadata?.ga_client_id,
            stripeCustomerId,
            // The subscription's own metadata, stamped at checkout (AGL-1582).
            internal:
              object?.metadata?.[INTERNAL_TRAFFIC_PARAM] ===
              INTERNAL_TRAFFIC_VALUE,
          }).catch(() => undefined))

          // TELL THEM (AGL-1877). A dunning-exhaustion cancellation was the
          // one lifecycle transition that reached the customer through no
          // channel at all: the `past_due` banner reads `billingStatus ===
          // 'past_due'` and therefore DISAPPEARS the moment Stripe cancels,
          // the org silently drops to Free entitlements in the same write
          // above, and `notifyOrgAdmins` was never called on this branch.
          // Measured end to end on a test clock: five failed attempts over
          // 21.08 days, then the plan is simply gone.
          //
          // Only for `payment_failed`. A customer who cancelled on purpose
          // has already been told — by themselves — and mailing them "your
          // subscription was canceled" as if it were news is the shape that
          // trains people to mute the billing category.
          //
          // Fire-and-forget through `after()`, like every other notification
          // on this route: a notification failure must never 500 the webhook
          // into redelivering the mirrors above.
          //
          // The notice names the workspace and says what the cancellation
          // means: which plan it is on now, that nothing was deleted, and that
          // the last invoice is still owed (AGL-3432).
          if (object?.cancellation_details?.reason === 'payment_failed') {
            const canceledSlug = orgSnapshot.get('slug') as string | undefined
            const notice = dunningCancellationNotice({
              workspace: billingNoticeWorkspace(orgSnapshot),
              previousPlan,
              org: orgSnapshot.data(),
            })
            after(() => notifyOrgAdmins(String(orgId), {
              type: 'billing.subscriptionCanceled',
              ...notice,
              orgId: String(orgId),
              link: canceledSlug
                ? buildRoute(Route.MANAGE_BILLING, { orgSlug: canceledSlug })
                : '/org/billing',
            }))
          }
        }

        // Back-fill the metered usage item (AGL-1352).
        //
        // Checkout and the in-app switch both attach it; NOTHING that changes
        // a subscription on Stripe's side does — the customer portal, a hand
        // edit in the dashboard, and every subscription created before the
        // metered prices were configured. Such a subscription is paying,
        // entitled, and bills no usage overage at all, with no visible
        // symptom, so the webhook is the only place that sees every path.
        //
        // Deferred to the period boundary by default: a mid-period attach
        // retroactively prices the whole period, history included. The policy
        // — including that default and its `STRIPE_METERED_BACKFILL` override
        // — lives in `metered-backfill.ts`, not here.
        //
        // Best-effort, exactly like the two Stripe writes around it: a throw
        // would 500 the webhook and make Stripe redeliver the whole event,
        // re-applying every mirror above for nothing. It re-runs on every
        // subscription event and at each renewal, so it self-heals.
        //
        // No loop: the attach emits another `customer.subscription.updated`,
        // and that delivery sees the item present and stops.
        if (object?.id && process.env.STRIPE_SECRET_KEY) {
          const decision = meteredBackfillDecision({
            items,
            plan,
            status: object?.status,
            canceled,
            currentPeriodStart: object?.current_period_start,
            // A Custom contract that bills usage (AGL-4233) is metered too.
            contractUsageBilling:
              orgSnapshot?.get('entitlements')?.contract?.usageBilling === true,
          })
          if (decision.warning) {
            console.warn('[billing/webhook] metered usage item not attached', {
              orgId,
              plan,
              interval: decision.interval,
              reason: decision.warning,
            })
          }
          if (decision.attach && decision.priceId) {
            await backfillMeteredItem({
              secretKey: process.env.STRIPE_SECRET_KEY,
              subscriptionId: String(object.id),
              priceId: decision.priceId,
              orgId: String(orgId),
            })
          }
          // A Custom contract's usage subscription (AGL-4233). A yearly
          // contract that bills usage invoices it monthly on its own
          // subscription; when the contract ends, stops billing usage or is
          // monthly (its plan subscription carries the metered item), that
          // subscription ends at its period's close. Both best effort,
          // and both re-run on the plan subscription's next event.
          const storedContract = orgSnapshot?.get('entitlements')?.contract
          const customer = typeof object?.customer === 'string' ? object.customer : null
          if (storedContract && customer) {
            if (decision.reason === 'contract-usage-subscription') {
              await ensureContractUsageSubscription({
                secretKey: process.env.STRIPE_SECRET_KEY,
                orgId: String(orgId),
                customerId: customer,
                planSubscription: object,
              })
            } else if (
              canceled ||
              storedContract.usageBilling !== true ||
              decision.interval === 'month'
            ) {
              await endContractUsageSubscription({
                secretKey: process.env.STRIPE_SECRET_KEY,
                orgId: String(orgId),
                customerId: customer,
              })
            }
          }
        }

        // A HELD change that just applied must reach the pending downgrade
        // (AGL-3358).
        //
        // An add-on increase is sent with `pending_if_incomplete`, and when
        // the charge needs the customer's bank the add-ons route answers before
        // anything has changed — so it cannot refresh a pending downgrade's
        // snapshotted item list the way it does for an increase paid on the
        // spot (AGL-2150). The change applies here instead, minutes or hours
        // later, and without this the schedule's target phase still carries
        // the OLD quantity: the customer pays for the seats and loses them at
        // the period end when the phase flips (measured in test mode — phase
        // 1 kept quantity 1 after a held 1 → 4 increase was paid).
        //
        // Same helper the synchronous path uses, fed the subscription's items
        // as they are NOW. Best-effort like the Stripe writes around it: a
        // throw would 500 the delivery and re-run every mirror above, and the
        // failure is logged loudly because its consequence is deferred.
        const heldScheduleId =
          typeof object?.schedule === 'string'
            ? object.schedule
            : object?.schedule?.id
        if (
          !canceled &&
          heldScheduleId &&
          process.env.STRIPE_SECRET_KEY &&
          heldUpdateApplied(object, event?.data?.previous_attributes)
        ) {
          try {
            await refreshScheduleTargetPhase({
              stripe: stripeCallWithKey(process.env.STRIPE_SECRET_KEY),
              scheduleId: String(heldScheduleId),
              items,
            })
          } catch (error) {
            console.error(
              '[billing/webhook] pending plan change NOT refreshed after a held update applied — its item list is stale and will drop the purchase at the period end',
              { orgId, subscriptionId: object?.id, scheduleId: heldScheduleId, error },
            )
          }
        }

        // Stamp the workspace onto the CUSTOMER (AGL-941).
        //
        // The subscription has carried `metadata.orgId` since AGL-445, but the
        // customer — the row the Stripe dashboard actually lists — carried
        // only an email. With one person owning several orgs that list is
        // unreadable, and nothing can be grouped by workspace.
        //
        // Done here rather than at checkout because this is the one place the
        // customer id is known for certain, and it re-runs on every
        // subscription event, so it self-heals a customer created before this
        // shipped or renamed since. Best-effort and non-blocking: a cosmetic
        // PATCH must never fail a billing webhook, because Stripe retries the
        // whole event and the mirrors above would be re-applied for nothing.
        if (stripeCustomerId && process.env.STRIPE_SECRET_KEY) {
          try {
            // Reads off the hoisted snapshot (AGL-1763) rather than a second
            // get. Nothing written above touches `name` or `slug`, so the
            // values are the same ones this read here.
            const identity = stripeCustomerIdentityParams({
              orgId: String(orgId),
              name: orgSnapshot.get('name') as string | undefined,
              slug: orgSnapshot.get('slug') as string | undefined,
            })
            if (Object.keys(identity).length) {
              await fetch(
                `https://api.stripe.com/v1/customers/${stripeCustomerId}`,
                {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
                    'Content-Type': 'application/x-www-form-urlencoded',
                  },
                  body: new URLSearchParams(identity).toString(),
                },
              )
            }
            // …and the address in the other direction.
            //
            // There is ONE PLATFORM BILLING address for an org —
            // `contact.address`, structured, deliberately consolidated so a
            // third personal/contact/billing variant could not appear — and
            // Stripe-side collection was never landing in it.
            //
            // ⚠️ That rule is about THIS address and the variants it was
            // written against. It does not contemplate the other two the
            // product has: the storefront TAX ORIGIN (`{country, state}`, in
            // the Commerce Taxes card, governing tax on the merchant's own
            // sales) and the seller PAYOUT identity (which lives only inside
            // Stripe Express and has no representation here at all). Those are
            // different addresses answering different questions, and reading
            // this note as "an org may only ever have one address anywhere"
            // would be the wrong lesson from it. A workspace that
            // subscribed through the old Checkout gave Stripe an address and
            // still saw an empty Billing address card, with no way to tell
            // that the invoices carried one.
            //
            // Only ever FILLS A GAP: if the org already has an address, that
            // one wins and nothing is written. The org doc is the editor's
            // copy, and an event arriving later must not quietly revert what
            // somebody typed.
            if (isBlankAddress(orgSnapshot.get('contact')?.address)) {
              const held = await fetch(
                `https://api.stripe.com/v1/customers/${stripeCustomerId}`,
                {
                  headers: {
                    Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
                  },
                },
              ).then((response) => response.json())
              const address = normalizeAddress({
                line1: held?.address?.line1,
                line2: held?.address?.line2,
                city: held?.address?.city,
                state: held?.address?.state,
                postalCode: held?.address?.postal_code,
                country: held?.address?.country,
              })
              if (address) {
                await firebaseAdmin
                  .app()
                  .firestore()
                  .collection('orgs')
                  .doc(String(orgId))
                  .set({ contact: { address } }, { merge: true })
              }
            }
          } catch (error) {
            console.error(
              '[billing/webhook] stamping org identity on the Stripe customer failed',
              orgId,
              stripeCustomerId,
              error,
            )
          }
        }
      }
    }

    // Billing notifications (AGL-259): invoice availability and failed
    // payments reach the org's admins in-app. The org resolves from the
    // Stripe customer mirrored on the org doc.
    if (
      type === 'invoice.finalized' ||
      type === 'invoice.paid' ||
      type === 'invoice.payment_failed' ||
      // The two ways an invoice ends WITHOUT being paid (AGL-3011). They
      // notify nobody and move no revenue — they are here because a plugin
      // that charged a workspace's usage on its own invoice must learn that
      // the invoice will never be paid, and the org resolution that answer
      // needs is this branch's. `notifiesOrgAdmins` below is what keeps them
      // out of the customer-facing half.
      type === 'invoice.voided' ||
      type === 'invoice.marked_uncollectible'
    ) {
      dispatchEntered = true // AGL-2157
      routeHandled = true // AGL-1954
      const customerId = String(object?.customer ?? '')
      // NOT OURS, and it says so (AGL-1954). An invoice with no customer, or
      // one whose customer does not resolve through the `stripeCustomers`
      // index only `writeOrgBilling` stamps, belongs to a tenant storefront
      // or a marketplace sale — the plugins below own those. Naming the
      // reason is what keeps this off the alarm; leaving it unnamed would
      // fire on the most common invoice event we receive.
      if (!customerId) ledger.skip('invoice-has-no-customer')
      if (customerId) {
        // Was `.where('stripeCustomerId', '==', …)` on the orgs collection.
        // That field lives in a subcollection now (AGL-1028), where the same
        // query would need a collection-group index — one the emulator never
        // asks for and production does. This resolves through the
        // `stripeCustomers` mapping doc instead: an O(1) get, no index, and it
        // stops the webhook scanning `orgs` at all.
        const orgId = await findOrgIdByStripeCustomer(customerId)
        if (!orgId) ledger.skip('invoice-customer-is-not-a-workspace')
        if (orgId) {
          // A PLUGIN'S SALE ON THIS CUSTOMER (AGL-4049). The workspace's own
          // card on file paid for something a plugin sells, so the customer
          // resolves here without the charge being Aglyn's. The plugin records
          // it in its own ledger, with its own tax row, and an attempt that
          // fails was answered to the buyer on the spot and leaves nothing
          // owing. So this branch writes no revenue, sends no GA hit, and tells
          // nobody a payment failed or an invoice was withdrawn. Only the paid
          // notice stays: it is the workspace's receipt.
          const pluginSale = isPluginSale(object)
          if (pluginSale) ledger.skip('invoice-is-a-plugin-sale')
          const amount = Number(object?.amount_due ?? object?.amount_paid ?? 0)
          const dollars = (amount / 100).toFixed(2)
          // GA4 revenue (AGL-1561), sent server-side because this is where the
          // authoritative money is. `invoice.paid` ONLY — `finalized` is a
          // bill, not a payment, and `payment_failed` is neither.
          //
          // Fired on EVERY paid invoice, renewals included, which is correct
          // for a subscription business: GA's `purchase` IS revenue, and its
          // built-in "first time purchasers" metric is what answers the GTM
          // plan's "paid conversions". Reporting only first payments would
          // make ARPA and the annual mix unreadable.
          //
          // `transaction_id` is the invoice id, so GA de-duplicates: a Stripe
          // redelivery cannot inflate revenue even if the idempotency claim
          // above is ever bypassed.
          //
          // Fire-and-forget and never allowed to throw — a throw here would
          // un-claim the Stripe event and cause a redelivery, turning a missed
          // analytics hit into a repeated billing side effect.
          // The filable tax record (AGL-1811): gross / tax / net /
          // jurisdiction per transaction, keyed by INVOICE id so a Stripe
          // redelivery restamps one document rather than duplicating a row —
          // the Texas return is the sum of these.
          //
          // `invoice.paid` is the one event authoritative for EVERY charge
          // on Aglyn's own account — initial subscribe, renewal, proration,
          // add-on change, enterprise net-30 — which is why the session's
          // `checkout.session.completed` is deliberately NOT a second
          // source: a subscription checkout always produces an invoice, and
          // recording both would count the sale twice.
          //
          // Scoped to this branch because `findOrgIdByStripeCustomer`
          // resolving IS the "whose charge is this" test: the index is
          // stamped only by `writeOrgBilling`, so a tenant shopper's invoice
          // — same endpoint, same event type — never lands here, and a
          // plugin's sale on a workspace's own customer is `pluginSale`
          // above. AWAITED, unlike the cosmetic writes around it: a lost row
          // here is a wrong tax return, and the doc id makes the redelivery
          // this may cause converge instead of duplicate.
          // ONE decomposition for both consumers below: the tax record and
          // the GA `purchase` read the same gross/tax split, so the two can
          // never drift apart (AGL-1872).
          const revenue =
            type === 'invoice.paid' && !pluginSale
              ? platformInvoiceRevenue(object)
              : null
          // Is this OUR transaction rather than a customer's (AGL-1582)?
          // Checkout stamps it on the SUBSCRIPTION's metadata from a browser
          // we declared ours, so it is present on the renewal too, and it is
          // compared against the one shared constant rather than a truthiness
          // test — an arbitrary metadata value must not read as internal.
          const internalTraffic =
            object?.subscription_details?.metadata?.[INTERNAL_TRAFFIC_PARAM] ===
            INTERNAL_TRAFFIC_VALUE
          if (type === 'invoice.paid') {
            if (revenue) {
              const { invoiceId, ...recorded } = revenue
              await observed()
                .collection('platformRevenue')
                .doc(invoiceId)
                .set({
                  ...recorded,
                  orgId,
                  // Kept on the ledger row so the REFUND can find it. A
                  // refund arrives on a charge, which carries no subscription
                  // metadata, and an internal purchase whose refund shipped
                  // unstamped would be discarded by the filter on the way in
                  // and kept on the way out — netting the reports NEGATIVE by
                  // the rehearsal's value, which is worse than not filtering
                  // at all. Written only when true, so the field's absence
                  // stays the ordinary case.
                  ...(internalTraffic ? { internalTraffic: true } : {}),
                  recordedAt:
                    firebaseAdmin.firestore.FieldValue.serverTimestamp(),
                })
            } else if (!pluginSale) {
              // An invoice this deployment cannot decompose into revenue —
              // a $0 or fully-credited invoice, say. Deliberate, and named
              // so it is not mistaken for a dropped write.
              ledger.skip('invoice-carries-no-platform-revenue')
            }
          }
          if (type === 'invoice.paid' && !pluginSale) {
            // NET of tax (AGL-1872): `amount_paid` became tax-INCLUSIVE the
            // day AGL-1811 landed, and the tax is the Comptroller's money,
            // not revenue — GA reporting it as revenue would overstate by
            // exactly the amount held for the state. Same settlement as the
            // marketplace's AGL-1639: `value` is the platform's own take,
            // and no `tax` param beside it. An untaxed invoice has
            // `taxCents: 0`, so nothing moves for pre-tax history.
            const paidCents = Math.max(
              0,
              Number(object?.amount_paid ?? amount) - (revenue?.taxCents ?? 0),
            )
            // The line that describes the SUBSCRIPTION, not whatever sorted
            // first: an invoice carries proration lines, credits and one-off
            // items, and a mid-cycle switch bills the proration against the
            // OLD price ahead of the new plan (AGL-1640). Falls back to
            // index 0 purely so the item keeps a name when no line states a
            // cadence — the interval itself stays absent in that case.
            const line = selectSubscriptionLine(object) ?? object?.lines?.data?.[0]
            after(() => sendGa4Purchase({
              transactionId: String(object?.id ?? ''),
              value: paidCents / 100,
              currency: String(object?.currency ?? 'usd'),
              // Omitted entirely when the invoice does not say, rather than
              // defaulted to monthly — an invoice excluded from the annual
              // mix beats one miscounted in it.
              billingInterval: billingIntervalFromInvoice(object),
              items: [
                {
                  item_id: String(line?.price?.id ?? 'subscription'),
                  item_name: String(line?.price?.nickname ?? 'Subscription'),
                  item_category: 'subscription',
                  price: paidCents / 100,
                  quantity: 1,
                },
              ],
              // Captured in the browser when checkout started and carried on
              // the subscription metadata; absent on renewals, where the
              // sender falls back to a synthetic id and the revenue is
              // recorded without campaign attribution.
              clientId: object?.subscription_details?.metadata?.ga_client_id,
              stripeCustomerId: customerId,
              internal: internalTraffic,
            }).catch(() => undefined))
          }
          // Billing is org-scoped now (AGL-621/644). Links are frozen at write
          // time, so emit the canonical path; the reader normalizes anything
          // legacy that predates this.
          const invoiceOrg = await observed().collection('orgs').doc(orgId).get()
          const orgSlug = invoiceOrg.get('slug') as string | undefined
          // Tag the INVOICE itself with the workspace (AGL-941).
          //
          // Checkout cannot do this: `subscription_data[metadata]` reaches
          // only the subscription, and a session has no invoice-metadata
          // param at all — which is why the issue's third bullet needed an
          // event rather than a parameter. Doing it here means revenue can be
          // grouped by workspace in the Stripe dashboard, not merely traced
          // back one customer at a time.
          //
          // Invoice metadata stays writable after finalization, so
          // `invoice.finalized` is safe and every invoice gets tagged
          // regardless of which of the three events arrives first (Stripe
          // sends them in an order this must not depend on). Re-tagging an
          // already-tagged invoice writes the same values.
          if (process.env.STRIPE_SECRET_KEY && object?.id) {
            const invoiceTags = new URLSearchParams({
              'metadata[orgId]': orgId,
              ...(orgSlug ? { 'metadata[orgSlug]': orgSlug } : {}),
            })
            // Best-effort, exactly like the customer stamping above: a
            // notification webhook must not 500 over a metadata write, or
            // Stripe redelivers and the admins get notified twice.
            after(() => fetch(`https://api.stripe.com/v1/invoices/${object.id}`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
                'Content-Type': 'application/x-www-form-urlencoded',
              },
              body: invoiceTags.toString(),
            }).catch((error) =>
              console.error(
                '[billing/webhook] tagging the invoice with the org failed',
                orgId,
                object.id,
                error,
              ),
            ))
          }
          // Reaching the admin notification means the invoice resolved to a
          // workspace and every mirror above ran for it. `after()` defers the
          // send, but the DECISION to notify this workspace about this
          // invoice is the durable consequence of the delivery, and it is the
          // one that stops for all three invoice types at once if this branch
          // ever goes quiet.
          // A voided or written-off invoice tells the workspace nothing it
          // wants to hear — it is the withdrawal of a bill, not a new one —
          // so the three notifying events keep the notice and the other two
          // pass straight to the plugin raise below.
          if (
            type === 'invoice.paid' ||
            (!pluginSale &&
              (type === 'invoice.finalized' || type === 'invoice.payment_failed'))
          ) {
            ledger.effect('org-admins-notified')
            // Each event its own copy, naming the workspace (AGL-3432): a paid
            // invoice announced as "available" read as money still owed.
            const notice = invoiceNotice({
              type,
              workspace: billingNoticeWorkspace(invoiceOrg),
              invoice: object,
              org: invoiceOrg.data(),
            })
            after(() => notifyOrgAdmins(orgId, {
              type:
                type === 'invoice.payment_failed'
                  ? 'billing.paymentFailed'
                  : 'billing.invoice',
              ...notice,
              orgId,
              // A failed payment lands on the Update payment method button
              // its body names (AGL-3442).
              link: invoiceNoticeLink(type, orgSlug),
            }))
          }
          // THE PLUGIN'S OWN INVOICE, ANSWERED (AGL-3011).
          //
          // A plugin that bills usage on a one-off invoice needs the
          // outcome of the invoice it asked for, and subscribing it to
          // Stripe directly would be a second webhook to secure, verify and
          // keep in step with this one. So the fact is raised here, once the
          // invoice has resolved to a workspace, carrying the invoice's own
          // metadata — which core does not read. A plugin recognises its own
          // by the `pluginId` it stamped and every other handler ignores it.
          //
          // AWAITED, unlike the notice above: a plugin handler here is where
          // a workspace's overage standing moves, and deferring it past the
          // response would let the gate admit work against a charge whose
          // failure had not landed yet. Handlers are isolated by the
          // registry, so a plugin that throws is logged and never this
          // route's failure.
          const invoiceMetadata = invoiceEventMetadata(object)
          if (type === 'invoice.paid' && invoiceMetadata['siteCareProjectId']) {
            // A Site Care project's own invoice (AGL-3970): the record learns
            // it is paid, and the owner gets the receipt. Idempotent on a
            // redelivery; AWAITED for the same reason as the plugin raise
            // below, and never this route's failure — a missed record is
            // what staff's "Check payments" and the daily reconciliation
            // catch. The plain handle, not `observed()`: the record is
            // written in a transaction, and its effect is named below once
            // that transaction has committed.
            try {
              const outcome = await recordSiteCareProjectPayment(firebaseAdmin.app().firestore(), {
                orgId,
                invoiceId: String(object?.id ?? ''),
                metadata: invoiceMetadata,
                amountPaidCents: Math.max(0, Number(object?.amount_paid ?? 0)),
                paidOutOfBand: object?.paid_out_of_band === true,
              })
              if (outcome === 'recorded') ledger.effect('site-care-project-paid')
            } catch (projectError) {
              console.error('site care project payment not recorded', projectError)
            }
          }
          // A WEBSITE BUILD FEE, PAID (AGL-4244). The checkout put it on the
          // subscription's FIRST invoice and named its source on the
          // subscription's metadata; that invoice being paid is the fee
          // being paid. Renewals carry the same metadata and are skipped by
          // their `billing_reason`. Idempotent on a redelivery; never this
          // route's failure, and the checkout re-checks a fee's invoice in
          // Stripe before it would ever charge it again.
          const subscriptionMetadata = (object?.subscription_details?.metadata ?? {}) as Record<
            string,
            unknown
          >
          const buildFeeSource =
            type === 'invoice.paid' && object?.billing_reason === 'subscription_create'
              ? parseBuildFeeSourceKey(subscriptionMetadata[BUILD_FEE_METADATA.source])
              : null
          if (buildFeeSource && Number(subscriptionMetadata[BUILD_FEE_METADATA.cents] ?? 0) > 0) {
            try {
              const outcome = await recordBuildFeePayment(firebaseAdmin.app().firestore(), {
                orgId,
                source: buildFeeSource,
                invoiceId: String(object?.id ?? ''),
                subscriptionId:
                  typeof object?.subscription === 'string' ? object.subscription : null,
              })
              if (outcome === 'recorded') ledger.effect('build-fee-paid')
            } catch (buildFeeError) {
              console.error('website build fee payment not recorded', buildFeeError)
            }
          }
          if (type === 'invoice.paid') {
            await runPluginEventHandlers('billing.invoice.paid', {
              orgId,
              invoiceId: String(object?.id ?? ''),
              amountPaidCents: Math.max(0, Number(object?.amount_paid ?? 0)),
              currency: String(object?.currency ?? 'usd'),
              // Stripe's own flag for an invoice marked paid with no charge
              // behind it. A plugin counting payment history must not count
              // one: it is a staff action, not money moving.
              paidOutOfBand: object?.paid_out_of_band === true,
              metadata: invoiceMetadata,
            })
          }
          if (type === 'invoice.payment_failed' && !pluginSale) {
            /*
             * AND STAFF HEAR IT TOO (AGL-3267), beside the workspace's own
             * dunning notice above and deliberately not instead of it.
             *
             * Same event, two audiences, two different actions: the customer
             * is told to fix their card, staff are told a paying workspace is
             * about to stop paying. That is why this is `staff.paymentFailed`
             * and not a second recipient on `billing.paymentFailed` — one
             * switch must not silence both, and the staff feed must not
             * inherit a customer's billing preferences.
             *
             * The amount is in the body because it is the whole triage: a
             * failed $12 invoice and a failed $1,200 one get different
             * attention on the same morning.
             */
            // ONE ping per held workspace, not one per card (AGL-3767). A
            // workspace on an automatic payment-fraud hold has already raised
            // its one alert with every charge on its row; a card tester's
            // next attempts are the same event, not five more.
            const fraudHeld = await isPaymentFraudHeld(observed(), orgId).catch(() => false)
            if (fraudHeld) ledger.skip('staff-payment-failed-collapsed-into-fraud-hold')
            if (!fraudHeld) {
              try {
                await notifyStaff({
                  type: 'staff.paymentFailed',
                  title: NOTIFICATION_TYPE_LABELS['staff.paymentFailed'],
                  // `orgSlug` is already in hand from the read above, so the
                  // line costs no extra Firestore hit; the id is the fallback
                  // when the workspace has no slug.
                  body: `${orgSlug ?? orgId} failed a $${dollars} payment.`,
                  link: buildRoute(Route.ADMIN_ORG_DETAIL, { orgId: String(orgId) }),
                })
              } catch (staffError) {
                console.error('staff payment-failed notification skipped', staffError)
              }
            }
            await runPluginEventHandlers('billing.invoice.failed', {
              orgId,
              invoiceId: String(object?.id ?? ''),
              amountDueCents: Math.max(0, Number(object?.amount_due ?? 0)),
              metadata: invoiceMetadata,
            })
          }
          if (
            !pluginSale &&
            (type === 'invoice.voided' || type === 'invoice.marked_uncollectible')
          ) {
            await runPluginEventHandlers('billing.invoice.closed', {
              orgId,
              invoiceId: String(object?.id ?? ''),
              reason: type === 'invoice.voided' ? 'voided' : 'uncollectible',
              metadata: invoiceMetadata,
            })
            // A sign-up whose first charge never went through (AGL-3766):
            // Stripe expires the `incomplete` subscription and voids its
            // opening invoice. Nothing was ever counted as revenue for it and
            // the workspace never left Free, so there is nothing to alert on —
            // but it is a decision, named so it never reads as inert.
            if (invoiceClosedBeforeFirstPayment(object)) {
              ledger.skip('invoice-closed-before-first-payment')
            } else {
              // Revenue the books expected that is not coming (AGL-3377).
              // The alert IS this branch's effect: without it in the ledger the
              // delivery reads as inert and the operator gets a second email
              // saying no handler acted, beside the one this just sent.
              const closedAlert = await raiseOperatorAlert('billing.platformInvoiceUncollectible', {
                dedupeKey: `${String(object?.id ?? '')}:${type}`,
                context: {
                  invoiceId: String(object?.id ?? ''),
                  orgId,
                  // Off the org document already read for the slug above
                  // (AGL-3432); blank when it has no name.
                  orgName: String(invoiceOrg.get('name') ?? '').trim(),
                  status: type === 'invoice.voided' ? 'voided' : 'uncollectible',
                  amount: formatOperatorAlertAmount(
                    Number(object?.amount_due ?? 0),
                    String(object?.currency ?? 'usd'),
                  ),
                },
                orgId,
              })
              if (closedAlert.outcome === 'undelivered') {
                ledger.skip('invoice-closed-alert-undelivered')
              } else {
                ledger.effect('operator-told-invoice-closed')
              }
            }
          }
        }
      }
    }


    // THE DEFAULT PAYMENT METHOD, MIRRORED TO PLUGINS (AGL-3011).
    //
    // A plugin that extends credit between invoices needs to know what the
    // workspace's default payment method IS — not merely that one exists.
    // Bank debits take days to settle, so a bound on unpaid usage cannot
    // hold against one; a card settles now.
    //
    // All three events answer the same question, and none of them answers it
    // on its own: an attached method is not necessarily the default, and
    // `customer.updated` sends the default as a bare id. So each one is
    // followed by ONE read of the customer with the default expanded, and
    // the answer to that read is what is raised.
    //
    // Silence when the read cannot be made, deliberately. The raise is a
    // positive statement about the workspace's standing, and a guess of
    // "no default" would refuse a paying workspace's usage over a network
    // failure of ours. Leaving the standing where it was is the honest
    // answer to "we do not know".
    // THE CREDIT CARD FEE ON A RENEWAL. A renewal's invoice is created as a
    // draft and Stripe waits about an hour before finalizing it; this is the
    // window in which a line can still be added. `addCreditCardFeeToRenewal`
    // decides everything (fee on, renewal, credit card, address, Aglyn's own
    // plan) and is idempotent. A fee that cannot be added is logged, never
    // thrown: the invoice then charges the listed price, which is lawful,
    // and a redelivery must not loop on it.
    //
    // `invoice.created` is NOT yet in the destination's events: it is added
    // to `WEBHOOK_EVENTS` (tools/scripts/lib/stripe-webhook-health.mjs),
    // `REQUIRED_WEBHOOK_EVENTS` and the live destination together, on the day
    // `CREDIT_CARD_FEE.startsOn` is set, so the health check never reports it
    // missing while the fee is off.
    if (type === 'invoice.created') {
      dispatchEntered = true // AGL-2157
      routeHandled = true // AGL-1954
      const stripeSecret = process.env.STRIPE_SECRET_KEY
      if (!stripeSecret) ledger.skip('credit-card-fee-stripe-not-configured')
      if (stripeSecret) {
        const outcome = await addCreditCardFeeToRenewal(object, { secretKey: stripeSecret })
        if (outcome.kind === 'added') ledger.effect('credit-card-fee-added-to-renewal')
        if (outcome.kind === 'skipped') ledger.skip(`credit-card-fee-${outcome.reason}`)
        if (outcome.kind === 'failed') {
          console.error('[billing/webhook] credit card fee not added to the renewal', {
            invoice: object?.id,
            error: outcome.error,
          })
          ledger.skip('credit-card-fee-failed')
        }
        // An invoice that now carries the fee is charged HERE, by our own
        // PaymentIntent that flags the fee as a surcharge (Visa 5.5.1.7;
        // Stripe cannot flag it on an invoice's own payment). It is
        // finalized with Stripe's collection off; a payment that does not
        // succeed credits the fee off and hands the invoice back to Stripe,
        // which charges and retries the listed price as usual. Also run on a
        // redelivery ("already-added", "not-a-draft") so a run cut short
        // mid-way is finished, never left open with collection off.
        const settle =
          outcome.kind === 'added' ||
          (outcome.kind === 'skipped' && (outcome.reason === 'already-added' || outcome.reason === 'not-a-draft'))
        if (settle && typeof object?.id === 'string') {
          const settled = await settleRenewalCardFee(object.id, { secretKey: stripeSecret })
          if (settled.kind === 'paid') ledger.effect('credit-card-fee-renewal-paid')
          if (settled.kind === 'fee-removed') ledger.effect('credit-card-fee-removed-from-renewal')
          if (settled.kind === 'skipped') ledger.skip(`credit-card-fee-settle-${settled.reason}`)
          if (settled.kind === 'failed') {
            console.error('[billing/webhook] credit card fee renewal not settled', {
              invoice: object.id,
              error: settled.error,
            })
            ledger.skip('credit-card-fee-settle-failed')
          }
        }
      }
    }

    if (
      type === 'customer.updated' ||
      type === 'payment_method.attached' ||
      type === 'payment_method.detached'
    ) {
      dispatchEntered = true // AGL-2157
      routeHandled = true // AGL-1954
      const customerId =
        type === 'customer.updated'
          ? String(object?.id ?? '')
          : String(
              (typeof object?.customer === 'string' ? object.customer : '') ||
                // A detached method reports its customer as null and leaves
                // the id it left in `previous_attributes`, so the org can
                // still be resolved for the event that most needs it.
                (typeof event?.data?.previous_attributes?.customer === 'string'
                  ? event.data.previous_attributes.customer
                  : '') ||
                '',
            )
      if (!customerId) ledger.skip('payment-method-event-has-no-customer')
      if (customerId) {
        const orgId = await findOrgIdByStripeCustomer(customerId)
        if (!orgId) ledger.skip('payment-method-customer-is-not-a-workspace')
        // A NEW DEFAULT REACHES THE SUBSCRIPTION (AGL-3442).
        //
        // Stripe's portal payment-method flow, which Billing's "Update
        // payment method" button opens, sets only the CUSTOMER's default. The
        // subscription carries its own, which wins, so without this the
        // customer is told the payment method is updated while the next retry
        // charges the card that failed. Done here because every route to a
        // new default arrives here, and before the plugins are told what the
        // default is. Idempotent, so a redelivery is harmless.
        const newDefault =
          orgId && type === 'customer.updated'
            ? defaultPaymentMethodChange(
                object,
                event?.data?.previous_attributes,
              )
            : null
        const stripeSecret = process.env.STRIPE_SECRET_KEY
        if (newDefault && stripeSecret) {
          const outcome = await moveSubscriptionsOntoDefault(
            stripeSecret,
            customerId,
            newDefault,
          )
          if (!outcome || outcome.failed.length) {
            // LOUD: the customer believes the new card is the one billed.
            console.error(
              '[billing/webhook] subscription not moved onto the new default payment method',
              { orgId, failed: outcome?.failed ?? 'subscriptions unreadable' },
            )
          }
          if (outcome?.moved.length) {
            ledger.effect('subscriptions-moved-onto-the-new-default')
          }
        }
        if (orgId) {
          const defaultType = await readDefaultPaymentMethodType(customerId)
          if (defaultType === undefined) {
            ledger.skip('payment-method-default-could-not-be-read')
          } else {
            ledger.effect('plugins-told-the-default-payment-method')
            await runPluginEventHandlers('billing.paymentMethod.changed', {
              orgId,
              defaultType,
            })
          }
        }
      }
    }

    // GA4 `refund` for OUR subscription revenue (AGL-1850). The `purchase`
    // above fires on every paid invoice, so without this GA revenue could
    // only ever go up — a refunded invoice stayed on the books forever and
    // GA drifted from Stripe by exactly the refund volume.
    //
    // The claiming discrimination is the same double test the `purchase`
    // uses, because `charge.refunded` arrives on this endpoint for tenant
    // storefront orders and marketplace sales too: the charge must belong to
    // an INVOICE (a subscription charge carries one; a storefront session's
    // or a hosted marketplace sale's does not), and its customer must resolve
    // through the `stripeCustomers` index that only `writeOrgBilling` stamps.
    // The marketplace's own full-refund reversal lives in its webhook section
    // and reports platform-net under the session or invoice id; a sale paid
    // from the card on file is told apart by `isPluginSale`, so nothing is
    // reported twice.
    //
    // `transaction_id` is the INVOICE id — the same id the original
    // `purchase` reported — which is what tells GA to net the two rather
    // than record a second transaction.
    //
    // Stripe's `amount_refunded` is CUMULATIVE across partial refunds, and
    // GA refund values are additive, so sending it verbatim would
    // double-report every earlier partial. The AGL-1811 `platformRevenue`
    // row for the invoice carries the running `refundedCents`, making the
    // DELTA computable and the tax record refund-aware in the same write.
    // An invoice from before AGL-1811 has no row: for those, only a FULL
    // refund reports (`refunded: true`, the cumulative total, once) — a
    // partial-only refund on a pre-AGL-1811 invoice stays unreported rather
    // than guessed.
    if (type === 'charge.refunded') {
      dispatchEntered = true // AGL-2157
      routeHandled = true // AGL-1954
      const invoiceId =
        typeof object?.invoice === 'string'
          ? object.invoice
          : String(object?.invoice?.id ?? '')
      const customerId = String(object?.customer ?? '')
      const refundedCents = Number(object?.amount_refunded ?? 0)
      // NOT OURS, and it says so (AGL-1954). The double test below is the
      // claiming rule this branch has always used: a subscription charge
      // carries an INVOICE and a customer that resolves through
      // `stripeCustomers`; a storefront order's or marketplace sale's charge
      // carries neither, and the plugins own those. Refunds are the single
      // most common event type on this endpoint that we correctly do nothing
      // with, so an unnamed no-op here would be the loudest false alarm.
      //
      // A plugin's sale paid from the workspace's card on file (AGL-4049) has
      // both, so it says whose it is on the charge itself. Its plugin reports
      // the refund, in its own accounting.
      const pluginSaleCharge = isPluginSale(object)
      if (pluginSaleCharge) ledger.skip('refund-is-a-plugin-sale')
      if (!pluginSaleCharge && !(invoiceId && customerId && refundedCents > 0)) {
        ledger.skip('refund-is-not-a-subscription-charge')
      }
      if (!pluginSaleCharge && invoiceId && customerId && refundedCents > 0) {
        const orgId = await findOrgIdByStripeCustomer(customerId)
        if (!orgId) ledger.skip('refund-customer-is-not-a-workspace')
        if (orgId) {
          const revenueRef = observed()
            .collection('platformRevenue')
            .doc(invoiceId)
          const revenueSnapshot = await revenueRef.get()
          const previousCents = Number(
            revenueSnapshot.get('refundedCents') ?? 0,
          )
          const deltaCents = refundedCents - previousCents
          if (revenueSnapshot.exists && deltaCents > 0) {
            // AWAITED like the revenue row itself: a lost stamp here means
            // the next partial refund re-reports this one.
            await revenueRef.set(
              {
                refundedCents,
                refundRecordedAt:
                  firebaseAdmin.firestore.FieldValue.serverTimestamp(),
              },
              { merge: true },
            )
            // The delta is a GROSS delta — Stripe refunds tax alongside the
            // charge — while the `purchase` reported NET of tax (AGL-1872).
            // Scale by the row's own net/gross ratio so a full refund nets
            // exactly what the purchase put in; a pre-tax row has
            // `taxCents: 0` and scales by 1.
            const rowGrossCents = Number(revenueSnapshot.get('grossCents') ?? 0)
            const rowTaxCents = Number(revenueSnapshot.get('taxCents') ?? 0)
            const netDeltaCents =
              rowGrossCents > 0 && rowTaxCents > 0
                ? Math.round(
                    (deltaCents * (rowGrossCents - rowTaxCents)) /
                      rowGrossCents,
                  )
                : deltaCents
            after(() => sendGa4Refund({
              transactionId: invoiceId,
              value: netDeltaCents / 100,
              currency: String(object?.currency ?? 'usd'),
              items: [],
              // No browser is present at refund time and the charge carries
              // no ga_client_id; the synthesized customer id keeps the
              // reversal on the same synthetic user a renewal's purchase
              // falls back to.
              stripeCustomerId: customerId,
              // Read off the ledger row the purchase wrote (AGL-1582) — the
              // charge itself cannot say, and a reversal must be filtered
              // exactly as its purchase was or the netting goes negative.
              internal: revenueSnapshot.get('internalTraffic') === true,
            }).catch(() => undefined))
          } else if (!revenueSnapshot.exists && object?.refunded === true) {
            // A pre-AGL-1811 invoice has no row to stamp; the GA reversal IS
            // the whole consequence of this delivery, and it is a real one.
            ledger.effect('ga-refund-reported')
            after(() => sendGa4Refund({
              transactionId: invoiceId,
              value: refundedCents / 100,
              currency: String(object?.currency ?? 'usd'),
              items: [],
              stripeCustomerId: customerId,
            }).catch(() => undefined))
          } else {
            // The row exists and the cumulative total has not moved — a
            // redelivery of a refund already recorded, which SHOULD converge
            // to nothing. Deliberate, named, and not an alarm.
            ledger.skip('refund-already-recorded')
          }
        }
      }
    }

    // Card disputes against AGLYN'S OWN subscription revenue (AGL-2120).
    //
    // `charge.dispute.created` / `.closed` have been SUBSCRIBED since AGL-1787
    // and both were handled only inside the commerce and marketplace plugins,
    // which self-select by finding a storefront order or a marketplace
    // purchase for the charge. A chargeback against an Aglyn *subscription*
    // invoice matches neither, so it fell through every branch on this
    // endpoint and produced nothing: the `platformRevenue` row kept its full
    // `netCents` while the money had been pulled back, so the Texas return
    // over-reported by the disputed amount; GA revenue was never netted; and
    // no surface anywhere told staff a paying customer had disputed a charge.
    // The refund path directly beside this one does all three.
    //
    // WHY A QUERY AND NOT AN OWNERSHIP TEST. A Stripe Dispute carries
    // `charge` and `payment_intent`, and no `customer` and no `invoice`, so
    // `findOrgIdByStripeCustomer` — the discriminator every other branch on
    // this route uses — has nothing to read. `platformRevenue` only ever
    // holds invoices whose customer already resolved through that index, so
    // finding a row there IS the "is this ours" test, and a tenant
    // storefront's or marketplace buyer's dispute finds none and falls
    // through to the plugins exactly as before.
    //
    // WHY `refundedCents` AND `chargedBackCents` BOTH. This mirrors the order
    // model AGL-1787 already established (the commerce plugin's
    // `model/site-member-purchases.ts`):
    // the reversal lands in `refundedCents` because that is the field the
    // return reads and a lost dispute reverses money precisely as a refund
    // does, and `chargedBackCents` records how much of it the BANK took
    // rather than the merchant choosing to — the two are not the same event
    // and a return preparer needs to tell them apart.
    //
    // Only `closed` with `status === 'lost'` moves money. `created` moves
    // none — it is recorded purely so staff learn about an open dispute while
    // the evidence window is still open, which is the only window in which
    // anything can be done about it.
    //
    // WHAT THIS BRANCH CANNOT DECIDE ON ITS OWN (AGL-2429). "No
    // `platformRevenue` row matched" has two completely different meanings —
    // a storefront or marketplace chargeback the plugins own (routine, and
    // the overwhelmingly common one), or a dispute that NOTHING handles.
    // Until the handlers could say which, this endpoint answered 200 and
    // wrote nothing for both, so the second was invisible: money left the
    // account, no revenue row moved, no tax figure changed, and no surface
    // said so. A dispute set here is decided AFTER dispatch, where the
    // handlers' claim is finally known.
    let unattributedDispute: Record<string, unknown> | null = null
    if (type === 'charge.dispute.created' || type === 'charge.dispute.closed') {
      dispatchEntered = true // AGL-2157
      routeHandled = true // AGL-1954
      const disputeId = String(object?.id ?? '')
      const paymentIntentId =
        typeof object?.payment_intent === 'string'
          ? object.payment_intent
          : String(object?.payment_intent?.id ?? '')
      const chargeId =
        typeof object?.charge === 'string'
          ? object.charge
          : String(object?.charge?.id ?? '')
      const disputedCents = Math.max(0, Number(object?.amount ?? 0))
      const lost = type === 'charge.dispute.closed' && object?.status === 'lost'
      const revenueCollection = observed().collection('platformRevenue')
      // Payment intent first, charge second — an invoice records both, but a
      // pre-AGL-2120 row records neither, so a miss is expected on history
      // and is reported rather than treated as "not ours".
      let revenueDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null
      for (const [field, value] of [
        ['paymentIntentId', paymentIntentId],
        ['chargeId', chargeId],
      ] as const) {
        if (revenueDoc || !value) continue
        const found = await revenueCollection
          .where(field, '==', value)
          .limit(1)
          .get()
        revenueDoc = found.docs[0] ?? null
      }
      if (revenueDoc) {
        const orgId = String(revenueDoc.get('orgId') ?? '')
        // A DISPUTE IS A FACT A PLUGIN MAY NEED (AGL-3011). A plugin
        // extending credit against a card reads an opened dispute as the
        // moment payment trust dropped, and it must read it while the
        // evidence window is still open — which is `created`, not `closed`.
        // Raised only where the charge resolved to a workspace, because a
        // plugin cannot act on a dispute it cannot attribute.
        if (type === 'charge.dispute.created' && orgId) {
          await runPluginEventHandlers('billing.dispute.opened', {
            orgId,
            chargeId: chargeId || '',
            invoiceId: revenueDoc.id || null,
            amountCents: disputedCents,
          })
        }
        if (lost) {
          // The row's own reversal total, not a blind add: `refundedCents`
          // is CUMULATIVE (the refund branch above maintains it the same
          // way), so a dispute redelivery must converge rather than
          // double-count. Keyed by dispute id so a partially refunded and
          // then disputed invoice sums both without either reversal
          // swallowing the other.
          const alreadyChargedBack = Number(
            revenueDoc.get('chargedBackCents') ?? 0,
          )
          const previousDisputeId = String(revenueDoc.get('disputeId') ?? '')
          const deltaCents =
            previousDisputeId === disputeId
              ? 0
              : disputedCents - alreadyChargedBack
          if (deltaCents > 0) {
            // AWAITED like the revenue row itself — a lost stamp here is a
            // wrong tax return, which is the whole point of this branch.
            await revenueDoc.ref.set(
              {
                refundedCents:
                  Number(revenueDoc.get('refundedCents') ?? 0) + deltaCents,
                chargedBackCents: alreadyChargedBack + deltaCents,
                disputeId,
                disputeReason: String(object?.reason ?? ''),
                refundRecordedAt:
                  firebaseAdmin.firestore.FieldValue.serverTimestamp(),
              },
              { merge: true },
            )
            // Net GA by the same GROSS→NET scaling the refund branch uses,
            // so a lost dispute and a full refund of the same invoice move
            // GA revenue by the same amount. `transaction_id` is the INVOICE
            // id — the id the original `purchase` reported — which is what
            // makes GA net the two instead of recording a second sale.
            const rowGrossCents = Number(revenueDoc.get('grossCents') ?? 0)
            const rowTaxCents = Number(revenueDoc.get('taxCents') ?? 0)
            const netDeltaCents =
              rowGrossCents > 0 && rowTaxCents > 0
                ? Math.round(
                    (deltaCents * (rowGrossCents - rowTaxCents)) /
                      rowGrossCents,
                  )
                : deltaCents
            after(() => sendGa4Refund({
              transactionId: revenueDoc.id,
              value: netDeltaCents / 100,
              currency: String(object?.currency ?? 'usd'),
              items: [],
              stripeCustomerId: String(
                revenueDoc.get('stripeCustomerId') ?? '',
              ),
              // Same row, same reason as the refund branch (AGL-1582).
              internal: revenueDoc.get('internalTraffic') === true,
            }).catch(() => undefined))
          }
          // Money taken back from a paying workspace, which keeps its plan
          // until a person decides otherwise (AGL-3377). Once per dispute.
          // The workspace is named as well as numbered (AGL-3432): one read,
          // on a lost dispute only. A failed read leaves the id alone, and a
          // row attributed to no workspace says so.
          const orgName = orgId
            ? String(
                (
                  await observed()
                    .collection('orgs')
                    .doc(orgId)
                    .get()
                    .catch(() => null)
                )?.get('name') ?? '',
              ).trim()
            : 'unknown'
          await raiseOperatorAlert('billing.platformDisputeLost', {
            dedupeKey: disputeId || chargeId || revenueDoc.id,
            context: {
              disputeId,
              invoiceId: revenueDoc.id,
              orgId,
              orgName,
              reason: String(object?.reason ?? '') || 'no reason given',
              amount: formatOperatorAlertAmount(
                disputedCents,
                String(object?.currency ?? 'usd'),
              ),
            },
            ...(orgId ? { orgId } : {}),
          })
        }
        // Every platform dispute reaches staff, won or lost — `created` is
        // the actionable one and `closed` is the outcome. Best-effort: a
        // failed audit append must not 500 a billing webhook.
        await addAdminAudit(observed(), {
          actorUid: 'system:stripe-webhook',
          action:
            type === 'charge.dispute.created'
              ? 'billing.disputeOpened'
              : 'billing.disputeClosed',
          target: orgId
            ? `orgs/${orgId}`
            : `platformRevenue/${revenueDoc.id}`,
          reason:
            type === 'charge.dispute.created'
              ? `Card dispute opened against subscription invoice ${revenueDoc.id} — answer it in Stripe before the evidence deadline; an unanswered dispute is decided for the cardholder.`
              : `Card dispute ${String(object?.status ?? 'closed')} on subscription invoice ${revenueDoc.id}${lost ? ' — the money has been reversed and the revenue row adjusted.' : ' — nothing was reversed.'}`,
          before: null,
          after: {
            disputeId,
            invoiceId: revenueDoc.id,
            orgId: orgId || null,
            status: String(object?.status ?? ''),
            disputeReason: String(object?.reason ?? ''),
            disputedCents,
            chargeId: chargeId || null,
            evidenceDueBy: Number(object?.evidence_details?.due_by ?? 0) || null,
          },
          at: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
        })
          .catch(() => undefined)
      } else if (paymentIntentId || chargeId) {
        // No row matched. This is the ORDINARY answer for a storefront or
        // marketplace chargeback — the plugins below own those, and their
        // handlers self-select on the same charge — so nothing is written to
        // `adminAudit` HERE: an entry per storefront chargeback would bury
        // the platform ones this branch exists to surface, and a muted alert
        // is worth less than no alert at all.
        //
        // But one shape here is genuinely ours and gets no owner anywhere:
        // an invoice paid before AGL-2120 stored no `chargeId` /
        // `paymentIntentId` and can never be matched however plainly it is a
        // subscription charge, and a LOST chargeback against a paid BOOKING
        // is left unclaimed whenever the merchant's share could not be pulled
        // back (the bookings plugin claims it once the transfer reversal
        // lands, AGL-3363). Those used to leave nothing but a log line that
        // no alerting reads.
        //
        // So the decision is DEFERRED rather than made here: the plugins now
        // report whether they recognised the event (AGL-2429), and the
        // resolution happens after dispatch, once that answer exists. Only
        // the two ACTIONABLE outcomes are parked — `lost`, where the money
        // is already gone, and `created`, where the evidence window is still
        // open. A `won` or `warning_closed` dispute nobody claimed moved no
        // money and needs no one woken up.
        if (lost || type === 'charge.dispute.created') {
          unattributedDispute = {
            disputeId,
            paymentIntentId: paymentIntentId || null,
            chargeId: chargeId || null,
            disputedCents,
            currency: String(object?.currency ?? 'usd'),
            status: String(object?.status ?? ''),
            disputeReason: String(object?.reason ?? ''),
            evidenceDueBy: Number(object?.evidence_details?.due_by ?? 0) || null,
            lost,
          }
        }
        if (lost) {
          console.warn('[billing/webhook] lost dispute matched no revenue row', {
            disputeId,
            paymentIntentId: paymentIntentId || null,
            chargeId: chargeId || null,
            disputedCents,
          })
        }
        if (!unattributedDispute) {
          // `won` or `warning_closed`, claimed by nobody. The comment above
          // spells out why nobody is woken: no money moved. That is a
          // DECISION, so it is named rather than left to look like a
          // dropped write (AGL-1954).
          ledger.skip('dispute-closed-without-loss')
        }
      } else {
        // A dispute carrying neither a payment intent nor a charge — nothing
        // to join on in any direction. Nothing to do, said out loud.
        ledger.skip('dispute-carries-no-charge-reference')
      }
    }

    /*==========================================
     * A WORKSPACE'S OWN FAILED CHARGE, READ FOR FRAUD (AGL-3767).
     *
     * `invoice.payment_failed` says a bill went unpaid; only the CHARGE says
     * why — Radar's outcome and risk level, Stripe's own fraud report, and
     * the card's fingerprint, which is what tells one customer retrying one
     * card from a tester cycling through a list. So every failed charge
     * that resolves to a workspace is kept on its `paymentFraudHolds` doc,
     * and the hold is asked for when:
     *
     *  - Radar BLOCKED it at `highest` risk, or Stripe reported it
     *    `fraudulent`; or
     *  - 3+ distinct cards have now failed on the workspace within 30 min.
     *
     * Only charges whose customer resolves through `stripeCustomers` — the
     * index only a workspace's own billing stamps. A shopper's failed charge
     * on a storefront resolves to nothing and is named as a skip.
     *=========================================*/
    if (type === 'charge.failed') {
      dispatchEntered = true // AGL-2157
      routeHandled = true // AGL-1954
      const customerId =
        typeof object?.customer === 'string'
          ? object.customer
          : String(object?.customer?.id ?? '')
      const orgId = customerId
        ? await findOrgIdByStripeCustomer(customerId).catch(() => null)
        : null
      if (!orgId) {
        ledger.skip('failed-charge-is-not-a-workspace-charge')
      } else {
        const nowMs = Date.now()
        const evidence = chargeEvidence(object, nowMs)
        const failure = await recordWorkspaceChargeFailure(
          observed(),
          orgId,
          evidence,
          nowMs,
        )
        // Written in a transaction, which the observed handle cannot see —
        // so the effect is named here, after it commits (AGL-1954).
        if (failure.added) ledger.effect('workspace-charge-failure-recorded')
        else ledger.skip('failed-charge-already-recorded')
        const trigger =
          chargeFraudTrigger(evidence) ??
          (failure.cycling.matched ? 'card-cycling' : null)
        if (failure.added && trigger) {
          const hold = await placePaymentFraudHold({
            firestore: observed(),
            orgId,
            trigger,
            charges: failure.recent,
            livemode: event?.livemode === true,
            nowMs,
          })
          if (hold.outcome === 'held') ledger.effect('payment-fraud-hold-placed')
          else if (hold.outcome === 'alert-only') ledger.effect('payment-fraud-alert-raised')
          else ledger.skip(`payment-fraud-hold-${hold.outcome}`)
        }
      }
    }

    /*==========================================
     * STRIPE'S FRAUD SIGNALS (AGL-3356, AGL-3360).
     *
     * An issuer's early fraud warning, a Radar review and a dispute each say
     * a card may not be its holder's. The 9/26 fraud paid for Pro on exactly
     * such a card. WHOSE card decides where the signal goes:
     *
     * - A WORKSPACE's own charge (its subscription, its AI overage): an
     *   urgent row in the abuse queue naming the workspace, the charge and
     *   the amount, linking the org's Subscription card, staff notified once
     *   — `recordPaymentFraudSignal`.
     * - A SITE's own sale — a destination charge to the seller's connected
     *   account (storefront, booking, membership, marketplace): the plugin
     *   that sold it puts the signal on its own record and tells the site's
     *   managers (dispatch below), and the seller's ledger counts it. Staff
     *   hear only when that ledger shows the seller-fraud PATTERN —
     *   `recordSellerFraudSignal` — never per signal: a shopper's stolen card
     *   is the merchant's to handle.
     * - A charge that is neither: filed as before, saying so, because a
     *   warning or review nobody owns is still worth a look. A dispute that
     *   is neither is left to the platform-fault branch below.
     *
     * A NEW early fraud warning or Radar review on a WORKSPACE's own charge
     * also gets the platform's own answer (AGL-3767): an `actionable`
     * warning is refunded in full as fraudulent and the subscriptions
     * canceled — a refunded charge cannot then become a dispute — and the
     * automatic security hold is asked for. A seller's sale is never
     * refunded here; merchants and staff decide those.
     *=========================================*/
    let sellerFraudSignal: {
      signal: PaymentFraudSignal
      sellerAccountId: string
    } | null = null
    if (
      type === 'radar.early_fraud_warning.created' ||
      type === 'review.opened' ||
      type === 'charge.dispute.created'
    ) {
      dispatchEntered = true // AGL-2157
      routeHandled = true // AGL-1954
      const kind: PaymentFraudSignalKind =
        type === 'radar.early_fraud_warning.created'
          ? 'early-fraud-warning'
          : type === 'review.opened'
            ? 'radar-review'
            : 'dispute'
      const refOf = (value: unknown) =>
        typeof value === 'string'
          ? value
          : String((value as { id?: unknown } | null)?.id ?? '')
      const chargeId = refOf(object?.charge)
      const paymentIntentId = refOf(object?.payment_intent)
      const connectAccount =
        typeof event?.account === 'string' && event.account ? event.account : null
      const subject = await fraudSignalSubject(observed(), {
        chargeId,
        paymentIntentId,
        connectAccount,
      })
      const orgId = subject.orgId
      const disputeAmount = Number(object?.amount)
      const signal: PaymentFraudSignal = {
        kind,
        stripeObjectId: String(object?.id ?? event?.id ?? ''),
        chargeId: chargeId || null,
        paymentIntentId: paymentIntentId || null,
        orgId,
        // The dispute names its own amount; the other two do not.
        amountCents:
          kind === 'dispute' && Number.isFinite(disputeAmount)
            ? disputeAmount
            : subject.amountCents,
        currency: String(object?.currency ?? subject.currency ?? 'usd'),
        detail: String(
          object?.fraud_type ?? object?.reason ?? object?.opened_reason ?? '',
        ),
        checks: subject.checks,
        livemode: event?.livemode === true,
      }
      if (subject.sellerAccountId) {
        // Counted after dispatch, once the plugins have said whose sale it
        // was.
        sellerFraudSignal = { signal, sellerAccountId: subject.sellerAccountId }
      }
      if (orgId || (!subject.sellerAccountId && kind !== 'dispute')) {
        const filed = await recordPaymentFraudSignal(signal, {
          firestore: observed(),
          notifyRisk: notifyRiskEvent,
          ...(orgId && !subject.sellerAccountId && !connectAccount
            ? {
                respond: workspaceFraudSignalResponder({
                  firestore: observed(),
                  actionable: object?.actionable === true,
                  connectAccount,
                  sellerAccountId: subject.sellerAccountId,
                }),
              }
            : {}),
        })
        // The row is written in a transaction the observed handle cannot
        // see, so the filing is named here (AGL-1954).
        ledger.effect('fraud-signal-filed')
        if (filed.response) ledger.effect('fraud-signal-answered')
      } else if (!subject.sellerAccountId) {
        // Neither a workspace's charge nor a seller's; the platform-fault
        // branch below reports it if no plugin claims it. Said out loud.
        ledger.skip('dispute-is-not-a-workspace-charge')
      }
    }

    // Plugin-owned sections (AGL-418): commerce orders/carts/drafts/
    // reservations/subscriptions, booking payments, and marketplace
    // purchases now live in their plugins and register through
    // registerBillingWebhookHandler. Handlers self-select on the event
    // metadata and errors propagate — a throw still 500s so Stripe
    // redelivers, matching the old inline behavior.
    await serverPluginLoader.ensureAll(['consoleApi'])
    // AGL-2157, and the ORDER here is the point: `ensureAll` throwing means
    // the plugin surfaces never loaded, so no plugin handler ran and the
    // claim is safe to release. The flag flips only once dispatch is about
    // to begin.
    dispatchEntered = true
    const dispatch = await runBillingWebhookHandlers({
      type,
      object,
      event,
      requestHost: headers['host'],
    })

    // THE SELLER'S LEDGER (AGL-3360), after dispatch so the plugins that
    // recognised the sale have named its site. The merchant has been told on
    // its own record by now; staff hear only if this crosses the pattern.
    if (sellerFraudSignal) {
      const hostIds = dispatch?.hostIds ?? []
      // A seller that is a WORKSPACE (a marketplace publisher, AGL-3365) is
      // named by the plugin that sold it; a site's seller is read off the
      // site. Either way the row names who was PAID, never who paid.
      const orgIds = [...(dispatch?.orgIds ?? [])]
      for (const orgId of await orgIdsForHosts(observed(), hostIds)) {
        if (!orgIds.includes(orgId)) orgIds.push(orgId)
      }
      await recordSellerFraudSignal(
        {
          ...sellerFraudSignal,
          hostIds,
          orgIds,
        },
        { firestore: observed(), notifyRisk: notifyRiskEvent },
      )
    }

    // THE PLATFORM-FAULT BRANCH (AGL-2429). A dispute that matched no
    // `platformRevenue` row AND that no plugin recognised is money moving
    // with nothing in the system recording it. Every other outcome above is
    // silent by design; this one is the residue after all of them, which is
    // what makes it worth an alert staff will still read in six months.
    //
    // BEST-EFFORT, and awaited rather than deferred: dispatch has already
    // committed its side effects by this point, so a throw here would 500 a
    // webhook whose work is done and — by the AGL-2157 claim rule — would
    // hold the idempotency claim so the redelivery short-circuits. Failing to
    // write a WARNING must never cost a delivery. The `console.error` is the
    // floor under it, so the failure is not itself silent.
    if (unattributedDispute && dispatch?.claimed !== true) {
      const lost = unattributedDispute.lost === true
      const disputeId = String(unattributedDispute.disputeId ?? '')
      const amount = `$${(
        Number(unattributedDispute.disputedCents ?? 0) / 100
      ).toFixed(2)}`
      const reason = lost
        ? `A card dispute was LOST and nothing in the platform claimed it — no revenue row, no storefront order, no marketplace purchase. ${amount} has already been taken back and no ledger records it. Find the charge in Stripe and reconcile it by hand.`
        : `A card dispute was opened and nothing in the platform claimed it — no revenue row, no storefront order, no marketplace purchase. Nobody has been told to answer it, and an unanswered dispute is decided for the cardholder. Find the charge in Stripe and respond before the evidence deadline.`
      // TWO surfaces, because they fail differently. The audit row is the
      // durable record and the one a reconciliation reads back months later;
      // the staff notification is the push, and it is the half that survives
      // `adminAudit` filling its window with high-frequency system actions
      // (AGL-2324). Neither can throw: `notifyStaff` never does, and the
      // audit add is caught.
      await addAdminAudit(observed(), {
        actorUid: 'system:stripe-webhook',
        action: 'billing.disputeUnattributed',
        target: `disputes/${disputeId}`,
        reason,
        before: null,
        after: { ...unattributedDispute, eventType: type },
        at: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
      })
        .catch((error: unknown) => {
          console.error(
            '[billing/webhook] could not record an unattributed dispute',
            { disputeId, error },
          )
          return undefined
        })
      await notifyStaff({
        type: 'system.disputeUnattributed',
        title: lost
          ? `Card dispute LOST with no owner — ${amount}`
          : `Card dispute opened with no owner — ${amount}`,
        body: `${reason} Dispute ${disputeId}${
          unattributedDispute.chargeId
            ? `, charge ${String(unattributedDispute.chargeId)}`
            : ''
        }.`,
        link: buildRoute(Route.ADMIN_OVERVIEW),
      })
    }

    /*==========================================
     * DID ANY OF THAT DO ANYTHING? (AGL-1954)
     *
     * The 200 below is about to satisfy Stripe, the delivery log, the
     * idempotency claim in `stripeEvents` and `/api/health/billing`'s
     * delivery counts — all of them, identically, whether the dispatch above
     * moved a workspace's plan or moved nothing at all. AGL-1798 lived in
     * that gap: `charge.refunded` was not subscribed, the revocation had no
     * trigger, and every signal we had read green.
     *
     * `classifyWebhookDelivery` reads the ledger the branches above filled
     * in. `inert` means: an event type we deliberately asked Stripe to send
     * us arrived, no plugin claimed it, nothing durable was written, and no
     * branch could name a reason. There is no innocent reading of that.
     *
     * THE MARKER goes on the event's OWN claim document rather than into a
     * new collection, which is the AGL-1679 marker pattern adapted to
     * something better: the document already exists (the claim was created
     * at the top), so this needs no new collection, no rules deploy and no
     * second TTL policy — and it carries the event id and type, so the
     * incident is diagnosable rather than merely counted.
     *
     * `inertAtMs` is a NUMBER and the field is new, deliberately: the health
     * probe's existing `processed` aggregation ranges over `receivedAt`, and
     * a marker sharing that field would inflate the count it reads. A range
     * on one field is served by the automatic single-field index, so the
     * reader needs no composite index.
     *
     * BEST-EFFORT, in a try/catch rather than a trailing `.catch()`: by this
     * point the dispatch has committed its side effects, so a throw here
     * would 500 a webhook whose work is done and — by the AGL-2157 rule
     * above — would HOLD the idempotency claim, turning a diagnostic into a
     * lost delivery. A monitoring write must never be able to cost one. The
     * `console.error` is the floor under it, so the failure to record is not
     * itself silent.
     *=========================================*/
    if (!routeHandled) ledger.skip('handled-by-plugins-only')
    const delivery = classifyWebhookDelivery({
      type,
      effects: ledger.effects,
      skips: ledger.skips,
      claimed: dispatch?.claimed === true,
    })
    if (delivery.outcome === 'inert') {
      console.error(
        '[billing/webhook] a delivery we ASKED FOR moved nothing at all',
        { eventId, type },
      )
      // Once per event type per window: a handler that stopped being
      // registered makes every delivery of its type inert (AGL-3377).
      await raiseOperatorAlert('billing.webhookInert', {
        dedupeKey: type,
        context: { eventId, eventType: type },
      })
      if (eventRef) {
        try {
          await eventRef.set(
            { inert: true, inertAtMs: Date.now(), inertType: type },
            { merge: true },
          )
        } catch (markerError) {
          console.error(
            '[billing/webhook] could not record an inert delivery',
            { eventId, type, markerError },
          )
        }
      }
    }
    return Response.json({ received: true }, { status: 200 })
  } catch (error) {
    console.error(error)
    if (eventRef && !dispatchEntered) {
      // NOTHING HAPPENED — retry freely. The failure was raised before any
      // dispatch began, so no side effect can have landed and the redelivery
      // must not be swallowed as a duplicate (AGL-498, preserved).
      await eventRef.delete().catch(() => undefined)
    } else if (eventRef) {
      // SOMETHING MAY HAVE HAPPENED — retry carefully, which means not
      // automatically (AGL-2157). The handlers this route reaches are not
      // all idempotent — inventory decrements, gift-card balances, coupon
      // redemption counters — so re-running the dispatch could apply an
      // effect twice, and the claim is what prevents that. It is KEPT.
      //
      // Keeping it means Stripe's redelivery short-circuits as a duplicate,
      // i.e. this event is not retried at all. That is a real cost and it is
      // chosen with eyes open: a duplicated inventory decrement or a
      // double-spent gift card is money and stock that cannot be un-applied,
      // while a half-applied event that stops is a reconcilable incident.
      // So it is recorded on the marker and escalated to staff — never
      // dropped silently, which would be the worse half of both options.
      //
      // THE REAL FIX IS ELSEWHERE and this does not pretend otherwise:
      // per-EFFECT idempotency inside the plugins' non-idempotent writes
      // would make a redelivery safe and let this branch retry like the one
      // above. Until that sweep lands, a human reconciles.
      await eventRef
        .set(
          {
            failedAfterEffects: true,
            failedAt: new Date(),
            failedType: type,
            failedMessage: String((error as Error)?.message ?? error).slice(0, 500),
          },
          { merge: true },
        )
        .catch(() => undefined)
      await notifyStaff({
        type: 'system.billingWebhookHalfApplied',
        title: `Billing webhook failed mid-dispatch — ${type}`,
        body:
          `Stripe event ${eventId} threw after its handlers had begun, so ` +
          'side effects may be half applied. The idempotency claim is being ' +
          'HELD, which means Stripe will not retry it — reconcile by hand. ' +
          `Error: ${String((error as Error)?.message ?? error).slice(0, 200)}`,
        link: buildRoute(Route.ADMIN_OVERVIEW),
      })
    }
    return Response.json({ error: 'Webhook handling failed' }, { status: 500 })
  }
}

export const dynamic = 'force-dynamic'
export { handler as POST }
