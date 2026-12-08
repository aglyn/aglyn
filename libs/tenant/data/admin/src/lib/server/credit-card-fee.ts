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
 * The credit card fee's Stripe side: its product, its invoice line, what a
 * payer's card and address say about it, and adding it to a renewal's draft
 * invoice. WHETHER and HOW MUCH is `@aglyn/aglyn/app-utils/credit-card-fee`;
 * nothing here decides an amount on its own.
 */

import {
  CREDIT_CARD_FEE,
  CREDIT_CARD_FEE_EXCLUDED_BRANDS,
  CREDIT_CARD_FEE_TAX_CODE,
  creditCardFeeCents,
  creditCardFeeIsOn,
} from '@aglyn/aglyn/app-utils/credit-card-fee'
import { isPluginSale } from '@aglyn/aglyn/app-utils/plugin-sale'
import { cardAuthenticationParams } from './stripe-card-authentication'
import {
  siteCareStripeCall,
  siteCareStripeMessage,
  type SiteCareStripeOptions,
  type SiteCareStripeResult,
} from './site-care-stripe'

/** Metadata that marks Aglyn's own "Credit card fee" product in Stripe. */
export const CREDIT_CARD_FEE_PRODUCT_METADATA_KEY = 'aglyn_product'
export const CREDIT_CARD_FEE_PRODUCT_METADATA_VALUE = 'credit-card-fee'

let cachedProductId: string | null = null

/**
 * The "Credit card fee" product the fee's invoice lines name, found by its
 * metadata or made once (idempotent), from `STRIPE_PRODUCT_CREDIT_CARD_FEE`
 * when that is set.
 */
export async function creditCardFeeProduct(
  stripe: SiteCareStripeOptions & { productId?: string | null } = {},
): Promise<SiteCareStripeResult<{ productId: string }>> {
  const own = String(stripe.productId ?? process.env['STRIPE_PRODUCT_CREDIT_CARD_FEE'] ?? '').trim()
  if (own) return { ok: true, productId: own }
  if (cachedProductId && !stripe.fetchImpl) return { ok: true, productId: cachedProductId }
  const found = await siteCareStripeCall(stripe, 'GET', 'products/search', {
    query: `metadata['${CREDIT_CARD_FEE_PRODUCT_METADATA_KEY}']:'${CREDIT_CARD_FEE_PRODUCT_METADATA_VALUE}' AND active:'true'`,
    limit: '1',
  })
  if (!found.ok) return { ok: false, error: siteCareStripeMessage(found, 'Finding the credit card fee product failed') }
  const first = ((found.body['data'] as Array<Record<string, unknown>> | undefined) ?? [])[0]
  let productId = first && typeof first['id'] === 'string' ? first['id'] : null
  if (!productId) {
    const created = await siteCareStripeCall(
      stripe,
      'POST',
      'products',
      {
        name: CREDIT_CARD_FEE.label,
        description: 'Added when an invoice is paid with a credit card. Bank accounts and debit cards have no fee.',
        tax_code: CREDIT_CARD_FEE_TAX_CODE,
        [`metadata[${CREDIT_CARD_FEE_PRODUCT_METADATA_KEY}]`]: CREDIT_CARD_FEE_PRODUCT_METADATA_VALUE,
      },
      'aglyn-credit-card-fee-product-v1',
    )
    if (!created.ok || typeof created.body['id'] !== 'string') {
      return { ok: false, error: siteCareStripeMessage(created, 'Creating the credit card fee product failed') }
    }
    productId = created.body['id']
  }
  if (!stripe.fetchImpl) cachedProductId = productId
  return { ok: true, productId }
}

/**
 * The fee as one-time line params at `prefix` (`add_invoice_items[n]` on a
 * subscription create, `invoice_items[n]` on a preview): tax-exclusive, as
 * every platform price is.
 */
export function creditCardFeeLineParams(prefix: string, amountCents: number, productId: string): Record<string, string> {
  return {
    [`${prefix}[price_data][product]`]: productId,
    [`${prefix}[price_data][currency]`]: 'usd',
    [`${prefix}[price_data][unit_amount]`]: String(Math.max(0, Math.round(amountCents))),
    [`${prefix}[price_data][tax_behavior]`]: 'exclusive',
    [`${prefix}[quantity]`]: '1',
  }
}

