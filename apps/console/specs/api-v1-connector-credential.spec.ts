/**
 * @jest-environment node
 *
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
 * A connector's access token goes through the SAME `/api/v1` door an API key
 * does (AGL-4225).
 *
 * The real `authenticateApiV1`, the real `verifyConnectorAccessToken` and the
 * real pre-auth budget, against a stand-in store: what is asserted is that
 * the gates a key passes — the per-credential rate limit, the lockdown
 * verdict, the plan, the usage meter — are the gates a connection passes,
 * keyed on the connection and named after the app, and that a token that
 * resolves to nothing is charged to the caller's address exactly as an
 * unknown key is.
 */

import { createHash } from 'node:crypto'

let mockReads = 0
let mockReadFails = false
const mockStore = new Map<string, Record<string, unknown>>()
const mockUsageWrites: string[] = []

jest.mock('../../../libs/tenant/data/admin/src/lib/server/firebase-admin', () => {
  const firestore = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        path: `${name}/${id}`,
        get: async () => {
          mockReads += 1
          if (mockReadFails) throw new Error('UNAVAILABLE: firestore')
          const data = mockStore.get(`${name}/${id}`)
          return { exists: data !== undefined, data: () => data }
        },
        update: async () => undefined,
        collection: (sub: string) => ({
          doc: (subId: string) => ({
            set: async () => void mockUsageWrites.push(`${name}/${id}/${sub}/${subId}`),
          }),
        }),
        set: async () => undefined,
      }),
    }),
    runTransaction: async (body: (tx: unknown) => Promise<unknown>) =>
      body({ get: async () => ({ exists: false }), update: () => undefined }),
  }
  const firebaseAdmin = {
    app: () => ({ firestore: () => firestore }),
    firestore: Object.assign(() => firestore, {
      FieldValue: { increment: (n: number) => n, serverTimestamp: () => 'NOW' },
    }),
  }
  return { __esModule: true, default: firebaseAdmin, firebaseAdmin }
})

const mockResolveOrgMembership = jest.fn()
const mockMemberHasOrgPermission = jest.fn()
jest.mock('../../../libs/tenant/data/admin/src/lib/server/organizations', () => ({
  resolveOrgMembership: (...args: unknown[]) => mockResolveOrgMembership(...args),
  memberHasOrgPermission: (...args: unknown[]) => mockMemberHasOrgPermission(...args),
}))
jest.mock('../../../libs/tenant/data/admin/src/lib/server/lockdown', () => ({
  getLockdownVerdict: jest.fn(),
}))

const mockGetOrgDoc = jest.fn()
const mockLockdownRefusal = jest.fn()
const mockConsumeRateLimit = jest.fn()

jest.mock('@aglyn/tenant-data-admin', () => {
  const apiHttp = jest.requireActual('../../../libs/tenant/data/admin/src/lib/server/api-http')
  const apiKeys = jest.requireActual('../../../libs/tenant/data/admin/src/lib/server/api-keys')
  const { firebaseAdmin } = jest.requireMock(
    '../../../libs/tenant/data/admin/src/lib/server/firebase-admin',
  )
  return {
    __esModule: true,
    ...apiHttp,
    ...apiKeys,
    readCappedBody: jest.requireActual(
      '../../../libs/tenant/data/admin/src/lib/server/connector-oauth',
    ).readCappedBody,
    firebaseAdmin,
    consumeRateLimit: (...args: unknown[]) => mockConsumeRateLimit(...args),
    getOrgDoc: (...args: unknown[]) => mockGetOrgDoc(...args),
    lockdownRefusal: (...args: unknown[]) => mockLockdownRefusal(...args),
  }
})

jest.mock('firebase-admin/firestore', () => ({
  __esModule: true,
  FieldPath: { documentId: () => '__name__' },
  Timestamp: { fromMillis: (ms: number) => ({ toMillis: () => ms }) },
}))

import {
  authenticateApiV1,
  chargeApiV1Call,
  PREAUTH_LOOKUP_LIMIT,
  resetPreAuthLookupBudgetForTests,
} from '../utils/api-v1'
import { POST as mcp } from '../app/api/mcp/route'
import { GET } from '../app/api/v1/[[...route]]/route'

