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

import type {
  PluginApiRequest,
  PluginApiResponse,
} from '@aglyn/aglyn/server'
import {
  type QueryFakeFirestore,
  queryFakeFirestore,
} from '@aglyn/tenant-data-admin/server/test-firestore-queries'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  listQueryIndexes,
  missingListQueryIndexes,
} from '@aglyn/shared-ui-jsx/const/list-query-plan'
import { FieldPath, Timestamp } from 'firebase-admin/firestore'
import {
  PRODUCT_LIST_INDEX_BASE,
  PRODUCT_LIST_QUERY,
} from '../constants/product-list-query'
import {
  STOREFRONT_CATALOG_BASE_PATHS,
  STOREFRONT_CATALOG_DECLARATION,
} from '../constants/storefront-catalog-query'
import { productCollectionIds, productSearchFields, productStockFields } from '../model/commerce'
import {
  catalogHandler,
  createCatalogReadScope,
  productCardImage,
  queryPublicCatalog,
} from './catalog'

/*
 * The storefront catalog against a fake that ANSWERS queries (AGL-3321):
 * filters, orders, cursors and limits evaluated the way Firestore evaluates
 * them — a document missing an ordered or filtered field is not returned. The
 * old spec's stub returned every seeded product for any query, which is the
 * one thing that let a handler narrowing `limit(500)` in memory pass.
 */

let fake: QueryFakeFirestore
/** Reads per collection name, counted at `get()` and `getAll()`. */
const reads: Record<string, number> = {}

function counted(target: any, path: string): any {
  return new Proxy(target, {
    get(object, property) {
      const value = object[property]
      if (typeof value !== 'function') return value
      return (...args: any[]) => {
        if (property === 'get' || property === 'getAll') {
          const segments = path.split('/').filter(Boolean)
          const name =
            property === 'getAll'
              ? 'getAll'
              : segments.length % 2 === 1
                ? segments[segments.length - 1]
                : segments[segments.length - 2]
          reads[name] = (reads[name] ?? 0) + 1
        }
        const out = value.apply(object, args)
        if (
          out &&
          typeof out === 'object' &&
          typeof out.then !== 'function' &&
          ['collection', 'doc', 'where', 'orderBy', 'limit', 'startAfter'].includes(
            String(property),
          )
        ) {
          const next =
            property === 'collection' || property === 'doc'
              ? `${path}/${String(args[0])}`
              : path
          return counted(out, next)
        }
        return out
      }
    },
  })
}

jest.mock('@aglyn/tenant-data-admin', () => ({
  firebaseAdmin: {
    app: () => ({ firestore: () => counted(fake, '') }),
    firestore: { FieldPath, Timestamp },
  },
}))

const mockReadMediaImageFacts = jest.fn(
  async (_options: { hostId: string; values: Iterable<unknown> }) =>
    new Map<string, { version?: string; width?: number }>(),
)
jest.mock('@aglyn/tenant-data-admin/server/media-image-facts', () => ({
  readMediaImageFacts: (options: { hostId: string; values: Iterable<unknown> }) =>
    mockReadMediaImageFacts(options),
}))

const HOST = 'hosts/host-1'

/**
 * A product as the writers store it: live (`deletedAt: null`, as the create
 * route stamps it), its keys stamped by `productSearchFields` and
 * `productStockFields`.
 */
function seedProduct(id: string, overrides: Record<string, unknown> = {}) {
  const variants = (overrides['variants'] as any[]) ?? [
    { id: 'default', priceUsd: 10, inventory: null },
  ]
  const name = String(overrides['name'] ?? id)
  fake.seed(`${HOST}/products/${id}`, {
    slug: id.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    type: 'physical',
    status: 'active',
    createdAtMs: 1,
    deletedAt: null,
    ...overrides,
    ...productSearchFields({ name, variants }),
    ...productStockFields({
      variants,
      oversellPolicy: overrides['oversellPolicy'] as never,
    }),
    variants,
  })
}

function makeRequest(query: Record<string, string>): PluginApiRequest {
  return {
    method: 'GET',
    query: { hostId: 'host-1', ...query },
    body: {},
    headers: {},
    cookies: {},
    socket: {},
  }
}

function makeResponse() {
  const result = { status: 0, body: undefined as any, headers: {} as any }
  const res: PluginApiResponse = {
    status(code) {
      result.status = code
      return res
    },
    json(body) {
      result.body = body
    },
    send(body) {
      result.body = body
    },
    setHeader(name, value) {
      result.headers[name] = value
    },
    redirect() {
      // unused
    },
    end() {
      // unused
    },
  }
  return { res, result }
}

async function run(query: Record<string, string>) {
  const { res, result } = makeResponse()
  await catalogHandler(makeRequest(query), res)
  return result
}

