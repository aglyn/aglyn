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

/*
 * A new site's store samples (AGL-4285): what is written, and what in it
 * keeps each one from being sent, charged, counted or shown.
 */
const mockCounted: string[] = []
jest.mock('@aglyn/tenant-data-admin/server/sample-data', () => ({
  ...jest.requireActual('@aglyn/tenant-data-admin/server/sample-data'),
  countSampleDocs: async (query: { path: string }) => {
    mockCounted.push(query.path)
    return 1
  },
}))
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import {
  SAMPLE_CATEGORY_ID,
  SAMPLE_DISCOUNT_ID,
  SAMPLE_INVOICE_ID,
  SAMPLE_RETURN_ID,
  commerceSampleDataProvider,
  commerceSampleDocs,
} from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('commerceSampleDocs', () => {
  const docs = commerceSampleDocs(site)
  const products = docs.filter(({ path }) => path.startsWith('hosts/host-1/products/'))
  const orders = docs.filter(({ path }) => path.startsWith('hosts/host-1/orders/'))

  it('writes only under the new site', () => {
    expect(docs.length).toBeGreaterThan(0)
    for (const { path } of docs) expect(path.startsWith('hosts/host-1/')).toBe(true)
  })

  it('is the same every time, so a second seed adds nothing', () => {
    expect(commerceSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
  })

  it('keeps every product a draft, off the live store', () => {
    expect(products).toHaveLength(3)
    for (const { data } of products) expect(data['status']).toBe('draft')
  })

  it('shows an order, a POS sale and quotes, none of them live money', () => {
    expect(orders.some(({ data }) => data['channel'] === 'pos')).toBe(true)
    expect(orders.filter(({ data }) => data['channel'] === 'quote')).toHaveLength(2)
    for (const { data } of orders) {
      expect(data['livemode']).toBe(false)
      expect(data['number'] ?? null).toBeNull()
      expect(data['reviewRequestDueAtMs']).toBeUndefined()
      expect(JSON.stringify(data)).not.toMatch(/(pi|ch|cus|re)_[A-Za-z0-9]{8,}/)
    }
  })

  it('addresses every buyer at the sample domain', () => {
    for (const { data } of orders) {
      const emails = JSON.stringify(data).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
      expect(emails.length).toBeGreaterThan(0)
      for (const email of emails) expect(email.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    }
  })

  const at = (collection: string) => docs.filter(({ path }) => path.startsWith(`hosts/host-1/${collection}/`))

  it('gives every record a fixed sample id', () => {
    for (const { path } of docs) expect(path.split('/').pop()).toMatch(/^sample-/)
  })

  it('files the physical products under a sample category', () => {
    expect(at('productCategories').map(({ path }) => path.split('/').pop())).toEqual([SAMPLE_CATEGORY_ID])
    const physical = products.filter(({ data }) => data['type'] === 'physical')
    for (const { data } of physical) expect(data['categoryIds']).toEqual([SAMPLE_CATEGORY_ID])
  })

  it('seeds one discount, switched off', () => {
    const discounts = at('discounts')
    expect(discounts.map(({ path }) => path.split('/').pop())).toEqual([SAMPLE_DISCOUNT_ID])
    expect(discounts[0].data['enabled']).toBe(false)
    expect(discounts[0].data['redemptions']).toBe(0)
  })

  it('seeds an invoice that was never sent and takes no live money', () => {
    const invoice = orders.find(({ path }) => path.endsWith(`/${SAMPLE_INVOICE_ID}`))?.data
    expect(invoice).toMatchObject({ channel: 'draft', status: 'pending', livemode: false })
    expect(invoice?.['invoice']).toBeUndefined()
    expect(invoice?.['payLink']).toBeUndefined()
    expect(invoice?.['number'] ?? null).toBeNull()
  })

  it('seeds a requested return on a sample order, by a sample buyer', () => {
    const returns = at('returns')
    expect(returns.map(({ path }) => path.split('/').pop())).toEqual([SAMPLE_RETURN_ID])
    const entry = returns[0].data
    expect(entry['status']).toBe('requested')
    expect(orders.some(({ path }) => path.endsWith(`/${entry['orderId']}`))).toBe(true)
    expect(String(entry['customerEmail']).endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    expect(entry['refundedAtMs']).toBeUndefined()
  })

  it('keeps a stock history the tracked counts agree with', () => {
    const ledger = at('inventoryAdjustments').map(({ data }) => data)
    expect(ledger.some((row) => row['reason'] === 'sale')).toBe(true)
    for (const { path, data } of products) {
      const productId = path.split('/').pop()
      for (const variant of data['variants'] as Array<{ id: string; inventory: number | null }>) {
        const rows = ledger.filter((row) => row['productId'] === productId && row['variantId'] === variant.id)
        if (variant.inventory === null) {
          expect(rows).toEqual([])
          continue
        }
        expect(rows.reduce((sum, row) => sum + Number(row['delta']), 0)).toBe(variant.inventory)
      }
    }
    // Every sale row names a sample order, so the reconciler reads it as done.
    for (const row of ledger.filter((entry) => entry['reason'] === 'sale')) {
      expect(orders.some(({ path }) => path.endsWith(`/${row['orderId']}`))).toBe(true)
    }
  })

  it('removes and counts in every collection it seeds', async () => {
    const collection = (path: string): unknown => ({ path, collection: (name: string) => collection(`${path}/${name}`), doc: (id: string) => collection(`${path}/${id}`) })
    const provider = commerceSampleDataProvider(() => ({ collection }) as never)
    mockCounted.length = 0
    await provider.count?.({ orgId: 'org-1', hostId: 'host-1' })
    const seeded = new Set(docs.map(({ path }) => path.split('/').slice(0, 3).join('/')))
    expect(new Set(mockCounted)).toEqual(seeded)
  })

  it('keeps every sample review waiting in moderation, never published', () => {
    const reviews = docs.filter(({ path }) => path.startsWith('hosts/host-1/reviews/'))
    expect(reviews).toHaveLength(2)
    for (const { data } of reviews) {
      expect(data['status']).toBe('pending')
      expect(data['verified']).toBe(false)
    }
  })
})
