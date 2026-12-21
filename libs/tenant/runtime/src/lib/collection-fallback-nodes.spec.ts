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
 * The built-in entry article's cover block (AGL-1407).
 *
 * The failure being pinned is a SILENT DROP: the old gate was
 * `/^https?:\/\//i`, so a `media:` reference — and the AGL-175 relative CDN
 * path before it — failed the test and no cover node was emitted at all. No
 * error, no placeholder, no broken-image box; just a post that quietly lost
 * its picture. A test asserting "nothing threw" would pass against that bug,
 * so every case below asserts the node is **present, parented, and carrying
 * the URL** — or, for the negative cases, that it is absent.
 */

import { expandCollectionEntries, pageVideoObjects } from '@aglyn/aglyn/server'
import { createTheme } from '@mui/material/styles'
import { unstable_styleFunctionSx as styleFunctionSx } from '@mui/system'

import {
  buildCollectionEntryFallbackNodes,
  buildCollectionFallbackNodes,
  COLLECTION_LIST_COVER_RATIO,
  COLLECTION_LIST_COVER_WIDTHS,
} from './collection-fallback-nodes'

const COVER_ID = 'cfb__cover'
const STACK_ID = 'cfb__stack'

const collection = { slug: 'blog', displayName: 'Blog' }

/** The cover's background URL, or undefined when no cover node was emitted. */
const coverUrl = (nodes: Record<string, any>): string | undefined => {
  const node = nodes[COVER_ID]
  if (!node) return undefined
  // Parented AND slotted: a node in the map that no parent lists renders
  // nowhere, which would be the same invisible failure wearing a disguise.
  expect(node.parentId).toBe(STACK_ID)
  expect(nodes[STACK_ID].nodes).toContain(COVER_ID)
  const background = String(node.props?.sx?.backgroundImage ?? '')
  const match = /^url\("(.*)"\)$/.exec(background)
  return match ? match[1] : undefined
}

const build = (coverImage: string | undefined, hostId?: string) =>
  buildCollectionEntryFallbackNodes(
    collection,
    { title: 'Hello world', body: '# Hi', coverImage },
    hostId,
  )

