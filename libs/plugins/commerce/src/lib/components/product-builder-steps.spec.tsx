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
 * The product builder's steps (made to work and feel like a canopy
 * configurator, for any product): numbered steps with a row that jumps to
 * each, a line under each heading, a tag on a card, a group shown only with
 * a choice, the main picture following a pick, a sticky bar with the total
 * and every pick, a typed or stepped quantity, and a link that keeps the
 * build. The rules each of those rest on are tested on their own first.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import ProductDetail, { builderFromSearch, builderPreviewImage, builderSearch } from './product-detail'
import { builderPicksLabel, builderSummaryLines } from './product-builder-summary'
import {
  modifierGroupShown,
  modifierGroupsProblem,
  resolveLineModifiers,
  resolveWebsiteLineModifiers,
  shownModifierGroups,
  soldLineModifiers,
  withoutHiddenPicks,
  type ProductModifierGroup,
} from '../model/product-modifiers'
import { modifierCardsProblem, PRODUCT_CHOICE_BADGE_MAX, PRODUCT_GROUP_NOTE_MAX } from '../model/product-card-rules'
import {
  withConditionsKept,
  withGroupCopied,
  withGroupDisplay,
  withGroupMoved,
  withShowWhen,
} from './console/product-add-ons-fields.component'

const mockSite: { hostId: string; pageData?: unknown } = { hostId: 'host-1' }

jest.mock('./sticky-ancestors', () => {
  const actual = jest.requireActual('./sticky-ancestors')
  return { ...actual, watchStickyTopOffset: jest.fn(actual.watchStickyTopOffset) }
})

jest.mock('@aglyn/aglyn', () => ({
  ...jest.requireActual('@aglyn/aglyn'),
  useSite: () => mockSite,
}))

/** A generic built product: a wall, a print that only goes with a wall, and a frame. */
const GROUPS: ProductModifierGroup[] = [
  {
    id: 'walls',
    name: 'Walls',
    min: 0,
    max: 1,
    online: true,
    previewOnPick: true,
    note: 'Pick the wall that shows off your brand',
    options: [
      { id: 'none', name: 'No wall', priceCents: 0 },
      { id: 'back', name: 'Back wall', priceCents: 9000, imageUrl: 'https://cdn.example/back.jpg', badge: 'Most popular' },
      { id: 'three', name: 'Three walls', priceCents: 24000, imageUrl: 'https://cdn.example/three.jpg' },
    ],
  },
  {
    id: 'print',
    name: 'Wall print',
    min: 1,
    max: 1,
    online: true,
    showWhen: { groupId: 'walls', optionIds: ['back', 'three'] },
    options: [
      { id: 'one', name: 'One side', priceCents: 5000 },
      { id: 'both', name: 'Both sides', priceCents: 8000 },
    ],
  },
  {
    id: 'frame',
    name: 'Frame',
    min: 1,
    max: 1,
    online: true,
    options: [
      { id: 'steel', name: 'Steel', priceCents: 0 },
      { id: 'alu', name: 'Aluminum', priceCents: 20000, badge: '10-year warranty' },
    ],
  },
]

const PRODUCT = {
  id: 'tent',
  name: 'Tent',
  slug: 'tent',
  type: 'physical',
  mediaUrls: ['https://cdn.example/tent.jpg'],
  options: [{ name: 'Size', values: ['10x10', '10x20'] }],
  variants: [
    { id: 'small', options: { Size: '10x10' }, priceUsd: 500, soldOut: false },
    { id: 'large', options: { Size: '10x20' }, priceUsd: 800, soldOut: false },
  ],
  modifierGroups: GROUPS,
}

const pick = (groupId: string, optionId: string) => ({ groupId, optionId })

