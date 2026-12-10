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
 * Pause online orders, on the product page: the product, its price and its
 * choices show as ever, but Add to cart and Buy now are off and a note says
 * why where they are. A product that offers a free mockup makes the mockup
 * the main action and names it in the note, as a choice priced in the quote
 * does; any other product asks the shopper to get in touch.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ProductDetail from './product-detail'
import { MOCKUP_LABEL_DEFAULT } from './product-builder-mockup'
import ProductOptionsField from './product-options-field'
import { resetShopperCurrencyCache } from './shopper-currency'
import { onlineOrdersPausedNote } from '../model'

const mockSite: { hostId: string; pageData?: unknown } = { hostId: 'host-1' }

jest.mock('@aglyn/aglyn', () => ({
  ...jest.requireActual('@aglyn/aglyn'),
  useSite: () => mockSite,
}))

const MUG = {
  id: 'mug',
  name: 'Mug',
  slug: 'mug',
  type: 'physical',
  mediaUrls: [],
  options: [{ name: 'Size', values: ['Small', 'Large'] }],
  variants: [
    { id: 'small', options: { Size: 'Small' }, priceUsd: 12, soldOut: false },
    { id: 'large', options: { Size: 'Large' }, priceUsd: 16, soldOut: false },
  ],
}

function pageWith(product: Record<string, unknown>) {
  mockSite.pageData = { commerce: { product } }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement

const requestForm = (
  <form aria-label="Mockup request">
    <ProductOptionsField name="product" label="Your mug" required />
  </form>
)

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  resetShopperCurrencyCache()
  window.localStorage.clear()
  window.sessionStorage.clear()
  ;(global as any).fetch = jest.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }))
})

describe('the note', () => {
  it('names the free mockup when one is offered, else asks the shopper to get in touch', () => {
    expect(onlineOrdersPausedNote('')).toBe(
      'Online orders are paused. Use Get a free mockup or contact us to order.',
    )
    expect(onlineOrdersPausedNote('Send me a mockup')).toBe(
      'Online orders are paused. Use Send me a mockup or contact us to order.',
    )
    expect(onlineOrdersPausedNote(undefined)).toBe('Online orders are paused. Contact us to order.')
  })
})

describe('the product page while online orders are paused', () => {
  it('shows the price and choices, turns the buy buttons off and says why', () => {
    pageWith({ ...MUG, onlineOrdersPaused: true })
    render(<ProductDetail />)
    expect(screen.getAllByText('$12.00').length).toBeGreaterThan(0)
    expect(button('Add to cart').disabled).toBe(true)
    expect(button('Buy now').disabled).toBe(true)
    expect(screen.getByText('Online orders are paused. Contact us to order.')).toBeTruthy()
  })

  it('turns Subscribe off too', () => {
    pageWith({ ...MUG, subscription: { interval: 'month' }, onlineOrdersPaused: true })
    render(<ProductDetail />)
    expect(button('Subscribe').disabled).toBe(true)
  })

  it('sells as ever when orders are open', () => {
    pageWith(MUG)
    render(<ProductDetail />)
    expect(button('Add to cart').disabled).toBe(false)
    expect(button('Buy now').disabled).toBe(false)
    expect(screen.queryByText(/Online orders are paused/)).toBeNull()
  })

  it('makes the free mockup the main action on the builder, and names it', async () => {
    pageWith({ ...MUG, mockupRequests: true, onlineOrdersPaused: true })
    render(<ProductDetail choiceStyle="cards">{requestForm}</ProductDetail>)
    const mockup = await waitFor(() => button(MOCKUP_LABEL_DEFAULT))
    expect(mockup.className).toMatch(/MuiButton-contained/)
    expect(button('Buy now').disabled).toBe(true)
    expect(button('Add to cart').disabled).toBe(true)
    expect(
      screen.getByText('Online orders are paused. Use Get a free mockup or contact us to order.'),
    ).toBeTruthy()
    fireEvent.click(mockup)
    expect(mockup.getAttribute('aria-expanded')).toBe('true')
  })

  it('has one main button on the builder bar, and never squeezes a button under its label', async () => {
    pageWith({ ...MUG, mockupRequests: true, onlineOrdersPaused: true })
    render(<ProductDetail choiceStyle="cards">{requestForm}</ProductDetail>)
    const mockup = await waitFor(() => button(MOCKUP_LABEL_DEFAULT))
    const bar = screen.getByRole('region', { name: 'Your build' })
    // On a phone only the main button sits beside the total: the mockup, not a Buy now that cannot buy.
    expect([...bar.querySelectorAll('[data-builder-primary]')]).toEqual([mockup])
    expect(button('Buy now').hasAttribute('data-builder-primary')).toBe(false)
    // Each button is sized from its label, so one that does not fit wraps
    // to the next row rather than being squeezed until its label spills out.
    for (const name of ['Add to cart', 'Buy now', MOCKUP_LABEL_DEFAULT]) {
      expect(getComputedStyle(button(name)).flexBasis).toBe('auto')
    }
  })

  it('names the free mockup under the menus too', async () => {
    pageWith({ ...MUG, mockupRequests: true, onlineOrdersPaused: true })
    render(<ProductDetail mockupLabel="Send me a mockup">{requestForm}</ProductDetail>)
    expect(
      await screen.findByText('Online orders are paused. Use Send me a mockup or contact us to order.'),
    ).toBeTruthy()
    expect(button('Buy now').disabled).toBe(true)
    await waitFor(() => expect(button('Send me a mockup').className).toMatch(/MuiButton-contained/))
  })
})
