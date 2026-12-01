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

import { gridImageSizes, storeImageSizing } from './store-image-sizing'

describe('storeImageSizing', () => {
  const cdn = '/api/media/cdn/K9QMps4bh0/imuM-ONth-'

  it('offers the resized WebP copies of one of our photos', () => {
    const { srcSet, sizes } = storeImageSizing(cdn, '50vw')
    expect(sizes).toBe('50vw')
    expect(srcSet).toContain(`${cdn}?w=320 320w`)
    expect(srcSet).toContain(`${cdn}?w=640 640w`)
    // Never the bare url: that is the original upload.
    expect(srcSet?.split(', ').every((c) => c.includes('?w='))).toBe(true)
  })

  it('leaves a photo hosted elsewhere exactly as it was', () => {
    expect(storeImageSizing('https://example.com/a.jpg', '50vw')).toEqual({})
    expect(storeImageSizing(undefined, '50vw')).toEqual({})
  })
})

describe('gridImageSizes', () => {
  it('names one column of the grid at each width', () => {
    expect(gridImageSizes(3, 2)).toBe('(min-width: 900px) 34vw, 50vw')
    expect(gridImageSizes(4, 1)).toBe('(min-width: 900px) 25vw, 100vw')
  })
})