/** What the fee needs to know about a payer. */
export interface CreditCardFeePayer {
  funding: string | null
  brand: string | null
  country: string | null
  state: string | null
}

function idOf(value: unknown): string | null {
  if (typeof value === 'string') return value
  const id = (value as { id?: unknown } | null | undefined)?.id
  return typeof id === 'string' ? id : null
}

/** A payment method's card funding (`credit`, `debit`, …), or null when it is not a card. */
export function paymentMethodFunding(paymentMethod: unknown): string | null {
  const pm = paymentMethod as { type?: unknown; card?: { funding?: unknown } } | null | undefined
  if (pm?.type !== 'card') return null
  return typeof pm.card?.funding === 'string' ? pm.card.funding : null
}

/** A payment method's card brand (`visa`, `amex`, …), or null when it is not a card. */
export function paymentMethodBrand(paymentMethod: unknown): string | null {
  const pm = paymentMethod as { type?: unknown; card?: { brand?: unknown } } | null | undefined
  if (pm?.type !== 'card') return null
  return typeof pm.card?.brand === 'string' ? pm.card.brand : null
}

/** Whether a payer could owe the fee at all, before any amount is read. */
export function payerMayOweCreditCardFee(payer: Pick<CreditCardFeePayer, 'funding' | 'brand'>): boolean {
  return payer.funding === 'credit' && !CREDIT_CARD_FEE_EXCLUDED_BRANDS.has(String(payer.brand ?? '').toLowerCase())
}

/** A customer's billing country and state, as Stripe holds them. */
export function customerFeeAddress(customer: unknown): Pick<CreditCardFeePayer, 'country' | 'state'> {
  const address = (customer as { address?: { country?: unknown; state?: unknown } } | null | undefined)?.address
  return {
    country: typeof address?.country === 'string' ? address.country : null,
    state: typeof address?.state === 'string' ? address.state : null,
  }
}

/**
 * The payer behind a payment method id and a customer record: the method is
 * read from Stripe (its funding is not on the customer), the address comes
 * from the customer already read.
 */
export async function readCreditCardFeePayer(
  paymentMethodId: string | null,
  customer: unknown,
  stripe: SiteCareStripeOptions = {},
): Promise<CreditCardFeePayer> {
  const address = customerFeeAddress(customer)
  if (!paymentMethodId) return { funding: null, brand: null, ...address }
  const answer = await siteCareStripeCall(stripe, 'GET', `payment_methods/${encodeURIComponent(paymentMethodId)}`)
  // An unreadable method is not a credit card: no fee rather than a guess.
  if (!answer.ok) return { funding: null, brand: null, ...address }
  return { funding: paymentMethodFunding(answer.body), brand: paymentMethodBrand(answer.body), ...address }
}

/** The billing reasons whose draft invoice a renewal fee is added to. */
const RENEWAL_REASONS = new Set(['subscription_cycle'])

export type RenewalFeeOutcome =
  | { kind: 'added'; amountCents: number; invoiceItemId: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'failed'; error: string }

/**
 * Add the fee to a renewal's DRAFT invoice (`invoice.created`), while Stripe
 * still waits to finalize it. A first invoice carries the fee from the
 * checkout; any other invoice (a plan switch, a usage invoice) is finalized
 * on creation and goes without it, which is always the lawful direction.
 *
 * Idempotent twice over: a fee line already on the invoice is left alone,
 * and the invoice item is created under a key named for the invoice.
 */
