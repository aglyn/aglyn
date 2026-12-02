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

import * as Aglyn from '@aglyn/aglyn'
import { applyMediaAssetFacts } from '@aglyn/aglyn/app-utils/media-asset-facts'
import { render } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import Image, { type ImageProps, leadImageNodeIds, schema } from './image'

/** The besigner canvas or Preview: the surfaces an authoring hint is for. */
const editing = (element: JSX.Element) => (
  <Aglyn.ScreenLinkContext.Provider value={{ suppressNavigation: true }}>
    {element}
  </Aglyn.ScreenLinkContext.Provider>
)

describe('Image element (AGL-579 SSR hardening)', () => {
  it('is flagged self-closing so renderers never pass it children', () => {
    expect(
      Boolean((schema.flags?.selfClosing ?? 0) & Aglyn.FEATURE_FLAG.ENABLED),
    ).toBe(true)
  })

  it('server-renders with a src without throwing', () => {
    expect(() =>
      renderToString(<Image src="https://example.com/a.png" alt="a" />),
    ).not.toThrow()
  })

  it('survives a children prop leaking through a renderer (AGL-579)', () => {
    // The tenant Leaf used to pass `[undefined, false]` children to every
    // component; forwarding ANY children value onto <img> makes React throw
    // "img is a self-closing tag..." and 500s the whole page. The component
    // must discard children rather than spread them onto the img.
    const props = {
      src: 'https://example.com/a.png',
      alt: 'a',
      children: [undefined, false],
    } as React.ComponentProps<typeof Image>
    expect(() => renderToString(<Image {...props} />)).not.toThrow()
    expect(() => render(<Image {...props} />)).not.toThrow()
  })

  it('renders the placeholder on an editing surface when src is empty', () => {
    const { getByText } = render(editing(<Image />))
    expect(getByText(/choose a source/i)).toBeTruthy()
  })

  it('renders the bare element on a published page when src is empty', () => {
    // The label is addressed to the author (AGL-3067). A visitor gets the
    // node's own element, with the node's styles, and nothing inside it.
    const { container } = render(
      <Image data-aglyn="leaf:hero" sx={{ marginTop: '24px' }} />,
    )
    const root = container.firstElementChild as HTMLElement
    expect(root.getAttribute('data-aglyn')).toBe('leaf:hero')
    expect(container.textContent).toBe('')
    expect(container.querySelector('img')).toBeNull()
    expect(getComputedStyle(root).marginTop).toBe('24px')
    expect(getComputedStyle(root).borderStyle).not.toContain('dashed')
  })
})

describe('Image src resolution (AGL-1215)', () => {
  const img = (element: JSX.Element) =>
    render(element).container.querySelector('img') as HTMLImageElement

  it('resolves a stored media reference to a CDN url with variants', () => {
    const element = img(<Image src="media:site-a/med123" alt="a" />)
    expect(element.getAttribute('src')).toBe('/api/media/cdn/site-a/med123')
    expect(element.getAttribute('srcset')).toContain(
      '/api/media/cdn/site-a/med123?w=320 320w',
    )
  })

  it('names the rendering site in an org reference', () => {
    const element = img(
      <Aglyn.SiteContext.Provider value={{ hostId: 'site-b' }}>
        <Image src="media:org:acme:site-a/med123" alt="a" />
      </Aglyn.SiteContext.Provider>,
    )
    expect(element.getAttribute('src')).toBe(
      '/api/media/cdn/org:acme:site-b/med123',
    )
  })

  it('renders a legacy raw storage URL unchanged, without a srcSet', () => {
    const legacy =
      'https://firebasestorage.googleapis.com/v0/b/x/o/y?alt=media&token=t'
    const element = img(
      <Aglyn.SiteContext.Provider value={{ hostId: 'site-a' }}>
        <Image src={legacy} alt="a" />
      </Aglyn.SiteContext.Provider>,
    )
    expect(element.getAttribute('src')).toBe(legacy)
    expect(element.getAttribute('srcset')).toBeNull()
  })

  it('renders a legacy CDN path unchanged, keeping its variants', () => {
    const element = img(<Image src="/api/media/cdn/org:acme/med123" alt="a" />)
    expect(element.getAttribute('src')).toBe('/api/media/cdn/org:acme/med123')
    expect(element.getAttribute('srcset')).toContain('?w=1280 1280w')
  })

  it('falls back to the placeholder for an unparseable reference', () => {
    const { getByText } = render(editing(<Image src="media:nonsense" />))
    expect(getByText(/choose a source/i)).toBeTruthy()
  })
})

/**
 * srcSet candidates on a url that already carries a query (AGL-2958).
 *
 * A film's captured frame is served as `?poster=1` on the film's own CDN url,
 * and that url is a legitimate image source: a collection entry's cover image
 * holds it, and a card template binds an Image to that cover. The CDN parses
 * `?poster=1?w=320` as a `poster` whose value is `1?w=320`, which is not a
 * request for the still, and with no `w` either it answers with the master
 * FILM. So each candidate has to merge its width into the query it finds.
 */
