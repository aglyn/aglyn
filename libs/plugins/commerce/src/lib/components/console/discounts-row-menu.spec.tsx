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
 * The Discounts list's rows (2026-12-01): a row opens its discount's editor,
 * and Edit, Enable / Disable and Delete sit in one ⋮ menu per row instead of
 * three inline buttons.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const mockUpdateDoc = jest.fn().mockResolvedValue(undefined)
const mockDeleteDoc = jest.fn().mockResolvedValue(undefined)
const DISCOUNTS = [
  { $id: 'd-1', code: 'SUMMER', kind: 'percent', valuePct: 15, enabled: true },
  { $id: 'd-2', code: null, name: 'Free ship', kind: 'free_shipping', enabled: false },
]

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: () => ({}),
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  setDoc: jest.fn(),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
}))

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  collectionPage: () => ({}),
  writeGuardedBySeed: jest.fn(),
  usePagedCollection: () => ({
    status: 'success',
    fromCache: false,
    listen: undefined,
    rows: DISCOUNTS,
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

jest.mock('../../transfer/transfer-header-actions.component', () => () => null)

import { DiscountsCard } from './discounts-card.component'

const menuOf = (name: string) =>
  screen.getByRole('button', { name: `More actions for ${name}` })

const openMenu = async (name: string) => {
  fireEvent.click(menuOf(name))
  return screen.findByRole('menu')
}

beforeEach(() => jest.clearAllMocks())

describe('the Discounts list rows', () => {
  it('gives every row one ⋮ menu and no inline action buttons', () => {
    render(<DiscountsCard hostId="host-1" />)
    expect(menuOf('SUMMER')).toBeTruthy()
    expect(menuOf('Free ship')).toBeTruthy()
    for (const name of ['Edit', 'Enable', 'Disable', 'Delete']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
  })

  it('opens the discount’s editor from a click on its row', async () => {
    render(<DiscountsCard hostId="host-1" />)
    fireEvent.click(screen.getByText(/15% off/))
    expect(await screen.findByText('Edit discount')).toBeTruthy()
  })

  it('holds Edit, the toggle that applies and Delete, in that order', async () => {
    render(<DiscountsCard hostId="host-1" />)
    let menu = await openMenu('SUMMER')
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Edit',
      'Disable',
      'Delete',
    ])
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Disable' }))
    expect(mockUpdateDoc).toHaveBeenCalledWith('hosts/host-1/discounts/d-1', {
      enabled: false,
    })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    menu = await openMenu('Free ship')
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Edit',
      'Enable',
      'Delete',
    ])
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
    expect(mockDeleteDoc).toHaveBeenCalledWith('hosts/host-1/discounts/d-2')
  })

  it('opens the editor from the menu’s Edit', async () => {
    render(<DiscountsCard hostId="host-1" />)
    fireEvent.click(
      within(await openMenu('SUMMER')).getByRole('menuitem', { name: 'Edit' }),
    )
    expect(await screen.findByText('Edit discount')).toBeTruthy()
  })
})

/** Types into a box one key at a time, each change building on what it shows. */
const typeKeys = (input: HTMLInputElement, keys: string) => {
  fireEvent.change(input, { target: { value: '' } })
  for (const key of keys) fireEvent.change(input, { target: { value: input.value + key } })
}

describe('the discount editor takes decimals key by key (AGL-4311)', () => {
  const openSummer = async () => {
    render(<DiscountsCard hostId="host-1" />)
    fireEvent.click(screen.getByText(/15% off/))
    await screen.findByText('Edit discount')
  }

  it('keeps 12. and then 12.5 in the percent box', async () => {
    await openSummer()
    const box = screen.getByLabelText('%') as HTMLInputElement
    typeKeys(box, '12.')
    expect(box.value).toBe('12.')
    typeKeys(box, '12.5')
    expect(box.value).toBe('12.5')
  })

  it('keeps 4.99 in the amount off box and 25.50 in the minimum subtotal', async () => {
    await openSummer()
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Type' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Fixed amount off' }))
    const off = screen.getByLabelText('$ off') as HTMLInputElement
    typeKeys(off, '4.99')
    expect(off.value).toBe('4.99')
    const minimum = screen.getByLabelText('Min subtotal ($)') as HTMLInputElement
    typeKeys(minimum, '25.50')
    expect(minimum.value).toBe('25.50')
  })
})