const names = (result: { body: any }) =>
  (result.body?.items ?? []).map((item: any) => item.name)

beforeEach(() => {
  fake = queryFakeFirestore()
  for (const key of Object.keys(reads)) delete reads[key]
})

describe('catalog handler params (AGL-561)', () => {
  beforeEach(() => {
    seedProduct('blue-hat', {
      name: 'Blue Hat',
      tags: ['summer'],
      categoryIds: ['cat-apparel'],
      createdAtMs: 300,
      variants: [{ id: 'default', priceUsd: 30, inventory: null }],
    })
    seedProduct('red-scarf', {
      name: 'Red Scarf',
      description: 'Warm wool for winter',
      categoryIds: ['cat-apparel'],
      createdAtMs: 100,
      variants: [{ id: 'default', priceUsd: 20, inventory: null }],
    })
    seedProduct('ebook', {
      name: 'Ebook',
      type: 'digital',
      createdAtMs: 200,
      variants: [{ id: 'default', priceUsd: 5, inventory: null }],
    })
    fake.seed(`${HOST}/productCategories/cat-apparel`, {
      name: 'Apparel',
      slug: 'apparel',
      order: 2,
    })
    fake.seed(`${HOST}/productCategories/cat-books`, {
      name: 'Books',
      slug: 'books',
      order: 1,
    })
  })

  it('rejects a missing hostId', async () => {
    const { res, result } = makeResponse()
    await catalogHandler(
      { ...makeRequest({}), query: {} } as PluginApiRequest,
      res,
    )
    expect(result.status).toBe(400)
  })

  it('searches by a word prefix of the product name via q', async () => {
    expect(names(await run({ q: 'BLUE' }))).toEqual(['Blue Hat'])
    expect(names(await run({ q: 'sca' }))).toEqual(['Red Scarf'])
    // Word-prefix, over the name only: the description and the tags are not
    // searched, and a mid-word fragment finds nothing.
    expect(names(await run({ q: 'wool' }))).toEqual([])
    expect(names(await run({ q: 'carf' }))).toEqual([])
    expect(names(await run({ q: '  ' }))).toHaveLength(3)
  })

  it('says search reads the first word of a longer query', async () => {
    const result = await run({ q: 'blue hat' })
    expect(names(result)).toEqual(['Blue Hat'])
    expect(result.body.notices).toEqual([
      'Search matches one word at a time: showing results for "blue".',
    ])
  })

  it('filters by categoryId and resolves a category slug', async () => {
    expect(names(await run({ categoryId: 'cat-apparel' }))).toEqual([
      'Blue Hat',
      'Red Scarf',
    ])
    expect(names(await run({ category: 'apparel' }))).toEqual([
      'Blue Hat',
      'Red Scarf',
    ])
    expect(names(await run({ category: 'no-such' }))).toHaveLength(3)
  })

  it('filters by tag', async () => {
    expect(names(await run({ tag: 'summer' }))).toEqual(['Blue Hat'])
  })

  it('filters by product type, ignoring unknown values', async () => {
    expect(names(await run({ type: 'digital' }))).toEqual(['Ebook'])
    expect(names(await run({ type: 'nonsense' }))).toHaveLength(3)
  })

  it('sorts by price and recency', async () => {
    expect(names(await run({ sort: 'price-asc' }))).toEqual([
      'Ebook',
      'Red Scarf',
      'Blue Hat',
    ])
    expect(names(await run({ sort: 'price-desc' }))).toEqual([
      'Blue Hat',
      'Red Scarf',
      'Ebook',
    ])
    expect(names(await run({ sort: 'newest' }))).toEqual([
      'Blue Hat',
      'Ebook',
      'Red Scarf',
    ])
    // Default: name A–Z.
    expect(names(await run({}))).toEqual(['Blue Hat', 'Ebook', 'Red Scarf'])
  })

  it('pages by the cursor it returns, with no gap and no repeat', async () => {
    const first = await run({ limit: '2' })
    expect(names(first)).toEqual(['Blue Hat', 'Ebook'])
    expect(typeof first.body.nextCursor).toBe('string')
    const second = await run({ limit: '2', after: first.body.nextCursor })
    expect(names(second)).toEqual(['Red Scarf'])
    expect(second.body.nextCursor).toBeUndefined()
  })

  it('applies q before paging so filtered sets page correctly', async () => {
    seedProduct('blue-mug', { name: 'Blue Mug' })
    const result = await run({ q: 'blue', limit: '1' })
    expect(names(result)).toEqual(['Blue Hat'])
    const next = await run({ q: 'blue', limit: '1', after: result.body.nextCursor })
    expect(names(next)).toEqual(['Blue Mug'])
    expect(next.body.nextCursor).toBeUndefined()
  })

  it('returns ordered category facets only when facets=1', async () => {
    const plain = await run({})
    expect(plain.body.categories).toBeUndefined()
    const faceted = await run({ facets: '1' })
    expect(faceted.body.categories).toEqual([
      { id: 'cat-books', name: 'Books', slug: 'books' },
      { id: 'cat-apparel', name: 'Apparel', slug: 'apparel' },
    ])
  })

  it('never offers a new site’s sample category as a chip (AGL-4285)', async () => {
    fake.seed(`${HOST}/productCategories/sample-category-merch`, { name: 'Sample: Merch', slug: 'sample-merch', order: 0, sample: true })
    const faceted = await run({ facets: '1' })
    expect(faceted.body.categories.map((category: { id: string }) => category.id)).not.toContain('sample-category-merch')
  })

  // Price-range filter (AGL-564). Displayed prices in cents:
  // Blue Hat 3000, Red Scarf 2000, Ebook 500.
  it('filters by minPriceCents/maxPriceCents inclusively', async () => {
    expect(names(await run({ minPriceCents: '1000' }))).toEqual([
      'Red Scarf',
      'Blue Hat',
    ])
    expect(names(await run({ maxPriceCents: '2000' }))).toEqual([
      'Ebook',
      'Red Scarf',
    ])
    expect(
      names(await run({ minPriceCents: '1500', maxPriceCents: '2500' })),
    ).toEqual(['Red Scarf'])
    // Invalid or negative values are ignored, matching type/sort.
    expect(
      names(await run({ minPriceCents: 'abc', maxPriceCents: '-5' })),
    ).toHaveLength(3)
  })

  it('keeps a high-to-low sort while the price slider orders by price', async () => {
    // A range leads the order, and the order it leads with is the one asked.
    expect(
      names(await run({ minPriceCents: '1000', sort: 'price-desc' })),
    ).toEqual(['Blue Hat', 'Red Scarf'])
  })

  it('filters multi-price products on their displayed (lowest) price', async () => {
    seedProduct('variant-pack', {
      name: 'Variant Pack',
      variants: [
        { id: 'a', priceUsd: 90, inventory: null },
        { id: 'b', priceUsd: 40, inventory: null },
      ],
    })
    // Displayed as "From $40" — in range even though its first variant is $90.
    expect(names(await run({ maxPriceCents: '4000' }))).toContain(
      'Variant Pack',
    )
    expect(names(await run({ minPriceCents: '5000' }))).toEqual([])
  })

  it('reports price bounds facets unaffected by the price filter', async () => {
    expect((await run({})).body.priceBounds).toBeUndefined()
    const faceted = await run({ facets: '1' })
    expect(faceted.body.priceBounds).toEqual({ minCents: 500, maxCents: 3000 })
    // Bounds ignore the price filter itself, so a slider stays anchored…
    const narrowed = await run({ facets: '1', minPriceCents: '1000' })
    expect(narrowed.body.priceBounds).toEqual({
      minCents: 500,
      maxCents: 3000,
    })
    expect(names(narrowed)).toEqual(['Red Scarf', 'Blue Hat'])
    // …but respect every other filter.
    const typed = await run({ facets: '1', type: 'digital' })
    expect(typed.body.priceBounds).toEqual({ minCents: 500, maxCents: 500 })
    // An empty result set has no bounds.
    const empty = await run({ facets: '1', q: 'zzz' })
    expect(empty.body.priceBounds).toBeUndefined()
  })

  it('refuses by name a category it cannot combine with a search', async () => {
    const result = await run({ q: 'red', categoryId: 'cat-apparel' })
    // The search is served over the WHOLE catalog, and the category is said
    // to be unapplied rather than applied to whatever happened to load.
    expect(names(result)).toEqual(['Red Scarf'])
    // The plan's own refusal, which the grid names (`listQueryRefusals`).
    expect(result.body.refused).toEqual([
      {
        clause: { field: 'category', op: 'contains', value: 'cat-apparel' },
        reason: 'cannot be combined with the search — clear the search to use it',
      },
    ])
  })

  /**
   * A delete stamps `deletedAt` and leaves `status` alone, so the scope has to
   * ask for both. Forced red by dropping `deletedAt == null` from
   * `STOREFRONT_CATALOG_BASE`: "Gone Hat", deleted while active, is listed.
   */
  it('lists a product before it has a price as coming soon, and every priced one as priced (AGL-3676)', async () => {
    seedProduct('soon-hat', { name: 'Soon Hat', variants: [{ id: 'default', inventory: null }] })
    const result = await run({ q: 'hat' })
    const byName = Object.fromEntries(
      ((result.body as { items?: Array<Record<string, unknown>> })?.items ?? []).map((item) => [item['name'], item]),
    )
    expect(byName['Soon Hat']).toMatchObject({ priceComingSoon: true })
    expect(byName['Blue Hat']).not.toHaveProperty('priceComingSoon')
  })

  it('never lists a deleted or unpublished product', async () => {
    seedProduct('gone', { name: 'Gone Hat', status: 'active', deletedAt: 5 })
    seedProduct('archived', { name: 'Archived Hat', status: 'archived' })
    seedProduct('draft', { name: 'Draft Hat', status: 'draft' })
    expect(names(await run({ q: 'hat' }))).toEqual(['Blue Hat'])
    expect(names(await run({ ids: 'gone,archived,draft,blue-hat' }))).toEqual(['Blue Hat'])
  })

  /**
   * The In stock chip is a query (`soldOut == false`), not a filter over the
   * cards returned. Forced red by answering `inStock` in memory over the page:
   * with `limit=1` the first page holds only the sold-out product.
   */
  it('serves the In stock chip on the query', async () => {
    seedProduct('aa-gone', {
      name: 'Aardvark Mug',
      variants: [{ id: 'default', priceUsd: 5, inventory: 0 }],
    })
    seedProduct('backorder', {
      name: 'Backorder Mug',
      oversellPolicy: 'backorder',
      variants: [{ id: 'default', priceUsd: 5, inventory: 0 }],
    })
    const all = await run({ q: 'mug' })
    expect(names(all)).toEqual(['Aardvark Mug', 'Backorder Mug'])
    expect(all.body.items[0].soldOut).toBe(true)
    expect(names(await run({ q: 'mug', inStock: '1', limit: '1' }))).toEqual(['Backorder Mug'])
    expect(names(await run({ inStock: '1' }))).toEqual([
      'Backorder Mug',
      'Blue Hat',
      'Ebook',
      'Red Scarf',
    ])
  })

  it('says a price range orders by price rather than the sort chosen', async () => {
    const result = await run({ minPriceCents: '1000', sort: 'name' })
    expect(names(result)).toEqual(['Red Scarf', 'Blue Hat'])
    expect(result.body.notices).toEqual([
      'Sorted by price, low to high, while a price range is set — Name applies again when it is cleared.',
    ])
    expect((await run({ sort: 'newest' })).body.notices).toBeUndefined()
  })

  it('says a collection’s price rule orders it by price, without promising the sort returns', async () => {
    fake.seed(`${HOST}/collections/under-25`, {
      kind: 'catalog',
      name: 'Under $25',
      slug: 'under-25',
      mode: 'smart',
      rules: [{ field: 'priceUsd', op: 'lt', value: 25 }],
    })
    const result = await run({ collectionId: 'under-25', sort: 'name' })
    expect(names(result)).toEqual(['Ebook', 'Red Scarf'])
    // The rule is the collection's, which a visitor cannot clear.
    expect(result.body.notices).toEqual([
      'Sorted by price, low to high — this collection picks its products by price, so it cannot be sorted by Name.',
    ])
  })
})

