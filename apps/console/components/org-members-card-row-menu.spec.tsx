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
 * The workspace's member rows and pending invites (2026-12-01).
 *
 * A member row opens the member's page, and every action sits in one ⋮ menu
 * at the row's end. A pending invite has no page, so its row opens nothing,
 * and its Resend and Revoke sit in its ⋮ menu.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'

const mockPush = jest.fn()
jest.mock('next/navigation', () => ({
  ...jest.requireActual('next/navigation'),
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/',
}))

const MEMBERS = [
  { $id: 'uid-owner', email: 'owner@example.test', role: 'owner', allHosts: true },
  { $id: 'uid-ed', email: 'ed@example.test', role: 'editor', allHosts: false, hostAccess: { h1: 'editor' } },
]
const INVITES = [{ $id: 'inv-1', email: 'new@example.test', role: 'viewer' }]
const mockFetch = jest.fn(async (_user: unknown, path: string, init?: { method?: string }) => {
  const body = path.startsWith('/api/orgs/members') && (init?.method ?? 'GET') === 'GET'
    ? { members: MEMBERS }
    : path.startsWith('/api/orgs/invites') && init?.method === 'GET'
      ? { invites: INVITES }
      : path.startsWith('/api/orgs/roles')
        ? { roles: [] }
        : { ok: true }
  return { ok: true, status: 200, json: async () => body }
})
jest.mock('@aglyn/shared-util-http/authorized-token', () => ({
  authorizedFetch: (...args: [unknown, string, { method?: string }]) => mockFetch(...args),
}))
jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useUser: () => ({ data: { uid: 'uid-owner', getIdToken: async () => 'tok' } }),
}))
jest.mock('../hooks/use-org-scope', () => ({
  __esModule: true,
  useOrgSlug: () => 'acme',
  useOrgScope: () => ({ currentOrg: { $id: 'org-1', orgName: 'Acme', role: 'owner' } }),
}))
jest.mock('../hooks/use-current-org', () => ({
  __esModule: true,
  default: () => ({ org: { $id: 'org-1', plan: 'pro' }, orgId: 'org-1', ready: true }),
}))
jest.mock('../hooks/use-branding', () => ({
  __esModule: true,
  default: () => ({ branding: { productName: 'Aglyn' } }),
}))
jest.mock('../hooks/use-is-staff', () => ({ __esModule: true, default: () => false }))
jest.mock('../hooks/use-org-hosts', () => ({ useOrgHosts: () => ({ hosts: [] }) }))
jest.mock('../hooks/use-org-permissions', () => ({
  __esModule: true,
  default: () => ({ loaded: true, can: () => true }),
}))
jest.mock('./plugin-list-columns.component', () => ({
  usePluginListColumns: () => ({ columns: [] }),
}))
jest.mock('./member-avatar.component', () => ({ __esModule: true, default: () => null }))
const mockEditor = jest.fn()
jest.mock('./member-permissions-editor.component', () => ({
  __esModule: true,
  default: (props: { member: unknown }) => {
    mockEditor(props)
    return null
  },
}))
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  AppLink: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MdiIcon: () => null,
  useConfirmationContext: () => ({ confirm: jest.fn().mockResolvedValue(undefined) }),
}))

import OrgMembersCard from './org-members-card.component'

jest.setTimeout(30_000)

beforeEach(() => {
  mockPush.mockClear()
  mockFetch.mockClear()
  mockEditor.mockClear()
})

const mount = async () => {
  render(<OrgMembersCard />)
  await screen.findByText('new@example.test')
}

const menuOf = (label: string) => {
  fireEvent.click(screen.getByRole('button', { name: `More actions for ${label}` }))
  return screen.getByRole('menu')
}
const labelsIn = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent)

describe('the workspace member rows', () => {
  it('give every member and invite one ⋮ menu and no inline action buttons', async () => {
    await mount()
    expect(screen.getAllByRole('button', { name: /^More actions for / })).toHaveLength(3)
    for (const name of ['Remove', 'Resend', 'Revoke']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
  })

  it('open the member’s page on a row click', async () => {
    await mount()
    const grid = screen.getByRole('grid', { name: 'Organization members' })
    const row = within(grid)
      .getAllByRole('row')
      .find((candidate) => candidate.getAttribute('data-id') === 'uid-ed') as HTMLElement
    const cell = row.querySelector('[data-field="member"]') as HTMLElement
    fireEvent.click(cell)
    expect(mockPush).toHaveBeenCalledWith(expect.stringContaining('uid-ed'))
  })

  it('hold Open, Site access, Permissions and Remove, Remove last', async () => {
    await mount()
    const menu = menuOf('ed@example.test')
    expect(labelsIn(menu)).toEqual(['Open', 'Site access', 'Permissions', 'Remove'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Permissions' }))
    await waitFor(() =>
      expect(mockEditor).toHaveBeenLastCalledWith(
        expect.objectContaining({ member: expect.objectContaining({ $id: 'uid-ed' }) }),
      ),
    )
  })

  it('keep Remove on the owner’s row, off', async () => {
    await mount()
    const menu = menuOf('owner@example.test')
    const remove = within(menu).getByRole('menuitem', { name: 'Remove' })
    expect(remove.getAttribute('aria-disabled')).toBe('true')
  })
})

describe('a pending invite row', () => {
  it('holds Resend and Revoke, and Revoke asks the route', async () => {
    await mount()
    const menu = menuOf('new@example.test')
    expect(labelsIn(menu)).toEqual(['Resend', 'Revoke'])
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Revoke' }))
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(
        expect.anything(),
        '/api/orgs/invites',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ orgId: 'org-1', action: 'revoke', inviteId: 'inv-1' }),
        }),
      ),
    )
  })
})
