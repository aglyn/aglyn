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

/* A new site's sample funnel (AGL-4285): where it goes, and that it is inert. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import type { SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { normalizeFunnelDefinition } from '../model/funnel-definition'
import { isFunnelDraft } from '../model/funnels.types'
import { funnelsSampleDocs } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('funnelsSampleDocs', () => {
  const docs = funnelsSampleDocs(site)

  it('writes a fixed set under the new site, so a second seed adds nothing', () => {
    expect(docs.length).toBeGreaterThan(0)
    expect(funnelsSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) {
      expect(path.startsWith('hosts/host-1/funnels/')).toBe(true)
      expect(path.split('/').pop()).toMatch(/^sample-/)
    }
  })

  it('is a draft, which nothing measures or follows up, and says it is a sample', () => {
    for (const { data } of docs) {
      expect(isFunnelDraft(data)).toBe(true)
      expect(String(data['name'])).toMatch(/^Sample: /)
      expect(data['dropOffWatches']).toBeUndefined()
    }
  })

  it('is a funnel the editor can open and save', () => {
    for (const { data } of docs) expect('funnel' in normalizeFunnelDefinition(data)).toBe(true)
  })
})
