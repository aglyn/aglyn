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
 * The products table pages ITS QUERY, and its header stops counting the rows
 * in hand (AGL-2501, AGL-3321).
 *
 * A COUNT BESIDE A LIST WAS THE LENGTH OF THE LIST. The card's header read
 * `Products (${products.length})` — the filtered, ceilinged view — so a
 * merchant with 3,000 products was told they had 500, and once the table paged
 * they would have been told 10. The quota readout beside it already asked the
 * server (AGL-1716); the header did not, one line away.
 *
 * The table is one page of `useListQuery` now (answered here by the list
 * query double, which evaluates the plan the way Firestore does). The export
 * walks the same query and the slug checks ask the store, so nothing on the
 * card needs a window of rows any more.
 */

import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { TABLE_PAGE_SIZE_DEFAULT } from '@aglyn/shared-ui-jsx/const/table-pagination'
import { lastListQueryPlan } from '@aglyn/tenant-feature-instance/testing/list-query-double'
import { productSearchFields } from '../../model/commerce'

jest.setTimeout(30_000)

const ORG_PLAN = { org: { $id: 'org-1', plan: 'pro' }, ready: true }

/** What the server says the site has — unlike either number the card holds. */
const SERVER_PRODUCTS = 3_000
/** What the listener hands back. Smaller than the ceiling, so no truncation. */
const LOADED_PRODUCTS = 60

const productDocs = Array.from({ length: LOADED_PRODUCTS }, (_, index) => {
  const name = `Product ${String(index).padStart(4, '0')}`
  const variants = [{ id: 'v1', priceUsd: 10, inventory: 1 }]
  return {
    $id: `prod-${index}`,
    // As the writers store it: live, with the keys the query orders by.
    ...productSearchFields({ name, variants }),
    deletedAt: null,
    slug: `product-${index}`,
    status: 'active',
    // Digital, so the license-key dialog is reachable from the first row.
    type: 'digital',
    variants,
  }
})

/** What the list query double answers from. */
const mockProductRows = () => productDocs

/**
 * License keys for TWO products.
 *
 * The old read was `limit(500)` over the whole collection with the product
 * filtered out in the browser, so the pool count was a count of whatever the
 * site-wide window held. Keys for `prod-1` outnumber those for `prod-0` here,
 * and the assertion is that the dialog for `prod-0` asks for `prod-0`.
 */
const keyDocs = [
  ...Array.from({ length: 3 }, (_, index) => ({
    $id: `key-a-${index}`,
    productId: 'prod-0',
    key: `AAAA-${index}`,
  })),
  ...Array.from({ length: 40 }, (_, index) => ({
    $id: `key-b-${index}`,
    productId: 'prod-1',
    key: `BBBB-${index}`,
  })),
]

const collections: Record<string, Array<Record<string, unknown>>> = {
  products: productDocs,
  locations: [],
  licenseKeys: keyDocs,
}

/** Every query the card built, so a read's SHAPE can be asserted. */
let mockQueries: Array<{ name: string; constraints: any[] }> = []

const FIRESTORE = {}

jest.mock('@aglyn/tenant-feature-instance/hooks/use-list-query', () => {
  const { useListQueryDouble } = jest.requireActual(
    '@aglyn/tenant-feature-instance/testing/list-query-double',
  )
  return {
    ...jest.requireActual('@aglyn/tenant-feature-instance/hooks/use-list-query'),
    useListQuery: (options: unknown) => useListQueryDouble(mockProductRows, options),
  }
})

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useConsoleHostRoute: () => ({ base: null, orgSlug: null, subdomain: null }),
  listFilterConstraints: jest.requireActual('@aglyn/tenant-feature-instance')
    .listFilterConstraints,
  useFirestore: () => FIRESTORE,
  /*
   * The product editor asks for its pickers through the shared builders. Both
   * carry the collection reference through unchanged, so a gated read still
   * resolves to `null` when the dialog is closed.
   */
  collectionCeiling: (ref: unknown) => ref,
  ceilingedWindow: (read: unknown[] | undefined, ceiling: number) => ({
    rows: (read ?? []).slice(0, ceiling),
    truncated: (read ?? []).length > ceiling,
  }),
  useFirestoreCollection: (build: () => any) => {
    const built = build()
    if (!built) return { data: [], status: 'success', fromCache: false }
    mockQueries.push(built)
    const equality = built.constraints.find((item: any) => item?.field)
    const rows = collections[built.name] ?? []
    return {
      // The equality is EVALUATED rather than recorded, so a card that went
      // back to filtering in the browser is handed the whole collection and
      // its counts change.
      data: equality
        ? rows.filter((row: any) => row[equality.field] === equality.value)
        : rows,
      status: 'success',
      fromCache: false,
    }
  },
  useOrgPlan: () => ORG_PLAN,
  useHostResourceApi: () => jest.fn().mockResolvedValue({ id: 'prod-new' }),
  useUser: () => ({ data: { uid: 'uid-owner', getIdToken: jest.fn() } }),
  useFirestoreDoc: () => ({ data: undefined, status: 'success' }),
  writeGuardedBySeed: jest.requireActual('@aglyn/tenant-feature-instance')
    .writeGuardedBySeed,
}))

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: (_db: unknown, _a: string, _b: string, name: string) => ({
    name,
    constraints: [],
  }),
  query: (base: any, ...constraints: any[]) => ({
    name: base?.name ?? base,
    constraints: [...(base?.constraints ?? []), ...constraints],
  }),
  limit: (value: number) => ({ limit: value }),
  orderBy: (field: unknown, direction?: string) => ({
    orderBy: field,
    direction,
  }),
  documentId: () => '__name__',
  where: (field: string, op: string, value: unknown) => ({ field, op, value }),
  doc: () => ({}),
  getCountFromServer: async (target: { constraints?: Array<{ field?: string; op?: string }> }) => {
    // A server aggregate is a network round-trip: it cannot land in the same
    // microtask drain as the mount that asked for it.
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The head-count is every product less the deleted ones (AGL-3918); this
    // site has none deleted.
    const tombstones = (target?.constraints ?? []).some(
      (constraint) => constraint?.field === 'deletedAt' && constraint.op === '!=',
    )
    // Nor any samples (AGL-4285).
    const samples = (target?.constraints ?? []).some(
      (constraint) => constraint?.field === 'sample' && constraint.op === '==',
    )
    return { data: () => ({ count: tombstones || samples ? 0 : SERVER_PRODUCTS }) }
  },
  addDoc: jest.fn().mockResolvedValue(undefined),
  deleteDoc: jest.fn().mockResolvedValue(undefined),
  getDoc: jest.fn().mockResolvedValue({ get: () => undefined }),
  getDocFromServer: jest.fn(),
  setDoc: jest.fn().mockResolvedValue(undefined),
  updateDoc: jest.fn().mockResolvedValue(undefined),
}))

