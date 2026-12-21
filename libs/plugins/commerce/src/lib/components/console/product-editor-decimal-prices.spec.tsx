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

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConsoleWidgetSlotContext } from '@aglyn/aglyn/app-utils/console-widget-slot-context'

/*
 * A variant's price, compare-at price and weight can be typed one key at a
 * time (AGL-4311). Bound to the stored number, `38.` re-rendered as `38`, the
 * dot vanished, and `38.95` was saved as `3895`.
 */

const mockWrites: Array<Record<string, any>> = []
jest.mock('@aglyn/tenant-feature-instance/hooks/helpers/site-wide-change', () => ({
  writeSiteWideChange: async (options: { write: (batch: unknown) => void }) =>
    options.write({ set: (_ref: unknown, data: Record<string, any>) => mockWrites.push(data) }),
}))
jest.mock('@aglyn/tenant-feature-instance', () => ({
  useUser: () => ({ data: null }),
  useOrgPlan: () => ({ org: null, ready: false }),
  useFirestore: () => ({}),
  useFirestoreCollection: () => ({ data: [], status: 'success', fromCache: false }),
  useHostResourceApi: () => jest.fn(),
  writeGuardedBySeed: async (_seed: unknown, write: () => Promise<void>) => {
    await write()
    return { ok: true }
  },
  collectionCeiling: (name: string) => name,
  ceilingedWindow: (read: unknown[] | undefined) => ({ rows: read ?? [], truncated: false }),
}))
jest.mock('./smart-collections', () => ({
  productCollectionFields: async () => ({ collectionIds: [] }),
}))
jest.mock('firebase/firestore', () => ({
  collection: (_db: unknown, _a: string, _b: string, name: string) => name,
  doc: () => ({}),
  getDoc: async () => ({ get: () => undefined }),
  Timestamp: { now: () => 0 },
}))
jest.mock('@aglyn/aglyn', () => ({
  useMediaPicker: () => ({ pickMedia: async () => null }),
}))
jest.mock('./entitlement-gate.component', () => ({
  EntitlementUpsell: () => null,
  useCommerceEntitlement: () => ({ ready: true, entitled: true, upgradeHref: '/x', planLabel: 'Pro' }),
}))
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: () => undefined }),
}))
jest.mock('./paid-media', () => ({
  MembersVideosField: () => null,
  PaidDownloadAddButton: () => null,
  PaidMediaProtection: () => null,
}))

import ProductEditorDialog from './product-editor-dialog.component'

const mug = {
  $id: 'prod-1',
  name: 'Mug',
  slug: 'mug',
  status: 'active',
  type: 'physical',
  options: [],
  variants: [{ id: 'v1', options: {}, priceUsd: 10, sku: 'MUG' }],
}

beforeEach(() => {
  mockWrites.length = 0
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
})

/** The variant row's cells, in column order: price, compare-at, SKU, barcode, stock, weight. */
const variantCells = () => {
  const stock = screen.getByRole('textbox', { name: /^Stock — / })
  const row = stock.closest('tr') as HTMLElement
  const [price, compareAt, , , , weight] = within(row).getAllByRole('textbox') as HTMLInputElement[]
  return { price, compareAt, weight }
}

/** Types into a box one key at a time, each change building on what it shows. */
const typeKeys = (input: HTMLInputElement, keys: string) => {
  fireEvent.change(input, { target: { value: '' } })
  for (const key of keys) fireEvent.change(input, { target: { value: input.value + key } })
}

const saved = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Save product' }))
  await waitFor(() => expect(mockWrites).toHaveLength(1))
  return mockWrites[0].variants[0]
}

const renderEditor = () =>
  render(
    <ConsoleWidgetSlotContext.Provider value={(() => null) as never}>
      <ProductEditorDialog hostId="host-1" product={mug as never} seedFromCache={false} open onClose={() => undefined} />
    </ConsoleWidgetSlotContext.Provider>,
  )

describe('the variant price boxes take decimals key by key (AGL-4311)', () => {
  it('keeps 38. on screen mid-typing and saves 38.95', async () => {
    renderEditor()
    const { price } = variantCells()
    fireEvent.change(price, { target: { value: '' } })
    for (const key of '38.') fireEvent.change(price, { target: { value: price.value + key } })
    expect(price.value).toBe('38.')
    for (const key of '95') fireEvent.change(price, { target: { value: price.value + key } })
    expect(price.value).toBe('38.95')
    expect((await saved()).priceUsd).toBe(38.95)
  })

  it('saves 0.50 as 0.5', async () => {
    renderEditor()
    const { price } = variantCells()
    typeKeys(price, '0.50')
    expect(price.value).toBe('0.50')
    expect((await saved()).priceUsd).toBe(0.5)
  })

  it('takes a decimal compare-at price and weight', async () => {
    renderEditor()
    const { compareAt, weight } = variantCells()
    typeKeys(compareAt, '49.99')
    typeKeys(weight, '12.5')
    expect(compareAt.value).toBe('49.99')
    expect(weight.value).toBe('12.5')
    const variant = await saved()
    expect(variant.compareAtPriceUsd).toBe(49.99)
    expect(variant.weightGrams).toBe(12.5)
  })

  it('removes a cleared price rather than storing a number (AGL-3676)', async () => {
    renderEditor()
    const { price } = variantCells()
    typeKeys(price, '')
    expect(price.value).toBe('')
    expect('priceUsd' in (await saved())).toBe(false)
  })
})
