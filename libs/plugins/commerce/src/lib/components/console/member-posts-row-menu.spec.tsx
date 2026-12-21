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
 * The member update rows (2026-12-01): Delete sits in one ⋮ menu per row
 * instead of an inline button. A post has no editor, so the row opens nothing.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'

const postDocs = [
  { $id: 'p-1', title: 'Race week', createdAtMs: 1_700_000_000_000 },
  { $id: 'p-2', title: 'New gear', createdAtMs: 1_700_100_000_000 },
]

const mockDeleteDoc = jest.fn().mockResolvedValue(undefined)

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
jest.mock('@aglyn/shared-util-http/authorized-token', () => ({
  authorizedFetch: jest.fn(),
}))
jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useUser: () => ({ data: { uid: 'uid-owner' } }),
  useFirestoreCollection: () => ({ data: [] }),
  usePagedCollection: () => ({
    rows: postDocs,
    hasMore: false,
    page: 0,
    setPage: jest.fn(),
    pageSize: 25,
    setPageSize: jest.fn(),
  }),
}))
jest.mock('firebase/firestore', () => ({
  collection: () => ({}),
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  deleteDoc: (...args: unknown[]) => mockDeleteDoc(...args),
  limit: () => ({}),
  orderBy: () => ({}),
  query: () => ({}),
}))

import MemberPostsCard from './member-posts-card.component'

describe('the member update rows', () => {
  it('gives every row one ⋮ menu and no inline Delete', () => {
    render(<MemberPostsCard hostId="host-1" />)
    expect(screen.getAllByRole('button', { name: /^More actions for / })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    // No editor, so the row is not an openable row.
    expect(screen.queryByRole('group', { name: 'Race week' })).toBeNull()
  })

  it('deletes the post from the menu', async () => {
    render(<MemberPostsCard hostId="host-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'More actions for New gear' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Delete',
    ])
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Delete/ }))
    await waitFor(() =>
      expect(mockDeleteDoc).toHaveBeenCalledWith('hosts/host-1/memberPosts/p-2'),
    )
  })
})