export async function addCreditCardFeeToRenewal(
  invoice: Record<string, unknown>,
  stripe: SiteCareStripeOptions = {},
  at: Date = new Date(),
): Promise<RenewalFeeOutcome> {
  if (!creditCardFeeIsOn(at)) return { kind: 'skipped', reason: 'fee-off' }
  const invoiceId = String(invoice['id'] ?? '')
  if (!invoiceId) return { kind: 'skipped', reason: 'no-invoice-id' }
  if (invoice['status'] !== 'draft') return { kind: 'skipped', reason: 'not-a-draft' }
  if (!RENEWAL_REASONS.has(String(invoice['billing_reason'] ?? ''))) {
    return { kind: 'skipped', reason: 'not-a-renewal' }
  }
  if (String(invoice['currency'] ?? 'usd').toLowerCase() !== 'usd') return { kind: 'skipped', reason: 'not-usd' }
  const customerId = idOf(invoice['customer'])
  const subscriptionId = idOf(invoice['subscription'])
  if (!customerId || !subscriptionId) return { kind: 'skipped', reason: 'no-subscription' }

  const product = await creditCardFeeProduct(stripe)
  if ('error' in product) return { kind: 'failed', error: product.error }
  // Read again rather than trusting the event's copy: the line list on an
  // event can be cut short, and a redelivery must see the line it added.
  const fresh = await siteCareStripeCall(stripe, 'GET', `invoices/${encodeURIComponent(invoiceId)}`, {
    'expand[]': 'lines.data.price',
  })
  if (!fresh.ok) return { kind: 'failed', error: siteCareStripeMessage(fresh, 'Reading the renewal invoice failed') }
  if (fresh.body['status'] !== 'draft') return { kind: 'skipped', reason: 'not-a-draft' }
  const lines = ((fresh.body['lines'] as { data?: Array<Record<string, unknown>> } | undefined)?.data ?? [])
  const hasFee = lines.some((line) => {
    const price = line['price'] as { product?: unknown } | null | undefined
    return idOf(price?.product) === product.productId
  })
  if (hasFee) return { kind: 'skipped', reason: 'already-added' }

  const subscription = await siteCareStripeCall(stripe, 'GET', `subscriptions/${encodeURIComponent(subscriptionId)}`)
  if (!subscription.ok) {
    return { kind: 'failed', error: siteCareStripeMessage(subscription, 'Reading the subscription failed') }
  }
  // Aglyn's own plan only: a plugin's sale on the workspace's card is the
  // plugin's to price, and a subscription this checkout did not make
  // carries no `orgId`.
  const subscriptionMetadata = (subscription.body['metadata'] ?? {}) as Record<string, unknown>
  if (isPluginSale(invoice) || isPluginSale(subscription.body) || !subscriptionMetadata['orgId']) {
    return { kind: 'skipped', reason: 'not-a-workspace-plan' }
  }
  const customer = await siteCareStripeCall(stripe, 'GET', `customers/${encodeURIComponent(customerId)}`)
  if (!customer.ok) return { kind: 'failed', error: siteCareStripeMessage(customer, 'Reading the customer failed') }
  const invoiceSettings = customer.body['invoice_settings'] as { default_payment_method?: unknown } | undefined
  const paymentMethodId =
    idOf(fresh.body['default_payment_method']) ??
    idOf(subscription.body['default_payment_method']) ??
    idOf(invoiceSettings?.default_payment_method)
  const payer = await readCreditCardFeePayer(paymentMethodId, customer.body, stripe)
  const amountCents = creditCardFeeCents({
    amountCents: Number(fresh.body['total_excluding_tax'] ?? fresh.body['subtotal'] ?? 0),
    ...payer,
    at,
  })
  if (amountCents <= 0) return { kind: 'skipped', reason: 'no-fee-for-this-payer' }

  const created = await siteCareStripeCall(
    stripe,
    'POST',
    'invoiceitems',
    {
      customer: customerId,
      invoice: invoiceId,
      'price_data[product]': product.productId,
      'price_data[currency]': 'usd',
      'price_data[unit_amount]': String(amountCents),
      'price_data[tax_behavior]': 'exclusive',
      quantity: '1',
    },
    `aglyn-credit-card-fee-${invoiceId}`,
  )
  if (!created.ok || typeof created.body['id'] !== 'string') {
    return { kind: 'failed', error: siteCareStripeMessage(created, 'Adding the credit card fee failed') }
  }
  return { kind: 'added', amountCents, invoiceItemId: created.body['id'] }
}

