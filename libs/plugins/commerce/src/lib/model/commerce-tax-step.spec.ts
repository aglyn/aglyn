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
  ASK_OWNER_SALES_TAX_TEXT,
  mayDecideStoreTax,
  NEW_STORE_TAX_COPY,
  newStoreTaxProblem,
  newStoreTaxSettings,
  REGISTER_TAX_UNDECIDED_TEXT,
  registerTaxNotice,
  registerTaxRefusal,
  salesTaxRowState,
  storeTaxDecided,
  STORE_TAX_DECIDE_PERMISSION,
} from './commerce-tax-step'
import {
  STOREFRONT_TAX_NO_ORIGIN_MESSAGE,
  STOREFRONT_TAX_POS_STRIPE_MESSAGE,
  storefrontTaxDecision,
} from './commerce-tax-decision'

describe('storeTaxDecided (AGL-4061)', () => {
  it('is false exactly where every sale is refused', () => {
    for (const settings of [undefined, null, {}, { mode: undefined }, { mode: 'later' as never }]) {
      expect(storeTaxDecided(settings)).toBe(false)
      expect(storefrontTaxDecision({ settings }).kind).toBe('undecided')
    }
  })

  it('is true for each of the three answers, collecting nothing included', () => {
    expect(storeTaxDecided({ mode: 'none' })).toBe(true)
    expect(storeTaxDecided({ mode: 'manual' })).toBe(true)
    expect(storeTaxDecided({ mode: 'stripe' })).toBe(true)
  })
})

describe('mayDecideStoreTax', () => {
  it('follows the permission that writes the store settings', () => {
    expect(STORE_TAX_DECIDE_PERMISSION).toBe('site.edit')
    expect(mayDecideStoreTax({ 'site.edit': true })).toBe(true)
    expect(mayDecideStoreTax({ 'site.edit': false, managePos: true })).toBe(false)
    expect(mayDecideStoreTax(undefined)).toBe(false)
  })
})

describe('registerTaxNotice', () => {
  it('draws nothing once decided, or when the console does not say', () => {
    expect(registerTaxNotice({ taxDecided: true, canDecide: true })).toBeNull()
    expect(registerTaxNotice({ taxDecided: undefined, canDecide: true })).toBeNull()
    expect(registerTaxNotice({ taxDecided: null, canDecide: false })).toBeNull()
  })

  it('offers the decision to whoever may make it, and the ask to everyone else', () => {
    const owner = registerTaxNotice({ taxDecided: false, canDecide: true })
    expect(owner?.decides).toBe(true)
    expect(owner?.text.startsWith(REGISTER_TAX_UNDECIDED_TEXT)).toBe(true)
    const cashier = registerTaxNotice({ taxDecided: false, canDecide: false })
    expect(cashier).toEqual({ text: `${REGISTER_TAX_UNDECIDED_TEXT} ${ASK_OWNER_SALES_TAX_TEXT}`, decides: false })
  })
})

describe('salesTaxRowState', () => {
  it('is Ready once decided, whoever reads it', () => {
    expect(salesTaxRowState({ taxDecided: true, canDecide: false })).toEqual({ chip: 'Ready', detail: null, decides: false })
  })

  it('is Needed before, with the action only for someone who may decide', () => {
    expect(salesTaxRowState({ taxDecided: false, canDecide: true }).decides).toBe(true)
    expect(salesTaxRowState({ taxDecided: false, canDecide: false })).toEqual({
      chip: 'Needed',
      detail: ASK_OWNER_SALES_TAX_TEXT,
      decides: false,
    })
  })
})

