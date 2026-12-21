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
 * Every docs page shares its own card, not the site-wide picture.
 *
 * The drawing itself is checked by building the site (it prints how many
 * cards it drew); this holds the parts that decide what each card says and
 * what the page's tags point at.
 */

import {
  applyCard,
  cardContent,
  cardPath,
  clip,
  describeOwnImage,
  eyebrowFor,
  readPageMeta,
  usesDefaultImage,
  cardUrl,
  needsCard,
} from '../src/share-card/share-card'

const page = (head: string, body = '') =>
  `<html><head>${head}</head><body>${body}</body></html>`

const DEFAULT_HEAD =
  '<meta data-rh="true" name="twitter:card" content="summary_large_image">' +
  '<meta data-rh="true" property="og:image" content="https://docs.aglyn.com/img/aglyn-social-card.png">' +
  '<meta data-rh="true" name="twitter:image" content="https://docs.aglyn.com/img/aglyn-social-card.png">' +
  '<meta data-rh="true" property="og:url" content="https://docs.aglyn.com/commerce-and-bookings/commerce/orders">' +
  '<meta data-rh="true" property="og:title" content="Orders &amp; refunds | Aglyn Docs">' +
  '<meta data-rh="true" property="og:description" content="Find, fulfil and refund an order.">' +
  '<title data-rh="true">Orders &amp; refunds | Aglyn Docs</title>'

const BREADCRUMBS =
  '<nav class="theme-doc-breadcrumbs breadcrumbsContainer_x" aria-label="Breadcrumbs"><ul class="breadcrumbs">' +
  '<li class="breadcrumbs__item"><a aria-label="Home page" class="breadcrumbs__link" href="/"><svg></svg></a></li>' +
  '<li class="breadcrumbs__item"><a class="breadcrumbs__link" itemprop="item" href="/commerce-and-bookings"><span itemprop="name">Commerce &amp; bookings</span></a></li>' +
  '<li class="breadcrumbs__item"><span class="breadcrumbs__link">Commerce</span></li>' +
  '<li class="breadcrumbs__item breadcrumbs__item--active"><span class="breadcrumbs__link" itemprop="name">Orders &amp; refunds</span></li>' +
  '</ul></nav>'

describe('readPageMeta', () => {
  it('reads the title without the site suffix, the description and the trail', () => {
    const meta = readPageMeta(page(DEFAULT_HEAD, BREADCRUMBS), 'Aglyn Docs')
    expect(meta.title).toBe('Orders & refunds')
    expect(meta.description).toBe('Find, fulfil and refund an order.')
    expect(meta.url).toBe('https://docs.aglyn.com/commerce-and-bookings/commerce/orders')
    expect(meta.breadcrumbs).toEqual(['Commerce & bookings', 'Commerce', 'Orders & refunds'])
    expect(usesDefaultImage(meta.image)).toBe(true)
  })

  it('knows a page that names its own picture', () => {
    const meta = readPageMeta(
      page('<meta property="og:image" content="https://docs.aglyn.com/img/guides/og/setup-guides.jpg">'),
      'Aglyn Docs',
    )
    expect(usesDefaultImage(meta.image)).toBe(false)
  })
})

describe('what the card says', () => {
  it('names the instance and the top-level section', () => {
    expect(eyebrowFor('/api/resources/orders', ['Resources', 'Orders'])).toBe(
      'API reference · Resources',
    )
    expect(eyebrowFor('/help/faq', ['FAQ'])).toBe('Help')
    // The lockup already says "documentation", so main docs name the section.
    expect(eyebrowFor('/commerce-and-bookings/commerce/orders', ['Commerce & bookings', 'x'])).toBe(
      'Commerce & bookings',
    )
    expect(eyebrowFor('/', [])).toBe('Docs')
  })

  it('clips at a word and never ends on a dangling word', () => {
    const text = 'Connect your own account to get rates and buy labels there, so its products and orders flow back'
    const out = clip(text, 74)
    expect(out.endsWith('…')).toBe(true)
    expect(out.length).toBeLessThanOrEqual(74)
    expect(out).not.toMatch(/\s(and|so|to|the)…$/)
    expect(clip('Short.', 74)).toBe('Short.')
  })

  it('uppercases the eyebrow and keeps the title', () => {
    const meta = readPageMeta(page(DEFAULT_HEAD, BREADCRUMBS), 'Aglyn Docs')
    const content = cardContent(meta, '/commerce-and-bookings/commerce/orders')
    expect(content.eyebrow).toBe('COMMERCE & BOOKINGS')
    expect(content.title).toBe('Orders & refunds')
  })
})

describe('where the card goes', () => {
  it('mirrors the address under img/share', () => {
    expect(cardPath('/commerce-and-bookings/commerce/orders')).toBe(
      'img/share/commerce-and-bookings/commerce/orders.jpg',
    )
    expect(cardPath('/')).toBe('img/share/index.jpg')
    expect(cardPath('/404.html')).toBe('img/share/404.jpg')
  })
})

describe('which pages the build draws a card for', () => {
  const own = cardUrl('https://docs.aglyn.com/', '/commerce-and-bookings/commerce/orders')

  it('names the card by the page address, whatever slash the site URL ends on', () => {
    expect(own).toBe('https://docs.aglyn.com/img/share/commerce-and-bookings/commerce/orders.jpg')
    expect(cardUrl('https://docs.aglyn.com', '/')).toBe('https://docs.aglyn.com/img/share/index.jpg')
  })

  it('draws one for a page on the site-wide picture', () => {
    expect(needsCard('https://docs.aglyn.com/img/aglyn-social-card.png', own)).toBe(true)
  })

  it('draws one for a page that already names its card, as the theme now renders it', () => {
    // The theme names the card so it survives the page's scripts. If the
    // build read that as "has its own picture", the file would never exist.
    expect(needsCard(own, own)).toBe(true)
  })

  it('leaves a page with a picture of its own alone', () => {
    expect(needsCard('https://docs.aglyn.com/img/guides/og/setup-guides.jpg', own)).toBe(false)
  })
})

describe('the page tags', () => {
  it('point og:image and twitter:image at the card and describe it', () => {
    const url = 'https://docs.aglyn.com/img/share/commerce-and-bookings/commerce/orders.jpg'
    const html = applyCard(page(DEFAULT_HEAD), url, 'Orders & refunds — Aglyn Docs')
    expect(html).not.toContain('aglyn-social-card.png')
    expect(html).toContain(`property="og:image" content="${url}"`)
    expect(html).toContain(`name="twitter:image" content="${url}"`)
    expect(html).toContain('<meta property="og:image:width" content="1200">')
    expect(html).toContain('<meta property="og:image:height" content="630">')
    expect(html).toContain('<meta property="og:image:type" content="image/jpeg">')
    expect(html).toContain('content="Orders &amp; refunds — Aglyn Docs"')
    expect(html.match(/og:image:width/g)).toHaveLength(1)
  })

  it('describes a page’s own picture without replacing it', () => {
    const head = '<meta property="og:image" content="https://docs.aglyn.com/img/guides/og/setup-guides.jpg">'
    const html = describeOwnImage(
      page(head),
      { width: 1200, height: 630, type: 'image/jpeg' },
      'Setup guides — Aglyn Docs',
    )
    expect(html).toContain('img/guides/og/setup-guides.jpg')
    expect(html).toContain('<meta property="og:image:width" content="1200">')
    // Run twice, it adds nothing the second time.
    expect(describeOwnImage(html, { width: 1, height: 1, type: 'x' }, 'x')).toBe(html)
  })
})
