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
 * REFUNDS IN BILLING HISTORY (AGL-4330).
 *
 * Stripe never changes an invoice's status when its payment is refunded: a
 * refunded invoice stays `paid`. So the Billing history on the owner's
 * Billing page and on the staff org page read "paid" over money that had
 * already gone back, and nothing in either table said a refund happened.
 *
 * The refund lives on the CHARGE that paid the invoice. Two shapes reach it:
 *
 *  - an invoice paid by its own charge (subscriptions, add-ons): the
 *    invoice's `charge`, expanded with its `refunds`;
 *  - a domain invoice, marked paid out of band because the money was a hold
 *    PaymentIntent captured beside it: the invoice names that intent in its
 *    metadata (`holdPaymentIntent`), and the intent's `latest_charge` holds
 *    the refunds.
 *
 * Everything here is plain data in and out, so both history routes, both
 * tables and the staff refund card describe a refund the same way.
 */

/** The Stripe API version both history routes pin: it still has `invoice.charge`. */
export const BILLING_HISTORY_STRIPE_VERSION = '2024-06-20'

/** The invoice metadata key naming a domain invoice's captured hold. */
export const INVOICE_HOLD_METADATA_KEY = 'holdPaymentIntent'

/** One refund on a charge, as the history shows it. */
export interface BillingRefund {
  id: string
  amountCents: number
  currency: string
  created: string | null
  /** Stripe's own: `succeeded`, `pending`, `requires_action`. */
  status: string | null
  /**
   * The receipt that shows the refund. Stripe has no separate URL per
   * refund: the charge's receipt page lists the refund under the payment
   * once one is made, and that page is what Stripe's refund email links to.
   */
  receiptUrl: string | null
}

/** What a charge says about the money that went back. */
export interface ChargeRefundSummary {
  chargeId: string | null
  /** What the charge took, which a refund is measured against. */
  paidCents: number
  /** Stripe's own running total: the one figure that cannot drift. */
  refundedCents: number
  /** Newest first, failed and canceled refunds left out. */
  refunds: BillingRefund[]
  receiptUrl: string | null
}

export const NO_REFUNDS: ChargeRefundSummary = {
  chargeId: null,
  paidCents: 0,
  refundedCents: 0,
  refunds: [],
  receiptUrl: null,
}

const iso = (seconds: unknown): string | null => {
  const value = Number(seconds)
  return Number.isFinite(value) && value > 0
    ? new Date(value * 1000).toISOString()
    : null
}

/** Refunds that moved money, or are moving it. */
const COUNTED_REFUND_STATUSES = new Set(['succeeded', 'pending', 'requires_action'])

/**
 * A Stripe charge (with `refunds` expanded, or a bare id) → its refunds.
 * A bare id or nothing reads as no refunds, never as a fault.
 */
export function summarizeChargeRefunds(charge: unknown): ChargeRefundSummary {
  if (!charge || typeof charge !== 'object') return NO_REFUNDS
  const value = charge as Record<string, any>
  const currency = String(value['currency'] ?? 'usd')
  const receiptUrl =
    typeof value['receipt_url'] === 'string' ? value['receipt_url'] : null
  const list = Array.isArray(value['refunds']?.data) ? value['refunds'].data : []
  const refunds: BillingRefund[] = list
    .filter((refund: any) => COUNTED_REFUND_STATUSES.has(String(refund?.status ?? '')))
    .map((refund: any) => ({
      id: String(refund?.id ?? ''),
      amountCents: Number(refund?.amount ?? 0),
      currency: String(refund?.currency ?? currency),
      created: iso(refund?.created),
      status: refund?.status ?? null,
      receiptUrl,
    }))
    .sort((a: BillingRefund, b: BillingRefund) =>
      String(b.created ?? '').localeCompare(String(a.created ?? '')),
    )
  return {
    chargeId: typeof value['id'] === 'string' ? value['id'] : null,
    paidCents: Number(value['amount_captured'] ?? value['amount'] ?? 0),
    refundedCents: Number(value['amount_refunded'] ?? 0),
    refunds,
    receiptUrl,
  }
}

export type RefundState = 'refunded' | 'partly-refunded' | null

/** Whole, part or none: Stripe's `amount_refunded` against what was taken. */
export function refundState(paidCents: number, refundedCents: number): RefundState {
  if (!(refundedCents > 0)) return null
  return paidCents > 0 && refundedCents < paidCents ? 'partly-refunded' : 'refunded'
}

export const formatBillingMoney = (cents: number, currency: string): string =>
  `${cents < 0 ? '−' : ''}$${(Math.abs(cents) / 100).toFixed(2)} ${currency.toUpperCase()}`

export type BillingChipColor = 'default' | 'success' | 'warning' | 'error' | 'info'

/**
 * The status chip, in words, for an invoice row.
 *
 * A refund outranks `paid`: it is the newer fact. The colours are the ones
 * the commerce order list already uses for the same states (refunded in
 * `error`, a payment in `success`), so a refund reads the same everywhere.
 */