describe('only show when', () => {
  it('offers a group only once a choice it waits for is picked, through a chain', () => {
    expect(shownModifierGroups(GROUPS, []).map((group) => group.id)).toEqual(['walls', 'frame'])
    expect(shownModifierGroups(GROUPS, [pick('walls', 'none')]).map((group) => group.id)).toEqual(['walls', 'frame'])
    expect(shownModifierGroups(GROUPS, [pick('walls', 'back')]).map((group) => group.id)).toEqual([
      'walls',
      'print',
      'frame',
    ])
    const lining: ProductModifierGroup = {
      id: 'lining',
      name: 'Lining',
      min: 0,
      max: 1,
      showWhen: { groupId: 'print', optionIds: ['both'] },
      options: [{ id: 'yes', name: 'Lined', priceCents: 0 }],
    }
    const chain = [...GROUPS, lining]
    // A stale print pick does not show the lining once the wall is gone.
    expect(modifierGroupShown(lining, chain, [pick('print', 'both')])).toBe(false)
    expect(modifierGroupShown(lining, chain, [pick('walls', 'back'), pick('print', 'both')])).toBe(true)
  })

  it('takes the print with the wall when the wall is taken back', () => {
    expect(withoutHiddenPicks(GROUPS, [pick('walls', 'none'), pick('print', 'one'), pick('frame', 'alu')])).toEqual([
      pick('walls', 'none'),
      pick('frame', 'alu'),
    ])
  })

  it('saves only a condition on an earlier group of choices, naming its own choices', () => {
    expect(modifierGroupsProblem(GROUPS)).toBeNull()
    const [walls, print, frame] = GROUPS
    expect(modifierGroupsProblem([print, walls, frame])).toBe('“Wall print” can only depend on a group of choices above it')
    expect(modifierGroupsProblem([walls, { ...print, showWhen: { groupId: 'walls', optionIds: [] } }, frame])).toBe(
      'Choose which “Walls” choices show “Wall print”',
    )
    expect(
      modifierGroupsProblem([walls, { ...print, showWhen: { groupId: 'walls', optionIds: ['gone'] } }, frame]),
    ).toBe('Choose which “Walls” choices show “Wall print”')
    const writeIn: ProductModifierGroup = {
      id: 'name',
      name: 'Name',
      kind: 'text',
      min: 0,
      max: 1,
      options: [{ id: 'n', name: 'Name', priceCents: 0 }],
    }
    expect(
      modifierGroupsProblem([writeIn, { ...print, showWhen: { groupId: 'name', optionIds: ['n'] } }]),
    ).toBe('“Wall print” can only depend on a group of choices above it')
  })

  it('asks a shown group’s minimum, skips a hidden one’s, and refuses a pick in a hidden group', () => {
    const product = { name: 'Tent', modifierGroups: GROUPS }
    expect(resolveLineModifiers(product, [pick('frame', 'steel')])).toMatchObject({ ok: true, extraCents: 0 })
    expect(resolveLineModifiers(product, [pick('walls', 'back'), pick('frame', 'steel')])).toMatchObject({
      ok: false,
      error: 'Choose wall print for Tent.',
    })
    expect(
      resolveLineModifiers(product, [pick('walls', 'back'), pick('print', 'both'), pick('frame', 'alu')]),
    ).toMatchObject({ ok: true, extraCents: 9000 + 8000 + 20000 })
    expect(resolveWebsiteLineModifiers(product, [pick('print', 'one'), pick('frame', 'steel')])).toMatchObject({
      ok: false,
      error: 'Wall print on Tent goes with Back wall or Three walls.',
    })
    // A paid line's record leaves out a pick whose group was not offered.
    expect(soldLineModifiers(product, [pick('print', 'one'), pick('frame', 'steel')]).map((sold) => sold.optionId)).toEqual([
      'steel',
    ])
  })

  it('never shows on the website a group waiting on a register-only one', () => {
    const groups = [{ ...GROUPS[0], online: false }, GROUPS[1], GROUPS[2]]
    expect(
      resolveWebsiteLineModifiers({ name: 'Tent', modifierGroups: groups }, [pick('frame', 'steel')]),
    ).toMatchObject({ ok: true })
    expect(
      resolveWebsiteLineModifiers({ name: 'Tent', modifierGroups: groups }, [pick('print', 'one'), pick('frame', 'steel')]),
    ).toMatchObject({ ok: false, error: 'A choice on Tent is no longer offered. Remove it and add it again.' })
  })
})