describe('collection entry fallback cover (AGL-1407)', () => {
  it('RENDERS a media reference as the CDN path for the composing site', () => {
    // Fails before the fix by emitting NO cover node whatsoever.
    const nodes = build('media:org:jWmGooWE3L/4GF1hRJBUp', 'DXnRbPH4CQ')
    expect(nodes[COVER_ID]).toBeDefined()
    expect(coverUrl(nodes)).toBe(
      '/api/media/cdn/org:jWmGooWE3L:DXnRbPH4CQ/4GF1hRJBUp',
    )
  })

  it('host-qualifies an org reference, so a site-restricted asset serves', () => {
    // The scope segment names the site actually rendering (AGL-1043) —
    // `org:{orgId}` alone serves ORG-WIDE assets only.
    const baked = build('media:org:jWmGooWE3L:OTHERHOST/4GF1hRJBUp', 'DXnRbPH4CQ')
    expect(coverUrl(baked)).toBe(
      '/api/media/cdn/org:jWmGooWE3L:DXnRbPH4CQ/4GF1hRJBUp',
    )
  })

  it('resolves a host-library reference with no org scope', () => {
    expect(coverUrl(build('media:DXnRbPH4CQ/4GF1hRJBUp'))).toBe(
      '/api/media/cdn/DXnRbPH4CQ/4GF1hRJBUp',
    )
  })

  it('threads the host through the top-level entry/list selector', () => {
    // The route composes through `buildCollectionFallbackNodes`, so the
    // qualification has to survive that hop or only the direct caller is fixed.
    const nodes = buildCollectionFallbackNodes({
      collection,
      entries: [],
      entry: { title: 'Hello', coverImage: 'media:org:jWmGooWE3L/4GF1hRJBUp' },
      hostId: 'DXnRbPH4CQ',
    })
    expect(coverUrl(nodes)).toBe(
      '/api/media/cdn/org:jWmGooWE3L:DXnRbPH4CQ/4GF1hRJBUp',
    )
  })

  describe('the legacy stored forms all still render', () => {
    it('a raw firebasestorage download URL', () => {
      const raw =
        'https://firebasestorage.googleapis.com/v0/b/aglyn-main.appspot.com/' +
        'o/orgs%2FjWmGooWE3L%2Fmedia%2Fbrand%2Fcover?alt=media'
      // Through the site's CDN (AGL-3506), qualified for it.
      expect(coverUrl(build(raw, 'DXnRbPH4CQ'))).toBe(
        '/api/media/cdn/org:jWmGooWE3L:DXnRbPH4CQ/cover',
      )
    })

    it('the AGL-175 relative CDN path written by the first pass', () => {
      // Also a silent drop before the fix — `/api/media/cdn/…` is not
      // `https?://` either, so this generation was never rendering.
      expect(coverUrl(build('/api/media/cdn/org:jWmGooWE3L/4GF1hRJBUp'))).toBe(
        '/api/media/cdn/org:jWmGooWE3L/4GF1hRJBUp',
      )
    })

    it("an external URL the author typed themselves (a hotlinked image)", () => {
      // Breaking someone's own hotlinked image while fixing references would
      // be a bad trade — passthrough is the documented precedence rule.
      expect(coverUrl(build('https://images.example.com/photo.jpg?v=2'))).toBe(
        'https://images.example.com/photo.jpg?v=2',
      )
    })
  })

  describe('values that must NOT reach the stylesheet', () => {
    it('drops a malformed media reference rather than emitting it raw', () => {
      // `url("media:junk")` is a console error nobody reads.
      expect(build('media:not a ref').cfb__cover).toBeUndefined()
    })

    it('drops a non-http scheme', () => {
      expect(build('javascript:alert(1)').cfb__cover).toBeUndefined()
      expect(build('data:image/png;base64,AAAA').cfb__cover).toBeUndefined()
    })

    it('drops an http: cover — mixed content, no defensible use (AGL-1725)', () => {
      // The SECOND of the two http:-accepting paths AGL-1701 found;
      // markdown-lite is AGL-1713 and this rule is separate from it.
      expect(build('http://images.example.com/photo.jpg').cfb__cover).toBe(
        undefined,
      )
      expect(build('HTTP://images.example.com/photo.jpg').cfb__cover).toBe(
        undefined,
      )
      // The https twin still renders, so this is a scheme rule and not a
      // host restriction — the site owner's own hotlink keeps working.
      expect(coverUrl(build('https://images.example.com/photo.jpg'))).toBe(
        'https://images.example.com/photo.jpg',
      )
    })

    it('drops an empty or absent cover, as before', () => {
      expect(build(undefined).cfb__cover).toBeUndefined()
      expect(build('').cfb__cover).toBeUndefined()
    })
  })

  it('escapes a quote so it cannot break out of the CSS url()', () => {
    // Pinned because the value is interpolated into a stylesheet rather than
    // into an `<img src>`.
    expect(coverUrl(build('https://x.test/a".png'))).toBe(
      'https://x.test/a%22.png',
    )
  })

  it('does NOT re-encode an already-encoded storage path', () => {
    // The `encodeURI` this replaced turned `%2F` into `%252F`, so every raw
    // firebasestorage cover 404'd while the block still rendered — a broken
    // image, not a missing block, and therefore invisible in a "was it
    // dropped?" test.
    expect(coverUrl(build('https://x.test/o/orgs%2Fabc%2Fmedia?alt=media'))).toBe(
      'https://x.test/o/orgs%2Fabc%2Fmedia?alt=media',
    )
  })
})

