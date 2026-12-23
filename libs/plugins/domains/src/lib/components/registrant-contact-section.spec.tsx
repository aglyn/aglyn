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

/** The privacy line on the registrant contact (AGL-4318). */

import { render, screen } from '@testing-library/react'

const mockUser = { uid: 'u1', getIdToken: async () => 'tok' }
const mockFetch = jest.fn()

jest.mock('@aglyn/tenant-feature-instance', () => ({
  __esModule: true,
  useUser: () => ({ data: mockUser }),
}))
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  __esModule: true,
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))
jest.mock('@aglyn/shared-util-http/authorized-token', () => ({
  __esModule: true,
  authorizedFetch: (...args: unknown[]) => mockFetch(...args),
}))

import { publicRecordSentence, RegistrantContactSection } from './registrant-contact-section.component'

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const CONTACT = {
  contact: { firstName: 'Alex', lastName: 'Test', email: 'alex@testbakery.com' },
  stored: false,
  pendingSinceMs: null,
  rejectedAtMs: null,
  takesEffectAtMs: null,
  autoRenew: true,
  expiresAtMs: null,
  verification: null,
}

beforeEach(() => mockFetch.mockReset())

describe('privacy sentence', () => {
  it('reports what public lookups show, and never promises a setting', () => {
    expect(publicRecordSentence({ state: 'hidden', shows: [], checkedAtMs: 1 })).toMatch(/don’t show your name or email/)
    expect(publicRecordSentence({ state: 'shown', shows: ['name', 'email'], checkedAtMs: 1 })).toMatch(
      /show your name and email\. .*no setting to hide it/,
    )
    expect(publicRecordSentence({ state: 'shown', shows: ['email'], checkedAtMs: 1 })).toMatch(/show your email\./)
    expect(publicRecordSentence({ state: 'unknown', shows: [], checkedAtMs: 1 })).toMatch(/couldn’t read/)
  })
})

describe('the section', () => {
  it('shows the line for a registered domain', async () => {
    mockFetch.mockImplementation(async (_user: unknown, url: string) =>
      url.includes('publicRecord=1') ? json({ publicRecord: { state: 'hidden', shows: [], checkedAtMs: 1 } }) : json(CONTACT),
    )
    render(<RegistrantContactSection orgId="org-1" domain="testbakery.com" editable />)
    expect(await screen.findByText(/don’t show your name or email/)).toBeTruthy()
  })

  it('doesn’t look up a domain that isn’t registered here yet', async () => {
    mockFetch.mockImplementation(async () => json(CONTACT))
    render(<RegistrantContactSection orgId="org-1" domain="testbakery.com" editable={false} />)
    expect(await screen.findByText('Registrant contact')).toBeTruthy()
    expect(mockFetch.mock.calls.some(([, url]) => String(url).includes('publicRecord'))).toBe(false)
  })
})