const GRANT = 'grant_AAAAAAAAAAAAAAAA'
const stamp = (ms: number) => ({ toMillis: () => ms })
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const token = (seed: string) => `aglyn_at_${seed.padEnd(43, 'x').slice(0, 43)}`

function storeConnection(raw: string, overrides: Record<string, unknown> = {}) {
  mockStore.set(`oauthAccessTokens/${hash(raw)}`, {
    grantId: GRANT,
    orgId: 'org-1',
    uid: 'user-1',
    clientId: 'aglyn_client_x',
    scopes: ['sites:read', 'contacts:read'],
    expiresAt: stamp(Date.now() + 60_000),
  })
  mockStore.set(`oauthGrants/${GRANT}`, {
    grantId: GRANT,
    orgId: 'org-1',
    uid: 'user-1',
    clientName: 'Claude',
    scopes: ['sites:read', 'contacts:read'],
    revokedAt: null,
    lastUsedAt: stamp(Date.now()),
    expiresAt: stamp(Date.now() + 86_400_000),
    ...overrides,
  })
}

const call = (credential: string, path: string[] = ['me'], ip = '203.0.113.9') =>
  GET(
    new Request(`https://app.aglyn.com/api/v1/${path.join('/')}`, {
      headers: { authorization: `Bearer ${credential}`, 'x-forwarded-for': ip },
    }),
    { params: Promise.resolve({ route: path }) },
  )

beforeEach(() => {
  jest.clearAllMocks()
  mockReads = 0
  mockReadFails = false
  mockStore.clear()
  mockUsageWrites.length = 0
  resetPreAuthLookupBudgetForTests()
  mockConsumeRateLimit.mockResolvedValue({
    allowed: true,
    limit: 120,
    remaining: 119,
    resetMs: Date.now() + 60_000,
    degraded: false,
    contended: false,
  })
  mockGetOrgDoc.mockResolvedValue({ plan: 'pro', billingStatus: 'active' })
  mockLockdownRefusal.mockResolvedValue(null)
  mockResolveOrgMembership.mockResolvedValue({ orgId: 'org-1', member: { role: 'admin' } })
  mockMemberHasOrgPermission.mockResolvedValue(true)
})

