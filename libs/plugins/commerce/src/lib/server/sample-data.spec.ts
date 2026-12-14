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
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { commerceSampleDocs } from './sample-data'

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
})
