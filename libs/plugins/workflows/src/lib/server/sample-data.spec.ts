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

/* A new site's sample automations (AGL-4285): fixed, valid, switched off, and never run. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import { isClientActionStep } from '@aglyn/aglyn/app-utils/site-interactions'
import type { SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { isSampleAutomation } from '../engine/triggered-docs'
import { type HostAction, validateHostAction } from '../model/host-actions'
import { workflowsSampleDocs } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('workflowsSampleDocs', () => {
  const docs = workflowsSampleDocs(site)

  it('writes a fixed set of automations under the new site, so a second seed adds nothing', () => {
    expect(docs.length).toBeGreaterThanOrEqual(2)
    expect(workflowsSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) {
      expect(path.startsWith('hosts/host-1/actions/')).toBe(true)
      expect(path.split('/').pop()).toMatch(/^sample-/)
    }
  })

  it('seeds every automation switched off', () => {
    for (const { data } of docs) expect(data['enabled']).toBe(false)
  })

  it('holds only server steps, so the published page loads none of them', () => {
    for (const { data } of docs) {
      for (const step of data['steps'] as HostAction['steps']) expect(isClientActionStep(step)).toBe(false)
    }
  })

  it('posts nowhere and names no address', () => {
    for (const { data } of docs) {
      const steps = data['steps'] as HostAction['steps']
      expect(steps.some((step) => step.type === 'webhookPost')).toBe(false)
      expect(JSON.stringify(data)).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.-]+|https?:\/\//)
    }
  })

  it('is an automation the editor would save', () => {
    for (const { data } of docs) expect(validateHostAction(data as unknown as HostAction)).toBeNull()
  })
})

describe('isSampleAutomation', () => {
  const snapshot = (data: Record<string, unknown>) => ({ get: (field: string) => data[field] })

  it('answers for a marked automation only', () => {
    expect(isSampleAutomation(snapshot({ sample: true }))).toBe(true)
    expect(isSampleAutomation(snapshot({ sample: false }))).toBe(false)
    expect(isSampleAutomation(snapshot({}))).toBe(false)
    expect(isSampleAutomation(null)).toBe(false)
  })
})
