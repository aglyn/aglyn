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

import type {
  PluginApiRequest,
  PluginApiResponse,
} from '@aglyn/aglyn/server'
import type { PluginPersonRefundRequest } from '@aglyn/aglyn/plugin-manager/plugin-person-records'
import { resetPluginServicesForTests } from '@aglyn/aglyn/plugin-manager/plugin-services'
import { refundHandler } from './refund'
import { posOfflineCardOrderMoney } from './pos-offline-card-order'
import {
  reportedRefundLedger,
  standInPersonRecords,
} from '../testing/stand-in-person-records'

/**
 * Refund idempotency and the over-refund cap (AGL-1696).
 *
 * This path sends money OUT, so the boundary is mocked absolutely: `fetch` is
 * replaced for the whole file and every POST to /v1/refunds is counted.
 * Nothing here may reach api.stripe.com — localhost carries the LIVE secret
 * key, so a real call would refund real money from a real merchant account.
 * Same rule as `pos-order.spec.ts`.
 *
 * Firestore is an in-memory map keyed by document path, so the tests read the
 * `refundedCents` that actually LANDED rather than trusting the handler's
 * response, and count the Stripe refunds that were actually issued.
 *
 * `runTransaction` is serialized through a queue. Real Firestore gets the same
 * effect by aborting and retrying a transaction whose reads changed under it;
 * serializing reproduces the property the code depends on — that a read and
 * the write derived from it cannot interleave with another transaction — which
 * is exactly the property the pre-fix code did not have.
 */

// ---------------------------------------------------------------------------
// In-memory Firestore
// ---------------------------------------------------------------------------

const docs = new Map<string, Record<string, any>>()

