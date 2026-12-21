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
 * The Inventory locations list's rows (2026-12-01): a row opens its
 * location's address, and Edit address, Pickup, Make default and Remove sit
 * in one ⋮ menu per row instead of four inline buttons.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'

const LOCATIONS = [
  { $id: 'loc-a', name: 'Main warehouse', isDefault: true },
  { $id: 'loc-b', name: 'Shop floor', postalAddress: { line1: '1 Main St' } },
]

const mockSetDoc = jest.fn().mockResolvedValue(undefined)
const mockDeleteDoc = jest.fn().mockResolvedValue(undefined)
const confirm = jest.fn().mockResolvedValue(undefined)

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useFirestoreCollection: () => ({ data: LOCATIONS, status: 'success', fromCache: false }),
  useOrgPlan: () => ({
    org: { $id: 'org-1', plan: 'pro', entitlements: { inventoryLocations: 50 } },
    ready: true,
  }),
  useHostResourceApi: () => jest.fn(),
  useUser: () => ({ data: { uid: 'uid-owner', getIdToken: jest.fn() } }),
}))

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: (_db: unknown, ...segments: string[]) => segments.join('/'),
  query: (name: string) => name,
  limit: (value: number) => value,
  doc: (_db: unknown, ...segments: string[]) => segments.join('/'),
  getCountFromServer: async () => ({ data: () => ({ count: 2 }) }),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  setDoc: (...args: unknown[]) => mockSetDoc(...args),
}))

jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MdiIcon: () => null,
  useConfirmationContext: () => ({ confirm }),
}))

import LocationsCard from './locations-card.component'

const menuOf = (name: string) =>
  screen.getByRole('button', { name: `More actions for ${name}` })

const openMenu = async (name: string) => {
  fireEvent.click(menuOf(name))
  return screen.findByRole('menu')
}

beforeEach(() => {
  jest.clearAllMocks()
  confirm.mockResolvedValue(undefined)
})

describe('the Inventory locations list rows', () => {
  it('gives every row one ⋮ menu and no inline action buttons', () => {
    render(<LocationsCard hostId="host-1" />)
    for (const { name } of LOCATIONS) expect(menuOf(name)).toBeTruthy()
    for (const name of ['Pickup', 'Edit address', 'Add address', 'Make default', 'Remove']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
  })

  it('opens the location’s address from a click on its row', async () => {
    render(<LocationsCard hostId="host-1" />)
    fireEvent.click(screen.getByText('Shop floor'))
    expect(await screen.findByText('Address of Shop floor')).toBeTruthy()
  })

  it('holds every action, with Make default disabled on the default', async () => {
    render(<LocationsCard hostId="host-1" />)
    let menu = await openMenu('Main warehouse')
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Add address',
      'Pickup',
      'Make default',
      'Remove',
    ])
    expect(
      within(menu).getByRole('menuitem', { name: /Make default/ }).getAttribute('aria-disabled'),
    ).toBe('true')
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    menu = await openMenu('Shop floor')
    expect(within(menu).getByRole('menuitem', { name: 'Edit address' })).toBeTruthy()
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Make default' }))
    await waitFor(() =>
      expect(mockSetDoc).toHaveBeenCalledWith(
        'hosts/host-1/locations/loc-b',
        { isDefault: true },
        { merge: true },
      ),
    )
  })

  it('opens Pickup from the menu', async () => {
    render(<LocationsCard hostId="host-1" />)
    fireEvent.click(
      within(await openMenu('Shop floor')).getByRole('menuitem', { name: 'Pickup' }),
    )
    expect(await screen.findByText('Pickup at Shop floor')).toBeTruthy()
  })

  it('removes a location after the confirm', async () => {
    render(<LocationsCard hostId="host-1" />)
    fireEvent.click(
      within(await openMenu('Shop floor')).getByRole('menuitem', { name: 'Remove' }),
    )
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    await waitFor(() =>
      expect(mockDeleteDoc).toHaveBeenCalledWith('hosts/host-1/locations/loc-b'),
    )
  })
})