describe('a connector token through the /api/v1 door (AGL-4225)', () => {
  it('resolves to the workspace, named after the app, with the scopes it was granted', async () => {
    const credential = token('live')
    storeConnection(credential)
    const response = await call(credential)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      object: 'connected_app',
      org: 'org-1',
      name: 'Claude',
      scopes: ['contacts:read', 'sites:read'],
    })
  })

  it('is rate limited, lock-checked and metered as ITS connection, through the one pipeline', async () => {
    const credential = token('pipeline')
    storeConnection(credential)
    await call(credential)
    expect(mockConsumeRateLimit).toHaveBeenCalledWith(`apiv1:${GRANT}`)
    // The person's own lock applies to their app.
    expect(mockLockdownRefusal).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'user-1', org: { plan: 'pro', billingStatus: 'active' } }),
    )
    expect(mockUsageWrites).toEqual([expect.stringMatching(/^orgs\/org-1\/apiUsage\//)])
  })

  it('carries the person the app acts for on the context, and a key carries none (AGL-4235)', async () => {
    const credential = token('person')
    storeConnection(credential)
    const connected = await authenticateApiV1(
      new Request('https://app.aglyn.com/api/v1/me', { headers: { authorization: `Bearer ${credential}` } }),
    )
    expect('context' in connected && connected.context).toMatchObject({ credential: 'connected_app', uid: 'user-1' })

    const key = 'aglyn_sk_' + 'k'.repeat(32)
    mockStore.set(`apiKeys/${hash(key)}`, {
      keyId: 'key_1',
      orgId: 'org-1',
      name: 'Zapier',
      scopes: ['sites:read'],
      revokedAt: null,
      expiresAt: null,
      lastUsedAt: stamp(Date.now()),
    })
    const keyed = await authenticateApiV1(
      new Request('https://app.aglyn.com/api/v1/me', { headers: { authorization: `Bearer ${key}` } }),
    )
    if (!('context' in keyed)) throw new Error(`the key was refused: ${keyed.status}`)
    expect(keyed.context.credential).toBe('api_key')
    expect('uid' in keyed.context).toBe(false)
  })

  it('gets the plan refusal a key gets', async () => {
    const credential = token('plan')
    storeConnection(credential)
    mockGetOrgDoc.mockResolvedValue({ plan: 'free' })
    const response = await call(credential)
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ error: { type: 'plan_required' } })
  })

  it('stops the moment the person is no longer a manager of the workspace', async () => {
    const credential = token('removed')
    storeConnection(credential)
    mockMemberHasOrgPermission.mockResolvedValue(false)
    expect((await call(credential)).status).toBe(401)
    mockResolveOrgMembership.mockResolvedValue(null)
    expect((await call(credential)).status).toBe(401)
  })

  it('stops once the connection is disconnected', async () => {
    const credential = token('ended')
    storeConnection(credential, { revokedAt: stamp(Date.now()) })
    expect((await call(credential)).status).toBe(401)
    expect(mockConsumeRateLimit).not.toHaveBeenCalled()
  })

  it('charges an unknown well-formed token to the caller’s address, like an unknown key', async () => {
    for (let i = 0; i < PREAUTH_LOOKUP_LIMIT; i += 1) {
      expect((await call(token(`unknown${i}`))).status).toBe(401)
    }
    expect(mockReads).toBe(PREAUTH_LOOKUP_LIMIT)
    expect((await call(token('one-more'))).status).toBe(429)
  })

  it('charges a malformed token nothing', async () => {
    for (let i = 0; i < PREAUTH_LOOKUP_LIMIT + 10; i += 1) {
      expect((await call('aglyn_at_short')).status).toBe(401)
    }
    expect(mockReads).toBe(0)
  })

  it('answers a failed read with 503 and Retry-After — not a 401, not charged, nothing revoked', async () => {
    const credential = token('blip')
    storeConnection(credential)
    mockReadFails = true
    for (let i = 0; i < PREAUTH_LOOKUP_LIMIT + 5; i += 1) {
      const response = await call(credential)
      expect(response.status).toBe(503)
      expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0)
      expect(await response.json()).toMatchObject({ error: { type: 'service_unavailable' } })
    }
    // Not charged: once reads work again the address is still served.
    mockReadFails = false
    expect((await call(credential)).status).toBe(200)
    expect(mockStore.get(`oauthGrants/${GRANT}`)?.revokedAt).toBeNull()
  })

  it('refuses a dead token again for free, so one client retrying it cannot drain a shared address', async () => {
    const dead = token('dead')
    expect((await call(dead)).status).toBe(401)
    const readsAfterFirst = mockReads
    for (let i = 0; i < PREAUTH_LOOKUP_LIMIT * 2; i += 1) expect((await call(dead)).status).toBe(401)
    expect(mockReads).toBe(readsAfterFirst)
    // The address's budget is untouched by the retries: a live token is served.
    const live = token('alive')
    storeConnection(live)
    expect((await call(live)).status).toBe(200)
  })

  it('never refuses a credential that already resolved here, however the address’s budget stands', async () => {
    const live = token('known-good')
    storeConnection(live)
    expect((await call(live)).status).toBe(200)
    for (let i = 0; i < PREAUTH_LOOKUP_LIMIT; i += 1) await call(token(`junk${i}`))
    expect((await call(token('one-more-junk'))).status).toBe(429)
    expect((await call(live)).status).toBe(200)
  })

  it('charges an extra call in a batch as its own request, and refuses it when the budget is spent', async () => {
    const context = { orgId: 'org-1', keyId: GRANT, keyName: 'Claude', scopes: [], org: { plan: 'pro', billingStatus: 'active' }, firestore: { collection: () => ({ doc: () => ({ collection: () => ({ doc: () => ({ set: async () => void mockUsageWrites.push('extra') }) }) }) }) }, headers: {} }
    expect((await chargeApiV1Call(context as never)).refusal).toBeNull()
    expect(mockConsumeRateLimit).toHaveBeenCalledWith(`apiv1:${GRANT}`)
    expect(mockUsageWrites).toEqual(['extra'])
    mockConsumeRateLimit.mockResolvedValueOnce({ allowed: false, limit: 120, remaining: 0, resetMs: Date.now() + 30_000 })
    const charged = await chargeApiV1Call(context as never)
    expect(charged.refusal?.status).toBe(429)
    expect(charged.headers['RateLimit-Remaining']).toBe('0')
    expect(mockUsageWrites).toEqual(['extra'])
  })
})