function childPaths(path: string): string[] {
  const prefix = `${path}/`
  return [...docs.keys()].filter(
    (key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'),
  )
}

/**
 * `FieldValue.increment` as a sentinel the fake resolves on write (AGL-1754).
 * The contact's `refundedCents` is an increment, so a fake that stored the
 * sentinel object would let a double-count through unnoticed — the tests have
 * to read a NUMBER back.
 */
function resolveFieldValues(
  existing: Record<string, any> | undefined,
  value: Record<string, any>,
): Record<string, any> {
  const resolved: Record<string, any> = {}
  for (const [key, field] of Object.entries(value)) {
    if (field && typeof field === 'object' && '__increment' in field) {
      resolved[key] = Number(existing?.[key] ?? 0) + Number(field.__increment)
    } else if (field && typeof field === 'object' && '__arrayUnion' in field) {
      // ACCUMULATES, like the real thing. Every line-scoped path in
      // `refund.ts` writes through `arrayUnion` — the order timeline and the
      // per-line refund record — so a fake without it threw
      // `arrayUnion is not a function`, the handler answered its generic 500,
      // and the spy below swallowed the diagnostic. The suite could not
      // exercise a single line refund and said nothing about why.
      //
      // A fake that REPLACED the array would be worse than none: two admins
      // refunding different lines must not erase each other, and a replacing
      // double reports exactly that loss as green.
      const before = Array.isArray(existing?.[key]) ? existing[key] : []
      const added = (field.__arrayUnion as unknown[]).filter(
        (item) => !before.includes(item),
      )
      resolved[key] = [...before, ...added]
    } else {
      resolved[key] = field
    }
  }
  return resolved
}

function makeSnapshot(path: string) {
  const data = docs.get(path)
  return {
    id: path.split('/').pop() as string,
    exists: data !== undefined,
    data: () => data,
    get: (field: string) => data?.[field],
    ref: makeDocRef(path),
  }
}

function makeDocRef(path: string): any {
  return {
    id: path.split('/').pop() as string,
    path,
    get: async () => makeSnapshot(path),
    set: async (value: Record<string, any>, options?: { merge?: boolean }) => {
      const existing = docs.get(path)
      const resolved = resolveFieldValues(existing, value)
      // `set(…, { merge: true })` CONJURES an absent document — the property
      // the contact write must not rely on, and the counter write does.
      docs.set(
        path,
        options?.merge ? { ...(existing ?? {}), ...resolved } : resolved,
      )
    },
    /**
     * `update()` REJECTS an absent document with gRPC `NOT_FOUND` (code 5) —
     * the whole reason `updateExisting` exists (AGL-1763). A fake that let an
     * update conjure a document would report the phantom-contact case green.
     */
    update: async (value: Record<string, any>) => {
      const existing = docs.get(path)
      if (existing === undefined) {
        const error: any = new Error(`NOT_FOUND: no entity to update: ${path}`)
        error.code = 5
        throw error
      }
      docs.set(path, { ...existing, ...resolveFieldValues(existing, value) })
    },
    /**
     * The atomic claim. Firestore rejects a `create()` on an existing
     * document, and that rejection IS the dedupe primitive — the fake has to
     * reproduce it faithfully or the test proves nothing.
     */
    create: async (value: Record<string, any>) => {
      if (docs.has(path)) {
        const error: any = new Error(
          `ALREADY_EXISTS: entity already exists: ${path}`,
        )
        error.code = 6
        throw error
      }
      docs.set(path, value)
    },
    delete: async () => {
      docs.delete(path)
    },
    collection: (name: string) => makeCollectionRef(`${path}/${name}`),
  }
}

interface FakeFilter {
  field: string
  op: '==' | 'array-contains-any'
  value: any
}

function matchesFilter(data: Record<string, any>, filter: FakeFilter): boolean {
  const field = data[filter.field]
  if (filter.op === '==') return field === filter.value
  // `array-contains-any` matches NOTHING on a document that lacks the field
  // (AGL-1037) — the reason every contact carries `visibleTo`.
  if (!Array.isArray(field)) return false
  return (filter.value as any[]).some((token) => field.includes(token))
}

function makeQuery(path: string, filters: FakeFilter[], limit?: number): any {
  return {
    where: (field: string, op: any, value: any) =>
      makeQuery(path, [...filters, { field, op, value }], limit),
    limit: (count: number) => makeQuery(path, filters, count),
    get: async () => {
      const matched = childPaths(path).filter((child) =>
        filters.every((filter) => matchesFilter(docs.get(child) ?? {}, filter)),
      )
      const snapshots = (limit == null ? matched : matched.slice(0, limit)).map(
        makeSnapshot,
      )
      return { empty: snapshots.length === 0, docs: snapshots }
    },
  }
}

function makeCollectionRef(path: string): any {
  return {
    /** Root collections have no parent document; subcollections do. */
    get parent() {
      const parentPath = path.slice(0, path.lastIndexOf('/'))
      return parentPath ? makeDocRef(parentPath) : null
    },
    doc: (id: string) => makeDocRef(`${path}/${id}`),
    get: async () => ({ docs: childPaths(path).map(makeSnapshot) }),
    where: (field: string, op: any, value: any) =>
      makeQuery(path, [{ field, op, value }]),
    add: async (value: Record<string, any>) => {
      const id = `generated-${docs.size + 1}`
      docs.set(`${path}/${id}`, value)
      return makeDocRef(`${path}/${id}`)
    },
  }
}

/** One transaction body at a time — see the file header. */
let transactionQueue: Promise<unknown> = Promise.resolve()
let transactionCount = 0

const fakeFirestore = {
  collection: (name: string) => makeCollectionRef(name),
  runTransaction: <T,>(fn: (transaction: any) => Promise<T>): Promise<T> => {
    const run = transactionQueue.then(() => {
      transactionCount += 1
      return fn({
        get: (ref: any) => ref.get(),
        set: (ref: any, value: any, options?: any) => {
          void ref.set(value, options)
        },
        // The restock flag (AGL-1797) writes its record with `update()`, which
        // replaces a nested map wholesale where a merge would recurse into it.
        update: (ref: any, value: any) => {
          void ref.update(value)
        },
      })
    })
    // Keep the chain alive even when a body throws, or one rejection would
    // wedge every later transaction in the file.
    transactionQueue = run.catch(() => undefined)
    return run
  },
}

const mockVerifyIdToken = jest.fn(async () => ({ uid: 'admin-1' }))

/**
 * The org-scope half of the refund gate (AGL-2372).
 *
 * NOT `requireActual` — the real resolver reads the org roster through
 * `@aglyn/tenant-data-admin`, which this file replaces with a closed-world
 * double, so it would fail closed (AGL-506) and 403 every test in the suite
 * for a reason that has nothing to do with what they assert.
 *
 * Defaults to an ORG-WIDE admin — the owner the rest of this file has always
 * been about — so every existing case keeps measuring what it was written to
 * measure. The collaborator block below drives `orgWide` to false.
 */
const mockResolveOrgPermissions = jest.fn(async () => ({
  orgId: 'org-1',
  role: 'admin',
  permissions: {} as Record<string, boolean>,
  orgWide: true,
  hostRole: 'admin',
}))

jest.mock('@aglyn/tenant-runtime/org-permissions', () => ({
  resolveOrgPermissions: (...args: any[]) =>
    mockResolveOrgPermissions(...(args as [])),
}))

jest.mock('@aglyn/tenant-data-admin', () => ({
  /*
   * The real resolution's shape: an org that declared no pooling resolves
   * every site to a group of ONE. Faked rather than imported because this
   * file mocks the whole module — but faked to the NARROW answer, which is
   * the direction a wrong group may fail in.
   */
  consentGroupForSite: async (hostId: string) => ({
    hostId,
    groupId: hostId,
    name: null,
    hostIds: [hostId],
    declared: false,
  }),
  firebaseAdmin: {
    app: () => ({
      auth: () => ({
        verifyIdToken: (...args: any[]) => mockVerifyIdToken(...(args as [])),
      }),
      firestore: () => fakeFirestore,
    }),
    firestore: {
      FieldValue: {
        serverTimestamp: () => '<server-timestamp>',
        increment: (by: number) => ({ __increment: by }),
        arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
      },
    },
  },
  getOrgForHost: async () => ({ org: { id: 'org-1', slug: 'acme' } }),
}))

/*
 * The campaign revenue reversal IS mocked, and the distinction from
 * `updateExisting` above is what it is being asked to prove. Whether a
 * reversal lands correctly on the rollup is settled against a real double in
 * the crediting plugin's own spec (it is asked through the platform's
 * `plugin-conversion-credit` contract); what this file is the only place to
 * prove is that a refund REACHES it, with the amount this attempt moved
 * rather than the order total. Left unmocked it would reach the real
 * firebase-admin, which this suite has no app for.
 */
const reverseAttributedRevenue = jest.fn(async () => true)
jest.mock(
  '@aglyn/aglyn/plugin-manager/plugin-conversion-credit',
  () => ({
    __esModule: true,
    reverseOrderConversion: (...args: unknown[]) =>
      (reverseAttributedRevenue as any)(...args),
  }),
)

// ---------------------------------------------------------------------------
// Stripe boundary — counted, never reached
// ---------------------------------------------------------------------------

interface StripeRefundCall {
  amount: string | null
  paymentIntent: string | null
  idempotencyKey: string | null
}

const refundCalls: StripeRefundCall[] = []
/** Keyed by the Idempotency-Key Stripe was handed, mirroring Stripe's replay. */
const refundsByKey = new Map<string, any>()
let refundCounter = 0
/** Set by a test to make the next refund call fail or throw. */
let nextRefundOutcome: 'ok' | 'rejected' | 'disputed' | 'throws' = 'ok'

const fetchMock = jest.fn(async (url: any, init: any): Promise<any> => {
  const target = String(url)
  if (!target.includes('api.stripe.com')) {
    throw new Error(`Unexpected fetch to ${target}`)
  }
  if (!target.endsWith('/v1/refunds')) {
    throw new Error(`Unexpected Stripe endpoint ${target}`)
  }
  const params = new URLSearchParams(String(init?.body ?? ''))
  const idempotencyKey =
    (init?.headers?.['Idempotency-Key'] as string | undefined) ?? null
  refundCalls.push({
    amount: params.get('amount'),
    paymentIntent: params.get('payment_intent'),
    idempotencyKey,
  })
  const outcome = nextRefundOutcome
  nextRefundOutcome = 'ok'
  // A real network round trip parks the handler here. Awaiting a macrotask
  // reproduces that, which is what lets two concurrent refunds interleave.
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (outcome === 'throws') throw new Error('socket hang up')
  if (outcome === 'rejected') {
    return {
      ok: false,
      json: async () => ({ error: { message: 'charge already refunded' } }),
    }
  }
  // Stripe's refusal on a disputed charge (AGL-1809): HTTP 400, error code
  // `charge_disputed`, message verbatim from the error-code table.
  if (outcome === 'disputed') {
    return {
      ok: false,
      json: async () => ({
        error: {
          code: 'charge_disputed',
          message:
            "The charge you're attempting to refund has been charged back.",
        },
      }),
    }
  }
  // Stripe replays a prior refund for a repeated key rather than issuing a
  // second one. Reproduced so a test can tell "we never called twice" from
  // "we called twice and Stripe absorbed it" — the assertions count CALLS.
  if (idempotencyKey && refundsByKey.has(idempotencyKey)) {
    return { ok: true, json: async () => refundsByKey.get(idempotencyKey) }
  }
  const refund = { id: `re_${++refundCounter}`, status: 'succeeded' }
  if (idempotencyKey) refundsByKey.set(idempotencyKey, refund)
  return { ok: true, json: async () => refund }
})

// ---------------------------------------------------------------------------
// Request / response plumbing
// ---------------------------------------------------------------------------

function makeResponse() {
  const result = { status: 0, body: undefined as any }
  const res: PluginApiResponse = {
    status(code) {
      result.status = code
      return res
    },
    json(body) {
      result.body = body
    },
    send(body) {
      result.body = body
    },
    setHeader() {
      // unused
    },
    redirect() {
      // unused
    },
    end() {
      // unused
    },
  } as PluginApiResponse
  return { res, result }
}

function makeRequest(
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): PluginApiRequest {
  return {
    method: 'POST',
    query: {},
    body: { hostId: 'host-1', orderId: 'order-1', ...body },
    headers: { authorization: 'Bearer token', ...headers },
    cookies: {},
    socket: {},
  } as unknown as PluginApiRequest
}

async function post(
  body: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  const { res, result } = makeResponse()
  await refundHandler(makeRequest(body, headers), res)
  return result
}

/** What actually landed on the order, not what the handler said. */
function storedOrder() {
  return docs.get('hosts/host-1/orders/order-1') ?? {}
}

/**
 * What the refund REPORTED to the plugin that keeps people (AGL-1754,
 * AGL-3080), added up as the customer's ledger would be: the amount handed
 * back and the sales it closed, `undefined` for none. What a report does to
 * the customer's record is the CRM's, held by its `person-refund.spec.ts`.
 */
let refundReports: PluginPersonRefundRequest[] = []
function reportedLedger() {
  return reportedRefundLedger(refundReports)
}

let consoleError: jest.SpyInstance
let consoleWarn: jest.SpyInstance

/**
 * A SUITE THAT SILENCES ITS OWN DIAGNOSTICS.
 *
 * `console.error` is spied to a no-op so a deliberate Stripe refusal does not
 * spray a stack over the run. The cost of that was invisible until it bit:
 * `refund.ts` writes its line-scoped paths through `FieldValue.arrayUnion`,
 * the fake had none, the handler threw, answered its generic
 * `{ error: 'Refund failed' }` 500 — and the one line naming the cause went
 * into the spy and nowhere else. Every line-scoped test failed on a status
 * comparison with no hint of why.
 *
 * So silencing stays, and going UNNOTICED does not. Any `console.error` the
 * handler emits fails the test unless the test said it was expecting one, and
 * the failure quotes the message the spy ate.
 */
let allowedErrors: RegExp[] = []

/**
 * Declares that this test expects the handler to log an error, optionally
 * matching `pattern`. Call once per expected error.
 *
 * Deliberately opt-IN per test rather than a suite-wide allowlist: an error a
 * test did not ask for is the signal, and a shared list would quietly absorb
 * new ones.
 */
function expectServerError(pattern = /[\s\S]*/): void {
  allowedErrors.push(pattern)
}

/** How the spy recorded one call, for a legible failure. */
function describeErrorCall(call: unknown[]): string {
  return call
    .map((part) =>
      part instanceof Error
        ? `${part.message}\n${part.stack ?? ''}`
        : String(part),
    )
    .join(' ')
}

beforeAll(() => {
  ;(global as any).fetch = fetchMock
  process.env.STRIPE_SECRET_KEY = 'sk_test_not_a_real_key'
  consoleError = jest
    .spyOn(console, 'error')
    .mockImplementation(() => undefined)
  consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterAll(() => {
  consoleError.mockRestore()
  consoleWarn.mockRestore()
})

// See `allowedErrors`. An unexpected server error is a finding, not noise: the
// handler answers one opaque 500 for every internal failure, so this is the
// only place the cause can still be read.
afterEach(() => {
  const unexpected = consoleError.mock.calls
    .map(describeErrorCall)
    .filter((message) => {
      const index = allowedErrors.findIndex((pattern) => pattern.test(message))
      if (index === -1) return true
      // Consumed, so two expected errors need two declarations.
      allowedErrors.splice(index, 1)
      return false
    })
  if (unexpected.length) {
    throw new Error(
      `The handler logged ${unexpected.length} error(s) this test did not ` +
        `expect. Call expectServerError() if that is the point of the test, ` +
        `or fix the cause:\n\n${unexpected.join('\n---\n')}`,
    )
  }
})

beforeEach(() => {
  docs.clear()
  refundCalls.length = 0
  refundsByKey.clear()
  refundCounter = 0
  transactionCount = 0
  transactionQueue = Promise.resolve()
  nextRefundOutcome = 'ok'
  fetchMock.mockClear()
  mockVerifyIdToken.mockClear()
  mockVerifyIdToken.mockResolvedValue({ uid: 'admin-1' })
  mockResolveOrgPermissions.mockClear()
  mockResolveOrgPermissions.mockResolvedValue({
    orgId: 'org-1',
    role: 'admin',
    permissions: {},
    orgWide: true,
    hostRole: 'admin',
  } as any)
  consoleError.mockClear()
  consoleWarn.mockClear()
  allowedErrors = []

  docs.set('hosts/host-1', { memberRoles: { 'admin-1': 'admin' } })
  // The buyer's record is the record system's; this suite holds what the
  // refund reports to it (AGL-3080).
  refundReports = standInPersonRecords()
  docs.set('hosts/host-1/orders/order-1', {
    status: 'paid',
    channel: 'online',
    customerEmail: 'Buyer@Example.com',
    customerName: 'Dana Buyer',
    paymentIntentId: 'pi_live_1',
    lineItems: [
      { productId: 'product-1', name: 'Chair', quantity: 1, unitAmountCents: 5000 },
    ],
    totals: {
      itemsCents: 5000,
      shippingCents: 0,
      taxCents: 0,
      discountCents: 0,
      feeCents: 0,
      totalCents: 5000,
    },
  })
  // The product the sale decremented (AGL-1797). Stocked at 9, which is not
  // any other figure in this file, and the order line names no variant so the
  // handler's first-variant fallback is the path under test.
  docs.set('hosts/host-1/products/product-1', {
    name: 'Chair',
    type: 'physical',
    status: 'active',
    variants: [{ id: 'var-default', priceUsd: 50, inventory: 9 }],
  })
})

// ---------------------------------------------------------------------------

describe('a new site\'s sample order (AGL-4285)', () => {
  it('is refused before anything reaches Stripe', async () => {
    docs.set('hosts/host-1/orders/order-1', { ...docs.get('hosts/host-1/orders/order-1'), sample: true })

    const result = await post({}, { 'idempotency-key': 'attempt-sample' })

    expect(result.status).toBe(409)
    expect(refundCalls).toHaveLength(0)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(storedOrder().refundedCents).toBeUndefined()
  })
})

describe('refund idempotency and cap (AGL-1696)', () => {
  it('refunds an order once and records it', async () => {
    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({ refundedCents: 5000, fullyRefunded: true })
    expect(refundCalls).toHaveLength(1)
    expect(refundCalls[0].amount).toBe('5000')
    expect(refundCalls[0].paymentIntent).toBe('pi_live_1')
    expect(storedOrder().refundedCents).toBe(5000)
    expect(storedOrder().status).toBe('refunded')
  })

  /**
   * THE DEFECT, half one. The same attempt posted twice — a lost response, a
   * double-click, an admin hitting refresh. Before the fix the second call
   * re-read an unchanged `refundedCents` (written only AFTER the Stripe call,
   * outside any transaction) and sent a second full refund.
   */
  it('does not refund twice when one attempt is retried', async () => {
    const first = await post({}, { 'idempotency-key': 'attempt-a' })
    const second = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(first.status).toBe(200)
    // One refund left the merchant account, not two.
    expect(refundCalls).toHaveLength(1)
    expect(storedOrder().refundedCents).toBe(5000)
    // The retry gets the recorded answer rather than a fresh refund.
    expect(second.status).toBe(200)
    expect(second.body).toMatchObject({ refundedCents: 5000, fullyRefunded: true })
  })

  /**
   * The same retry against a PARTIAL refund, which is where the defect is
   * naked. A retried full refund happened to be caught by the status guard
   * once the order reached `refunded`; a partial leaves the order in `paid`,
   * so nothing at all stood between the retry and a second transfer. Measured
   * before the fix: two $10 refunds and `refundedCents` at 2000.
   */
  it('does not refund twice when a partial attempt is retried', async () => {
    const first = await post(
      { amountCents: 1000 },
      { 'idempotency-key': 'attempt-a' },
    )
    const second = await post(
      { amountCents: 1000 },
      { 'idempotency-key': 'attempt-a' },
    )

    expect(first.status).toBe(200)
    expect(refundCalls).toHaveLength(1)
    expect(storedOrder().refundedCents).toBe(1000)
    expect(second.status).toBe(200)
    expect(second.body).toMatchObject({ refundedCents: 1000, fullyRefunded: false })
  })

  /**
   * THE DEFECT, half two — and a DIFFERENT control. Two admins (or two tabs)
   * refunding the same order at once mint two distinct attempt keys, so the
   * idempotency key cannot help. Only a cap read and written inside the same
   * transaction stops the second one.
   */
  it('does not refund twice when two distinct attempts race', async () => {
    const first = post({}, { 'idempotency-key': 'attempt-a' })
    const second = post({}, { 'idempotency-key': 'attempt-b' })
    const [a, b] = await Promise.all([first, second])

    // Exactly one refund reached Stripe; the loser saw nothing left.
    expect(refundCalls).toHaveLength(1)
    expect(storedOrder().refundedCents).toBe(5000)
    const statuses = [a.status, b.status].sort()
    expect(statuses).toEqual([200, 400])
  })

  /**
   * The backstop for the window where our own claim landed but the process
   * died before recording the response: Stripe must recognise the retry.
   */
  it('hands Stripe an idempotency key derived from the attempt', async () => {
    await post({}, { 'idempotency-key': 'attempt-a' })
    expect(refundCalls).toHaveLength(1)
    expect(refundCalls[0].idempotencyKey).toBeTruthy()

    // Drop our claim and the reservation, as a crash between them would.
    for (const path of childPaths('apiIdempotency')) docs.delete(path)
    docs.set('hosts/host-1/orders/order-1', {
      ...storedOrder(),
      refundedCents: 0,
      status: 'paid',
    })

    await post({}, { 'idempotency-key': 'attempt-a' })
    expect(refundCalls).toHaveLength(2)
    // Same key, so Stripe replays its own refund instead of issuing a second.
    expect(refundCalls[1].idempotencyKey).toBe(refundCalls[0].idempotencyKey)
    expect(refundsByKey.size).toBe(1)
  })

  /**
   * The mirror of "the same coffee twice is a real second sale" in
   * `pos-order.spec.ts`. A key derived from the order id — or from the order
   * id plus the amount — would silently swallow a legitimate second partial
   * refund. Two $10 refunds on a $50 order are two real refunds.
   */
  it('lets a genuinely different partial refund through', async () => {
    const first = await post(
      { amountCents: 1000 },
      { 'idempotency-key': 'attempt-a' },
    )
    const second = await post(
      { amountCents: 1000 },
      { 'idempotency-key': 'attempt-b' },
    )

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(refundCalls).toHaveLength(2)
    expect(refundCalls[0].amount).toBe('1000')
    expect(refundCalls[1].amount).toBe('1000')
    expect(storedOrder().refundedCents).toBe(2000)
    // Partials do not close the order.
    expect(storedOrder().status).toBe('paid')
  })

  /** The cap's own job: several partials must not exceed what was captured. */
  it('caps the running total at the captured amount', async () => {
    await post({ amountCents: 4000 }, { 'idempotency-key': 'attempt-a' })
    const second = await post(
      { amountCents: 4000 },
      { 'idempotency-key': 'attempt-b' },
    )

    expect(second.status).toBe(200)
    // Clamped to what was left, not the requested 4000.
    expect(refundCalls[1].amount).toBe('1000')
    expect(storedOrder().refundedCents).toBe(5000)
    expect(storedOrder().status).toBe('refunded')

    // Now fully refunded, so the status guard turns a third attempt away
    // before the cap is even consulted. Either way, no third Stripe call.
    const third = await post(
      { amountCents: 500 },
      { 'idempotency-key': 'attempt-c' },
    )
    expect(third.status).toBe(409)
    expect(refundCalls).toHaveLength(2)
  })

  /**
   * A refund Stripe explicitly rejected did not happen, so the reservation
   * must come back and the key must not be burned — otherwise one bad moment
   * locks the order out of ever being refunded.
   */
  it('rolls back and releases when Stripe rejects the refund', async () => {
    // The handler logs the refusal it is about to answer 500/409 for; this is
    // the point of the test, so the unexpected-error guard is told to expect it.
    expectServerError()
    nextRefundOutcome = 'rejected'
    const failed = await post({}, { 'idempotency-key': 'attempt-a' })
    expect(failed.status).toBe(502)
    expect(storedOrder().refundedCents ?? 0).toBe(0)
    expect(storedOrder().status).toBe('paid')

    const retry = await post({}, { 'idempotency-key': 'attempt-a' })
    expect(retry.status).toBe(200)
    expect(storedOrder().refundedCents).toBe(5000)
  })

  /**
   * The deliberate divergence from `pos-order.ts`, which releases its claim in
   * the catch-all. When the refund call THROWS we do not know whether Stripe
   * moved the money, and the two failure directions are not symmetric: a
   * stranded key costs a support ticket, a released one costs a second refund.
   * So refunds fail CLOSED — the retry is refused rather than re-sent.
   */
  it('fails closed when the refund call throws', async () => {
    // The handler logs the refusal it is about to answer 500/409 for; this is
    // the point of the test, so the unexpected-error guard is told to expect it.
    expectServerError()
    nextRefundOutcome = 'throws'
    const thrown = await post({}, { 'idempotency-key': 'attempt-a' })
    expect(thrown.status).toBe(500)

    const retry = await post({}, { 'idempotency-key': 'attempt-a' })
    expect(retry.status).toBe(409)
    // Still exactly one refund attempt against Stripe.
    expect(refundCalls).toHaveLength(1)
  })

  /**
   * Backwards compatibility: an older cached console bundle sends no key. It
   * must still refund — and the transactional cap, which is a separate
   * control, must still hold without one.
   */
  it('still refunds without a key, and the cap still holds', async () => {
    const first = await post({ amountCents: 4000 })
    const second = await post({ amountCents: 4000 })

    expect(first.status).toBe(200)
    expect(second.status).toBe(200)
    expect(storedOrder().refundedCents).toBe(5000)
    expect(childPaths('apiIdempotency')).toHaveLength(0)
  })

  /** The cap must be read inside a transaction, not before one. */
  it('reads and writes the cap inside a transaction', async () => {
    await post({}, { 'idempotency-key': 'attempt-a' })
    expect(transactionCount).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------

/**
 * The customer's side of a refund (AGL-1754).
 *
 * `refund.ts` moved the money, transitioned the order and appended a timeline
 * event, and never touched the buyer, so a customer who bought $500 and
 * returned all of it read identically to one who kept it. It now REPORTS the
 * reversal to the plugin that keeps people (`plugin-person-records`,
 * AGL-3080): once, with what this attempt handed back and whether it closed
 * the sale. What the report makes of the customer's record — the gross left
 * alone and the refund recorded beside it, the timeline line, the refusal to
 * conjure a contact — is the CRM's, held by its `person-refund.spec.ts`.
 */
describe('refund and lifetime value (AGL-1754)', () => {
  /**
   * THE DEFECT. Before the fix the customer was untouched by a refund. The
   * refund now reports what it handed back to the plugin that keeps people,
   * with the order it went back on and the buyer as the order recorded them.
   */
  it('reports a full refund against the buyer, once', async () => {
    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(refundReports).toEqual([
      {
        hostId: 'host-1',
        refId: 'order-1',
        // Raw, as the order typed it: keying the address is the owner's.
        email: 'Buyer@Example.com',
        amountCents: 5000,
        closedTheSale: true,
      },
    ])
  })

  /** A partial refunds what was refunded, never the order total. */
  it('reports only the refunded part of a partial, which closes nothing', async () => {
    const result = await post(
      { amountCents: 1500 },
      { 'idempotency-key': 'attempt-a' },
    )

    expect(result.status).toBe(200)
    expect(reportedLedger()).toEqual({ refundedCents: 1500, refundedOrdersCount: undefined })
    expect(storedOrder().status).toBe('paid')
  })

  /** Several partials accumulate, and close the order exactly once. */
  it('sums partials and reports the closed order once', async () => {
    await post({ amountCents: 1500 }, { 'idempotency-key': 'attempt-a' })
    await post({ amountCents: 3500 }, { 'idempotency-key': 'attempt-b' })

    expect(reportedLedger()).toEqual({ refundedCents: 5000, refundedOrdersCount: 1 })
    expect(storedOrder().status).toBe('refunded')
  })

  /**
   * The subtlety `closedTheSale` exists for. Two partials that between them
   * close an order both reserve before either settles, so BOTH re-read a
   * completed `refundedCents` and both compute `fullyRefunded`. Writing
   * `status: 'refunded'` twice is harmless; counting a reversed order twice is
   * not. Keyed on the status transition rather than the total, this reports
   * one.
   */
  it('reports one reversed order when two partials close it at once', async () => {
    const first = post(
      { amountCents: 4000 },
      { 'idempotency-key': 'attempt-a' },
    )
    const second = post(
      { amountCents: 1000 },
      { 'idempotency-key': 'attempt-b' },
    )
    await Promise.all([first, second])

    expect(storedOrder().refundedCents).toBe(5000)
    expect(reportedLedger()).toEqual({ refundedCents: 5000, refundedOrdersCount: 1 })
  })

  /**
   * A retried attempt replays the recorded response without re-refunding, so
   * it must not report the customer a second time either: the owner's figure
   * is an increment, which is exactly the shape a replay inflates.
   */
  it('does not report a retried attempt twice', async () => {
    await post({}, { 'idempotency-key': 'attempt-a' })
    await post({}, { 'idempotency-key': 'attempt-a' })

    expect(refundCalls).toHaveLength(1)
    expect(refundReports).toHaveLength(1)
  })

  /** An order that never identified its buyer: refunded, recorded, reported as such. */
  it('reports a refund on an order with no customer email', async () => {
    docs.set('hosts/host-1/orders/order-1', {
      ...storedOrder(),
      customerEmail: null,
    })

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(storedOrder().refundedCents).toBe(5000)
    // The owner counts it as a refund that reached nobody.
    expect(refundReports.map((refund) => refund.email)).toEqual([null])
  })

  /**
   * Placement: the report sits past the settle transaction, so a refund
   * Stripe REJECTED — where no money moved and the reservation was handed back
   * — reports nothing.
   */
  it('reports nothing when Stripe rejects the refund', async () => {
    // The handler logs the refusal it is about to answer 500/409 for; this is
    // the point of the test, so the unexpected-error guard is told to expect it.
    expectServerError()
    nextRefundOutcome = 'rejected'

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(502)
    expect(refundReports).toHaveLength(0)
  })

  /** Nothing left to refund is not a refund. */
  it('reports nothing when there is nothing left to refund', async () => {
    await post({}, { 'idempotency-key': 'attempt-a' })
    const second = await post(
      { amountCents: 500 },
      { 'idempotency-key': 'attempt-b' },
    )

    expect(second.status).toBe(409)
    // Exactly the one refund, not a second helping of nothing.
    expect(reportedLedger()).toEqual({ refundedCents: 5000, refundedOrdersCount: 1 })
  })

  /**
   * A workspace no plugin keeps people for: the refund goes through and the
   * seam answers nothing, which costs the merchant nothing.
   */
  it('refunds as ever where no plugin keeps people', async () => {
    resetPluginServicesForTests()

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(storedOrder().refundedCents).toBe(5000)
    expect(refundReports).toHaveLength(0)
  })
})

/**
 * The shelf's side of the ledger (AGL-1797). `refund.ts` moved the money,
 * transitioned the order and appended the timeline, and touched no inventory —
 * so an order refunded in full left the merchant's stock count permanently one
 * lower than their shelf.
 *
 * These are WIRING cases: the writer's own behaviour is pinned in
 * `restock-flag.spec.ts`, and what is measured here is that the door actually
 * calls it, on the paths that moved money and on none of the paths that did
 * not. The flag swallows its own failures, so every assertion is paired with
 * `expectNothingFlagFailed` — otherwise a case could pass because the writer
 * threw on its first line and was never heard from again.
 */
describe('refund and the shelf (AGL-1797)', () => {
  function expectNothingFlagFailed() {
    expect(consoleError).not.toHaveBeenCalledWith(
      'flagOrderRestock failed',
      expect.anything(),
    )
  }

  it('flags the stock a full refund left off the shelf', async () => {
    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expectNothingFlagFailed()
    expect(storedOrder().restockCheck).toMatchObject({
      kind: 'refund',
      units: 1,
      fullyReversed: true,
      lines: [
        { productId: 'product-1', variantId: 'var-default', quantity: 1 },
      ],
    })
    // FLAGGED, NOT RELEASED — the whole decision. The goods may never have come
    // back, so the count is exactly where the refund found it and the merchant
    // is the one who answers.
    expect(
      docs.get('hosts/host-1/products/product-1').variants[0].inventory,
    ).toBe(9)
    // And no adjustment row: that ledger records stock that MOVED, and none did.
    expect(
      [...docs.keys()].filter((path) =>
        path.startsWith('hosts/host-1/inventoryAdjustments'),
      ),
    ).toHaveLength(0)
  })

  it('marks a partial refund as an upper bound, since it names no line', async () => {
    // A refund is requested as an AMOUNT and records no line selection, so
    // "$15 of a $50 order" cannot say which of the goods came back.
    const result = await post(
      { amountCents: 1500 },
      { 'idempotency-key': 'attempt-a' },
    )

    expect(result.status).toBe(200)
    expectNothingFlagFailed()
    expect(storedOrder().restockCheck).toMatchObject({
      units: 1,
      fullyReversed: false,
    })
  })

  it('flags nothing when Stripe rejected the refund', async () => {
    // The handler logs the refusal it is about to answer 500/409 for; this is
    // the point of the test, so the unexpected-error guard is told to expect it.
    expectServerError()
    nextRefundOutcome = 'rejected'

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(502)
    expect(storedOrder().restockCheck).toBeUndefined()
  })

  it('flags nothing when there is nothing left to refund', async () => {
    await post({}, { 'idempotency-key': 'attempt-a' })
    const flaggedAtMs = storedOrder().restockCheck.flaggedAtMs
    const second = await post(
      { amountCents: 500 },
      { 'idempotency-key': 'attempt-b' },
    )

    expect(second.status).toBe(409)
    // The first flag stands, untouched — not re-flagged by a refund of nothing.
    expect(storedOrder().restockCheck.flaggedAtMs).toBe(flaggedAtMs)
  })

  it('says nothing at all when the merchant tracks no stock', async () => {
    docs.set('hosts/host-1/products/product-1', {
      name: 'Chair',
      type: 'physical',
      status: 'active',
      variants: [{ id: 'var-default', priceUsd: 50, inventory: null }],
    })

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expectNothingFlagFailed()
    // No prompt a merchant could not act on: nothing was ever decremented.
    expect(storedOrder().restockCheck).toBeUndefined()
    expect(
      (storedOrder().timeline ?? []).some(
        (event: any) => event.event === 'restock-check',
      ),
    ).toBe(false)
  })

  it('does not disturb the refund the flag rides behind', async () => {
    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    // The money, the status and the customer's report are all exactly as
    // AGL-1696 and AGL-1754 left them: this writer is additive or it is wrong.
    expect(result.body).toMatchObject({
      refundedCents: 5000,
      fullyRefunded: true,
    })
    expect(refundCalls).toHaveLength(1)
    expect(storedOrder().status).toBe('refunded')
    expect(reportedLedger().refundedCents).toBe(5000)
  })
})

// ---------------------------------------------------------------------------

/**
 * A refund alongside an open dispute (AGL-1809).
 *
 * Refunding a charge in Stripe does NOT withdraw the shopper's dispute. Once a
 * chargeback is formally open the bank has already pulled the disputed funds,
 * so a refund that also went through would pay the shopper twice — and Stripe
 * itself refuses the call with `charge_disputed`. Before the fix `refund.ts`
 * mentioned disputes nowhere: `canTransitionOrder('paid', 'refunded')` is
 * true, and an order with an open dispute is exactly a `paid` order, so the
 * console's "Chargeback open" badge (AGL-1796) sat beside a live Refund
 * button with nothing between them.
 *
 * The dispute records here mirror the two shapes `billing-webhook.ts` writes
 * (pinned in `billing-webhook-dispute.spec.ts`): `created` writes
 * `{id, status, reason?, amountCents, openedAtMs, evidenceDueByMs?}`, and
 * `closed` overwrites `status` and adds `outcome`/`closedAtMs`/
 * `reversedCents`. Note every settled record still carries `evidenceDueByMs`
 * — Stripe sends the deadline on the `closed` event too — which is why the
 * fixtures keep it and why open-ness is `orderHasOpenDispute`, never a
 * deadline test.
 */
/**
 * THE MONEY'S WAY OUT OF A CANCELLATION (AGL-2149).
 *
 * `cancel-order.ts` accepts a **paid** order and moves NO money: it flips the
 * status, puts the stock back and returns. This handler gates on
 * `canTransitionOrder(order.status, 'refunded')`, and `cancelled` used to list
 * no successor at all — so an admin who reached for Cancel instead of Refund,
 * two buttons that sit beside each other in the order dialog, had permanently
 * locked the shopper's money out of every refund route the product has. The
 * shopper's only recourse was a chargeback, which costs the merchant the goods,
 * the money AND the dispute fee.
 *
 * These drive the WHOLE handler rather than `canTransitionOrder` alone (which
 * `commerce-orders.spec.ts` pins directly), because the transition edge is only
 * the first of several gates the money has to pass: the claim, the dispute
 * check, the cap read inside the transaction, the Stripe call and the contact
 * write all sit behind it, and an edge that opened without the rest following
 * would be a fix that reports success and moves nothing.
 */
describe('refunding a cancelled order (AGL-2149)', () => {
  function cancelOrderInPlace() {
    docs.set('hosts/host-1/orders/order-1', {
      ...storedOrder(),
      status: 'cancelled',
      timeline: [
        { atMs: 1, event: 'paid' },
        { atMs: 2, event: 'cancelled', detail: '1 unit returned to stock' },
      ],
    })
  }

  it('refunds a paid order an admin cancelled', async () => {
    cancelOrderInPlace()

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      refundedCents: 5000,
      fullyRefunded: true,
    })
    // The money really left, through the same Stripe call every other refund
    // uses — not a status flip that only looks like one.
    expect(refundCalls).toHaveLength(1)
    expect(refundCalls[0].amount).toBe('5000')
    expect(refundCalls[0].paymentIntent).toBe('pi_live_1')
    expect(storedOrder().refundedCents).toBe(5000)
    expect(storedOrder().status).toBe('refunded')
  })

  /** A partial works too, and leaves the order where the merchant put it. */
  it('takes a partial refund off a cancelled order without closing it', async () => {
    cancelOrderInPlace()

    const result = await post(
      { amountCents: 1500 },
      { 'idempotency-key': 'attempt-a' },
    )

    expect(result.status).toBe(200)
    expect(result.body).toMatchObject({
      refundedCents: 1500,
      fullyRefunded: false,
    })
    expect(storedOrder().status).toBe('cancelled')
    expect(storedOrder().refundedCents).toBe(1500)
  })

  /**
   * And the cancellation's OWN restock is not re-asked. `cancel-order.ts` has
   * already put these units back and written the `cancellation` ledger rows, so
   * a fresh "1 unit may need restocking" prompt would invite the merchant to
   * restock the same unit a second time — the double-count `flagOrderRestock`
   * exists to avoid. Unreachable before this change, because the refund itself
   * was refused.
   */
  it('does not ask the merchant to restock what the cancellation already returned', async () => {
    cancelOrderInPlace()

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(storedOrder().restockCheck).toBeUndefined()
    expect(
      consoleError.mock.calls.filter(
        (call) => call[0] === 'flagOrderRestock failed',
      ),
    ).toHaveLength(0)
    // The count is untouched, and no second ledger row was written.
    expect(
      docs.get('hosts/host-1/products/product-1').variants[0].inventory,
    ).toBe(9)
    expect(
      [...docs.keys()].filter((path) =>
        path.startsWith('hosts/host-1/inventoryAdjustments'),
      ),
    ).toHaveLength(0)
  })

  /**
   * The negative control for the edge: `refunded` is still terminal, so the
   * widened table did not simply stop refusing. Without this, a fix that
   * emptied `ORDER_TRANSITIONS` entirely would pass the three tests above.
   */
  it('still refuses an order that is already refunded', async () => {
    docs.set('hosts/host-1/orders/order-1', {
      ...storedOrder(),
      status: 'refunded',
      refundedCents: 5000,
    })

    const result = await post({}, { 'idempotency-key': 'attempt-b' })

    expect(result.status).toBe(409)
    expect(result.body).toEqual({
      error: 'Orders in "refunded" cannot refund',
    })
    expect(refundCalls).toHaveLength(0)
  })
})

describe('refund and an open dispute (AGL-1809)', () => {
  const openDispute = {
    id: 'dp_1TESTblock',
    status: 'needs_response',
    reason: 'product_not_received',
    amountCents: 5000,
    openedAtMs: Date.UTC(2026, 7, 10),
    evidenceDueByMs: Date.UTC(2026, 7, 24),
  }

  function orderWithDispute(dispute: Record<string, unknown>) {
    docs.set('hosts/host-1/orders/order-1', {
      ...storedOrder(),
      dispute,
    })
  }

  /**
   * THE DEFECT. A formally open dispute must refuse BEFORE anything is
   * written: no Stripe call, no reservation, no claim, no contact write. A
   * refusal that had already reserved or claimed would violate AGL-1754's
   * contract by stranding state for money that never moved.
   */
  it('refuses to refund while a chargeback is formally open', async () => {
    orderWithDispute(openDispute)

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(409)
    expect(String(result.body?.error)).toContain('chargeback is open')
    // Nothing moved and nothing was written anywhere.
    expect(refundCalls).toHaveLength(0)
    expect(storedOrder().refundedCents ?? 0).toBe(0)
    expect(storedOrder().status).toBe('paid')
    expect(childPaths('apiIdempotency')).toHaveLength(0)
    expect(reportedLedger().refundedCents).toBeUndefined()
    expect(storedOrder().restockCheck).toBeUndefined()
  })

  it('refuses while the dispute is under review too', async () => {
    orderWithDispute({ ...openDispute, status: 'under_review' })

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(409)
    expect(refundCalls).toHaveLength(0)
  })

  /**
   * The refusal must not strand the attempt: once the dispute settles in the
   * merchant's favour, the SAME key refunds normally — proof the 409 burned
   * no claim.
   */
  it('lets the same attempt through once the dispute is won', async () => {
    orderWithDispute(openDispute)
    const refused = await post({}, { 'idempotency-key': 'attempt-a' })
    expect(refused.status).toBe(409)

    orderWithDispute({
      ...openDispute,
      status: 'won',
      outcome: 'won',
      closedAtMs: Date.UTC(2026, 7, 20),
      reversedCents: 0,
    })
    const retry = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(retry.status).toBe(200)
    expect(refundCalls).toHaveLength(1)
    expect(storedOrder().refundedCents).toBe(5000)
    expect(storedOrder().status).toBe('refunded')
  })

  /**
   * An INQUIRY is the deliberate exception. No funds have moved in that
   * phase, Stripe permits the refund, and its docs name a full refund as the
   * way to resolve an inquiry before it escalates to an unwinnable
   * chargeback — a guard that blocked these would forbid the recommended
   * exit while the window is days long.
   */
  it('permits a refund during an open inquiry', async () => {
    orderWithDispute({ ...openDispute, status: 'warning_needs_response' })

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(refundCalls).toHaveLength(1)
    expect(storedOrder().refundedCents).toBe(5000)
    expect(storedOrder().status).toBe('refunded')
    expect(reportedLedger().refundedCents).toBe(5000)
  })

  it('permits a refund while inquiry evidence is under review', async () => {
    orderWithDispute({ ...openDispute, status: 'warning_under_review' })

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(refundCalls).toHaveLength(1)
  })

  /** A closed inquiry is over; the charge is an ordinary refundable charge. */
  it('permits a refund after an inquiry closes without escalating', async () => {
    orderWithDispute({
      ...openDispute,
      status: 'warning_closed',
      outcome: 'warning_closed',
      closedAtMs: Date.UTC(2026, 7, 20),
      reversedCents: 0,
    })

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(refundCalls).toHaveLength(1)
  })

  /** On the question of paying twice, an unknown open status fails closed. */
  it('fails closed on an open dispute in an unrecognised status', async () => {
    orderWithDispute({ ...openDispute, status: 'prearbitration' })

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(409)
    expect(refundCalls).toHaveLength(0)
  })

  /**
   * Ordering: the replay short-circuit still answers FIRST. A partial that
   * settled before the dispute opened must replay its recorded 200 when
   * retried — answering "a chargeback is open" about money that moved before
   * the dispute existed would send the admin to reconcile a refund that is
   * fine. Same reasoning the file header gives for the status guard.
   */
  it('replays a refund that settled before the dispute opened', async () => {
    const first = await post(
      { amountCents: 1500 },
      { 'idempotency-key': 'attempt-a' },
    )
    expect(first.status).toBe(200)
    orderWithDispute(openDispute)

    const retry = await post(
      { amountCents: 1500 },
      { 'idempotency-key': 'attempt-a' },
    )

    expect(retry.status).toBe(200)
    expect(retry.body).toMatchObject({ refundedCents: 1500 })
    expect(refundCalls).toHaveLength(1)
    // A genuinely NEW attempt is refused — only the settled one replays.
    const fresh = await post(
      { amountCents: 1000 },
      { 'idempotency-key': 'attempt-b' },
    )
    expect(fresh.status).toBe(409)
    expect(refundCalls).toHaveLength(1)
  })

  /**
   * The backstop for the guard's blind spot: Stripe knows about a dispute our
   * order document does not (webhook lag, or an order disputed before
   * `charge.dispute.*` was subscribed at all). Stripe answers HTTP 400 with
   * `charge_disputed`, and the admin must be told a dispute refused the
   * refund — not handed a 502 reading "has been charged back" with no
   * connection to the button they pressed. Money-wise it is the ordinary
   * rejected path: Stripe said no, so the reservation comes back and the key
   * is not burned.
   */
  it('reports Stripe refusing a disputed charge as the dispute, accurately', async () => {
    // The handler logs the refusal it is about to answer 500/409 for; this is
    // the point of the test, so the unexpected-error guard is told to expect it.
    expectServerError()
    nextRefundOutcome = 'disputed'

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(409)
    expect(String(result.body?.error)).toContain('disputed')
    // Stripe was asked once and said no; the rollback and release ran.
    expect(refundCalls).toHaveLength(1)
    expect(storedOrder().refundedCents ?? 0).toBe(0)
    expect(storedOrder().status).toBe('paid')
    expect(reportedLedger().refundedCents).toBeUndefined()

    // The key was not burned: the dispute settles at Stripe's end, and the
    // same attempt refunds.
    const retry = await post({}, { 'idempotency-key': 'attempt-a' })
    expect(retry.status).toBe(200)
    expect(storedOrder().refundedCents).toBe(5000)
  })
})

// ---------------------------------------------------------------------------
// Who may refund (AGL-2372)
// ---------------------------------------------------------------------------

/**
 * A refund is money leaving the business, and until AGL-2372 the only thing
 * standing in front of it was `memberRoles[uid] === 'admin'`.
 *
 * That string does not mean what it reads like. `memberRoles` is a per-host
 * projection of `hostAccess`, and `/api/hosts/members` will grant a SITE
 * COLLABORATOR `admin` on one site — `hostAccess: { 'host-1': 'admin' }` with
 * `allHosts: false`. `hostRoleFor` returns it and `projectHostMemberRoles`
 * writes it, so at that gate a contractor invited to run one microsite was
 * BYTE-IDENTICAL to the owner of the business.
 *
 * The fixture below is built so `memberRoles['contractor-1'] === 'admin'` is
 * TRUE — the first assertion in each test says so out loud — and the principal
 * is still refused. A fix that only re-spelled the role check passes nothing
 * here.
 */
describe('who may refund (AGL-2372)', () => {
  /** Signs the caller in as a site collaborator holding host `admin`. */
  function asSiteCollaborator() {
    mockVerifyIdToken.mockResolvedValue({ uid: 'contractor-1' })
    docs.set('hosts/host-1', {
      // The projection an accepted `/api/hosts/members` grant produces. This
      // is the whole point: it is the same value an owner's projection holds.
      memberRoles: { 'admin-1': 'admin', 'contractor-1': 'admin' },
    })
    mockResolveOrgPermissions.mockResolvedValue({
      orgId: 'org-1',
      role: 'editor',
      permissions: {},
      // `isOrgWideMember` is false for a scoped collaborator (AGL-1026) —
      // this is the discriminator, and the only one there is.
      orgWide: false,
      hostRole: 'admin',
    } as any)
  }

  it('refuses a SITE COLLABORATOR whose memberRoles reads exactly "admin"', async () => {
    asSiteCollaborator()

    // The pre-fix gate, spelled out, so this test fails loudly if the fixture
    // ever stops reproducing the hole it exists to cover.
    expect(docs.get('hosts/host-1')?.memberRoles['contractor-1']).toBe('admin')

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(403)
    // No money moved and nothing was written — a 403 that still called Stripe
    // would be a refusal reported after the fact.
    expect(refundCalls).toHaveLength(0)
    expect(storedOrder().refundedCents ?? 0).toBe(0)
    expect(storedOrder().status).toBe('paid')
    expect(reportedLedger().refundedCents).toBeUndefined()
  })

  it('resolves the scope against THIS host, not the org in the abstract', async () => {
    asSiteCollaborator()

    await post({}, { 'idempotency-key': 'attempt-a' })

    // A collaborator may be an admin of host-1 and a stranger to host-2; the
    // question is only ever answerable with the host in hand.
    expect(mockResolveOrgPermissions).toHaveBeenCalledWith('contractor-1', {
      hostId: 'host-1',
    })
  })

  it('refuses when the membership does not resolve at all', async () => {
    // `denied()` — no membership, or a lookup that failed closed (AGL-506).
    // `strictNullChecks` is OFF repo-wide, so "absent" must be refused by the
    // gate's own shape rather than by a type. Host role still reads `admin`.
    mockVerifyIdToken.mockResolvedValue({ uid: 'contractor-1' })
    docs.set('hosts/host-1', { memberRoles: { 'contractor-1': 'admin' } })
    mockResolveOrgPermissions.mockResolvedValue({
      orgId: 'org-1',
      role: null,
      permissions: {},
      orgWide: false,
      hostRole: null,
    } as any)

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(403)
    expect(refundCalls).toHaveLength(0)
    expect(storedOrder().refundedCents ?? 0).toBe(0)
  })

  it('refuses an org-wide member who is only an EDITOR on this host', async () => {
    // Both halves are load-bearing. An org-wide member scoped down to editor
    // on this site passes `orgWide` and must still be refused, so the fix
    // cannot be "replace the role check with the scope check".
    mockVerifyIdToken.mockResolvedValue({ uid: 'sitelead-1' })
    docs.set('hosts/host-1', { memberRoles: { 'sitelead-1': 'admin' } })
    mockResolveOrgPermissions.mockResolvedValue({
      orgId: 'org-1',
      role: 'editor',
      permissions: {},
      orgWide: true,
      hostRole: 'editor',
    } as any)

    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(403)
    expect(refundCalls).toHaveLength(0)
    expect(storedOrder().refundedCents ?? 0).toBe(0)
  })

  it('admits register staff only while they hold the refunds key (AGL-4047)', async () => {
    // An editor who works the register reaches the register's own refund
    // rules — here refused as an online order — while the refunds key holds.
    mockVerifyIdToken.mockResolvedValue({ uid: 'cashier-1' })
    docs.set('hosts/host-1', { memberRoles: { 'cashier-1': 'editor' } })
    const cashier = (permissions: Record<string, boolean>) =>
      mockResolveOrgPermissions.mockResolvedValue({
        orgId: 'org-1',
        role: 'editor',
        permissions,
        orgWide: true,
        hostRole: 'editor',
      } as any)
    cashier({ managePos: true })
    const reached = await post({}, { 'idempotency-key': 'attempt-a' })
    expect(reached.status).toBe(403)
    expect(reached.body.error).toBe('Your role does not include "Refund orders" — ask an organization admin')
    // Refused the refunds key, they are not register staff at all.
    cashier({ managePos: true, posRefund: false })
    const refused = await post({}, { 'idempotency-key': 'attempt-b' })
    expect(refused.status).toBe(403)
    expect(refused.body.error).toBe('Your role does not include "Refund orders" — ask an organization admin')
    expect(refundCalls).toHaveLength(0)
  })

  it('reaches the register’s refund rules for a site viewer granted the register, by permission alone (AGL-4047)', async () => {
    mockVerifyIdToken.mockResolvedValue({ uid: 'cashier-1' })
    docs.set('hosts/host-1', { memberRoles: { 'cashier-1': 'viewer' } })
    mockResolveOrgPermissions.mockResolvedValue({
      orgId: 'org-1',
      role: 'viewer',
      permissions: { managePos: true },
      orgWide: true,
      hostRole: 'viewer',
    } as any)
    const reached = await post({}, { 'idempotency-key': 'attempt-a' })
    expect(reached.status).toBe(403)
    expect(reached.body.error).toBe('Your role does not include "Refund orders" — ask an organization admin')
    expect(refundCalls).toHaveLength(0)
  })

  it('asks "Refund orders", so the site’s stamp decides either way (AGL-4047)', async () => {
    // A collaborator the site granted the key refunds; its preset never
    // reaches them (`workspaceMembersOnly`), the site's grant does.
    asSiteCollaborator()
    docs.set('hosts/host-1', {
      memberRoles: { 'admin-1': 'admin', 'contractor-1': 'admin' },
      memberPermissions: { 'contractor-1': { 'commerce.refunds': true } },
    })
    const granted = await post({}, { 'idempotency-key': 'attempt-a' })
    expect(granted.status).toBe(200)
    expect(refundCalls).toHaveLength(1)

    // A workspace admin whose custom role refuses it does not, in the
    // permission's words.
    mockVerifyIdToken.mockResolvedValue({ uid: 'admin-1' })
    mockResolveOrgPermissions.mockResolvedValue({
      orgId: 'org-1',
      role: 'admin',
      permissions: {},
      orgWide: true,
      hostRole: 'admin',
    } as any)
    docs.set('hosts/host-1', {
      memberRoles: { 'admin-1': 'admin' },
      memberPermissions: { 'admin-1': { 'commerce.refunds': false } },
    })
    const refused = await post({ amountCents: 100 }, { 'idempotency-key': 'attempt-b' })
    expect(refused.status).toBe(403)
    expect(refused.body.error).toBe('Your role does not include "Refund orders" — ask an organization admin')
    expect(refundCalls).toHaveLength(1)
  })

  it('still admits an org-wide admin — the control refuses, it does not block', async () => {
    // The other half of every allowlist: proof it did not simply close.
    const result = await post({}, { 'idempotency-key': 'attempt-a' })

    expect(result.status).toBe(200)
    expect(refundCalls).toHaveLength(1)
    expect(storedOrder().refundedCents).toBe(5000)
  })
})

/**
 * WHAT THIS HARNESS CAN NOW REACH.
 *
 * Every line-scoped path in `refund.ts` writes through `FieldValue.arrayUnion`
 * — the order timeline and the per-line refund record — and the fake had none,
 * so the handler threw, answered its generic 500, and the spy ate the one line
 * naming the cause. No test in this file could exercise a line refund, and
 * nothing said so.
 *
 * These are the smoke tests for the widened double: they assert the RECORDED
 * STATE the accumulating writes produce, which is the part a replacing fake
 * would have reported green while losing one admin's work.
 */
describe('line-scoped refunds are reachable from this suite', () => {
  function seedTwoLineOrder() {
    docs.set('hosts/host-1/orders/order-1', {
      status: 'paid',
      channel: 'online',
      customerEmail: 'buyer@example.com',
      paymentIntentId: 'pi_live_1',
      lineItems: [
        { productId: 'product-1', name: 'Chair', quantity: 1, unitAmountCents: 5000 },
        { productId: 'product-1', name: 'Stool', quantity: 1, unitAmountCents: 3000 },
      ],
      totals: {
        itemsCents: 8000,
        shippingCents: 0,
        taxCents: 0,
        discountCents: 0,
        feeCents: 0,
        totalCents: 8000,
      },
    })
  }

  it('refunds a named line and records which goods came back', async () => {
    seedTwoLineOrder()

    const result = await post({ lineItemIds: [1] })

    expect(result.status).toBe(200)
    expect(refundCalls[0].amount).toBe('3000')
    // The per-line record the arrayUnion write produces — the field that makes
    // a partial refund say WHICH goods came back.
    expect(storedOrder()['refundedLineItemIds']).toEqual([1])
  })

  it('takes the campaign’s credit back off it, for the amount THIS attempt moved', async () => {
    seedTwoLineOrder()
    reverseAttributedRevenue.mockClear()

    await post({ lineItemIds: [1] })

    // $30 of an $80 order: the reversal follows the attempt, not the order
    // total, and the order is not closed by it.
    expect(reverseAttributedRevenue).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId: 'host-1',
        orderId: 'order-1',
        amountCents: 3000,
        closedTheOrder: false,
      }),
    )
  })

  it('tells the reversal when a refund closed the order', async () => {
    seedTwoLineOrder()
    reverseAttributedRevenue.mockClear()

    await post({ lineItemIds: [0, 1] })

    // The whole order came back, so the campaign loses a whole order too —
    // the flag `refundedOrders` is counted off.
    expect(reverseAttributedRevenue).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 8000, closedTheOrder: true }),
    )
  })

  it('ACCUMULATES two line refunds instead of replacing the first', async () => {
    // The property a replacing fake would report green while erasing it: two
    // admins refunding different lines must not overwrite each other.
    seedTwoLineOrder()

    await post({ lineItemIds: [1] }, { 'idempotency-key': 'attempt-a' })
    await post({ lineItemIds: [0] }, { 'idempotency-key': 'attempt-b' })

    expect(refundCalls.map((call) => call.amount)).toEqual(['3000', '5000'])
    // BOTH ids, not just the last: the accumulation is the property under test.
    expect(storedOrder()['refundedLineItemIds']).toEqual([1, 0])
    expect(storedOrder()['refundedCents']).toBe(8000)
  })
})

