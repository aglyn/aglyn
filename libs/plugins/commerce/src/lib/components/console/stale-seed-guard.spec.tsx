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
 * The commerce cards must not write a whole document back from a seed the
 * server never confirmed (AGL-1358).
 *
 * Every surface here opens an editor seeded by copying a stored row out of a
 * LISTENER, then saves every field of it. `merge: true` protects nothing in
 * that shape — the untouched fields are all in the payload — and under
 * `persistentLocalCache` the seed can be arbitrarily old, because a refused
 * listen keeps serving cached snapshots and each one resets the hook's retry
 * budget so `status` never reaches `'error'`. `fromCache` is the only signal
 * that fires.
 *
 * What that costs, concretely:
 *
 * - suppliers — `webhookSecret` rides in the payload of a write with NO
 *   options argument, a full document replace. Rotate the secret elsewhere,
 *   rename the supplier here, and the retired secret is stored again.
 * - discounts — `redemptions` is a live counter the checkout engine
 *   increments. A stale seed rolls it back and re-issues uses buyers already
 *   spent.
 * - stock — not a delta: the whole `variants` array, recomputed from the seed
 *   and replaced.
 * - the catalog editor — `merge: false`, a genuine full-document replace of
 *   `{...current}`. The largest blast radius of the set.
 *
 * BOTH directions are asserted at each site, and the positive control is the
 * one that matters most: these guards stand in front of the ordinary save, so
 * a false positive breaks the feature for every seller.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { setSeedConfirmWaitMs } from '@aglyn/tenant-feature-instance/hooks/helpers/listen-confirmation'
import { addDoc, deleteDoc, getDoc, setDoc, updateDoc } from 'firebase/firestore'
import type { ReactNode } from 'react'
import DiscountsCard from './discounts-card.component'
import ProductEditorDialog from './product-editor-dialog.component'
import ProductsHubCard from './products-hub-card.component'
import SuppliersCard from './suppliers-card.component'

/** Mutable so each spec picks the listener's verdict before rendering. */
const listener = {
  fromCache: false,
  status: 'success' as 'success' | 'error',
}

const supplierDocs = [
  {
    $id: 'sup-1',
    name: 'Acme Fulfillment',
    email: 'ops@acme.test',
    webhookUrl: 'https://acme.test/hook',
    // The value a stale seed would restore over a rotated one.
    webhookSecret: 'secret-that-was-rotated',
  },
]
const discountDocs = [
  {
    $id: 'disc-1',
    code: 'SPRING',
    kind: 'percent',
    valuePct: 10,
    enabled: true,
    maxRedemptions: 100,
    // The live counter a stale seed would roll backwards.
    redemptions: 87,
  },
]
const productDocs = [
  {
    $id: 'prod-1',
    name: 'Desk lamp',
    slug: 'desk-lamp',
    status: 'active',
    type: 'physical',
    // The live stock a stale seed would recompute from and overwrite.
    variants: [{ id: 'v1', priceUsd: 40, inventory: 12 }],
  },
]
const collections: Record<string, Array<Record<string, unknown>>> = {
  suppliers: supplierDocs,
  discounts: discountDocs,
  products: productDocs,
  locations: [],
  licenseKeys: [],
}

/** The quota-enforcing create path, so a NEW product is distinguishable. */
const mockCreateResource = jest.fn().mockResolvedValue({ id: 'prod-new' })

/*
 * The hub's table is its query (AGL-3321): answered by the contract's double
 * over the same products, stamped the way every writer stamps them.
 */
jest.mock('@aglyn/tenant-feature-instance/hooks/use-list-query', () => {
  const { useListQueryDouble } = jest.requireActual(
    '@aglyn/tenant-feature-instance/testing/list-query-double',
  )
  return {
    ...jest.requireActual('@aglyn/tenant-feature-instance/hooks/use-list-query'),
    useListQuery: (options: unknown) => ({
      ...useListQueryDouble(
        () =>
          (collections['products'] ?? []).map((product) => ({
            ...product,
            deletedAt: product['deletedAt'] ?? null,
            nameLower: String(product['name'] ?? '').toLowerCase(),
          })),
        options,
      ),
      status: listener.status,
      fromCache: listener.fromCache,
    }),
  }
})

