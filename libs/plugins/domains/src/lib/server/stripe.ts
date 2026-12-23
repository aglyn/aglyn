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
  chargeOrgUsageInvoice,
  USAGE_INVOICE_API_VERSION,
} from '@aglyn/tenant-data-admin/server/usage-invoice'
import { cardAuthenticationParams } from '@aglyn/tenant-data-admin/server/stripe-card-authentication'
import { BUNDLE_ID } from '../constants/bundle-common'

/*
 * CHARGING FOR A DOMAIN (AGL-3962): a one-off invoice to the workspace's own
 * card, through core's usage-invoice charge, and the two ways back out of one
 * — voiding an invoice that never collected, and refunding one that did.
 *
 * The invoice line is billed against a product rather than a bare amount
 * because the PRODUCT carries the tax code automatic tax computes from.
 * `setup-stripe.mjs` makes it (`aglynProduct: domain_registration`) and
 * names it in `STRIPE_PRODUCT_DOMAIN_REGISTRATION`; with the variable unset,
 * no charge is attempted and buying stays hidden.
 */

export const DOMAIN_PRODUCT_ENV = 'STRIPE_PRODUCT_DOMAIN_REGISTRATION'

/** The metadata `kind` a domain invoice carries, which the webhook routes on. */
export const DOMAIN_CHARGE_KIND = {
  purchase: 'domain-purchase',
  renewal: 'domain-renewal',
  /** A name moved here from another registrar, a year added (AGL-4040). */
  transfer: 'domain-transfer',
} as const

export function domainProductId(): string {
  return String(process.env[DOMAIN_PRODUCT_ENV] ?? '').trim()
}

export interface DomainChargeResult {
  ok: boolean
  invoiceId: string | null
  /** What Stripe took, in cents. */
  paidCents: number
  /** A code the registration stores; Stripe's prose is never kept. */
  code: string | null
  /**
   * For a hold (AGL-4316): the PaymentIntent that authorized the card and
   * took nothing yet, and what it holds. Captured once the registrar takes
   * the order, cancelled when it refuses.
   */
  holdId?: string | null
  heldCents?: number
}

/** The metadata key on a held invoice naming the PaymentIntent behind it. */
export const HOLD_METADATA_KEY = 'holdPaymentIntent'

export async function chargeDomain(request: {
  orgId: string
  stripeCustomerId: string
  amountCents: number
  description: string
  domain: string
  kind: (typeof DOMAIN_CHARGE_KIND)[keyof typeof DOMAIN_CHARGE_KIND]
  /** Unique per attempt; a retry with the same key re-reads, never re-charges. */
  attemptKey: string
}): Promise<DomainChargeResult> {
  const productId = domainProductId()
  if (!productId) return { ok: false, invoiceId: null, paidCents: 0, code: 'no-product' }
  const result = await chargeOrgUsageInvoice({
    orgId: request.orgId,
    stripeCustomerId: request.stripeCustomerId,
    productId,
    amountCents: request.amountCents,
    currency: 'usd',
    description: request.description,
    metadata: {
      orgId: request.orgId,
      pluginId: BUNDLE_ID,
      kind: request.kind,
      domain: request.domain,
    },
    idempotencyKey: `dom-${request.attemptKey}`,
  })
  if (result.ok) {
    return {
      ok: true,
      invoiceId: result.invoiceId,
      paidCents: result.amountPaidCents,
      code: null,
    }
  }
  // An invoice that exists but did not collect is voided, so the Billing
  // page does not show the workspace an open domain invoice that nothing
  // will ever retry — the next attempt makes a fresh one.
  if (result.invoiceId) await voidInvoice(result.invoiceId)
  return {
    ok: false,
    invoiceId: result.invoiceId,
    paidCents: 0,
    code: result.requiresAction ? 'requires-action' : 'declined',
  }
}

/**
 * Puts a hold on the workspace's card for a domain (AGL-4316), instead of
 * charging it: the invoice is made and finalized as {@link chargeDomain}
 * makes it (the product's tax worked out), left unpaid, and a PaymentIntent
 * for its total authorizes the card with `capture_method: manual`. Nothing
 * moves until {@link captureDomainHold}; {@link releaseDomainHold} cancels
 * it, and a cancelled authorization costs no processing fee, where a refund
 * leaves Stripe's fee with us. A card hold lasts about seven days; the
 * caller captures it within minutes.
 */
