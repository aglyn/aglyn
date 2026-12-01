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
 * The native Aglyn POS app's Terminal door (AGL-3618): the same gate as a
 * sale, a token only ever scoped to THIS site's Location, a Location registered once
 * however often it is asked for, and nothing minted while the store cannot
 * take cards.
 */

import type { PluginApiRequest, PluginApiResponse } from '@aglyn/aglyn/server'
import { fakeDocs, resetFakeFirestore } from '../testing/fake-firestore'

let mockMerchantReady = true
let mockManagePos = true
/** A role or override that grants (true) or refuses (false) the register; undefined: the site role's default. */
let mockRegisterGranted: boolean | undefined
let mockPlan = 'business'

// The store's selling account, read through this spec's fake Firestore.
jest.mock('@aglyn/tenant-data-admin/server/seller-payment-account', () =>
  jest.requireActual('../testing/fake-seller-payment-account'),
)
jest.mock('@aglyn/tenant-runtime/org-permissions', () => ({
  // As the real resolver answers for a site (AGL-4047): nothing for someone
  // with no access to it, the site role's default otherwise, and a grant or
  // a refusal over that default.
  resolveOrgPermissions: async (uid: string, context: { hostId?: string }) => ({
    permissions: {
      managePos:
        mockManagePos &&
        jest
          .requireActual('../testing/site-register-permissions')
          .siteRegisterVerdict(
            jest.requireActual('../testing/fake-firestore').fakeDocs.get(`hosts/${context?.hostId}`)?.memberRoles,
            uid,
            mockRegisterGranted,
          ),
    },
  }),
}))
jest.mock('@aglyn/tenant-data-admin/server/payment-provider', () => ({
  merchantAccountIsReady: () => mockMerchantReady,
}))
jest.mock('@aglyn/tenant-data-admin', () => {
  const fake = jest.requireActual('../testing/fake-firestore')
  return {
    firebaseAdmin: {
      app: () => ({
        auth: () => ({
          verifyIdToken: async (token: string) => {
            if (token === 'bad') throw Object.assign(new Error('Firebase ID token has expired.'), { code: 'auth/id-token-expired' })
            return { uid: token === 'other' ? 'stranger' : 'cashier-1' }
          },
        }),
        firestore: () => fake.fakeFirestore,
      }),
      firestore: { FieldValue: fake.fakeFieldValue },
    },
    getOrgForHost: async () => ({
      orgId: 'org-1',
      org: { id: 'org-1', plan: mockPlan, subscriptionStatus: 'active', ownerUid: 'owner-1', slug: 'acme' },
    }),
  }
})

import { posTerminalLocationKey } from './pos-terminal'
import { posTerminalConnectionTokenHandler, readPosTerminalAddress } from './pos-terminal-connection-token'

interface StripeCall {
  method: string
  path: string
  key: string | null
  /** The `Stripe-Account` header: a direct-charge store's own account. */
  account: string | null
  params: URLSearchParams
}
const stripeCalls: StripeCall[] = []
let locationCounter = 0

const fetchMock = jest.fn(async (url: any, init: any) => {
  const target = new URL(String(url))
  const path = target.pathname.replace(/^\/v1\//, '')
  const method = String(init?.method ?? 'GET')
  const params = new URLSearchParams(String(init?.body ?? ''))
  const key = (init?.headers?.['Idempotency-Key'] as string | undefined) ?? null
  const account = (init?.headers?.['Stripe-Account'] as string | undefined) ?? null
  stripeCalls.push({ method, path, key, account, params })
  if (method === 'GET' && path === 'terminal/locations/tml_ours' && !account) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: 'tml_ours',
        display_name: 'Corner Cafe',
        address: { line1: '1 Main St', line2: null, city: 'Austin', state: 'TX', postal_code: '78701', country: 'US' },
      }),
    }
  }
  if (path === 'terminal/connection_tokens') {
    return { ok: true, status: 200, json: async () => ({ secret: `pst_test_${params.get('location')}` }) }
  }
  if (path === 'terminal/locations') {
    return { ok: true, status: 200, json: async () => ({ id: `tml_new${++locationCounter}`, livemode: false }) }
  }
  return { ok: false, status: 404, json: async () => ({ error: { message: 'nope' } }) }
})

function response() {
  const result = { status: 0, body: undefined as any }
  const res = {
    status(code: number) {
      result.status = code
      return res
    },
    json(body: unknown) {
      result.body = body
    },
    send(body: unknown) {
      result.body = body
    },
    setHeader() {},
    redirect() {},
    end() {},
  } as unknown as PluginApiResponse
  return { res, result }
}