describe('the new-store question', () => {
  it('writes nothing for no answer or one it does not know', () => {
    expect(newStoreTaxSettings(undefined)).toBeNull()
    expect(newStoreTaxSettings(null)).toBeNull()
    expect(newStoreTaxSettings('none')).toBeNull()
    expect(newStoreTaxSettings({ choice: 'later' })).toBeNull()
  })

  it('writes the editor’s own modes for No and Stripe Tax', () => {
    expect(newStoreTaxSettings({ choice: 'none' })).toEqual({ mode: 'none' })
    expect(newStoreTaxSettings({ choice: 'stripe' })).toEqual({ mode: 'stripe' })
  })

  it('writes a fixed rate as Manual: the origin and one rate for that place', () => {
    expect(newStoreTaxSettings({ choice: 'manual', pct: '8.25', country: 'us', state: 'tx' })).toEqual({
      mode: 'manual',
      origin: { country: 'US', state: 'TX' },
      rates: [{ country: 'US', state: 'TX', pct: 8.25 }],
    })
    expect(newStoreTaxSettings({ choice: 'manual', pct: 20, country: 'GB', state: ' ' })).toEqual({
      mode: 'manual',
      origin: { country: 'GB' },
      rates: [{ country: 'GB', pct: 20 }],
    })
  })

  it('refuses a fixed rate it could not apply, and says why', () => {
    expect(newStoreTaxProblem({ choice: 'manual', pct: '', country: 'US' })).toMatch(/rate/)
    expect(newStoreTaxProblem({ choice: 'manual', pct: '825', country: 'US' })).toMatch(/rate/)
    expect(newStoreTaxProblem({ choice: 'manual', pct: '0', country: 'US' })).toMatch(/rate/)
    expect(newStoreTaxProblem({ choice: 'manual', pct: '8', country: 'USA' })).toMatch(/country/)
    expect(newStoreTaxProblem({ choice: 'manual', pct: '8', country: 'US', state: 'T-X' })).toMatch(/state/)
    expect(newStoreTaxProblem({ choice: 'manual', pct: '8', country: 'US' })).toBeNull()
    expect(newStoreTaxProblem({ choice: 'none' })).toBeNull()
    expect(newStoreTaxSettings({ choice: 'manual', pct: 'abc', country: 'US' })).toBeNull()
  })
})

describe('registerTaxRefusal: decided, and can the register honour it (AGL-2145)', () => {
  it('is null for a store the register can sell for, and for an undecided one', () => {
    expect(registerTaxRefusal({ mode: 'none' })).toBeNull()
    expect(registerTaxRefusal({ mode: 'manual', origin: { country: 'US' } })).toBeNull()
    expect(registerTaxRefusal(undefined)).toBeNull()
  })

  it('is the in-person refusal’s own sentence where the register refuses', () => {
    expect(registerTaxRefusal({ mode: 'stripe' })).toBe(STOREFRONT_TAX_POS_STRIPE_MESSAGE)
    expect(registerTaxRefusal({ mode: 'manual' })).toBe(STOREFRONT_TAX_NO_ORIGIN_MESSAGE)
  })

  it('makes the row Needed and the notice show, with the action only for who may decide', () => {
    const refusal = STOREFRONT_TAX_POS_STRIPE_MESSAGE
    expect(salesTaxRowState({ taxDecided: true, canDecide: true, refusal })).toEqual({
      chip: 'Needed',
      detail: refusal,
      decides: true,
    })
    expect(salesTaxRowState({ taxDecided: true, canDecide: false, refusal }).decides).toBe(false)
    expect(registerTaxNotice({ taxDecided: true, canDecide: true, refusal })).toEqual({ text: refusal, decides: true })
    expect(registerTaxNotice({ taxDecided: true, canDecide: false, refusal })).toEqual({ text: refusal, decides: false })
    expect(registerTaxNotice({ taxDecided: true, canDecide: true, refusal: null })).toBeNull()
  })

  it('the new-store question says Stripe Tax can’t be calculated at the register, in the refusal’s words', () => {
    expect(STOREFRONT_TAX_POS_STRIPE_MESSAGE).toContain('the register can’t calculate for an in-person sale')
    expect(NEW_STORE_TAX_COPY.stripeHelp).toContain('The register can’t calculate it for an in-person sale.')
    // A fixed rate always carries the store address, so it never lands in the no-origin refusal.
    expect(registerTaxRefusal(newStoreTaxSettings({ choice: 'manual', pct: 8, country: 'US' }))).toBeNull()
  })
})