describe('Image srcSet candidates (AGL-2958)', () => {
  const img = (element: JSX.Element) =>
    render(element).container.querySelector('img') as HTMLImageElement

  it('merges each width into the query a poster url already carries', () => {
    const poster = '/api/media/cdn/site-a/film?poster=1'
    const element = img(<Image src={poster} alt="a" />)
    expect(element.getAttribute('src')).toBe(poster)
    expect(element.getAttribute('srcset')).toBe(
      Aglyn.MEDIA_CDN_VARIANT_WIDTHS.map(
        (variant) => `${poster}&w=${variant} ${variant}w`,
      ).join(', '),
    )
    expect(element.getAttribute('srcset')).not.toContain('?poster=1?w=')
    // The query is still a CDN url, so it keeps its `sizes` as well.
    expect(element.getAttribute('sizes')).toBe('100vw')
  })

  it('renders a plain CDN url exactly as a bare `?w=` append would', () => {
    // The byte-identical case: no existing query, so every candidate is the
    // url, `?w=`, and the width, in the constant's order.
    const plain = '/api/media/cdn/org:acme/med123'
    expect(img(<Image src={plain} alt="a" />).getAttribute('srcset')).toBe(
      Aglyn.MEDIA_CDN_VARIANT_WIDTHS.map(
        (variant) => `${plain}?w=${variant} ${variant}w`,
      ).join(', '),
    )
  })
})

describe('Image metadata (AGL-1305)', () => {
  const img = (element: JSX.Element) =>
    render(element).container.querySelector('img') as HTMLImageElement

  it('renders absent alt exactly as before — alt="", no title, lazy', () => {
    // Existing-content invariance: unset alt has ALWAYS rendered alt=""
    // and loading="lazy"; no new attributes may appear on old documents.
    const element = img(<Image src="https://example.com/a.png" />)
    expect(element.getAttribute('alt')).toBe('')
    expect(element.hasAttribute('title')).toBe(false)
    expect(element.getAttribute('loading')).toBe('lazy')
  })

  it('puts alt text and the tooltip on the img', () => {
    const element = img(
      <Image
        src="https://example.com/a.png"
        alt="A red barn at dusk"
        title="The old barn"
      />,
    )
    expect(element.getAttribute('alt')).toBe('A red barn at dusk')
    expect(element.getAttribute('title')).toBe('The old barn')
  })

  it('decorative forces alt="" and drops the tooltip over set values', () => {
    const element = img(
      <Image
        src="https://example.com/a.png"
        alt="ignored"
        title="ignored"
        decorative
      />,
    )
    expect(element.getAttribute('alt')).toBe('')
    expect(element.hasAttribute('title')).toBe(false)
    // The intent marker itself must never leak into the DOM.
    expect(element.hasAttribute('decorative')).toBe(false)
  })

  it('honors an eager loading choice', () => {
    const element = img(
      <Image src="https://example.com/a.png" loading="eager" />,
    )
    expect(element.getAttribute('loading')).toBe('eager')
  })

  it('exposes alt, decorative, tooltip and loading in the schema', () => {
    const names = (schema.attributes ?? []).map((a) => a.name)
    expect(names).toEqual(
      expect.arrayContaining(['alt', 'decorative', 'title', 'loading']),
    )
    const altField = (schema.attributes ?? []).find((a) => a.name === 'alt')
    // The alt field hides while Decorative is on, but the value stays on
    // the node — toggling back restores it.
    expect(altField?.condition).toEqual({
      when: 'decorative',
      is: true,
      notMatch: true,
    })
  })
})

describe('Image node styles (AGL-1240)', () => {
  it('merges the node sx over the component defaults instead of dropping it', () => {
    // The literals are composed AFTER `{...rest}`, so leaving `sx` in the
    // spread REPLACED everything the author set from the Styles panel. Every
    // hero mockup on the marketing site lost its 16px radius and drop shadow.
    const { container } = render(
      <Image
        src="https://example.com/a.png"
        alt="mockup"
        {...({ sx: { borderRadius: '16px', boxShadow: '0 8px 24px rgba(0,0,0,.2)', maxWidth: '920px' } } as any)}
      />,
    )
    const style = getComputedStyle(container.querySelector('img')!)
    expect(style.borderRadius).toBe('16px')
    expect(style.boxShadow).toContain('rgba')
    expect(style.maxWidth).toBe('920px')
  })

  it('still applies its own defaults where the node says nothing', () => {
    const { container } = render(<Image src="https://example.com/b.png" alt="plain" />)
    const style = getComputedStyle(container.querySelector('img')!)
    expect(style.display).toBe('block')
    expect(style.width).toBe('100%')
  })
})

/**
 * A screen tree the way every render surface holds one: a flat node map
 * filled into the shared canvas singleton. Same helper shape as
 * `markdown.spec.tsx`, which resolves its document from the tree the same way.
 */
