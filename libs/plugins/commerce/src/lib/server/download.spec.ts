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
 * Digital delivery (AGL-302) and the download cap AGL-2275 made enforceable.
 *
 * ## The fake, and the two behaviours it has to get exactly right
 *
 * The fix turns a read-then-write into a transaction that writes a DOTTED
 * FIELD PATH, and both halves are places a sloppy double manufactures a false
 * verdict:
 *
 *  - **Transaction reads observe the CURRENT store and writes buffer to
 *    commit.** A fake whose read served a snapshot captured at handler entry
 *    would report the racing case green for code that never re-read.
 *  - **`update()` with `a.b` sets the NESTED key and leaves its siblings
 *    alone**, where `set(..., { merge: true })` would treat the same string as
 *    a literal field name containing a dot. Modelling it as a top-level
 *    assignment would let a map-clobbering regression pass.
 *
 * Both are asserted directly below, before anything about downloads, so the
 * double is measured rather than trusted.
 */

process.env.TOKEN_SIGNING_SECRET = 'download-spec-secret'

import {
  digitalDownloadLinks,
  downloadHandler,
  mintDownloadToken,
} from './download'
import type { PluginApiRequest, PluginApiResponse } from '@aglyn/aglyn/server'

const docs = new Map<string, Record<string, any>>()

/** Applies one `update()` patch, honouring dotted field paths. */
function applyUpdate(path: string, patch: Record<string, any>) {
  const current = { ...(docs.get(path) ?? {}) }
  for (const [key, value] of Object.entries(patch)) {
    if (!key.includes('.')) {
      current[key] = value
      continue
    }
    const segments = key.split('.')
    let cursor: Record<string, any> = current
    for (let index = 0; index < segments.length - 1; index += 1) {
      const segment = segments[index]
      cursor[segment] = { ...(cursor[segment] ?? {}) }
      cursor = cursor[segment]
    }
    cursor[segments[segments.length - 1]] = value
  }
  docs.set(path, current)
}

function makeDocRef(path: string) {
  return {
    id: path.split('/').pop() as string,
    path,
    async get() {
      const data = docs.get(path)
      return {
        exists: data !== undefined,
        id: path.split('/').pop() as string,
        data: () => data,
        get: (field: string) => data?.[field],
      }
    },
    /**
     * Present because a real `DocumentReference` has it, NOT because the fixed
     * handler calls it — the fix does all its writing inside a transaction.
     *
     * Modelling only what the new code uses would make the forced-red run
     * against the OLD code fail with "set is not a function", which proves the
     * fake's shape rather than the product's behaviour. Merge is TOP-LEVEL,
     * which is what `set(..., { merge: true })` does with a plain object and is
     * exactly why the old code's whole-map write erased a sibling count.
     */
    async set(value: Record<string, any>, options?: { merge?: boolean }) {
      docs.set(
        path,
        options?.merge ? { ...(docs.get(path) ?? {}), ...value } : value,
      )
    },
  }
}

function makeCollectionRef(path: string) {
  return {
    doc: (id: string) => ({
      ...makeDocRef(`${path}/${id}`),
      collection: (name: string) => makeCollectionRef(`${path}/${id}/${name}`),
    }),
  }
}

/** Lets a test run code BETWEEN a transaction's read and its commit. */
let betweenReadAndCommit: (() => void) | null = null

