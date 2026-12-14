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

/* A new site's sample email designs and list (AGL-4285): where they go, and that nothing in them can send. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { SAMPLE_EMAIL_LIST_ID, emailSampleDocs } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('emailSampleDocs', () => {
  const docs = emailSampleDocs(site)

  it('writes a fixed set under sample- ids, so a second seed adds nothing', () => {
    expect(docs.length).toBeGreaterThan(0)
    expect(emailSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) expect(path.split('/').pop()).toMatch(/^sample-/)
  })

  it('names only sample people at the sample domain', () => {
    for (const { data } of docs) {
      const emails = JSON.stringify(data).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
      for (const email of emails) expect(email.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    }
  })

  it('writes the designs as email screens, never pages, each with its first version', () => {
    const screens = docs.filter(({ path }) => /^hosts\/host-1\/screens\/[^/]+$/.test(path))
    expect(screens.length).toBe(2)
    for (const { path, data } of screens) {
      expect(data['kind']).toBe('email')
      expect(data['deletedAt']).toBeNull()
      expect(docs.some((doc) => doc.path === `${path}/versions/${data['versionId']}`)).toBe(true)
    }
  })

  it('keeps the list manual, filed under the site, with members who never consented', () => {
    const list = docs.find(({ path }) => path === `orgs/org-1/lists/${SAMPLE_EMAIL_LIST_ID}`)
    expect(list?.data['kind']).toBe('manual')
    expect(list?.data['hostId']).toBe('host-1')
    const members = docs.filter(({ path }) => path.startsWith(`orgs/org-1/lists/${SAMPLE_EMAIL_LIST_ID}/members/`))
    expect(members.length).toBe(4)
    for (const { data } of members) {
      expect(data['marketingConsent']).toBeUndefined()
      expect(Object.keys(data).some((key) => key.startsWith('marketingConsent'))).toBe(false)
    }
  })
})