describe('the entry article fallback shell is the PROSE width (AGL-1298)', () => {
  const CONTAINER_ID = 'cfb__container'

  it('an entry body renders at stock md, not the xl section default', () => {
    // The Container standard carries a third case for long-form. A collection
    // entry IS the long-form case, and this is the one place the repo — not
    // besigner authoring — decides its width.
    const nodes = build(undefined) as Record<string, any>
    expect(nodes[CONTAINER_ID].componentId).toBe('muiContainer')
    expect(nodes[CONTAINER_ID].props.maxWidth).toBe('md')
  })

  it('RED on purpose: the width is a stock breakpoint, never a pixel cap', () => {
    // The shape AGL-1298 exists to keep out. `sx.maxWidth` alongside
    // `props.maxWidth` is exactly how the 144 bespoke `1328px` caps were
    // authored, so its absence is asserted rather than assumed.
    const nodes = build(undefined) as Record<string, any>
    const props = nodes[CONTAINER_ID].props
    expect(['xs', 'sm', 'md', 'lg', 'xl']).toContain(props.maxWidth)
    expect(props.sx?.maxWidth).toBeUndefined()
    expect(String(JSON.stringify(props))).not.toContain('1328')
  })
})

/**
 * The built-in listing's vertical rhythm (AGL-2567).
 *
 * This is the page EVERY tenant gets for a collection with no `listScreenId`,
 * so it is the first impression of a listing on a new site — and unlike the
 * authored screens AGL-2547 fixed by hand in the canvas, this one is code and
 * can regress silently.
 *
 * The gaps are read through MUI's own `sx` resolver rather than asserted as
 * bare props, so what is pinned is the CSS the browser receives: a test that
 * only checked `gap === 6` would pass just as happily against a `6` that the
 * theme resolved to nothing.
 */
describe('the built-in listing has a vertical rhythm (AGL-2567)', () => {
  const CONTAINER_ID = 'cfb__container'
  const PAGER_ID = 'cfb__pager'

  const theme = createTheme()

  /** The CSS an `sx` object actually produces, resolved against the theme. */
  const css = (sx: unknown): Record<string, unknown> =>
    styleFunctionSx({ theme, sx } as any) as Record<string, unknown>

  const list = (
    options: {
      entries?: number
      pagination?: { page: number; perPage: number; totalPages: number }
    } = {},
  ): Record<string, any> =>
    buildCollectionFallbackNodes({
      collection,
      entries: Array.from({ length: options.entries ?? 3 }, (_unused, i) => ({
        title: `Post ${i}`,
        slug: `post-${i}`,
      })),
      entry: null,
      pagination: options.pagination ?? null,
    }) as Record<string, any>

  const paged = { page: 1, perPage: 10, totalPages: 3 }

  it('spaces the sections 48px apart, measured through the theme', () => {
    // One `row-gap` on the flex container is the whole rhythm: every
    // section is separated by this single declaration, so no section can
    // space itself differently from its neighbors.
    const stack = list({ pagination: paged })[STACK_ID]
    expect(css(stack.props.sx)).toMatchObject({
      display: 'flex',
      flexDirection: 'column',
      gap: '48px',
    })
  })

  it('keeps 48px of container padding below the last section', () => {
    // What the footer actually meets. The container's own `py` is the whole
    // bottom gap — the authored newsroom listing measures 56px there, from
    // the section around it, and its container contributes nothing — so a
    // second padding on the trailing section would overshoot the pages this
    // one exists to match. Pinned because it is load-bearing rather than
    // incidental: the pager sitting on the dark footer is the reported
    // symptom, and this padding is the only thing holding it off.
    const container = list({ pagination: paged })[CONTAINER_ID]
    expect(css(container.props.sx)).toMatchObject({
      paddingTop: '48px',
      paddingBottom: '48px',
    })
  })

  it('does NOT stack a second bottom padding on the trailing section', () => {
    // The container already owns the gap; a trailing section that padded
    // itself too would leave a hole under the pager that no authored page has.
    const nodes = list({ pagination: paged })
    expect(nodes[PAGER_ID].props.sx.paddingBottom).toBeUndefined()
    expect(css(nodes['cfb__entries'].props.sx).paddingBottom).toBeUndefined()
  })

  it('does NOT let the pager offset itself on top of the gap', () => {
    // The stack's gap is the one owner of the space between sections. A
    // pager that also offset itself would sit further from the entries than
    // every other pair of sections, a section at a time.
    const pager = list({ pagination: paged })[PAGER_ID]
    expect(pager.props.sx.paddingTop).toBeUndefined()
    expect(css(pager.props.sx).paddingTop).toBeUndefined()
  })

  it('gives an empty listing the same shell as a populated one', () => {
    // A listing with nothing published still renders the heading and, on a
    // filtered page, the pills — so it wants the same rhythm and the same
    // bottom gap rather than a shape of its own.
    const nodes = list({ entries: 0 })
    expect(nodes['cfb__empty']).toBeDefined()
    expect(css(nodes[STACK_ID].props.sx).gap).toBe('48px')
    expect(css(nodes[CONTAINER_ID].props.sx).paddingBottom).toBe('48px')
  })

  it('renders at the section width, not the entry article reading column', () => {
    // A listing is a card grid. The prose `md` the entry article takes
    // (AGL-1298) is the wrong measure for it, and the authored list screens
    // render at `xl` — a built-in listing that disagreed would look like a
    // different product from an authored one.
    expect(list({ pagination: paged })[CONTAINER_ID].props.maxWidth).toBe('xl')
  })

  it('RED on purpose: the gap is a theme token, never a typed length', () => {
    // A hand-written length answers to no theme, and one that lost its unit
    // is a valid-looking value the browser drops.
    const nodes = list({ pagination: paged })
    expect(typeof nodes[STACK_ID].props.sx.gap).toBe('number')
    expect(typeof nodes[CONTAINER_ID].props.sx.paddingBottom).toBe('number')
    expect(JSON.stringify(nodes)).not.toMatch(/\d+(px|rem|em|vw|vh|lvw)/)
  })

  it('leaves the entry article rhythm alone', () => {
    // The two pages share one shell builder, so a listing change is one edit
    // away from silently rewriting the article body.
    const article = buildCollectionEntryFallbackNodes(collection, {
      title: 'Hello world',
      body: '# Hi',
    }) as Record<string, any>
    expect(article[STACK_ID].props.spacing).toBe(2)
    expect(article[STACK_ID].props.sx).toBeUndefined()
    expect(article[CONTAINER_ID].props.maxWidth).toBe('md')
  })
})