async function call(body: Record<string, unknown>, token = 'staff', method = 'POST') {
  const { res, result } = response()
  const req: PluginApiRequest = {
    method,
    query: {},
    body: { hostId: 'host-1', ...body },
    headers: { authorization: `Bearer ${token}` },
    cookies: {},
    socket: {},
  }
  await posTerminalConnectionTokenHandler(req, res)
  return result
}

const ADDRESS = { line1: '1 Main St', city: 'Austin', state: 'TX', postalCode: '78701', country: 'us' }

beforeAll(() => {
  ;(global as any).fetch = fetchMock
})

beforeEach(() => {
  resetFakeFirestore()
  stripeCalls.length = 0
  locationCounter = 0
  mockMerchantReady = true
  mockManagePos = true
  mockPlan = 'business'
  process.env.STRIPE_SECRET_KEY = 'sk_test_fake'
  delete process.env.STRIPE_TERMINAL_LIVE_ENABLED
  fakeDocs.set('hosts/host-1', { name: 'Corner Cafe', memberRoles: { 'cashier-1': 'editor' } })
  fakeDocs.set('hosts/other-host', { name: 'Elsewhere', memberRoles: { stranger: 'admin' } })
  fakeDocs.set('hosts/host-1/terminal/config', { stripeLocationId: 'tml_ours' })
  fakeDocs.set('hosts/other-host/terminal/config', { stripeLocationId: 'tml_theirs' })
  fakeDocs.set('profiles/owner-1', { stripeAccountId: 'acct_merchant', stripeChargesEnabled: true })
})

describe('the gate', () => {
  it('refuses without a token, with a bad token, and with GET', async () => {
    const { res, result } = response()
    await posTerminalConnectionTokenHandler(
      { method: 'POST', query: {}, body: { hostId: 'host-1' }, headers: {}, cookies: {}, socket: {} },
      res,
    )
    expect(result.status).toBe(401)
    expect((await call({}, 'bad')).status).toBe(401)
    expect((await call({}, 'staff', 'GET')).status).toBe(405)
    expect(stripeCalls).toHaveLength(0)
  })

  it('refuses a member of another site, even one that names this site', async () => {
    const result = await call({}, 'other')
    expect(result.status).toBe(403)
    expect(stripeCalls).toHaveLength(0)
  })

  it('refuses without managePos, and without the pos entitlement', async () => {
    mockManagePos = false
    expect((await call({})).status).toBe(403)
    mockManagePos = true
    mockPlan = 'free'
    expect((await call({})).status).toBe(403)
    expect(stripeCalls).toHaveLength(0)
  })

  it('refuses a viewer who was never granted the register', async () => {
    fakeDocs.set('hosts/host-1', { memberRoles: { 'cashier-1': 'viewer' } })
    expect((await call({})).status).toBe(403)
  })

  it('asks the permission, not the site role: a viewer granted the register is admitted (AGL-4047)', async () => {
    fakeDocs.set('hosts/host-1', { name: 'Corner Cafe', memberRoles: { 'cashier-1': 'viewer' } })
    mockRegisterGranted = true
    try {
      expect((await call({})).status).toBe(200)
    } finally {
      mockRegisterGranted = undefined
    }
  })
})

describe('token', () => {
  it('mints a token scoped to this site’s Location, with the merchant to show', async () => {
    const result = await call({})
    expect(result.status).toBe(200)
    expect(result.body).toEqual({
      secret: 'pst_test_tml_ours',
      locationId: 'tml_ours',
      merchantAccountId: 'acct_merchant',
      merchantDisplayName: 'Corner Cafe',
      testMode: true,
    })
    expect(stripeCalls).toEqual([
      expect.objectContaining({ method: 'POST', path: 'terminal/connection_tokens' }),
    ])
    expect(stripeCalls[0].params.get('location')).toBe('tml_ours')
    // A destination store's token is the platform's, exactly as before.
    expect(stripeCalls[0].account).toBeNull()
  })

  it('never mints an unscoped token: no Location is a 409 the app can act on', async () => {
    fakeDocs.delete('hosts/host-1/terminal/config')
    const result = await call({ action: 'token' })
    expect(result.status).toBe(409)
    expect(result.body.code).toBe('location-required')
    expect(stripeCalls).toHaveLength(0)
  })

  it('mints nothing while the store cannot take card payments', async () => {
    mockMerchantReady = false
    const result = await call({})
    expect(result.status).toBe(409)
    expect(result.body.code).toBe('merchant-not-ready')
    expect(stripeCalls).toHaveLength(0)
  })

  it('mints nothing in live mode until Terminal live mode is switched on', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_live_fake'
    const off = await call({})
    expect(off.status).toBe(409)
    expect(off.body.code).toBe('terminal-unavailable')
    process.env.STRIPE_TERMINAL_LIVE_ENABLED = 'true'
    const on = await call({})
    expect(on.status).toBe(200)
    expect(on.body.testMode).toBe(false)
  })
})

