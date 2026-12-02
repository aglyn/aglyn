/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it
 * is silently ignored, and this suite needs `Request`/`Response`.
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
 * The extended `/api/edit-context` payload (AGL-1829). `buildRoute` and the
 * plugin-set composition are the REAL implementations — only the Firestore
 * reads, the token verify and the release-flag verdicts are faked — so these
 * assertions pin actual console URLs, not mock echoes. Pinned:
 *
 * - draftChanges is TRUE when the screen's most recently touched version is
 *   not the live pointer, FALSE when it is — and the versions read happens
 *   only on this editor-only call (the fake counts every query);
 * - quick links are real buildRoute output for the org slug + subdomain;
 * - Inbox/Orders render only what the host's effective plugin set justifies:
 *   a host-level `disabledPlugins` entry removes its link, a release-flag
 *   subtraction removes its link, and Orders deep-links the `orders` SECTION
 *   beneath the products surface;
 * - a bad token still gets a flat 401 before any read happens.
 */

interface FakeDocData {
  [field: string]: unknown
}

let mockHostData: FakeDocData | null
let mockScreenData: FakeDocData | null
let mockOrgData: FakeDocData | null
let mockLatestVersionId: string | null
let mockVersionQueries: number
let mockFlagFilter: (ids: readonly string[]) => string[]
// The AGL-82 analytics day docs the stat cluster reads (AGL-1829 follow-on).
let mockAnalyticsDayData: FakeDocData | null
let mockAnalyticsDayThrow: boolean
let mockAnalyticsDayId: string | undefined
let mockScreenAnalyticsData: FakeDocData | null
let mockScreenAnalyticsReads: number
let mockScreenAnalyticsDocId: string | undefined
// The collection doc the AGL-1845 fallback queries by slug on a map miss.
let mockCollectionData: FakeDocData | null
let mockCollectionShadowData: FakeDocData | null
let mockCollectionQueries: number
let mockCollectionSlugQueried: string | undefined
// The entry an entry route renders, looked up by slug inside the collection.
let mockEntryId: string | null
let mockEntrySlugQueried: string | undefined

function docSnapshot(data: FakeDocData | null) {
  return {
    exists: data !== null,
    data: () => data ?? undefined,
    get: (field: string) => (data ? data[field] : undefined),
  }
}

/**
 * Minimal Firestore double for the exact chains the route walks:
 * a host doc, its screen doc, the screen's versions orderBy+limit
 * query, the org doc, and the AGL-82 analytics day docs (host-wide and
 * per-screen). Subcollections dispatch BY NAME so a new read the route
 * grows cannot silently answer with the wrong document.
 */
function hostSubcollection(sub: string) {
  if (sub === 'screens') {
    return {
      withConverter: () => ({
        doc: () => ({ get: async () => docSnapshot(mockScreenData) }),
      }),
      doc: () => ({
        collection: (inner: string) => {
          expect(inner).toBe('versions')
          return {
            orderBy: (field: string, direction: string) => ({
              limit: (count: number) => ({
                get: async () => {
                  mockVersionQueries += 1
                  expect(field).toBe('updatedAt')
                  expect(direction).toBe('desc')
                  expect(count).toBe(1)
                  return {
                    docs: mockLatestVersionId
                      ? [{ id: mockLatestVersionId }]
                      : [],
                  }
                },
              }),
            }),
          }
        },
      }),
    }
  }
  if (sub === 'analytics') {
    return {
      doc: (id: string) => ({
        get: async () => {
          if (mockAnalyticsDayThrow) throw new Error('unavailable')
          mockAnalyticsDayId = id
          return docSnapshot(mockAnalyticsDayData)
        },
      }),
    }
  }
  if (sub === 'collections') {
    return {
      where: (field: string, op: string, value: string) => {
        expect(field).toBe('slug')
        expect(op).toBe('==')
        return {
          limit: (count: number) => ({
            get: async () => {
              // A WINDOW, not `limit(1)` — a slug is unique only within a
              // kind, so the route has to see the shadowing doc to skip it
              // (AGL-954, restated for AGL-1845). Pinning 1 here is what
              // made the divergence from `findContentCollection` invisible.
              expect(count).toBe(5)
              mockCollectionQueries += 1
              mockCollectionSlugQueried = value
              // Firestore returns no useful order across kinds, so the
              // shadow is served FIRST — the position that broke it.
              return {
                docs: [
                  ...(mockCollectionShadowData
                    ? [docSnapshot(mockCollectionShadowData)]
                    : []),
                  ...(mockCollectionData
                    ? [
                        {
                          ...docSnapshot(mockCollectionData),
                          id: 'col-blog',
                          ref: {
                            collection: (inner: string) => {
                              expect(inner).toBe('entries')
                              return {
                                where: (
                                  entryField: string,
                                  entryOp: string,
                                  entrySlug: string,
                                ) => {
                                  expect(entryField).toBe('slug')
                                  expect(entryOp).toBe('==')
                                  mockEntrySlugQueried = entrySlug
                                  return {
                                    limit: () => ({
                                      get: async () => ({
                                        docs: mockEntryId
                                          ? [{ id: mockEntryId }]
                                          : [],
                                      }),
                                    }),
                                  }
                                },
                              }
                            },
                          },
                        },
                      ]
                    : []),
                ],
              }
            },
          }),
        }
      },
    }
  }
  if (sub === 'screenAnalytics') {
    return {
      doc: (id: string) => ({
        get: async () => {
          mockScreenAnalyticsReads += 1
          mockScreenAnalyticsDocId = id
          return docSnapshot(mockScreenAnalyticsData)
        },
      }),
    }
  }
  throw new Error(`Unexpected host subcollection: ${sub}`)
}