// ─────────────────────────────────────────────────────────────────────────
// PAYING AN INVOICE THAT CARRIES THE FEE
//
// Stripe cannot mark a surcharge on an invoice's own payment, and Visa
// requires the surcharge identified in the transaction (Core Rules 5.5.1.7).
// So an invoice with the fee is paid by OUR PaymentIntent: the invoice's
// amount, `amount_details[surcharge][amount]` = the fee line, attached to
// the invoice with `attach_payment` BEFORE it is confirmed (a 3-D Secure
// challenge can then finish in the browser and still pay the invoice).
// Proven in test mode on API 2024-06-20, 2026-12-08: the invoice reads
// `paid`, Stripe cancels the invoice's own PaymentIntent, a subscription's
// first invoice activates it, and Stripe itself refuses a surcharge on a
// debit card or above 3% of the rest.
// ─────────────────────────────────────────────────────────────────────────

/** Metadata on the PaymentIntent that pays an invoice carrying the fee. */
export const CARD_SURCHARGE_INTENT_METADATA_KEY = 'aglyn_purpose'
export const CARD_SURCHARGE_INTENT_METADATA_VALUE = 'invoice-card-surcharge'

export interface CardSurchargePaymentInput {
  invoiceId: string
  customerId: string
  paymentMethodId: string
  /** The invoice's `amount_remaining`, fee and tax included, in cents. */
  amountCents: number
  /** The fee line alone, before tax, in cents. */
  surchargeCents: number
  /** True for a renewal (nobody is there); false at checkout. */
  offSession: boolean
  /** A key unique to this attempt; each call suffixes it per request. */
  idempotencyKey: string
}

export type CardSurchargePaymentOutcome =
  | { kind: 'paid'; paymentIntentId: string }
  | { kind: 'requires_action'; paymentIntentId: string; clientSecret: string }
  | { kind: 'declined'; paymentIntentId: string; code: string | null }
  | { kind: 'failed'; error: string }

async function cancelIntent(paymentIntentId: string, stripe: SiteCareStripeOptions): Promise<void> {
  const answer = await siteCareStripeCall(
    stripe,
    'POST',
    `payment_intents/${encodeURIComponent(paymentIntentId)}/cancel`,
    {},
  )
  if (!answer.ok) {
    console.error('[credit-card-fee] could not cancel the surcharge PaymentIntent', {
      paymentIntentId,
      error: siteCareStripeMessage(answer, 'cancel refused'),
    })
  }
}

/**
 * Pay an open invoice that carries the fee with a PaymentIntent that flags
 * the fee as a surcharge. `failed` means nothing was charged and the
 * PaymentIntent (if made) is cancelled; `declined` means the card refused
 * and the PaymentIntent is cancelled too, so the invoice holds no open
 * payment of ours.
 */
export async function payInvoiceWithCardSurcharge(
  input: CardSurchargePaymentInput,
  stripe: SiteCareStripeOptions = {},
): Promise<CardSurchargePaymentOutcome> {
  const amount = Math.round(input.amountCents)
  const surcharge = Math.round(input.surchargeCents)
  if (!(amount > 0) || !(surcharge > 0) || surcharge >= amount) {
    return { kind: 'failed', error: 'The invoice and fee amounts do not fit a surcharge.' }
  }
  const created = await siteCareStripeCall(
    stripe,
    'POST',
    'payment_intents',
    {
      amount: String(amount),
      currency: 'usd',
      customer: input.customerId,
      payment_method: input.paymentMethodId,
      'payment_method_types[]': 'card',
      'amount_details[surcharge][amount]': String(surcharge),
      // One charge on a card already saved (and authenticated) on Billing:
      // 3-D Secure only where the issuer or the rules require it.
      ...cardAuthenticationParams('one-time'),
      description: `Invoice ${input.invoiceId}`,
      [`metadata[${CARD_SURCHARGE_INTENT_METADATA_KEY}]`]: CARD_SURCHARGE_INTENT_METADATA_VALUE,
      'metadata[invoice]': input.invoiceId,
      'metadata[credit_card_fee_cents]': String(surcharge),
    },
    `${input.idempotencyKey}-surcharge-intent`,
  )
  const intentId = typeof created.body['id'] === 'string' ? created.body['id'] : null
  if (!created.ok || !intentId) {
    return { kind: 'failed', error: siteCareStripeMessage(created, 'Stripe refused the surcharge payment') }
  }
  const attached = await siteCareStripeCall(
    stripe,
    'POST',
    `invoices/${encodeURIComponent(input.invoiceId)}/attach_payment`,
    { payment_intent: intentId },
    `${input.idempotencyKey}-surcharge-attach`,
  )
  if (!attached.ok) {
    await cancelIntent(intentId, stripe)
    return { kind: 'failed', error: siteCareStripeMessage(attached, 'Attaching the payment to the invoice failed') }
  }
  const confirmed = await siteCareStripeCall(
    stripe,
    'POST',
    `payment_intents/${encodeURIComponent(intentId)}/confirm`,
    input.offSession ? { off_session: 'true' } : {},
    `${input.idempotencyKey}-surcharge-confirm`,
  )
  const status = String(confirmed.body['status'] ?? '')
  if (confirmed.ok && (status === 'succeeded' || status === 'processing')) {
    return { kind: 'paid', paymentIntentId: intentId }
  }
  const clientSecret = confirmed.body['client_secret']
  if (confirmed.ok && status === 'requires_action' && !input.offSession && typeof clientSecret === 'string') {
    return { kind: 'requires_action', paymentIntentId: intentId, clientSecret }
  }
  const error = confirmed.body['error'] as { code?: unknown; decline_code?: unknown } | undefined
  await cancelIntent(intentId, stripe)
  return {
    kind: 'declined',
    paymentIntentId: intentId,
    code: typeof error?.code === 'string' ? error.code : status || null,
  }
}

