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
 * The products hub's catalog HEAD-COUNT is a server aggregate, not the
 * length of its capped listener (AGL-1716, the AGL-1706 shape).
 *
 * The listener is `limit(500)` — correctly; a 25,000-product catalog does
 * not belong in a table. What it must not do is answer "how many products
 * does this site have", and it did: the length saturated at 500 and fed
 * `checkQuota(org, 'productsPerHost', …)` for Add, Duplicate and the CSV
 * importer's batch check. The bands run 2,500 / 10,000 / 25,000 above that
 * window, so from Pro up the check compared 500 against thousands and could
 * never refuse — while `api/hosts/resources` counted the collection for real
 * and did. The card offered headroom that did not exist and then failed the
 * action.
 *
 * The count is LIVE products, as the enforcing route counts them
 * (AGL-3918): every document less the tombstones (`deletedAt != null`), so a
 * deleted product frees its slot and an archived one keeps it. The card asks
 * the enforcing route's question in the enforcing route's terms.
 *
 * Contracts:
 *
 *  1. ADD IS REFUSED over the band the window hid. Red before the fix.
 *  2. THE IMPORTER'S BATCH CHECK reads the same number. Red before.
 *  3. THE TABLE IS ONE PAGE OF ITS QUERY (AGL-3321), never the catalog.
 *  4. A CREATE RE-READS THE COUNT — a one-shot goes stale exactly where the
 *     listener refreshed for free.
 *  5. AN UNANSWERED AGGREGATE DOES NOT ANSWER THE QUESTION: pending or
 *     denied it falls back to the live rows the table's query read, a lower
 *     bound, never to 0.
 *
 * No counting RULE moves: `checkQuota` is untouched and `report-usage`
 * meters contacts, storage and API requests, never the catalog.
 *
 * NO STRIPE PATH IS EXERCISED and no production data is read.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TABLE_PAGE_SIZE_DEFAULT } from '@aglyn/shared-ui-jsx/const/table-pagination'
import { productSearchFields } from '../../model/commerce'

import type { ReactNode } from 'react'

/**
 * `pro` held to `productsPerHost: 2500` by a per-org override, `features.commerce`
 * on. Pro's own band is unlimited since pricing v4 (AGL-4126), and an
 * unlimited band has no head-count to get wrong, so the band these cases
 * measure is the v3 figure written on the org the way a contract writes one.
 * Real `checkQuota`, real `resolveOrgEntitlements` — only the counts are staged.
 */
const ORG_PLAN = {
  org: { $id: 'org-1', plan: 'pro', entitlements: { productsPerHost: 2500 } },
  ready: true,
}

/** What the server says the site actually has. */
const SERVER_PRODUCTS = 3_000
/** Products the store holds for the table's query to page through. */
const PRODUCT_ROWS = 500
/** What the table's query reads: one page and the probe row past it. */
const READ_ROWS = TABLE_PAGE_SIZE_DEFAULT + 1

const productDocs = Array.from({ length: PRODUCT_ROWS }, (_, index) => {
  const name = `Product ${String(index).padStart(4, '0')}`
  const variants = [{ id: 'v1', priceUsd: 10, inventory: 1 }]
  return {
    $id: `prod-${index}`,
    ...productSearchFields({ name, variants }),
    deletedAt: null,
    slug: `product-${index}`,
    status: 'active',
    type: 'physical',
    variants,
  }
})

/** What the list query double answers from. */
const mockProductRows = () => productDocs
const collections: Record<string, Array<Record<string, unknown>>> = {
  products: productDocs,
  locations: [],
  licenseKeys: [],
}

/** Mutable so a spec can choose how the aggregate resolves. */
const aggregate: { count: number | null; tombstones: number } = {
  count: SERVER_PRODUCTS,
  tombstones: 0,
}
/** The suffix the mocked `query` gives the tombstone aggregate's target. */
const TOMBSTONES = ':tombstones'
/** The suffix it gives the sample aggregate (AGL-4285), which counts none here. */
const SAMPLES = ':samples'