describe('the builder’s display fields at save', () => {
  it('holds a tag and the line under a heading to their lengths', () => {
    expect(modifierCardsProblem(GROUPS)).toBeNull()
    const long = [{ ...GROUPS[2], options: [{ ...GROUPS[2].options[0], badge: 'x'.repeat(PRODUCT_CHOICE_BADGE_MAX + 1) }] }]
    expect(modifierCardsProblem(long)).toBe(`Keep the tag on “Steel” to ${PRODUCT_CHOICE_BADGE_MAX} characters`)
    expect(modifierCardsProblem([{ ...GROUPS[0], note: 'x'.repeat(PRODUCT_GROUP_NOTE_MAX + 1) }])).toBe(
      `Keep the line under “Walls” to ${PRODUCT_GROUP_NOTE_MAX} characters`,
    )
    expect(modifierCardsProblem([{ ...GROUPS[0], previewOnPick: 'yes' as never }])).toBe(
      'Showing “Walls” as the main picture is on or off',
    )
  })
})

describe('the console’s group tools', () => {
  it('moves a group, never past the group it waits for', () => {
    expect(withGroupMoved(GROUPS, 2, -1).map((group) => group.id)).toEqual(['walls', 'frame', 'print'])
    expect(withGroupMoved(GROUPS, 1, -1).map((group) => group.id)).toEqual(['walls', 'print', 'frame'])
    expect(withGroupMoved(GROUPS, 0, 1).map((group) => group.id)).toEqual(['walls', 'print', 'frame'])
    expect(withGroupMoved(GROUPS, 0, -1)).toEqual(GROUPS)
  })

  it('copies a group right after it with new ids, for a per-side choice', () => {
    const copied = withGroupCopied(GROUPS, 0)
    expect(copied).toHaveLength(4)
    expect(copied[1].name).toBe('Walls (copy)')
    expect(copied[1].id).not.toBe('walls')
    expect(copied[1].options.map((option) => option.name)).toEqual(['No wall', 'Back wall', 'Three walls'])
    expect(copied[1].options.some((option) => GROUPS[0].options.some((original) => original.id === option.id))).toBe(false)
  })

  it('sets and clears a condition, and drops one that no longer holds', () => {
    expect(withShowWhen(GROUPS[2], 'walls', ['back']).showWhen).toEqual({ groupId: 'walls', optionIds: ['back'] })
    expect('showWhen' in withShowWhen(GROUPS[1], '', [])).toBe(false)
    // The wall group removed: the print is offered always again.
    expect('showWhen' in withConditionsKept([GROUPS[1], GROUPS[2]])[0]).toBe(false)
    // A choice it waited for removed: only the others are kept.
    const fewer = [{ ...GROUPS[0], options: GROUPS[0].options.filter((option) => option.id !== 'three') }, GROUPS[1]]
    expect(withConditionsKept(fewer)[1].showWhen).toEqual({ groupId: 'walls', optionIds: ['back'] })
  })

  it('sets the line under a heading and the picture switch, dropping cleared ones', () => {
    const plain = withGroupDisplay(GROUPS[0], { note: '  ', previewOnPick: false })
    expect('note' in plain || 'previewOnPick' in plain).toBe(false)
    expect(withGroupDisplay(GROUPS[2], { note: ' Pick a frame ', previewOnPick: true })).toMatchObject({
      note: 'Pick a frame',
      previewOnPick: true,
    })
  })
})

