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
 * WHAT THE CUSTOMER READS AND TICKS BEFORE A 12-MONTH COMMITMENT (AGL-4286).
 *
 * A yearly plan paid monthly is only fair if nobody enters it by accident.
 * The confirm step is where that is settled: it states the term in plain
 * words, never says "until you cancel" about a plan that does not stop when
 * cancelled, and carries the statement the customer must tick.
 */

import { commitmentStatement, purchaseConfirmQuote } from './purchase-confirm-quote'

const BASE = {
  planLabel: 'Pro',
  subtotalCents: 4900,
  discountCents: 0,
  totalCents: 4900,
  currency: 'usd',
  taxComplete: true,
  promotionCode: '',
  promotionDuration: null,
  promotionDurationInMonths: null,
} as const

const NOW = new Date('2027-01-18T15:00:00Z')

describe('the confirm for a yearly plan paid monthly', () => {
  const quote = purchaseConfirmQuote({ ...BASE, interval: 'yearMonthly', now: NOW })

  it('names the plan as the yearly price on a 12-month commitment', () => {
    expect(quote.description).toContain(
      'Pro, the yearly price, paid monthly on a 12-month commitment.',
    )
    expect(quote.confirmationText).toBe('Pay $49.00')
  })

  it('states the renewal per month for the term, never "until you cancel"', () => {
    expect(quote.description).toContain('It renews at $49.00 per month for the 12-month term.')
    expect(quote.description).not.toContain('until you cancel')
    expect(quote.description).not.toContain('per year')
  })

  it('carries the statement to tick: 12 payments, the end date, what a cancel does, the renewal', () => {
    expect(quote.commitment).toBeDefined()
    expect(quote.commitment).toContain('12-month commitment to Pro')
    expect(quote.commitment).toContain('12 monthly payments')
    expect(quote.commitment).toMatch(/2028/)
    expect(quote.commitment).toContain(
      'If I cancel before then, the plan stays on and I keep paying monthly until that date.',
    )
    expect(quote.commitment).toContain('renews for another 12 months unless I cancel first')
  })

  it('keeps the same words on a discounted first charge', () => {
    for (const duration of ['once', 'forever', 'repeating'] as const) {
      const discounted = purchaseConfirmQuote({
        ...BASE,
        interval: 'yearMonthly',
        now: NOW,
        discountCents: 490,
        totalCents: 4410,
        promotionCode: 'TENOFF',
        promotionDuration: duration,
        promotionDurationInMonths: duration === 'repeating' ? 3 : null,
      })
      expect(discounted.description).not.toContain('until you cancel')
      expect(discounted.description).toContain('for the 12-month term')
      expect(discounted.commitment).toBeDefined()
    }
  })

  it('makes no promise about the price', () => {
    // `no-price-commitment.spec.ts` bans these across the product; the
    // commitment is the customer's to the term, never ours to a price.
    for (const text of [quote.description, quote.commitment ?? '']) {
      expect(text).not.toMatch(/price lock|locked|guarantee|forever/i)
    }
  })
})

describe('CONTROL: the other two ways to pay are unchanged', () => {
  it('monthly runs until you cancel and asks for no tick', () => {
    const quote = purchaseConfirmQuote({ ...BASE, interval: 'month', subtotalCents: 6900, totalCents: 6900 })
    expect(quote.description).toContain('Pro, billed monthly.')
    expect(quote.description).toContain('It renews at $69.00 per month until you cancel.')
    expect(quote.commitment).toBeUndefined()
  })

  it('yearly runs until you cancel and asks for no tick', () => {
    const quote = purchaseConfirmQuote({ ...BASE, interval: 'year', subtotalCents: 58800, totalCents: 58800 })
    expect(quote.description).toContain('Pro, billed yearly.')
    expect(quote.description).toContain('It renews at $588.00 per year until you cancel.')
    expect(quote.commitment).toBeUndefined()
  })
})

describe('the statement itself', () => {
  it('uses the end date the server worked out for a plan change', () => {
    const statement = commitmentStatement({
      planLabel: 'Starter',
      endsAt: new Date('2028-07-18T15:00:00Z'),
    })
    expect(statement).toContain('12-month commitment to Starter')
    expect(statement).toMatch(/July 1[78], 2028|1[78] July 2028/)
  })
})