/**
 * STABLE instances, like the real hooks. `firestore` is a dependency of the
 * count effect; a `() => ({})` stub hands back a new object every render and
 * re-fires it forever.
 */
const FIRESTORE = {}
const mockCreateResource = jest.fn().mockResolvedValue({ id: 'prod-new' })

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
  // The real hook resolves through two async `getDoc` round-trips, so it
  // returns nulls on first render and these specs never await past that.
  // Modelling the resolved shape here would fabricate a link the real
  // render cannot have yet (AGL-2080 added this call).
  useConsoleHostRoute: () => ({ base: null, orgSlug: null, subdomain: null }),
  /*
   * The real translator, not a stub. It is a pure function of the shared
   * declaration, and a mock that omits a barrel export does not fail as
   * "missing" — it fails as the component being broken.
   */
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
  useFirestoreCollection: (build: () => unknown) => ({
    data: collections[build() as string] ?? [],
    status: 'success',
    fromCache: false,
  }),
  useOrgPlan: () => ORG_PLAN,
  useHostResourceApi: () => mockCreateResource,
  useUser: () => ({ data: { uid: 'uid-owner', getIdToken: jest.fn() } }),
  useFirestoreDoc: () => ({ data: undefined, status: 'success' }),
  writeGuardedBySeed: jest.requireActual('@aglyn/tenant-feature-instance')
    .writeGuardedBySeed,
}))

const limitSpy = jest.fn((value: number) => value)
const countSpy = jest.fn(async (name: string) => {
  // A server aggregate is a NETWORK round-trip: its answer cannot land in the
  // same microtask drain as the mount that asked for it. Resolving it there
  // was the fixture's own fiction, and it is what let a settle helper that
  // flushed a fixed number of microtasks look correct (AGL-1756). One
  // macrotask is the cheapest schedule a real `getCountFromServer` can beat,
  // so the fixture uses it and any tick-counting settle fails deterministically
  // instead of only under a loaded worker.
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (aggregate.count == null) {
    throw Object.assign(new Error('denied'), { code: 'permission-denied' })
  }
  if (name.endsWith(SAMPLES)) return { data: () => ({ count: 0 }), name } as any
  const count = name.endsWith(TOMBSTONES) ? aggregate.tombstones : aggregate.count
  return { data: () => ({ count }), name } as any
})

/**
 * The card's real `checkQuota`, observed. Wrapping rather than replacing is
 * the point: `checkQuota` and `resolveOrgEntitlements` are the contract these
 * cases exist to exercise, and only the counts are staged.
 *
 * It is here because the gate is what these cases are about: the number
 * `checkQuota` is handed is the thing a wrong count silently changes, and it
 * reaches no caption of its own. (The card's HEADER now renders the aggregate
 * too — AGL-2501 — but the header is a display of the same number, not a second
 * source for it, so the spec still waits on the gate.)
 */
const mockCheckQuota = jest.fn()
jest.mock('@aglyn/aglyn', () => {
  const actual = jest.requireActual('@aglyn/aglyn')
  return {
    ...actual,
    checkQuota: (...args: unknown[]) => {
      mockCheckQuota(...args)
      return (actual as any).checkQuota(...args)
    },
  }
})

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: (_db: unknown, _a: string, _b: string, name: string) => name,
  // The tombstone aggregate (`deletedAt != null`) is told apart by its
  // filter; the table's own `deletedAt == null` query keeps the name.
  query: (name: string, ...constraints: Array<{ field?: string; op?: string }>) =>
    constraints.some((constraint) => constraint?.field === 'deletedAt' && constraint.op === '!=')
      ? `${name}${TOMBSTONES}`
      : constraints.some((constraint) => constraint?.field === 'sample' && constraint.op === '==')
        ? `${name}${SAMPLES}`
        : name,
  where: (field: string, op: string) => ({ field, op }),
  limit: (value: number) => limitSpy(value),
  doc: () => ({}),
  getCountFromServer: (name: string) => countSpy(name),
  addDoc: jest.fn().mockResolvedValue(undefined),
  deleteDoc: jest.fn().mockResolvedValue(undefined),
  // AGL-2356: the product editor re-reads the stored `stockHolds` immediately
  // before its full-document replace, so a stale seed can neither erase a live
  // checkout reservation nor resurrect a settled one. A double without
  // `getDoc` makes that read throw and the save never lands.
  getDoc: jest.fn().mockResolvedValue({ get: () => undefined }),
  setDoc: jest.fn().mockResolvedValue(undefined),
  updateDoc: jest.fn().mockResolvedValue(undefined),
}))