export async function holdDomain(request: {
  orgId: string
  stripeCustomerId: string
  amountCents: number
  description: string
  domain: string
  kind: (typeof DOMAIN_CHARGE_KIND)[keyof typeof DOMAIN_CHARGE_KIND]
  attemptKey: string
}): Promise<DomainChargeResult> {
  const productId = domainProductId()
  if (!productId) return { ok: false, invoiceId: null, paidCents: 0, code: 'no-product' }
  const metadata = {
    orgId: request.orgId,
    pluginId: BUNDLE_ID,
    kind: request.kind,
    domain: request.domain,
  }
  const invoice = await chargeOrgUsageInvoice({
    orgId: request.orgId,
    stripeCustomerId: request.stripeCustomerId,
    productId,
    amountCents: request.amountCents,
    currency: 'usd',
    description: request.description,
    metadata,
    idempotencyKey: `dom-${request.attemptKey}`,
    collect: false,
  })
  if (!invoice.ok || !invoice.invoiceId) {
    if (invoice.invoiceId) await voidInvoice(invoice.invoiceId)
    return { ok: false, invoiceId: invoice.invoiceId, paidCents: 0, code: 'declined' }
  }
  const invoiceId = invoice.invoiceId
  const declined = async (code: 'declined' | 'requires-action'): Promise<DomainChargeResult> => {
    await voidInvoice(invoiceId)
    return { ok: false, invoiceId, paidCents: 0, code }
  }
  // The card the invoice would have been paid with: the customer's default.
  const customer = await stripe(`customers/${encodeURIComponent(request.stripeCustomerId)}`, null)
  const settings = customer.body?.['invoice_settings'] as { default_payment_method?: unknown } | undefined
  const paymentMethod = String(settings?.default_payment_method ?? customer.body?.['default_source'] ?? '')
  if (!customer.ok || !paymentMethod) return declined('declined')
  const intent = await stripe(
    'payment_intents',
    {
      amount: String(invoice.totalCents),
      currency: 'usd',
      customer: request.stripeCustomerId,
      payment_method: paymentMethod,
      capture_method: 'manual',
      confirm: 'true',
      off_session: 'true',
      // One charge on the card already saved (and authenticated) on Billing:
      // 3-D Secure only where the issuer or the rules require it. A card that
      // asks for it reads as `requires-action` below.
      ...cardAuthenticationParams('one-time'),
      description: request.description,
      ...Object.fromEntries(
        Object.entries({ ...metadata, invoiceId }).map(([key, value]) => [`metadata[${key}]`, value]),
      ),
    },
    `dom-${request.attemptKey}:hold`,
  )
  const error = intent.body?.['error'] as
    | { code?: unknown; payment_intent?: { id?: unknown; status?: unknown } }
    | undefined
  const holdId = String(intent.body?.['id'] ?? error?.payment_intent?.id ?? '')
  const status = String(intent.body?.['status'] ?? error?.payment_intent?.status ?? '')
  if (!intent.ok || status !== 'requires_capture') {
    // A hold that half-formed is let go, so nothing stays authorized.
    if (holdId && status !== 'canceled') await cancelIntent(holdId)
    const action = status === 'requires_action' || error?.code === 'authentication_required'
    return declined(action ? 'requires-action' : 'declined')
  }
  // The invoice names its hold, so a refund after capture finds the payment.
  await stripe(
    `invoices/${encodeURIComponent(invoiceId)}`,
    { [`metadata[${HOLD_METADATA_KEY}]`]: holdId },
    `dom-hold-meta-${invoiceId}`,
  )
  return {
    ok: true,
    invoiceId,
    paidCents: 0,
    code: null,
    holdId,
    heldCents: Number(intent.body?.['amount'] ?? invoice.totalCents),
  }
}

/**
 * Takes the money a hold kept, once the registrar accepted the order, and
 * marks its invoice paid (out of band: the payment is the captured hold).
 * Never throws. Idempotent: a hold captured already is reported captured.
 */
export async function captureDomainHold(hold: {
  invoiceId: string
  holdId: string
}): Promise<{ ok: boolean; paidCents: number }> {
  const captured = await stripe(
    `payment_intents/${encodeURIComponent(hold.holdId)}/capture`,
    {},
    `dom-capture-${hold.holdId}`,
  )
  let intent = captured.body
  if (!captured.ok) {
    // An answer lost after a capture that went through reads as an error on
    // the retry: the intent itself says whether the money was taken.
    const read = await stripe(`payment_intents/${encodeURIComponent(hold.holdId)}`, null)
    if (!read.ok || read.body?.['status'] !== 'succeeded') return { ok: false, paidCents: 0 }
    intent = read.body
  }
  await stripe(
    `invoices/${encodeURIComponent(hold.invoiceId)}/pay`,
    { paid_out_of_band: 'true' },
    `dom-hold-paid-${hold.invoiceId}`,
  )
  return { ok: true, paidCents: Number(intent?.['amount_received'] ?? 0) }
}

/**
 * Lets a hold go when the registrar refused the order: the authorization is
 * cancelled (no fee) and its invoice voided. Never throws. `captured` means
 * the money was already taken, so the caller refunds instead.
 */
export async function releaseDomainHold(hold: {
  invoiceId: string
  holdId: string
}): Promise<'released' | 'captured' | 'failed'> {
  const status = await cancelIntent(hold.holdId)
  if (status === 'succeeded') return 'captured'
  if (status !== 'canceled') return 'failed'
  await voidInvoice(hold.invoiceId)
  return 'released'
}