/**
 * An entry with a featured video plays it in place of its cover (AGL-2956),
 * at the top of the page, above the title, and loads the player with the page.
 *
 * The built-in entry page is the one entry page no designer builds, so it has
 * to be a watch page on its own: a Video node carrying the entry's source, its
 * cover as the poster, and the facts a video result needs.
 */
describe('the built-in entry page plays a featured video (AGL-2956)', () => {
  const VIDEO_ID = 'cfb__video'
  const ORIGIN = 'https://acme.example'
  const WISTIA = 'https://aglyn.wistia.com/medias/e4a27b971d'

  const film = {
    title: 'The 60-second tour',
    body: '# Tour',
    excerpt: 'What the product does.',
    coverImage: 'media:host1/still',
    coverVideo: 'media:host1/film',
    /** 2026-07-15T12:00:00Z. */
    publishedAt: { seconds: 1_784_116_800 },
  }

  const article = (entry: Record<string, unknown>, hostId?: string) =>
    buildCollectionEntryFallbackNodes(collection, entry, hostId) as Record<
      string,
      any
    >

  it('leads the page with a Video node carrying the entry, above the title', () => {
    const nodes = article(film)
    expect(nodes[VIDEO_ID]).toEqual({
      $id: VIDEO_ID,
      componentId: 'video',
      pluginId: 'mui',
      parentId: STACK_ID,
      props: {
        src: 'media:host1/film',
        poster: 'media:host1/still',
        title: 'The 60-second tour',
        description: 'What the product does.',
        uploadDate: '2026-07-15T12:00:00.000Z',
        width: '100%',
        loadPlayer: true,
      },
    })
    // A watch page: the player first, above the title and dateline, so
    // search engines read the film as the page's main content.
    expect(nodes[STACK_ID].nodes).toEqual([
      VIDEO_ID,
      'cfb__title',
      'cfb__meta',
      'cfb__body',
      'cfb__related',
      'cfb__share',
      'cfb__back',
    ])
    // Instead of the cover, never beside it.
    expect(nodes[COVER_ID]).toBeUndefined()
  })

  it('describes the film with the SEO description ahead of the excerpt', () => {
    expect(
      article({ ...film, seoDescription: 'The search summary.' })[VIDEO_ID]
        .props.description,
    ).toBe('The search summary.')
  })

  it('publishes one VideoObject whose uploadDate is a zoned ISO date-time', () => {
    const blocks = pageVideoObjects(article(film, 'host1'), {
      origin: ORIGIN,
      hostId: 'host1',
    })
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({
      '@type': 'VideoObject',
      name: 'The 60-second tour',
      description: 'What the product does.',
      thumbnailUrl: `${ORIGIN}/api/media/cdn/host1/still?w=1280`,
      contentUrl: `${ORIGIN}/api/media/cdn/host1/film`,
      uploadDate: '2026-07-15T12:00:00.000Z',
    })
    expect(String(blocks[0]['uploadDate'])).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/,
    )
  })

  it("passes the entry's video length, so the VideoObject carries a duration (AGL-3584)", () => {
    const nodes = article({ ...film, coverVideoDuration: 754 }, 'host1')
    expect(nodes[VIDEO_ID].props.durationSeconds).toBe(754)
    const [block] = pageVideoObjects(nodes, { origin: ORIGIN, hostId: 'host1' })
    expect(block).toMatchObject({ duration: 'PT12M34S' })
    // An entry that names no length publishes no duration, rather than `PT0S`.
    for (const coverVideoDuration of [undefined, 0, -3]) {
      const plain = article({ ...film, coverVideoDuration }, 'host1')
      expect(Object.keys(plain[VIDEO_ID].props)).not.toContain('durationSeconds')
      expect(
        pageVideoObjects(plain, { origin: ORIGIN, hostId: 'host1' })[0],
      ).not.toHaveProperty('duration')
    }
  })

  it('plays a Wistia film behind the cover as its poster', () => {
    expect(article({ ...film, coverVideo: WISTIA })[VIDEO_ID].props).toMatchObject(
      { src: WISTIA, poster: 'media:host1/still' },
    )
  })

  it('keeps the page a plain article when a Wistia film has no poster to press', () => {
    // Without a poster the element renders a request for one instead of a
    // player, which a published article must never show.
    const nodes = article({ ...film, coverImage: '', coverVideo: WISTIA })
    expect(nodes[VIDEO_ID]).toBeUndefined()
    expect(nodes).toEqual(article({ ...film, coverImage: '', coverVideo: '' }))
  })

  it('gives the film no poster that the cover itself would refuse', () => {
    // The cover's scheme rule decides for both, so an `http:` still that this
    // page never shows as a cover never becomes the film's face either.
    const nodes = article({
      ...film,
      coverImage: 'http://images.example.com/still.jpg',
    })
    expect(nodes[VIDEO_ID]).toBeDefined()
    expect(Object.keys(nodes[VIDEO_ID].props)).not.toContain('poster')
  })

  it('dates nothing on an undated entry', () => {
    const nodes = article({ ...film, publishedAt: null })
    expect(Object.keys(nodes[VIDEO_ID].props)).not.toContain('uploadDate')
  })

  it('renders an entry without a usable video exactly as a cover article', () => {
    const cover = article({ ...film, coverVideo: undefined })
    expect(cover[VIDEO_ID]).toBeUndefined()
    expect(coverUrl(cover)).toBe('/api/media/cdn/host1/still')
    expect(cover[STACK_ID].nodes).toEqual([
      'cfb__title',
      'cfb__meta',
      COVER_ID,
      'cfb__body',
      'cfb__related',
      'cfb__share',
      'cfb__back',
    ])
    // An empty field and a value no player could load change nothing at all,
    // rather than rendering the element's "set a source" placeholder.
    for (const coverVideo of ['', '   ', 'media:not a ref']) {
      expect(article({ ...film, coverVideo })).toEqual(cover)
    }
  })
})

