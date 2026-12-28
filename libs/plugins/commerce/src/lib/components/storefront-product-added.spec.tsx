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
 * "Added" on the product page is about the line that was added (AGL-4344),
 * and another plugin's piece can put the product's choices back (AGL-4346).
 */

import { act, fireEvent, render, screen } from '@testing-library/react'
import type { StorefrontLineExtensionSource, StorefrontProductView } from '../contracts'
import { Product, ProductAddToCart, ProductChoices } from './product-blocks-view'
import { choicesByName } from './product-page-model'
import { STOREFRONT_PRODUCT_SERVICE } from './storefront-product-service'

const mockSite: { hostId: string; pageData?: unknown } = { hostId: 'host-1' }
jest.mock('@aglyn/aglyn', () => ({ ...jest.requireActual('@aglyn/aglyn'), useSite: () => mockSite }))

const product = {
  id: 'p1',
  name: 'Jersey',
  slug: 'jersey',
  type: 'physical',
  mediaUrls: [],
  options: [{ name: 'Design', values: ['Strike', 'Holo'] }],
  variants: [
    { id: 'v1', options: { Design: 'Strike' }, priceUsd: 25, soldOut: false },
    { id: 'v2', options: { Design: 'Holo' }, priceUsd: 25, soldOut: false },
  ],
}

let view: StorefrontProductView | null = null
function Piece({ source }: { source: StorefrontLineExtensionSource }) {
  view = STOREFRONT_PRODUCT_SERVICE.useProduct()
  STOREFRONT_PRODUCT_SERVICE.useLineExtensionSource(source)
  return null
}
const page = (revision: string, prepare: StorefrontLineExtensionSource['prepare'] = async () => null) => (
  <Product productId="p1">
    <ProductChoices />
    <ProductAddToCart />
    <Piece source={{ pluginId: 'acme.x', prepare, revision }} />
  </Product>
)
const add = () => screen.getByRole('button', { name: /add to cart|added/i })
const press = () => act(async () => void fireEvent.click(add()))

beforeEach(() => {
  mockSite.pageData = { commerce: { product } }
  ;(globalThis as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ cart: { lines: [] } }) }))
})

describe('the add button (AGL-4344)', () => {
  it('says "Added" until the attached piece changes', async () => {
    const { rerender } = render(page('one'))
    await press()
    expect(add().textContent).toMatch(/added/i)
    rerender(page('one'))
    expect(add().textContent).toMatch(/added/i)
    rerender(page('two'))
    expect(add().textContent).toMatch(/add to cart/i)
  })

  it('goes back when the product’s own choice changes, which a piece may make by name', async () => {
    render(page('one'))
    await press()
    expect(add().textContent).toMatch(/added/i)
    await act(async () => view?.choose({ Design: 'Holo' }))
    expect(view?.options).toEqual({ Design: 'Holo' })
    expect(add().textContent).toMatch(/add to cart/i)
  })

  it('never says "Added" for a change made while the add was on its way', async () => {
    let finish: (value: null) => void = () => undefined
    const slow = () => new Promise<null>((resolve) => (finish = resolve))
    const { rerender } = render(page('one', slow))
    await press()
    rerender(page('two', slow))
    await act(async () => finish(null))
    expect(add().textContent).toMatch(/add to cart/i)
  })
})

describe('choices by name (AGL-4346)', () => {
  const group = (patch: Record<string, unknown>) => ({ id: 'g1', name: 'Extras', min: 0, max: 2, options: [{ id: 'a', name: 'Socks' }, { id: 'b', name: 'Bag' }], ...patch })

  it('leaves out what the product no longer has, and clears a group not named', () => {
    const detail = { options: product.options, modifierGroups: [group({})] } as never
    expect(choicesByName({ Design: 'Gone', Extras: ['Bag', 'Hat'] }, detail, [])).toEqual({
      selections: {},
      picks: [{ groupId: 'g1', optionId: 'b' }],
    })
    expect(choicesByName({ Design: 'Holo' }, detail, [{ groupId: 'g1', optionId: 'a' }])).toEqual({ selections: { Design: 'Holo' }, picks: [] })
  })
})