/**
 * THE REGRESSION (AGL-3321). The handler read `limit(500)` products with no
 * order and narrowed them in memory, so every control answered "no products
 * match" for a product past that window. Six hundred products, and the one
 * being looked for sorts last by id.
 *
 * Forced red by reverting `queryPublicCatalog` to the `limit(500)` read: all
 * three lookups below then come back empty.
 */
describe('a catalog past the old 500-product window', () => {
  beforeEach(() => {
    for (let index = 0; index < 600; index += 1) {
      seedProduct(`p${String(index).padStart(4, '0')}`, {
        name: `Plain Item ${index}`,
      })
    }
    seedProduct('zz-last', {
      name: 'Walnut Chair',
      categoryIds: ['cat-furniture'],
      tags: ['wood'],
      variants: [{ id: 'default', priceUsd: 900, inventory: null }],
    })
  })

  it('finds it by search, by category, by tag and by price', async () => {
    expect(names(await run({ q: 'walnut' }))).toEqual(['Walnut Chair'])
    expect(names(await run({ categoryId: 'cat-furniture' }))).toEqual(['Walnut Chair'])
    expect(names(await run({ tag: 'wood' }))).toEqual(['Walnut Chair'])
    expect(names(await run({ minPriceCents: '50000' }))).toEqual(['Walnut Chair'])
  })

  it('reads a page, not the catalog', async () => {
    const result = await run({ limit: '24' })
    expect(result.body.items).toHaveLength(24)
    expect(typeof result.body.nextCursor).toBe('string')
  })
})

