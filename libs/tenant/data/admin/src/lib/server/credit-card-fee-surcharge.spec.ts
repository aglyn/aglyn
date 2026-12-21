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

import { payInvoiceWithCardSurcharge, settleRenewalCardFee } from './credit-card-fee'

interface Call {
  method: string
  path: string
  body: URLSearchParams
}

interface FakeState {
  invoiceStatus?: string
  autoAdvance?: boolean
  hasFee?: boolean
  funding?: string
  brand?: string
  confirm?: 'succeeded' | 'requires_action' | 'declined'
  attachFails?: boolean
}

function stripeFake(state: FakeState = {}) {
  const calls: Call[] = []
  const lines = {
    data: [
      { id: 'il_plan', amount: 10000, price: { product: 'prod_pro' } },
      ...(state.hasFee === false ? [] : [{ id: 'il_fee', amount: 300, price: { product: 'prod_fee' } }]),
    ],
  }
  const invoice = (status: string) => ({
    id: 'in_1',
    status,
    auto_advance: state.autoAdvance ?? false,
    customer: 'cus_1',
    subscription: 'sub_1',
    amount_remaining: 10980,
    lines,
  })
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    const path = url.replace('https://api.stripe.com/v1/', '').split('?')[0]
    calls.push({ method, path, body: new URLSearchParams(String(init.body ?? '')) })
    const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 402, json: async () => body }) as Response
    if (path === 'products/search') return json({ data: [{ id: 'prod_fee' }] })
    if (path === 'invoices/in_1/finalize') return json(invoice('open'))
    if (path === 'invoices/in_1/attach_payment') {
      return state.attachFails ? json({ error: { message: 'nope' } }, false) : json(invoice('open'))
    }
    if (path === 'invoices/in_1') return json(invoice(method === 'POST' ? 'open' : (state.invoiceStatus ?? 'draft')))
    if (path === 'subscriptions/sub_1') return json({ id: 'sub_1', default_payment_method: 'pm_1' })
    if (path === 'customers/cus_1') return json({ id: 'cus_1', address: { country: 'US', state: 'TX' } })
    if (path === 'payment_methods/pm_1') {
      return json({ id: 'pm_1', type: 'card', card: { funding: state.funding ?? 'credit', brand: state.brand ?? 'visa' } })
    }
    if (path === 'payment_intents') return json({ id: 'pi_s', status: 'requires_confirmation' })
    if (path === 'payment_intents/pi_s/confirm') {
      if (state.confirm === 'declined') return json({ error: { code: 'card_declined' } }, false)
      return json({ id: 'pi_s', status: state.confirm ?? 'succeeded', client_secret: 'sec' })
    }
    if (path === 'payment_intents/pi_s/cancel') return json({ id: 'pi_s', status: 'canceled' })
    if (path === 'credit_notes') return json({ id: 'cn_1' })
    throw new Error(`unexpected ${method} ${path}`)
  }) as unknown as typeof fetch
  return { calls, options: { secretKey: 'sk_test', fetchImpl } }
}

const posts = (calls: Call[]) => calls.filter((call) => call.method === 'POST').map((call) => call.path)