function mockFirestore() {
  return {
    collection: (name: string) => ({
      withConverter: () => ({
        doc: () => ({
          get: async () =>
            docSnapshot(name === 'hosts' ? mockHostData : mockScreenData),
        }),
      }),
      doc: () => ({
        get: async () =>
          docSnapshot(name === 'orgs' ? mockOrgData : mockHostData),
        collection: hostSubcollection,
      }),
    }),
  }
}

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({ firestore: () => mockFirestore() }),
  },
  hostConverter: {},
  screenConverter: {},
  isServerReleaseFlagOnForOrg: jest.fn(async () => true),
  verifyEditAccessToken: (token: unknown) =>
    token === 'good-token'
      ? { hostId: 'host-1', uid: 'user-1', exp: 123456 }
      : null,
  filterEnabledPluginsByReleaseFlags: jest.fn(async (ids: readonly string[]) =>
    mockFlagFilter(ids),
  ),
}))

// The plugins' server declarations stay unloaded here: the spec registers
// the one edit-context answer it means to test, below.
const mockEnsureAll = jest.fn(async () => undefined)
jest.mock('../utils/server-plugin-loader', () => ({
  __esModule: true,
  serverPluginLoader: { ensureAll: () => mockEnsureAll() },
}))

import { registerSiteEditContextResolver } from '@aglyn/aglyn/server'
import { POST } from '../app/api/edit-context/route'

// A plugin page (commerce's /products/{slug}), answered the way a plugin
// answers it: the template, the record's noun and its editor path.
let mockPluginPdpScreenId: string | null = null
registerSiteEditContextResolver(async ({ path }) =>
  path === '/products/black-hoodie'
    ? {
        templateScreenId: mockPluginPdpScreenId,
        collectionName: 'Products',
        entry: true,
        entryNoun: 'product',
        recordEditPath: '/products/catalog?product=prod-9',
      }
    : undefined,
)

// A dataset record page (AGL-4264), answered the way the data plugin answers
// it: the record template, the dataset's name, and the record's editor on the
// site's Data page. No noun, so the bar says "entry" as on a blog post.
registerSiteEditContextResolver(async ({ path }) =>
  path === '/projects/roof-panel'
    ? {
        templateScreenId: 'screen-1',
        collectionName: 'Portfolio projects',
        entry: true,
        recordEditPath: '/data/ds-1/records/rec-1',
      }
    : undefined,
)

function contextRequest(token = 'good-token', path = '/about'): Request {
  return new Request('https://www.aglyn.com/api/edit-context', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', host: 'www.aglyn.com' },
    body: JSON.stringify({ token, path }),
  })
}