describe('the builder’s page helpers', () => {
  it('shows the last picked picture of a group set to show it', () => {
    expect(builderPreviewImage(GROUPS, [])).toBe('')
    expect(builderPreviewImage(GROUPS, [pick('walls', 'three')])).toBe('https://cdn.example/three.jpg')
    expect(builderPreviewImage(GROUPS, [pick('walls', 'none')])).toBe('')
  })

  it('puts the build in the address and reads back only what the product offers', () => {
    const search = builderSearch('?utm_source=x', { Size: '10x20' }, [pick('walls', 'back'), pick('print', 'both')], GROUPS)
    expect(search).toBe('?utm_source=x&o.Size=10x20&a.walls=back&a.print=both')
    expect(builderFromSearch(search, PRODUCT)).toEqual({
      selections: { Size: '10x20' },
      picks: [pick('walls', 'back'), pick('print', 'both')],
    })
    // An unknown size, an unknown choice, too many, and a print without a wall are left out.
    expect(builderFromSearch('?o.Size=99&a.walls=back.three&a.frame=gone&a.print=one', PRODUCT)).toEqual({
      selections: {},
      picks: [pick('walls', 'back'), pick('print', 'one')],
    })
    expect(builderFromSearch('?a.print=one', PRODUCT).picks).toEqual([])
  })

  it('counts the picks on the bar’s toggle', () => {
    expect(builderPicksLabel(0)).toBe('More')
    expect(builderPicksLabel(1)).toBe('1 pick')
    expect(builderPicksLabel(3)).toBe('3 picks')
  })

  it('lists every pick in step order for the summary', () => {
    expect(
      builderSummaryLines({
        options: { Size: '10x20' },
        optionOrder: ['Size'],
        groups: GROUPS,
        picks: [pick('frame', 'alu'), pick('walls', 'back'), pick('print', 'one')],
      }),
    ).toEqual([
      { label: 'Size', value: '10x20' },
      { label: 'Walls', value: 'Back wall' },
      { label: 'Wall print', value: 'One side' },
      { label: 'Frame', value: 'Aluminum' },
    ])
  })
})