// The card saves through `writeSiteWideChange` (AGL-3386); the double sends
// each staged write to this spec's own `firebase/firestore` mock.
jest.mock('@aglyn/tenant-feature-instance/hooks/helpers/site-wide-change', () =>
  jest
    .requireActual('@aglyn/tenant-feature-instance/testing/site-wide-change-double')
    .siteWideChangeThroughSdk(() => jest.requireMock('firebase/firestore')),
)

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
  useFirestore: () => ({}),
  useFirestoreCollection: (build: () => unknown) => ({
    data: collections[build() as string] ?? [],
    status: listener.status,
    fromCache: listener.fromCache,
  }),
  // Products hub only: a paying, settled plan, so nothing below is refused
  // for the AGL-1064 reason instead of the one under test.
  useOrgPlan: () => ({ org: { plan: 'pro' }, ready: true }),
  useHostResourceApi: () => mockCreateResource,
  useUser: () => ({ data: { uid: 'uid-owner', getIdToken: jest.fn() } }),
  useFirestoreDoc: () => ({ data: undefined }),
  // The REAL guard, not a stub. A stubbed guard would pass these specs with
  // the wiring removed, which is the only thing they exist to prove.
  writeGuardedBySeed: jest.requireActual('@aglyn/tenant-feature-instance')
    .writeGuardedBySeed,
  // The real builders (AGL-2501): a stub would decide the ordering and the
  // ceiling these cards read through, rather than the cards deciding it.
  collectionCeiling: jest.requireActual('@aglyn/tenant-feature-instance')
    .collectionCeiling,
  ceilingedWindow: jest.requireActual('@aglyn/tenant-feature-instance')
    .ceilingedWindow,
  collectionPage: jest.requireActual('@aglyn/tenant-feature-instance')
    .collectionPage,
  /*
   * MODELLED rather than stubbed (AGL-2501). The real hook over-fetches by one
   * and hands back the page WITHOUT the probe row; a stub that returned every
   * row would render rows the component cannot be given and would hide an
   * off-by-one instead of catching it. The page state is real state, so a
   * card that pages is exercised as one rather than pinned to page zero.
   */
  usePagedCollection: (
    build: (pageLimit: number) => unknown,
    _deps: unknown,
    options: { pageSize?: number } = {},
  ) => {
    const react = jest.requireActual('react')
    const [page, setPage] = react.useState(0)
    const [pageSize, setPageSize] = react.useState(options.pageSize ?? 10)
    const windowSize = pageSize * (page + 1)
    const data = collections[build(windowSize + 1) as string] ?? []
    return {
      rows: data.slice(page * pageSize, windowSize),
      hasMore: data.length > windowSize,
      page,
      setPage,
      pageSize,
      setPageSize,
      data,
      status: listener.status,
      fromCache: listener.fromCache,
    }
  },
}))

// Only the ref builders are stubbed; the real module rides along because
// `@aglyn/shared-util-timestamp` extends the SDK's `Timestamp`.
/*
 * The host's smart collections, which every product write asks the store for
 * to stamp `collectionIds` (AGL-3321): none on this site.
 */
jest.mock('./smart-collections', () => ({
  readSmartCollections: async () => [],
  productCollectionFields: async () => ({ collectionIds: [] }),
}))

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: (_db: unknown, _a: string, _b: string, name: string) => name,
  query: (name: string) => name,
  limit: () => undefined,
  doc: () => ({}),
  deleteDoc: jest.fn(),
  // AGL-2356: the product editor re-reads the stored `stockHolds` immediately
  // before its full-document replace, so a stale seed can neither erase a live
  // checkout reservation nor resurrect a settled one. A double without
  // `getDoc` makes that read throw and the save never lands.
  getDoc: jest.fn().mockResolvedValue({ get: () => undefined }),
  setDoc: jest.fn().mockResolvedValue(undefined),
  updateDoc: jest.fn().mockResolvedValue(undefined),
  addDoc: jest.fn().mockResolvedValue(undefined),
  // The products hub reads its cap as a server aggregate (AGL-1716). The
  // real one throws SYNCHRONOUSLY on the stubbed ref above, which crashes
  // the render before the AGL-1358 seed guard can be exercised at all.
  // Answering with the fixture's own length keeps the cap arithmetic true
  // on both the pending fallback and the resolved read.
  getCountFromServer: async (name: string) => ({
    data: () => ({ count: (collections[name] ?? []).length }),
  }),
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

