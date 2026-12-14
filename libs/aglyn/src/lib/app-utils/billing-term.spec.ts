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
  BILLING_TERMS,
  billingTermCadence,
  billingTermForPlan,
  billingTermInterval,
  billingTermLabel,
  commitmentEndMs,
  commitmentPaymentsLeft,
  isCommittedTerm,
  isYearlyRateTerm,
  parseBillingTerm,
  planOffersYearMonthly,
  subscriptionBillingTerm,
} from './billing-term'
import { bundleListPriceCents } from './bundle-intent'
import {
  orgBasePriceMonthlyUsd,
  orgListPriceMonthlyUsd,
  PLAN_PRICING,
} from './plan-entitlements'

const utc = (iso: string) => new Date(iso).getTime()

describe('the three ways a plan is paid for (AGL-4286)', () => {
  it('splits how often the card is charged from which rate applies', () => {
    expect(BILLING_TERMS).toEqual(['month', 'yearMonthly', 'year'])
    expect(BILLING_TERMS.map(billingTermInterval)).toEqual(['month', 'month', 'year'])
    expect(BILLING_TERMS.map(isYearlyRateTerm)).toEqual([false, true, true])
    expect(BILLING_TERMS.map(isCommittedTerm)).toEqual([false, true, false])
  })

  it('reads a term from a link or a stored doc, and refuses a typo', () => {
    expect(parseBillingTerm('month')).toBe('month')
    expect(parseBillingTerm('year')).toBe('year')
    expect(parseBillingTerm('annual')).toBe('year')
    for (const alias of ['yearMonthly', 'year-monthly', 'year_monthly', 'yearly-monthly', 'annual-monthly', ' YEARMONTHLY ']) {
      expect(parseBillingTerm(alias)).toBe('yearMonthly')
    }
    // CONTROL: nothing unrecognised falls back to a term by itself.
    for (const bad of ['', 'monthly', 'yearly', 'week', null, undefined, 12, {}]) {
      expect(parseBillingTerm(bad)).toBeNull()
    }
  })

  it('reads a mirrored subscription written before and after the option', () => {
    expect(subscriptionBillingTerm({ interval: 'year' })).toBe('year')
    expect(subscriptionBillingTerm({ interval: 'month' })).toBe('month')
    // The mirror keeps Stripe's interval (`month`) and names the term beside it.
    expect(subscriptionBillingTerm({ interval: 'month', billingTerm: 'yearMonthly' })).toBe('yearMonthly')
    expect(subscriptionBillingTerm(null)).toBe('month')
    expect(subscriptionBillingTerm({})).toBe('month')
  })

  it('names each option the way the control and the sentence do', () => {
    expect(BILLING_TERMS.map(billingTermLabel)).toEqual(['Monthly', 'Yearly, paid monthly', 'Yearly'])
    expect(billingTermCadence('yearMonthly')).toBe('billed monthly on a 12-month commitment')
    expect(billingTermCadence('year')).toBe('billed yearly')
    expect(billingTermCadence('month')).toBe('billed monthly')
  })
})

describe('the 12-month term', () => {
  const started = utc('2027-01-18T15:00:00Z')

  it('ends on the same day a year on, which is a billing date', () => {
    expect(new Date(commitmentEndMs(started, started)).toISOString()).toBe('2028-01-18T15:00:00.000Z')
    expect(new Date(commitmentEndMs(started, utc('2027-07-04T00:00:00Z'))).toISOString()).toBe(
      '2028-01-18T15:00:00.000Z',
    )
  })

  it('rolls into the next term at renewal, with nothing rewritten', () => {
    expect(new Date(commitmentEndMs(started, utc('2028-01-18T15:00:00Z'))).toISOString()).toBe(
      '2029-01-18T15:00:00.000Z',
    )
    expect(new Date(commitmentEndMs(started, utc('2029-06-01T00:00:00Z'))).toISOString()).toBe(
      '2030-01-18T15:00:00.000Z',
    )
  })

  it('clamps a start on the 31st or a leap day to the month it lands in', () => {
    expect(new Date(commitmentEndMs(utc('2028-02-29T10:00:00Z'), utc('2028-03-01T00:00:00Z'))).toISOString()).toBe(
      '2029-02-28T10:00:00.000Z',
    )
  })

  it('counts the payments still to come, never the one already made', () => {
    // The first payment is the day it starts: eleven remain.
    expect(commitmentPaymentsLeft(started, started)).toBe(11)
    expect(commitmentPaymentsLeft(started, utc('2027-01-20T00:00:00Z'))).toBe(11)
    // Six months in, on the day after the sixth monthly charge.
    expect(commitmentPaymentsLeft(started, utc('2027-07-19T00:00:00Z'))).toBe(5)
    // The last month of the term: nothing left to pay in it.
    expect(commitmentPaymentsLeft(started, utc('2027-12-19T00:00:00Z'))).toBe(0)
    // The second term starts with eleven again.
    expect(commitmentPaymentsLeft(started, utc('2028-01-19T00:00:00Z'))).toBe(11)
  })

  it('answers nothing for a start it cannot read', () => {
    expect(commitmentEndMs(NaN, Date.now())).toBeNaN()
    expect(commitmentPaymentsLeft(NaN, Date.now())).toBe(0)
  })
})

