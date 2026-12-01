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
 * The Gift cards list's rows (2026-12-01): Release and Void moved off the
 * row into one ⋮ menu that is the same on every row. An action that does
 * not apply to a card is disabled with the reason. A gift card has no
 * editor, so the row itself opens nothing.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { GiftCardsCard } from './gift-cards-card.component'

const mockCards = [
  { $id: 'GC-LIVE', initialCents: 5000, balanceCents: 5000, createdAtMs: 3 },
  { $id: 'GC-HELD', initialCents: 5000, balanceCents: 5000, frozenAtMs: 1, createdAtMs: 2 },
  {
    $id: 'GC-VOID',
    initialCents: 5000,
    balanceCents: 0,
    voidedAtMs: 1,
    createdAtMs: 1,
  },
]

const mockConfirm = jest.fn().mockRejectedValue(undefined)

jest.mock('@aglyn/tenant-feature-instance/hooks/use-list-query', () => {
  const { useListQueryDouble } = jest.requireActual(
    '@aglyn/tenant-feature-instance/testing/list-query-double',
  )
  return {
    ...jest.requireActual('@aglyn/tenant-feature-instance/hooks/use-list-query'),
    useListQuery: (options: unknown) => useListQueryDouble(() => mockCards, options),
  }
})
jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: (_db: unknown, ...segments: string[]) => segments.join('/'),
  query: (ref: unknown) => ref,
  where: () => undefined,
  getAggregateFromServer: async () => ({
    data: () => ({ outstandingCents: 0, liveCount: 0, issuedCount: 0 }),
  }),
}))
jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useUser: () => ({ data: { uid: 'uid-owner' } }),
  useHostOrgId: () => 'org-1',
  useFirestoreDoc: () => ({ data: { role: 'owner' }, status: 'success' }),
}))
jest.mock('./entitlement-gate.component', () => ({
  EntitlementGatedCard: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
jest.mock('@aglyn/aglyn', () => ({ pluginDocsHelp: () => undefined }))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  useConfirmationContext: () => ({ confirm: mockConfirm }),
}))
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))
jest.mock('@aglyn/shared-util-http/authorized-token', () => ({ authorizedFetch: jest.fn() }))

const menuOf = (name: string) =>
  screen.getByRole('button', { name: `More actions for ${name}` })

const openMenu = async (name: string) => {
  fireEvent.click(menuOf(name))
  return screen.findByRole('menu')
}

const item = (menu: HTMLElement, name: string) =>
  within(menu).getByRole('menuitem', { name: new RegExp(name) })

beforeEach(() => jest.clearAllMocks())

describe('the Gift cards list rows', () => {
  it('gives every row one ⋮ menu and no inline action buttons', () => {
    render(<GiftCardsCard hostId="host-1" />)
    for (const { $id } of mockCards) expect(menuOf($id)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Void' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Release' })).toBeNull()
  })

  it('opens nothing on a row click: a gift card has no editor', () => {
    render(<GiftCardsCard hostId="host-1" />)
    fireEvent.click(screen.getByText('GC-LIVE'))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(mockConfirm).not.toHaveBeenCalled()
  })

  it('holds Release and Void on every row, disabled where they do not apply', async () => {
    render(<GiftCardsCard hostId="host-1" />)
    let menu = await openMenu('GC-LIVE')
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
    expect(item(menu, 'Release').getAttribute('aria-disabled')).toBe('true')
    expect(item(menu, 'Void').getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(item(menu, 'Void'))
    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Void GC-LIVE?' }),
    )
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    menu = await openMenu('GC-HELD')
    expect(item(menu, 'Release').getAttribute('aria-disabled')).not.toBe('true')
    fireEvent.click(item(menu, 'Release'))
    expect(mockConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Release GC-HELD?' }),
    )
  })

  it('disables both on a voided card', async () => {
    render(<GiftCardsCard hostId="host-1" />)
    const menu = await openMenu('GC-VOID')
    expect(item(menu, 'Release').getAttribute('aria-disabled')).toBe('true')
    expect(item(menu, 'Void').getAttribute('aria-disabled')).toBe('true')
  })
})