describe('status', () => {
  it('reports readiness without minting', async () => {
    fakeDocs.delete('hosts/host-1/terminal/config')
    const result = await call({ action: 'status' })
    expect(result.body).toEqual({
      available: true,
      testMode: true,
      merchantReady: true,
      merchantAccount: true,
      locationReady: false,
      taxDecided: false,
      // The cashier is the site's editor, whose role gives "Edit the site".
      canDecideTax: true,
      taxRefusal: null,
    })
    expect(stripeCalls).toHaveLength(0)
  })

  it('says whether the store has decided sales tax, and whether this person may (AGL-4061)', async () => {
    // "Edit the site" is read off the site, as the rules read it for the store's settings: the stamp first.
    fakeDocs.set('hosts/host-1', {
      name: 'Corner Cafe',
      memberRoles: { 'cashier-1': 'editor' },
      memberPermissions: { 'cashier-1': { 'site.edit': false } },
    })
    fakeDocs.set('hosts/host-1/settings/store', { currency: 'usd' })
    expect((await call({ action: 'status' })).body).toMatchObject({ taxDecided: false, canDecideTax: false })
    // No stamp: the site role's preset, which gives an editor "Edit the site".
    fakeDocs.set('hosts/host-1', { name: 'Corner Cafe', memberRoles: { 'cashier-1': 'editor' } })
    fakeDocs.set('hosts/host-1/settings/store', { tax: { mode: 'none' } })
    expect((await call({ action: 'status' })).body).toMatchObject({
      taxDecided: true,
      canDecideTax: true,
      // Sales tax is its own row: card readiness is unchanged by it.
      merchantReady: true,
      taxRefusal: null,
    })
    // Decided, but the register refuses it (AGL-2145): Needed, in the refusal's words.
    fakeDocs.set('hosts/host-1/settings/store', { tax: { mode: 'stripe' } })
    expect((await call({ action: 'status' })).body).toMatchObject({
      taxDecided: true,
      taxRefusal: expect.stringContaining('the register can’t calculate for an in-person sale'),
    })
  })

  it('says the store has a Stripe account while it is not ready yet, so the app asks Stripe (AGL-4061)', async () => {
    mockMerchantReady = false
    const result = await call({ action: 'status' })
    expect(result.body).toMatchObject({ merchantReady: false, merchantAccount: true })
    expect(stripeCalls).toHaveLength(0)
  })

  it('says there is no Stripe account to ask about before the owner starts payments setup', async () => {
    fakeDocs.set('profiles/owner-1', {})
    const result = await call({ action: 'status' })
    expect(result.body).toMatchObject({ merchantReady: false, merchantAccount: false })
  })
})

describe('location', () => {
  it('keys each address apart, so a corrected address is not refused as a reused key', () => {
    const first = posTerminalLocationKey('host-1', 'Corner Cafe', ADDRESS)
    expect(posTerminalLocationKey('host-1', 'Corner Cafe', { ...ADDRESS })).toBe(first)
    expect(posTerminalLocationKey('host-1', 'Corner Cafe', { ...ADDRESS, postalCode: '78702' })).not.toBe(first)
    expect(posTerminalLocationKey('host-2', 'Corner Cafe', ADDRESS)).not.toBe(first)
  })

  it('registers the Location once, from the store address, on the platform', async () => {
    fakeDocs.delete('hosts/host-1/terminal/config')
    const first = await call({ action: 'location', address: ADDRESS })
    expect(first).toEqual({ status: 200, body: { locationId: 'tml_new1' } })
    const created = stripeCalls.find((entry) => entry.path === 'terminal/locations')!
    expect(created.key).toMatch(/^pos-location:host-1:[0-9a-f]{16}$/)
    expect(created.params.get('address[country]')).toBe('US')
    expect(created.params.get('metadata[hostId]')).toBe('host-1')
    expect(created.params.get('display_name')).toBe('Corner Cafe')
    expect(fakeDocs.get('hosts/host-1/terminal/config')?.['stripeLocationId']).toBe('tml_new1')

    // Asked again: the same Location, and Stripe is not asked twice.
    const again = await call({ action: 'location', address: ADDRESS })
    expect(again.body).toEqual({ locationId: 'tml_new1' })
    expect(stripeCalls.filter((entry) => entry.path === 'terminal/locations')).toHaveLength(1)

    // And a token now mints against it.
    expect((await call({})).body.locationId).toBe('tml_new1')
  })

  it('refuses an incomplete address with words to show', async () => {
    fakeDocs.delete('hosts/host-1/terminal/config')
    const result = await call({ action: 'location', address: { line1: '1 Main St' } })
    expect(result.status).toBe(400)
    expect(result.body.error).toMatch(/street, city, postal code and country/)
    expect(stripeCalls).toHaveLength(0)
  })

  it('refuses an unknown action', async () => {
    expect((await call({ action: 'mint-anything' })).status).toBe(400)
  })
})