describe('collections', () => {
  beforeEach(() => {
    for (let index = 0; index < 600; index += 1) {
      seedProduct(`p${String(index).padStart(4, '0')}`, { name: `Plain Item ${index}` })
    }
    seedProduct('zz-chair', { name: 'Walnut Chair', tags: ['wood'] })
    seedProduct('zz-table', { name: 'Walnut Table', tags: ['wood'], type: 'digital' })
    seedProduct('zz-draft', { name: 'Walnut Draft', tags: ['wood'], status: 'draft' })
  })

  it('reads a manual collection whole, by id, in the merchant order', async () => {
    fake.seed(`${HOST}/collections/picks`, {
      kind: 'catalog',
      name: 'Picks',
      slug: 'picks',
      mode: 'manual',
      productIds: ['zz-table', 'zz-draft', 'zz-chair', 'p0003'],
    })
    expect(names(await run({ collectionId: 'picks' }))).toEqual([
      'Walnut Table',
      'Walnut Chair',
      'Plain Item 3',
    ])
    // Every visitor control answers over the WHOLE collection.
    expect(names(await run({ collectionId: 'picks', q: 'walnut' }))).toEqual([
      'Walnut Table',
      'Walnut Chair',
    ])
    expect(names(await run({ collectionSlug: 'picks', type: 'digital' }))).toEqual([
      'Walnut Table',
    ])
  })

  it('serves a smart collection whose rules a query can hold', async () => {
    fake.seed(`${HOST}/collections/wood`, {
      kind: 'catalog',
      name: 'Wood',
      slug: 'wood',
      mode: 'smart',
      rules: [{ field: 'tag', op: 'eq', value: 'wood' }],
    })
    expect(names(await run({ collectionId: 'wood' }))).toEqual([
      'Walnut Chair',
      'Walnut Table',
    ])
    expect(names(await run({ collectionId: 'wood', type: 'digital' }))).toEqual([
      'Walnut Table',
    ])
  })

  it('reads a smart collection no query can express by its stored membership', async () => {
    const rules = [{ field: 'name' as const, op: 'contains' as const, value: 'walnut' }]
    fake.seed(`${HOST}/collections/named`, {
      kind: 'catalog',
      name: 'Named',
      slug: 'named',
      mode: 'smart',
      rules,
    })
    // Stamped as every writer (and the membership route) stamps it — the
    // members sit past the old 500-product window.
    const named = [{ id: 'named', rules }]
    const membership = (name: string) =>
      productCollectionIds({ name, variants: [], type: 'physical' }, named)
    seedProduct('zz-chair', { name: 'Walnut Chair', tags: ['wood'], collectionIds: membership('Walnut Chair') })
    seedProduct('zz-table', {
      name: 'Walnut Table',
      tags: ['wood'],
      type: 'digital',
      collectionIds: membership('Walnut Table'),
    })
    seedProduct('zz-draft', {
      name: 'Walnut Draft',
      tags: ['wood'],
      status: 'draft',
      collectionIds: membership('Walnut Draft'),
    })
    expect(membership('Plain Item 3')).toEqual([])
    const result = await run({ collectionId: 'named' })
    expect(names(result)).toEqual(['Walnut Chair', 'Walnut Table'])
    expect(result.body.notices ?? []).toEqual([])
    // The collection holds the query's one array clause, so the search is
    // refused by name rather than answered over some of it.
    const searched = await run({ collectionId: 'named', q: 'walnut' })
    expect(searched.body.refused?.map((entry: { clause: unknown }) => entry.clause)).toEqual([
      'search',
    ])
  })
})

