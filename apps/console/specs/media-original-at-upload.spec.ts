/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it is
 * silently ignored, and this suite needs `Request`/`Response`.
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
 * The stored original is the optimized file, on both upload routes — with the
 * REAL optimizer and real `sharp` behind them, so what is asserted is what a
 * camera JPEG actually becomes.
 *
 * `media-original.spec.ts` holds the encoder's verdicts. This file holds the
 * wiring: that a route stores the optimized bytes, and that every number the
 * workspace is billed and limited by — the document's `sizeBytes`, the
 * counter, the digest — describes those bytes and not the upload; that it
 * records what was uploaded; that it asks for no display copy of a file that
 * is already one; and that the upload's own digest is still checked against
 * the takedown list.
 */

import { createHash } from 'crypto'
import { Readable } from 'stream'
import sharp from 'sharp'

const mockVerifyIdToken = jest.fn()
const mockFileSave = jest.fn()
const mockMediaSet = jest.fn()
const mockCounterSet = jest.fn()
const mockGenerate = jest.fn()
const mockQuarantine = jest.fn()

const mockState: {
  objectBytes: Buffer
  objectType: string
  /** The workspace document the scope carries. */
  billing: Record<string, unknown>
  /** Whether the caller holds `org.uploadUncompressedMedia`. */
  mayUploadUncompressed: boolean
} = {
  objectBytes: Buffer.alloc(0),
  objectType: 'image/jpeg',
  billing: { plan: 'pro' },
  mayUploadUncompressed: false,
}
const mockPermissionAsked = jest.fn()

const md5 = (bytes: Buffer) => createHash('md5').update(new Uint8Array(bytes)).digest('base64')
const sha256 = (bytes: Buffer) => createHash('sha256').update(new Uint8Array(bytes)).digest('hex')

const counterDoc = () => ({
  get: async () => ({ exists: true, get: () => 0 }),
  set: (...args: unknown[]) => {
    mockCounterSet(...args)
    return Promise.resolve()
  },
})

const mediaDoc = (): Record<string, unknown> => ({
  get: async () => ({ exists: true, get: () => undefined, data: () => ({}) }),
  set: (...args: unknown[]) => {
    mockMediaSet(...args)
    return Promise.resolve()
  },
  delete: async () => undefined,
  collection: () => ({ doc: () => mediaDoc() }),
})

const mockScopeRef = {
  firestore: {
    collection: (name: string) => ({
      doc: (id: string) => ({
        path: `${name}/${id}`,
        collection: (sub: string) => ({
          doc: (subId: string) => ({ path: `${name}/${id}/${sub}/${subId}` }),
        }),
      }),
      where: () => ({ select: () => ({ get: async () => ({ docs: [] }) }) }),
    }),
    getAll: async (...refs: Array<{ path: string }>) =>
      refs.map(() => ({ get: () => undefined })),
  },
  collection: (name: string) => ({
    doc: () => (name === 'counters' ? counterDoc() : mediaDoc()),
  }),
}

/** One object in the bucket, which a `save` really replaces. */
const storageFile = (path: string) => ({
  name: path,
  exists: async () => [true],
  getMetadata: async () => [
    {
      contentType: mockState.objectType,
      size: mockState.objectBytes.length,
      md5Hash: md5(mockState.objectBytes),
    },
  ],
  download: async (options?: { start?: number; end?: number }) => {
    if (!options || typeof options.start !== 'number') return [mockState.objectBytes]
    const end = typeof options.end === 'number' ? options.end : mockState.objectBytes.length - 1
    return [mockState.objectBytes.subarray(options.start, end + 1)]
  },
  createReadStream: () => Readable.from([mockState.objectBytes]),
  setMetadata: async () => undefined,
  save: (bytes: Buffer, ...rest: unknown[]) => {
    mockFileSave(path, bytes, ...rest)
    if (path === 'orgs/org-1/media/media-1') mockState.objectBytes = bytes
    return Promise.resolve()
  },
  delete: async () => undefined,
  getSignedUrl: async () => ['https://storage.test/put'],
})