/** Cancels a PaymentIntent; the status it is left in, or null unanswered. */
async function cancelIntent(id: string): Promise<string | null> {
  const cancelled = await stripe(
    `payment_intents/${encodeURIComponent(id)}/cancel`,
    { cancellation_reason: 'abandoned' },
    `dom-release-${id}`,
  )
  if (cancelled.ok) return String(cancelled.body?.['status'] ?? 'canceled')
  const read = await stripe(`payment_intents/${encodeURIComponent(id)}`, null)
  return read.ok ? String(read.body?.['status'] ?? '') || null : null
}

type Answer = { ok: boolean; status: number; body: Record<string, unknown> }

async function stripe(
  path: string,
  params: Record<string, string> | null,
  idempotencyKey?: string,
): Promise<Answer> {
  const secretKey = String(process.env['STRIPE_SECRET_KEY'] ?? '')
  if (!secretKey) return { ok: false, status: 0, body: {} }
  try {
    const response = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: params ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Stripe-Version': USAGE_INVOICE_API_VERSION,
        ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(params && idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: params ? new URLSearchParams(params).toString() : undefined,
      signal: AbortSignal.timeout(15_000),
    })
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: response.ok, status: response.status, body }
  } catch {
    return { ok: false, status: 0, body: {} }
  }
}

/** Voids an invoice that never collected. Never throws; true when void. */
export async function voidInvoice(invoiceId: string): Promise<boolean> {
  const answer = await stripe(
    `invoices/${encodeURIComponent(invoiceId)}/void`,
    {},
    `dom-void-${invoiceId}`,
  )
  return answer.ok || answer.body?.['status'] === 'void'
}

/**
 * Refunds a paid domain invoice in full. Never throws.
 *
 * Idempotent per invoice: a sweep that refunds again after a lost answer
 * re-reads the first refund instead of making a second. And a charge already
 * refunded some other way (staff in the Stripe dashboard, an earlier pass
 * past the idempotency window) is never refunded again: only what is left
 * of it is, and a charge with nothing left counts as refunded (AGL-4314).
 */
export async function refundInvoice(
  invoiceId: string,
  reason: string,
): Promise<{ ok: boolean; refundedCents: number }> {
  const invoice = await stripe(
    `invoices/${encodeURIComponent(invoiceId)}?expand[]=payment_intent.latest_charge`,
    null,
  )
  if (!invoice.ok) return { ok: false, refundedCents: 0 }
  const paymentIntent = invoice.body?.['payment_intent'] as
    | { id?: unknown; latest_charge?: unknown }
    | string
    | null
    | undefined
  let paymentIntentId =
    typeof paymentIntent === 'string' ? paymentIntent : String(paymentIntent?.id ?? '')
  let expanded = typeof paymentIntent === 'object' ? paymentIntent : null
  if (!paymentIntentId) {
    // An invoice paid by a captured hold (AGL-4316) names its payment in
    // its metadata, not as its own PaymentIntent.
    const metadata = invoice.body?.['metadata'] as Record<string, unknown> | undefined
    const holdId = String(metadata?.[HOLD_METADATA_KEY] ?? '')
    if (holdId) {
      const held = await stripe(
        `payment_intents/${encodeURIComponent(holdId)}?expand[]=latest_charge`,
        null,
      )
      if (!held.ok) return { ok: false, refundedCents: 0 }
      // A hold never captured took nothing: there is nothing to refund.
      if (held.body?.['status'] !== 'succeeded') return { ok: true, refundedCents: 0 }
      paymentIntentId = holdId
      expanded = held.body as { id?: unknown; latest_charge?: unknown }
    }
  }
  if (!paymentIntentId) {
    // Nothing collected: a $0 first year, or an invoice paid out of band.
    return { ok: true, refundedCents: 0 }
  }
  const charge =
    expanded?.latest_charge && typeof expanded.latest_charge === 'object'
      ? (expanded.latest_charge as { amount?: unknown; amount_refunded?: unknown })
      : null
  const amount = Number(charge?.amount ?? 0)
  const alreadyRefunded = Number(charge?.amount_refunded ?? 0)
  if (charge && amount > 0 && alreadyRefunded >= amount) {
    return { ok: true, refundedCents: alreadyRefunded }
  }
  const partly = charge !== null && alreadyRefunded > 0
  const refund = await stripe(
    'refunds',
    {
      payment_intent: paymentIntentId,
      ...(partly ? { amount: String(amount - alreadyRefunded) } : {}),
      'metadata[pluginId]': BUNDLE_ID,
      'metadata[invoiceId]': invoiceId,
      'metadata[reason]': reason,
    },
    partly ? `dom-refund-${invoiceId}-rest-${alreadyRefunded}` : `dom-refund-${invoiceId}`,
  )
  if (!refund.ok) return { ok: false, refundedCents: 0 }
  return { ok: true, refundedCents: alreadyRefunded + Number(refund.body?.['amount'] ?? 0) }
}