export function invoiceStatusChip(invoice: {
  status: string | null
  refundedCents?: number
  paidCents?: number
  currency?: string
}): { label: string; color: BillingChipColor } {
  const state = refundState(invoice.paidCents ?? 0, invoice.refundedCents ?? 0)
  if (state === 'refunded') return { label: 'Refunded', color: 'error' }
  if (state === 'partly-refunded') {
    return {
      label: `Partly refunded · ${formatBillingMoney(invoice.refundedCents ?? 0, invoice.currency ?? 'usd')}`,
      color: 'warning',
    }
  }
  switch (invoice.status) {
    case 'paid':
      return { label: 'Paid', color: 'success' }
    case 'open':
      return { label: 'Open', color: 'warning' }
    case 'void':
      return { label: 'Void', color: 'default' }
    case 'uncollectible':
      return { label: 'Uncollectible', color: 'error' }
    case null:
    case undefined:
    case '':
      return { label: '—', color: 'default' }
    default:
      return {
        label: invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1),
        color: 'default',
      }
  }
}

/** The chip for a refund's own row. */
export function refundStatusChip(refund: Pick<BillingRefund, 'status'>): {
  label: string
  color: BillingChipColor
} {
  return refund.status === 'succeeded'
    ? { label: 'Refund', color: 'info' }
    : { label: 'Refund pending', color: 'warning' }
}

/** An invoice as the history routes serialize it, with its refunds. */
export interface InvoiceWithRefunds {
  id: string
  number: string | null
  currency: string
  created: string | null
  refunds?: BillingRefund[]
}

/** A refund's own row in the history, beside the invoice it returned. */
export interface BillingRefundRow {
  kind: 'refund'
  /** The refund's id: unique beside the invoice ids. */
  id: string
  invoiceId: string
  number: string | null
  created: string | null
  status: string | null
  /** Negative: money that went back. */
  totalCents: number
  amountDueCents: number
  currency: string
  receiptUrl: string | null
}

/**
 * Invoices → the history's rows: each invoice, then a row for each refund
 * of it, newest refund first. The invoice keeps its own date and amount, so
 * a fully refunded $19.18 reads as two rows: +$19.18 and −$19.18.
 */
export function billingHistoryRows<T extends InvoiceWithRefunds>(
  invoices: readonly T[],
): Array<(T & { kind: 'invoice' }) | BillingRefundRow> {
  const rows: Array<(T & { kind: 'invoice' }) | BillingRefundRow> = []
  for (const invoice of invoices) {
    for (const refund of invoice.refunds ?? []) {
      rows.push({
        kind: 'refund',
        id: refund.id,
        invoiceId: invoice.id,
        number: invoice.number,
        created: refund.created,
        status: refund.status,
        totalCents: -refund.amountCents,
        amountDueCents: -refund.amountCents,
        currency: refund.currency || invoice.currency,
        receiptUrl: refund.receiptUrl,
      })
    }
    rows.push({ ...invoice, kind: 'invoice' })
  }
  return rows
}

/** A Stripe GET: the parsed body, or null when Stripe did not answer. */
export type StripeGet = (path: string) => Promise<Record<string, any> | null>

/**
 * The charge behind each invoice, keyed by invoice id, with its refunds.
 *
 * An invoice listed with `expand[]=data.charge.refunds` already carries it
 * and costs nothing. A domain invoice paid out of band has no `charge`, so
 * its hold is read, one request each, all at once. A read that fails leaves
 * that invoice without refund rows rather than failing the history: the
 * invoices are the primary data, and they arrived.
 */
export async function resolveInvoiceCharges(
  invoices: readonly any[],
  stripeGet: StripeGet,
): Promise<Map<string, ChargeRefundSummary>> {
  const summaries = new Map<string, ChargeRefundSummary>()
  await Promise.all(
    invoices.map(async (invoice) => {
      const id = String(invoice?.id ?? '')
      if (!id) return
      if (invoice?.charge && typeof invoice.charge === 'object') {
        summaries.set(id, summarizeChargeRefunds(invoice.charge))
        return
      }
      const holdId = invoice?.metadata?.[INVOICE_HOLD_METADATA_KEY]
      if (typeof holdId !== 'string' || !holdId || invoice?.status !== 'paid') return
      try {
        const intent = await stripeGet(
          `payment_intents/${encodeURIComponent(holdId)}?expand[]=latest_charge.refunds`,
        )
        const charge = intent?.['latest_charge']
        if (charge && typeof charge === 'object') {
          summaries.set(id, summarizeChargeRefunds(charge))
        }
      } catch {
        // No refund rows for this invoice; the rest of the history stands.
      }
    }),
  )
  return summaries
}

/** The refund fields an invoice gains in both history routes. */
export function invoiceRefundFields(summary: ChargeRefundSummary | undefined): {
  paidCents: number
  refundedCents: number
  refunds: BillingRefund[]
  receiptUrl: string | null
} {
  const value = summary ?? NO_REFUNDS
  return {
    paidCents: value.paidCents,
    refundedCents: value.refundedCents,
    refunds: value.refunds,
    receiptUrl: value.receiptUrl,
  }
}