const fakeFirestore = {
  collection: (name: string) => makeCollectionRef(name),
  /**
   * Optimistic concurrency, because that is what Firestore actually does and
   * omitting it fabricates a false RED as readily as a false green.
   *
   * A first pass at this fake buffered writes and committed them unconditionally.
   * The racing test then failed against the FIXED handler: the racer's write
   * landed after our read, our commit overwrote it, and the fake reported the
   * transaction as having lost a race real Firestore would have made it re-run.
   * So the reads are versioned, and a commit whose read set moved underneath it
   * re-runs the body — which is exactly how the fixed handler sees the racer's
   * count and refuses.
   */
  async runTransaction(handler: (transaction: any) => Promise<any>) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const readVersions = new Map<string, string>()
      const buffered: { path: string; patch: Record<string, any> }[] = []
      const transaction = {
        get: async (reference: { get: () => Promise<any>; path: string }) => {
          const snapshot = await reference.get()
          readVersions.set(
            reference.path,
            JSON.stringify(docs.get(reference.path) ?? null),
          )
          betweenReadAndCommit?.()
          return snapshot
        },
        update: (reference: { path: string }, patch: Record<string, any>) => {
          buffered.push({ path: reference.path, patch })
        },
      }
      const outcome = await handler(transaction)
      const stale = [...readVersions.entries()].some(
        ([path, version]) =>
          JSON.stringify(docs.get(path) ?? null) !== version,
      )
      if (stale) continue
      for (const write of buffered) applyUpdate(write.path, write.patch)
      return outcome
    }
    throw new Error('Transaction failed after 5 attempts')
  },
}

const BUCKET = 'aglyn-test.appspot.com'

/** Every V4 read the handler asked the bucket to sign. */
const signedReads: { path: string; expires: number }[] = []

const fakeBucket = {
  name: BUCKET,
  file: (path: string) => ({
    getSignedUrl: async ({ expires }: { expires: number }) => {
      signedReads.push({ path, expires })
      return [
        `https://storage.googleapis.com/${BUCKET}/${path}` +
          '?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=v4',
      ]
    },
  }),
}

jest.mock('@aglyn/tenant-data-admin', () => {
  // The REAL resolver and signing (AGL-2847): only Firestore and the bucket
  // are faked, so "the link expires" is checked with the verifier the CDN runs.
  const delivery = jest.requireActual(
    './paid-media-delivery',
  )
  const signing = jest.requireActual(
    '@aglyn/tenant-data-admin/server/media-signing',
  )
  return {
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
        firestore: () => fakeFirestore,
        storage: () => ({ bucket: () => fakeBucket }),
      }),
    },
    createPaidMediaDeliveryIo: delivery.createPaidMediaDeliveryIo,
    resolvePaidMediaDelivery: delivery.resolvePaidMediaDelivery,
    PAID_DOWNLOAD_LINK_TTL_MS: signing.PAID_DOWNLOAD_LINK_TTL_MS,
  }
})

const { PAID_DOWNLOAD_LINK_TTL_MS, verifyMediaAccess } = jest.requireActual(
  '@aglyn/tenant-data-admin/server/media-signing',
)

const HOST = 'host-1'
const ORDER = 'order-1'

function makeResponse() {
  const result = {
    status: 0,
    body: undefined as any,
    redirectedTo: '' as string,
    headers: {} as Record<string, string>,
  }
  const res: PluginApiResponse = {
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
    setHeader(name: string, value: string) {
      result.headers[name] = value
    },
    redirect(code: number, url: string) {
      result.status = code
      result.redirectedTo = url
    },
    end() {
      // unused
    },
  } as unknown as PluginApiResponse
  return { res, result }
}

async function download(productId = 'prod-pdf') {
  const { res, result } = makeResponse()
  const request = {
    method: 'GET',
    query: {
      hostId: HOST,
      orderId: ORDER,
      productId,
      token: mintDownloadToken(HOST, ORDER),
      file: 0,
    },
    body: {},
    headers: {},
    cookies: {},
    socket: {},
  } as unknown as PluginApiRequest
  await downloadHandler(request, res)
  return result
}

function storedOrder() {
  return docs.get(`hosts/${HOST}/orders/${ORDER}`) ?? {}
}

function seed({ downloadLimit }: { downloadLimit?: number | null } = {}) {
  docs.set(`hosts/${HOST}/orders/${ORDER}`, {
    status: 'paid',
    lineItems: [
      { productId: 'prod-pdf', quantity: 1, unitAmountCents: 1200 },
      { productId: 'prod-other', quantity: 1, unitAmountCents: 900 },
    ],
  })
  for (const id of ['prod-pdf', 'prod-other']) {
    docs.set(`hosts/${HOST}/products/${id}`, {
      name: id,
      type: 'digital',
      variants: [{ id: 'default', priceUsd: 12 }],
      digitalFiles: [{ url: `https://files.example/${id}.pdf` }],
      ...(downloadLimit === undefined ? {} : { downloadLimit }),
    })
  }
}