describe('/api/edit-context extended payload (AGL-1829)', () => {
  beforeEach(() => {
    mockHostData = {
      $id: 'host-1',
      orgId: 'org-1',
      subdomain: 'www',
      cname: 'www.aglyn.com',
      displayName: 'Aglyn Marketing',
      screens: { 'screen-1': 'about' },
    }
    mockScreenData = {
      $id: 'screen-1',
      displayName: 'About',
      versionId: 'v-live',
    }
    mockOrgData = { slug: 'acme', enabledPlugins: ['inbox', 'commerce'] }
    mockLatestVersionId = 'v-live'
    mockVersionQueries = 0
    mockFlagFilter = (ids) => [...ids]
    mockAnalyticsDayData = { total: 128 }
    mockAnalyticsDayThrow = false
    mockAnalyticsDayId = undefined
    mockScreenAnalyticsData = { total: 12 }
    mockScreenAnalyticsReads = 0
    mockScreenAnalyticsDocId = undefined
    mockCollectionData = null
    mockCollectionShadowData = null
    mockCollectionQueries = 0
    mockEntryId = null
    mockEntrySlugQueried = undefined
    mockCollectionSlugQueried = undefined
  })

  it('reports draft changes when a newer version than the live pointer exists', async () => {
    mockLatestVersionId = 'v-draft'
    const response = await POST(contextRequest())
    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.draftChanges).toBe(true)
    expect(mockVersionQueries).toBe(1)
  })

  it('reports no draft changes when the latest version IS the live one', async () => {
    const payload = await (await POST(contextRequest())).json()
    expect(payload.draftChanges).toBe(false)
  })

  it('builds the quick links through the real route table', async () => {
    const payload = await (await POST(contextRequest())).json()
    expect(payload.consoleUrl).toBe('https://app.aglyn.com/acme/hosts/www')
    expect(payload.screensUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/screens',
    )
    /*
     * The PLUGINS' links, each declared by its own plugin and resolved
     * against this site's plugin set (AGL-3080). The route names no plugin
     * any more, so this asserts the compiled table reaches the payload —
     * including the commerce console's Orders SECTION, a path segment
     * beneath the surface (AGL-2501). The `?tab=orders` this once built
     * names no section, so the shell would redirect it to Catalog: the link
     * would resolve, and land somewhere other than orders.
     */
    expect(payload.quickLinks).toEqual([
      {
        id: 'inbox',
        label: 'Inbox',
        url: 'https://app.aglyn.com/acme/hosts/www/inbox',
      },
      {
        id: 'commerce',
        label: 'Orders',
        url: 'https://app.aglyn.com/acme/hosts/www/products/orders',
      },
    ])
    expect(payload.editUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/screens/screen-1/versions/v-live/besigner',
    )
    // The connected-as identity's destination: the console's user-level
    // account page — deliberately org-slug-free, so it survives whatever
    // workspace the editor lands in.
    expect(payload.accountUrl).toBe('https://app.aglyn.com/manage/user')
  })

  const linkIds = (payload: { quickLinks?: { id: string }[] }) =>
    (payload.quickLinks ?? []).map((link) => link.id)

  it("subtracts the host's per-site deny-list from the quick links", async () => {
    mockHostData = { ...mockHostData, disabledPlugins: ['inbox'] }
    const payload = await (await POST(contextRequest())).json()
    expect(linkIds(payload)).toEqual(['commerce'])
  })

  it('subtracts release-flagged-off plugins from the quick links', async () => {
    mockFlagFilter = (ids) => ids.filter((id) => id !== 'commerce')
    const payload = await (await POST(contextRequest())).json()
    expect(linkIds(payload)).toEqual(['inbox'])
  })

  it("resolves the site's favicon exactly like the layout's icon link", async () => {
    // Same field, same resolver as AGL-1421: a `media:` reference becomes
    // the site-relative CDN path the bar's page can resolve.
    mockHostData = { ...mockHostData, seo: { favicon: 'media:host-1/fav1' } }
    const payload = await (await POST(contextRequest())).json()
    expect(payload.faviconUrl).toBe('/api/media/cdn/host-1/fav1')
  })

  it('sends null — not a broken href — when the site set no favicon', async () => {
    const payload = await (await POST(contextRequest())).json()
    expect(payload.faviconUrl).toBeNull()
  })

  it('links the console analytics surface through the real route table', async () => {
    const payload = await (await POST(contextRequest())).json()
    expect(payload.analyticsUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/analytics',
    )
  })

  it("reports today's site pageviews from the AGL-82 day doc", async () => {
    const payload = await (await POST(contextRequest())).json()
    expect(payload.viewsToday).toBe(128)
    // The doc read is TODAY's UTC day id — the live counter, not history.
    expect(mockAnalyticsDayId).toBe(new Date().toISOString().slice(0, 10))
  })

  it('reports zero (not null) when no day doc exists yet', async () => {
    mockAnalyticsDayData = null
    const payload = await (await POST(contextRequest())).json()
    expect(payload.viewsToday).toBe(0)
  })

  it('reports null — no verdict — when the day-doc read fails', async () => {
    mockAnalyticsDayThrow = true
    const payload = await (await POST(contextRequest())).json()
    expect(payload.viewsToday).toBeNull()
  })

  it('withholds the per-screen stat AND its read from an unentitled org', async () => {
    // The default org has no plan → free → no screenAnalytics entitlement.
    const payload = await (await POST(contextRequest())).json()
    expect(payload.screenViewsToday).toBeNull()
    expect(mockScreenAnalyticsReads).toBe(0)
  })

  it('serves the per-screen stat to a Pro org from the AGL-151 doc', async () => {
    mockOrgData = { ...mockOrgData, plan: 'pro' }
    const payload = await (await POST(contextRequest())).json()
    expect(payload.screenViewsToday).toBe(12)
    expect(mockScreenAnalyticsReads).toBe(1)
    expect(mockScreenAnalyticsDocId).toBe(
      `screen-1:${new Date().toISOString().slice(0, 10)}`,
    )
  })

  it('downgrades the per-screen stat with a dead subscription, plan field intact', async () => {
    // `org.plan` is NOT entitlement (AGL-247): a canceled subscription must
    // read as free even while the stale plan field still says pro.
    mockOrgData = {
      ...mockOrgData,
      plan: 'pro',
      subscription: { status: 'canceled' },
    }
    const payload = await (await POST(contextRequest())).json()
    expect(payload.screenViewsToday).toBeNull()
    expect(mockScreenAnalyticsReads).toBe(0)
  })

  it('resolves a collection ENTRY route to its entry template screen (AGL-1845)', async () => {
    // `/blog/aglyn-is-in-early-access` is composed, not in the routing map —
    // before the fix this was "Unrouted page" with no edit link.
    mockCollectionData = { displayName: 'Blog', entryScreenId: 'screen-1' }
    const payload = await (
      await POST(contextRequest('good-token', '/blog/aglyn-is-in-early-access'))
    ).json()
    expect(mockCollectionSlugQueried).toBe('blog')
    expect(payload.screenId).toBe('screen-1')
    expect(payload.screenName).toBe('About')
    expect(payload.collectionName).toBe('Blog')
    expect(payload.collectionEntry).toBe(true)
    // Edit this page deep-links the TEMPLATE's besigner.
    expect(payload.editUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/screens/screen-1/versions/v-live/besigner',
    )
  })

  it('asks the plugins about a page no screen or collection routes (a product)', async () => {
    // `/products/{slug}` is composed by a plugin — before this it was
    // "Unrouted page" with no edit link at all.
    mockPluginPdpScreenId = 'screen-1'
    const payload = await (
      await POST(contextRequest('good-token', '/products/black-hoodie'))
    ).json()
    expect(payload.screenId).toBe('screen-1')
    expect(payload.collectionName).toBe('Products')
    expect(payload.collectionEntry).toBe(true)
    expect(payload.entryNoun).toBe('product')
    expect(payload.builtInPage).toBe(false)
    // The template's besigner AND the product's editor, as on a blog post.
    expect(payload.editUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/screens/screen-1/versions/v-live/besigner',
    )
    expect(payload.entryEditUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/products/catalog?product=prod-9',
    )
  })

  it('names the dataset and links template + record on a record page (AGL-4264)', async () => {
    // A record template's page is in no routing map and no content
    // collection: before this it was "Unrouted page" with no edit link.
    const payload = await (
      await POST(contextRequest('good-token', '/projects/roof-panel'))
    ).json()
    expect(payload.screenId).toBe('screen-1')
    expect(payload.screenName).toBe('About')
    expect(payload.collectionName).toBe('Portfolio projects')
    expect(payload.collectionEntry).toBe(true)
    expect(payload.entryNoun).toBeNull()
    expect(payload.builtInPage).toBe(false)
    // "Edit template": the template's Besigner at the served version.
    expect(payload.editUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/screens/screen-1/versions/v-live/besigner',
    )
    // "Edit this entry": the record's own page on the site's Data page.
    expect(payload.entryEditUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/data/ds-1/records/rec-1',
    )
  })

  it('links the product alone on a built-in product page (no template)', async () => {
    mockPluginPdpScreenId = null
    const payload = await (
      await POST(contextRequest('good-token', '/products/black-hoodie'))
    ).json()
    expect(payload.screenId).toBeNull()
    expect(payload.editUrl).toBeNull()
    expect(payload.builtInPage).toBe(true)
    expect(payload.entryEditUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/products/catalog?product=prod-9',
    )
  })

  it('keeps the plain miss where no plugin answers', async () => {
    const payload = await (
      await POST(contextRequest('good-token', '/nowhere/at-all'))
    ).json()
    expect(payload.screenId).toBeNull()
    expect(payload.collectionName).toBeNull()
    expect(payload.entryEditUrl).toBeNull()
  })

  it('links the ENTRY editor beside the template on an entry route', async () => {
    mockCollectionData = {
      slug: 'blog',
      displayName: 'Blog',
      entryScreenId: 'screen-1',
    }
    mockEntryId = 'entry-42'
    const payload = await (
      await POST(contextRequest('good-token', '/blog/aglyn-is-in-early-access'))
    ).json()
    expect(mockEntrySlugQueried).toBe('aglyn-is-in-early-access')
    expect(payload.entryEditUrl).toBe(
      'https://app.aglyn.com/acme/hosts/www/content/blog/entries/entry-42',
    )
    // The template link is still there — both, not one or the other.
    expect(payload.editUrl).toContain('/screens/screen-1/')
  })

  it('offers no entry link on a list route or an unknown entry', async () => {
    mockCollectionData = { displayName: 'Blog', entryScreenId: 'screen-1' }
    const missing = await (
      await POST(contextRequest('good-token', '/blog/no-such-post'))
    ).json()
    expect(missing.entryEditUrl).toBeNull()
    expect(missing.editUrl).toContain('/screens/screen-1/')
  })

  it('skips a catalog collection that shadows the blog slug (AGL-954)', async () => {
    // Commerce catalog collections live in the SAME
    // `hosts/{hostId}/collections`, and a slug is unique only within a
    // kind. The fallback claimed to "resolve the same way the loader
    // does", but used a bare `limit(1)` where `findContentCollection`
    // uses a window plus a content-kind filter — so whichever doc
    // Firestore returned first won, and a catalog could hand the bar the
    // wrong collection name and deep-link "Edit this page" at the wrong
    // template screen.
    mockCollectionShadowData = {
      kind: 'catalog',
      displayName: 'Products',
      entryScreenId: 'screen-CATALOG',
    }
    mockCollectionData = { displayName: 'Blog', entryScreenId: 'screen-1' }
    const payload = await (
      await POST(contextRequest('good-token', '/blog/aglyn-is-in-early-access'))
    ).json()
    expect(payload.collectionName).toBe('Blog')
    expect(payload.screenId).toBe('screen-1')
    expect(payload.screenId).not.toBe('screen-CATALOG')
  })

  it('falls back to the legacy templateScreenId pointer (pre-AGL-1400 docs)', async () => {
    mockCollectionData = { displayName: 'Blog', templateScreenId: 'screen-1' }
    const payload = await (
      await POST(contextRequest('good-token', '/blog/some-post'))
    ).json()
    expect(payload.screenId).toBe('screen-1')
    expect(payload.collectionEntry).toBe(true)
  })

  it('resolves a paginated LIST route to the routed list screen', async () => {
    // `/blog/page/2` misses the map, but the list template is published AT
    // the collection root (AGL-1387) — prefer that routed screen.
    mockHostData = { ...mockHostData, screens: { 'screen-1': 'blog' } }
    mockCollectionData = { displayName: 'Blog', listScreenId: 'screen-9' }
    const payload = await (
      await POST(contextRequest('good-token', '/blog/page/2'))
    ).json()
    expect(payload.screenId).toBe('screen-1')
    expect(payload.collectionName).toBe('Blog')
    expect(payload.collectionEntry).toBe(false)
  })

  it('leaves a genuinely unrouted path unrouted when no collection matches', async () => {
    mockHostData = { ...mockHostData, screens: {} }
    const payload = await (await POST(contextRequest())).json()
    expect(mockCollectionQueries).toBe(1)
    expect(payload.screenId).toBeNull()
    expect(payload.collectionName).toBeNull()
  })

  it('never queries collections when the routing map already answers', async () => {
    const payload = await (await POST(contextRequest())).json()
    expect(payload.screenId).toBe('screen-1')
    expect(mockCollectionQueries).toBe(0)
  })

  it('refuses a bad token with 401 before any read', async () => {
    const response = await POST(contextRequest('bad-token'))
    expect(response.status).toBe(401)
    expect(mockVersionQueries).toBe(0)
  })

  it('skips the versions read entirely for an unrouted path', async () => {
    mockHostData = { ...mockHostData, screens: {} }
    const payload = await (await POST(contextRequest())).json()
    expect(payload.draftChanges).toBeNull()
    expect(payload.screenId).toBeNull()
    expect(mockVersionQueries).toBe(0)
  })
})