describe('a product page built in steps', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
    mockSite.hostId = 'host-1'
    mockSite.pageData = { commerce: { product: PRODUCT } }
    ;(global as any).fetch = jest.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }))
  })

  const radio = (name: RegExp) => screen.getByRole('radio', { name }) as HTMLElement
  const steps = () => within(screen.getByRole('navigation', { name: 'Steps' }))

  it('numbers the steps, jumps to each, and ticks the answered ones', async () => {
    render(<ProductDetail choiceStyle="cards" />)
    await waitFor(() => radio(/10x10/))
    const row = steps()
    expect(row.getByRole('button', { name: 'Step 1: Size, chosen' })).toBeTruthy()
    expect(row.getByRole('button', { name: 'Step 2: Walls, optional' })).toBeTruthy()
    expect(row.getByRole('button', { name: 'Step 3: Frame, to choose' })).toBeTruthy()
    const scrolled = jest.fn()
    const frame = screen.getByRole('heading', { name: 'Frame' }).closest('section') as HTMLElement
    frame.scrollIntoView = scrolled
    fireEvent.click(row.getByRole('button', { name: 'Step 3: Frame, to choose' }))
    expect(scrolled).toHaveBeenCalled()
    fireEvent.click(radio(/Steel/))
    expect(steps().getByRole('button', { name: 'Step 3: Frame, chosen' })).toBeTruthy()
    // The line under the heading, and the tags on the cards.
    expect(screen.getByText('Pick the wall that shows off your brand')).toBeTruthy()
    expect(within(radio(/Back wall/)).getByText('Most popular')).toBeTruthy()
    expect(within(radio(/Aluminum/)).getByText('10-year warranty')).toBeTruthy()
  })

  it('shows the wall print only with a wall, swaps the picture, and drops the print with the wall', async () => {
    render(<ProductDetail choiceStyle="cards" />)
    await waitFor(() => radio(/10x10/))
    const hero = () => screen.getByRole('img', { name: 'Tent' }) as HTMLImageElement
    expect(screen.queryByRole('heading', { name: 'Wall print' })).toBeNull()
    expect(hero().src).toContain('tent.jpg')
    fireEvent.click(radio(/Three walls/))
    expect(screen.getByRole('heading', { name: 'Wall print' })).toBeTruthy()
    expect(hero().src).toContain('three.jpg')
    fireEvent.click(radio(/Both sides/))
    fireEvent.click(radio(/No wall/))
    expect(screen.queryByRole('heading', { name: 'Wall print' })).toBeNull()
    expect(hero().src).toContain('tent.jpg')
    fireEvent.click(radio(/Back wall/))
    // Back again: the print starts unpicked.
    expect(radio(/Both sides/).getAttribute('aria-checked')).toBe('false')
  })

  it('keeps the total and every pick in the bar, with a stepped or typed quantity', async () => {
    render(<ProductDetail choiceStyle="cards" />)
    await waitFor(() => radio(/10x10/))
    const bar = await screen.findByRole('region', { name: 'Your build' })
    expect(within(bar).getByText('Total: $500.00')).toBeTruthy()
    expect((within(bar).getByRole('button', { name: 'Add to cart' }) as HTMLButtonElement).disabled).toBe(true)
    expect(within(bar).getByText('Choose frame for Tent.')).toBeTruthy()
    fireEvent.click(radio(/Back wall/))
    fireEvent.click(radio(/One side/))
    fireEvent.click(radio(/Aluminum/))
    expect(within(bar).getByText('Total: $840.00')).toBeTruthy()
    fireEvent.click(within(bar).getByRole('button', { name: 'One more' }))
    expect(within(bar).getByText('Total for 2: $1,680.00')).toBeTruthy()
    fireEvent.change(within(bar).getByLabelText('Qty'), { target: { value: '10' } })
    expect(within(bar).getByText('Total for 10: $8,400.00')).toBeTruthy()
    fireEvent.click(within(bar).getByRole('button', { name: '4 picks ▾' }))
    expect(within(bar).getByText('Wall print')).toBeTruthy()
    expect(within(bar).getByText('One side')).toBeTruthy()
    expect((within(bar).getByRole('button', { name: 'Add to cart' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('keeps Buy now beside the total on a phone and folds the rest behind the picks', async () => {
    render(<ProductDetail choiceStyle="cards" />)
    await waitFor(() => radio(/10x10/))
    const bar = await screen.findByRole('region', { name: 'Your build' })
    const buy = within(bar).getByRole('button', { name: 'Buy now' })
    expect(buy.hasAttribute('data-builder-primary')).toBe(true)
    expect(within(bar).getByRole('button', { name: 'Add to cart' }).hasAttribute('data-builder-primary')).toBe(false)
    expect(bar.getAttribute('data-open')).toBe('false')
    // The quantity is one of the folded ones on a phone.
    expect(within(bar).getByRole('group', { name: 'Quantity' }).closest('[data-builder-more]')).toBeTruthy()
    fireEvent.click(radio(/Back wall/))
    fireEvent.click(within(bar).getByRole('button', { name: '2 picks ▾' }))
    expect(bar.getAttribute('data-open')).toBe('true')
    expect(within(bar).getByRole('button', { name: '2 picks ▴' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('pins the picture once a product that loads after the page arrives', async () => {
    // No product with the page: a skeleton first, the product from the server after.
    mockSite.pageData = {}
    ;(global as any).fetch = jest.fn(async (url: string) =>
      String(url).startsWith('/api/commerce/product?')
        ? { ok: true, status: 200, json: async () => ({ product: PRODUCT }) }
        : { ok: false, status: 404, json: async () => ({}) },
    )
    const { watchStickyTopOffset } = jest.requireMock('./sticky-ancestors') as { watchStickyTopOffset: jest.Mock }
    watchStickyTopOffset.mockClear()
    render(<ProductDetail choiceStyle="cards" slug="tent" />)
    await waitFor(() => radio(/10x10/))
    // The header offset is watched for the picture column that arrived with the product.
    await waitFor(() => expect(watchStickyTopOffset).toHaveBeenCalled())
  })

  it('keeps the build in the address and reopens it from a link', async () => {
    const { unmount } = render(<ProductDetail choiceStyle="cards" />)
    await waitFor(() => radio(/10x10/))
    fireEvent.click(radio(/10x20/))
    fireEvent.click(radio(/Three walls/))
    fireEvent.click(radio(/Both sides/))
    await waitFor(() => expect(window.location.search).toBe('?o.Size=10x20&a.walls=three&a.print=both'))
    unmount()

    render(<ProductDetail choiceStyle="cards" />)
    await waitFor(() => expect(radio(/10x20/).getAttribute('aria-checked')).toBe('true'))
    expect(radio(/Three walls/).getAttribute('aria-checked')).toBe('true')
    expect(radio(/Both sides/).getAttribute('aria-checked')).toBe('true')
    await act(async () => undefined)
  })

  it('leaves a page on menus without steps or the bar, and its menus wait for the wall too', async () => {
    render(<ProductDetail />)
    const walls = await screen.findByRole('combobox', { name: /Walls/ })
    expect(screen.queryByRole('navigation', { name: 'Steps' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Your build' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: /Wall print/ })).toBeNull()
    expect(walls).toBeTruthy()
    expect(window.location.search).toBe('')
  })
})
