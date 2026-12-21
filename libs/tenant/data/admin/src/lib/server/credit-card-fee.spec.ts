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

jest.mock('@aglyn/aglyn/app-utils/credit-card-fee', () => {
  const actual = jest.requireActual('@aglyn/aglyn/app-utils/credit-card-fee')
  return {
    ...actual,
    // Switched on for these tests: the shipped start day is null.
    creditCardFeeIsOn: (at?: Date) => actual.creditCardFeeIsOn(at, '2027-01-15'),
    creditCardFeeCents: (input: unknown) => actual.creditCardFeeCents(input, '2027-01-15'),
  }
})

import { addCreditCardFeeToRenewal, creditCardFeeLineParams, paymentMethodFunding } from './credit-card-fee'

const AT = new Date('2027-01-20T18:00:00Z')

interface Call {
  method: string
  url: string
  body: string
  key: string | null
}

function stripeFake(overrides: { funding?: string; state?: string; lines?: unknown[]; status?: string; metadata?: Record<string, string> } = {}) {
  const calls: Call[] = []
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    const headers = (init.headers ?? {}) as Record<string, string>
    calls.push({ method, url, body: String(init.body ?? ''), key: headers['Idempotency-Key'] ?? null })
    const path = url.replace('https://api.stripe.com/v1/', '').split('?')[0]
    const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
    if (path === 'products/search') return json({ data: [{ id: 'prod_fee' }] })
    if (path.startsWith('invoices/')) {
      return json({
        id: 'in_1',
        status: overrides.status ?? 'draft',
        total_excluding_tax: 6900,
        lines: { data: overrides.lines ?? [{ price: { product: 'prod_pro' } }] },
      })
    }
    if (path.startsWith('subscriptions/')) {
      return json({ id: 'sub_1', default_payment_method: 'pm_1', metadata: overrides.metadata ?? { orgId: 'org_1', plan: 'pro' } })
    }
    if (path.startsWith('customers/')) {
      return json({ id: 'cus_1', address: { country: 'US', state: overrides.state ?? 'TX' } })
    }
    if (path.startsWith('payment_methods/')) {
      return json({ id: 'pm_1', type: 'card', card: { funding: overrides.funding ?? 'credit' } })
    }
    if (path === 'invoiceitems') return json({ id: 'ii_fee' })
    throw new Error(`unexpected ${method} ${path}`)
  }) as unknown as typeof fetch
  return { calls, options: { secretKey: 'sk_test', fetchImpl } }
}

const renewal = {
  id: 'in_1',
  status: 'draft',
  billing_reason: 'subscription_cycle',
  currency: 'usd',
  customer: 'cus_1',
  subscription: 'sub_1',
}

describe('addCreditCardFeeToRenewal', () => {
  it('adds the fee to a credit-card renewal, once, keyed by the invoice', async () => {
    const stripe = stripeFake()
    const outcome = await addCreditCardFeeToRenewal(renewal, stripe.options, AT)
    expect(outcome).toEqual({ kind: 'added', amountCents: 207, invoiceItemId: 'ii_fee' })
    const post = stripe.calls.find((call) => call.method === 'POST')
    expect(post?.url).toMatch(/invoiceitems$/)
    expect(new URLSearchParams(post?.body).get('invoice')).toBe('in_1')
    expect(new URLSearchParams(post?.body).get('price_data[unit_amount]')).toBe('207')
    expect(post?.key).toBe('aglyn-credit-card-fee-in_1')
  })

  it('leaves an invoice that already carries the fee alone', async () => {
    const stripe = stripeFake({ lines: [{ price: { product: 'prod_fee' } }] })
    const outcome = await addCreditCardFeeToRenewal(renewal, stripe.options, AT)
    expect(outcome).toEqual({ kind: 'skipped', reason: 'already-added' })
    expect(stripe.calls.some((call) => call.method === 'POST')).toBe(false)
  })

  it.each([
    [{ funding: 'debit' }, 'no-fee-for-this-payer'],
    [{ state: 'CT' }, 'no-fee-for-this-payer'],
    [{ metadata: {} }, 'not-a-workspace-plan'],
    [{ status: 'open' }, 'not-a-draft'],
  ])('charges nothing for %p', async (overrides, reason) => {
    const stripe = stripeFake(overrides)
    const outcome = await addCreditCardFeeToRenewal(renewal, stripe.options, AT)
    expect(outcome).toEqual({ kind: 'skipped', reason })
    expect(stripe.calls.some((call) => call.method === 'POST')).toBe(false)
  })

  it('skips a first invoice or a plan switch without calling Stripe', async () => {
    const stripe = stripeFake()
    for (const billing_reason of ['subscription_create', 'subscription_update', 'manual']) {
      const outcome = await addCreditCardFeeToRenewal({ ...renewal, billing_reason }, stripe.options, AT)
      expect(outcome).toEqual({ kind: 'skipped', reason: 'not-a-renewal' })
    }
    expect(stripe.calls).toHaveLength(0)
  })

  it('does nothing while the fee is off', async () => {
    const stripe = stripeFake()
    const outcome = await addCreditCardFeeToRenewal(renewal, stripe.options, new Date('2027-01-01T18:00:00Z'))
    expect(outcome).toEqual({ kind: 'skipped', reason: 'fee-off' })
    expect(stripe.calls).toHaveLength(0)
  })
})

describe('credit card fee helpers', () => {
  it('reads funding off a card and nothing off a bank account', () => {
    expect(paymentMethodFunding({ type: 'card', card: { funding: 'credit' } })).toBe('credit')
    expect(paymentMethodFunding({ type: 'us_bank_account', us_bank_account: {} })).toBeNull()
  })

  it('builds a tax-exclusive one-time line', () => {
    expect(creditCardFeeLineParams('add_invoice_items[1]', 207, 'prod_fee')).toEqual({
      'add_invoice_items[1][price_data][product]': 'prod_fee',
      'add_invoice_items[1][price_data][currency]': 'usd',
      'add_invoice_items[1][price_data][unit_amount]': '207',
      'add_invoice_items[1][price_data][tax_behavior]': 'exclusive',
      'add_invoice_items[1][quantity]': '1',
    })
  })
})
