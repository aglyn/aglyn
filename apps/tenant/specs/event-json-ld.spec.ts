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
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * An entry of an EVENT collection publishes an Event (AGL-4292).
 *
 * The page head of an event entry keeps its canonical and share card, and its
 * structured data is an `Event` (or `SportsEvent`) built from the entry's
 * event fields, beside the same breadcrumb every entry gets — never an
 * `Article` claiming a race was "published" on the day its page was written.
 */

jest.mock('../app/[host]/[scheme]/[[...slug]]/load-page-data', () => ({
  __esModule: true,
  loadPageData: jest.fn(),
}))
jest.mock('../app/[host]/[scheme]/[[...slug]]/catch-all-client', () => ({
  __esModule: true,
  default: () => null,
}))

import { loadPageData } from '../app/[host]/[scheme]/[[...slug]]/load-page-data'
import CatchAllPage, {
  generateMetadata,
} from '../app/[host]/[scheme]/[[...slug]]/page'

const mockLoad = loadPageData as jest.Mock

const HOST = {
  $id: 'host-1',
  subdomain: 'acme',
  cname: 'custom.example',
  displayName: 'Acme Racing',
  screens: {},
  seo: {
    entity: {
      name: 'Acme Racing',
      logo: 'https://custom.example/logo.png',
      businessType: 'SportsActivityLocation',
      address: { streetAddress: '9 Office Rd', addressLocality: 'Springfield' },
    },
  },
}

const EVENT = {
  startDate: '2026-04-11',
  startTime: '10:00',
  timeZone: 'America/Chicago',
  venueName: 'Riverside Arena',
  offers: [{ label: 'Adult', price: 20 }],
  registrationUrl: 'https://custom.example/register',
}

const given = (entry: Record<string, unknown>, schemaType = 'Event') =>
  mockLoad.mockResolvedValue({
    props: {
      data: { host: HOST },
      nodes: null,
      content: {
        collection: { slug: 'races', displayName: 'Races', schemaType },
        entry: {
          $id: 'e1',
          title: 'Spring Race',
          slug: 'spring-race',
          excerpt: 'Round one.',
          coverImage: 'https://cdn.example/cover.jpg',
          ...entry,
        },
      },
    },
  })

const jsonLd = async () => {
  const tree = await CatchAllPage({
    params: Promise.resolve({ host: 'acme', slug: ['races', 'spring-race'] }),
  } as never)
  const blocks: any[] = []
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    const html = node.props?.dangerouslySetInnerHTML?.__html
    if (typeof html === 'string') blocks.push(JSON.parse(html))
    walk(node.props?.children)
  }
  walk(tree)
  return blocks
}

beforeEach(() => jest.clearAllMocks())

describe('event entry structured data (AGL-4292)', () => {
  it('publishes a SportsEvent for a sports business, with no Article', async () => {
    given({ event: EVENT })
    const blocks = await jsonLd()
    const types = blocks.map((block) => block['@type'])
    expect(types).toContain('SportsEvent')
    expect(types).toContain('BreadcrumbList')
    expect(types).not.toContain('Article')
    const event = blocks.find((block) => block['@type'] === 'SportsEvent')
    expect(event).toMatchObject({
      name: 'Spring Race',
      description: 'Round one.',
      startDate: '2026-04-11T10:00:00-05:00',
      url: 'https://custom.example/races/spring-race',
      image: ['https://cdn.example/cover.jpg'],
      location: {
        '@type': 'Place',
        name: 'Riverside Arena',
        address: { '@type': 'PostalAddress', streetAddress: '9 Office Rd' },
      },
      organizer: {
        '@type': 'Organization',
        name: 'Acme Racing',
        logo: 'https://custom.example/logo.png',
      },
      offers: { price: '20.00', priceCurrency: 'USD' },
    })
  })

  it('falls back to an Article for an event-collection entry with no date', async () => {
    given({})
    const types = (await jsonLd()).map((block) => block['@type'])
    expect(types).toContain('Article')
    expect(types).not.toContain('Event')
    expect(types).not.toContain('SportsEvent')
  })

  it('keeps the canonical and a website share card on an event entry', async () => {
    given({ event: EVENT })
    const metadata: any = await generateMetadata({
      params: Promise.resolve({ host: 'acme', slug: ['races', 'spring-race'] }),
    } as never)
    expect(metadata.alternates.canonical).toBe(
      'https://custom.example/races/spring-race',
    )
    expect(metadata.openGraph.type).toBe('website')
    expect(metadata.openGraph.publishedTime).toBeUndefined()
    expect(metadata.openGraph.url).toBe('https://custom.example/races/spring-race')
    expect(metadata.twitter.card).toBe('summary_large_image')
  })
})
