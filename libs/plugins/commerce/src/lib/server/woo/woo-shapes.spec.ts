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
 *
 * @jest-environment node
 */

import {
  metaMap,
  optionsWithVariation,
  productWriteFromWoo,
  readWooDate,
  readWooMoney,
  readWooPage,
  storeProductStatus,
  storeStatusesForWooFilter,
  trackingFromNote,
  trackingFromWooMeta,
  variantWriteFromWoo,
  variationOptionsFromWoo,
  wooCents,
  wooDate,
  wooMoney,
  wooOrderStatus,
  wooPaged,
  wooProductStatus,
} from './woo-shapes'

describe('money and dates', () => {
  it('writes money as WooCommerce strings', () => {
    expect(wooMoney(19.9)).toBe('19.90')
    expect(wooMoney(null)).toBe('')
    expect(wooCents(1999)).toBe('19.99')
    expect(wooCents(undefined)).toBe('0.00')
  })

  it('reads prices, telling blank from not-a-price', () => {
    expect(readWooMoney('24.50')).toBe(24.5)
    expect(readWooMoney(12)).toBe(12)
    expect(readWooMoney('')).toBeNull()
    expect(readWooMoney('ten')).toBeUndefined()
    expect(readWooMoney('-1')).toBeUndefined()
  })

  it('dates in UTC without a zone, and reads a zoneless date as UTC', () => {
    expect(wooDate(Date.UTC(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02T03:04:05')
    expect(wooDate(0)).toBeNull()
    expect(readWooDate('2026-01-02T03:04:05')).toBe(Date.UTC(2026, 0, 2, 3, 4, 5))
    expect(readWooDate('2026-01-02T03:04:05+01:00')).toBe(Date.UTC(2026, 0, 2, 2, 4, 5))
    expect(readWooDate('nope')).toBeNull()
  })
})

describe('pages', () => {
  it('reads page and per_page within WooCommerce’s bounds', () => {
    expect(readWooPage(new URLSearchParams())).toEqual({ page: 1, perPage: 10, offset: 0 })
    expect(readWooPage(new URLSearchParams('page=3&per_page=500'))).toEqual({ page: 3, perPage: 100, offset: 200 })
    expect(readWooPage(new URLSearchParams('offset=7'))).toEqual({ page: 1, perPage: 10, offset: 7 })
  })

  it('answers the WordPress total headers', async () => {
    const response = wooPaged([1, 2, 3, 4, 5], { page: 2, perPage: 2, offset: 2 })
    expect(response.headers.get('X-WP-Total')).toBe('5')
    expect(response.headers.get('X-WP-TotalPages')).toBe('3')
    expect(await response.json()).toEqual([3, 4])
  })
})

describe('statuses', () => {
  it('names order statuses as WooCommerce does', () => {
    expect(wooOrderStatus('paid')).toBe('processing')
    expect(wooOrderStatus('partially_fulfilled')).toBe('processing')
    expect(wooOrderStatus('fulfilled')).toBe('completed')
    expect(wooOrderStatus('delivered')).toBe('completed')
    expect(wooOrderStatus('pending')).toBe('pending')
    expect(wooOrderStatus('refunded')).toBe('refunded')
  })

  it('maps a status filter back to the store’s statuses', () => {
    expect(storeStatusesForWooFilter(null)).toBeNull()
    expect(storeStatusesForWooFilter('any')).toBeNull()
    expect([...(storeStatusesForWooFilter('processing') ?? [])].sort()).toEqual(['paid', 'partially_fulfilled'])
    expect([...(storeStatusesForWooFilter('wc-completed,cancelled') ?? [])].sort()).toEqual(['cancelled', 'delivered', 'fulfilled'])
    expect(storeStatusesForWooFilter('on-hold')?.size).toBe(0)
  })

  it('maps product statuses both ways', () => {
    expect(wooProductStatus('active')).toBe('publish')
    expect(wooProductStatus('draft')).toBe('draft')
    expect(storeProductStatus('publish')).toBe('active')
    expect(storeProductStatus('pending')).toBe('draft')
    expect(storeProductStatus(undefined)).toBeUndefined()
  })
})

describe('product writes', () => {
  it('turns a variable product’s variation attributes into options', () => {
    const write = productWriteFromWoo(
      {
        name: 'Race Tee',
        type: 'variable',
        images: [{ src: 'https://cdn.example.com/b.png', position: 1 }, { src: 'https://cdn.example.com/a.png', position: 0 }],
        attributes: [
          { name: 'Size', variation: true, options: ['S', 'M'] },
          { name: 'Material', variation: false, options: ['Cotton'] },
        ],
      },
      true,
    )
    expect('error' in write).toBe(false)
    if ('error' in write) return
    expect(write.values['options']).toEqual([{ name: 'Size', values: ['S', 'M'] }])
    expect(write.values['mediaUrls']).toEqual(['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png'])
    expect(write.values['status']).toBe('active')
    expect(write.simpleVariant).toBeNull()
  })

  it('prices a simple product’s one variant, a sale price under the regular one', () => {
    const write = productWriteFromWoo({ name: 'Sticker', type: 'simple', regular_price: '5.00', sale_price: '4.00', sku: 'STK-1' }, true)
    if ('error' in write) throw new Error(write.error)
    expect(write.simpleVariant).toEqual({ priceUsd: 4, compareAtPriceUsd: 5, sku: 'STK-1' })
  })

  it('reads an HTML description into the store’s text, and leaves plain text alone', () => {
    const html = '<p>Soft tee.</p><h3>Care</h3><p>- Wash cold</p><table><tr><td>Size</td><td>M</td></tr></table>'
    expect(productWriteFromWoo({ name: 'Tee', description: html }, true)).toMatchObject({ values: { description: 'Soft tee.\n\nCare\n\n- Wash cold\n\nSize · M' } })
    expect(productWriteFromWoo({ description: 'Line one\nLine two' }, false)).toMatchObject({ values: { description: 'Line one\nLine two' } })
  })

  it('refuses a price that is not one', () => {
    expect(variantWriteFromWoo({ regular_price: 'free' })).toEqual({ error: 'regular_price is not a price' })
  })

  it('reads weight in grams, the unit the store reports, and stock', () => {
    expect(variantWriteFromWoo({ weight: '165', manage_stock: true, stock_quantity: 3 })).toEqual({
      write: { weightGrams: 165, inventory: 3 },
    })
    expect(variantWriteFromWoo({ manage_stock: false })).toEqual({ write: { inventory: null } })
  })

  it('matches a variation’s attributes to the product’s options, keeping the product’s spelling', () => {
    const options = [{ name: 'Size', values: ['Small', 'Medium'] }]
    expect(variationOptionsFromWoo([{ name: 'pa_size', option: 'small' }], options)).toEqual({ Size: 'Small' })
    expect(optionsWithVariation(options, { Size: 'Small' })).toBeNull()
    expect(optionsWithVariation(options, { Size: 'Large', Color: 'Red' })).toEqual([
      { name: 'Size', values: ['Small', 'Medium', 'Large'] },
      { name: 'Color', values: ['Red'] },
    ])
  })
})

describe('tracking written back', () => {
  it('reads WooCommerce Shipment Tracking items', () => {
    const meta = metaMap([
      {
        key: '_wc_shipment_tracking_items',
        value: [{ tracking_provider: 'USPS', tracking_number: '9400111899223', tracking_link: 'https://tools.usps.com/go/x' }],
      },
    ])
    expect(trackingFromWooMeta(meta)).toEqual({
      trackingNumber: '9400111899223',
      carrier: 'USPS',
      trackingUrl: 'https://tools.usps.com/go/x',
    })
  })

  it('reads a bare tracking number and drops a non-https link', () => {
    expect(trackingFromWooMeta({ tracking_number: 'YT123456789', carrier: 'YunExpress', tracking_url: 'http://x.test' })).toEqual({
      trackingNumber: 'YT123456789',
      carrier: 'YunExpress',
      trackingUrl: '',
    })
    expect(trackingFromWooMeta({ other: 'x' })).toBeNull()
  })

  it('reads tracking from a note', () => {
    expect(trackingFromNote('Order shipped via USPS. Tracking number: 9400111899223')).toEqual({
      trackingNumber: '9400111899223',
      carrier: 'USPS',
      trackingUrl: '',
    })
    expect(trackingFromNote('See tracking information at https://www.17track.net/en/track?nums=YT2412345678901')).toMatchObject({
      trackingNumber: 'YT2412345678901',
    })
    expect(trackingFromNote('Thanks for your order!')).toBeNull()
  })
})