const fillCanvas = (
  nodes: Array<{ $id: string; componentId?: string; props?: any }>,
) => {
  Aglyn.canvas.setNodes({
    [Aglyn.NODE_ROOT_ID]: {
      $id: Aglyn.NODE_ROOT_ID,
      type: Aglyn.NodeType.NODE,
      componentId: 'box',
      nodes: nodes.map((node) => node.$id),
    },
    ...Object.fromEntries(
      nodes.map((node) => [
        node.$id,
        {
          $id: node.$id,
          type: Aglyn.NodeType.NODE,
          parentId: Aglyn.NODE_ROOT_ID,
          componentId: node.componentId ?? 'image',
          props: node.props ?? {},
        },
      ]),
    ),
  } as any)
}

/** Render an Image as the renderer does: under its node's identity. */
const renderAsNode = (nodeId: string, element: React.ReactElement) =>
  render(
    <Aglyn.NodeIdentityContext.Provider value={nodeId}>
      {element}
    </Aglyn.NodeIdentityContext.Provider>,
  )

describe('Image loading priority (AGL-2486)', () => {
  afterEach(() => Aglyn.canvas.clearNodes())

  it('finds the first image in DOCUMENT order, not map order', () => {
    fillCanvas([
      { $id: 'text1', componentId: 'muiTypography' },
      { $id: 'hero', props: { src: 'https://example.com/hero.png' } },
      { $id: 'footer', props: { src: 'https://example.com/footer.png' } },
    ])
    expect(leadImageNodeIds(Aglyn.canvas.rootNode as any)).toEqual(['hero'])
  })

  it('skips an image with no src — it renders no <img> to prioritise', () => {
    fillCanvas([
      { $id: 'placeholder', props: {} },
      { $id: 'real', props: { src: 'https://example.com/real.png' } },
    ])
    expect(leadImageNodeIds(Aglyn.canvas.rootNode as any)).toEqual(['real'])
  })

  it('returns nothing for a page with no images at all', () => {
    fillCanvas([{ $id: 'text1', componentId: 'muiTypography' }])
    expect(leadImageNodeIds(Aglyn.canvas.rootNode as any)).toEqual([])
  })

  it('keeps one lead PER ORIGIN: the layout logo and the screen hero', () => {
    // Composition namespaces layout nodes (`layout__…`), and on a site with a
    // header logo that is always the first image in document order. One lead
    // for the whole tree therefore meant the screen's hero never got one.
    fillCanvas([
      { $id: 'layout__logo', props: { src: 'https://example.com/logo.svg' } },
      { $id: 'layout__menuArt', props: { src: 'https://example.com/menu.png' } },
      { $id: 'hero', props: { src: 'https://example.com/hero.png' } },
      { $id: 'below', props: { src: 'https://example.com/below.png' } },
    ])
    expect(leadImageNodeIds(Aglyn.canvas.rootNode as any)).toEqual([
      'layout__logo',
      'hero',
    ])
  })

  it('reads the origin through a reusable-component graft', () => {
    // The marketing nav ships as `cmp__layout__<nav>__<leaf>` and the solution
    // heroes as `cmp__<instance>__<leaf>`: the graft prefix is peeled before
    // the origin is read, on both sides.
    fillCanvas([
      {
        $id: 'cmp__layout__nav__logo',
        props: { src: 'https://example.com/logo.svg' },
      },
      {
        $id: 'cmp__heroInstance__mockup',
        props: { src: 'https://example.com/hero.png' },
      },
    ])
    expect(leadImageNodeIds(Aglyn.canvas.rootNode as any)).toEqual([
      'cmp__layout__nav__logo',
      'cmp__heroInstance__mockup',
    ])
  })

  it('loads the screen hero eagerly at high priority (AGL-3485)', () => {
    fillCanvas([
      { $id: 'hero', props: { src: 'https://example.com/hero.png' } },
      { $id: 'below', props: { src: 'https://example.com/below.png' } },
    ])
    const { container } = renderAsNode(
      'hero',
      <Image src="https://example.com/hero.png" alt="hero" />,
    )
    const img = container.querySelector('img')!
    expect(img.getAttribute('loading')).toBe('eager')
    // The screen's own lead, and nothing says it is small: the hero. The
    // header logo that made "first in document order" bad evidence is the
    // LAYOUT's lead, and a small screen lead is caught by its size — both
    // pinned below.
    expect(img.getAttribute('fetchpriority')).toBe('high')
    // The eager image keeps the browser default so it can decode in time to
    // paint; forcing async here would be the same mistake in a new place.
    expect(img.getAttribute('decoding')).toBeNull()
  })

  it('defers every LATER image at low priority', () => {
    // The bug this exists for: with everything lazy and nothing ranked, an
    // image four sections down could be fetched before the one on screen.
    fillCanvas([
      { $id: 'hero', props: { src: 'https://example.com/hero.png' } },
      { $id: 'below', props: { src: 'https://example.com/below.png' } },
    ])
    const { container } = renderAsNode(
      'below',
      <Image src="https://example.com/below.png" alt="below" />,
    )
    const img = container.querySelector('img')!
    expect(img.getAttribute('loading')).toBe('lazy')
    expect(img.getAttribute('fetchpriority')).toBe('low')
    expect(img.getAttribute('decoding')).toBe('async')
  })

  it('lets an explicit author choice win in BOTH directions', () => {
    fillCanvas([
      { $id: 'hero', props: { src: 'https://example.com/hero.png' } },
      { $id: 'below', props: { src: 'https://example.com/below.png' } },
    ])
    // Author deferred the hero deliberately: it stays lazy.
    const lazyHero = renderAsNode(
      'hero',
      <Image src="https://example.com/hero.png" alt="hero" loading="lazy" />,
    )
    expect(lazyHero.container.querySelector('img')!.getAttribute('loading')).toBe(
      'lazy',
    )
    // Author marked a later image eager: it stays eager.
    const eagerBelow = renderAsNode(
      'below',
      <Image src="https://example.com/below.png" alt="below" loading="eager" />,
    )
    const img = eagerBelow.container.querySelector('img')!
    expect(img.getAttribute('loading')).toBe('eager')
    // Eager is a LOADING choice, not a priority ranking. The control is
    // labelled "Loading" and described in terms of lazy versus eager, so an
    // author picking it for the top image has not asserted that the image
    // outranks the page's other resources — and reading one out of that
    // choice is how a header logo came to carry `high` on aglyn.com.
    expect(img.getAttribute('fetchpriority')).toBeNull()
  })

  it('THE HEADER LOGO CASE: a small first image takes no priority hint', () => {
    // The regression this change exists for, in the shape it actually shipped
    // in. `leadImageNodeIds` answers "which image is first in document
    // order" per origin, and on any site with a logo in its header that is the logo —
    // not a hero, and never the LCP. Measured on aglyn.com at 375x812: the
    // image holding `fetchpriority="high"` was the logo at 145x44 =
    // 6,380 px², against an `<h1>` at 343x113 = 38,893 px².
    //
    // Nothing here can see the rendered size, which is the point: the fix is
    // to stop claiming a ranking, not to guess a better one. So the assertion
    // is simply that the first image — logo or hero, the component cannot
    // tell them apart — ships no `fetchpriority` at all.
    fillCanvas([
      { $id: 'logo', props: { src: 'https://example.com/logo.svg' } },
      { $id: 'hero', props: { src: 'https://example.com/hero.png' } },
    ])
    const { container } = renderAsNode(
      'logo',
      <Image src="https://example.com/logo.svg" alt="Aglyn" width="145px" />,
    )
    const img = container.querySelector('img')!
    expect(img.getAttribute('fetchpriority')).toBeNull()
    // The discovery half is deliberately retained: an above-the-fold logo
    // should not be lazy either.
    expect(img.getAttribute('loading')).toBe('eager')
  })

  it('THE SCREEN HERO CASE: the hero behind a layout logo is eager too', () => {
    // Measured on aglyn.com/solutions/small-business at 375x812 on
    // 2026-09-08: the header logo (layout-composed) was the only eager image,
    // so the screen's hero — the element Lighthouse named as the LCP — shipped
    // `lazy` + `low`, was not requested until 1.5 s after the HTML arrived and
    // then queued behind every script for another 1.5 s. One lead per origin
    // is the fix; the logo keeps its discovery hint and the hero gains one.
    fillCanvas([
      { $id: 'layout__logo', props: { src: 'https://example.com/logo.svg' } },
      { $id: 'layout__menuArt', props: { src: 'https://example.com/menu.png' } },
      { $id: 'hero', props: { src: 'https://example.com/hero.png' } },
    ])
    const logo = renderAsNode(
      'layout__logo',
      <Image src="https://example.com/logo.svg" alt="Aglyn" />,
    )
    expect(logo.container.querySelector('img')!.getAttribute('loading')).toBe(
      'eager',
    )
    const hero = renderAsNode(
      'hero',
      <Image src="https://example.com/hero.png" alt="hero" />,
    )
    const heroImg = hero.container.querySelector('img')!
    expect(heroImg.getAttribute('loading')).toBe('eager')
    // The hero ranks; the logo in front of it does not (AGL-3485).
    expect(heroImg.getAttribute('fetchpriority')).toBe('high')
    expect(
      logo.container.querySelector('img')!.getAttribute('fetchpriority'),
    ).toBeNull()
    // A layout image that is not the layout's FIRST stays deferred: the
    // mega-menu illustration is not on screen until the menu opens.
    const menu = renderAsNode(
      'layout__menuArt',
      <Image src="https://example.com/menu.png" alt="" />,
    )
    const menuImg = menu.container.querySelector('img')!
    expect(menuImg.getAttribute('loading')).toBe('lazy')
    expect(menuImg.getAttribute('fetchpriority')).toBe('low')
  })

  it('stays lazy outside the renderer, where there is no node identity', () => {
    // A component mounted directly (a test, a console surface) has an empty
    // node id. Guessing "eager" there would make every isolated preview
    // claim to be somebody's LCP element.
    fillCanvas([{ $id: 'hero', props: { src: 'https://example.com/hero.png' } }])
    const { container } = render(<Image src="https://example.com/hero.png" alt="x" />)
    expect(container.querySelector('img')!.getAttribute('loading')).toBe('lazy')
  })
})