// The deny list, as the optimizer's own module reaches it.
jest.mock('../../../libs/tenant/data/admin/src/lib/server/media-quarantine', () => ({
  __esModule: true,
  quarantinedUploadRefusal: async (keys: unknown) => {
    mockQuarantine(keys)
    return null
  },
}))

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  ...jest.requireActual('../../../libs/tenant/data/admin/src/lib/server/media-variants'),
  ...jest.requireActual('../../../libs/tenant/data/admin/src/lib/server/media-strong-digest'),
  // The REAL optimizer — the subject of this file.
  ...jest.requireActual('../../../libs/tenant/data/admin/src/lib/server/media-original'),
  generateMediaVariants: (options: unknown) => {
    mockGenerate(options)
    return Promise.resolve({ variants: [] })
  },
  generateStoredMediaVariants: (options: unknown) => {
    mockGenerate(options)
    return Promise.resolve({ variants: [] })
  },
  mediaStoragePathInScope: (o: { base: string; mediaId: string }) =>
    `${o.base}/media/${o.mediaId}`,
  firebaseAdmin: {
    firestore: {
      FieldValue: {
        increment: (by: number) => ({ __increment: by }),
        serverTimestamp: () => ({ __serverTimestamp: true }),
        delete: () => ({ __delete: true }),
      },
    },
    app: () => ({
      auth: () => ({
        verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args),
      }),
      firestore: () => ({ collection: () => ({ doc: () => mediaDoc() }) }),
      storage: () => ({
        bucket: () => ({ name: 'bucket', file: storageFile }),
      }),
    }),
  },
  isImpersonationSession: () => false,
  isServerReleaseFlagOnForOrg: async () => true,
  emailUnverifiedResponse: () => Response.json({ error: 'Verify your email' }, { status: 403 }),
  quarantinedUploadRefusal: async (keys: unknown) => {
    mockQuarantine(keys)
    return null
  },
  resolveOrgIdForHost: async () => 'org-1',
}))

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/media-metadata'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/upload-inspection'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/plan-entitlements'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/scope-tokens'),
  // The REAL embedded-metadata reader and writer: the optimizer carries the
  // upload's details through them.
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/media-embedded-metadata'),
  createResourceUid: () => 'media-1',
  pluginRequestFromWeb: async (request: Request) => ({
    method: request.method,
    query: {},
    body: await request.json().catch(() => ({})),
    headers: { authorization: request.headers.get('authorization') ?? undefined },
  }),
}))

jest.mock('../utils/server/media-scope', () => ({
  __esModule: true,
  resolveMediaScope: async () => ({
    scope: {
      base: 'orgs/org-1',
      collection: 'orgs',
      scopeId: 'org-1',
      orgId: 'org-1',
      scopeRef: mockScopeRef,
      billing: mockState.billing,
      cdnScope: 'org:org-1',
      viewerTokens: ['org'],
      viewerOrgWide: true,
      // The permission, as `resolveMediaScope` answers it (AGL-4259).
      mayUploadUncompressed: async () => {
        mockPermissionAsked()
        return mockState.mayUploadUncompressed
      },
    },
  }),
  folderStoragePath: async () => '',
  mediaObjectPath: () => 'orgs/org-1/media/media-1',
  mediaCdnPathUpdate: () => '/api/media/cdn/org:org-1/media-1',
  mediaCdnPathCreateField: () => ({ cdnPath: '/api/media/cdn/org:org-1/media-1' }),
  scopeAllows: jest.requireActual('../utils/server/media-scope').scopeAllows,
}))

import { POST as upload } from '../app/api/media/upload/route'
import { PATCH as finalize } from '../app/api/media/upload-url/route'
import { POST as replace } from '../app/api/media/replace/route'

/** A camera JPEG: quality 95, a GPS position, wider than the delivery edge. */
async function cameraJpeg(width: number, height: number): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3)
  let seed = 3
  for (let index = 0; index < pixels.length; index += 3) {
    const x = (index / 3) % width
    const y = Math.floor(index / 3 / width)
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    const grain = ((seed >> 16) & 15) - 8
    pixels[index] = Math.max(0, Math.min(255, Math.round((x * 255) / width) + grain))
    pixels[index + 1] = Math.max(0, Math.min(255, Math.round((y * 255) / height) + grain))
    pixels[index + 2] = (x + y) % 255
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 95 })
    .withMetadata({
      exif: {
        IFD0: { Make: 'Acme Camera', Copyright: '(c) Acme Builders' },
        IFD3: {
          GPSLatitudeRef: 'N',
          GPSLatitude: '35/1 35/1 0/1',
          GPSLongitudeRef: 'W',
          GPSLongitude: '97/1 30/1 0/1',
        },
      },
    })
    .toBuffer()
}

const request = (url: string, method: string, body: Record<string, unknown>) =>
  new Request(`https://app.aglyn.com${url}`, {
    method,
    headers: { authorization: 'Bearer tok' },
    body: JSON.stringify({ orgId: 'org-1', ...body }),
  })