describe('explicit id lists', () => {
  it('keeps the given order and drops what is not on sale', async () => {
    seedProduct('a', { name: 'Alpha' })
    seedProduct('b', { name: 'Beta', status: 'draft' })
    seedProduct('c', { name: 'Gamma' })
    expect(names(await run({ ids: 'c,missing,b,a' }))).toEqual(['Gamma', 'Alpha'])
  })
})

/**
 * A storefront page can carry several product grids, and each one seeds
 * itself through `queryPublicCatalog`. Grids asking the SAME question share
 * one answer; each different question reads only its own page.
 */
describe('catalog read scope', () => {
  beforeEach(() => {
    seedProduct('a', { name: 'Alpha' })
    seedProduct('b', { name: 'Beta' })
  })

  /**
   * Forced red by dropping `reads` from the four calls below: `products`
   * then reports 4 instead of 1.
   */
  it('answers four identical grids sharing a scope with one read', async () => {
    const scope = createCatalogReadScope()
    const results = await Promise.all([
      queryPublicCatalog({ hostId: 'host-1', reads: scope }),
      queryPublicCatalog({ hostId: 'host-1', reads: scope }),
      queryPublicCatalog({ hostId: 'host-1', reads: scope }),
      queryPublicCatalog({ hostId: 'host-1', reads: scope }),
    ])

    expect(reads['products']).toBe(1)
    for (const result of results) {
      expect(result.items.map((item) => item.id).sort()).toEqual(['a', 'b'])
    }
  })

  it('reads once per call when no scope is passed', async () => {
    await queryPublicCatalog({ hostId: 'host-1' })
    await queryPublicCatalog({ hostId: 'host-1' })

    expect(reads['products']).toBe(2)
  })

  it('reads the taxonomy once for every faceted grid, and not at all without', async () => {
    const scope = createCatalogReadScope()
    await Promise.all([
      queryPublicCatalog({ hostId: 'host-1', reads: scope }),
      queryPublicCatalog({ hostId: 'host-1', reads: scope, sort: 'newest' }),
    ])
    expect(reads['productCategories']).toBeUndefined()

    const faceted = createCatalogReadScope()
    await Promise.all([
      queryPublicCatalog({ hostId: 'host-1', reads: faceted, facets: true }),
      queryPublicCatalog({ hostId: 'host-1', reads: faceted, facets: true, sort: 'newest' }),
    ])
    expect(reads['productCategories']).toBe(1)
  })
})