describe('Image sizes (AGL-2486)', () => {
  const CDN = '/api/media/cdn/org123/asset456'

  it('describes a pinned pixel slot instead of claiming the full viewport', () => {
    const { container } = render(<Image src={CDN} alt="thumb" width="320px" />)
    expect(container.querySelector('img')!.getAttribute('sizes')).toBe('320px')
  })

  it('keeps 100vw for a fluid width, because sizes decides LAYOUT too', () => {
    // REGRESSION (AGL-2486). `sizes` is not only a delivery hint: with `w`
    // descriptors the browser derives the image's density-corrected INTRINSIC
    // size from it, so `sizes` is what `width: 100%` resolves against whenever
    // the containing block is content-sized (shrink-to-fit, inline-block, a
    // flex item on its content size). Measured in Chrome, 1200px viewport,
    // author CSS `width:100%;height:auto;display:block`:
    //
    //   parent                     sizes=100vw   sizes=auto
    //   inline-block (shrink-fit)     1184px        300px   <-- broken
    //   block / fixed-width flex       900px        900px
    //
    // 300px is the spec's default object size, used because `auto` against a
    // content-sized parent is circular. That rendered every such image tiny
    // and centred in its box on the besigner canvas, in _preview and on
    // published sites — which is what `sizes="auto"` shipped and had to be
    // reverted. A delivery win may not be paid for in layout.
    for (const width of [undefined, '100%', 'calc(100% - 2rem)']) {
      const { container } = render(<Image src={CDN} alt="fluid" width={width} />)
      expect(container.querySelector('img')!.getAttribute('loading')).toBe('lazy')
      expect(container.querySelector('img')!.getAttribute('sizes')).toBe('100vw')
    }
  })

  it('describes a viewport width as itself — it is definite, not circular', () => {
    const { container } = render(<Image src={CDN} alt="half" width="50vw" />)
    expect(container.querySelector('img')!.getAttribute('sizes')).toBe('50vw')
  })

  it('keeps 100vw on an EAGER fluid image, because auto is inert there', () => {
    // Not an oversight and not symmetry for its own sake: `sizes="auto"` is
    // only defined for `loading="lazy"`. Verified in Chrome against the live
    // CDN — an eager image with `sizes="auto"` fell back to the bare original
    // exactly as `100vw` did. So the LCP image, which is deliberately eager,
    // has to keep an explicit answer, and `100vw` is the only safe one until
    // it can be told its real slot.
    fillCanvas([{ $id: 'hero', props: { src: CDN } }])
    const { container } = renderAsNode('hero', <Image src={CDN} alt="hero" />)
    const img = container.querySelector('img')!
    expect(img.getAttribute('loading')).toBe('eager')
    expect(img.getAttribute('sizes')).toBe('100vw')
  })

  it('prefers a pinned pixel slot over auto, on a lazy image too', () => {
    const { container } = render(<Image src={CDN} alt="thumb" width="240px" />)
    const img = container.querySelector('img')!
    expect(img.getAttribute('loading')).toBe('lazy')
    expect(img.getAttribute('sizes')).toBe('240px')
  })

  it('sets no sizes at all for a non-CDN url, which has no variants', () => {
    const { container } = render(
      <Image src="https://example.com/a.png" alt="ext" width="320px" />,
    )
    expect(container.querySelector('img')!.getAttribute('sizes')).toBeNull()
  })
})

