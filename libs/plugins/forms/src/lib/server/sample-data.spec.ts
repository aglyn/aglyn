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

/* A new site's sample form and Inbox messages (AGL-4285): where they go, that the form is a draft, and that no one real is in them. */
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => {
  const firebaseAdmin = { firestore: { Timestamp: { fromMillis: (ms: number) => ({ ms }) } } }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

import { SAMPLE_EMAIL_DOMAIN, type SampleDataSite } from '@aglyn/aglyn/plugin-manager/plugin-sample-data'
import { decodeStoredNodes } from '@aglyn/aglyn/app-utils/stored-nodes'
import { isUnclaimedSampleForm } from '../model/sample-form'
import { SAMPLE_FORM_ID, formsSampleDocs } from './sample-data'

const site: SampleDataSite = {
  orgId: 'org-1',
  hostId: 'host-1',
  uid: 'user-1',
  siteName: 'Test site',
  now: new Date('2026-12-14T12:00:00Z'),
}

describe('formsSampleDocs', () => {
  const docs = formsSampleDocs(site)

  it('writes a fixed set, so a second seed adds nothing', () => {
    expect(docs.length).toBeGreaterThan(0)
    expect(formsSampleDocs(site).map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const { path } of docs) expect(path.split('/').pop()).toMatch(/^sample-/)
  })

  it('names only sample people at the sample domain', () => {
    for (const { data } of docs) {
      const emails = JSON.stringify(data).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []
      for (const email of emails) expect(email.endsWith(`@${SAMPLE_EMAIL_DOMAIN}`)).toBe(true)
    }
  })

  const messages = docs.filter(({ path }) => path.startsWith('hosts/host-1/formSubmissions/'))
  const forms = docs.filter(({ path }) => path.startsWith('hosts/host-1/forms/'))

  it('writes only a form and messages, in the new site', () => {
    expect(messages.length + forms.length).toBe(docs.length)
    expect(forms.map(({ path }) => path.split('/').pop())).toEqual([SAMPLE_FORM_ID])
    // The form first, so no message names a form that is not there yet.
    expect(docs[0].path).toBe(`hosts/host-1/forms/${SAMPLE_FORM_ID}`)
  })

  it('puts every message in the new site, for its workspace inbox, under the sample form', () => {
    expect(messages.length).toBeGreaterThan(0)
    for (const { data } of messages) {
      expect(data['orgId']).toBe('org-1')
      expect(data['hostId']).toBe('host-1')
      expect(data['formId']).toBe(SAMPLE_FORM_ID)
    }
  })

  it('seeds the form as a draft no page draws, which the submit route refuses', () => {
    const form = forms[0].data
    expect(form['versionId']).toBeUndefined()
    expect(form['retired']).toBe(false)
    expect(isUnclaimedSampleForm({ ...form, sample: true })).toBe(true)
    expect((form['fields'] as Array<{ fieldName: string }>).map((field) => field.fieldName)).toEqual(['name', 'email', 'phone', 'message'])
    const nodes = decodeStoredNodes<Record<string, { componentId?: string; props?: Record<string, unknown> }>>(form['nodes'])
    expect(Object.values(nodes ?? {}).find((node) => node.componentId === 'form')?.props?.['formId']).toBe(SAMPLE_FORM_ID)
  })
})