describe('settleRenewalCardFee', () => {
  it('finalizes with collection off, then pays with the fee flagged as a surcharge', async () => {
    const { calls, options } = stripeFake()
    const outcome = await settleRenewalCardFee('in_1', options)
    expect(outcome).toEqual({ kind: 'paid', paymentIntentId: 'pi_s' })
    expect(posts(calls)).toEqual([
      'invoices/in_1/finalize',
      'payment_intents',
      'invoices/in_1/attach_payment',
      'payment_intents/pi_s/confirm',
    ])
    expect(calls.find((c) => c.path === 'invoices/in_1/finalize')?.body.get('auto_advance')).toBe('false')
    const intent = calls.find((c) => c.path === 'payment_intents')!.body
    expect(intent.get('amount')).toBe('10980')
    expect(intent.get('amount_details[surcharge][amount]')).toBe('300')
    expect(intent.get('payment_method')).toBe('pm_1')
    expect(intent.get('payment_method_options[card][request_three_d_secure]')).toBe('automatic')
    expect(calls.find((c) => c.path === 'payment_intents/pi_s/confirm')?.body.get('off_session')).toBe('true')
  })

  it('on a decline, cancels our intent, credits the fee off and hands the invoice back to Stripe', async () => {
    const { calls, options } = stripeFake({ confirm: 'declined' })
    const outcome = await settleRenewalCardFee('in_1', options)
    expect(outcome.kind).toBe('fee-removed')
    expect(posts(calls)).toEqual([
      'invoices/in_1/finalize',
      'payment_intents',
      'invoices/in_1/attach_payment',
      'payment_intents/pi_s/confirm',
      'payment_intents/pi_s/cancel',
      'credit_notes',
      'invoices/in_1',
    ])
    expect(calls.find((c) => c.path === 'credit_notes')?.body.get('lines[0][invoice_line_item]')).toBe('il_fee')
    expect(calls.filter((c) => c.path === 'invoices/in_1' && c.method === 'POST')[0].body.get('auto_advance')).toBe('true')
  })

  it('treats an off-session 3-D Secure request as a decline', async () => {
    const { options } = stripeFake({ confirm: 'requires_action' })
    expect((await settleRenewalCardFee('in_1', options)).kind).toBe('fee-removed')
  })

  it('removes the fee without charging when the card is now debit or Amex', async () => {
    for (const state of [{ funding: 'debit' }, { brand: 'amex' }]) {
      const { calls, options } = stripeFake(state)
      expect((await settleRenewalCardFee('in_1', options)).kind).toBe('fee-removed')
      expect(posts(calls)).not.toContain('payment_intents')
      expect(posts(calls)).toContain('credit_notes')
    }
  })

  it('leaves an invoice without the fee, or one already handed back, alone', async () => {
    const noFee = stripeFake({ hasFee: false })
    expect(await settleRenewalCardFee('in_1', noFee.options)).toEqual({ kind: 'skipped', reason: 'no-fee-line' })
    expect(posts(noFee.calls)).toEqual([])
    const handedBack = stripeFake({ invoiceStatus: 'open', autoAdvance: true })
    expect(await settleRenewalCardFee('in_1', handedBack.options)).toEqual({ kind: 'skipped', reason: 'handed-back' })
    const paid = stripeFake({ invoiceStatus: 'paid' })
    expect((await settleRenewalCardFee('in_1', paid.options)).kind).toBe('skipped')
  })

  it('finishes an open invoice a cut-short run left with collection off', async () => {
    const { calls, options } = stripeFake({ invoiceStatus: 'open', autoAdvance: false })
    expect((await settleRenewalCardFee('in_1', options)).kind).toBe('paid')
    expect(posts(calls)).not.toContain('invoices/in_1/finalize')
  })
})

describe('payInvoiceWithCardSurcharge', () => {
  const input = {
    invoiceId: 'in_1',
    customerId: 'cus_1',
    paymentMethodId: 'pm_1',
    amountCents: 10980,
    surchargeCents: 300,
    offSession: false,
    idempotencyKey: 'k',
  }

  it('cancels our intent and charges nothing when the attach is refused', async () => {
    const { calls, options } = stripeFake({ attachFails: true })
    expect((await payInvoiceWithCardSurcharge(input, options)).kind).toBe('failed')
    expect(posts(calls)).toEqual(['payment_intents', 'invoices/in_1/attach_payment', 'payment_intents/pi_s/cancel'])
  })

  it('returns the challenge on a session payment', async () => {
    const { options } = stripeFake({ confirm: 'requires_action' })
    expect(await payInvoiceWithCardSurcharge(input, options)).toEqual({
      kind: 'requires_action',
      paymentIntentId: 'pi_s',
      clientSecret: 'sec',
    })
  })

  it('refuses amounts that do not fit a surcharge without calling Stripe', async () => {
    const { calls, options } = stripeFake()
    expect((await payInvoiceWithCardSurcharge({ ...input, surchargeCents: 0 }, options)).kind).toBe('failed')
    expect(calls).toEqual([])
  })
})
