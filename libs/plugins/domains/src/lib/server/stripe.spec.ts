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

jest.mock('@aglyn/tenant-data-admin/server/usage-invoice', () => ({
  __esModule: true,
  chargeOrgUsageInvoice: jest.fn(),
  USAGE_INVOICE_API_VERSION: '2024-06-20',
}))

import { chargeOrgUsageInvoice } from '@aglyn/tenant-data-admin/server/usage-invoice'
import { captureDomainHold, holdDomain, refundInvoice, releaseDomainHold } from './stripe'

const chargeMock = chargeOrgUsageInvoice as jest.MockedFunction<typeof chargeOrgUsageInvoice>

const fetchMock = jest.fn()

function respond(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response
}

function invoiceWith(charge: { amount: number; amount_refunded: number }) {
  return respond(200, { id: 'in_1', payment_intent: { id: 'pi_1', latest_charge: { id: 'ch_1', ...charge } } })
}

beforeEach(() => {
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  process.env.STRIPE_SECRET_KEY = 'sk_test_x'
  process.env.STRIPE_PRODUCT_DOMAIN_REGISTRATION = 'prod_dom'
  chargeMock.mockReset()
})

afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY
  delete process.env.STRIPE_PRODUCT_DOMAIN_REGISTRATION
})

/** The calls made to Stripe, as `METHOD path` with their form bodies. */
function calls() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    at: `${init?.method ?? 'GET'} ${String(url).replace('https://api.stripe.com/v1/', '')}`,
    body: new URLSearchParams(String(init?.body ?? '')),
  }))
}

const HOLD_REQUEST = {
  orgId: 'org-1',
  stripeCustomerId: 'cus_1',
  amountCents: 1811,
  description: 'Domain transfer — testbakery.com, one year added',
  domain: 'testbakery.com',
  kind: 'domain-transfer' as const,
  attemptKey: 'testbakery.com-transfer-abc',
}

