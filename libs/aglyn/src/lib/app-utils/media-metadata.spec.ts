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

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  inheritedMediaAlt,
  intrinsicMediaSize,
  videoMediaProps,
  MEDIA_ALT_MAX_LENGTH,
  MEDIA_TAG_MAX_COUNT,
  mediaFilterKeys,
  mediaNameTokens,
  mediaKindOf,
  mediaOrientationOf,
  mediaSearchToken,
  normalizeMediaTags,
  readImageDimensions,
} from './media-metadata'

describe('normalizeMediaTags', () => {
  it('trims, lowercases, and dedupes', () => {
    expect(normalizeMediaTags(' Hero, hero , Product ')).toEqual([
      'hero',
      'product',
    ])
    expect(normalizeMediaTags(['A', 'a', ' b '])).toEqual(['a', 'b'])
  })

  it('drops empty/oversized tags and caps the count', () => {
    expect(normalizeMediaTags(['', 'x'.repeat(41)])).toEqual([])
    const many = Array.from({ length: 30 }, (_, index) => `tag${index}`)
    expect(normalizeMediaTags(many)).toHaveLength(MEDIA_TAG_MAX_COUNT)
  })
})

describe('readImageDimensions', () => {
  it('reads PNG IHDR dimensions', () => {
    const png = new Uint8Array(24)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    png.set([0x00, 0x00, 0x02, 0x80], 16) // width 640
    png.set([0x00, 0x00, 0x01, 0xe0], 20) // height 480
    expect(readImageDimensions(png)).toEqual({ width: 640, height: 480 })
  })

  it('reads GIF little-endian dimensions', () => {
    const gif = new Uint8Array(24)
    gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
    gif.set([0x20, 0x00, 0x10, 0x00], 6) // 32 x 16
    expect(readImageDimensions(gif)).toEqual({ width: 32, height: 16 })
  })

  it('reads JPEG SOF0 dimensions', () => {
    // SOI, APP0 (16 bytes), SOF0 with height 480 width 640.
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
      0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11,
      0x08, 0x01, 0xe0, 0x02, 0x80, 0x03,
    ])
    expect(readImageDimensions(jpeg)).toEqual({ width: 640, height: 480 })
  })

  it('returns null for unknown or truncated data', () => {
    expect(readImageDimensions(new Uint8Array(4))).toBeNull()
    expect(readImageDimensions(new Uint8Array(32))).toBeNull()
  })
})

/**
 * AGL-1896. The DAM has stored `alt` since AGL-173 and NOTHING read it back,
 * so every placement asked the author to type it again — the same logo on
 * eight pages needed its alt typed eight times, and in practice shipped
 * blank on the customer's published site.
 *
 * This is the one rule every placement surface calls. The assertions below
 * are deliberately about what it REFUSES to do, because a helper that
 * happily returns the asset's alt is trivial and useless — the whole risk is
 * that it overwrites something better, or invents something that was never
 * true of the image.
 */
