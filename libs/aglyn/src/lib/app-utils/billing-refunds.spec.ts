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
  billingHistoryRows,
  invoiceStatusChip,
  resolveInvoiceCharges,
  summarizeChargeRefunds,
} from './billing-refunds'

/**
 * AGL-4330. Stripe leaves a refunded invoice `paid`; these hold that the
 * history says "Refunded" and writes the refund out as its own row.
 */
const refundedCharge = {
  id: 'ch_1',
  amount: 1918,
  amount_captured: 1918,
  amount_refunded: 1918,
  currency: 'usd',
  receipt_url: 'https://pay.stripe.com/receipts/r1',
  refunds: {
    data: [
      { id: 're_1', amount: 1918, currency: 'usd', created: 1797567104, status: 'succeeded' },
      { id: 're_failed', amount: 1918, currency: 'usd', created: 1797567105, status: 'failed' },
    ],
  },
}

describe('billing refunds', () => {
  it('reads what went back off the charge, leaving failed refunds out', () => {
    const summary = summarizeChargeRefunds(refundedCharge)
    expect(summary.refundedCents).toBe(1918)
    expect(summary.refunds.map((refund) => refund.id)).toEqual(['re_1'])
    expect(summary.refunds[0]?.receiptUrl).toBe('https://pay.stripe.com/receipts/r1')
  })

  it('reads a bare charge id as no refunds', () => {
    expect(summarizeChargeRefunds('ch_1').refunds).toEqual([])
  })

  it('names a whole refund, a part refund and a plain payment', () => {
    expect(invoiceStatusChip({ status: 'paid', paidCents: 1918, refundedCents: 1918 }).label).toBe('Refunded')
    expect(
      invoiceStatusChip({ status: 'paid', paidCents: 1918, refundedCents: 500, currency: 'usd' }),
    ).toEqual({ label: 'Partly refunded · $5.00 USD', color: 'warning' })
    expect(invoiceStatusChip({ status: 'paid', paidCents: 1918, refundedCents: 0 })).toEqual({
      label: 'Paid',
      color: 'success',
    })
  })

  it('gives each refund its own negative row beside its invoice', () => {
    const summary = summarizeChargeRefunds(refundedCharge)
    const rows = billingHistoryRows([
      { id: 'in_1', number: 'A-0001', currency: 'usd', created: '2026-12-17T00:00:00.000Z', refunds: summary.refunds },
      { id: 'in_2', number: 'A-0002', currency: 'usd', created: '2026-12-16T00:00:00.000Z', refunds: [] },
    ])
    expect(rows.map((row) => [row.kind, row.id])).toEqual([
      ['refund', 're_1'],
      ['invoice', 'in_1'],
      ['invoice', 'in_2'],
    ])
    expect(rows[0]).toMatchObject({ totalCents: -1918, number: 'A-0001', invoiceId: 'in_1' })
  })

  it('finds a domain invoice paid out of band through its captured hold', async () => {
    const reads: string[] = []
    const charges = await resolveInvoiceCharges(
      [
        { id: 'in_card', status: 'paid', charge: refundedCharge },
        { id: 'in_hold', status: 'paid', charge: null, metadata: { holdPaymentIntent: 'pi_hold' } },
        { id: 'in_void', status: 'void', charge: null, metadata: { holdPaymentIntent: 'pi_void' } },
      ],
      async (path) => {
        reads.push(path)
        return { latest_charge: { ...refundedCharge, id: 'ch_hold', amount_refunded: 500 } }
      },
    )
    expect(reads).toEqual(['payment_intents/pi_hold?expand[]=latest_charge.refunds'])
    expect(charges.get('in_card')?.chargeId).toBe('ch_1')
    expect(charges.get('in_hold')?.refundedCents).toBe(500)
    expect(charges.has('in_void')).toBe(false)
  })

  it('keeps the history when a hold cannot be read', async () => {
    const charges = await resolveInvoiceCharges(
      [{ id: 'in_hold', status: 'paid', metadata: { holdPaymentIntent: 'pi_hold' } }],
      async () => {
        throw new Error('down')
      },
    )
    expect(charges.size).toBe(0)
  })
})