beforeEach(() => {
  docs.clear()
  betweenReadAndCommit = null
  seed({ downloadLimit: 2 })
})

// ---------------------------------------------------------------------------

describe('the fake models what the fix depends on', () => {
  it('applies a dotted update to the NESTED key, not a literal one', () => {
    docs.set('x/y', { downloadAttempts: { a: 1, b: 5 }, other: 'kept' })
    applyUpdate('x/y', { 'downloadAttempts.a': 2 })
    expect(docs.get('x/y')).toEqual({
      // `b` survives — the sibling a map-replacing write would have erased.
      downloadAttempts: { a: 2, b: 5 },
      other: 'kept',
    })
    // And no literal dotted key was created.
    expect(docs.get('x/y')?.['downloadAttempts.a']).toBeUndefined()
  })

  it('reads the CURRENT store inside a transaction and commits at the end', async () => {
    docs.set('x/y', { n: 1 })
    const seen: number[] = []
    await fakeFirestore.runTransaction(async (transaction: any) => {
      const snapshot = await transaction.get(makeDocRef('x/y'))
      seen.push(Number(snapshot.get('n')))
      transaction.update({ path: 'x/y' }, { n: 9 })
      // Not applied yet — buffered to commit.
      expect(docs.get('x/y')?.n).toBe(1)
    })
    expect(seen).toEqual([1])
    expect(docs.get('x/y')?.n).toBe(9)
  })

  it('RE-RUNS the body when a read moves underneath it', async () => {
    docs.set('x/y', { n: 1 })
    const seen: number[] = []
    let raced = false
    betweenReadAndCommit = () => {
      if (raced) return
      raced = true
      docs.set('x/y', { n: 7 })
    }
    await fakeFirestore.runTransaction(async (transaction: any) => {
      const snapshot = await transaction.get(makeDocRef('x/y'))
      seen.push(Number(snapshot.get('n')))
      transaction.update({ path: 'x/y' }, { n: 100 })
    })
    // First pass read 1 and was discarded; the retry read the racer's 7.
    expect(seen).toEqual([1, 7])
    expect(docs.get('x/y')?.n).toBe(100)
  })
})

describe('the happy path', () => {
  it('redirects to the file and counts the attempt', async () => {
    const result = await download()
    expect(result.status).toBe(302)
    expect(result.redirectedTo).toBe('https://files.example/prod-pdf.pdf')
    expect(result.headers['Cache-Control']).toBe('no-store')
    expect(storedOrder().downloadAttempts).toEqual({ 'prod-pdf': 1 })
  })

  it('refuses once the limit is spent', async () => {
    await download()
    await download()
    const third = await download()
    expect(third.status).toBe(429)
    expect(storedOrder().downloadAttempts).toEqual({ 'prod-pdf': 2 })
  })

  it('refuses a refunded order before counting anything', async () => {
    docs.set(`hosts/${HOST}/orders/${ORDER}`, {
      ...storedOrder(),
      status: 'refunded',
    })
    const result = await download()
    expect(result.status).toBe(403)
    expect(storedOrder().downloadAttempts).toBeUndefined()
  })

  it('lets an unlimited product download forever', async () => {
    seed({ downloadLimit: null })
    for (let index = 0; index < 5; index += 1) {
      expect((await download()).status).toBe(302)
    }
    expect(storedOrder().downloadAttempts).toEqual({ 'prod-pdf': 5 })
  })
})

/**
 * AGL-2275. The counter was a read-then-write across an await, from a snapshot
 * fetched at handler entry, with the failure swallowed. N parallel requests all
 * read the same count, all passed the limit, and all wrote `attempts + 1` — so
 * the counter advanced by ONE for N downloads and `downloadLimit` was not a
 * limit at all. On a paid digital product that is the merchant's goods given
 * away.
 */