/*
 * A refund takes back the gift cards its money bought (AGL-3363): otherwise
 * a card bought with a stolen card and refunded to it stays spendable.
 */
describe('refund and the gift cards the order bought (AGL-3363)', () => {
  const card = (code: string) => docs.get(`hosts/host-1/giftCards/${code}`) ?? {}

  beforeEach(() => {
    docs.set('hosts/host-1/orders/order-1', {
      status: 'paid',
      channel: 'online',
      customerEmail: 'buyer@example.com',
      paymentIntentId: 'pi_live_1',
      lineItems: [
        { productId: 'gift-50', name: 'Gift card', quantity: 1, unitAmountCents: 5000 },
        { productId: 'mug', name: 'Mug', quantity: 1, unitAmountCents: 3000 },
      ],
      totals: {
        itemsCents: 8000,
        shippingCents: 0,
        taxCents: 0,
        discountCents: 0,
        feeCents: 0,
        totalCents: 8000,
      },
    })
    docs.set('hosts/host-1/giftCards/GC-REFUND', {
      orderId: 'order-1',
      productId: 'gift-50',
      initialCents: 5000,
      balanceCents: 4200,
    })
  })

  it('a full refund voids what is left on the card', async () => {
    await post({}, { 'idempotency-key': 'attempt-a' })
    expect(card('GC-REFUND')).toMatchObject({
      balanceCents: 0,
      voidedReason: 'refund',
      voidedBalanceCents: 4200,
    })
  })

  it('withdrawing the gift-card line voids it; withdrawing another line does not', async () => {
    await post({ lineItemIds: [1] }, { 'idempotency-key': 'attempt-a' })
    expect(card('GC-REFUND')).toMatchObject({ balanceCents: 4200 })
    await post({ lineItemIds: [0] }, { 'idempotency-key': 'attempt-b' })
    expect(card('GC-REFUND')).toMatchObject({ balanceCents: 0, voidedReason: 'refund' })
  })

  it('a refund by amount, naming no line, leaves the card alone', async () => {
    await post({ amountCents: 1500 }, { 'idempotency-key': 'attempt-a' })
    expect(card('GC-REFUND')).toMatchObject({ balanceCents: 4200 })
  })
})