/**
 * Intrinsic dimensions (AGL-2486).
 *
 * The pair exists to reserve the right box before the bytes arrive. With
 * `width: 100%; height: auto` an `<img>` is zero-height until it decodes, so
 * without the attributes every image on a page shifts the layout as it lands.
 *
 * The first assertion is load-bearing beyond this component: `Box` in some
 * MUI versions maps `width`/`height` to CSS system props, which would turn an
 * intrinsic pixel count into a hard CSS size and break every fluid image on
 * every site. This version applies `styleFunctionSx` alone, and this is what
 * says so out loud if that ever changes.
 */
describe('Image intrinsic dimensions (AGL-2486)', () => {
  const img = (element: JSX.Element) =>
    render(element).container.querySelector('img') as HTMLImageElement

  it('emits the pair as HTML attributes, not as CSS', () => {
    const element = img(
      <Image src="https://example.com/a.png" alt="a" intrinsicWidth={1600} intrinsicHeight={900} />,
    )
    expect(element.getAttribute('width')).toBe('1600')
    expect(element.getAttribute('height')).toBe('900')
    // The placement CSS is untouched — the attributes supply a ratio, the
    // style supplies the used size.
    expect(element.style.width || getComputedStyle(element).width).not.toBe(
      '1600px',
    )
  })

  it('emits nothing when only one of the pair is known', () => {
    const element = img(
      <Image src="https://example.com/a.png" alt="a" intrinsicWidth={1600} />,
    )
    expect(element.getAttribute('width')).toBeNull()
    expect(element.getAttribute('height')).toBeNull()
  })

  it('ignores a zero or negative capture rather than collapsing the image', () => {
    const element = img(
      <Image src="https://example.com/a.png" alt="a" intrinsicWidth={0} intrinsicHeight={0} />,
    )
    expect(element.getAttribute('width')).toBeNull()
    expect(element.getAttribute('height')).toBeNull()
  })

  it('leaves documents that carry no dimensions exactly as they render today', () => {
    const element = img(<Image src="https://example.com/a.png" alt="a" />)
    expect(element.getAttribute('width')).toBeNull()
    expect(element.getAttribute('height')).toBeNull()
  })
})

