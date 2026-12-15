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

import type { Detail } from './components/product-page-model'
import { readCartAdd, resolveCartAdd, type CartAddValue } from './embed-handoff'

// As `/api/commerce/product` answers: website groups only, without their `online` flag.
const PRODUCT: Detail = {
  id: 'kit',
  name: 'Custom Kit',
  slug: 'custom-kit',
  mediaUrls: [],
  options: [{ name: 'Size', values: ['S', 'M'] }],
  variants: [
    { id: 'v-s', options: { Size: 'S' }, priceUsd: 189, soldOut: false },
    { id: 'v-m', options: { Size: 'M' }, priceUsd: 189, soldOut: true },
  ],
  modifierGroups: [
    { id: 'g-fit', name: 'Fit', min: 0, max: 1, options: [{ id: 'o-youth', name: 'Youth', priceCents: 0 }] },
    {
      id: 'g-name',
      name: 'Name',
      kind: 'text',
      min: 0,
      max: 1,
      options: [{ id: 'o-name', name: 'Name', priceCents: 0 }],
    },
  ],
}

const value = (extra: Partial<CartAddValue> = {}): CartAddValue => ({
  productId: 'kit',
  options: {},
  quantity: 1,
  choices: {},
  writeIns: {},
  ...extra,
})

describe('cart.add: reading the payload', () => {
  it('refuses a product the block does not allow', () => {
    expect(readCartAdd({ productId: 'other' }, 'kit')).toEqual({ ok: false, error: 'not-allowed' })
  })

  it('refuses a quantity outside 1–99 and a price the embed sends is never read', () => {
    expect(readCartAdd({ productId: 'kit', quantity: 0 }, 'kit')).toEqual({ ok: false, error: 'invalid' })
    expect(readCartAdd({ productId: 'kit', quantity: 100 }, 'kit')).toEqual({ ok: false, error: 'invalid' })
    const read = readCartAdd({ productId: 'kit', priceCents: 1 }, 'kit')
    expect(read).toMatchObject({ ok: true })
    expect(JSON.stringify(read)).not.toContain('priceCents')
  })

  it('reads choices and write-ins by name, numbers as text', () => {
    expect(readCartAdd({ productId: 'kit', choices: { Fit: 'Youth' }, writeIns: { Number: 27 } }, 'kit')).toEqual({
      ok: true,
      value: value({ choices: { Fit: ['Youth'] }, writeIns: { Number: '27' } }),
    })
  })
})

describe('cart.add: names to the product’s ids', () => {
  it('finds the variant by its option values, without case', () => {
    const resolved = resolveCartAdd(value({ options: { size: 's' }, writeIns: { name: 'RIVERA' } }), PRODUCT)
    expect(resolved).toEqual({
      ok: true,
      variant: PRODUCT.variants[0],
      selection: [{ groupId: 'g-name', optionId: 'o-name', text: 'RIVERA' }],
    })
  })

  it('says what does not match, in the shopper’s words', () => {
    expect(resolveCartAdd(value({ options: { Size: 'XL' } }), PRODUCT)).toMatchObject({ ok: false })
    expect(resolveCartAdd(value({ options: { Size: 'M' } }), PRODUCT)).toMatchObject({ ok: false, message: expect.stringContaining('sold out') })
    expect(resolveCartAdd(value({ options: { Size: 'S' }, choices: { Colour: ['Red'] } }), PRODUCT)).toMatchObject({ ok: false })
    expect(resolveCartAdd(value({ options: { Size: 'S' }, writeIns: { Fit: 'x' } }), PRODUCT)).toMatchObject({ ok: false })
  })

  it('asks for a variant when the product has several and none was named', () => {
    expect(resolveCartAdd(value(), PRODUCT)).toMatchObject({ ok: false })
  })
})