/**
 * A register sale paid with several cards (AGL-3607) has no single charge to
 * refund: each refund comes off one card that can cover it, and a refund
 * larger than any one card is refused with the largest that fits.
 */
describe('a register sale refunded from the order dialog counts in the day totals (AGL-4037)', () => {
  const records = () =>
    [...docs.entries()].filter(([path]) => path.startsWith('hosts/host-1/registers/front/orderRefunds/'))

  beforeEach(() => {
    docs.set('hosts/host-1/orders/order-1', {
      status: 'paid',
      channel: 'pos',
      registerId: 'front',
      paymentIntentId: 'pi_card_a',
      lineItems: [{ productId: 'product-1', name: 'Chair', quantity: 1, unitAmountCents: 5000 }],
      totals: { itemsCents: 5000, shippingCents: 0, taxCents: 0, discountCents: 0, feeCents: 0, totalCents: 5000 },
      payments: [
        { id: 'a', method: 'card_present', amountCents: 5000, status: 'succeeded', atMs: 1, paymentIntentId: 'pi_card_a' },
      ],
    })
  })

  it('records the refund under the register the sale was rung at, as given', async () => {
    const before = Date.now()
    const result = await post({ amountCents: 1200 }, { 'idempotency-key': 'day-1' })
    expect(result.status).toBe(200)
    expect(records()).toHaveLength(1)
    const [path, record] = records()[0]!
    expect(path).toBe('hosts/host-1/registers/front/orderRefunds/re_1')
    expect(record).toEqual({
      orderId: 'order-1',
      registerId: 'front',
      atMs: expect.any(Number),
      refundedCents: 1200,
      tenders: [{ method: 'card_present', amountCents: 1200 }],
      cashierId: 'admin-1',
      source: 'order_dialog',
      stripeRefundId: 're_1',
    })
    expect(record['atMs']).toBeGreaterThanOrEqual(before)
  })

  it('records each refund once: a retried attempt replays, a second refund is its own', async () => {
    await post({ amountCents: 1000 }, { 'idempotency-key': 'day-2' })
    await post({ amountCents: 1000 }, { 'idempotency-key': 'day-2' })
    expect(records()).toHaveLength(1)
    await post({ amountCents: 500 }, { 'idempotency-key': 'day-3' })
    expect(records().map(([, record]) => record['refundedCents'])).toEqual([1000, 500])
  })

  it('records nothing when Stripe refuses, because nothing was given', async () => {
    nextRefundOutcome = 'rejected'
    expectServerError()
    const result = await post({ amountCents: 1000 }, { 'idempotency-key': 'day-4' })
    expect(result.status).toBe(502)
    expect(records()).toHaveLength(0)
  })

  it('leaves no record for an online order', async () => {
    docs.set('hosts/host-1/orders/order-1', {
      ...docs.get('hosts/host-1/orders/order-1'),
      channel: 'online',
      paymentIntentId: 'pi_live_1',
    })
    await post({ amountCents: 1000 }, { 'idempotency-key': 'day-5' })
    expect([...docs.keys()].some((path) => path.includes('/orderRefunds/'))).toBe(false)
  })
})

