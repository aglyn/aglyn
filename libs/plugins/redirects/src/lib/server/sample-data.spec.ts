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

/* A new site's sample redirect (AGL-4285): where it goes, and that it never fires. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import type { SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { isExternalRedirectDestination, validateRedirectRule } from '../model/redirects'
import { redirectsSampleDocs } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('redirectsSampleDocs', () => {
  const docs = redirectsSampleDocs(site)

  it('writes a fixed set under the new site, so a second seed adds nothing', () => {
    expect(docs.length).toBeGreaterThan(0)
    expect(redirectsSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) {
      expect(path.startsWith('hosts/host-1/redirects/')).toBe(true)
      expect(path.split('/').pop()).toMatch(/^sample-/)
    }
  })

  it('is switched off, so the live site never reads it, and stays on the site', () => {
    for (const { data } of docs) {
      expect(data['enabled']).toBe(false)
      expect(isExternalRedirectDestination(String(data['destination']))).toBe(false)
    }
  })

  it('is a rule the Redirects page would save', () => {
    for (const { data } of docs) {
      expect(validateRedirectRule(data as never)).toBeNull()
    }
  })
})