describe('inheritedMediaAlt', () => {
  it('defaults a blank placement from the asset', () => {
    expect(
      inheritedMediaAlt({ placementAlt: '', assetAlt: 'Blue kettle on a hob' }),
    ).toBe('Blue kettle on a hob')
    expect(inheritedMediaAlt({ assetAlt: 'Blue kettle on a hob' })).toBe(
      'Blue kettle on a hob',
    )
    // Whitespace is blank. A field the author tabbed through is not an
    // override, and treating it as one is how this feature would quietly
    // do nothing for the people who most need it.
    expect(
      inheritedMediaAlt({ placementAlt: '   ', assetAlt: 'Blue kettle' }),
    ).toBe('Blue kettle')
  })

  /**
   * The override half of "default, with a per-placement override". Getting
   * this wrong is worse than not shipping the feature: the author's sentence
   * about THIS placement is better than the asset's generic one by
   * construction, and clobbering it destroys work with no undo.
   */
  it('never overwrites an alt the placement already has', () => {
    expect(
      inheritedMediaAlt({
        placementAlt: 'Our founder holding the first kettle',
        assetAlt: 'Blue kettle on a hob',
      }),
    ).toBeUndefined()
  })

  /**
   * `decorative` is the field AGL-1305 added to record "screen readers
   * should skip this", and `image.tsx` forces `alt=""` over any alt text
   * when it is on. Inheriting into such a node would put text on a node
   * whose renderer discards it — invisible in the output, and misleading to
   * the next author who opens the panel.
   */
  it('refuses when the placement has declared itself decorative', () => {
    expect(
      inheritedMediaAlt({
        placementAlt: '',
        decorative: true,
        assetAlt: 'Blue kettle on a hob',
      }),
    ).toBeUndefined()
    // Only an explicit true. `undefined` is "no opinion", not "decorative",
    // and a falsy check would have been the same bug in the other direction.
    expect(
      inheritedMediaAlt({ decorative: false, assetAlt: 'Blue kettle' }),
    ).toBe('Blue kettle')
    expect(
      inheritedMediaAlt({ decorative: undefined, assetAlt: 'Blue kettle' }),
    ).toBe('Blue kettle')
  })

  /**
   * Never a fabricated default — the standing rule for this whole change.
   * Nothing here has seen the image, so there is no honest description to
   * synthesise, and a file name is the tempting wrong answer: "IMG_4021.jpg"
   * announced by a screen reader is worse than the silence it replaced.
   */
  it('yields nothing for an asset with no alt of its own', () => {
    expect(inheritedMediaAlt({ assetAlt: undefined })).toBeUndefined()
    expect(inheritedMediaAlt({ assetAlt: '' })).toBeUndefined()
    expect(inheritedMediaAlt({ assetAlt: '   ' })).toBeUndefined()
    expect(inheritedMediaAlt({})).toBeUndefined()
  })

  /**
   * `undefined`, not `''`. The distinction is the reason every call site can
   * spread the result: on a besigner node `alt: ''` is itself an authored
   * value (a preset ships one), so a helper that returned `''` would have
   * callers writing "explicitly no alt" onto placements nobody had decided
   * about.
   *
   * Asserted on `Object.keys` rather than with `toEqual`, which treats an
   * undefined-valued property as absent and would pass against a spread that
   * writes `alt: undefined` into the node.
   */
  it('lets a caller omit the key entirely', () => {
    const props: Record<string, unknown> = { src: 'media:host-1/m-1' }
    const inherited = inheritedMediaAlt({ assetAlt: '' })
    const next = { ...props, ...(inherited ? { alt: inherited } : {}) }
    expect(Object.keys(next)).toEqual(['src'])
  })

  it('caps at the length the media library saves through', () => {
    const long = 'x'.repeat(MEDIA_ALT_MAX_LENGTH + 50)
    expect(inheritedMediaAlt({ assetAlt: long })).toHaveLength(
      MEDIA_ALT_MAX_LENGTH,
    )
  })

  it('ignores non-string inputs rather than stringifying them', () => {
    expect(inheritedMediaAlt({ assetAlt: 42 })).toBeUndefined()
    expect(inheritedMediaAlt({ assetAlt: null })).toBeUndefined()
    // A non-string placement value is not an override either, so the asset
    // still wins — the alternative is a numeric leftover silently blocking
    // every inherit on that node.
    expect(inheritedMediaAlt({ placementAlt: 0, assetAlt: 'Kettle' })).toBe(
      'Kettle',
    )
  })
})

/**
 * The pick-time copy that lets a published `<img>` reserve its box before the
 * bytes arrive (AGL-2486). Every rule here exists because breaking it is
 * worse than writing nothing: a lone dimension reserves the wrong shape, a
 * zero collapses the element, an undefined key strips a good pair on the next
 * pick, and a prop on an element that does not read it reaches the DOM.
 */