/**
 * Every shape the storefront can ask has its composite (AGL-3321): the
 * declaration's equalities and array clauses under each order it offers, the
 * scope's two equalities included. The console products table's composites
 * are pinned beside them, and the storefront reuses those four it shares.
 */
describe('the index file serves every storefront shape', () => {
  const indexFile = JSON.parse(
    readFileSync(join(__dirname, '..', '..', '..', '..', '..', '..', 'cloud/firebase-firestore.indexes.json'), 'utf8'),
  )
  const storefront = listQueryIndexes(STOREFRONT_CATALOG_DECLARATION, STOREFRONT_CATALOG_BASE_PATHS)
  const hub = listQueryIndexes(PRODUCT_LIST_QUERY, PRODUCT_LIST_INDEX_BASE)
  const shape = (index: { fields: Array<{ fieldPath: string; order?: string; arrayConfig?: string }> }) =>
    index.fields.map((field) => `${field.fieldPath}:${field.order ?? field.arrayConfig}`).join(',')

  it('holds every composite both products lists need', () => {
    expect(missingListQueryIndexes(indexFile, 'products', storefront, 'COLLECTION')).toEqual([])
    expect(missingListQueryIndexes(indexFile, 'products', hub, 'COLLECTION')).toEqual([])
  })

  it('needs eight predicates under four orders, six of them shared with the table', () => {
    expect(storefront).toHaveLength(32)
    const hubShapes = new Set(hub.map(shape))
    expect(storefront.map(shape).filter((entry) => hubShapes.has(entry)).sort()).toEqual([
      'deletedAt:ASCENDING,nameLower:ASCENDING',
      // The table's Price header (AGL-3680) rides the storefront's price orders.
      'deletedAt:ASCENDING,priceFromCents:ASCENDING',
      'deletedAt:ASCENDING,priceFromCents:DESCENDING',
      'nameTokens:CONTAINS,nameLower:ASCENDING',
      'status:ASCENDING,nameLower:ASCENDING',
      'type:ASCENDING,nameLower:ASCENDING',
    ])
  })
})

/**
 * What a card needs to draw a photo and offer a quick add (AGL-3676
 * follow-up): a "You may also like" tile came back with no image on a live
 * store, and a grid's quick add needs to know whether one variant sells.
 */