beforeEach(() => {
  jest.clearAllMocks()
  listener.fromCache = false
  listener.status = 'success'
})

/** Open the discount row's editor (a click on the row) and press Save. */
function editFirstRowAndSave() {
  fireEvent.click(screen.getByRole('group', { name: 'SPRING' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
}

/** Open a discount row's ⋮ menu and pick one of its actions. */
function discountAction(name: string) {
  fireEvent.click(screen.getByRole('button', { name: 'More actions for SPRING' }))
  fireEvent.click(screen.getByRole('menuitem', { name }))
}

/** A supplier row opens its editor on a click (no inline Edit button). */
function openFirstSupplier() {
  fireEvent.click(screen.getByRole('group', { name: 'Acme Fulfillment' }))
}

/** Long enough for a press that was going to write to have written. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

// This spec pins the refusal, not the wait before it (AGL-4120).
beforeAll(() => setSeedConfirmWaitMs(0))
afterAll(() => setSeedConfirmWaitMs())

describe('SuppliersCard (AGL-1358)', () => {
  /**
   * The first press is never refused for a late server (AGL-4047): Save is
   * HELD while the list is the cache's, with the reason beside it, and what
   * was typed stays. The guard still wraps the write underneath.
   */
  it('KEEPS a Save pressed, with the reason beside it, while the list is unconfirmed', async () => {
    listener.fromCache = true
    render(<SuppliersCard hostId="host-1" />)

    openFirstSupplier()
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Acme Logistics' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    // Kept, not dropped (AGL-4047): the press says Saving… at once.
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeTruthy()
    await settle()

    // No confirmation came within the guard's wait (0 in this spec), so the
    // press ends in the guard's refusal, and Save can be pressed again.
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        expect.stringMatching(/could not confirm your supplier with the server yet, so nothing was saved/),
        expect.anything(),
      ),
    )
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled,
      ).toBe(false),
    )
    expect(screen.getByRole('status').textContent).toBe(
      'Checking your supplier with the server…',
    )
    expect(setDoc).not.toHaveBeenCalled()
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe(
      'Acme Logistics',
    )
  })

  /**
   * The half that keeps the guard's protection while Save is held: the edit
   * is replayed onto the row the server confirms, so the secret rotated
   * since the cached snapshot is never put back.
   */
  it('saves the edit onto the row the server confirms, on the first press', async () => {
    listener.fromCache = true
    const { rerender } = render(<SuppliersCard hostId="host-1" />)
    openFirstSupplier()
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Acme Logistics' },
    })

    const before = supplierDocs[0].webhookSecret
    supplierDocs[0].webhookSecret = 'secret-after-rotation'
    listener.fromCache = false
    try {
      rerender(<SuppliersCard hostId="host-1" />)
      expect(screen.queryByRole('status')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
      const [, payload] = (setDoc as jest.Mock).mock.calls[0]
      expect(payload.name).toBe('Acme Logistics')
      expect(payload.webhookSecret).toBe('secret-after-rotation')
    } finally {
      supplierDocs[0].webhookSecret = before
    }
  })

  it('SAVES normally once the server has confirmed the seed', async () => {
    render(<SuppliersCard hostId="host-1" />)

    openFirstSupplier()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
    const [, payload] = (setDoc as jest.Mock).mock.calls[0]
    expect(payload.name).toBe('Acme Fulfillment')
  })

  /**
   * A NEW supplier is built from blanks at a fresh uid and can overwrite
   * nothing, so guarding it would refuse a save that was never unsafe. The
   * first snapshot of any listener is `fromCache: true`, so this is the
   * common case, not a corner.
   */
  it('still adds a NEW supplier while the listener is unconfirmed', async () => {
    listener.fromCache = true
    render(<SuppliersCard hostId="host-1" />)

    fireEvent.click(screen.getByRole('button', { name: 'Add supplier' }))
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Globex' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
  })
})

