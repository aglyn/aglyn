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

/* A new site's sample bookings (AGL-4285): where they go, and that no one real is in them. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { bookingsSampleDocs } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('bookingsSampleDocs', () => {
  const docs = bookingsSampleDocs(site)

  it('writes a fixed set, so a second seed adds nothing', () => {
    expect(docs.length).toBeGreaterThan(0)
    expect(bookingsSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) expect(path.split('/').pop()).toMatch(/^sample-/)
  })

  it('names only sample people at the sample domain', () => {
    for (const { data } of docs) {
      const emails = JSON.stringify(data).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
      for (const email of emails) expect(email.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    }
  })

  it('keeps the sample service a draft, offered nowhere', () => {
    const services = docs.filter(({ path }) => path.startsWith('hosts/host-1/services/'))
    expect(services).toHaveLength(1)
    expect(services[0].data['status']).toBe('draft')
  })

  it('books only the sample service', () => {
    const bookings = docs.filter(({ path }) => path.startsWith('hosts/host-1/bookings/'))
    expect(bookings.length).toBeGreaterThan(0)
    for (const { data } of bookings) expect(data['serviceId']).toBe('sample-service-consultation')
  })
})
