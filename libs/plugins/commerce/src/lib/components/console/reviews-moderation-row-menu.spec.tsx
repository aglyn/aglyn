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
 * The review moderation rows (2026-12-01): every action sits in one ⋮ menu
 * per review, the same three on every row, instead of a line of buttons that
 * changed with the review's status.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'

const reviewDocs = [
  { $id: 'r-1', authorName: 'Pat', rating: 5, body: 'Great', status: 'pending', verified: false },
  { $id: 'r-2', authorName: 'Sam', rating: 4, body: 'Good', status: 'approved', verified: true, reply: 'Thanks' },
  { $id: 'r-3', authorName: 'Lee', rating: 1, body: 'Spam', status: 'hidden', moderationReason: 'spam' },
]

const mockWrite = jest.fn().mockResolvedValue(undefined)

jest.mock('./entitlement-gate.component', () => ({
  EntitlementGatedCard: ({ children }: { children: ReactNode }) => <>{children}</>,
}))
jest.mock('@aglyn/aglyn', () => ({ pluginDocsHelp: () => undefined }))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))
jest.mock('@aglyn/tenant-feature-instance/hooks/helpers/site-wide-change', () => ({
  writeSiteWideChange: (...args: unknown[]) => mockWrite(...args),
}))
jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useUser: () => ({ data: { uid: 'uid-owner' } }),
  usePagedCollection: () => ({
    rows: reviewDocs,
    hasMore: false,
    page: 0,
    setPage: jest.fn(),
    pageSize: 25,
    setPageSize: jest.fn(),
  }),
}))
jest.mock('firebase/firestore', () => ({
  collection: () => ({}),
  doc: () => ({}),
  limit: () => ({}),
  orderBy: () => ({}),
  query: () => ({}),
  where: () => ({}),
}))

import ReviewsModerationCard from './reviews-moderation-card.component'

const openMenu = async (author: string) => {
  fireEvent.click(screen.getByRole('button', { name: `More actions for Review by ${author}` }))
  return screen.findByRole('menu')
}

const itemsIn = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent)

beforeEach(() => jest.clearAllMocks())

describe('the review moderation rows', () => {
  it('gives every review one ⋮ menu and no inline action buttons', () => {
    render(<ReviewsModerationCard hostId="host-1" />)
    expect(screen.getAllByRole('button', { name: /^More actions for Review by / })).toHaveLength(3)
    for (const name of ['Approve', 'Reply', 'Edit reply', 'Reject…', 'Hide…']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
  })

  it('holds the same three actions on every row, worded for the status', async () => {
    render(<ReviewsModerationCard hostId="host-1" />)
    expect(itemsIn(await openMenu('Pat'))).toEqual(['Approve', 'Reply', 'Reject…'])
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(itemsIn(await openMenu('Sam'))).toEqual(['Approve', 'Edit reply', 'Hide…'])
  })

  it('disables Approve on a published review and Hide on a hidden one', async () => {
    render(<ReviewsModerationCard hostId="host-1" />)
    let menu = await openMenu('Sam')
    expect(within(menu).getByRole('menuitem', { name: /Approve/ }).getAttribute('aria-disabled')).toBe('true')
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    menu = await openMenu('Lee')
    expect(within(menu).getByRole('menuitem', { name: /Hide/ }).getAttribute('aria-disabled')).toBe('true')
  })

  it('approves from the menu', async () => {
    render(<ReviewsModerationCard hostId="host-1" />)
    fireEvent.click(within(await openMenu('Pat')).getByRole('menuitem', { name: /Approve/ }))
    await waitFor(() => expect(mockWrite).toHaveBeenCalledTimes(1))
  })

  it('opens the reason picker from Reject… and the reply box from Reply', async () => {
    render(<ReviewsModerationCard hostId="host-1" />)
    fireEvent.click(within(await openMenu('Pat')).getByRole('menuitem', { name: /Reject/ }))
    expect(await screen.findByRole('button', { name: 'Reject' })).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    fireEvent.click(within(await openMenu('Sam')).getByRole('menuitem', { name: /Edit reply/ }))
    expect(((await screen.findByPlaceholderText('Public seller reply')) as HTMLInputElement).value).toBe('Thanks')
  })
})
