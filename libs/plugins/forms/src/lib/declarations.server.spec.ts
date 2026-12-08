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

/**
 * AGL-3330: a form's counters follow a row removed by a path that is not the
 * forms plugin's own, through the platform's `host.records.removed` event.
 */

const mockRecounts: Array<{ hostId: string; formId: string }> = []
jest.mock('./server/form-stats', () => ({
  recountFormStats: async (options: { hostId: string; formId: string }) => {
    mockRecounts.push({ hostId: options.hostId, formId: options.formId })
    return null
  },
}))

const mockRemovedScopes: unknown[] = []
jest.mock('./server/form-uploads', () => ({
  formUploadCalls: () => ({
    removeAll: async (scope: unknown) => void mockRemovedScopes.push(scope),
  }),
}))

const mockRemnantEvents: unknown[] = []
jest.mock('./server/submission-remnants', () => ({
  removeRemovedSubmissionsRemnants: async (payload: unknown) => void mockRemnantEvents.push(payload),
}))

import {
  listPluginEventHandlers,
  resetPluginEventHandlersForTests,
  runPluginEventHandlers,
} from '@aglyn/aglyn/plugin-manager/plugin-events'
import { formsCountingRemovedRecords, registerFormsServerDeclarations } from './declarations.server'

beforeEach(() => {
  mockRecounts.length = 0
  mockRemovedScopes.length = 0
  mockRemnantEvents.length = 0
  resetPluginEventHandlersForTests()
})

describe('the forms a removed record was counted by', () => {
  it('names a submission\'s form on its own site', () => {
    expect(
      formsCountingRemovedRecords({
        orgId: 'org-1',
        hostIds: ['host-1'],
        collection: 'formSubmissions',
        records: [
          { id: 's1', data: { formId: 'form-1', hostId: 'host-1' } },
          { id: 's2', data: { formId: 'form-1' } },
          { id: 's3', data: {} },
        ],
      }),
    ).toEqual([{ hostId: 'host-1', formIds: ['form-1'] }])
  })

  it("names every form in a lead's sources, on each of the organization's sites", () => {
    expect(
      formsCountingRemovedRecords({
        orgId: 'org-1',
        hostIds: ['host-1', 'host-2'],
        collection: 'leads',
        records: [{ id: 'p1', data: { sources: ['form:form-1', 'booking', 'form:form-2'] } }],
      }),
    ).toEqual([
      { hostId: 'host-1', formIds: ['form-1', 'form-2'] },
      { hostId: 'host-2', formIds: ['form-1', 'form-2'] },
    ])
  })

  it('names nothing for a collection no form counts', () => {
    expect(
      formsCountingRemovedRecords({
        orgId: 'org-1',
        hostIds: ['host-1'],
        collection: 'orders',
        records: [{ id: 'o1', data: { formId: 'form-1' } }],
      }),
    ).toEqual([])
  })
})

describe('registerFormsServerDeclarations', () => {
  it('recounts each form a removal fed, as the forms plugin', async () => {
    registerFormsServerDeclarations()
    expect(listPluginEventHandlers('host.records.removed')).toEqual(['forms'])
    const result = await runPluginEventHandlers('host.records.removed', {
      orgId: 'org-1',
      hostIds: ['host-1'],
      collection: 'formSubmissions',
      records: [{ id: 's1', data: { formId: 'form-1' } }],
    })
    expect(result).toEqual({ handled: 1, failed: [] })
    expect(mockRecounts).toEqual([{ hostId: 'host-1', formId: 'form-1' }])
  })
})

describe('a removed submission’s files (AGL-4098)', () => {
  it('are deleted with it when the API or a person’s erasure removes it, and only for a submission that had files', async () => {
    registerFormsServerDeclarations()
    await runPluginEventHandlers('host.records.removed', {
      orgId: 'org-1',
      hostIds: ['host-1'],
      collection: 'formSubmissions',
      records: [
        { id: 'with-files', data: { hostId: 'host-1', files: [{ id: 'f1', name: 'logo.ai' }] } },
        { id: 'without', data: { hostId: 'host-1' } },
      ],
    })
    expect(mockRemovedScopes).toEqual([{ hostId: 'host-1', purpose: 'form-file', purposeId: 'with-files' }])
    // And what was kept under each one, the Inbox's replies (AGL-4276).
    expect(mockRemnantEvents).toHaveLength(1)
  })

  it('leaves files alone for a collection that is not submissions', async () => {
    registerFormsServerDeclarations()
    await runPluginEventHandlers('host.records.removed', {
      orgId: 'org-1',
      hostIds: ['host-1'],
      collection: 'leads',
      records: [{ id: 'p1', data: { files: [{ id: 'f1' }] } }],
    })
    expect(mockRemovedScopes).toEqual([])
    expect(mockRemnantEvents).toEqual([])
  })
})