describe('a transfer in holds the card, then captures or lets it go (AGL-4316)', () => {
  beforeEach(() => {
    chargeMock.mockResolvedValue({
      ok: true,
      invoiceId: 'in_1',
      status: 'open',
      totalCents: 1811,
      amountPaidCents: 0,
      requiresAction: false,
      error: null,
    })
  })

  it('finalizes the invoice unpaid and authorizes its total with a manual-capture PaymentIntent', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, { id: 'cus_1', invoice_settings: { default_payment_method: 'pm_1' } }))
      .mockResolvedValueOnce(respond(200, { id: 'pi_1', status: 'requires_capture', amount: 1811 }))
      .mockResolvedValueOnce(respond(200, { id: 'in_1' }))
    expect(await holdDomain(HOLD_REQUEST)).toEqual({
      ok: true,
      invoiceId: 'in_1',
      paidCents: 0,
      code: null,
      holdId: 'pi_1',
      heldCents: 1811,
    })
    expect(chargeMock).toHaveBeenCalledWith(expect.objectContaining({ collect: false, amountCents: 1811 }))
    const [, intent, meta] = calls()
    expect(intent.at).toBe('POST payment_intents')
    expect(intent.body.get('capture_method')).toBe('manual')
    expect(intent.body.get('payment_method')).toBe('pm_1')
    expect(intent.body.get('amount')).toBe('1811')
    expect(intent.body.get('off_session')).toBe('true')
    expect(intent.body.get('metadata[invoiceId]')).toBe('in_1')
    expect(meta.at).toBe('POST invoices/in_1')
    expect(meta.body.get('metadata[holdPaymentIntent]')).toBe('pi_1')
  })

  it('voids the invoice and reports a decline when the card refuses the hold', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, { id: 'cus_1', invoice_settings: { default_payment_method: 'pm_1' } }))
      .mockResolvedValueOnce(
        respond(402, { error: { code: 'card_declined', payment_intent: { id: 'pi_1', status: 'requires_payment_method' } } }),
      )
      .mockResolvedValue(respond(200, { status: 'canceled' }))
    expect(await holdDomain(HOLD_REQUEST)).toMatchObject({ ok: false, code: 'declined', invoiceId: 'in_1' })
    const at = calls().map((call) => call.at)
    expect(at).toContain('POST payment_intents/pi_1/cancel')
    expect(at).toContain('POST invoices/in_1/void')
  })

  it('reports a card that asks to authenticate as requires-action', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, { id: 'cus_1', default_source: 'card_1' }))
      .mockResolvedValueOnce(
        respond(402, { error: { code: 'authentication_required', payment_intent: { id: 'pi_1', status: 'requires_payment_method' } } }),
      )
      .mockResolvedValue(respond(200, { status: 'canceled' }))
    expect(await holdDomain(HOLD_REQUEST)).toMatchObject({ ok: false, code: 'requires-action' })
  })

  it('captures the hold and marks its invoice paid out of band', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, { id: 'pi_1', status: 'succeeded', amount_received: 1811 }))
      .mockResolvedValueOnce(respond(200, { id: 'in_1', status: 'paid' }))
    expect(await captureDomainHold({ invoiceId: 'in_1', holdId: 'pi_1' })).toEqual({ ok: true, paidCents: 1811 })
    const [capture, paid] = calls()
    expect(capture.at).toBe('POST payment_intents/pi_1/capture')
    expect(paid.at).toBe('POST invoices/in_1/pay')
    expect(paid.body.get('paid_out_of_band')).toBe('true')
  })

  it('counts a capture whose answer was lost as captured when the intent says succeeded', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(400, { error: { code: 'payment_intent_unexpected_state' } }))
      .mockResolvedValueOnce(respond(200, { id: 'pi_1', status: 'succeeded', amount_received: 1811 }))
      .mockResolvedValueOnce(respond(200, { id: 'in_1', status: 'paid' }))
    expect(await captureDomainHold({ invoiceId: 'in_1', holdId: 'pi_1' })).toEqual({ ok: true, paidCents: 1811 })
  })

  it('cancels the hold and voids the invoice when the registrar refuses', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, { id: 'pi_1', status: 'canceled' }))
      .mockResolvedValueOnce(respond(200, { id: 'in_1', status: 'void' }))
    expect(await releaseDomainHold({ invoiceId: 'in_1', holdId: 'pi_1' })).toBe('released')
    const [cancel, voided] = calls()
    expect(cancel.at).toBe('POST payment_intents/pi_1/cancel')
    expect(voided.at).toBe('POST invoices/in_1/void')
  })

  it('says captured when the hold was already taken, so the caller refunds', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(400, { error: { code: 'payment_intent_unexpected_state' } }))
      .mockResolvedValueOnce(respond(200, { id: 'pi_1', status: 'succeeded' }))
    expect(await releaseDomainHold({ invoiceId: 'in_1', holdId: 'pi_1' })).toBe('captured')
  })

  it('refunds a captured hold through the PaymentIntent its invoice names', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, { id: 'in_1', payment_intent: null, metadata: { holdPaymentIntent: 'pi_1' } }))
      .mockResolvedValueOnce(
        respond(200, { id: 'pi_1', status: 'succeeded', latest_charge: { id: 'ch_1', amount: 1811, amount_refunded: 0 } }),
      )
      .mockResolvedValueOnce(respond(200, { id: 're_1', amount: 1811 }))
    expect(await refundInvoice('in_1', 'transfer-order-incorrect-auth-code')).toEqual({ ok: true, refundedCents: 1811 })
    expect(calls()[2].body.get('payment_intent')).toBe('pi_1')
  })

  it('refunds nothing for a hold never captured', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(200, { id: 'in_1', payment_intent: null, metadata: { holdPaymentIntent: 'pi_1' } }))
      .mockResolvedValueOnce(respond(200, { id: 'pi_1', status: 'canceled' }))
    expect(await refundInvoice('in_1', 'r')).toEqual({ ok: true, refundedCents: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('refunding a domain invoice never refunds twice (AGL-4314)', () => {
  it('makes no refund for a charge already fully refunded, and answers it as refunded', async () => {
    fetchMock.mockResolvedValueOnce(invoiceWith({ amount: 1599, amount_refunded: 1599 }))
    expect(await refundInvoice('in_1', 'transfer-order-incorrect-auth-code')).toEqual({
      ok: true,
      refundedCents: 1599,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('expand[]=payment_intent.latest_charge')
  })

  it('refunds only what is left of a partly refunded charge', async () => {
    fetchMock
      .mockResolvedValueOnce(invoiceWith({ amount: 1599, amount_refunded: 500 }))
      .mockResolvedValueOnce(respond(200, { id: 're_1', amount: 1099 }))
    expect(await refundInvoice('in_1', 'r')).toEqual({ ok: true, refundedCents: 1599 })
    const body = new URLSearchParams(String(fetchMock.mock.calls[1][1].body))
    expect(body.get('amount')).toBe('1099')
    expect(fetchMock.mock.calls[1][1].headers['Idempotency-Key']).toBe('dom-refund-in_1-rest-500')
  })

  it('refunds an untouched charge in full', async () => {
    fetchMock
      .mockResolvedValueOnce(invoiceWith({ amount: 1599, amount_refunded: 0 }))
      .mockResolvedValueOnce(respond(200, { id: 're_1', amount: 1599 }))
    expect(await refundInvoice('in_1', 'r')).toEqual({ ok: true, refundedCents: 1599 })
    const body = new URLSearchParams(String(fetchMock.mock.calls[1][1].body))
    expect(body.get('amount')).toBeNull()
    expect(fetchMock.mock.calls[1][1].headers['Idempotency-Key']).toBe('dom-refund-in_1')
  })
})
