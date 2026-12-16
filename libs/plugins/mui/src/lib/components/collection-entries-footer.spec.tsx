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
 * @jest-environment jsdom
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { CollectionEntries } from './collection-entries'

const cards = (count: number) =>
  Array.from({ length: count }, (_, index) => (
    <article key={index}>{`Round ${index + 1}`}</article>
  ))

describe('the Collection Entries footer (AGL-4292)', () => {
  it('shows the first step, and the next step on each press of Load more', () => {
    render(
      <CollectionEntries loadMoreShown={4} loadMoreGroup={1}>
        {cards(10)}
      </CollectionEntries>,
    )
    expect(screen.getAllByRole('article')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(screen.getAllByRole('article')).toHaveLength(8)
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(screen.getAllByRole('article')).toHaveLength(10)
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('reveals whole entries when each has several parts', () => {
    render(
      <CollectionEntries loadMoreShown={2} loadMoreGroup={2} loadMoreLabel="More races">
        {cards(10)}
      </CollectionEntries>,
    )
    // Two entries of two parts each.
    expect(screen.getAllByRole('article')).toHaveLength(4)
    expect(screen.getByRole('button', { name: 'More races' })).toBeTruthy()
  })

  it('links See all to the list page compose stamped', () => {
    render(
      <CollectionEntries seeAllHref="/races" seeAllLabel="All races">
        {cards(3)}
      </CollectionEntries>,
    )
    expect(screen.getByRole('link', { name: 'All races' }).getAttribute('href')).toBe(
      '/races',
    )
    expect(screen.getAllByRole('article')).toHaveLength(3)
  })

  it('adds nothing to a block with neither', () => {
    render(<CollectionEntries>{cards(3)}</CollectionEntries>)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
