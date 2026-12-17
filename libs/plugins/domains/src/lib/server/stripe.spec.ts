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

import { refundInvoice } from './stripe'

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
})

afterEach(() => {
  delete process.env.STRIPE_SECRET_KEY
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