export type RenewalSettleOutcome =
  | { kind: 'paid'; paymentIntentId: string }
  | { kind: 'fee-removed'; reason: string }
  | { kind: 'skipped'; reason: string }
  | { kind: 'failed'; error: string }

function feeLineOf(invoice: Record<string, unknown>, productId: string): Record<string, unknown> | null {
  const lines = ((invoice['lines'] as { data?: Array<Record<string, unknown>> } | undefined)?.data ?? [])
  return (
    lines.find((line) => {
      const price = line['price'] as { product?: unknown } | null | undefined
      return idOf(price?.product) === productId
    }) ?? null
  )
}

/**
 * Take the fee back off an open invoice (a credit note on its line, so its
 * tax comes off with it) and hand the invoice to Stripe's own collection,
 * which then charges, retries and dunns the listed price as it always has.
 */
async function removeFeeAndHandBack(
  invoiceId: string,
  feeLineId: string,
  stripe: SiteCareStripeOptions,
): Promise<RenewalSettleOutcome | null> {
  const credited = await siteCareStripeCall(
    stripe,
    'POST',
    'credit_notes',
    {
      invoice: invoiceId,
      'lines[0][type]': 'invoice_line_item',
      'lines[0][invoice_line_item]': feeLineId,
      'lines[0][quantity]': '1',
      reason: 'order_change',
      memo: 'Credit card fee removed: this invoice was not paid with the card it was quoted for.',
    },
    `aglyn-credit-card-fee-credit-${invoiceId}`,
  )
  const handedBack = await siteCareStripeCall(
    stripe,
    'POST',
    `invoices/${encodeURIComponent(invoiceId)}`,
    { auto_advance: 'true' },
  )
  if (!credited.ok) return { kind: 'failed', error: siteCareStripeMessage(credited, 'Crediting the fee failed') }
  if (!handedBack.ok) {
    return { kind: 'failed', error: siteCareStripeMessage(handedBack, 'Handing the invoice back to Stripe failed') }
  }
  return null
}

/**
 * Charge a renewal invoice that carries the fee: finalize it with Stripe's
 * own collection OFF, pay it with the surcharge PaymentIntent off session,
 * and if that does not succeed, credit the fee off and turn Stripe's
 * collection back on so the listed price is charged and retried as usual.
 *
 * Safe to call on any `invoice.created` (and its redeliveries): an invoice
 * without the fee line, already paid, already credited, or already handed
 * back to Stripe is left alone.
 */