describe('a concurrent second request (AGL-2275)', () => {
  it('does not let two requests share one count', async () => {
    seed({ downloadLimit: 1 })
    // The second request commits between the first's read and its write, which
    // is the exact interleaving the old shape could not survive.
    let raced = false
    betweenReadAndCommit = () => {
      if (raced) return
      raced = true
      applyUpdate(`hosts/${HOST}/orders/${ORDER}`, {
        'downloadAttempts.prod-pdf': 1,
      })
    }

    const result = await download()

    expect(result.status).toBe(429)
    expect(result.redirectedTo).toBe('')
    // One count for one download — not two downloads sharing one.
    expect(storedOrder().downloadAttempts).toEqual({ 'prod-pdf': 1 })
  })

  /**
   * The other half of the same write: the old code rebuilt the WHOLE
   * `downloadAttempts` map from its stale snapshot, so a concurrent download of
   * a different product in the same order had its increment erased.
   */
  it('does not erase a sibling product’s count', async () => {
    seed({ downloadLimit: 5 })
    let raced = false
    betweenReadAndCommit = () => {
      if (raced) return
      raced = true
      applyUpdate(`hosts/${HOST}/orders/${ORDER}`, {
        'downloadAttempts.prod-other': 3,
      })
    }

    const result = await download('prod-pdf')

    expect(result.status).toBe(302)
    expect(storedOrder().downloadAttempts).toEqual({
      'prod-pdf': 1,
      'prod-other': 3,
    })
  })
})

/**
 * AGL-2847. The receipt link was checked, metered and expiring, and all of it
 * guarded a 302 to the file's permanent public URL, which whoever read the
 * `Location` kept.
 */
