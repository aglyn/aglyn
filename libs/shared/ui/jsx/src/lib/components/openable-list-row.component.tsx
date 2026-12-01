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
'use client'

import { Stack, type StackProps } from '@mui/material'
import {
  useCallback,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { ListRowActions } from './list-table.component'
import type { RowActionsMenuItem } from './row-actions-menu.component'

/**
 * The selector for a control inside a row. A press on one of these does its own
 * thing and never opens the row as well.
 */
const ROW_CONTROL =
  'button, a, input, select, textarea, label, [role="button"], [role="menu"], [role="menuitem"], [role="checkbox"], [role="switch"]'

export interface OpenableListRowProps
  extends Omit<StackProps, 'onClick' | 'onKeyDown' | 'children'> {
  /** The row's name: the ⋮ button reads "More actions for <label>". */
  label: string
  /**
   * Row click → the item's editor or detail view. Without it, the row is
   * plain and only the ⋮ menu acts.
   */
  onOpen?: () => void
  /** The ⋮ menu: every action on the row, the same set on every row. */
  items: RowActionsMenuItem[]
  children: ReactNode
}

/**
 * A row of a hand-drawn console list (Zach, 2026-12-01: "convert the other
 * tables to the ⋮ menu too").
 *
 * The lists built from a `Stack` per row and not a `ListTable` used to put
 * every action on the row as its own button, so a row was as long as its
 * actions. Each row now behaves like a `ListTable` row:
 * - A click, Enter or Space opens the item.
 * - Every action sits in one ⋮ menu at the end of the row.
 * - A press on a control inside the row never opens the row as well.
 */
export function OpenableListRow(props: OpenableListRowProps) {
  const { label, onOpen, items, children, sx, ...rest } = props

  const handleClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      if (!onOpen) return
      const target = event.target as HTMLElement
      const control = target.closest?.(ROW_CONTROL)
      if (control && control !== event.currentTarget) return
      onOpen()
    },
    [onOpen],
  )

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (!onOpen || event.target !== event.currentTarget) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onOpen()
      }
    },
    [onOpen],
  )

  return (
    <Stack
      direction="row"
      spacing={1}
      {...rest}
      {...(onOpen
        ? {
            // A group, not a button: the row holds the ⋮ button, and a
            // button inside a button is not allowed. Enter opens it, as a
            // ListTable row does.
            role: 'group',
            tabIndex: 0,
            'aria-label': label,
            onClick: handleClick,
            onKeyDown: handleKeyDown,
          }
        : {})}
      sx={[
        {
          alignItems: 'center',
          minWidth: 0,
          borderRadius: 1,
          px: 0.5,
          mx: -0.5,
        },
        onOpen
          ? {
              cursor: 'pointer',
              '&:hover': { bgcolor: 'action.hover' },
              '&:focus-visible': {
                outline: '2px solid',
                outlineColor: 'primary.main',
                outlineOffset: 1,
              },
            }
          : {},
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {children}
      <ListRowActions label={label} items={items} />
    </Stack>
  )
}

OpenableListRow.displayName = 'OpenableListRow'

export default OpenableListRow