describe('what the yearly rate paid monthly costs', () => {
  it('is the yearly rate each month, so twelve of them are the yearly price', () => {
    for (const plan of ['starter', 'pro'] as const) {
      const yearly = bundleListPriceCents({ plan, interval: 'year', addons: {} })
      const paidMonthly = bundleListPriceCents({ plan, interval: 'yearMonthly', addons: {} })
      const monthly = bundleListPriceCents({ plan, interval: 'month', addons: {} })
      expect(paidMonthly).toBe(PLAN_PRICING[plan].basePriceAnnualMonthlyUsd * 100)
      expect(paidMonthly * 12).toBe(yearly)
      expect(paidMonthly).toBeLessThan(monthly)
    }
  })

  it('is sold on Starter and Pro, and any other plan is bought yearly instead', () => {
    expect(planOffersYearMonthly('starter')).toBe(true)
    expect(planOffersYearMonthly('pro')).toBe(true)
    for (const plan of ['free', 'agency', 'enterprise', '', null, undefined]) {
      expect(planOffersYearMonthly(plan)).toBe(false)
    }
    expect(billingTermForPlan('pro', 'yearMonthly')).toBe('yearMonthly')
    expect(billingTermForPlan('agency', 'yearMonthly')).toBe('year')
    // Only that one term is ever rewritten.
    expect(billingTermForPlan('agency', 'month')).toBe('month')
    expect(billingTermForPlan('agency', 'year')).toBe('year')
  })

  it('bills its add-ons at the ordinary monthly price', () => {
    const base = bundleListPriceCents({ plan: 'pro', interval: 'yearMonthly', addons: {} })
    const withSeat = bundleListPriceCents({ plan: 'pro', interval: 'yearMonthly', addons: { managers: 1 } })
    const monthlyBase = bundleListPriceCents({ plan: 'pro', interval: 'month', addons: {} })
    const monthlyWithSeat = bundleListPriceCents({ plan: 'pro', interval: 'month', addons: { managers: 1 } })
    // CONTROL: the add-on has a price, so equal differences mean something.
    expect(monthlyWithSeat - monthlyBase).toBeGreaterThan(0)
    expect(withSeat - base).toBe(monthlyWithSeat - monthlyBase)
  })

  it('is what a subscribed workspace is priced at everywhere a price is derived', () => {
    const org = {
      plan: 'pro',
      subscription: { status: 'active', interval: 'month', billingTerm: 'yearMonthly' },
    } as never
    expect(orgBasePriceMonthlyUsd(org)).toBe(PLAN_PRICING.pro.basePriceAnnualMonthlyUsd)
    expect(orgListPriceMonthlyUsd(org)).toBe(PLAN_PRICING.pro.basePriceAnnualMonthlyUsd)
    // CONTROL: the same mirror without the term is plain monthly.
    const monthly = { plan: 'pro', subscription: { status: 'active', interval: 'month' } } as never
    expect(orgBasePriceMonthlyUsd(monthly)).toBe(PLAN_PRICING.pro.basePriceMonthlyUsd)
  })
})