describe('refunding a split-tender register sale (AGL-3607)', () => {
  beforeEach(() => {
    docs.set('hosts/host-1/orders/order-1', {
      status: 'paid',
      channel: 'pos',
      paymentIntentIds: ['pi_card_a', 'pi_card_b'],
      lineItems: [{ productId: 'product-1', name: 'Chair', quantity: 1, unitAmountCents: 5000 }],
      totals: { itemsCents: 5000, shippingCents: 0, taxCents: 0, discountCents: 0, feeCents: 0, totalCents: 5000 },
      payments: [
        { id: 'a', method: 'card_present', amountCents: 1500, status: 'succeeded', atMs: 1, paymentIntentId: 'pi_card_a' },
        { id: 'b', method: 'card_keyed', amountCents: 2500, status: 'succeeded', atMs: 2, paymentIntentId: 'pi_card_b' },
        { id: 'c', method: 'cash', amountCents: 1000, status: 'succeeded', atMs: 3 },
      ],
    })
  })

  it('takes a refund from the first card that can cover it', async () => {
    const result = await post({ amountCents: 2000 }, { 'idempotency-key': 'split-1' })
    expect(result.status).toBe(200)
    expect(refundCalls).toHaveLength(1)
    expect(refundCalls[0].paymentIntent).toBe('pi_card_b')
    expect(refundCalls[0].amount).toBe('2000')
  })

  it('refuses a refund no one card can cover, and reserves nothing', async () => {
    const result = await post({ amountCents: 4000 }, { 'idempotency-key': 'split-2' })
    expect(result.status).toBe(409)
    expect(result.body.error).toContain('$25.00')
    expect(refundCalls).toHaveLength(0)
    expect(storedOrder().refundedCents ?? 0).toBe(0)
  })
})