describe('a sign-in that covers several workspaces (AGL-4347)', () => {
  const CONNECTION = 'grant_CCCCCCCCCCCCCCCC'
  const GRANTS: Record<string, string> = { 'org-1': 'grant_1111111111111111', 'org-2': 'grant_2222222222222222' }
  const ORGS: Record<string, Record<string, unknown>> = {
    'org-1': { name: 'Acme', slug: 'acme', plan: 'pro', billingStatus: 'active' },
    'org-2': { name: 'Beta', slug: 'beta', plan: 'pro', billingStatus: 'active' },
  }
  const credential = token('several')

  beforeEach(() => {
    const scopes = ['sites:read']
    mockStore.set(`oauthAccessTokens/${hash(credential)}`, {
      connectionId: CONNECTION, grantIds: Object.values(GRANTS), uid: 'user-1', scopes, expiresAt: stamp(Date.now() + 60_000),
    })
    for (const [orgId, grantId] of Object.entries(GRANTS)) {
      mockStore.set(`oauthGrants/${grantId}`, {
        grantId, connectionId: CONNECTION, orgId, uid: 'user-1', clientName: 'Claude', scopes, revokedAt: null,
        lastUsedAt: stamp(Date.now()), expiresAt: stamp(Date.now() + 86_400_000),
      })
    }
    mockGetOrgDoc.mockImplementation(async (orgId: string) => ORGS[orgId] ?? null)
    mockResolveOrgMembership.mockImplementation(async (_uid: string, orgId: string) => ({ orgId, member: { role: 'admin' } }))
  })

  const limited = () => mockConsumeRateLimit.mock.calls.map(([key]) => key)
  const billed = () => mockUsageWrites.map((path) => path.split('/')[1])
  const post = async (payload: unknown, headers: Record<string, string> = {}) => {
    const response = await mcp(
      new Request('https://app.aglyn.com/api/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${credential}`, ...headers },
        body: JSON.stringify(payload),
      }),
    )
    return { response, body: await response.json() }
  }
  const message = (name: string, args: Record<string, unknown> = {}) => ({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
  })
  const tool = async (name: string, args?: Record<string, unknown>, headers?: Record<string, string>) => {
    const { body } = await post(message(name, args), headers)
    return { isError: body.result.isError, body: JSON.parse(body.result.content[0].text) }
  }

  it.each([['org-2'], ['beta'], ['BETA']])('runs a tool in the workspace it names (%s), limited and billed there alone', async (workspace) => {
    expect(await tool('getKeyIdentity', { workspace })).toMatchObject({ isError: false, body: { org: 'org-2' } })
    expect(limited()).toEqual([`apiv1:${GRANTS['org-2']}`, 'apiv1-org:org-2'])
    expect(billed()).toEqual(['org-2'])
  })

  it('refuses a call that names none, or one it does not cover, saying which would work', async () => {
    const none = await tool('getKeyIdentity')
    expect(none.isError).toBe(true)
    expect(none.body.error).toMatchObject({ code: 'workspace_required' })
    expect(none.body.error.message).toContain('Acme (acme), Beta (beta)')
    const other = await tool('getKeyIdentity', { workspace: 'org-3' })
    expect(other.body.error).toMatchObject({ code: 'workspace_not_connected' })
    expect(billed()).toEqual([])
    expect(limited()).toEqual([`apiv1:${CONNECTION}`, `apiv1:${CONNECTION}`])
  })

  it('lists the workspaces the person can still act for, billed to nobody', async () => {
    const acme = { object: 'workspace', id: 'org-1', name: 'Acme', slug: 'acme' }
    expect((await tool('listWorkspaces')).body.data).toEqual([acme, { object: 'workspace', id: 'org-2', name: 'Beta', slug: 'beta' }])
    mockResolveOrgMembership.mockImplementation(async (_uid: string, orgId: string) =>
      orgId === 'org-1' ? { orgId, member: { role: 'admin' } } : null,
    )
    expect((await tool('listWorkspaces')).body.data).toEqual([acme])
    expect(billed()).toEqual([])
  })

  it('answers the handshake and the tool list with no workspace, limited on the connection', async () => {
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'initialize' })).response.status).toBe(200)
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).body.result.tools.length).toBeGreaterThan(5)
    expect(billed()).toEqual([])
    mockConsumeRateLimit.mockResolvedValueOnce({ allowed: false, limit: 120, remaining: 0, resetMs: Date.now() + 30_000 })
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).response.status).toBe(429)
  })

  it('charges each call of a batch to its own workspace, once', async () => {
    const { response } = await post([
      message('getKeyIdentity', { workspace: 'acme' }),
      message('getKeyIdentity', { workspace: 'beta' }),
      message('getKeyIdentity', { workspace: 'acme' }),
    ])
    expect(billed()).toEqual(['org-1', 'org-2', 'org-1'])
    expect(response.headers.get('X-Api-Billing-Units')).toBe('3')
  })

  it('lets one workspace fail its own plan or lose its person without touching the other', async () => {
    mockGetOrgDoc.mockImplementation(async (orgId: string) => (orgId === 'org-1' ? { ...ORGS[orgId], plan: 'free' } : ORGS[orgId]))
    expect((await tool('getKeyIdentity', { workspace: 'acme' })).body.error.type).toBe('plan_required')
    expect((await tool('getKeyIdentity', { workspace: 'beta' })).isError).toBe(false)
    mockResolveOrgMembership.mockImplementation(async (_uid: string, orgId: string) =>
      orgId === 'org-1' ? { orgId, member: { role: 'admin' } } : null,
    )
    expect((await tool('getKeyIdentity', { workspace: 'org-2' })).body.error.code).toBe('workspace_not_connected')
  })

  it('over REST takes the workspace from a header, and refuses without one', async () => {
    const rest = (path: string[], headers: Record<string, string> = {}) =>
      GET(
        new Request(`https://app.aglyn.com/api/v1/${path.join('/')}`, { headers: { authorization: `Bearer ${credential}`, ...headers } }),
        { params: Promise.resolve({ route: path }) },
      )
    expect(await (await rest(['me'], { 'Aglyn-Workspace': 'beta' })).json()).toMatchObject({ org: 'org-2' })
    const refused = await rest(['me'])
    expect(refused.status).toBe(400)
    expect((await refused.json()).error.code).toBe('workspace_required')
    expect((await (await rest(['workspaces'])).json()).data).toHaveLength(2)
  })

  it('holds a call to the header when the client pins one', async () => {
    const pinned = { 'Aglyn-Workspace': 'acme' }
    expect((await tool('getKeyIdentity', {}, pinned)).body.org).toBe('org-1')
    expect((await tool('getKeyIdentity', { workspace: 'beta' }, pinned)).body.error.code).toBe('workspace_not_connected')
  })

  it('leaves a credential for one workspace as it was, and refuses it another by name', async () => {
    const single = token('single')
    storeConnection(single)
    const as = { authorization: `Bearer ${single}` }
    expect((await tool('getKeyIdentity', {}, as)).body.org).toBe('org-1')
    expect((await tool('getKeyIdentity', { workspace: 'acme' }, as)).body.org).toBe('org-1')
    expect((await tool('getKeyIdentity', { workspace: 'beta' }, as)).body.error.code).toBe('workspace_not_connected')
    expect((await tool('listWorkspaces', {}, as)).body.data).toEqual([{ object: 'workspace', id: 'org-1', name: 'Acme', slug: 'acme' }])
  })
})
