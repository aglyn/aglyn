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
  CONTRACT_ADDON_KIND_METADATA,
  contractAddonLookupKey,
  isMeteredPriceId,
  meteredPriceId,
  type AddonKind,
  type BillingInterval,
} from '@aglyn/tenant-data-admin/server/billing-addons'
import { isLiveSubscriptionStatus } from '@aglyn/aglyn/app-utils/org-billing-doc'
import type { StripeCall } from './immediate-charge'

/**
 * Stripe objects for a Custom contract's self-serve additions (AGL-4233).
 *
 * A contract's add-ons sell at the deal's own rates, which no catalog price
 * carries, so each one bills on a per-workspace price under the deal's
 * "Enterprise — {org}" product: minted the first time it is bought, found
 * again by its lookup key every time after, and tagged with the add-on kind
 * (`CONTRACT_ADDON_KIND_METADATA`) so every reader of the subscription —
 * the webhook's `seatAddons` mirror included — knows what it sells.
 */

/**
 * The deal's product: the "Enterprise — {org}" product the provisioning door
 * made, found by its metadata. Created with the same metadata when a deal
 * somehow has none, so provisioning and additions always share one.
 */
export async function contractProductId(
  stripe: StripeCall,
  orgId: string,
  orgName: string,
): Promise<string> {
  const query = `active:'true' AND metadata['orgId']:'${orgId}' AND metadata['custom']:'true'`
  const found = await stripe(
    'GET',
    `products/search?query=${encodeURIComponent(query)}`,
  )
  const existing = (found?.data ?? [])[0]
  if (existing?.id) return String(existing.id)
  const created = await stripe(
    'POST',
    'products',
    new URLSearchParams({
      name: `Enterprise — ${orgName}`.slice(0, 250),
      'metadata[orgId]': orgId,
      'metadata[custom]': 'true',
    }),
  )
  return String(created.id)
}

/**
 * The price a contract sells `kind` at, on `interval`, at `unitUsd` a month
 * (a yearly price bills twelve months). Found by lookup key, minted when
 * missing. A renegotiated rate is a NEW price under a new key — Stripe prices
 * are immutable — and the next quantity change moves the item onto it.
 */
export async function ensureContractAddonPrice(
  stripe: StripeCall,
  options: {
    orgId: string
    orgName: string
    kind: AddonKind
    interval: BillingInterval
    unitUsd: number
  },
): Promise<string> {
  const { orgId, orgName, kind, interval, unitUsd } = options
  const unitAmountCents = Math.round(unitUsd * (interval === 'year' ? 12 : 1) * 100)
  const lookupKey = contractAddonLookupKey(orgId, kind, interval, unitAmountCents)
  const listed = await stripe(
    'GET',
    `prices?active=true&limit=1&lookup_keys[]=${encodeURIComponent(lookupKey)}`,
  )
  const existing = (listed?.data ?? [])[0]
  if (existing?.id) return String(existing.id)
  const productId = await contractProductId(stripe, orgId, orgName)
  const created = await stripe(
    'POST',
    'prices',
    new URLSearchParams({
      product: productId,
      currency: 'usd',
      unit_amount: String(unitAmountCents),
      'recurring[interval]': interval,
      lookup_key: lookupKey,
      nickname: `Contract addition: ${kind}`,
      [`metadata[${CONTRACT_ADDON_KIND_METADATA}]`]: kind,
      'metadata[orgId]': orgId,
      'metadata[contractAddon]': 'true',
    }),
  )
  return String(created.id)
}

/**
 * How a contract's addition reaches its bill (AGL-4233). A card deal is
 * charged now and granted once paid, exactly as a Pro add-on is
 * (`immediateChargeParams`). An invoice deal (`send_invoice`, net terms) is
 * prorated onto its NEXT invoice and granted now: nothing is invoiced on the
 * spot, which is what net terms already promise.
 */
export function contractBillsOnNextInvoice(subscription: {
  collection_method?: string | null
} | null | undefined): boolean {
  return subscription?.collection_method === 'send_invoice'
}

/*==========================================================================
 * A YEARLY CONTRACT'S USAGE BILLS MONTHLY (AGL-4233, decided 2026-11-30)
 *
 * Usage past a contract invoices every month, on its own invoice, whatever
 * the contract's own interval. A monthly contract carries the shared monthly
 * metered item on its plan subscription, like Pro. A yearly one cannot: Stripe
 * refuses mixed intervals on one subscription, and the yearly metered price
 * would hold a year of usage until renewal. So a yearly contract's usage rides
 * a SEPARATE monthly subscription on the same customer, carrying only the
 * monthly metered price. The meter is keyed by customer, so the rollup's one
 * event per month lands on it unchanged and invoices at that month's close.
 *
 * The usage subscription carries no `metadata.orgId`, so the webhook's plan
 * mirror skips it (it is not the plan); its invoices still resolve to the
 * workspace by customer, so tax records, receipts and dunning treat them as
 * any other Aglyn invoice. It is tagged `metadata.contractUsageOrgId`, which
 * is how it is found again.
 *=========================================================================*/

