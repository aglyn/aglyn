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
 * A new store's register says how to add one, at every width (AGL-4061).
 *
 * With no register the POS page cannot charge, and the notice that says so,
 * with its Add a register button, lived only in the register panel. On a
 * phone-width page that panel opens only from Cart, so a new store's owner
 * saw products and a disabled Charge and no way forward. Harness from
 * `pos-oversell-warning.spec.tsx`.
 */

import { render, screen, within } from '@testing-library/react'

const PRODUCT = {
  $id: 'prod-1',
  name: 'Flat White',
  status: 'active',
  variants: [{ id: 'v1', priceUsd: 4.5, inventory: 10, options: {} }],
}

let registers: Array<{ $id: string; name: string }> = []
let wide = false

// The register's operations (AGL-3609) have specs of their own; this one
// reads the page around them.
// The offline register (AGL-3625) has specs of its own; online, it is inert.
jest.mock('./pos-offline/register-offline', () => {
  const inert = {
    offline: false,
    ready: false,
    unavailableReason: null,
    kit: null,
    queue: [],
    syncing: false,
    syncError: null,
    notices: [],
    gridProducts: () => [],
    findByCode: () => null,
    totalsFor: () => null,
    ringCashSale: async () => null,
    reportNetworkFailure: () => undefined,
    syncNow: async () => undefined,
    dismissNotices: () => undefined,
    discard: async () => undefined,
  }
  return { PosOfflineBanner: () => null, PosOfflineCheckout: () => null, usePosOffline: () => inert }
})

jest.mock('./pos-ops/register-ops', () => ({
  PosOperationsBar: () => null,
  PosCustomerLookup: () => null,
  PosLastReceipt: () => null,
  usePosOpsSettings: () => ({
    requireOpenShift: false,
    refundLimitCents: 0,
    autoLockMinutes: 0,
    receiptAddress: '',
    returnPolicy: '',
  }),
  usePosCashier: () => ({
    cashier: null,
    assertion: undefined,
    locked: false,
    switchTo: () => undefined,
    signOutCashier: () => undefined,
    lock: () => undefined,
    unlock: () => undefined,
  }),
}))

jest.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...path: string[]) => path.join('/'),
  /*
   * `query` returns the collection path unchanged so the harness can key its
   * fixtures off it. The constraint builders below therefore have to be inert
   * — they are also what the REAL `listFilterConstraints` calls, so leaving
   * one out fails as "not a function" from inside the translator rather than
   * from the component, which reads as the translator being broken.
   */
  query: (ref: string) => ref,
  limit: () => undefined,
  where: () => undefined,
  orderBy: () => undefined,
  startAt: () => undefined,
  endAt: () => undefined,
  documentId: () => '__name__',
  Timestamp: { fromDate: (date: Date) => date },
  // The scan path. Empty is the honest answer for a catalog these specs
  // never populate; a scan that found something here would be fiction.
  getDocs: async () => ({ docs: [] }),
}))

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useMerchantPayments: () => ({ state: 'ready', settled: true, ready: true, blocked: false, reason: null, href: null }),
  /*
   * The real translator, not a stub. It is a pure function of the shared
   * declaration, and a mock that omits a barrel export does not fail as
   * "missing" — it fails as the component being broken.
   */
  listFilterConstraints: jest.requireActual('@aglyn/tenant-feature-instance')
    .listFilterConstraints,
  useFirestore: () => ({}),
  useUser: () => ({ data: { uid: 'uid-1', getIdToken: async () => 'token' } }),
  useOrgPlan: () => ({ org: { plan: 'pro' }, ready: true }),
  useFirestoreCollection: (build: () => string) => {
    const path = build()
    if (path.endsWith('/products')) return { data: [PRODUCT] }
    if (path.endsWith('/registers')) return { data: registers }
    return { data: [] }
  },
}))

jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))

jest.mock('@aglyn/shared-ui-next/contexts/next-page-title-provider', () => ({
  NextPageTitle: () => null,
}))

jest.mock('@aglyn/shared-ui-jsx', () => ({
  useConfirmationContext: () => ({ confirm: jest.fn() }),
}))

jest.mock('@aglyn/aglyn', () => ({
  checkHostRegisterQuota: () => ({ limit: 5 }),
  checkQuota: () => ({ limit: 5 }),
  // The point of sale's plan prompt (AGL-4038): on the plan, so no prompt.
  checkEntitlement: () => true,
  planLabelGrantingFeature: () => 'Pro',
}))

import { PosConsolePage } from './pos-page.component'

beforeAll(() => {
  window.matchMedia = ((query: string) => ({
    matches: wide,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

beforeEach(() => {
  registers = []
  wide = false
  global.fetch = jest.fn(async (input: any) => {
    const url = String(input)
    const body = url.startsWith('/api/commerce/pos-display') ? { state: null, connected: false } : {}
    return { ok: true, status: 200, json: async () => body }
  }) as unknown as typeof fetch
})

const BASE = '/acme/hosts/shop/pos'

describe('a store with no register (AGL-4061)', () => {
  it('on a phone, says so above the products with Add a register, without opening Cart', () => {
    render(<PosConsolePage hostId="host-1" basePath={BASE} entitled />)
    const notice = screen.getByTestId('pos-no-register')
    expect(within(notice).getByText('No POS register yet. Add one before taking payments.')).toBeTruthy()
    expect(within(notice).getByRole('link', { name: 'Add a register' }).getAttribute('href')).toBe(
      '/acme/hosts/shop/products/pos#pos-registers',
    )
  })

  it('on a wide screen, the register panel beside the products says it once', () => {
    wide = true
    render(<PosConsolePage hostId="host-1" basePath={BASE} entitled />)
    expect(screen.queryByTestId('pos-no-register')).toBeNull()
    expect(screen.getAllByText('No POS register yet. Add one before taking payments.')).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Add a register' })).toBeTruthy()
  })

  it('CONTROL: a store with a register shows no such notice', () => {
    registers = [{ $id: 'reg-1', name: 'Front counter' }]
    render(<PosConsolePage hostId="host-1" basePath={BASE} entitled />)
    expect(screen.queryByTestId('pos-no-register')).toBeNull()
    expect(screen.queryByText('No POS register yet. Add one before taking payments.')).toBeNull()
  })
})
