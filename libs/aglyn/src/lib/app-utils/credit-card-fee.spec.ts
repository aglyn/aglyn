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
  CREDIT_CARD_FEE,
  creditCardFeeCents,
  creditCardFeeIsOn,
  creditCardFeeNotice,
  creditCardFeePercent,
  creditCardFeeRateCap,
} from './credit-card-fee'

const ON = '2027-01-15'
// Noon Central on Jan 20, 2027.
const AFTER = new Date('2027-01-20T18:00:00Z')
const texasCredit = { funding: 'credit', country: 'US', state: 'TX', at: AFTER }

describe('credit card fee', () => {
  it('is off everywhere while no start day is set', () => {
    expect(CREDIT_CARD_FEE.startsOn).toBeNull()
    expect(creditCardFeeIsOn(AFTER)).toBe(false)
    expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit })).toBe(0)
    expect(creditCardFeeNotice(AFTER)).toBeNull()
  })

  it('starts on its day in US Central, not UTC', () => {
    // 2027-01-15T03:00Z is still Jan 14 in Central.
    expect(creditCardFeeIsOn(new Date('2027-01-15T03:00:00Z'), ON)).toBe(false)
    expect(creditCardFeeIsOn(new Date('2027-01-15T07:00:00Z'), ON)).toBe(true)
    expect(creditCardFeeIsOn(AFTER, 'not a date')).toBe(false)
  })

  it('is 3% on a small invoice, where the card costs us more than that', () => {
    // $69: 3% = $2.07; our cost 2.9% + 30¢ = $2.30.
    expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit }, ON)).toBe(207)
  })

  it('is our cost, not 3%, once 2.9% + 30¢ is lower', () => {
    // $1,500: 3% = $45.00; our cost = $43.50 + $0.30 = $43.80.
    expect(creditCardFeeCents({ amountCents: 150000, ...texasCredit }, ON)).toBe(4380)
  })

  it.each(['debit', 'prepaid', 'unknown', '', null, undefined])(
    'is never charged on a %p card',
    (funding) => {
      expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit, funding }, ON)).toBe(0)
    },
  )

  it.each(['CT', 'MA', 'ME', 'PR'])('is not charged in %s', (state) => {
    expect(creditCardFeeRateCap('US', state)).toBe(0)
    expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit, state }, ON)).toBe(0)
  })

  it('is not charged on American Express, and is on other brands', () => {
    expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit, brand: 'amex' }, ON)).toBe(0)
    expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit, brand: 'AMEX' }, ON)).toBe(0)
    expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit, brand: 'visa' }, ON)).toBe(207)
  })

  it('stays off in Oklahoma, whose cap needs a home-page notice', () => {
    expect(creditCardFeeRateCap('US', 'OK')).toBe(0)
  })

  it('states the exact rate for the checkout label', () => {
    expect(creditCardFeePercent(207, 6900)).toBe(3)
    expect(creditCardFeePercent(4380, 150000)).toBe(2.92)
    expect(creditCardFeePercent(0, 6900)).toBe(0)
  })

  it('takes a lower state cap', () => {
    expect(creditCardFeeRateCap('US', 'US-CO')).toBe(0.02)
    expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit, state: 'CO' }, ON)).toBe(138)
  })

  it('is not charged outside the US or without a state', () => {
    expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit, country: 'CA' }, ON)).toBe(0)
    expect(creditCardFeeCents({ amountCents: 6900, ...texasCredit, state: '' }, ON)).toBe(0)
  })

  it('is nothing on a zero or negative amount', () => {
    expect(creditCardFeeCents({ amountCents: 0, ...texasCredit }, ON)).toBe(0)
    expect(creditCardFeeCents({ amountCents: -500, ...texasCredit }, ON)).toBe(0)
  })

  it('names the cap and the free ways to pay once it is on', () => {
    expect(creditCardFeeNotice(AFTER, ON)).toMatch(/up to 3%/)
    expect(creditCardFeeNotice(AFTER, ON)).toMatch(/Bank accounts and debit cards have no fee/)
  })
})