describe('the card a catalog item draws', () => {
  it('takes the first non-blank photo: media, the legacy image, then a variant photo', () => {
    expect(productCardImage({ mediaUrls: ['', '/media/b.jpg'], variants: [] } as never)).toBe('/media/b.jpg')
    expect(productCardImage({ mediaUrls: [''], imageUrl: '/media/legacy.jpg', variants: [] } as never)).toBe(
      '/media/legacy.jpg',
    )
    expect(
      productCardImage({ mediaUrls: [], variants: [{ id: 'a' }, { id: 'b', imageUrl: 'media:host/m1' }] } as never),
    ).toBe('media:host/m1')
    expect(productCardImage({ variants: [{ id: 'a' }] } as never)).toBeUndefined()
  })

  it('lists a blank first photo as the next real one, not as no image', async () => {
    seedProduct('tin', { name: 'Travel Tin', mediaUrls: ['  ', '/media/tin.jpg'] })
    const result = await run({ ids: 'tin' })
    expect(result.body.items[0]).toMatchObject({ imageUrl: '/media/tin.jpg' })
  })

  it('gives each card its photo’s version and width, in one read for the page', async () => {
    mockReadMediaImageFacts.mockClear()
    seedProduct('tin', { name: 'Travel Tin', mediaUrls: ['/api/media/cdn/host-1/p1'] })
    seedProduct('cap', { name: 'Cap', mediaUrls: ['https://elsewhere.example/cap.jpg'] })
    mockReadMediaImageFacts.mockResolvedValueOnce(
      new Map([['/api/media/cdn/host-1/p1', { version: 'aee020b6cd28ba74', width: 449 }]]),
    )
    const result = await run({ ids: 'tin,cap' })
    expect(mockReadMediaImageFacts).toHaveBeenCalledTimes(1)
    expect([...mockReadMediaImageFacts.mock.calls[0][0].values]).toEqual(
      expect.arrayContaining(['/api/media/cdn/host-1/p1', 'https://elsewhere.example/cap.jpg']),
    )
    const byName = Object.fromEntries(
      result.body.items.map((item: { name: string }) => [item.name, item]),
    )
    expect(byName['Travel Tin']).toMatchObject({
      imageVersion: 'aee020b6cd28ba74',
      imageWidth: 449,
    })
    expect(byName['Cap'].imageVersion).toBeUndefined()
    expect(byName['Cap'].imageWidth).toBeUndefined()
  })

  it('names the one variant a quick add sells, and counts several', async () => {
    seedProduct('one', { name: 'One' })
    seedProduct('many', {
      name: 'Many',
      variants: [
        { id: 'small', priceUsd: 10, inventory: null, options: { Size: 'S' } },
        { id: 'large', priceUsd: 12, inventory: null, options: { Size: 'L' } },
      ],
    })
    const result = await run({ ids: 'one,many' })
    const [one, many] = result.body.items
    expect(one).toMatchObject({ variantCount: 1, defaultVariantId: 'default' })
    expect(many).toMatchObject({ variantCount: 2 })
    expect(many).not.toHaveProperty('defaultVariantId')
  })

  it('says when the page asks a required add-on first, so a quick add opens it (AGL-4100)', async () => {
    const group = (patch: Record<string, unknown>) => ({
      id: 'frame',
      name: 'Frame',
      min: 1,
      max: 1,
      options: [{ id: 'steel', name: 'Steel', priceCents: 0 }],
      ...patch,
    })
    seedProduct('canopy', { name: 'Canopy', modifierGroups: [group({ online: true })] })
    seedProduct('walls', { name: 'Walls', modifierGroups: [group({ online: true, min: 0 })] })
    seedProduct('latte', { name: 'Latte', modifierGroups: [group({})] })
    const result = await run({ ids: 'canopy,walls,latte' })
    const [canopy, walls, latte] = result.body.items
    expect(canopy).toMatchObject({ requiresChoices: true })
    // An optional website group, or a required one at the register only, adds straight in.
    expect(walls).not.toHaveProperty('requiresChoices')
    expect(latte).not.toHaveProperty('requiresChoices')
    expect(latte).toMatchObject({ defaultVariantId: 'default' })
  })

  it('marks a product sold only by subscription, which its card sends to its page (AGL-4280)', async () => {
    seedProduct('program', { name: 'Program', subscription: { interval: 'month' } })
    seedProduct('box', { name: 'Box', subscription: { interval: 'month' }, subscriptionOptional: true })
    const result = await run({ ids: 'program,box' })
    const [program, box] = result.body.items
    expect(program).toMatchObject({ subscriptionOnly: true })
    expect(box).not.toHaveProperty('subscriptionOnly')
  })
})

describe('a product sold in person only (AGL-4060)', () => {
  /*
   * `sellOnline: false` keeps a product on the register, the kiosk and the
   * POS apps and off every grid. Absent reads as on — every product stored
   * before the switch — so no query can ask for it, and the page drops the
   * in-person ones and reads on.
   */
  beforeEach(() => {
    seedProduct('a-hat', { name: 'A Hat', variants: [{ id: 'default', priceUsd: 30, inventory: null }] })
    seedProduct('b-reader', {
      name: 'B Reader',
      sellOnline: false,
      tags: ['hardware'],
      variants: [{ id: 'default', priceUsd: 5, inventory: null }],
    })
    seedProduct('c-reader', {
      name: 'C Reader',
      sellOnline: false,
      tags: ['hardware'],
      variants: [{ id: 'default', priceUsd: 99, inventory: null }],
    })
    seedProduct('d-mug', { name: 'D Mug', sellOnline: true, variants: [{ id: 'default', priceUsd: 12, inventory: null }] })
    seedProduct('e-tee', { name: 'E Tee', variants: [{ id: 'default', priceUsd: 20, inventory: null }] })
  })

  it('is in no grid, search or tag, and the page fills past it', async () => {
    expect(names(await run({}))).toEqual(['A Hat', 'D Mug', 'E Tee'])
    expect(names(await run({ q: 'reader' }))).toEqual([])
    expect(names(await run({ tag: 'hardware' }))).toEqual([])
    // A page of two reads on past the two in-person products, and its cursor
    // continues after the last row it read, with no gap and no repeat.
    const first = await run({ limit: '2' })
    expect(names(first)).toEqual(['A Hat', 'D Mug'])
    const second = await run({ limit: '2', after: first.body.nextCursor })
    expect(names(second)).toEqual(['E Tee'])
    expect(second.body.nextCursor).toBeUndefined()
  })

  it('never anchors the price slider', async () => {
    expect((await run({ facets: '1' })).body.priceBounds).toEqual({ minCents: 1200, maxCents: 3000 })
  })

  it('is left out of an id list and a manual collection', async () => {
    expect(names(await run({ ids: 'b-reader,a-hat,c-reader' }))).toEqual(['A Hat'])
    // An id list's limit counts the products it shows: hidden ids ahead of
    // them take no slot (a related rail, AGL-4038).
    expect(names(await run({ ids: 'b-reader,c-reader,a-hat,d-mug,e-tee', limit: '2' }))).toEqual([
      'A Hat',
      'D Mug',
    ])
    fake.seed(`${HOST}/collections/kit`, {
      kind: 'catalog',
      name: 'Kit',
      slug: 'kit',
      mode: 'manual',
      productIds: ['b-reader', 'd-mug', 'c-reader'],
    })
    expect(names(await run({ collectionId: 'kit' }))).toEqual(['D Mug'])
  })
})

