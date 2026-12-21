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

/**
 * A product page's photos take their library documents' versions, read once
 * for the gallery and every variant's picture.
 */

const mockRead = jest.fn()
jest.mock('@aglyn/tenant-data-admin/server/media-image-facts', () => ({
  readMediaImageFacts: (options: unknown) => mockRead(options),
}))
jest.mock('@aglyn/tenant-data-admin', () => ({ firebaseAdmin: {} }))

import { type PublicProductDetail, withProductImageFacts } from './product'

const detail = (overrides: Partial<PublicProductDetail> = {}): PublicProductDetail => ({
  id: 'p1',
  name: 'Tin',
  slug: 'tin',
  type: 'physical',
  mediaUrls: ['/api/media/cdn/h1/a'],
  options: [],
  variants: [
    { id: 'v1', priceUsd: 5, soldOut: false, imageUrl: '/api/media/cdn/h1/b' },
    { id: 'v2', priceUsd: 5, soldOut: false },
  ],
  ...overrides,
})

beforeEach(() => mockRead.mockReset())

describe('withProductImageFacts', () => {
  it('reads the gallery and the variants’ pictures in one call', async () => {
    mockRead.mockResolvedValue(new Map([['/api/media/cdn/h1/a', { version: 'aee020b6cd28ba74', width: 900 }]]))
    const out = await withProductImageFacts('h1', detail())
    expect(mockRead).toHaveBeenCalledTimes(1)
    expect(mockRead.mock.calls[0][0]).toMatchObject({ hostId: 'h1' })
    expect([...mockRead.mock.calls[0][0].values]).toEqual([
      '/api/media/cdn/h1/a',
      '/api/media/cdn/h1/b',
      undefined,
    ])
    expect(out.mediaFacts).toEqual({ '/api/media/cdn/h1/a': { version: 'aee020b6cd28ba74', width: 900 } })
  })

  it('returns the detail unchanged when nothing answers', async () => {
    mockRead.mockResolvedValue(new Map())
    const input = detail()
    expect(await withProductImageFacts('h1', input)).toBe(input)
  })

  it('reads nothing for a product with no photos', async () => {
    const input = detail({ mediaUrls: [], variants: [{ id: 'v1', priceUsd: 5, soldOut: false }] })
    expect(await withProductImageFacts('h1', input)).toBe(input)
    expect(mockRead).not.toHaveBeenCalled()
  })
})