describe('AGL-2847 · the redirect lands on a link that expires', () => {
  const DELIVERY_SCOPE = 'org:acme:host-1'

  /** The product's one digital file, as the paid-media picker stores it. */
  function sell(url: string) {
    docs.set(`hosts/${HOST}/products/prod-pdf`, {
      ...docs.get(`hosts/${HOST}/products/prod-pdf`),
      digitalFiles: [{ url, fileName: 'guide.pdf' }],
    })
  }

  let consoleError: jest.SpyInstance

  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    signedReads.length = 0
    docs.set(`hostIndex/${HOST}`, { orgId: 'acme' })
    docs.set('orgs/acme/media/med-guide', {
      fileName: 'guide.pdf',
      contentType: 'application/pdf',
      storagePath: 'orgs/acme/media/Guides/med-guide',
      visibleTo: ['org'],
      private: true,
    })
    sell('media:org:acme/med-guide')
  })

  afterEach(() => {
    consoleError.mockRestore()
  })

  it('signs a private file as a download that dies within the hour, and counts the attempt', async () => {
    const before = Date.now()
    const result = await download()
    const after = Date.now()
    expect(result.status).toBe(302)
    const location = new URL(result.redirectedTo, 'https://shop.example')
    expect(location.pathname).toBe(`/api/media/cdn/${DELIVERY_SCOPE}/med-guide`)
    expect(location.searchParams.get('download')).toBe('1')
    const signature = {
      exp: Number(location.searchParams.get('exp')),
      sig: String(location.searchParams.get('sig')),
    }
    expect(signature.exp).toBeGreaterThanOrEqual(before + PAID_DOWNLOAD_LINK_TTL_MS)
    expect(signature.exp).toBeLessThanOrEqual(after + PAID_DOWNLOAD_LINK_TTL_MS)
    expect(
      verifyMediaAccess(DELIVERY_SCOPE, 'med-guide', signature, signature.exp - 1),
    ).toBe(true)
    expect(
      verifyMediaAccess(DELIVERY_SCOPE, 'med-guide', signature, signature.exp),
    ).toBe(false)
    expect(result.headers['Cache-Control']).toBe('no-store')
    expect(storedOrder().downloadAttempts).toEqual({ 'prod-pdf': 1 })
  })

  it('⛔ refuses a file that is still public, and the refusal costs no attempt', async () => {
    docs.set('orgs/acme/media/med-guide', {
      ...docs.get('orgs/acme/media/med-guide'),
      private: false,
    })
    const result = await download()
    expect(result.status).toBe(409)
    expect(result.redirectedTo).toBe('')
    expect(storedOrder().downloadAttempts).toBeUndefined()
    expect(consoleError).toHaveBeenCalledWith(
      '[commerce/download] paid file not delivered',
      expect.stringContaining('"refusal":"not-private"'),
    )
  })

  it('⛔ never hands out a raw download URL', async () => {
    sell(
      `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/` +
        `${encodeURIComponent('orgs/acme/media/Guides/med-guide')}` +
        '?alt=media&token=long-lived-token',
    )
    const result = await download()
    expect(result.status).toBe(302)
    expect(result.redirectedTo).not.toContain('token=')
    expect(result.redirectedTo).not.toContain('firebasestorage')
    expect(new URL(result.redirectedTo, 'https://shop.example').pathname).toBe(
      `/api/media/cdn/${DELIVERY_SCOPE}/med-guide`,
    )
  })

  it('gives an object no document owns a V4 read with the same window', async () => {
    sell(
      `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/` +
        `${encodeURIComponent(`hosts/${HOST}/media/guide.pdf`)}` +
        '?alt=media&token=long-lived-token',
    )
    const before = Date.now()
    const result = await download()
    expect(result.status).toBe(302)
    expect(result.redirectedTo).not.toContain('token=')
    expect(signedReads).toHaveLength(1)
    expect(signedReads[0].expires).toBeGreaterThanOrEqual(
      before + PAID_DOWNLOAD_LINK_TTL_MS,
    )
  })

  it('⛔ refuses a download URL from a bucket this platform does not serve, costing no attempt', async () => {
    sell(
      'https://firebasestorage.googleapis.com/v0/b/someone-else.appspot.com/o/' +
        'guide.pdf?alt=media&token=long-lived-token',
    )
    const result = await download()
    expect(result.status).toBe(404)
    expect(result.redirectedTo).toBe('')
    expect(storedOrder().downloadAttempts).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------

/**
 * A product with several files (AGL-4277).
 *
 * The route always took a `file` index and no buyer link ever carried one, so
 * a buyer of twelve photos could reach the first. These follow the links the
 * receipt and the account page are now given, through the real handler.
 */
describe('a product with several files (AGL-4277)', () => {
  const FILES = [
    { url: 'https://files.example/one.jpg', fileName: 'one.jpg' },
    { url: 'https://files.example/two.jpg', fileName: 'two.jpg' },
    { url: 'https://files.example/three.jpg', fileName: '' },
  ]

  function seedFiles(downloadLimit?: number) {
    docs.set(`hosts/${HOST}/products/prod-pdf`, {
      name: 'Race day photos',
      type: 'digital',
      variants: [{ id: 'default', priceUsd: 75 }],
      digitalFiles: FILES,
      ...(downloadLimit === undefined ? {} : { downloadLimit }),
    })
  }

  function links() {
    return digitalDownloadLinks({
      origin: 'https://shop.example',
      hostId: HOST,
      orderId: ORDER,
      productId: 'prod-pdf',
      files: FILES,
    })
  }

  /** Follows a link as a browser would, optionally with its query edited. */
  async function follow(url: string, edit: Record<string, string> = {}) {
    const { res, result } = makeResponse()
    const query = {
      ...Object.fromEntries(new URL(url).searchParams),
      ...edit,
    }
    await downloadHandler(
      {
        method: 'GET',
        query,
        body: {},
        headers: {},
        cookies: {},
        socket: {},
      } as unknown as PluginApiRequest,
      res,
    )
    return result
  }

  beforeEach(() => seedFiles())

  it('builds one link per file, labelled with the file name', () => {
    const built = links()
    expect(built.map((link) => [link.fileIndex, link.fileName])).toEqual([
      [0, 'one.jpg'],
      [1, 'two.jpg'],
      [2, ''],
    ])
    expect(new Set(built.map((link) => link.url)).size).toBe(3)
    for (const link of built) {
      expect(link.url).toContain(
        `https://shop.example/api/commerce/download?hostId=${HOST}`,
      )
      expect(new URL(link.url).searchParams.get('file')).toBe(
        String(link.fileIndex),
      )
    }
  })

  it('still builds a first-file link for a product with no file yet', () => {
    const [only, ...rest] = digitalDownloadLinks({
      origin: '',
      hostId: HOST,
      orderId: ORDER,
      productId: 'prod-pdf',
      files: [],
    })
    expect(rest).toEqual([])
    expect(only.fileIndex).toBe(0)
    expect(only.url.startsWith('/api/commerce/download?')).toBe(true)
  })

  it('serves each link its own file', async () => {
    const served: string[] = []
    for (const link of links()) {
      const result = await follow(link.url)
      expect(result.status).toBe(302)
      served.push(result.redirectedTo)
    }
    expect(served).toEqual(FILES.map((file) => file.url))
  })

  it('refuses a link whose file index was changed', async () => {
    const [first, second] = links()
    for (const file of ['1', '2', '7']) {
      const result = await follow(first.url, { file })
      expect(result.status).toBe(403)
      expect(result.redirectedTo).toBe('')
    }
    expect((await follow(second.url, { file: '0' })).status).toBe(403)
    expect(storedOrder().downloadAttempts).toBeUndefined()
  })

  it('refuses a link moved to another product of the same order', async () => {
    const [first] = links()
    const result = await follow(first.url, { productId: 'prod-other' })
    expect(result.status).toBe(403)
    expect(storedOrder().downloadAttempts).toBeUndefined()
  })

  it('refuses a file index that is not a whole number', async () => {
    const [first] = links()
    for (const file of ['1.5', '-1', 'abc', '']) {
      expect((await follow(first.url, { file })).status).toBe(400)
    }
  })

  it('answers "no file" for a signed index the product no longer holds', async () => {
    const built = links()
    docs.set(`hosts/${HOST}/products/prod-pdf`, {
      ...docs.get(`hosts/${HOST}/products/prod-pdf`),
      digitalFiles: FILES.slice(0, 1),
    })
    expect((await follow(built[2].url)).status).toBe(404)
  })

  /**
   * Receipts mailed before per-file links hold an order-wide token and no
   * `file`. They keep opening the first file, and nothing else.
   */
  it('honours an order-wide token for the first file only', async () => {
    const legacy =
      `https://shop.example/api/commerce/download?hostId=${HOST}` +
      `&orderId=${ORDER}&productId=prod-pdf&token=${mintDownloadToken(HOST, ORDER)}`
    const first = await follow(legacy)
    expect(first.status).toBe(302)
    expect(first.redirectedTo).toBe(FILES[0].url)
    expect((await follow(legacy, { file: '1' })).status).toBe(403)
  })

  it('counts the download limit per file', async () => {
    seedFiles(2)
    const [first, second] = links()
    expect((await follow(second.url)).status).toBe(302)
    expect((await follow(second.url)).status).toBe(302)
    // The second file is spent; the first has not been touched.
    expect((await follow(second.url)).status).toBe(429)
    expect((await follow(first.url)).status).toBe(302)
    expect(storedOrder().downloadAttempts).toEqual({
      'prod-pdf': 1,
      'prod-pdf:1': 2,
    })
  })

  it('carries on from the count an order held before per-file limits', async () => {
    seedFiles(2)
    docs.set(`hosts/${HOST}/orders/${ORDER}`, {
      ...storedOrder(),
      downloadAttempts: { 'prod-pdf': 2 },
    })
    const [first, second] = links()
    expect((await follow(first.url)).status).toBe(429)
    expect((await follow(second.url)).status).toBe(302)
  })

  it('refuses every file of a refunded order', async () => {
    docs.set(`hosts/${HOST}/orders/${ORDER}`, {
      ...storedOrder(),
      status: 'refunded',
    })
    for (const link of links()) {
      expect((await follow(link.url)).status).toBe(403)
    }
  })
})
