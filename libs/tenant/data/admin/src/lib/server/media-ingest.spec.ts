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
 * `addMediaToLibrary` (AGL-4265): the v1 API's media create, callable from
 * outside the console. Run against the REAL allow-list, size cap, structural
 * inspector, plan table, storage band and gate; Storage, Firestore, the
 * takedown ledger, the optimizer and the CDN copies are faked.
 */
import { directUploadMaxBytes } from '@aglyn/aglyn/app-utils/media-upload-limits'
import {
  addMediaToLibrary,
  type MediaIngestAdded,
  type MediaIngestScope,
} from './media-ingest'

const mockState: {
  objects: Map<string, { bytes: number; contentType?: string; metadata?: unknown }>
  docs: Map<string, Record<string, unknown>>
  counterSets: Array<{ path: string; data: Record<string, unknown>; options: unknown }>
  usedBytes: number
  quarantined: boolean
  deliveryCopies: unknown[]
} = {
  objects: new Map(),
  docs: new Map(),
  counterSets: [],
  usedBytes: 0,
  quarantined: false,
  deliveryCopies: [],
}

jest.mock('./firebase-admin', () => {
  const bucket = {
    name: 'test-bucket',
    file: (path: string) => ({
      save: async (bytes: Buffer, options: { contentType?: string; metadata?: unknown }) => {
        mockState.objects.set(path, {
          bytes: bytes.length,
          contentType: options?.contentType,
          metadata: options?.metadata,
        })
      },
    }),
  }
  const firebaseAdmin = {
    app: () => ({ storage: () => ({ bucket: () => bucket }) }),
    firestore: { FieldValue: { increment: (n: number) => ({ increment: n }) } },
  }
  return { __esModule: true, firebaseAdmin, default: firebaseAdmin }
})

jest.mock('firebase-admin/firestore', () => ({
  __esModule: true,
  Timestamp: { now: () => 'NOW' },
}))

jest.mock('./media-quarantine', () => ({
  __esModule: true,
  getMediaQuarantine: async () =>
    mockState.quarantined ? { reason: 'dmca', status: 'active' } : null,
}))

// The optimizer as a pass-through: `media-original.spec.ts` covers it.
jest.mock('./media-original', () => ({
  __esModule: true,
  optimizeMediaOriginal: async ({ buffer }: { buffer: Buffer }) => ({ buffer }),
  mediaOriginalWantsDisplayCopy: (from: unknown) => !from,
  uploadedOriginalQuarantineKeys: () => null,
}))

jest.mock('./media-variants', () => ({
  __esModule: true,
  generateMediaVariants: async () => ({ variants: [320] }),
  mediaVariantDocFields: (outcome: { variants: number[] }) => ({ variants: outcome.variants }),
}))

jest.mock('./media-embedded', () => ({
  __esModule: true,
  embeddedMetadataAtIngress: async () => null,
}))

jest.mock('./media-delivery-copies', () => ({
  __esModule: true,
  scheduleMediaDeliveryCopies: (input: unknown) => {
    mockState.deliveryCopies.push(input)
    return false
  },
}))

jest.mock('./media-scope', () => ({
  __esModule: true,
  folderStoragePath: async () => '',
  mediaCdnPathCreateField: (options: { cdnScope: string; mediaId: string; isPrivate: boolean }) =>
    options.isPrivate ? {} : { cdnPath: `/api/media/cdn/${options.cdnScope}/${options.mediaId}` },
}))