describe('a card taken offline on the app reader (AGL-4039)', () => {
  const totals = { itemsCents: 5000, shippingCents: 0, taxCents: 0, discountCents: 0, feeCents: 0, totalCents: 5000 }
  // The order exactly as the offline sync writes it for a captured card.
  const money = posOfflineCardOrderMoney({
    settled: {
      kind: 'captured',
      intentId: 'pi_offline_card',
      amountCents: 5000,
      feeCents: 275,
      expectedFeeCents: 275,
      takeShareCents: 100,
      livemode: false,
      brand: 'visa',
      last4: '4242',
    },
    totals,
    planTakeCents: 100,
    soldAtMs: 1_000,
    nowMs: 2_000,
    cashierId: 'cashier-1',
    feeOrgId: 'org-1',
  })
  const offlineOrder = {
    status: money.status,
    channel: 'pos',
    registerId: 'front',
    lineItems: [{ productId: 'product-1', name: 'Chair', quantity: 1, unitAmountCents: 5000 }],
    totals: money.totals,
    payments: [money.payment],
    ...money.fields,
    offline: { saleKey: 'order-1', soldAtMs: 1_000, syncedAtMs: 2_000, syncedBy: 'cashier-1', flags: [] },
  }

  it('refunds against the card’s own intent', async () => {
    docs.set('hosts/host-1/orders/order-1', offlineOrder)
    const result = await post({}, { 'idempotency-key': 'offline-1' })
    expect(result.status).toBe(200)
    expect(refundCalls).toHaveLength(1)
    expect(refundCalls[0].paymentIntent).toBe('pi_offline_card')
    expect(refundCalls[0].amount).toBe('5000')
    expect(storedOrder().status).toBe('refunded')
  })

  it('had no payment to refund while the intent was kept only inside the payment (the defect)', async () => {
    const withoutOrderIntent: Record<string, unknown> = { ...offlineOrder }
    delete withoutOrderIntent['paymentIntentId']
    delete withoutOrderIntent['paymentIntentIds']
    docs.set('hosts/host-1/orders/order-1', withoutOrderIntent)
    // The fallback reads a Checkout Session by the order id, which no
    // register sale has: the double refuses that call, and nothing is refunded.
    expectServerError()
    const result = await post({}, { 'idempotency-key': 'offline-2' })
    expect(result.status).not.toBe(200)
    expect(refundCalls).toHaveLength(0)
  })
})