describe('intrinsicMediaSize', () => {
  const asset = { assetWidth: 1600, assetHeight: 900 }

  it('copies the pair for an element whose renderer reads it', () => {
    expect(
      intrinsicMediaSize({ componentId: 'image', propName: 'src', ...asset }),
    ).toEqual({ intrinsicWidth: 1600, intrinsicHeight: 900 })
  })

  it('writes nothing for an element that would spread it onto the DOM', () => {
    expect(
      intrinsicMediaSize({ componentId: 'avatar', propName: 'src', ...asset }),
    ).toEqual({})
  })

  it('writes nothing for an attribute that does not carry an image', () => {
    expect(
      intrinsicMediaSize({
        componentId: 'image',
        propName: 'posterSrc',
        ...asset,
      }),
    ).toEqual({})
  })

  it('refuses a half-known size rather than reserving the wrong shape', () => {
    expect(
      intrinsicMediaSize({
        componentId: 'image',
        propName: 'src',
        assetWidth: 1600,
      }),
    ).toEqual({})
  })

  it('refuses a zero or non-finite capture', () => {
    for (const [assetWidth, assetHeight] of [
      [0, 0],
      [1600, 0],
      [-4, 3],
      [Number.NaN, 900],
      [Number.POSITIVE_INFINITY, 900],
    ]) {
      expect(
        intrinsicMediaSize({
          componentId: 'image',
          propName: 'src',
          assetWidth,
          assetHeight,
        }),
      ).toEqual({})
    }
  })

  it('never returns a present key holding undefined', () => {
    // `updateNodeProps` REPLACES the props object, so a key spread in with an
    // undefined value would clear a pair an earlier pick stored correctly.
    const result = intrinsicMediaSize({
      componentId: 'image',
      propName: 'src',
      assetWidth: undefined,
      assetHeight: 900,
    })
    expect(Object.keys(result)).toEqual([])
  })

  it('tolerates being called with nothing at all', () => {
    expect(intrinsicMediaSize({})).toEqual({})
  })

  it('leaves a video to videoMediaProps (AGL-2749)', () => {
    // Not an oversight: `width`/`height` are read from the bytes by the
    // server and are absent on every video, so a video that came through
    // here would silently get nothing while looking like it was handled.
    expect(
      intrinsicMediaSize({
        componentId: 'video',
        propName: 'src',
        assetWidth: 1920,
        assetHeight: 1080,
      }),
    ).toEqual({})
  })
})

describe('videoMediaProps', () => {
  const video = { durationMs: 63_000, width: 1920, height: 1080 }
  const asset = { assetVideo: video, assetPoster: { width: 1920, height: 1080, variants: [320] } }
  const forVideo = (extra: Record<string, unknown> = {}) =>
    videoMediaProps({
      componentId: 'video',
      propName: 'src',
      ...asset,
      ...extra,
    })

  it('carries the running time, the pixel pair and the poster flag', () => {
    expect(forVideo()).toEqual({
      durationSeconds: 63,
      intrinsicWidth: 1920,
      intrinsicHeight: 1080,
      posterFromSource: true,
    })
  })

  it('stores the duration in SECONDS, because that is what an author types', () => {
    expect(forVideo({ assetVideo: { ...video, durationMs: 90_500 } })).toMatchObject(
      { durationSeconds: 91 },
    )
  })

  it('never rounds a sub-second clip down to no duration at all', () => {
    expect(forVideo({ assetVideo: { ...video, durationMs: 400 } })).toMatchObject(
      { durationSeconds: 1 },
    )
  })

  it('refuses a partial record whole, the way the DAM validator does', () => {
    // A duration with no dimensions is worse than none: the schema would
    // carry a `duration` and no shape, and the player would reserve no box.
    expect(forVideo({ assetVideo: { durationMs: 63_000 } })).toEqual({
      posterFromSource: true,
    })
    expect(forVideo({ assetVideo: { ...video, width: 0 } })).toEqual({
      posterFromSource: true,
    })
  })

  it('records the poster as a FLAG, never as a url', () => {
    // The url is derivable from `src` by anybody; only the document knows
    // whether it resolves to anything, and a 404 in an `<img>` is a broken
    // image rather than a graceful degradation.
    expect(forVideo().posterFromSource).toBe(true)
    expect(forVideo({ assetPoster: undefined })).not.toHaveProperty(
      'posterFromSource',
    )
  })

  it('writes nothing for an element that would spread it onto the DOM', () => {
    expect(
      videoMediaProps({ componentId: 'image', propName: 'src', ...asset }),
    ).toEqual({})
  })

  it('writes nothing for an attribute that does not carry a video', () => {
    expect(
      videoMediaProps({ componentId: 'video', propName: 'poster', ...asset }),
    ).toEqual({})
  })

  it('writes nothing for an asset the DAM never probed', () => {
    // A video uploaded before AGL-2742 has neither record, and the element
    // falls back to what its author set — which is the resting state, not a
    // degraded one.
    expect(videoMediaProps({ componentId: 'video', propName: 'src' })).toEqual(
      {},
    )
  })

  it('never returns a present key holding undefined', () => {
    const result = videoMediaProps({
      componentId: 'video',
      propName: 'src',
      assetVideo: undefined,
      assetPoster: undefined,
    })
    expect(Object.keys(result)).toEqual([])
  })

  it('tolerates being called with nothing at all', () => {
    expect(videoMediaProps({})).toEqual({})
  })
})

