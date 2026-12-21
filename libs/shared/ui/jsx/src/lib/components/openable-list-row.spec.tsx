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
 * A hand-drawn list row: a click or Enter opens the item, every action is in
 * one ⋮ menu, and a control inside the row never opens the row as well.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { OpenableListRow } from './openable-list-row.component'

describe('OpenableListRow', () => {
  const mount = (onOpen?: () => void) => {
    const onEdit = jest.fn()
    const onDelete = jest.fn()
    render(
      <OpenableListRow
        label="SUMMER10"
        onOpen={onOpen}
        items={[
          { key: 'edit', label: 'Edit', onClick: onEdit },
          { key: 'delete', label: 'Delete', destructive: true, onClick: onDelete },
        ]}
      >
        <span>{'SUMMER10'}</span>
        <input aria-label="Pick" type="checkbox" />
      </OpenableListRow>,
    )
    return { onEdit, onDelete }
  }

  it('opens on a click and on Enter', () => {
    const onOpen = jest.fn()
    mount(onOpen)
    fireEvent.click(screen.getByText('SUMMER10'))
    fireEvent.keyDown(screen.getByRole('group', { name: 'SUMMER10' }), {
      key: 'Enter',
    })
    expect(onOpen).toHaveBeenCalledTimes(2)
  })

  it('has one ⋮ menu holding every action, and it never opens the row', () => {
    const onOpen = jest.fn()
    const { onDelete } = mount(onOpen)
    expect(screen.getAllByRole('button')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'More actions for SUMMER10' }))
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(onDelete).toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('leaves a control inside the row to itself', () => {
    const onOpen = jest.fn()
    mount(onOpen)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick' }))
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('is a plain row without onOpen', () => {
    mount()
    expect(screen.queryByRole('group')).toBeNull()
    expect(screen.getByRole('button', { name: 'More actions for SUMMER10' })).toBeTruthy()
  })
})
