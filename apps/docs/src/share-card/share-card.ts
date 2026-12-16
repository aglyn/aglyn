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
 * A share card for every docs page.
 *
 * Every page used to share the same site-wide picture
 * (`img/aglyn-social-card.png`), so a link to any page looked like a link to
 * the home page. The build now draws a 1200×630 JPEG for each page from what
 * the page already says about itself: its section, its title and its
 * description. A page whose front matter names its own `image:` (the printable
 * guides) keeps it.
 *
 * Everything here is pure, so the spec can hold it. Drawing and writing the
 * files is `render.ts`, run from `postBuild` in `docusaurus.config.ts`.
 */

/** The picture every page falls back to when it names none of its own. */
export const DEFAULT_SOCIAL_IMAGE = 'img/aglyn-social-card.png'

/**
 * The card's colours. They are painted into a JPEG, so no theme token can
 * reach them: the slate of the printable guides' covers, the brand blue
 * lightened for small type on slate, and the site's gradient.
 */
export const CARD_COLOURS = {
  ground: '#1B2029',
  eyebrow: '#7FC8FF',
  title: '#FFFFFF',
  body: '#AEB9C7',
  gradient: 'linear-gradient(90deg, #00B0FF, #7A5CF0 55%, #E040FB)',
} as const

export const CARD_WIDTH = 1200
export const CARD_HEIGHT = 630

/** What a built page says about itself, read from its `<head>`. */
export interface PageMeta {
  /** `og:url`, the page's canonical address. */
  url: string | null
  /** `og:title` with the site's " | Aglyn Docs" suffix taken off. */
  title: string
  description: string
  /** `og:image` as built. */
  image: string | null
  /** The breadcrumb trail's names, top level first, the page itself last. */
  breadcrumbs: string[]
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[body.toLowerCase()] ?? whole
  })
}

function escapeAttribute(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/** The `content` of the first `<meta>` whose `property` or `name` is `key`. */
function metaContent(html: string, key: string): string | null {
  const tag = new RegExp(
    `<meta[^>]*(?:property|name)="${key.replace(/[:.]/g, '\\$&')}"[^>]*>`,
    'i',
  ).exec(html)
  if (!tag) return null
  const content = /content="([^"]*)"/i.exec(tag[0])
  return content ? decodeEntities(content[1]) : null
}

export function readPageMeta(html: string, siteTitle: string): PageMeta {
  const rawTitle =
    metaContent(html, 'og:title') ??
    decodeEntities(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '')
  const suffix = ` | ${siteTitle}`
  const title = (
    rawTitle.endsWith(suffix) ? rawTitle.slice(0, -suffix.length) : rawTitle
  ).trim()

  const nav = /<nav[^>]*class="[^"]*theme-doc-breadcrumbs[^"]*"[^>]*>([\s\S]*?)<\/nav>/i.exec(
    html,
  )
  const breadcrumbs: string[] = []
  if (nav) {
    const item = /class="breadcrumbs__link"[^>]*>(?:\s*<span[^>]*>)?([^<]+)</g
    let match: RegExpExecArray | null
    while ((match = item.exec(nav[1])) !== null) {
      const name = decodeEntities(match[1]).trim()
      if (name) breadcrumbs.push(name)
    }
  }

  return {
    url: metaContent(html, 'og:url'),
    title: title || siteTitle,
    description: (metaContent(html, 'og:description') ?? '').trim(),
    image: metaContent(html, 'og:image'),
    breadcrumbs,
  }
}

/** True when the page shares the site-wide picture, not one of its own. */
export function usesDefaultImage(image: string | null): boolean {
  return image === null || image.endsWith(`/${DEFAULT_SOCIAL_IMAGE}`)
}

/**
 * `/commerce-and-bookings/orders` → `commerce-and-bookings/orders`; `/` →
 * `index`; `/404.html` → `404`.
 */
export function routeSlug(pathname: string): string {
  const slug = pathname
    .replace(/\.html$/, '')
    .split('/')
    .filter(Boolean)
    .map((part) => part.replace(/[^a-z0-9._-]+/gi, '-'))
    .join('/')
  return slug || 'index'
}

/** Where a page's card is written, relative to the build directory. */
export function cardPath(pathname: string): string {
  return `img/share/${routeSlug(pathname)}.jpg`
}