/**
 * The fields the media library filters, sorts and searches by (AGL-3327).
 * The worked examples live in a JSON file the script-side restatement
 * (`tools/scripts/lib/media-filter-keys.mjs`, which the backfill and every
 * seed write through) is held to as well, so the two cannot stamp a key
 * differently.
 */
const fixtures = JSON.parse(
  readFileSync(
    join(__dirname, '../../../../../tools/scripts/lib/media-filter-keys.fixtures.json'),
    'utf8',
  ),
) as {
  kinds: Array<{ contentType: string | null; kind: string }>
  orientations: Array<{ media: Record<string, unknown>; orientation: string | null }>
  keys: Array<{ media: Record<string, unknown>; keys: Record<string, unknown> }>
}

describe('mediaFilterKeys (AGL-3327)', () => {
  it.each(fixtures.kinds)('files $contentType as $kind', ({ contentType, kind }) => {
    expect(mediaKindOf(contentType)).toBe(kind)
  })

  it.each(fixtures.orientations)('orients $media as $orientation', ({ media, orientation }) => {
    expect(mediaOrientationOf(media)).toBe(orientation)
  })

  it.each(fixtures.keys)('stamps $media.fileName', ({ media, keys }) => {
    expect(mediaFilterKeys(media)).toEqual(keys)
  })

  it('THE CONTROL: the fixtures are not empty', () => {
    expect(fixtures.kinds.length && fixtures.orientations.length && fixtures.keys.length).toBeTruthy()
  })

  it('splits a file name at every separator, never keeping a joined word', () => {
    const keys = mediaFilterKeys({ fileName: 'Hero-Banner_2x.PNG' })
    expect(keys.nameTokens).toEqual(expect.arrayContaining(['hero', 'banner', '2x', 'png']))
    expect(keys.nameTokens).not.toContain('hero-banner')
  })

  it('asks for the token a stored name holds, one word, capped', () => {
    expect(mediaSearchToken('Banner ads')).toBe('banner')
    expect(mediaSearchToken('hero-banner')).toBe('hero')
    expect(mediaSearchToken('supercalifragilistic')).toBe('supercalifra')
    const stored = mediaFilterKeys({ fileName: 'supercalifragilistic.jpg' }).nameTokens
    expect(stored).toContain(mediaSearchToken('supercalifragilistic'))
    expect(mediaSearchToken('   ')).toBe('')
  })
})

