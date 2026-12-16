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

/* A new site's sample waiver (AGL-4285): where it goes, and that it takes no signature. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { normalizeWaiverDraft } from '../model/waiver'
import { sampleWaiverId, waiversSampleDocs } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('waiversSampleDocs', () => {
  const docs = waiversSampleDocs(site)

  it('writes a fixed set for the new site, so a second seed adds nothing', () => {
    expect(waiversSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    expect(docs[0].path).toBe(`orgs/org-1/waivers/${sampleWaiverId('host-1')}`)
    expect(sampleWaiverId('host-1')).toMatch(/^sample-/)
    expect(docs[0].data['hostId']).toBe('host-1')
  })

  it('is a draft waiver, which takes no signature, and seeds no signature', () => {
    expect(docs[0].data['status']).toBe('draft')
    expect(String(docs[0].data['title'])).toMatch(/^Sample: /)
    for (const { path } of docs) expect(path).not.toContain('waiverSignatures')
    for (const { path } of docs) expect(path).not.toContain('waiverTitles')
  })

  it('is a waiver the editor would save, with no address outside the sample domain', () => {
    expect(normalizeWaiverDraft(docs[0].data).ok).toBe(true)
    for (const { data } of docs) {
      const emails = JSON.stringify(data).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
      for (const email of emails) expect(email.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    }
  })
})
