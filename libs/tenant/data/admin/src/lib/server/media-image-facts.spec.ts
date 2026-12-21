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
 * What a store photo is told about its library document: the version that
 * makes its URL the one the browser keeps, and its width. Pinned against the
 * same verdict the CDN and the page composition reach, so a storefront never
 * names a version for a file its own URL refuses.
 */

const mockDocs = new Map<string, Record<string, unknown>>()
const mockGetAll = jest.fn()

jest.mock('./firebase-admin', () => ({
  firebaseAdmin: {
    app: () => ({
      firestore: () => ({
        doc: (path: string) => ({ path }),
        getAll: (...args: unknown[]) => mockGetAll(...args),
      }),
    }),
  },
}))

import { resolveMediaSrc } from '@aglyn/aglyn/app-utils/media-ref'
import {
  MEDIA_IMAGE_FACTS_PER_READ,
  readMediaImageFacts,
} from './media-image-facts'

const HASH = 'aee020b6cd28ba74'

const pathsRead = (call: unknown[]) =>
  call
    .filter((arg): arg is { path: string } =>
      typeof (arg as { path?: unknown })?.path === 'string',
    )
    .map((arg) => arg.path)

beforeEach(() => {
  mockDocs.clear()
  mockGetAll.mockReset()
  mockGetAll.mockImplementation(async (...args: unknown[]) =>
    pathsRead(args).map((path) => {
      const data = mockDocs.get(path)
      return { exists: data !== undefined, get: (field: string) => data?.[field] }
    }),
  )
})

describe('readMediaImageFacts', () => {
  it('answers each stored spelling of a site photo in one projected read', async () => {
    mockDocs.set('hosts/site1/media/photo1', { contentHash: HASH, width: 449 })
    const values = [
      'media:site1/photo1',
      '/api/media/cdn/site1/photo1',
      'https://shop.aglyn.app/api/media/cdn/site1/photo1?w=960',
    ]
    const facts = await readMediaImageFacts({ hostId: 'site1', values })
    expect(mockGetAll).toHaveBeenCalledTimes(1)
    expect(pathsRead(mockGetAll.mock.calls[0])).toEqual(['hosts/site1/media/photo1'])
    expect(mockGetAll.mock.calls[0].at(-1)).toEqual({
      fieldMask: expect.arrayContaining(['contentHash', 'width', 'deletedAt', 'private']),
    })
    for (const value of values) {
      expect(facts.get(value)).toEqual({ version: HASH, width: 449 })
    }
  })

  it('gives nothing for a deleted, private, or other site’s photo', async () => {
    mockDocs.set('hosts/site1/media/gone', { contentHash: HASH, deletedAt: 1 })
    mockDocs.set('hosts/site1/media/secret', { contentHash: HASH, private: true })
    mockDocs.set('orgs/acme/media/shared', {
      contentHash: HASH,
      visibleTo: ['other-site'],
      scopeMode: 'selected',
    })
    const facts = await readMediaImageFacts({
      hostId: 'site1',
      values: [
        '/api/media/cdn/site1/gone',
        '/api/media/cdn/site1/secret',
        'media:org:acme/shared',
      ],
    })
    expect(facts.size).toBe(0)
  })

  it('leaves a hotlinked photo alone and reads nothing for it', async () => {
    const facts = await readMediaImageFacts({
      hostId: 'site1',
      values: ['https://cdn.shopify.com/s/files/photo.jpg', '', null, undefined],
    })
    expect(facts.size).toBe(0)
    expect(mockGetAll).not.toHaveBeenCalled()
  })

  it('keeps the stable URL when a read fails', async () => {
    mockGetAll.mockRejectedValueOnce(new Error('unavailable'))
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    const facts = await readMediaImageFacts({
      hostId: 'site1',
      values: ['/api/media/cdn/site1/photo1'],
    })
    expect(facts.size).toBe(0)
    error.mockRestore()
  })

  it('names nothing it cannot put in a URL', async () => {
    mockDocs.set('hosts/site1/media/odd', { contentHash: 'not a hash!', width: -3 })
    const facts = await readMediaImageFacts({
      hostId: 'site1',
      values: ['/api/media/cdn/site1/odd'],
    })
    expect(facts.size).toBe(0)
  })

  it('stops at the per-read cap', async () => {
    const values = Array.from(
      { length: MEDIA_IMAGE_FACTS_PER_READ + 5 },
      (_, index) => `/api/media/cdn/site1/p${index}`,
    )
    await readMediaImageFacts({ hostId: 'site1', values })
    expect(pathsRead(mockGetAll.mock.calls[0])).toHaveLength(MEDIA_IMAGE_FACTS_PER_READ)
  })

  it('gives a version the resolver turns into the versioned URL', async () => {
    mockDocs.set('hosts/site1/media/photo1', { contentHash: HASH })
    const value = '/api/media/cdn/site1/photo1'
    const facts = await readMediaImageFacts({ hostId: 'site1', values: [value] })
    expect(
      resolveMediaSrc(value, { hostId: 'site1', version: facts.get(value)?.version }),
    ).toMatch(new RegExp(`^/api/media/cdn/site1/photo1\\?v=${HASH}\\.\\d+$`))
  })
})