/** The console URL's query, which `?product={id}` opens an editor from. */
let mockSearch = ''
jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  useSearchParams: () => new URLSearchParams(mockSearch),
}))

jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({ header, children }: { header: ReactNode; children: ReactNode }) => (
    <div>
      <h2>{header}</h2>
      {children}
    </div>
  ),
  MdiIcon: () => null,
  useConfirmationContext: () => ({
    confirm: jest.fn().mockResolvedValue(undefined),
  }),
}))
jest.mock(
  '@aglyn/shared-ui-next/contexts/next-page-title-provider',
  () => ({ NextPageTitle: () => null }),
  { virtual: true },
)

import ProductsHubCard from './products-hub-card.component'

beforeEach(() => {
  mockQueries = []
  mockSearch = ''
})

const mount = async () => {
  render(<ProductsHubCard hostId="host-1" />)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const countLine = () =>
  document.querySelector('.MuiTablePagination-displayedRows')?.textContent ?? ''

describe('the products table pages, and its header counts the catalog', () => {
  it('THE CONTROL: three different numbers are in play', async () => {
    // The whole point of the fixture. If the page size, the loaded window and
    // the server count coincided, a header reading any of them would look
    // correct and this file could not tell them apart.
    expect(TABLE_PAGE_SIZE_DEFAULT).not.toBe(LOADED_PRODUCTS)
    expect(LOADED_PRODUCTS).not.toBe(SERVER_PRODUCTS)
  })

  it('renders one page, not the whole window', async () => {
    await mount()
    expect(document.querySelectorAll('.MuiDataGrid-row')).toHaveLength(
      TABLE_PAGE_SIZE_DEFAULT,
    )
  })

  it('the header counts the SITE, not the page or the window', async () => {
    await mount()
    // The defect this sweep keeps turning up. `(60)` would be the window and
    // `(10)` the page; neither is how many products the site has.
    await waitFor(() =>
      expect(screen.getByText(`Products (${SERVER_PRODUCTS})`)).toBeTruthy(),
    )
    expect(screen.queryByText(`Products (${LOADED_PRODUCTS})`)).toBeNull()
    expect(
      screen.queryByText(`Products (${TABLE_PAGE_SIZE_DEFAULT})`),
    ).toBeNull()
  })

  it('the footer counts the PAGE, and says only that more exist', async () => {
    await mount()
    // A cursor-paged query knows the page and whether another follows —
    // not how many match. A footer that claimed 60 or 3,000 would be
    // describing a number nobody read.
    expect(countLine()).toContain(`1–${TABLE_PAGE_SIZE_DEFAULT} of more than`)
    expect(countLine()).not.toContain(`of ${LOADED_PRODUCTS}`)
  })

  it('paging reaches a product past the first page', async () => {
    await mount()
    fireEvent.click(screen.getByLabelText('Go to next page'))
    await waitFor(() =>
      expect(screen.getByText('Product 0010')).toBeTruthy(),
    )
    expect(document.querySelectorAll('.MuiDataGrid-row')).toHaveLength(
      TABLE_PAGE_SIZE_DEFAULT,
    )
  })

  it('the grid’s search runs the served query (AGL-3317)', async () => {
    await mount()
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'Product 0003' },
    })
    await waitFor(() =>
      expect(lastListQueryPlan()?.filters).toContainEqual({
        path: 'nameTokens',
        op: 'array-contains',
        value: 'product',
      }),
    )
    // Under the live scope, in the one order the list offers.
    expect(lastListQueryPlan()?.filters).toContainEqual({
      path: 'deletedAt',
      op: '==',
      value: null,
    })
    expect(lastListQueryPlan()?.orderBy.path).toBe('nameLower')
  })

  it('a FILTERED header carries no number at all', async () => {
    await mount()
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'Product 0003' },
    })
    // Under a filter the aggregate counts the whole catalog and the view
    // counts matches, so neither describes what the reader is looking at.
    // The footer's own count line answers it instead.
    await waitFor(() => expect(screen.getByText('Products')).toBeTruthy())
    expect(screen.queryByText(`Products (${SERVER_PRODUCTS})`)).toBeNull()
  })
})

