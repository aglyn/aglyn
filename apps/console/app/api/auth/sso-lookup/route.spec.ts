/**
 * @jest-environment node
 */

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
 * An address named in `AGLYN_SSO_EXEMPT_EMAILS` is not routed to single
 * sign-on (AGL-4275).
 *
 * The native apps ask this route before they try a password, and send an
 * address on a single sign-on domain through the console hand-off. The route
 * answered by domain alone, so the demo login an app store reviewer is given,
 * which sits on the company domain and signs in with a password, was sent to
 * an identity provider it cannot use. Apple rejected a build for it.
 *
 * The exemption policy here is the real one, not a stand-in, so the route and
 * the session mint cannot disagree about who is exempt.
 */

const mockDoc = jest.fn<
  Promise<{ exists: boolean; data: () => unknown }>,
  [string]
>()

jest.mock('@aglyn/tenant-data-admin', () => {
  const policy = jest.requireActual(
    '../../../../../../libs/tenant/data/admin/src/lib/server/sso-domain-policy',
  )
  return {
    isSsoExemptEmail: policy.isSsoExemptEmail,
    ssoExemptEmails: policy.ssoExemptEmails,
    firebaseAdmin: {
      app: () => ({
        firestore: () => ({
          collection: () => ({
            doc: (id: string) => ({ get: () => mockDoc(id) }),
          }),
        }),
      }),
    },
  }
})

import { GET } from './route'

const ACTIVE = {
  exists: true,
  data: () => ({
    active: true,
    tenantId: 'tenant-fixture',
    providerId: 'saml.fixture',
    protocol: 'saml',
    displayName: 'Fixture IdP',
  }),
}

async function lookup(query: string): Promise<Record<string, unknown>> {
  const response = await GET(
    new Request(`https://console.example.test/api/auth/sso-lookup?${query}`),
  )
  expect(response.status).toBe(200)
  return (await response.json()) as Record<string, unknown>
}

describe('sso-lookup and the exemption list (AGL-4275)', () => {
  const previous = process.env['AGLYN_SSO_EXEMPT_EMAILS']

  beforeEach(() => {
    mockDoc.mockReset()
    mockDoc.mockResolvedValue(ACTIVE)
    process.env['AGLYN_SSO_EXEMPT_EMAILS'] =
      'reviewer+store@sso.example.test ops+canary*@sso.example.test'
  })

  afterAll(() => {
    if (previous === undefined) delete process.env['AGLYN_SSO_EXEMPT_EMAILS']
    else process.env['AGLYN_SSO_EXEMPT_EMAILS'] = previous
  })

  it('routes an ordinary address on the domain to single sign-on', async () => {
    const answer = await lookup('email=member%40sso.example.test')
    expect(answer).toMatchObject({
      ssoEnabled: true,
      tenantId: 'tenant-fixture',
    })
    expect(mockDoc).toHaveBeenCalledWith('sso.example.test')
  })

  it('does not route an exempt address, and never reads the routing doc for it', async () => {
    const answer = await lookup('email=Reviewer%2BStore%40SSO.example.test')
    expect(answer).toEqual({ ssoEnabled: false })
    expect(mockDoc).not.toHaveBeenCalled()
  })

  it('does not route an address under an exempt plus tag', async () => {
    const answer = await lookup(
      'email=ops%2Bcanary-20261207%40sso.example.test',
    )
    expect(answer).toEqual({ ssoEnabled: false })
  })

  it('still routes the same mailbox without the exempt tag', async () => {
    const answer = await lookup('email=reviewer%40sso.example.test')
    expect(answer).toMatchObject({ ssoEnabled: true })
  })

  it('still answers for a bare domain, which names no address to exempt', async () => {
    const answer = await lookup('domain=sso.example.test')
    expect(answer).toMatchObject({ ssoEnabled: true })
  })

  it('routes everyone on the domain when no exemption is configured', async () => {
    delete process.env['AGLYN_SSO_EXEMPT_EMAILS']
    const answer = await lookup('email=reviewer%2Bstore%40sso.example.test')
    expect(answer).toMatchObject({ ssoEnabled: true })
  })
})
