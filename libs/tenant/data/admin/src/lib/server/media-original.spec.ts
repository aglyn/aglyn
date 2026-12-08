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
 * The stored original is the optimized file. Real `sharp` throughout, for the
 * reason `media-variants.encoder.spec.ts` gives: sizes, pixels and metadata
 * exist only in the encoded bytes.
 */

import { bytesReader, readMediaEmbeddedMetadata } from '@aglyn/aglyn/server'
import { MEDIA_DELIVERY_MAX_EDGE } from '@aglyn/aglyn/app-utils/media-ref'
import { loadSharp } from './media-variants'
import {
  embeddedCarryPatch,
  MEDIA_ORIGINAL_MAX_EDGE,
  optimizeMediaOriginal,
} from './media-original'

let sharp: any

beforeAll(async () => {
  sharp = await loadSharp()
})

/** A smooth picture with some grain, as a photo is. */
function photoPixels(width: number, height: number, channels = 3): Buffer {
  const pixels = Buffer.alloc(width * height * channels)
  let seed = 11
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * channels
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const grain = ((seed >> 16) & 15) - 8
      pixels[index] = Math.max(0, Math.min(255, Math.round((x * 255) / width) + grain))
      pixels[index + 1] = Math.max(0, Math.min(255, Math.round((y * 255) / height) + grain))
      pixels[index + 2] = Math.round((((x + y) % 600) * 255) / 600)
      if (channels === 4) pixels[index + 3] = Math.round((x * 255) / width)
    }
  }
  return pixels
}