const writtenDocument = () => mockMediaSet.mock.calls[0]?.[0] as Record<string, unknown>
const storedOriginal = () =>
  mockFileSave.mock.calls.filter(([path]) => path === 'orgs/org-1/media/media-1').at(-1)?.[1] as
    | Buffer
    | undefined
const counterIncrement = () =>
  (mockCounterSet.mock.calls[0]?.[0] as { bytes: { __increment: number } }).bytes.__increment

let photo: Buffer

beforeAll(async () => {
  photo = await cameraJpeg(3000, 2000)
})

beforeEach(() => {
  jest.clearAllMocks()
  mockState.billing = { plan: 'pro' }
  mockState.mayUploadUncompressed = false
  mockVerifyIdToken.mockResolvedValue({ uid: 'user-1', email_verified: true })
})

describe('the direct upload route stores the optimized original', () => {
  it('stores smaller bytes, capped to the delivery edge, and bills and records exactly those', async () => {
    const response = await upload(
      request('/api/media/upload', 'POST', {
        fileName: 'dock.jpg',
        contentType: 'image/jpeg',
        data: photo.toString('base64'),
      }),
    )
    expect(response.status).toBe(200)

    const stored = storedOriginal()
    expect(stored).toBeDefined()
    expect(stored!.length).toBeLessThan(photo.length)
    const pixels = await sharp(stored!).metadata()
    expect([pixels.width, pixels.height]).toEqual([2560, 1707])

    const document = writtenDocument()
    expect(document['sizeBytes']).toBe(stored!.length)
    expect([document['width'], document['height']]).toEqual([2560, 1707])
    expect(document['contentSha256']).toBe(sha256(stored!))
    expect(document['optimizedFrom']).toEqual({ sizeBytes: photo.length, width: 3000, height: 2000 })
    expect(counterIncrement()).toBe(stored!.length)

    // The details the drawer shows are read from the stored file: carried
    // over, with no location.
    const details = document['embeddedMetadata'] as { fields: Array<{ key: string; value?: string }> }
    expect(details.fields.find((field) => field.key === 'copyright')?.value).toBe('(c) Acme Builders')
    expect(details.fields.some((field) => field.key === 'gps')).toBe(false)

    // Generated from the stored bytes, and no display copy of a file that is one.
    const generated = mockGenerate.mock.calls[0]?.[0] as { buffer: Buffer; display: boolean }
    expect(generated.buffer).toBe(stored)
    expect(generated.display).toBe(false)

    // The takedown list is asked about the upload's own digest too.
    expect(mockQuarantine).toHaveBeenCalledWith(
      expect.objectContaining({ contentSha256: sha256(photo) }),
    )
  })

  it('stores a GIF byte for byte and asks for a display copy as before', async () => {
    const gif = await sharp({
      create: { width: 40, height: 40, channels: 3, background: '#336699' },
    })
      .gif()
      .toBuffer()
    const response = await upload(
      request('/api/media/upload', 'POST', {
        fileName: 'dot.gif',
        contentType: 'image/gif',
        data: gif.toString('base64'),
      }),
    )
    expect(response.status).toBe(200)
    expect(storedOriginal()?.equals(gif)).toBe(true)
    expect(writtenDocument()['optimizedFrom']).toBeUndefined()
    expect(writtenDocument()['sizeBytes']).toBe(gif.length)
  })
})

describe('the signed upload finalize stores the optimized original', () => {
  it('rewrites the object the browser PUT, and bills and records the rewritten bytes', async () => {
    mockState.objectBytes = photo
    mockState.objectType = 'image/jpeg'
    const response = await finalize(
      request('/api/media/upload-url', 'PATCH', { mediaId: 'media-1', fileName: 'dock.jpg' }),
    )
    expect(response.status).toBe(200)

    const stored = storedOriginal()
    expect(stored).toBeDefined()
    expect(stored!.length).toBeLessThan(photo.length)
    expect(mockState.objectBytes).toBe(stored)

    const document = writtenDocument()
    expect(document['sizeBytes']).toBe(stored!.length)
    expect(document['contentSha256']).toBe(sha256(stored!))
    expect(document['contentHash']).toBeDefined()
    expect(document['optimizedFrom']).toEqual({ sizeBytes: photo.length, width: 3000, height: 2000 })
    expect([document['width'], document['height']]).toEqual([2560, 1707])
    expect(counterIncrement()).toBe(stored!.length)

    // The bytes already in hand feed the variants; no second full download.
    const generated = mockGenerate.mock.calls[0]?.[0] as { buffer?: Buffer; display: boolean }
    expect(generated.buffer).toBe(stored)
    expect(generated.display).toBe(false)
    expect(mockQuarantine).toHaveBeenCalledWith(
      expect.objectContaining({ contentSha256: sha256(photo) }),
    )
  })
})