/** The metadata key that marks a contract's monthly usage subscription. */
export const CONTRACT_USAGE_SUBSCRIPTION_METADATA = 'contractUsageOrgId'

/** Whether a contract on this plan interval bills its usage on its own monthly subscription. */
export function contractUsageBillsOnOwnSubscription(planInterval: string | null | undefined): boolean {
  return planInterval === 'year'
}

async function stripeFetch(
  secretKey: string,
  method: 'GET' | 'POST',
  path: string,
  body?: URLSearchParams,
  idempotencyKey?: string,
): Promise<any> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    ...(body ? { body: body.toString() } : {}),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(payload?.error?.message ?? `Stripe ${path} failed`)
  return payload
}

async function liveSubscriptions(secretKey: string, customerId: string): Promise<any[]> {
  const list = await stripeFetch(
    secretKey,
    'GET',
    `subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=100`,
  )
  return (list?.data ?? []).filter((subscription: any) =>
    isLiveSubscriptionStatus(subscription?.status),
  )
}

const isUsageSubscriptionOf = (orgId: string) => (subscription: any) =>
  subscription?.metadata?.[CONTRACT_USAGE_SUBSCRIPTION_METADATA] === orgId

/**
 * Make sure a yearly contract's usage has a monthly subscription to invoice
 * on. Resumes one that was set to end, creates one when there is none, and
 * creates nothing when ANY live subscription on the customer already carries
 * a metered item: two metered items on one customer would bill every event
 * twice. Best effort: errors are logged and answered `'not-attached'`, and
 * the webhook asks again on the plan subscription's next event.
 */
export async function ensureContractUsageSubscription(options: {
  secretKey: string
  orgId: string
  customerId: string
  /** The contract's (yearly) plan subscription, whose collection terms it copies. */
  planSubscription: any
}): Promise<'present' | 'resumed' | 'created' | 'not-attached'> {
  const { secretKey, orgId, customerId, planSubscription } = options
  const priceId = meteredPriceId('month')
  if (!priceId) {
    console.warn('[contract-usage] no monthly metered price is configured', { orgId })
    return 'not-attached'
  }
  try {
    const live = await liveSubscriptions(secretKey, customerId)
    const own = live.find(isUsageSubscriptionOf(orgId))
    if (own) {
      if (!own.cancel_at_period_end) return 'present'
      await stripeFetch(
        secretKey,
        'POST',
        `subscriptions/${encodeURIComponent(String(own.id))}`,
        new URLSearchParams({ cancel_at_period_end: 'false' }),
      )
      return 'resumed'
    }
    const metered = live.some((subscription: any) =>
      (subscription?.items?.data ?? []).some((item: any) => isMeteredPriceId(item?.price?.id)),
    )
    if (metered) return 'present'

    const collection =
      planSubscription?.collection_method === 'send_invoice' ? 'send_invoice' : 'charge_automatically'
    const params = new URLSearchParams({
      customer: customerId,
      'items[0][price]': priceId,
      collection_method: collection,
      description: 'Usage past your agreement, billed monthly',
      proration_behavior: 'none',
      [`metadata[${CONTRACT_USAGE_SUBSCRIPTION_METADATA}]`]: orgId,
    })
    if (collection === 'send_invoice') {
      params.set('days_until_due', String(Number(planSubscription?.days_until_due) || 30))
    }
    const paymentMethod = planSubscription?.default_payment_method
    const paymentMethodId = typeof paymentMethod === 'string' ? paymentMethod : paymentMethod?.id
    if (collection === 'charge_automatically' && paymentMethodId) {
      params.set('default_payment_method', String(paymentMethodId))
    }
    if (planSubscription?.automatic_tax?.enabled === true) {
      params.set('automatic_tax[enabled]', 'true')
    }
    await stripeFetch(
      secretKey,
      'POST',
      'subscriptions',
      params,
      // Two deliveries racing must not mint two usage subscriptions: that
      // would invoice every meter event twice.
      `contract-usage:${orgId}:${String(planSubscription?.id ?? '')}`,
    )
    return 'created'
  } catch (error) {
    console.error('[contract-usage] usage subscription not ensured', { orgId, error })
    return 'not-attached'
  }
}

/**
 * End a contract's monthly usage subscription when usage billing stops or
 * the contract ends: at the period's end, so the usage already reported in
 * it still invoices. Answers how many were set to end. Best effort.
 */
export async function endContractUsageSubscription(options: {
  secretKey: string
  orgId: string
  customerId: string
}): Promise<number> {
  const { secretKey, orgId, customerId } = options
  try {
    const live = await liveSubscriptions(secretKey, customerId)
    let ended = 0
    for (const subscription of live.filter(isUsageSubscriptionOf(orgId))) {
      if (subscription.cancel_at_period_end) continue
      await stripeFetch(
        secretKey,
        'POST',
        `subscriptions/${encodeURIComponent(String(subscription.id))}`,
        new URLSearchParams({ cancel_at_period_end: 'true' }),
      )
      ended += 1
    }
    return ended
  } catch (error) {
    console.error('[contract-usage] usage subscription not ended', { orgId, error })
    return 0
  }
}