/**
 * The license-key pool is asked FOR THE PRODUCT, and ordered (AGL-2501).
 *
 * The read was `limit(500)` over the site's whole `licenseKeys` collection
 * with no `orderBy`, filtered by `productId` in the browser — so on a store
 * past five hundred keys the "N available" line counted whatever the
 * site-wide, hash-ordered window happened to hold. A product whose keys all
 * hashed high showed a pool of zero while the storefront went on delivering
 * them.
 */
describe('the license-key pool is a per-product read (AGL-2501)', () => {
  const openKeys = async () => {
    await mount()
    // From the first digital product's ⋮ menu.
    fireEvent.click(screen.getAllByRole('button', { name: /^More actions for / })[0])
    fireEvent.click(await screen.findByRole('menuitem', { name: 'License keys' }))
    await waitFor(() =>
      expect(screen.getByText(/available ·/)).toBeTruthy(),
    )
  }

  it('THE CONTROL: the fixture holds keys for a DIFFERENT product too', () => {
    // Otherwise a read that still asked for the whole collection would return
    // the same three keys and the count below would look correct.
    const others = keyDocs.filter((key) => key.productId !== 'prod-0')
    expect(others.length).toBeGreaterThan(0)
    expect(others.length).toBeGreaterThan(
      keyDocs.filter((key) => key.productId === 'prod-0').length,
    )
  })

  it('asks for this product’s keys, in document-name order', async () => {
    await openKeys()
    const keysRead = mockQueries.filter((built) => built.name === 'licenseKeys')
    expect(keysRead.length).toBeGreaterThan(0)
    const latest = keysRead.at(-1)!
    expect(latest.constraints).toContainEqual({
      field: 'productId',
      op: '==',
      value: 'prod-0',
    })
    // Ordered on the document NAME, which cannot be absent — every candidate
    // field here (`createdAtMs`, `assignedAtMs`, `revokedAtMs`) is optional,
    // and two of them are absent on exactly the keys the counts are about.
    expect(latest.constraints).toContainEqual({
      orderBy: '__name__',
      direction: undefined,
    })
    expect(latest.constraints).not.toContainEqual({ orderBy: 'createdAtMs' })
  })

  it('counts THIS product’s pool, not the store’s', async () => {
    await openKeys()
    // Three, not forty-three. A site-wide window would have counted `prod-1`'s
    // keys into `prod-0`'s pool the moment the browser-side filter was
    // removed — which is why the double evaluates the equality rather than
    // merely recording it.
    expect(screen.getByText(/^3 available · 0 assigned/)).toBeTruthy()
  })
})

describe('a product named in the URL opens in its editor (admin edit bar)', () => {
  const firestore = jest.requireMock('firebase/firestore') as {
    getDocFromServer: jest.Mock
  }

  it('THE CONTROL: no `?product=` opens nothing', async () => {
    await mount()
    expect(screen.queryByText('Edit product')).toBeNull()
  })

  it('opens a product on the page without reading it again', async () => {
    mockSearch = 'product=prod-3'
    await mount()
    await waitFor(() => expect(screen.getByText('Edit product')).toBeTruthy())
    expect(screen.getByDisplayValue('Product 0003')).toBeTruthy()
    expect(firestore.getDocFromServer).not.toHaveBeenCalled()
  })

  it('reads a product off the page from the server, once', async () => {
    firestore.getDocFromServer.mockResolvedValue({
      id: 'prod-far',
      exists: () => true,
      get: () => undefined,
      data: () => ({
        name: 'Far Away Hoodie',
        slug: 'far-away-hoodie',
        status: 'active',
        variants: [{ id: 'v1', priceUsd: 45, inventory: 3 }],
      }),
    })
    mockSearch = 'product=prod-far'
    await mount()
    await waitFor(() => expect(screen.getByDisplayValue('Far Away Hoodie')).toBeTruthy())
    expect(firestore.getDocFromServer).toHaveBeenCalledTimes(1)
  })
})