describe('compress on upload: the workspace setting and the per-upload switch (AGL-4259)', () => {
  const uploadPhoto = (extra: Record<string, unknown> = {}) =>
    upload(
      request('/api/media/upload', 'POST', {
        fileName: 'dock.jpg',
        contentType: 'image/jpeg',
        data: photo.toString('base64'),
        ...extra,
      }),
    )

  it('compresses by default, without asking the permission', async () => {
    expect((await uploadPhoto()).status).toBe(200)
    expect(storedOriginal()!.length).toBeLessThan(photo.length)
    expect(mockPermissionAsked).not.toHaveBeenCalled()
  })

  it('stores the upload byte for byte when the workspace turned it off, and keeps the display copy', async () => {
    mockState.billing = { plan: 'pro', compressImagesOnUpload: false }
    expect((await uploadPhoto()).status).toBe(200)
    expect(storedOriginal()!.equals(photo)).toBe(true)
    const document = writtenDocument()
    expect(document['optimizedFrom']).toBeUndefined()
    expect(document['sizeBytes']).toBe(photo.length)
    expect(counterIncrement()).toBe(photo.length)
    expect((mockGenerate.mock.calls[0]?.[0] as { display: boolean }).display).toBe(true)
  })

  it('honours optimize: false from a caller holding the permission, over an on workspace', async () => {
    mockState.mayUploadUncompressed = true
    expect((await uploadPhoto({ optimize: false })).status).toBe(200)
    expect(storedOriginal()!.equals(photo)).toBe(true)
    expect(writtenDocument()['optimizedFrom']).toBeUndefined()
    expect(counterIncrement()).toBe(photo.length)
    expect((mockGenerate.mock.calls[0]?.[0] as { display: boolean }).display).toBe(true)
  })

  it('ignores optimize: false from a caller without it: compressed, and still a 200', async () => {
    const response = await uploadPhoto({ optimize: false })
    expect(response.status).toBe(200)
    expect(mockPermissionAsked).toHaveBeenCalled()
    expect(storedOriginal()!.length).toBeLessThan(photo.length)
    expect(writtenDocument()['optimizedFrom']).toBeDefined()
  })

  it('compresses for anyone who asks, even with the workspace setting off', async () => {
    mockState.billing = { plan: 'pro', compressImagesOnUpload: false }
    expect((await uploadPhoto({ optimize: true })).status).toBe(200)
    expect(storedOriginal()!.length).toBeLessThan(photo.length)
  })

  it('the signed finalize honours it too, and leaves the object the browser PUT untouched', async () => {
    mockState.objectBytes = photo
    mockState.objectType = 'image/jpeg'
    mockState.mayUploadUncompressed = true
    const response = await finalize(
      request('/api/media/upload-url', 'PATCH', {
        mediaId: 'media-1',
        fileName: 'dock.jpg',
        optimize: false,
      }),
    )
    expect(response.status).toBe(200)
    expect(storedOriginal()).toBeUndefined()
    expect(mockState.objectBytes).toBe(photo)
    expect(writtenDocument()['sizeBytes']).toBe(photo.length)
    expect(writtenDocument()['optimizedFrom']).toBeUndefined()
  })

  it('replace honours it from a caller holding the permission, and ignores it from one without', async () => {
    mockState.mayUploadUncompressed = true
    const kept = await replace(
      request('/api/media/replace', 'POST', {
        mediaId: 'media-1',
        contentType: 'image/jpeg',
        fileName: 'dock.jpg',
        data: photo.toString('base64'),
        optimize: false,
      }),
    )
    expect(kept.status).toBe(200)
    expect(storedOriginal()!.equals(photo)).toBe(true)
    expect(writtenDocument()['sizeBytes']).toBe(photo.length)
    expect(writtenDocument()['optimizedFrom']).toEqual({ __delete: true })

    jest.clearAllMocks()
    mockState.mayUploadUncompressed = false
    const compressed = await replace(
      request('/api/media/replace', 'POST', {
        mediaId: 'media-1',
        contentType: 'image/jpeg',
        fileName: 'dock.jpg',
        data: photo.toString('base64'),
        optimize: false,
      }),
    )
    expect(compressed.status).toBe(200)
    expect(storedOriginal()!.length).toBeLessThan(photo.length)
    expect(writtenDocument()['optimizedFrom']).toEqual(
      expect.objectContaining({ sizeBytes: photo.length }),
    )
  })
})