/**
 * The /blog index shows each post's cover (AGL-3676, Zach 2026-10-08).
 *
 * The built-in listing is the page a blog with no list template answers at
 * `/{collection}` — every guided start's blog. Its cards were a title, a date
 * and an excerpt; they now lead with the post's cover, at one ratio across a
 * grid, lazy-loaded and sized to a column, and a post with no cover keeps the
 * tile rather than collapsing its card.
 */
describe('the built-in listing leads each card with its cover (AGL-3676)', () => {
  const theme = createTheme()
  const css = (sx: unknown): Record<string, unknown> =>
    styleFunctionSx({ theme, sx } as any) as Record<string, unknown>

  const list = () =>
    buildCollectionFallbackNodes({
      collection,
      entries: [{ title: 'Post', slug: 'post' }],
      entry: null,
    }) as Record<string, any>

  it('puts the cover first in the card, an Image bound to the post', () => {
    const nodes = list()
    expect(nodes['cfb__item'].nodes[0]).toBe('cfb__item-cover')
    expect(nodes['cfb__item'].nodes).toEqual([
      'cfb__item-cover',
      'cfb__item-date',
      'cfb__item-title',
      'cfb__item-excerpt',
      'cfb__item-link',
    ])
    const cover = nodes['cfb__item-cover']
    expect(cover).toMatchObject({ componentId: 'image', pluginId: 'mui', parentId: 'cfb__item' })
    expect(cover.props).toMatchObject({
      src: '{{entry.coverImage}}',
      // Alt text from the post: its title.
      alt: '{{entry.title}}',
      href: '{{entry.url}}',
      objectFit: 'cover',
      width: '100%',
      loading: 'lazy',
    })
  })

  it('gives every cover one ratio and a tint, so a post without one keeps its tile', () => {
    const sx = css(list()['cfb__item-cover'].props.sx)
    expect(sx['aspectRatio']).toBe(COLLECTION_LIST_COVER_RATIO)
    expect(sx['backgroundColor']).toBe(theme.palette.action.hover)
  })

  it('sizes the cover to its column: a phone’s width, half from sm, a third from md', () => {
    expect(list()['cfb__item-cover'].props.renderedWidths).toEqual(COLLECTION_LIST_COVER_WIDTHS)
    expect(COLLECTION_LIST_COVER_WIDTHS).toEqual({ xs: 100, sm: 50, md: 33.3 })
  })

  it('lays the cards in a grid of one, two and three columns, with no Stack margins between them', () => {
    const entries = list()['cfb__entries']
    expect(entries.props.spacing).toBe(0)
    expect(entries.props.sx).toMatchObject({
      display: 'grid',
      gridTemplateColumns: {
        xs: '1fr',
        sm: 'repeat(2, minmax(0, 1fr))',
        md: 'repeat(3, minmax(0, 1fr))',
      },
    })
  })

  it('fills each card with its own post’s cover, and an empty source where a post has none', () => {
    const expanded = expandCollectionEntries(list() as never, {
      blog: {
        slug: 'blog',
        entries: [
          { title: 'With a cover', slug: 'with', coverImage: 'media:host-1/cover-a' },
          { title: 'Without', slug: 'without' },
        ] as never,
      },
    }, 'blog') as Record<string, any>
    const covers = Object.values(expanded)
      .filter((node: any) => node?.componentId === 'image' && node.$id !== 'cfb__item-cover')
      .map((node: any) => [node.props.src, node.props.alt, node.props.href])
    expect(covers).toEqual([
      ['media:host-1/cover-a', 'With a cover', '/blog/with'],
      ['', 'Without', '/blog/without'],
    ])
  })
})
