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

/*
  A Collection Entries block's own footer (AGL-4292): "Load more", which
  reveals the entries the block already holds a step at a time, and "See all",
  a link to the collection's list page that compose builds, so nobody types a
  URL. Shared by the plain block and its searching variant.
*/

import * as Aglyn from '@aglyn/aglyn'
import MuiButton from '@mui/material/Button'
import MuiStack from '@mui/material/Stack'
import { Children, type ReactNode, useContext, useState } from 'react'

export interface EntriesFooterProps {
  /** Entries shown before the first press, and how many each press adds. */
  loadMoreShown?: number
  /** Template roots per entry: children divide into groups of this size. */
  loadMoreGroup?: number
  loadMoreLabel?: string
  /** The collection's list page, stamped by compose when See all is on. */
  seeAllHref?: string
  seeAllLabel?: string
}

/**
 * The block's children cut to what Load more has revealed so far, and the
 * footer under them. Children that do not divide into whole groups are not the
 * stamped clones, so they render whole (fail open).
 */
export function useEntriesFooter(
  children: ReactNode,
  props: EntriesFooterProps,
): { visible: ReactNode; footer: ReactNode } {
  const { suppressNavigation } = useContext(Aglyn.ScreenLinkContext)
  const step = Number(props.loadMoreShown) || 0
  const group = Number(props.loadMoreGroup) || 0
  const [shown, setShown] = useState(step)
  const childArray = Children.toArray(children)
  const paging = step > 0 && group > 0 && childArray.length % group === 0
  const total = paging ? childArray.length / group : 0
  const hasMore = paging && shown < total
  const visible = hasMore ? childArray.slice(0, shown * group) : children
  const seeAll = props.seeAllHref?.trim()
  const footer =
    hasMore || seeAll ? (
      <MuiStack
        direction="row"
        spacing={2}
        useFlexGap
        sx={{ flexWrap: 'wrap', alignItems: 'center' }}
      >
        {hasMore ? (
          <MuiButton
            variant="outlined"
            onClick={() => setShown((current) => current + step)}
          >
            {props.loadMoreLabel?.trim() || 'Load more'}
          </MuiButton>
        ) : null}
        {seeAll ? (
          <MuiButton
            variant="text"
            {...(suppressNavigation ? {} : { href: seeAll })}
          >
            {props.seeAllLabel?.trim() || 'See all'}
          </MuiButton>
        ) : null}
      </MuiStack>
    ) : null
  return { visible, footer }
}
