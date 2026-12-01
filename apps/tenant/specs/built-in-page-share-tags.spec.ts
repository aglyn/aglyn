/**
 * @jest-environment node
 *
 * Must stay the FIRST block comment in the file — Jest reads the pragma only
 * from the opening docblock, so a license header above it silently leaves the
 * suite on jsdom.
 *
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
 * THE SHARE TAGS OF THE PAGES THE PLATFORM SERVES: /signin, /signup,
 * /recover and /search.
 *
 * A crawler-UA audit of live stores found these emitting a title and a
 * noindex and nothing else: no canonical, no og:*, no twitter:*, even on a
 * site whose designed sign-in page carries its own `seo.image`. A sign-up
 * link texted to a customer previewed with no picture. They stay noindex;
 * they now share as the site.
 */

jest.mock('../app/[host]/[scheme]/[[...slug]]/load-page-data', () => ({
  __esModule: true,
  loadPageData: jest.fn(),
}))
jest.mock('../app/[host]/[scheme]/[[...slug]]/catch-all-client', () => ({
  __esModule: true,
  default: () => null,
}))
jest.mock('../app/[host]/host-data', () => ({
  __esModule: true,
  getHostCached: jest.fn(),
}))
jest.mock('../app/[host]/[scheme]/search/search-results.component', () => ({
  __esModule: true,
  default: 'SearchResults',
}))
// The platform attribution read reaches Firestore; nothing here asks it.
jest.mock('../utils/platform-attribution', () => ({
  __esModule: true,
  hostShowsPlatformAttribution: async () => false,
}))
jest.mock('@aglyn/tenant-runtime/social-image-facts', () => ({
  __esModule: true,
  ...jest.requireActual('@aglyn/tenant-runtime/social-image-facts'),
  getSocialImageAssetFacts: jest.fn(async () => undefined),
}))

import { getSocialImageAssetFacts } from '@aglyn/tenant-runtime/social-image-facts'
import { getHostCached } from '../app/[host]/host-data'
import { loadPageData } from '../app/[host]/[scheme]/[[...slug]]/load-page-data'
import { generateMetadata } from '../app/[host]/[scheme]/[[...slug]]/page'
import { generateMetadata as searchMetadata } from '../app/[host]/[scheme]/search/page'

const mockLoad = loadPageData as jest.Mock
const mockHost = getHostCached as jest.Mock
const mockFacts = getSocialImageAssetFacts as jest.Mock

const SITE_CARD = 'https://cdn.example/site-card.jpg'
const SIGNIN_CARD = 'https://cdn.example/signin-card.jpg'

const HOST = {
  $id: 'host-1',
  subdomain: 'acme',
  cname: 'shop.example',
  displayName: 'Acme',
  screens: {},
  seo: {
    title: 'Acme Widgets',
    description: 'Widgets, made well.',
    image: SITE_CARD,
    imageWidth: 1200,
    imageHeight: 630,
    imageAlt: 'Acme Widgets',
  },
}

const metadataFor = (slug: string[]) =>
  generateMetadata({
    params: Promise.resolve({ host: 'acme', slug }),
  } as never) as Promise<any>

beforeEach(() => jest.clearAllMocks())

describe.each(['signin', 'signup', 'recover'])('the built-in /%s form', (page) => {
  beforeEach(() =>
    mockLoad.mockResolvedValue({
      props: { data: { host: HOST }, nodes: null, membershipPage: page },
    }),
  )

  it('stays noindex', async () => {
    expect((await metadataFor([page])).robots).toEqual({ index: false, follow: true })
  })

  it('names its own address on the custom domain', async () => {
    const metadata = await metadataFor([page])
    expect(metadata.alternates.canonical).toBe(`https://shop.example/${page}`)
    expect(metadata.openGraph.url).toBe(`https://shop.example/${page}`)
  })

  it('shares as the site: the default card with its size and alt, and the large card', async () => {
    const metadata = await metadataFor([page])
    expect(metadata.openGraph.title).toBe(metadata.title)
    expect(metadata.openGraph.description).toBe('Widgets, made well.')
    expect(metadata.openGraph.siteName).toBe('Acme Widgets')
    expect(metadata.openGraph.images).toEqual([
      { url: SITE_CARD, width: 1200, height: 630, alt: 'Acme Widgets' },
    ])
    expect(metadata.twitter.card).toBe('summary_large_image')
    expect(metadata.twitter.images).toEqual(metadata.openGraph.images)
  })
})

describe('a designed sign-in page', () => {
  it("shares the page's own card ahead of the site default", async () => {
    mockLoad.mockResolvedValue({
      props: {
        data: {
          host: HOST,
          screen: {
            data: {
              $id: 'signin-screen',
              displayName: 'Sign in',
              seo: {
                image: SIGNIN_CARD,
                imageWidth: 1200,
                imageHeight: 630,
                imageAlt: 'Sign in to Acme',
                description: 'Your orders, saved.',
              },
            },
          },
        },
        nodes: {},
        membershipPage: 'signin',
      },
    })
    const metadata = await metadataFor(['signin'])
    expect(metadata.robots).toEqual({ index: false, follow: true })
    expect(metadata.openGraph.images).toEqual([
      { url: SIGNIN_CARD, width: 1200, height: 630, alt: 'Sign in to Acme' },
    ])
    expect(metadata.openGraph.description).toBe('Your orders, saved.')
  })
})

describe('the built-in /search page', () => {
  beforeEach(() => mockHost.mockResolvedValue({ host: HOST }))

  const search = () =>
    searchMetadata({
      params: Promise.resolve({ host: 'acme' }),
      searchParams: Promise.resolve({}),
    } as never) as Promise<any>

  it('stays noindex and shares as the site', async () => {
    const metadata = await search()
    expect(metadata.robots).toEqual({ index: false, follow: true })
    expect(metadata.alternates.canonical).toBe('https://shop.example/search')
    expect(metadata.openGraph.images).toEqual([
      { url: SITE_CARD, width: 1200, height: 630, alt: 'Acme Widgets' },
    ])
    expect(metadata.twitter.card).toBe('summary_large_image')
  })

  it("takes the card's size from its asset when the asset records one", async () => {
    mockFacts.mockResolvedValueOnce({ [SITE_CARD]: { width: 1600, height: 840 } })
    const metadata = await search()
    expect(mockFacts).toHaveBeenCalledWith({ hostId: 'host-1', images: [SITE_CARD] })
    expect(metadata.openGraph.images[0]).toMatchObject({ width: 1600, height: 840 })
  })

  it('claims a small card when the site has no default image', async () => {
    mockHost.mockResolvedValue({ host: { ...HOST, seo: { title: 'Acme Widgets' } } })
    const metadata = await search()
    expect(metadata.twitter.card).toBe('summary')
    expect(metadata.openGraph).not.toHaveProperty('images')
  })
})
