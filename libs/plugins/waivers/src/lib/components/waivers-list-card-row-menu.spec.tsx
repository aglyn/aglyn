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
 * The Waivers list's rows (2026-12-01): a row opens the waiver's editor, a
 * modified or middle click opens the editor in a new tab, and every action
 * sits in ONE ⋮ menu that is the same on every row.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import type { WaiverTemplate } from '../model/waiver'
import { WaiversListCard, type WaiversListCardProps } from './waivers-list-card.component'

jest.mock('next/navigation', () => ({
  usePathname: () => '/acme/hosts/track/waivers',
  useRouter: () => ({ push: jest.fn() }),
}))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  ...jest.requireActual('@aglyn/shared-ui-jsx'),
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MdiIcon: () => null,
}))
jest.mock('./share-waiver-dialog.component', () => ({
  ShareWaiverDialog: ({ waiver }: { waiver: WaiverTemplate | null }) =>
    waiver ? <div role="dialog">{`Share ${waiver.title}`}</div> : null,
}))

const waiver = (id: string, title: string, extra: Partial<WaiverTemplate> = {}): WaiverTemplate => ({
  id,
  orgId: 'org-1',
  hostId: 'track',
  title,
  body: '',
  checkboxes: [],
  allowMinors: false,
  validity: { kind: 'visit' },
  status: 'published',
  version: 1,
  createdAtMs: 1,
  updatedAtMs: 1,
  ...extra,
})

const WAIVERS = [waiver('w-ride', 'Ride release'), waiver('w-draft', 'Pit waiver', { status: 'draft' })]

const BASE = '/acme/hosts/track/waivers'

const show = (extra: Partial<WaiversListCardProps> = {}) => {
  const props: WaiversListCardProps = {
    hostId: 'track',
    waivers: WAIVERS,
    error: null,
    canManage: true,
    canCollect: true,
    onOpen: jest.fn(),
    onSignAtWindow: jest.fn(),
    editorHref: (id) => `${BASE}/templates/${id}`,
    signHref: (id) => `${BASE}/sign/${id}`,
    ...extra,
  }
  render(<WaiversListCard {...props} />)
  return props
}

const menuOf = (title: string) => screen.getByRole('button', { name: `More actions for ${title}` })

const openMenu = (title: string) => {
  fireEvent.click(menuOf(title))
  return screen.getByRole('menu')
}

describe('the Waivers list rows', () => {
  it('gives every row one ⋮ menu and no inline action buttons', () => {
    show()
    for (const { title } of WAIVERS) expect(menuOf(title)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sign at window' })).toBeNull()
  })

  it('holds Edit, Share and Sign at window, with links to their pages', () => {
    show()
    const menu = openMenu('Ride release')
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Edit',
      'Share',
      'Sign at window',
    ])
    expect(within(menu).getByRole('menuitem', { name: 'Edit' }).getAttribute('href')).toBe(
      `${BASE}/templates/w-ride`,
    )
    expect(within(menu).getByRole('menuitem', { name: 'Sign at window' }).getAttribute('href')).toBe(
      `${BASE}/sign/w-ride`,
    )
  })

  it('says why a draft cannot take signatures', async () => {
    show()
    const sign = within(openMenu('Pit waiver')).getByRole('menuitem', { name: /Sign at window/ })
    await waitFor(() => expect(sign.getAttribute('aria-disabled')).toBe('true'))
    expect(sign.getAttribute('href')).toBeNull()
  })

  it('opens Share from the menu', () => {
    show()
    fireEvent.click(within(openMenu('Ride release')).getByRole('menuitem', { name: 'Share' }))
    expect(screen.getByText('Share Ride release')).toBeTruthy()
  })

  it('opens the waiver’s editor from a click on its row, and not from its menu', () => {
    const props = show()
    fireEvent.click(menuOf('Pit waiver'))
    expect(props.onOpen).not.toHaveBeenCalled()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.click(screen.getByText('Ride release'))
    expect(props.onOpen).toHaveBeenCalledWith('w-ride')
  })

  it('opens the editor in a new tab on a cmd-click', () => {
    const open = jest.spyOn(window, 'open').mockImplementation(() => null)
    const props = show()
    fireEvent.click(screen.getByText('Pit waiver'), { metaKey: true })
    expect(open).toHaveBeenLastCalledWith(`${BASE}/templates/w-draft`, '_blank', 'noopener')
    expect(props.onOpen).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it('falls back to the handlers where the page has no addresses', () => {
    const props = show({ editorHref: undefined, signHref: undefined })
    fireEvent.click(within(openMenu('Ride release')).getByRole('menuitem', { name: 'Sign at window' }))
    expect(props.onSignAtWindow).toHaveBeenCalledWith('w-ride')
  })
})