/** A JPEG as a camera leaves it: quality 95, EXIF with a GPS position. */
async function cameraPhoto(width: number, height: number, orientation?: number): Promise<Buffer> {
  return sharp(photoPixels(width, height), { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 95 })
    .withMetadata({
      ...(orientation ? { orientation } : {}),
      exif: {
        IFD0: {
          Make: 'Acme Camera',
          Model: 'One',
          Artist: 'Jordan Lee',
          Copyright: '(c) Acme Builders',
        },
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

async function detailsOf(bytes: Buffer, contentType: string) {
  return readMediaEmbeddedMetadata({ contentType, reader: bytesReader(new Uint8Array(bytes)) })
}

// Every case here builds a multi-megapixel photo in a JS loop and runs it
// through sharp, twice or more. On a busy CI runner the first case, which also
// pays for loading sharp, ran past the 30 s default twice in a row and held a
// sign-in hotfix out of production (AGL-4275). The work is real; the limit was
// sized for unit tests that do none.
jest.setTimeout(120_000)

describe('optimizeMediaOriginal', () => {
  it('stores a camera JPEG upright, capped to the delivery edge, smaller, with its details but no GPS', async () => {
    // Orientation 6: the 3600x2000 sensor image is a 2000x3600 portrait.
    const upload = await cameraPhoto(3600, 2000, 6)
    const before = await detailsOf(upload, 'image/jpeg')
    expect(before?.fields.some((field) => field.key === 'gps')).toBe(true)

    const outcome = await optimizeMediaOriginal({ buffer: upload, contentType: 'image/jpeg' })
    expect(outcome.error).toBeUndefined()
    expect(outcome.buffer.length).toBeLessThan(upload.length)
    expect(outcome.optimizedFrom).toEqual({ sizeBytes: upload.length, width: 2000, height: 3600 })

    const stored = await sharp(outcome.buffer).metadata()
    expect(stored.format).toBe('jpeg')
    expect(MEDIA_ORIGINAL_MAX_EDGE).toBe(MEDIA_DELIVERY_MAX_EDGE)
    expect([stored.width, stored.height]).toEqual([1422, MEDIA_ORIGINAL_MAX_EDGE])
    expect([outcome.width, outcome.height]).toEqual([1422, MEDIA_ORIGINAL_MAX_EDGE])
    expect(stored.orientation ?? 1).toBe(1)

    const after = await detailsOf(outcome.buffer, 'image/jpeg')
    const keys = new Set(after?.fields.map((field) => field.key))
    expect(keys.has('gps')).toBe(false)
    expect(after?.fields.find((field) => field.key === 'copyright')?.value).toBe(
      '(c) Acme Builders',
    )
    expect(after?.fields.find((field) => field.key === 'creator')?.values).toEqual(['Jordan Lee'])
    expect(after?.fields.find((field) => field.key === 'make')?.value).toBe('Acme Camera')
  })

  it('holds nothing a display copy would remove except the details it chose to keep', async () => {
    const upload = await cameraPhoto(3200, 1800)
    const outcome = await optimizeMediaOriginal({ buffer: upload, contentType: 'image/jpeg' })
    expect(outcome.optimizedFrom).toBeDefined()
    const stored = await sharp(outcome.buffer).metadata()
    // Within the delivery edge, upright, and no EXIF block at all: the GPS
    // position and the camera's raw tags are gone. What remains is the XMP
    // the carried details were written into — which is why the upload
    // routes ask for no display copy of an optimized original.
    expect(Math.max(stored.width, stored.height)).toBeLessThanOrEqual(MEDIA_DELIVERY_MAX_EDGE)
    expect(stored.orientation ?? 1).toBe(1)
    expect(stored.exif).toBeUndefined()
    expect(stored.xmp).toBeDefined()
  })

  it('keeps a PNG lossless and its transparency intact', async () => {
    const [width, height] = [900, 600]
    const raw = photoPixels(width, height, 4)
    const upload = await sharp(raw, { raw: { width, height, channels: 4 } })
      .png({ compressionLevel: 1 })
      .toBuffer()
    const outcome = await optimizeMediaOriginal({ buffer: upload, contentType: 'image/png' })
    expect(outcome.buffer.length).toBeLessThan(upload.length)
    const stored = await sharp(outcome.buffer).metadata()
    expect(stored.format).toBe('png')
    expect(stored.hasAlpha).toBe(true)
    const pixels = await sharp(outcome.buffer).raw().toBuffer()
    expect(pixels.equals(raw)).toBe(true)
  })

  it('drops an alpha channel only when every pixel is opaque, changing no pixel', async () => {
    const [width, height] = [800, 500]
    const rgb = photoPixels(width, height, 3)
    const upload = await sharp(rgb, { raw: { width, height, channels: 3 } })
      .ensureAlpha()
      .png({ compressionLevel: 1 })
      .toBuffer()
    expect((await sharp(upload).metadata()).hasAlpha).toBe(true)
    const outcome = await optimizeMediaOriginal({ buffer: upload, contentType: 'image/png' })
    const stored = await sharp(outcome.buffer).metadata()
    expect(stored.hasAlpha).toBe(false)
    expect((await sharp(outcome.buffer).raw().toBuffer()).equals(rgb)).toBe(true)
  })

  it('caps an oversized PNG to the delivery edge', async () => {
    const [width, height] = [3000, 1000]
    const upload = await sharp(photoPixels(width, height), { raw: { width, height, channels: 3 } })
      .png({ compressionLevel: 1 })
      .toBuffer()
    const outcome = await optimizeMediaOriginal({ buffer: upload, contentType: 'image/png' })
    const stored = await sharp(outcome.buffer).metadata()
    expect([stored.width, stored.height]).toEqual([2560, 853])
    expect(outcome.optimizedFrom).toEqual({ sizeBytes: upload.length, width: 3000, height: 1000 })
  })

  it('re-encodes a heavy WebP smaller, still a WebP', async () => {
    const [width, height] = [1200, 800]
    const upload = await sharp(photoPixels(width, height), { raw: { width, height, channels: 3 } })
      .webp({ quality: 100 })
      .toBuffer()
    const outcome = await optimizeMediaOriginal({ buffer: upload, contentType: 'image/webp' })
    expect(outcome.buffer.length).toBeLessThan(upload.length)
    expect((await sharp(outcome.buffer).metadata()).format).toBe('webp')
  })

  it('stores the upload byte for byte when compression is off for it (AGL-4259)', async () => {
    const upload = await cameraPhoto(3000, 2000)
    const outcome = await optimizeMediaOriginal({
      buffer: upload,
      contentType: 'image/jpeg',
      enabled: false,
    })
    expect(outcome).toEqual({ buffer: upload })
    expect(outcome.buffer).toBe(upload)
  })

  it('never stores a larger file: an already-lean upload is kept byte for byte', async () => {
    const [width, height] = [400, 300]
    const upload = await sharp(photoPixels(width, height), { raw: { width, height, channels: 3 } })
      .jpeg({ quality: 40, mozjpeg: true })
      .toBuffer()
    const outcome = await optimizeMediaOriginal({ buffer: upload, contentType: 'image/jpeg' })
    expect(outcome.buffer).toBe(upload)
    expect(outcome.optimizedFrom).toBeUndefined()
    expect(outcome.error).toBeUndefined()
  })

  it.each([
    ['image/gif'],
    ['image/svg+xml'],
    ['application/pdf'],
    ['video/mp4'],
  ])('leaves %s alone without touching the encoder', async (contentType) => {
    const upload = Buffer.from('not decoded at all')
    const sharpThatThrows = () => {
      throw new Error('must not be called')
    }
    const outcome = await optimizeMediaOriginal({
      buffer: upload,
      contentType,
      sharp: sharpThatThrows as never,
    })
    expect(outcome).toEqual({ buffer: upload })
  })

  it('leaves an animated image alone, whose frames the encoder would flatten', async () => {
    const upload = Buffer.from('RIFF....WEBP')
    const animated = () => ({ metadata: async () => ({ pages: 2, width: 64, height: 64 }) })
    const outcome = await optimizeMediaOriginal({
      buffer: upload,
      contentType: 'image/webp',
      sharp: animated as never,
    })
    expect(outcome).toEqual({ buffer: upload })
  })

  it('stores the upload unchanged, and says why, when the encoder fails', async () => {
    const upload = Buffer.from('a declared JPEG that is not one')
    const outcome = await optimizeMediaOriginal({ buffer: upload, contentType: 'image/jpeg' })
    expect(outcome.buffer).toBe(upload)
    expect(outcome.optimizedFrom).toBeUndefined()
    expect(outcome.error).toMatch(/\S/)
  })
})

describe('embeddedCarryPatch', () => {
  it('carries editable canonical details, never GPS, never a technical reading or an "other" key', () => {
    expect(
      embeddedCarryPatch({
        version: 1,
        format: 'jpeg',
        writable: true,
        fields: [
          { key: 'title', label: 'Title', group: 'description', value: 'Dock', sources: [], editable: true },
          { key: 'keywords', label: 'Keywords', group: 'description', values: ['a', 'b'], sources: [], editable: true },
          { key: 'gps', label: 'GPS', group: 'location', value: '1,2', sources: [], editable: true },
          { key: 'iso', label: 'ISO', group: 'capture', value: '100', sources: [], editable: false },
          { key: 'xmp|urn:x|y', label: 'y', group: 'other', value: 'z', sources: [], editable: true },
        ] as never,
      }),
    ).toEqual({ title: 'Dock', keywords: ['a', 'b'] })
    expect(embeddedCarryPatch(null)).toEqual({})
  })
})
