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
  CREDIT_CARD_FEE_TAX_CODE,
  creditCardFeeCents,
  creditCardFeeIsOn,
} from '@aglyn/aglyn/app-utils/credit-card-fee'
import { isPluginSale } from '@aglyn/aglyn/app-utils/plugin-sale'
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
  if (!paymentMethodId) return { funding: null, ...address }
  const answer = await siteCareStripeCall(stripe, 'GET', `payment_methods/${encodeURIComponent(paymentMethodId)}`)
  // An unreadable method is not a credit card: no fee rather than a guess.
  if (!answer.ok) return { funding: null, ...address }
  return { funding: paymentMethodFunding(answer.body), ...address }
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
