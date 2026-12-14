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

/* A new site's sample variables and function (AGL-4285): fixed, valid, and bound by nothing. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import { evaluateHostFunction, type HostFunction } from '@aglyn/aglyn/app-utils/functions'
import type { SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { checkFunctionDraftContent, checkVariableDraftContent } from './logic-draft-content'
import { logicSampleDocs } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('logicSampleDocs', () => {
  const docs = logicSampleDocs(site)
  const variables = docs.filter(({ path }) => path.startsWith('hosts/host-1/variables/'))
  const functions = docs.filter(({ path }) => path.startsWith('hosts/host-1/functions/'))

  it('writes a fixed set under the new site, so a second seed adds nothing', () => {
    expect(variables.length).toBeGreaterThan(0)
    expect(functions.length).toBeGreaterThan(0)
    expect(variables.length + functions.length).toBe(docs.length)
    expect(logicSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) expect(path.split('/').pop()).toMatch(/^sample-/)
  })

  it('names every sample so no starter page binds it', () => {
    for (const { data } of docs) expect(String(data['name'])).toMatch(/^sample[A-Z]/)
  })

  it('stores only what the Logic editors themselves would save', () => {
    for (const { data } of variables) expect(checkVariableDraftContent(data)).toMatchObject({ ok: true })
    for (const { data } of functions) expect(checkFunctionDraftContent(data)).toMatchObject({ ok: true })
  })

  it('is a fixed value, computed by no workflow, naming nobody', () => {
    for (const { data } of variables) {
      expect(data['workflowId']).toBe('')
      expect(JSON.stringify(data)).not.toMatch(/@/)
    }
  })

  it('gives the sample function a working answer', () => {
    const definition = functions[0].data as unknown as HostFunction
    expect(evaluateHostFunction(definition, { subtotal: 20 })).toMatchObject({ value: 7.5 })
    expect(evaluateHostFunction(definition, { subtotal: 80 })).toMatchObject({ value: 0 })
  })
})