describe('a file is found by what it says about itself (AGL-3339)', () => {
  const details = (sha: string, fields: Array<Record<string, unknown>>) => ({
    version: 1,
    format: 'jpeg',
    contentSha256: sha,
    fields,
  })
  const harbor = details('s1', [
    { key: 'title', label: 'Title', group: 'description', value: 'Harbor at dawn' },
    { key: 'keywords', label: 'Keywords', group: 'description', values: ['boats', 'fog'] },
    { key: 'gpsLatitude', label: 'Latitude', group: 'location', value: '41.2' },
  ])

  it('searches the title and keywords after the name, and never the GPS', () => {
    const tokens = mediaNameTokens('IMG_2041.jpg', harbor, 's1')
    expect(tokens.slice(0, 3)).toEqual(['i', 'im', 'img'])
    expect(tokens).toEqual(expect.arrayContaining(['harbor', 'dawn', 'boats', 'fog']))
    expect(tokens).not.toContain('41')
  })

  it('reads nothing from details that describe other bytes', () => {
    expect(mediaNameTokens('IMG_2041.jpg', harbor, 'another-digest')).toEqual(
      mediaNameTokens('IMG_2041.jpg', null, 'another-digest'),
    )
  })

  it('keeps the name whole when the details would overrun the budget', () => {
    const long = details('s2', [
      {
        key: 'description',
        label: 'Description',
        group: 'description',
        value: Array.from({ length: 80 }, (_, at) => `w${at}xyzq`).join(' '),
      },
    ])
    const name = mediaNameTokens('quarterly-report.pdf')
    const tokens = mediaNameTokens('quarterly-report.pdf', long, 's2')
    expect(tokens).toHaveLength(120)
    expect(tokens.slice(0, name.length)).toEqual(name)
  })

  it('is what mediaFilterKeys stores', () => {
    expect(
      mediaFilterKeys({ fileName: 'IMG_2041.jpg', embeddedMetadata: harbor, contentSha256: 's1' }).nameTokens,
    ).toEqual(mediaNameTokens('IMG_2041.jpg', harbor, 's1'))
  })

  describe('custom fields', () => {
    it('finds a file by a custom value, and by its key', () => {
      const tokens = mediaNameTokens('DSC_0001.jpg', null, undefined, { 'Rider #': '247' })
      expect(tokens.slice(0, 3)).toEqual(['d', 'ds', 'dsc'])
      expect(tokens).toEqual(expect.arrayContaining(['247', 'rider']))
    })

    it('puts the values before the keys and the embedded details after both', () => {
      const tokens = mediaNameTokens('a.jpg', harbor, 's1', { Rider: '247' })
      const at = (token: string) => tokens.indexOf(token)
      expect(at('247')).toBeGreaterThan(-1)
      expect(at('247')).toBeLessThan(at('rider'))
      expect(at('rider')).toBeLessThan(at('harbor'))
    })

    it('is the same whatever order the map arrives in', () => {
      expect(mediaNameTokens('a.jpg', null, undefined, { b: 'two', a: 'one' })).toEqual(
        mediaNameTokens('a.jpg', null, undefined, { a: 'one', b: 'two' }),
      )
    })

    it('reads text values only, and nothing from a map that is not one', () => {
      const name = mediaNameTokens('a.jpg')
      // A stray non-text value adds neither itself nor its key.
      expect(mediaNameTokens('a.jpg', null, undefined, { n: 7, o: { x: 'y' } })).toEqual(name)
      expect(mediaNameTokens('a.jpg', null, undefined, ['247'])).toEqual(name)
      expect(mediaNameTokens('a.jpg', null, undefined, 'Rider=247')).toEqual(name)
    })

    it('keeps the name whole when the fields would overrun the budget', () => {
      const many = Object.fromEntries(
        Array.from({ length: 40 }, (_, at) => [`k${at}`, `v${at}abcdefgh`]),
      )
      const name = mediaNameTokens('quarterly-report.pdf')
      const tokens = mediaNameTokens('quarterly-report.pdf', null, undefined, many)
      expect(tokens).toHaveLength(120)
      expect(tokens.slice(0, name.length)).toEqual(name)
    })

    it('is what mediaFilterKeys stores', () => {
      expect(
        mediaFilterKeys({ fileName: 'DSC_0001.jpg', customMetadata: { 'Rider #': '247' } }).nameTokens,
      ).toEqual(mediaNameTokens('DSC_0001.jpg', null, undefined, { 'Rider #': '247' }))
    })
  })
})
