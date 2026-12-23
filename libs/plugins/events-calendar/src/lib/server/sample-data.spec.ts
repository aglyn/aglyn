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

/* A new site's sample events (AGL-4285): where they go, and that none is on the live calendar. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { eventsSampleDocs } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('eventsSampleDocs', () => {
  const docs = eventsSampleDocs(site)

  it('writes a fixed set under the new site, so a second seed adds nothing', () => {
    expect(docs.length).toBeGreaterThanOrEqual(2)
    expect(eventsSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) {
      expect(path.startsWith('hosts/host-1/events/')).toBe(true)
      expect(path.split('/').pop()).toMatch(/^sample-/)
    }
  })

  it('keeps every event a draft, so none is on the live calendar, and in the future', () => {
    for (const { data } of docs) {
      expect(data['status']).toBe('draft')
      expect(Number(data['startsAtMs'])).toBeGreaterThan(site.now.getTime())
      expect(Number(data['endsAtMs'])).toBeGreaterThan(Number(data['startsAtMs']))
      expect(String(data['title'])).toMatch(/^Sample: /)
    }
  })

  it('names only sample people, and no address outside the sample domain', () => {
    for (const { data } of docs) {
      expect(String(data['organizer'])).toMatch(/^Sample: /)
      const emails = JSON.stringify(data).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
      for (const email of emails) expect(email.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    }
  })
})
