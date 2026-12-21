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
 * Rate conditions (AGL-4255): a rate offered only to orders whose price, or
 * whose weight, falls between a minimum and a maximum, the way Shopify sets one.
 */
import {
  describeRateConditions,
  planCheckoutShipping,
  rateConditionMet,
  rateHasConditions,
  resolveShippingRates,
  summarizeShippingCoverage,
  shippingOptionsInCurrency,
  type ShippingRate,
  type ShippingSettings,
} from './commerce-shipping'

// A store priced by weight, with free shipping over $150 beside it.
const byWeight = (upTo: number, amountCents: number) => ({ upTo, amountCents })
const settings: ShippingSettings = {
  zones: [
    { id: 'us-ca', name: 'United States and Canada', countries: ['US', 'CA'] },
    { id: 'au', name: 'Australia', countries: ['AU'] },
  ],
  rates: [
    {
      id: 'std',
      zoneId: 'us-ca',
      name: 'Standard',
      kind: 'weight_tiers',
      tiers: [byWeight(100, 475), byWeight(200, 715), byWeight(1197, 3115)],
    },
    { id: 'free', zoneId: 'us-ca', name: 'Free shipping', kind: 'flat', amountCents: 0, minSubtotalCents: 15000 },
    {
      id: 'au-std',
      zoneId: 'au',
      name: 'Standard',
      kind: 'weight_tiers',
      tiers: [byWeight(100, 1249), byWeight(1197, 6738)],
    },
  ],
}