/**
 * A replaced image reserves the replacement's box (AGL-2833).
 *
 * The composition lays the asset's current pair over the node before the page
 * renders, so what reaches the `<img>` is the replacement's ratio rather than
 * the one the pick copied.
 */
describe('Image composed from a replaced asset (AGL-2833)', () => {
  it("renders the replacement's pair where the node stored the pick's", () => {
    const nodes = applyMediaAssetFacts(
      {
        photo: {
          componentId: 'image',
          props: {
            src: 'media:site1/photo',
            alt: 'a',
            intrinsicWidth: 1200,
            intrinsicHeight: 630,
          },
        },
      },
      new Map([['site1/photo', { width: 480, height: 480 }]]),
    )
    const element = render(
      <Image {...(nodes.photo.props as ImageProps)} />,
    ).container.querySelector('img') as HTMLImageElement
    expect(element.getAttribute('width')).toBe('480')
    expect(element.getAttribute('height')).toBe('480')
  })
})

/**
 * Sizes from where the image sits (AGL-3485).
 *
 * Every image said `sizes="100vw"`, so a 68px logo downloaded the 1920px
 * variant. The answer is now, in order: the author's Sizes attribute, a pixel
 * width, a pixel height at a known shape, and per breakpoint band what the
 * Besigner measured, else what the layout states, else 100vw.
 */
describe('Image sizes from layout and measurement (AGL-3485)', () => {
  const CDN = '/api/media/cdn/org123/asset456'
  afterEach(() => {
    Aglyn.canvas.clearNodes()
    Aglyn.clearRecordedRenderedWidths()
  })

  /** A tree with real parents, so the image can read the layout around it. */
  const fillTree = (
    nodes: Array<{
      $id: string
      parentId?: string
      componentId?: string
      props?: any
      sx?: any
    }>,
  ) => {
    const children = (parentId: string) =>
      nodes
        .filter((node) => (node.parentId ?? Aglyn.NODE_ROOT_ID) === parentId)
        .map((node) => node.$id)
    Aglyn.canvas.setNodes({
      [Aglyn.NODE_ROOT_ID]: {
        $id: Aglyn.NODE_ROOT_ID,
        type: Aglyn.NodeType.NODE,
        componentId: 'box',
        nodes: children(Aglyn.NODE_ROOT_ID),
      },
      ...Object.fromEntries(
        nodes.map((node) => [
          node.$id,
          {
            $id: node.$id,
            type: Aglyn.NodeType.NODE,
            parentId: node.parentId ?? Aglyn.NODE_ROOT_ID,
            componentId: node.componentId ?? 'image',
            props: node.props ?? {},
            ...(node.sx ? { sx: node.sx } : {}),
            nodes: children(node.$id),
          },
        ]),
      ),
    } as any)
  }

  const sizesOf = (nodeId: string, element: React.ReactElement) =>
    renderAsNode(nodeId, element)
      .container.querySelector('img')!
      .getAttribute('sizes')

  it("honors the author's Sizes attribute verbatim", () => {
    const { container } = render(
      <Image src={CDN} alt="a" sizes="(min-width: 700px) 50vw, 90vw" />,
    )
    expect(container.querySelector('img')!.getAttribute('sizes')).toBe(
      '(min-width: 700px) 50vw, 90vw',
    )
  })

  it('offers Sizes in the Attributes panel as a plain text field', () => {
    const field = schema.attributes?.find(
      (attribute) => attribute.name === 'sizes',
    )
    expect(field?.component).toBe(Aglyn.FieldComponentType.TEXT_FIELD)
    expect(field?.label).toBe('Sizes')
  })

  it('reads a Grid cell span: xs:12 md:4 is a third from md up', () => {
    fillTree([
      { $id: 'row', componentId: 'muiGrid', props: { container: true } },
      {
        $id: 'cell',
        parentId: 'row',
        componentId: 'muiGrid',
        props: { size: 'xs:12 md:4' },
      },
      { $id: 'card', parentId: 'cell', props: { src: CDN } },
    ])
    expect(sizesOf('card', <Image src={CDN} alt="card" />)).toBe(
      '(min-width: 900px) 33.3vw, 100vw',
    )
  })

  it("takes the row's own column count, and multiplies nested cells", () => {
    fillTree([
      {
        $id: 'row',
        componentId: 'muiGrid',
        props: { container: true, columns: 6 },
      },
      {
        $id: 'cell',
        parentId: 'row',
        componentId: 'muiGrid',
        props: { size: '3', container: true },
      },
      {
        $id: 'inner',
        parentId: 'cell',
        componentId: 'muiGrid',
        props: { size: 'xs:12 sm:6' },
      },
      { $id: 'pic', parentId: 'inner', props: { src: CDN } },
    ])
    expect(sizesOf('pic', <Image src={CDN} alt="pic" />)).toBe(
      '(min-width: 600px) 25vw, 50vw',
    )
  })

  it('reads a repeat(n, 1fr) grid per breakpoint', () => {
    fillTree([
      {
        $id: 'grid',
        componentId: 'box',
        sx: {
          display: 'grid',
          gridTemplateColumns: {
            xs: 'repeat(1, 1fr)',
            sm: 'repeat(2, 1fr)',
            md: 'repeat(3, 1fr)',
          },
        },
      },
      { $id: 'tile', parentId: 'grid', props: { src: CDN } },
    ])
    expect(sizesOf('tile', <Image src={CDN} alt="tile" />)).toBe(
      '(min-width: 900px) 33.3vw, (min-width: 600px) 50vw, 100vw',
    )
  })

  it('knows nothing of an auto cell, and falls back to 100vw there', () => {
    fillTree([
      { $id: 'row', componentId: 'muiGrid', props: { container: true } },
      {
        $id: 'cell',
        parentId: 'row',
        componentId: 'muiGrid',
        props: { size: 'auto' },
      },
      { $id: 'logo', parentId: 'cell', props: { src: CDN } },
    ])
    expect(sizesOf('logo', <Image src={CDN} alt="logo" />)).toBe('100vw')
  })

  it('prefers what the Besigner measured over what the layout states', () => {
    fillTree([
      { $id: 'row', componentId: 'muiGrid', props: { container: true } },
      {
        $id: 'cell',
        parentId: 'row',
        componentId: 'muiGrid',
        props: { size: 'xs:12 md:4' },
      },
      { $id: 'card', parentId: 'cell', props: { src: CDN } },
    ])
    expect(
      sizesOf(
        'card',
        <Image src={CDN} alt="card" renderedWidths={{ lg: 28.4 }} />,
      ),
    ).toBe('(min-width: 1200px) 28.4vw, (min-width: 900px) 33.3vw, 100vw')
  })

  it('lets a layout value that CHANGES above a measured band speak', () => {
    fillTree([
      { $id: 'row', componentId: 'muiGrid', props: { container: true } },
      {
        $id: 'cell',
        parentId: 'row',
        componentId: 'muiGrid',
        props: { size: 'xs:12 md:6 xl:3' },
      },
      { $id: 'card', parentId: 'cell', props: { src: CDN } },
    ])
    expect(
      sizesOf(
        'card',
        <Image src={CDN} alt="card" renderedWidths={{ md: 48 }} />,
      ),
    ).toBe('(min-width: 1536px) 25vw, (min-width: 900px) 48vw, 100vw')
  })

  it('turns a pixel height into a pixel width when the shape is known', () => {
    const { container } = render(
      <Image
        src={CDN}
        alt="logo"
        width="auto"
        height="56px"
        intrinsicWidth={340}
        intrinsicHeight={280}
      />,
    )
    expect(container.querySelector('img')!.getAttribute('sizes')).toBe('68px')
  })

  it('never puts the measurement or the version on the <img>', () => {
    const { container } = render(
      <Image
        src="media:site1/photo"
        alt="a"
        renderedWidths={{ md: 50 }}
        mediaVersion="abc123"
      />,
    )
    const img = container.querySelector('img')!
    expect(img.getAttribute('renderedWidths')).toBeNull()
    expect(img.getAttribute('renderedwidths')).toBeNull()
    expect(img.getAttribute('mediaversion')).toBeNull()
  })
})