export async function settleRenewalCardFee(
  invoiceId: string,
  stripe: SiteCareStripeOptions = {},
): Promise<RenewalSettleOutcome> {
  const product = await creditCardFeeProduct(stripe)
  if ('error' in product) return { kind: 'failed', error: product.error }
  const read = await siteCareStripeCall(stripe, 'GET', `invoices/${encodeURIComponent(invoiceId)}`, {
    'expand[]': 'lines.data.price',
  })
  if (!read.ok) return { kind: 'failed', error: siteCareStripeMessage(read, 'Reading the renewal invoice failed') }
  let invoice = read.body
  const feeLine = feeLineOf(invoice, product.productId)
  if (!feeLine) return { kind: 'skipped', reason: 'no-fee-line' }
  const status = String(invoice['status'] ?? '')
  if (status !== 'draft' && status !== 'open') return { kind: 'skipped', reason: `invoice-${status || 'unknown'}` }
  // `auto_advance: true` on an OPEN invoice with the fee means we already
  // handed it back to Stripe (after a credit note): never charge it twice.
  if (status === 'open' && invoice['auto_advance'] === true) return { kind: 'skipped', reason: 'handed-back' }
  if (Number(invoice['pre_payment_credit_notes_amount'] ?? 0) > 0) return { kind: 'skipped', reason: 'fee-credited' }

  if (status === 'draft') {
    const finalized = await siteCareStripeCall(
      stripe,
      'POST',
      `invoices/${encodeURIComponent(invoiceId)}/finalize`,
      { auto_advance: 'false', 'expand[]': 'lines.data.price' },
      `aglyn-credit-card-fee-finalize-${invoiceId}`,
    )
    if (!finalized.ok) {
      return { kind: 'failed', error: siteCareStripeMessage(finalized, 'Finalizing the renewal invoice failed') }
    }
    invoice = finalized.body
  }
  const finalFeeLine = feeLineOf(invoice, product.productId) ?? feeLine
  const feeLineId = String(finalFeeLine['id'] ?? '')
  const surchargeCents = Number(finalFeeLine['amount'] ?? 0)
  const amountCents = Number(invoice['amount_remaining'] ?? 0)
  if (amountCents <= 0) return { kind: 'skipped', reason: 'nothing-due' }

  const customerId = idOf(invoice['customer'])
  const subscriptionId = idOf(invoice['subscription'])
  let paymentMethodId = idOf(invoice['default_payment_method'])
  if (!paymentMethodId && subscriptionId) {
    const subscription = await siteCareStripeCall(stripe, 'GET', `subscriptions/${encodeURIComponent(subscriptionId)}`)
    if (subscription.ok) paymentMethodId = idOf(subscription.body['default_payment_method'])
  }
  let customerBody: Record<string, unknown> | null = null
  if (customerId) {
    const customer = await siteCareStripeCall(stripe, 'GET', `customers/${encodeURIComponent(customerId)}`)
    if (customer.ok) customerBody = customer.body
  }
  if (!paymentMethodId && customerBody) {
    const settings = customerBody['invoice_settings'] as { default_payment_method?: unknown } | undefined
    paymentMethodId = idOf(settings?.default_payment_method)
  }

  // The card may have changed since the fee was added: a payer who no
  // longer owes it pays the listed price.
  const payer = await readCreditCardFeePayer(paymentMethodId, customerBody, stripe)
  if (!customerId || !paymentMethodId || !feeLineId || !payerMayOweCreditCardFee(payer)) {
    const back = feeLineId ? await removeFeeAndHandBack(invoiceId, feeLineId, stripe) : null
    return back ?? { kind: 'fee-removed', reason: 'payer-owes-no-fee' }
  }

  const paid = await payInvoiceWithCardSurcharge(
    {
      invoiceId,
      customerId,
      paymentMethodId,
      amountCents,
      surchargeCents,
      offSession: true,
      idempotencyKey: `aglyn-credit-card-fee-${invoiceId}`,
    },
    stripe,
  )
  if (paid.kind === 'paid') return { kind: 'paid', paymentIntentId: paid.paymentIntentId }
  const reason = paid.kind === 'failed' ? `surcharge-failed: ${paid.error}` : `surcharge-${paid.kind}`
  const back = await removeFeeAndHandBack(invoiceId, feeLineId, stripe)
  return back ?? { kind: 'fee-removed', reason }
}