const enqueueSnackbar = jest.fn()
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar }),
}))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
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

/**
 * These fixtures are large ON PURPOSE — the contract is about what a
 * SATURATED listener does, so the listener has to actually be saturated,
 * and 500 MUI table rows take real time to render in jsdom. Comfortably
 * under the default 5s alone; over it when the suite runs alongside the
 * rest of the project's workers. The fixture size is the contract, so the
 * budget moves rather than the fixture.
 */
jest.setTimeout(30_000)


beforeEach(() => {
  jest.clearAllMocks()
  aggregate.count = SERVER_PRODUCTS
  aggregate.tombstones = 0
})

const mount = () => render(<ProductsHubCard hostId="host-1" />)

/**
 * Wait until the card is GATING ON `count` — the aggregate's answer has not
 * merely resolved, it has reached a render and is the number the next click
 * will be refused (or allowed) against.
 *
 * This replaces a helper that waited for `countSpy` to have been CALLED and
 * then flushed a fixed two microtasks, assuming the answer had arrived
 * (AGL-1756). It had not arrived on any schedule longer than those two ticks:
 * the click then read the `limit(500)` fallback, which sits UNDER the 2,500
 * band, so nothing was enqueued and the trailing `waitFor` spent RTL's 1,000ms
 * default — not this file's `jest.setTimeout(30_000)` — before reporting
 * `Expected: true, Received: false`. It read as a timeout; it was a missed
 * state update, and only a loaded worker made it visible.
 *
 * A tick budget cannot be made large enough, only large enough for today's
 * promise chain, so the condition replaces it rather than widening it.
 */
const gatingOn = async (count: number) => {
  await waitFor(() =>
    expect(mockCheckQuota).toHaveBeenCalledWith(
      expect.anything(),
      'productsPerHost',
      count,
    ),
  )
}

/**
 * The DENIED case has no `gatingOn` signal to wait for: its fallback is also
 * the value the FIRST render used, so `gatingOn(PRODUCT_ROWS)` would be
 * satisfied before the read had failed — passing while proving nothing.
 * Await the very promise the card awaited instead. Settled is settled; no
 * tick count is involved either way.
 */
const readRejected = async () => {
  await waitFor(() => expect(countSpy).toHaveBeenCalled())
  await act(async () => {
    await Promise.all(
      countSpy.mock.results.map((result) => result.value.catch(() => undefined)),
    )
  })
}