/** A 1×1 PNG, which the real structural inspector accepts. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function docRef(path: string): unknown {
  return {
    id: path.split('/').pop(),
    path,
    collection: (name: string) => ({
      doc: (id: string) => {
        const child = `${path}/${name}/${id}`
        return {
          ...(docRef(child) as object),
          create: async (data: Record<string, unknown>) => {
            if (mockState.docs.has(child)) throw new Error('ALREADY_EXISTS')
            mockState.docs.set(child, data)
          },
          set: async (data: Record<string, unknown>, options: unknown) => {
            mockState.counterSets.push({ path: child, data, options })
          },
          get: async () => ({ get: (field: string) => (field === 'bytes' ? mockState.usedBytes : undefined) }),
        }
      },
    }),
  }
}

const firestore = {
  collection: (name: string) => ({ doc: (id: string) => docRef(`${name}/${id}`) }),
  // `resolveOrgMediaBand` reads every library's counter in one `getAll`.
  getAll: async (...refs: Array<{ path: string }>) =>
    refs.map((ref) => ({
      get: (field: string) =>
        field === 'bytes' && ref.path === 'hosts/host-1/counters/media'
          ? mockState.usedBytes
          : undefined,
    })),
} as unknown as FirebaseFirestore.Firestore

const scope: MediaIngestScope = {
  collection: 'hosts',
  base: 'hosts/host-1',
  hostId: 'host-1',
  cdnScope: 'host-1',
}

function add(overrides: Partial<Parameters<typeof addMediaToLibrary>[0]> = {}) {
  return addMediaToLibrary({
    firestore,
    org: { plan: 'free', hosts: { 'host-1': true } } as never,
    orgId: 'org-1',
    scope,
    scopeRef: docRef('hosts/host-1') as FirebaseFirestore.DocumentReference,
    bytes: PNG,
    contentType: 'image/png',
    fileName: 'product.png',
    uploadedBy: 'woocommerce:conn-1',
    optimize: true,
    ...overrides,
  })
}

beforeEach(() => {
  mockState.objects.clear()
  mockState.docs.clear()
  mockState.counterSets = []
  mockState.usedBytes = 0
  mockState.quarantined = false
  mockState.deliveryCopies = []
  process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET = 'test-bucket'
})

describe('addMediaToLibrary (AGL-4265)', () => {
  it('refuses a type outside the allow-list with the API code, writing nothing', async () => {
    const result = await add({
      bytes: Buffer.from('MZ fake'),
      contentType: 'application/x-msdownload',
      fileName: 'setup.exe',
    })
    expect(result).toMatchObject({ ok: false, status: 415, code: 'unsupported_media_type' })
    expect(mockState.objects.size).toBe(0)
    expect(mockState.docs.size).toBe(0)
  })

  it('refuses audio and video, which need checks only their own routes make', async () => {
    const result = await add({
      bytes: Buffer.alloc(64),
      contentType: 'video/mp4',
      fileName: 'clip.mp4',
    })
    expect(result).toMatchObject({ ok: false, status: 415, code: 'unsupported_media_type' })
    expect(mockState.docs.size).toBe(0)
  })

  it('refuses bytes over the type cap, measured on the bytes', async () => {
    const max = Number(directUploadMaxBytes('image/png'))
    const big = Buffer.concat([PNG, Buffer.alloc(max)])
    const result = await add({ bytes: big })
    expect(result).toMatchObject({ ok: false, status: 413, code: 'file_too_large' })
    expect(mockState.objects.size).toBe(0)
  })

  it('refuses bytes that are not what the type claims', async () => {
    const result = await add({ bytes: Buffer.from('not a png at all, just text') })
    expect(result).toMatchObject({ ok: false, status: 415 })
    expect(mockState.docs.size).toBe(0)
  })

  it('refuses a file on the takedown ledger', async () => {
    mockState.quarantined = true
    const result = await add()
    expect(result).toMatchObject({ ok: false, status: 451, code: 'media_quarantined' })
    expect(mockState.objects.size).toBe(0)
  })

  it('refuses past the org-wide storage band on a plan with no meter', async () => {
    mockState.usedBytes = 250 * 1024 * 1024
    const result = await add()
    expect(result).toMatchObject({ ok: false, status: 403, code: 'storage_quota' })
    expect(mockState.docs.size).toBe(0)
    expect(mockState.counterSets).toEqual([])
  })

  it('stores the object, creates the document and increments the counter', async () => {
    const result = await add({ alt: 'A red bike', folderId: null })
    expect(result).toMatchObject({ ok: true, contentType: 'image/png', sizeBytes: PNG.length })
    const added = result as MediaIngestAdded
    const { mediaId } = added
    const objectPath = `hosts/host-1/media/${mediaId}`
    expect(result).toMatchObject({ storagePath: objectPath })
    expect(added.url).toMatch(
      new RegExp(
        `^https://firebasestorage\\.googleapis\\.com/v0/b/test-bucket/o/${encodeURIComponent(objectPath)}\\?alt=media&token=`,
      ),
    )

    const object = mockState.objects.get(objectPath)
    expect(object).toMatchObject({ bytes: PNG.length, contentType: 'image/png' })
    expect(object?.metadata).toMatchObject({
      cacheControl: 'public, max-age=31536000, immutable',
      metadata: { firebaseStorageDownloadTokens: expect.any(String) },
    })

    const doc = mockState.docs.get(`hosts/host-1/media/${mediaId}`)
    expect(doc).toMatchObject({
      fileName: 'product.png',
      contentType: 'image/png',
      sizeBytes: PNG.length,
      url: added.url,
      storagePath: objectPath,
      folderId: null,
      width: 1,
      height: 1,
      alt: 'A red bike',
      contentHash: expect.stringMatching(/^[0-9a-f]{16}$/),
      contentSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      uploadedBy: 'woocommerce:conn-1',
      createdAt: 'NOW',
    })
    // The plan has the CDN and the file is public: its copies and its path.
    expect(doc?.variants).toEqual([320])
    expect(doc?.cdnPath).toBe(`/api/media/cdn/host-1/${mediaId}`)
    expect(result).toMatchObject({ cdnPath: `/api/media/cdn/host-1/${mediaId}` })
    expect(doc).not.toHaveProperty('visibleTo')
    expect(doc).not.toHaveProperty('private')

    expect(mockState.counterSets).toEqual([
      {
        path: 'hosts/host-1/counters/media',
        data: { bytes: { increment: PNG.length }, count: { increment: 1 } },
        options: { merge: true },
      },
    ])
    expect(mockState.deliveryCopies).toEqual([
      expect.objectContaining({ mediaId, contentType: 'image/png' }),
    ])
  })

  it('makes a private file no CDN copies and no CDN path', async () => {
    const result = await add({ isPrivate: true })
    const { mediaId } = result as MediaIngestAdded
    const doc = mockState.docs.get(`hosts/host-1/media/${mediaId}`)
    expect(doc).toMatchObject({ private: true, variants: [] })
    expect(doc).not.toHaveProperty('cdnPath')
  })

  it('gives a file in the org library its scope token', async () => {
    const result = await add({
      scope: { collection: 'orgs', base: 'orgs/org-1', hostId: null, cdnScope: 'org:org-1' },
      scopeRef: docRef('orgs/org-1') as FirebaseFirestore.DocumentReference,
    })
    const { mediaId } = result as MediaIngestAdded
    expect(mockState.docs.get(`orgs/org-1/media/${mediaId}`)).toHaveProperty('visibleTo')
  })
})
