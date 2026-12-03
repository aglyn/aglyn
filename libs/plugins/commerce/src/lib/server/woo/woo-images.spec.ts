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
 *
 * @jest-environment node
 */

import { copyWooImages, libraryImageUrls, storeOwnImage, wooImageFileName, wooImageKey } from './woo-images'

const fakeFirestore = { collection: () => ({ doc: () => ({}) }) }
const ctx = {
  hostId: 'h1',
  origin: 'https://shop.example',
  grantId: 'grant_1',
  api: { firestore: fakeFirestore, org: {}, orgId: 'o1' },
} as never

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

function harness(overrides: { contentType?: string; status?: number; refusal?: boolean } = {}) {
  const fetched: string[] = []
  const added: Array<Record<string, unknown>> = []
  let stored: Record<string, { src: string; address: string; atMs: number }> = {}
  const deps = {
    fetchBytes: (async (url: string) => {
      fetched.push(url)
      return { ok: true, status: overrides.status ?? 200, contentType: overrides.contentType ?? 'image/jpeg', bytes: jpeg }
    }) as never,
    addMedia: (async (input: Record<string, unknown>) => {
      added.push(input)
      return overrides.refusal
        ? { ok: false, status: 403, code: 'storage_quota', message: 'full' }
        : { ok: true, mediaId: `m${added.length}`, url: 'https://storage/x', cdnPath: `/api/media/cdn/h1/m${added.length}`, storagePath: 'p', contentType: 'image/jpeg', sizeBytes: 7 }
    }) as never,
    readCopies: async () => ({ ...stored }),
    writeCopies: async (copies: typeof stored) => {
      stored = copies
    },
    now: () => 1000,
  }
  return { deps, fetched, added, stored: () => stored }
}

describe('an app’s product images, copied into the site’s library', () => {
  it('copies an outside picture into the site library and answers its library address', async () => {
    const h = harness()
    const answers = await copyWooImages(ctx, 'Black Tee', ['https://cdn.app.example/tee.png'], h.deps)
    expect(answers.get('https://cdn.app.example/tee.png')).toBe('/api/media/cdn/h1/m1')
    expect(h.added[0]).toMatchObject({ orgId: 'o1', contentType: 'image/jpeg', fileName: 'Black-Tee-1.jpg', uploadedBy: 'woo:grant_1', scope: { collection: 'hosts', hostId: 'h1' } })
    expect(h.stored()[wooImageKey('https://cdn.app.example/tee.png')]?.address).toBe('/api/media/cdn/h1/m1')
  })

  it('adds no second copy when the app sends the same picture again', async () => {
    const h = harness()
    await copyWooImages(ctx, 'Tee', ['https://cdn.app.example/tee.png'], h.deps)
    const again = await copyWooImages(ctx, 'Tee', ['https://cdn.app.example/tee.png'], h.deps)
    expect(again.get('https://cdn.app.example/tee.png')).toBe('/api/media/cdn/h1/m1')
    expect(h.fetched).toHaveLength(1)
    expect(h.added).toHaveLength(1)
  })

  it('keeps the store’s own addresses as they are, absolute ones made site-relative', async () => {
    const h = harness()
    const answers = await copyWooImages(ctx, 'Tee', ['https://shop.example/api/media/cdn/h1/m9', '/api/media/cdn/h1/m8'], h.deps)
    expect(answers.get('https://shop.example/api/media/cdn/h1/m9')).toBe('/api/media/cdn/h1/m9')
    expect(answers.get('/api/media/cdn/h1/m8')).toBe('/api/media/cdn/h1/m8')
    expect(h.fetched).toHaveLength(0)
  })

  it('leaves out what is not a picture, what its host refuses, and what the library refuses', async () => {
    for (const overrides of [{ contentType: 'text/html' }, { status: 403 }, { refusal: true }]) {
      const h = harness(overrides)
      const answers = await copyWooImages(ctx, 'Tee', ['https://cdn.app.example/a.png'], h.deps)
      expect(answers.get('https://cdn.app.example/a.png')).toBeNull()
      expect(Object.keys(h.stored())).toHaveLength(0)
    }
  })

  it('names the store’s own addresses and the copy’s file', () => {
    expect(storeOwnImage('https://elsewhere.example/a.png', 'https://shop.example')).toBeNull()
    expect(storeOwnImage('//elsewhere.example/a.png', 'https://shop.example')).toBeNull()
    expect(wooImageFileName('', 0, 'image/webp')).toBe('product-1.webp')
  })
})

describe('libraryImageUrls', () => {
  const origin = 'https://shop.aglyn.app'
  it('writes each library address on the store origin, since a product takes http(s) URLs only', () => {
    const copies = new Map<string, string | null>([
      ['https://cdn.example.com/a.png', '/api/media/cdn/host1/m1'],
      ['https://cdn.example.com/b.png', 'https://shop.aglyn.app/api/media/cdn/host1/m2'],
    ])
    expect(libraryImageUrls(['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png'], copies, origin)).toEqual([
      'https://shop.aglyn.app/api/media/cdn/host1/m1',
      'https://shop.aglyn.app/api/media/cdn/host1/m2',
    ])
  })
  it('drops a source with no copy and writes each picture once, in order', () => {
    const copies = new Map<string, string | null>([
      ['a', '/api/media/cdn/host1/m1'],
      ['b', null],
      ['c', '/api/media/cdn/host1/m1'],
    ])
    expect(libraryImageUrls(['a', 'b', 'c'], copies, origin)).toEqual(['https://shop.aglyn.app/api/media/cdn/host1/m1'])
  })
})