describe('the products hub head-count is a server aggregate (AGL-1716)', () => {
  it('refuses Add over the band the loaded window hid', async () => {
    mount()
    await gatingOn(SERVER_PRODUCTS)

    // 3,000 products against `pro`'s included 2,500. Before the fix the
    // input was 500 — under every band from Pro up — so this opened the
    // editor and `api/hosts/resources`, which counts the collection for
    // real, refused the save afterwards.
    fireEvent.click(screen.getByText('Add product'))

    // Asserted directly, not inside a `waitFor`: the handler enqueues before
    // it awaits anything, so there is nothing here to wait FOR. A budget
    // around a synchronous assertion only decides how long a real failure
    // takes to report.
    expect(
      enqueueSnackbar.mock.calls.some((call) =>
        String(call[0]).includes('Your plan includes 2500 products'),
      ),
    ).toBe(true)
  })

  it('refuses a duplicate over the same band', async () => {
    mount()
    await gatingOn(SERVER_PRODUCTS)

    // Duplicate is a create and consumes the same slot, so it reads the
    // same number — before the fix, the same saturated one.
    // From the row's ⋮ menu, the same on every row.
    fireEvent.click(screen.getAllByRole('button', { name: /^More actions for / })[0])
    fireEvent.click(screen.getByRole('menuitem', { name: /Duplicate/ }))

    expect(
      enqueueSnackbar.mock.calls.some((call) =>
        String(call[0]).includes('Your plan includes 2500 products'),
      ),
    ).toBe(true)
    expect(mockCreateResource).not.toHaveBeenCalled()
  })

  it('keeps the table to a page of its query — the count is a separate question', async () => {
    mount()
    await gatingOn(SERVER_PRODUCTS)

    // Fixing the head-count must not turn this table into a 3,000-row
    // stream. The table pages its query (AGL-3321); the aggregate answers
    // how many the site has. That the two questions have two answers is the
    // point.
    expect(document.querySelectorAll('.MuiDataGrid-row')).toHaveLength(TABLE_PAGE_SIZE_DEFAULT)
    expect(limitSpy).not.toHaveBeenCalledWith(3_000)
  })

  it('reads the count once per mount, from the products collection', async () => {
    mount()
    await gatingOn(SERVER_PRODUCTS)

    // Two aggregates, once: every product, and the deleted ones (AGL-3918).
    expect(countSpy).toHaveBeenCalledTimes(3)
    expect(countSpy).toHaveBeenCalledWith('products')
    expect(countSpy).toHaveBeenCalledWith(`products${TOMBSTONES}`)
  })

  it('counts live products: a deleted one frees its slot (AGL-3918)', async () => {
    // 2,503 stored against Pro's 2,500, four deleted: 2,499 live, so Add
    // opens. Before AGL-3918 the card and the route both counted 2,503.
    aggregate.count = 2_503
    aggregate.tombstones = 4
    mount()
    await gatingOn(2_499)

    fireEvent.click(screen.getByText('Add product'))
    expect(screen.queryByText('Cancel')).not.toBeNull()
    expect(
      enqueueSnackbar.mock.calls.some((call) =>
        String(call[0]).includes('Your plan includes'),
      ),
    ).toBe(false)
  })

  it('re-reads the count after the editor closes on a create', async () => {
    aggregate.count = 100
    mount()
    // 100, not the 500 the first render gated on — so this cannot be
    // satisfied before the aggregate has landed.
    await gatingOn(100)
    countSpy.mockClear()

    // Under the band now, so the editor opens; closing it is the only
    // signal the dialog gives, and without a re-read the cap would sit on
    // a pre-create number for the rest of the session.
    fireEvent.click(screen.getByText('Add product'))
    fireEvent.click(screen.getByText('Cancel'))

    await waitFor(() => expect(countSpy).toHaveBeenCalledWith('products'))
  })

  it('falls back to the live rows, never to zero, when the read fails', async () => {
    aggregate.count = null
    mount()
    await readRejected()

    // The live rows the table's query read stand in — a lower bound. A
    // defaulted 0 would report "no products used" on a site that is over its
    // band, which is the flattering direction again.
    expect(mockCheckQuota).toHaveBeenCalledWith(
      expect.anything(),
      'productsPerHost',
      READ_ROWS,
    )
    fireEvent.click(screen.getByText('Add product'))

    expect(screen.queryByText('Cancel')).not.toBeNull()
    expect(
      enqueueSnackbar.mock.calls.some((call) =>
        String(call[0]).includes('Your plan includes'),
      ),
    ).toBe(false)
  })
})