describe('Image versioned URL (AGL-3485)', () => {
  it('names the versioned URL when the composition read a content hash', () => {
    const nodes = applyMediaAssetFacts(
      { photo: { componentId: 'image', props: { src: 'media:site1/photo' } } },
      new Map([['site1/photo', { contentHash: 'h4sh' }]]),
    )
    const img = render(
      <Image {...(nodes.photo.props as ImageProps)} alt="a" />,
    ).container.querySelector('img')!
    const token = `h4sh.${Aglyn.MEDIA_VARIANT_ENCODER_VERSION}`
    expect(img.getAttribute('src')).toBe(
      `/api/media/cdn/site1/photo?v=${token}`,
    )
    expect(img.getAttribute('srcset')).toContain(
      `/api/media/cdn/site1/photo?v=${token}&w=320 320w`,
    )
  })

  it('keeps the stable URL when nothing named a version', () => {
    const img = render(
      <Image src="media:site1/photo" alt="a" />,
    ).container.querySelector('img')!
    expect(img.getAttribute('src')).toBe('/api/media/cdn/site1/photo')
  })
})

describe('Image hero priority and preload (AGL-3485)', () => {
  const CDN = '/api/media/cdn/org123/asset456'
  afterEach(() => Aglyn.canvas.clearNodes())

  const serverRender = (nodeId: string, element: React.ReactElement) =>
    renderToString(
      <Aglyn.NodeIdentityContext.Provider value={nodeId}>
        {element}
      </Aglyn.NodeIdentityContext.Provider>,
    )

  /** The image preload React's server render emits ahead of the `<img>`. */
  const preloadOf = (html: string) =>
    /<link[^>]*rel="preload"[^>]*>/i.exec(html)?.[0] ?? ''

  it("ranks the hero, and its preload carries the rank, candidates and sizes", () => {
    fillCanvas([{ $id: 'hero', props: { src: CDN } }])
    const html = serverRender('hero', <Image src={CDN} alt="hero" />)
    expect(html).toMatch(/<img[^>]*fetchpriority="high"/i)
    const link = preloadOf(html)
    expect(link).toMatch(/as="image"/i)
    expect(link).toMatch(/fetchpriority="high"/i)
    expect(link).toMatch(new RegExp(`imagesrcset="${CDN}\\?w=160 160w`, 'i'))
    expect(link).toMatch(new RegExp(`${CDN}\\?w=320 320w`, 'i'))
    expect(link).toMatch(/imagesizes="100vw"/i)
  })

  it('gives a small screen lead — a logo — no rank', () => {
    fillCanvas([{ $id: 'logo', props: { src: CDN } }])
    const html = serverRender(
      'logo',
      <Image src={CDN} alt="logo" renderedWidths={{ xs: 30, lg: 5 }} />,
    )
    expect(html).not.toMatch(/fetchpriority/i)
    expect(html).toContain('loading="eager"')
    // Its preload names its real slot, not the whole viewport.
    expect(preloadOf(html)).toMatch(/imagesizes="\(min-width: 1200px\) 5vw, 30vw"/i)
  })

  it('ranks nothing on an editing surface', () => {
    fillCanvas([{ $id: 'hero', props: { src: CDN } }])
    const html = serverRender('hero', editing(<Image src={CDN} alt="hero" />))
    expect(html).not.toMatch(/fetchpriority/i)
  })
})

