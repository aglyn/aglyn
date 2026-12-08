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
 * A product sold by subscription offers no Add to cart (AGL-4280): the cart
 * bills every line once, so adding it would charge one period and start no
 * subscription. Subscribe is the only way to buy it. A product that also
 * sells one time keeps Add to cart while "One-time" is chosen.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import ProductDetail from './product-detail'
import { resetShopperCurrencyCache } from './shopper-currency'

const mockSite: { hostId: string; pageData?: unknown } = { hostId: 'host-1' }

jest.mock('@aglyn/aglyn', () => ({
  ...jest.requireActual('@aglyn/aglyn'),
  useSite: () => mockSite,
}))

function pageWith(extra: Record<string, unknown>) {
  mockSite.pageData = {
    commerce: {
      product: {
        id: 'p1',
        name: 'Monthly program',
        slug: 'monthly-program',
        type: 'service',
        mediaUrls: [],
        options: [],
        variants: [{ id: 'v1', priceUsd: 200, soldOut: false }],
        ...extra,
      },
    },
  }
}

beforeEach(() => {
  resetShopperCurrencyCache()
  window.localStorage.clear()
  window.sessionStorage.clear()
  ;(global as any).fetch = jest.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }))
})

describe('Add to cart on a subscription product', () => {
  it('is not offered on a product sold only by subscription', () => {
    pageWith({ subscription: { interval: 'month' } })
    render(<ProductDetail />)
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull()
  })

  it('is offered for a one-time sale and withdrawn when Subscribe is chosen', () => {
    pageWith({ subscription: { interval: 'month' }, subscriptionOptional: true })
    render(<ProductDetail />)
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Subscribe .*\/mo$/ }))
    expect(screen.queryByRole('button', { name: 'Add to cart' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeTruthy()
  })

  it('stays on a product with no subscription', () => {
    pageWith({})
    render(<ProductDetail />)
    expect(screen.getByRole('button', { name: 'Add to cart' })).toBeTruthy()
  })
})