/**
 * A GRID'S CAP COUNTS THE PRODUCTS IT SHOWS (AGL-4038). A shop's "All
 * products" grid, sorted by name and capped at six, showed five: the product
 * that sorts first is sold in person only, and four more sit in one run
 * further down. The page read on past them one product per read and gave up
 * after four reads, so in-person products took the slots they were dropped
 * from.
 *
 * Forced red by restoring the one-row-per-read fill: the first page holds
 * five names, and the hundred-product run leaves the page empty.
 */
describe('a grid whose in-person products sort first (AGL-4038)', () => {
  const shop: Array<[string, boolean]> = [
    ['5 ft power cable', false],
    ['Cable', true],
    ['Case', true],
    ['Charger', true],
    ['Charging dock A', true],
    ['Charging dock B', true],
    ['Charging dock C', false],
    ['Countertop reader A', false],
    ['Countertop reader B', false],
    ['Mount', true],
    ['Pocket reader', true],
    ['Touchscreen reader', true],
  ]
  const shown = shop.filter(([, online]) => online).map(([name]) => name)

  beforeEach(() => {
    shop.forEach(([name, online], index) => {
      seedProduct(`p${index}`, { name, ...(online ? {} : { sellOnline: false }) })
    })
  })

  it('fills the grid to its cap with products sold online', async () => {
    const result = await run({ sort: 'name', limit: '6' })
    expect(names(result)).toEqual(shown.slice(0, 6))
    expect(typeof result.body.nextCursor).toBe('string')
  })

  it('pages by products shown, every page full until the last', async () => {
    const pages: string[][] = []
    let after: string | undefined
    for (let page = 0; page < 10; page += 1) {
      const result = await run({ sort: 'name', limit: '3', ...(after ? { after } : {}) })
      pages.push(names(result))
      after = result.body.nextCursor
      if (!after) break
    }
    expect(pages.flat()).toEqual(shown)
    expect(pages.slice(0, -1).every((page) => page.length === 3)).toBe(true)
  })

  it('fills past a hundred in-person products sorting first', async () => {
    for (let index = 0; index < 100; index += 1) {
      seedProduct(`hidden-${index}`, { name: `0 register item ${String(index).padStart(3, '0')}`, sellOnline: false })
    }
    expect(names(await run({ sort: 'name', limit: '6' }))).toEqual(shown.slice(0, 6))
  })

  it('reads an id list a page at a time, past ids no longer on sale', async () => {
    // A wishlist whose first hundred saved products are no longer sold
    // online still shows the one that is. Forced red by cutting the list at
    // the page maximum (100) before the drop.
    for (let index = 0; index < 120; index += 1) {
      seedProduct(`gone-${index}`, { name: `Gone ${index}`, sellOnline: false })
    }
    const saved = [...Array.from({ length: 120 }, (_, index) => `gone-${index}`), 'p1']
    expect(names(await run({ ids: saved.join(','), limit: '100' }))).toEqual(['Cable'])
    // A full page reads no further than it needs.
    delete reads['getAll']
    expect(names(await run({ ids: 'p1,p2,p3,p0', limit: '2' }))).toEqual(['Cable', 'Case'])
    expect(reads['getAll']).toBe(1)
  })

  it('negative control: a store with fewer online products than the cap shows only those, and ends', async () => {
    const result = await run({ sort: 'name', limit: '24' })
    expect(names(result)).toEqual(shown)
    expect(result.body.nextCursor).toBeUndefined()
  })
})