describe('readPosTerminalAddress', () => {
  it('bounds every field and uppercases the country', () => {
    expect(readPosTerminalAddress({ ...ADDRESS, line1: 'x'.repeat(500), line2: '' })).toEqual({
      line1: 'x'.repeat(200),
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'US',
    })
    expect(readPosTerminalAddress('nope')).toBeUndefined()
  })
})

describe('a store on its own Stripe account (direct charge, ToS v24 §10.2(a))', () => {
  beforeEach(() => {
    fakeDocs.set('profiles/owner-1', {
      stripeAccountId: 'acct_store',
      stripeChargesEnabled: true,
      stripeChargeModel: 'direct',
    })
  })

  it('never uses the platform’s Location: it is made again on the store’s account, at the same address, and the token is minted there', async () => {
    fakeDocs.set('hosts/host-1/terminal/config', {
      stripeLocationId: 'tml_ours',
      stripeConfigurationId: 'tmc_platform',
      stripeConfigurationAssigned: true,
      tippingKey: '15,20,25',
      offlineEnabled: true,
      offlineConfigurationId: 'tmc_platform',
    })
    const result = await call({})
    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ locationId: 'tml_new1', merchantAccountId: 'acct_store' })
    // The old Location's address is read where it was made: the platform.
    const read = stripeCalls.find((entry) => entry.method === 'GET')!
    expect(read).toMatchObject({ path: 'terminal/locations/tml_ours', account: null })
    const created = stripeCalls.find((entry) => entry.method === 'POST' && entry.path === 'terminal/locations')!
    expect(created.account).toBe('acct_store')
    expect(created.key).toMatch(/^pos-location:host-1:[0-9a-f]{16}:acct_store$/)
    expect(created.params.get('address[line1]')).toBe('1 Main St')
    expect(created.params.get('address[postal_code]')).toBe('78701')
    const tokens = stripeCalls.filter((entry) => entry.path === 'terminal/connection_tokens')
    expect(tokens.every((entry) => entry.account === 'acct_store')).toBe(true)
    expect(tokens.every((entry) => entry.params.get('location') === 'tml_new1')).toBe(true)
    const config = fakeDocs.get('hosts/host-1/terminal/config')!
    expect(config).toMatchObject({ stripeLocationId: 'tml_new1', stripeLocationAccount: 'acct_store' })
    expect(config['replacedLocation']).toMatchObject({ id: 'tml_ours', account: 'platform' })
    // The platform configuration's flags no longer describe these readers.
    for (const field of ['stripeConfigurationId', 'tippingKey', 'offlineEnabled', 'offlineConfigurationId']) {
      expect(config[field]).toBeUndefined()
    }
  })

  it('reuses a Location already on the store’s account, and mints on it', async () => {
    fakeDocs.set('hosts/host-1/terminal/config', { stripeLocationId: 'tml_store', stripeLocationAccount: 'acct_store' })
    const result = await call({})
    expect(result.body.locationId).toBe('tml_store')
    expect(stripeCalls).toEqual([
      expect.objectContaining({ path: 'terminal/connection_tokens', account: 'acct_store' }),
    ])
  })

  it('makes a first Location on the store’s account', async () => {
    fakeDocs.delete('hosts/host-1/terminal/config')
    const first = await call({ action: 'location', address: ADDRESS })
    expect(first.body).toEqual({ locationId: 'tml_new1' })
    const created = stripeCalls.find((entry) => entry.path === 'terminal/locations')!
    expect(created.account).toBe('acct_store')
    expect(fakeDocs.get('hosts/host-1/terminal/config')?.['stripeLocationAccount']).toBe('acct_store')
  })

  it('a Location on another account whose address cannot be read asks for one, never minting there', async () => {
    fakeDocs.set('hosts/host-1/terminal/config', { stripeLocationId: 'tml_gone' })
    const result = await call({})
    expect(result.status).toBe(409)
    expect(result.body.code).toBe('location-required')
    expect(stripeCalls.some((entry) => entry.path === 'terminal/connection_tokens')).toBe(false)
  })
})
