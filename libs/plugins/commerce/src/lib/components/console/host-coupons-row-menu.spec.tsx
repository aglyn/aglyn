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
 * The Coupons list's rows (2026-12-01): the row's Enable / Disable button
 * moved into one ⋮ menu per row. A coupon has no editor, so the row itself
 * opens nothing.
 */
import { fireEvent, render, screen, within } from '@testing-library/react'

const mockUpdateDoc = jest.fn().mockResolvedValue(undefined)
const COUPONS = [
  { $id: 'LAUNCH10', percentOff: 10, redemptions: 0, enabled: true },
  { $id: 'OLD20', percentOff: 20, redemptions: 3, enabled: false },
]

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: () => ({}),
  query: () => ({}),
  limit: () => ({}),
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  setDoc: jest.fn(),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  Timestamp: { now: () => 'SERVER_TIME' },
}))

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useOrgPlan: () => ({ org: { plan: 'pro' }, ready: true }),
  useFirestoreCollection: () => ({ data: [] }),
  usePagedCollection: () => ({
    rows: COUPONS,
    hasMore: false,
    page: 0,
    setPage: jest.fn(),
    pageSize: 25,
    setPageSize: jest.fn(),
  }),
}))

jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))

jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

import { HostCouponsCard } from './host-coupons-card.component'

const menuOf = (name: string) =>
  screen.getByRole('button', { name: `More actions for ${name}` })

const openMenu = async (name: string) => {
  fireEvent.click(menuOf(name))
  return screen.findByRole('menu')
}

beforeEach(() => jest.clearAllMocks())

describe('the Coupons list rows', () => {
  it('gives every row one ⋮ menu and no inline action buttons', () => {
    render(<HostCouponsCard hostId="host-1" />)
    for (const { $id } of COUPONS) expect(menuOf($id)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Enable' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Disable' })).toBeNull()
  })

  it('opens nothing on a row click: a coupon has no editor', () => {
    render(<HostCouponsCard hostId="host-1" />)
    fireEvent.click(screen.getByText(/LAUNCH10/))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('offers the toggle that applies, and it writes only `enabled`', async () => {
    render(<HostCouponsCard hostId="host-1" />)
    const live = await openMenu('LAUNCH10')
    expect(within(live).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Disable',
    ])
    fireEvent.click(within(live).getByRole('menuitem', { name: 'Disable' }))
    expect(mockUpdateDoc).toHaveBeenCalledWith('hosts/host-1/coupons/LAUNCH10', {
      enabled: false,
    })
  })

  it('offers Enable on a disabled coupon', async () => {
    render(<HostCouponsCard hostId="host-1" />)
    const off = await openMenu('OLD20')
    fireEvent.click(within(off).getByRole('menuitem', { name: 'Enable' }))
    expect(mockUpdateDoc).toHaveBeenCalledWith('hosts/host-1/coupons/OLD20', {
      enabled: true,
    })
  })
})