describe('rate conditions (AGL-4255)', () => {
  it('free over $150 is offered only at $150 or more, and sorts first', () => {
    expect(resolveShippingRates(settings, 'US', { subtotalCents: 14999, totalGrams: 100 }).map((r) => r.rateId)).toEqual([
      'std',
    ])
    const at = resolveShippingRates(settings, 'US', { subtotalCents: 15000, totalGrams: 1134 })
    expect(at.map((r) => [r.rateId, r.amountCents])).toEqual([
      ['free', 0],
      ['std', 3115],
    ])
  })

  it('the condition belongs to its zone: Australia never sees the US free rate', () => {
    expect(resolveShippingRates(settings, 'AU', { subtotalCents: 50000, totalGrams: 100 }).map((r) => r.rateId)).toEqual([
      'au-std',
    ])
  })

  it('bounds are inclusive, and a maximum hides the rate above it', () => {
    const rate: ShippingRate = {
      id: 'r',
      zoneId: 'z',
      name: 'Light',
      kind: 'flat',
      amountCents: 500,
      minGrams: 100,
      maxGrams: 500,
      maxSubtotalCents: 10000,
    }
    expect(rateConditionMet(rate, { subtotalCents: 10000, totalGrams: 100 })).toBe(true)
    expect(rateConditionMet(rate, { subtotalCents: 10000, totalGrams: 500 })).toBe(true)
    expect(rateConditionMet(rate, { subtotalCents: 10000, totalGrams: 99 })).toBe(false)
    expect(rateConditionMet(rate, { subtotalCents: 10000, totalGrams: 501 })).toBe(false)
    expect(rateConditionMet(rate, { subtotalCents: 10001, totalGrams: 200 })).toBe(false)
  })

  it('a rate with no conditions, or blank ones, meets every cart', () => {
    const rate: ShippingRate = { id: 'r', zoneId: 'z', name: 'Flat', kind: 'flat', amountCents: 500 }
    expect(rateHasConditions(rate)).toBe(false)
    expect(rateConditionMet(rate, { subtotalCents: 0 })).toBe(true)
    const blank = { ...rate, minSubtotalCents: '' as unknown as number, maxGrams: -1 }
    expect(rateHasConditions(blank)).toBe(false)
    expect(rateConditionMet(blank, { subtotalCents: 0, totalGrams: 99999 })).toBe(true)
  })

  it('a cart no rate of its zone is offered to is refused, never shipped free', () => {
    const onlyConditioned: ShippingSettings = {
      zones: [{ id: 'us', name: 'US', countries: ['US'] }],
      rates: [{ id: 'free', zoneId: 'us', name: 'Free shipping', kind: 'flat', amountCents: 0, minSubtotalCents: 15000 }],
    }
    expect(planCheckoutShipping(onlyConditioned, { subtotalCents: 1000 }, 'US').refusal).toBe('cart-unpriceable')
    expect(planCheckoutShipping(onlyConditioned, { subtotalCents: 20000 }, 'US').options).toEqual([
      { rateId: 'free', name: 'Free shipping', amountCents: 0 },
    ])
  })

  it('a heavier cart than the table is refused, as before (no extrapolated tier)', () => {
    expect(planCheckoutShipping(settings, { subtotalCents: 1000, totalGrams: 2268 }, 'US').refusal).toBe('cart-unpriceable')
    // Free over $150 still ships it: the free rate has no weight bound.
    expect(planCheckoutShipping(settings, { subtotalCents: 30000, totalGrams: 2268 }, 'US').options.map((o) => o.rateId)).toEqual([
      'free',
    ])
  })

  it('coverage counts a zone whose only rate is conditioned as served', () => {
    const coverage = summarizeShippingCoverage({
      zones: [
        { id: 'us', name: 'US', countries: ['US'] },
        { id: 'gb', name: 'UK', countries: ['GB'] },
      ],
      rates: [
        { id: 'free', zoneId: 'us', name: 'Free shipping', kind: 'flat', amountCents: 0, minSubtotalCents: 15000 },
        { id: 'gb', zoneId: 'gb', name: 'Standard', kind: 'flat', amountCents: 900 },
      ],
    })
    expect(coverage.served).toEqual(['US', 'GB'])
    expect(coverage.unserved).toEqual([])
  })

  it("a bound in the shopper's currency is judged against what they are charged there", () => {
    const rate: ShippingRate = {
      id: 'free',
      zoneId: 'z',
      name: 'Free shipping',
      kind: 'flat',
      amountCents: 0,
      minSubtotalCents: 15000,
      minSubtotalByCurrency: { NZD: 25000 },
    }
    // NZ$240 is over US$150 converted, but under the merchant's NZ$250.
    expect(rateConditionMet(rate, { subtotalCents: 15500, shopperSubtotal: { code: 'NZD', minor: 24000 } })).toBe(false)
    expect(rateConditionMet(rate, { subtotalCents: 14000, shopperSubtotal: { code: 'nzd', minor: 25000 } })).toBe(true)
    // A currency with no own figure uses the store figure.
    expect(rateConditionMet(rate, { subtotalCents: 15000, shopperSubtotal: { code: 'GBP', minor: 100 } })).toBe(true)
  })

  it('a free conditioned rate stays free in another currency', () => {
    const options = resolveShippingRates(settings, 'US', { subtotalCents: 15000, totalGrams: 100 })
    const priced = shippingOptionsInCurrency(options, settings, {
      code: 'CAD',
      subtotalMinor: 20500,
      convert: (cents) => Math.round(cents * 1.37),
    })
    expect(priced.map((o) => [o.rateId, o.amountCents])).toEqual([
      ['free', 0],
      ['std', 651],
    ])
  })

  it('reads the conditions in words', () => {
    expect(describeRateConditions({ id: 'r', zoneId: 'z', name: 'n', kind: 'flat', minSubtotalCents: 15000 })).toBe(
      'Orders $150.00 and up',
    )
    expect(describeRateConditions({ id: 'r', zoneId: 'z', name: 'n', kind: 'flat', minGrams: 100, maxGrams: 1500 })).toBe(
      'Weighing 100 g to 1.5 kg',
    )
    expect(describeRateConditions({ id: 'r', zoneId: 'z', name: 'n', kind: 'flat' })).toBe('')
  })
})