/** The card's full address, as the page's tags name it. */
export function cardUrl(siteUrl: string, pathname: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/${cardPath(pathname)}`
}

/**
 * True when the build has to draw this page's card: the page shares the
 * site-wide picture, or already names the card the build is about to draw
 * (the theme's `SiteMetadata` does, so the tags survive the page's scripts).
 */
export function needsCard(image: string | null, ownCardUrl: string): boolean {
  return usesDefaultImage(image) || image === ownCardUrl
}

/**
 * The three docs instances that have a name of their own, by the first
 * segment of the address. The main docs have none: the lockup on the card
 * already says "documentation".
 */
function instanceLabel(pathname: string): string | null {
  const first = pathname.split('/').filter(Boolean)[0]
  if (first === 'api') return 'API reference'
  if (first === 'learn') return 'Learn'
  if (first === 'help') return 'Help'
  return null
}

/**
 * The small line above the title: which part of the docs this is, and the
 * top-level section when the page sits inside one.
 */
export function eyebrowFor(pathname: string, breadcrumbs: string[]): string {
  const label = instanceLabel(pathname)
  // The last crumb is the page itself; a section is only worth naming when
  // there is one above it.
  const section = breadcrumbs.length > 1 ? breadcrumbs[0] : null
  if (label && section && section !== label) return `${label} · ${section}`
  return label ?? section ?? 'Docs'
}

/** Cut at a word boundary so the card never shows half a word. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  let kept = space > max * 0.6 ? cut.slice(0, space) : cut
  // "…so its products and…" reads as a mistake; end on a word that carries
  // meaning.
  for (let i = 0; i < 3; i += 1) {
    const trimmed = kept.replace(/[\s,.;:–—-]+$/, '').replace(DANGLING, '')
    if (trimmed === kept) break
    kept = trimmed
  }
  return `${kept.replace(/[\s,.;:–—-]+$/, '')}…`
}

const DANGLING = /\s+(?:a|an|and|as|at|by|for|from|in|into|of|on|or|so|that|the|then|to|with|your)$/i

/** Bigger type for short titles, so a two-word page doesn't float in space. */
export function titleSize(title: string): number {
  if (title.length <= 28) return 80
  if (title.length <= 48) return 68
  if (title.length <= 72) return 58
  return 50
}

export interface CardContent {
  eyebrow: string
  title: string
  description: string
}

export function cardContent(meta: PageMeta, pathname: string): CardContent {
  return {
    eyebrow: eyebrowFor(pathname, meta.breadcrumbs).toUpperCase(),
    title: clip(meta.title, 96),
    // About two lines at 28px across 980px.
    description: clip(meta.description, 118),
  }
}

/** Alt text for the card: what a screen reader says about the preview. */
export function cardAlt(meta: PageMeta, siteTitle: string): string {
  return `${meta.title} — ${siteTitle}`
}

/**
 * Point the page's `og:image` and `twitter:image` at its own card, and say
 * the card's size, type and alt text, which Docusaurus does not.
 */
export function applyCard(html: string, imageUrl: string, alt: string): string {
  const url = escapeAttribute(imageUrl)
  const altText = escapeAttribute(alt)
  let out = html.replace(
    /(<meta[^>]*(?:property|name)="(?:og:image|twitter:image)"[^>]*content=")[^"]*(")/gi,
    `$1${url}$2`,
  )
  const extra =
    `<meta property="og:image:width" content="${CARD_WIDTH}">` +
    `<meta property="og:image:height" content="${CARD_HEIGHT}">` +
    `<meta property="og:image:type" content="image/jpeg">` +
    `<meta property="og:image:alt" content="${altText}">` +
    `<meta name="twitter:image:alt" content="${altText}">`
  out = out.replace(/<meta[^>]*property="og:image"[^>]*>/i, (tag) => `${tag}${extra}`)
  return out
}

/**
 * Add the size, type and alt text to a page that keeps its own picture (the
 * printable guides' covers), leaving the picture itself alone.
 */
export function describeOwnImage(
  html: string,
  size: { width: number; height: number; type: string },
  alt: string,
): string {
  if (/property="og:image:width"/i.test(html)) return html
  const altText = escapeAttribute(alt)
  const extra =
    `<meta property="og:image:width" content="${size.width}">` +
    `<meta property="og:image:height" content="${size.height}">` +
    `<meta property="og:image:type" content="${escapeAttribute(size.type)}">` +
    `<meta property="og:image:alt" content="${altText}">` +
    `<meta name="twitter:image:alt" content="${altText}">`
  return html.replace(/<meta[^>]*property="og:image"[^>]*>/i, (tag) => `${tag}${extra}`)
}

/**
 * The card as a satori element tree: plain `{ type, props }` objects, so no
 * React is needed at build time.
 */
export function cardTree(content: CardContent, logoDataUri: string): unknown {
  const el = (
    type: string,
    style: Record<string, unknown>,
    children?: unknown,
    extra: Record<string, unknown> = {},
  ) => ({ type, props: { style, children, ...extra } })

  // The kit lockup is drawn on a 2200×240 box.
  const logoHeight = 48
  const logoWidth = Math.round((2200 / 240) * logoHeight)

  return el(
    'div',
    {
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      // satori sizes boxes content-box by default; without this the padding
      // is added to 1200×630 and the bottom of the card is cut off.
      boxSizing: 'border-box',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      padding: '64px 72px 68px',
      backgroundColor: CARD_COLOURS.ground,
      fontFamily: 'Raleway',
      position: 'relative',
    },
    [
      el('img', { width: logoWidth, height: logoHeight }, undefined, {
        src: logoDataUri,
        width: logoWidth,
        height: logoHeight,
      }),
      el('div', { display: 'flex', flexDirection: 'column' }, [
        el(
          'div',
          {
            display: 'flex',
            fontSize: 26,
            fontWeight: 600,
            letterSpacing: 3,
            color: CARD_COLOURS.eyebrow,
            marginBottom: 20,
          },
          content.eyebrow,
        ),
        el(
          'div',
          {
            display: 'flex',
            fontSize: titleSize(content.title),
            fontWeight: 700,
            lineHeight: 1.1,
            color: CARD_COLOURS.title,
            maxWidth: 1000,
          },
          content.title,
        ),
        content.description
          ? el(
              'div',
              {
                display: 'flex',
                fontSize: 28,
                fontWeight: 500,
                lineHeight: 1.4,
                color: CARD_COLOURS.body,
                marginTop: 24,
                maxWidth: 980,
              },
              content.description,
            )
          : el('div', { display: 'flex' }, ''),
      ]),
      el(
        'div',
        {
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 8,
          display: 'flex',
          backgroundImage: CARD_COLOURS.gradient,
        },
        '',
      ),
    ],
  )
}
