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
 * Choices split into steps: each Choices element shows one step, knows the
 * picks made in the others, and never adds or loses those picks.
 */

import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import type { ModifierSelection, ProductModifierGroup } from '../model/product-modifiers'
import { ProductAddOns } from './product-add-ons'
import { ProductChoiceCards } from './product-choice-cards'

jest.mock('@aglyn/aglyn', () => ({
  ...jest.requireActual('@aglyn/aglyn'),
  useSite: () => ({ hostId: 'host-1' }),
}))

const option = (id: string, name: string, priceCents = 0) => ({ id, name, priceCents })
const size = (id: string, fit: string, names: string[]): ProductModifierGroup => ({
  id,
  name: 'Jersey size',
  min: 1,
  max: 1,
  showWhen: { groupId: 'fit', optionIds: [fit] },
  options: names.map((name) => option(`${id}-${name}`, name)),
})
const GROUPS: ProductModifierGroup[] = [
  { id: 'fit', name: 'Fit', min: 1, max: 1, options: [option('adult', 'Adult'), option('kids', 'Kids')] },
  size('jersey', 'adult', ['Medium', 'Large']),
  size('jersey-kids', 'kids', ['Small']),
  { id: 'extra', name: 'Extra', min: 0, max: 1, options: [option('patch', 'Patch', 500)] },
]
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`

/** A page with one Choices element per step, sharing the page's picks. */
function Page({ onPicks, showPrices }: { onPicks?: (picks: ModifierSelection[]) => void; showPrices?: boolean }) {
  const [picks, setPicks] = useState<ModifierSelection[]>([])
  const take = (next: ModifierSelection[]) => {
    setPicks(next)
    onPicks?.(next)
  }
  return (
    <>
      {[['fit'], ['jersey', 'jersey-kids'], ['extra']].map((ids) => (
        <ProductChoiceCards
          key={ids[0]}
          options={[]}
          variants={[]}
          selections={{}}
          onSelect={jest.fn()}
          groups={GROUPS}
          onlyGroupIds={ids}
          value={picks}
          onChange={take}
          formatCents={money}
          unpricedLabel="Price coming soon"
          steps={false}
          showPrices={showPrices}
        />
      ))}
    </>
  )
}

const card = (name: string) => screen.getByText(name)

describe('steps in their own Choices elements', () => {
  it('shows a step once the choice it goes with is picked in another element', () => {
    render(<Page />)
    expect(screen.queryByText('Medium')).toBeNull()
    fireEvent.click(card('Adult'))
    expect(screen.getAllByText('Medium')).toHaveLength(1)
    expect(screen.queryByText('Small')).toBeNull()
  })

  it('keeps one pick per step, and drops a pick its step no longer offers', () => {
    const onPicks = jest.fn()
    render(<Page onPicks={onPicks} />)
    fireEvent.click(card('Adult'))
    fireEvent.click(card('Medium'))
    fireEvent.click(card('Large'))
    expect(onPicks).toHaveBeenLastCalledWith([
      { groupId: 'fit', optionId: 'adult' },
      { groupId: 'jersey', optionId: 'jersey-Large' },
    ])
    fireEvent.click(card('Kids'))
    expect(onPicks).toHaveBeenLastCalledWith([{ groupId: 'fit', optionId: 'kids' }])
    expect(screen.getByText('Small')).toBeTruthy()
  })

  it('with prices off, drops "No extra charge" and still says what costs more', () => {
    render(<Page showPrices={false} />)
    expect(screen.queryByText('No extra charge')).toBeNull()
    expect(screen.getByText('+$5.00')).toBeTruthy()
  })

  it('shows a step on its own as a menu too', () => {
    render(
      <ProductAddOns
        groups={GROUPS}
        onlyGroupIds={['jersey', 'jersey-kids']}
        value={[{ groupId: 'fit', optionId: 'adult' }]}
        onChange={jest.fn()}
        formatCents={money}
      />,
    )
    expect(screen.getByLabelText(/Jersey size/)).toBeTruthy()
    expect(screen.queryByLabelText(/Fit/)).toBeNull()
  })
})
