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
 * The picture cards' look settings (AGL-4312): grouping an option's cards by
 * the first word of their names, cards without prices, and whole pictures.
 */

import { fireEvent, render, screen, within } from '@testing-library/react'
import { firstWordFamilies, ProductChoiceCards, splitFirstWord } from './product-choice-cards'

jest.mock('@aglyn/aglyn', () => ({
  ...jest.requireActual('@aglyn/aglyn'),
  useSite: () => ({ hostId: 'host-1' }),
}))

const VALUES = ['Nova Black Out', 'Nova Night', 'Strike Sapphire', 'Strike Shadow']
const variants = VALUES.map((value, index) => ({ id: `v${index}`, options: { Design: value }, priceUsd: 250, imageUrl: `https://cdn.example/${index}.png` }))

function setup(props: Record<string, unknown> = {}, picked?: string) {
  const onSelect = jest.fn()
  render(
    <ProductChoiceCards
      options={[{ name: 'Design', values: VALUES }]}
      variants={variants}
      selections={picked ? { Design: picked } : {}}
      onSelect={onSelect}
      groups={[]}
      value={[]}
      onChange={jest.fn()}
      formatCents={(cents) => `$${(cents / 100).toFixed(2)}`}
      unpricedLabel="Price coming soon"
      steps={false}
      {...props}
    />,
  )
  return { onSelect, group: screen.getByRole('radiogroup', { name: 'Design' }) }
}

describe('splitting a name at its first word', () => {
  it('splits a family from the rest, and keeps a one-word name whole', () => {
    expect(splitFirstWord('Nova  Black Out')).toEqual({ family: 'Nova', rest: 'Black Out' })
    expect(splitFirstWord('Classic')).toEqual({ family: 'Classic', rest: 'Classic' })
    expect(firstWordFamilies(VALUES)).toEqual(['Nova', 'Strike'])
  })
})

describe('grouped cards', () => {
  it('shows a button per family and the cards of the picked one, named by the rest', () => {
    const { group, onSelect } = setup({ groupByFirstWord: true }, 'Strike Shadow')
    const families = within(group).getByRole('group', { name: 'Design families' })
    expect(within(families).getByRole('button', { name: 'Strike' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(group).getAllByRole('radio').map((card) => card.textContent)).toEqual([
      expect.stringContaining('Sapphire'),
      expect.stringContaining('Shadow'),
    ])

    fireEvent.click(within(families).getByRole('button', { name: 'Nova' }))
    const cards = within(group).getAllByRole('radio')
    expect(cards).toHaveLength(2)
    expect(cards[0].textContent).toContain('Black Out')
    expect(cards[0].textContent).not.toContain('Nova')

    // Picking still sends the whole name.
    fireEvent.click(cards[1])
    expect(onSelect).toHaveBeenCalledWith('Design', 'Nova Night')
  })

  it('without grouping, every card shows under its whole name', () => {
    const { group } = setup()
    expect(within(group).queryByRole('group')).toBeNull()
    expect(within(group).getAllByRole('radio')).toHaveLength(4)
    expect(within(group).getAllByRole('radio')[0].textContent).toContain('Nova Black Out')
  })
})

describe('prices and pictures', () => {
  it('shows a price on each card unless prices are off', () => {
    setup()
    expect(screen.getAllByText('$250.00')).toHaveLength(4)
  })

  it('hides prices when asked', () => {
    setup({ showPrices: false })
    expect(screen.queryByText('$250.00')).toBeNull()
  })

  it('shows the whole picture when asked, and fills the frame by default', () => {
    const { group } = setup({ pictureFit: 'contain' })
    const picture = group.querySelector('img') as HTMLImageElement
    expect(getComputedStyle(picture).objectFit).toBe('contain')
  })
})