describe('Image records its rendered width on the canvas (AGL-3485)', () => {
  const CDN = '/api/media/cdn/org123/asset456'
  const observers: Array<() => void> = []
  const original = (globalThis as any).ResizeObserver
  beforeEach(() => {
    ;(globalThis as any).ResizeObserver = class {
      constructor(private callback: () => void) {
        observers.push(() => this.callback())
      }
      observe() {}
      disconnect() {}
    }
  })
  afterEach(() => {
    ;(globalThis as any).ResizeObserver = original
    observers.length = 0
    Aglyn.clearRecordedRenderedWidths()
  })

  const onCanvas = (element: JSX.Element) => (
    <Aglyn.ScreenLinkContext.Provider
      value={{ suppressNavigation: true, editorInert: true }}
    >
      <Aglyn.NodeIdentityContext.Provider value="card">
        {element}
      </Aglyn.NodeIdentityContext.Provider>
    </Aglyn.ScreenLinkContext.Provider>
  )

  it('records its share of the page as it lays out', () => {
    const { container } = render(onCanvas(<Image src={CDN} alt="card" />))
    const img = container.querySelector('img')!
    img.getBoundingClientRect = () => ({ width: 320 }) as DOMRect
    Object.defineProperty(document.documentElement, 'clientWidth', {
      configurable: true,
      value: 1280,
    })
    observers.forEach((notify) => notify())
    // jsdom has no matchMedia, so the band is the narrowest.
    expect(Aglyn.recordedRenderedWidths('card')).toEqual({ xs: 25 })
  })

  it('records nothing off the canvas', () => {
    const { container } = render(
      <Aglyn.NodeIdentityContext.Provider value="card">
        <Image src={CDN} alt="card" />
      </Aglyn.NodeIdentityContext.Provider>,
    )
    expect(container.querySelector('img')).toBeTruthy()
    expect(observers).toHaveLength(0)
    expect(Aglyn.recordedRenderedWidths('card')).toEqual({})
  })
})

describe('Image link: open in a new tab (AGL-4261)', () => {
  const picture = { src: 'https://example.com/a.png', alt: 'A card' }

  it('opens an external link in a new tab, with no opener', () => {
    const { container } = render(
      <Image {...picture} href="https://example.org/" newTab />,
    )
    const link = container.querySelector('a') as HTMLAnchorElement
    expect(link.getAttribute('href')).toBe('https://example.org/')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('keeps a link to the site itself in the tab, switch or not', () => {
    const { container } = render(<Image {...picture} href="/pricing" newTab />)
    const link = container.querySelector('a') as HTMLAnchorElement
    expect(link.getAttribute('target')).toBeNull()
  })

  it('stays in the tab while the switch is off', () => {
    const { container } = render(
      <Image {...picture} href="https://example.org/" />,
    )
    expect(
      (container.querySelector('a') as HTMLAnchorElement).getAttribute(
        'target',
      ),
    ).toBeNull()
  })

  it('does nothing without a link, and never reaches the picture', () => {
    const { container } = render(<Image {...picture} newTab />)
    expect(container.querySelector('a')).toBeNull()
    expect(container.querySelector('img')?.hasAttribute('newtab')).toBe(false)
  })

  it('offers the switch in the attributes panel', () => {
    const field = schema.attributes?.find(
      (attribute) => attribute.name === 'newTab',
    )
    expect(field?.component).toBe(Aglyn.FieldComponentType.SWITCH)
  })
})
