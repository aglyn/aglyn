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
 * The Product element and its pieces: each piece draws its part of the one
 * product the Product holds, a pick in the choices moves the price and the
 * total, the canvas draws the real product read from the site being edited
 * (never a sample), and a Product detail block converts to the same page
 * built from pieces, its settings and request form carried over.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  Product,
  ProductAddToCart,
  ProductBuildBar,
  ProductBuyNow,
  ProductChoices,
  ProductDescription,
  ProductMockupButton,
  ProductName,
  ProductPrice,
  ProductRequestForm,
} from './product-blocks-view'
import {
  convertProductDetailToElements,
  PRODUCT_BLOCKS,
  PRODUCT_BUILD_BAR_ID,
  PRODUCT_ID,
  PRODUCT_REQUEST_FORM_ID,
} from './product-blocks'

const mockSite: { hostId?: string; readHostId?: string; pageData?: unknown } = {}

jest.mock('@aglyn/aglyn', () => ({
  ...jest.requireActual('@aglyn/aglyn'),
  useSite: () => mockSite,
}))

const fetchMock = jest.fn()

const CANOPY = {
  id: 'canopy',
  name: 'Canopy packages',
  slug: 'canopy',
  type: 'physical',
  description: 'A canopy printed with your logo.',
  mediaUrls: [],
  options: [{ name: 'Size', values: ['Small', 'Large'] }],
  variants: [
    { id: 'small', options: { Size: 'Small' }, priceUsd: 299, soldOut: false, note: 'Fits one table' },
    { id: 'large', options: { Size: 'Large' }, priceUsd: 549, soldOut: false, note: 'Fits a booth' },
  ],
  modifierGroups: [
    {
      id: 'walls',
      name: 'Add-ons',
      min: 0,
      max: 2,
      online: true,
      options: [
        { id: 'side', name: 'Side wall', priceCents: 8900 },
        { id: 'back', name: 'Back wall', priceCents: 9900 },
      ],
    },
  ],
  mockupRequests: true as const,
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  for (const key of Object.keys(mockSite)) delete (mockSite as any)[key]
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url: string) =>
    String(url).startsWith('/api/commerce/product?')
      ? { ok: true, status: 200, json: async () => ({ product: CANOPY }) }
      : { ok: false, status: 404, json: async () => ({}) },
  )
  ;(global as any).fetch = fetchMock
})

function page(extra?: React.ReactNode) {
  return (
    <Product productId="canopy">
      <ProductName />
      <ProductPrice />
      <ProductChoices />
      <ProductDescription />
      <ProductBuildBar>
        <ProductPrice show="total" />
        <ProductAddToCart />
        <ProductBuyNow label="Order it" />
        <ProductMockupButton />
      </ProductBuildBar>
      <ProductRequestForm>{extra ?? <p>{'The request form'}</p>}</ProductRequestForm>
    </Product>
  )
}

describe('the canvas', () => {
  it('draws the real product of the site being edited, read by id, and cannot buy', async () => {
    mockSite.readHostId = 'host-1'
    render(page())
    expect(await screen.findByRole('heading', { name: 'Canopy packages' })).toBeTruthy()
    expect(String(fetchMock.mock.calls[0][0])).toContain('hostId=host-1')
    expect(String(fetchMock.mock.calls[0][0])).toContain('productId=canopy')
    expect(screen.queryByText('Sample product')).toBeNull()
    expect(screen.getByText('A canopy printed with your logo.')).toBeTruthy()
    // The canvas is not a shopper: the buttons are there to style, never to press.
    expect((screen.getByRole('button', { name: 'Order it' }) as HTMLButtonElement).disabled).toBe(true)
    // The request form stays open to design.
    expect(screen.getByText('The request form')).toBeTruthy()
  })

  it('says where a piece belongs when it is placed outside a Product', () => {
    render(<ProductName />)
    expect(screen.getByText(/place this inside a Product element/)).toBeTruthy()
  })
})

describe('the live page', () => {
  it('moves the price and the total with each pick', async () => {
    mockSite.hostId = 'host-1'
    mockSite.pageData = { commerce: { product: CANOPY } }
    render(page())
    expect(await screen.findByText('Total: $299.00')).toBeTruthy()
    act(() => {
      fireEvent.click(screen.getByRole('radio', { name: /Large/ }))
    })
    await waitFor(() => expect(screen.getByText('Total: $549.00')).toBeTruthy())
    act(() => {
      fireEvent.click(screen.getByRole('checkbox', { name: /Side wall/ }))
    })
    await waitFor(() => expect(screen.getByText('Total: $638.00')).toBeTruthy())
  })

  it('keeps the request form closed until the free mockup button opens it', async () => {
    mockSite.hostId = 'host-1'
    mockSite.pageData = { commerce: { product: CANOPY } }
    render(page())
    const open = await screen.findByRole('button', { name: 'Get a free mockup' })
    expect(open.getAttribute('aria-expanded')).toBe('false')
    act(() => {
      fireEvent.click(open)
    })
    await waitFor(() => expect(open.getAttribute('aria-expanded')).toBe('true'))
  })
})

describe('converting a Product detail block', () => {
  it('builds a Product with every piece, carrying the settings and the request form', () => {
    const form = { $id: 'form-1', componentId: 'form', props: {} }
    const tree = convertProductDetailToElements({
      $id: 'pd-1',
      componentId: 'product-detail',
      props: { slug: 'canopy', choiceStyle: 'cards', buyLabel: 'Order it', mockupLabel: 'Free proof' },
      sx: { paddingTop: 2 },
      nodes: [form],
    })
    expect(tree.$id).toBe('pd-1')
    expect(tree.componentId).toBe(PRODUCT_ID)
    expect(tree.props).toEqual({ slug: 'canopy' })
    expect(tree.sx).toEqual({ paddingTop: 2 })
    const all: any[] = []
    const walk = (node: any) => {
      all.push(node)
      for (const child of node.nodes ?? []) walk(child)
    }
    walk(tree)
    const ids = all.map((node) => node.componentId)
    for (const id of ['product-gallery', 'product-name', 'product-price', 'product-choices', 'product-buy-now', 'product-mockup-button', PRODUCT_BUILD_BAR_ID]) {
      expect(ids).toContain(id)
    }
    expect(all.find((node) => node.componentId === 'product-buy-now').props).toEqual({ label: 'Order it' })
    expect(all.find((node) => node.componentId === 'product-mockup-button').props).toEqual({ label: 'Free proof' })
    expect(all.find((node) => node.componentId === PRODUCT_REQUEST_FORM_ID).nodes).toEqual([form])
    // Every piece is a registered element.
    const registered = new Set(PRODUCT_BLOCKS.map((entry) => entry.schema!.$id))
    for (const node of all) {
      if (node.pluginId !== 'muiPlugin' && !String(node.componentId).startsWith('mui') && node !== form) {
        expect(registered.has(node.componentId)).toBe(true)
      }
    }
  })
})
