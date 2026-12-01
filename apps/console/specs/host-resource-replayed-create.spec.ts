/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it is
 * silently ignored, and this suite needs `Request`/`Response`.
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
 * AGL-4061 — the same create twice is one create, and it reads as saved.
 *
 * A product save from the console answered 409 "That id already exists" for a
 * product the route had just made: the id is fixed before the transaction,
 * and a transaction body that ran again found the document its own first
 * attempt wrote. The owner, told the save had failed, saved again and ended
 * with two products. A caller that sends its own id and repeats the request
 * met the same wall.
 */

const mockVerifyIdToken = jest.fn()
const mockLogHostActivity = jest.fn()

/** The documents the route wrote, by id. */
const stored = new Map<string, Record<string, unknown>>()
const behaviour: { retryAfterCommit: boolean; commitSaysExists: boolean } = {
  retryAfterCommit: false,
  commitSaysExists: false,
}

const snapshotOf = (data: Record<string, unknown> | undefined) => ({
  exists: data !== undefined,
  data: () => data,
  get: (field: string) => (data ?? {})[field],
})

function fakeProducts(): any {
  const api: any = {
    count: () => ({ kind: 'count' }),
    select: () => api,
    where: () => api,
    limit: () => api,
    doc: (id: string) => ({ id, kind: 'doc', get: async () => snapshotOf(stored.get(id)) }),
  }
  return api
}

const fakeHostRef = {
  get: async () => snapshotOf({ memberRoles: { 'uid-owner': 'admin', 'uid-other': 'admin' }, orgId: 'org-1' }),
  collection: () => fakeProducts(),
}

const alreadyExists = () => Object.assign(new Error('ALREADY_EXISTS'), { code: 6 })

const fakeFirestore = {
  collection: (name: string) => ({
    doc: () => (name === 'orgs' ? { get: async () => snapshotOf({ plan: 'pro' }) } : fakeHostRef),
  }),
  runTransaction: async (body: (transaction: any) => Promise<unknown>) => {
    // A body runs, its writes commit at the end; Firestore may run it again.
    for (let attempt = 0; ; attempt++) {
      const writes: Array<[string, Record<string, unknown>]> = []
      const tx = {
        get: async (ref: any) => {
          if (ref?.kind === 'doc') return snapshotOf(stored.get(ref.id))
          if (ref?.kind === 'count') return { data: () => ({ count: stored.size }) }
          return { docs: [...stored.values()].map((data) => snapshotOf(data)), empty: stored.size === 0, size: stored.size }
        },
        create: (ref: any, payload: Record<string, unknown>) => writes.push([ref.id, payload]),
        set: () => undefined,
      }
      const answer = await body(tx)
      for (const [id, payload] of writes) {
        if (stored.has(id)) throw alreadyExists()
        stored.set(id, payload)
      }
      if (writes.length && behaviour.commitSaysExists) throw alreadyExists()
      if (writes.length && behaviour.retryAfterCommit && attempt === 0) continue
      return answer
    }
  },
}

jest.mock('firebase-admin/firestore', () => ({
  __esModule: true,
  Timestamp: { now: () => ({ seconds: 0 }) },
  FieldValue: { delete: () => '__field_deleted__' },
}))

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      auth: () => ({ verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args) }),
      firestore: () => fakeFirestore,
    }),
  },
  getOrgForHost: async () => ({ orgId: 'org-1', org: { plan: 'pro' } }),
  logHostActivity: (...args: unknown[]) => mockLogHostActivity(...args),
  isImpersonationSession: () => false,
  emailUnverifiedResponse: () => Response.json({ error: 'Verify your email' }, { status: 403 }),
  getLockdownVerdict: async () => null,
  lockdownJsonResponse: (verdict: Record<string, unknown>) => Response.json({ error: 'locked', ...verdict }, { status: 423 }),
}))

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/plan-entitlements'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/stored-nodes'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/site-interactions'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/collection-kind'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/screen-route'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/organizations'),
  createResourceUid: () => 'minted-id',
  nameSearchKey: (value: string) => value.toLowerCase(),
  pluginRequestFromWeb: async (request: Request) => ({
    method: request.method,
    query: {},
    body: await request.json().catch(() => ({})),
    headers: { authorization: request.headers.get('authorization') ?? undefined },
  }),
}))

import { POST } from '../app/api/hosts/resources/route'

const createProduct = (id?: string) =>
  POST(
    new Request('https://app.aglyn.com/api/hosts/resources', {
      method: 'POST',
      headers: { authorization: 'Bearer tok' },
      body: JSON.stringify({
        hostId: 'host-1',
        resource: 'product',
        data: { name: 'Trail pass', status: 'active' },
        ...(id ? { id } : {}),
      }),
    }),
  )

const signedIn = (uid: string) =>
  mockVerifyIdToken.mockResolvedValue({ uid, email: `${uid}@example.test`, email_verified: true })

beforeEach(() => {
  stored.clear()
  behaviour.retryAfterCommit = false
  behaviour.commitSaysExists = false
  mockLogHostActivity.mockClear()
  signedIn('uid-owner')
})

describe('the same create twice is one create (AGL-4061)', () => {
  it('THE CONTROL — a create makes one product and logs it once', async () => {
    const response = await createProduct()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, id: 'minted-id' })
    expect(stored.size).toBe(1)
    expect(mockLogHostActivity).toHaveBeenCalledTimes(1)
  })

  it('a transaction that runs again after its own commit answers saved, not 409', async () => {
    behaviour.retryAfterCommit = true
    const response = await createProduct()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, id: 'minted-id' })
    expect(stored.size).toBe(1)
    expect(mockLogHostActivity).toHaveBeenCalledTimes(1)
  })

  it('a commit made but reported as refused still answers saved', async () => {
    behaviour.commitSaysExists = true
    const response = await createProduct()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, id: 'minted-id', replayed: true })
    expect(stored.size).toBe(1)
  })

  it('the same person sending the same create again reads as saved, writing nothing more', async () => {
    expect((await createProduct('client-id')).status).toBe(200)
    const again = await createProduct('client-id')
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ ok: true, id: 'client-id', replayed: true })
    expect(stored.size).toBe(1)
    expect(mockLogHostActivity).toHaveBeenCalledTimes(1)
  })

  it('someone else’s document at that id is still refused', async () => {
    expect((await createProduct('client-id')).status).toBe(200)
    signedIn('uid-other')
    const theirs = await createProduct('client-id')
    expect(theirs.status).toBe(409)
    expect(await theirs.json()).toEqual({ error: 'That id already exists' })
    expect(stored.size).toBe(1)
  })
})