/** The supplier rows (2026-12-01): a row opens its editor, actions sit in one ⋮ menu. */
describe('SuppliersCard rows', () => {
  it('gives each row one ⋮ menu and no inline Edit or Remove', () => {
    render(<SuppliersCard hostId="host-1" />)
    expect(
      screen.getAllByRole('button', { name: /^More actions for / }),
    ).toHaveLength(supplierDocs.length)
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('opens the supplier editor on a row click', () => {
    render(<SuppliersCard hostId="host-1" />)
    openFirstSupplier()
    expect(screen.getByText('Edit supplier')).toBeTruthy()
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe(
      'Acme Fulfillment',
    )
  })

  it('holds Edit and Remove in the menu, and Remove deletes after the confirm', async () => {
    render(<SuppliersCard hostId="host-1" />)
    fireEvent.click(
      screen.getByRole('button', { name: 'More actions for Acme Fulfillment' }),
    )
    const menu = await screen.findByRole('menu')
    expect(
      within(menu).getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual(['Edit', 'Remove'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Remove/ }))
    await waitFor(() => expect(deleteDoc).toHaveBeenCalledTimes(1))
  })
})

describe('DiscountsCard (AGL-1358)', () => {
  it('KEEPS a Save pressed while the list is unconfirmed, and saves onto the server’s row', async () => {
    listener.fromCache = true
    const { rerender } = render(<DiscountsCard hostId="host-1" />)

    discountAction('Edit')
    fireEvent.change(screen.getByLabelText('Code (blank = automatic)'), {
      target: { value: 'SUMMER' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await settle()

    // Held, not refused: the redemption counter was never at risk.
    expect(setDoc).not.toHaveBeenCalled()
    // Kept, not dropped (AGL-4047): no confirmation came within the
    // guard's wait (0 in this spec), so the press ends in the guard's refusal.
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        expect.stringMatching(/could not confirm your .+ with the server yet, so nothing was saved/),
        expect.anything(),
      ),
    )
    expect(screen.getByRole('status').textContent).toBe(
      'Checking your discount with the server…',
    )

    // Buyers redeemed it twice more since the cached snapshot.
    discountDocs[0].redemptions = 89
    listener.fromCache = false
    try {
      rerender(<DiscountsCard hostId="host-1" />)
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
      const [, payload] = (setDoc as jest.Mock).mock.calls[0]
      expect(payload.code).toBe('SUMMER')
      // The live counter as the server has it, never rolled back.
      expect(payload.redemptions).toBe(89)
    } finally {
      discountDocs[0].redemptions = 87
    }
  })

  it('SAVES normally once the server has confirmed the seed', async () => {
    render(<DiscountsCard hostId="host-1" />)

    editFirstRowAndSave()

    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
    const [, payload] = (setDoc as jest.Mock).mock.calls[0]
    expect(payload.redemptions).toBe(87)
  })

  /**
   * The other listener signal. A read that FAILED would write blanks over a
   * populated document, and it is refused for a different stated reason.
   */
  it('REFUSES when the seeding read failed outright', async () => {
    listener.status = 'error'
    render(<DiscountsCard hostId="host-1" />)

    editFirstRowAndSave()

    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalled())
    expect(setDoc).not.toHaveBeenCalled()
    expect(enqueueSnackbar.mock.calls[0][0]).toEqual(
      expect.stringMatching(/could not be loaded/i),
    )
  })
})

/**
 * A switched-off discount can be switched back on (AGL-3774).
 *
 * Imported and AI-proposed discounts start disabled and Save keeps `enabled`
 * as it was, so the card needs its own control. It writes ONLY `enabled`,
 * which is why it is safe even while the seed is unconfirmed: no copy of
 * `redemptions` rides along to roll the live counter back.
 */
describe('DiscountsCard Enable / Disable (AGL-3774)', () => {
  afterEach(() => {
    discountDocs[0].enabled = true
  })

  it('switches a disabled discount on, writing only `enabled`', async () => {
    discountDocs[0].enabled = false
    listener.fromCache = true
    render(<DiscountsCard hostId="host-1" />)

    discountAction('Enable')

    await waitFor(() => expect(updateDoc).toHaveBeenCalledTimes(1))
    const [, payload] = (updateDoc as jest.Mock).mock.calls[0]
    expect(payload).toEqual({ enabled: true })
    expect(setDoc).not.toHaveBeenCalled()
  })

  it('switches an enabled discount off', async () => {
    render(<DiscountsCard hostId="host-1" />)

    discountAction('Disable')

    await waitFor(() => expect(updateDoc).toHaveBeenCalledTimes(1))
    expect((updateDoc as jest.Mock).mock.calls[0][1]).toEqual({ enabled: false })
  })
})

/**
 * Stock adjustment (AGL-1358).
 *
 * The dangerous part is that this does NOT write a delta. It recomputes the
 * whole `variants` array from the seeded product and replaces it, so a
 * cached seed silently reverts every sale, return and adjustment the server
 * has recorded since that snapshot — across every variant and location.
 *
 * The refusal has to cover the adjustment LOG too: a logged adjustment whose
 * stock write never happened leaves the history disagreeing with the count it
 * is supposed to explain, which is worse than neither.
 */
describe('ProductsHubCard stock adjustment (AGL-1358)', () => {
  const openStockDialogAndApply = () => {
    fireEvent.click(screen.getByRole('button', { name: /^More actions for / }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Adjust stock' }))
    fireEvent.change(screen.getByLabelText('Change'), {
      target: { value: '5' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  }

  it('KEEPS an Apply pressed while the products are unconfirmed, and applies to the server’s count', async () => {
    listener.fromCache = true
    const { rerender } = render(<ProductsHubCard hostId="host-1" />)

    openStockDialogAndApply()
    await settle()

    expect(updateDoc).not.toHaveBeenCalled()
    // And no orphaned history entry claiming an adjustment that never landed.
    expect(addDoc).not.toHaveBeenCalled()
    // Kept, not dropped (AGL-4047): no confirmation came within the
    // guard's wait (0 in this spec), so the press ends in the guard's refusal.
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        expect.stringMatching(/could not confirm your .+ with the server yet, so nothing was saved/),
        expect.anything(),
      ),
    )
    expect(screen.getByRole('status').textContent).toBe(
      'Checking your stock with the server…',
    )

    // Three sold since the cached snapshot: the server holds 9, not 12.
    const stored = collections['products']
    collections['products'] = [
      { ...productDocs[0], variants: [{ id: 'v1', priceUsd: 40, inventory: 9 }] },
    ]
    listener.fromCache = false
    try {
      rerender(<ProductsHubCard hostId="host-1" />)
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

      await waitFor(() => expect(updateDoc).toHaveBeenCalledTimes(1))
      const [, payload] = (updateDoc as jest.Mock).mock.calls[0]
      // The typed +5 lands on the server's count.
      expect(payload.variants[0].inventory).toBe(14)
    } finally {
      collections['products'] = stored
    }
  })

  it('APPLIES the adjustment once the server has confirmed the seed', async () => {
    render(<ProductsHubCard hostId="host-1" />)

    openStockDialogAndApply()

    await waitFor(() => expect(updateDoc).toHaveBeenCalledTimes(1))
    const [, payload] = (updateDoc as jest.Mock).mock.calls[0]
    expect(payload.variants[0].inventory).toBe(17)
    // The history entry rides along with the write it explains.
    expect(addDoc).toHaveBeenCalledTimes(1)
  })
})

/**
 * The catalog editor (AGL-1358).
 *
 * The largest blast radius of the set: `merge: false`, a genuine full
 * document replace, and the payload is `{...current}` — `draft ?? product`,
 * every field the dialog was seeded with whether or not it was touched. A
 * cached seed does not lose one edit; it replaces the stored product with the
 * cache's whole picture of it, reverting price, variants, stock, media,
 * status and SEO to that snapshot.
 *
 * The verdict arrives as a REQUIRED prop because the products listener lives
 * in the parent hub card. Required rather than optional on purpose: an
 * optional prop a caller forgets is a guard that is off while looking
 * present.
 */
describe('ProductEditorDialog (AGL-1358)', () => {
  const product = productDocs[0] as never

  it('KEEPS a Save pressed while the product is unconfirmed, and saves onto the server’s copy', async () => {
    const { rerender } = render(
      <ProductEditorDialog
        hostId="host-1"
        product={product}
        seedFromCache
        open
        onClose={jest.fn()}
      />,
    )

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Desk lamp, brass' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }))
    await settle()

    expect(setDoc).not.toHaveBeenCalled()
    // Kept, not dropped (AGL-4047): no confirmation came within the
    // guard's wait (0 in this spec), so the press ends in the guard's refusal.
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        expect.stringMatching(/could not confirm your .+ with the server yet, so nothing was saved/),
        expect.anything(),
      ),
    )
    expect(screen.getByRole('status').textContent).toBe(
      'Checking your product with the server…',
    )

    // The server's row: three sold since the cached snapshot.
    rerender(
      <ProductEditorDialog
        hostId="host-1"
        product={
          {
            ...productDocs[0],
            variants: [{ id: 'v1', priceUsd: 40, inventory: 9 }],
          } as never
        }
        seedFromCache={false}
        open
        onClose={jest.fn()}
      />,
    )
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe(
      'Desk lamp, brass',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }))

    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
    const [, payload] = (setDoc as jest.Mock).mock.calls[0]
    expect(payload.name).toBe('Desk lamp, brass')
    // Stock as the server has it, not the cache's 12.
    expect(payload.variants[0].inventory).toBe(9)
  })

  it('SAVES the product once the server has confirmed the seed', async () => {
    const onClose = jest.fn()
    render(
      <ProductEditorDialog
        hostId="host-1"
        product={product}
        seedFromCache={false}
        open
        onClose={onClose}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }))

    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
    // Still a full replace — the guard changes when it runs, not what it is.
    expect((setDoc as jest.Mock).mock.calls[0][2]).toEqual({ merge: false })
    expect(onClose).toHaveBeenCalled()
  })

  /**
   * AGL-3918: a deleted product frees its plan slot, and this replace writes
   * `deletedAt: null`. Saving a product deleted since the editor opened would
   * bring it back with no allowance check, so the save refuses instead, as
   * the app's save route does.
   */
  it('REFUSES to bring back a product deleted since the editor opened', async () => {
    ;(getDoc as jest.Mock).mockResolvedValueOnce({
      get: (field: string) => (field === 'deletedAt' ? { seconds: 1 } : undefined),
    })
    const onClose = jest.fn()
    render(
      <ProductEditorDialog
        hostId="host-1"
        product={product}
        seedFromCache={false}
        open
        onClose={onClose}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }))

    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalled())
    expect(setDoc).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(enqueueSnackbar.mock.calls[0][0]).toEqual(expect.stringMatching(/was deleted/i))
  })

  it('REFUSES when the products read failed outright', async () => {
    render(
      <ProductEditorDialog
        hostId="host-1"
        product={product}
        seedFromCache={false}
        seedUnreadable
        open
        onClose={jest.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Save product' }))

    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalled())
    expect(setDoc).not.toHaveBeenCalled()
    expect(enqueueSnackbar.mock.calls[0][0]).toEqual(
      expect.stringMatching(/could not be loaded/i),
    )
  })

  /**
   * A NEW product goes through the quota-enforcing resources API at a fresh
   * uid and can overwrite nothing, so guarding it would refuse a save that
   * was never unsafe — and the first snapshot of any listener is
   * `fromCache: true`, so that is the common case, not a corner.
   */
  it('still creates a NEW product while the listener is unconfirmed', async () => {
    render(
      <ProductEditorDialog
        hostId="host-1"
        product={null}
        seedFromCache
        open
        onClose={jest.fn()}
      />,
    )

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Brand new' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save product' }))

    await waitFor(() => expect(mockCreateResource).toHaveBeenCalledTimes(1))
    expect(setDoc).not.toHaveBeenCalled()
  })
})
