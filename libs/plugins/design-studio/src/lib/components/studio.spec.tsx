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
 * The studio as a shopper uses it (AGL-4310): typing, picking a color,
 * Undo stepping back one change at a time, and Start over clearing the
 * design, with Undo bringing it back.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const template = {
  name: 'Team jersey',
  productIds: ['jersey'],
  palettes: [{ id: 'kit', name: 'Kit', colors: [{ name: 'Red', hex: '#d00000' }, { name: 'Navy', hex: '#0a1f44' }] }],
  views: [{ id: 'back', name: 'Back', widthIn: 20, heightIn: 28 }],
  zones: [
    { id: 'name', viewId: 'back', kind: 'text', label: 'Name', maxLength: 14, paletteId: 'kit' },
    { id: 'base', viewId: 'back', kind: 'color', label: 'Jersey color', paletteId: 'kit' },
  ],
}

const storage = {
  list: jest.fn(async () => ({ ok: true, value: [{ id: 't1', collection: 'templates', data: template, files: [], updatedAtMs: 1, locked: false }] })),
  mine: jest.fn(async () => ({ ok: true, value: [] })),
  create: jest.fn(),
  update: jest.fn(),
  upload: jest.fn(),
  removeFile: jest.fn(),
  fileUrl: () => '',
}
const product = { hostId: 'h1', dataHostId: 'h1', productId: 'jersey', productName: 'Jersey', variantId: null, options: {}, ready: true }
const service = { useProduct: () => product, useLineExtensionSource: () => undefined }

jest.mock('@aglyn/aglyn', () => ({
  ...jest.requireActual('@aglyn/aglyn'),
  resolvePluginService: () => service,
  pluginStorageFor: () => storage,
}))

// Imported after the mock, so the studio finds the stand-in store and storage.
import { DesignFields } from './fields'
import { DesignStartOver, DesignUndo } from './pieces'
import { DesignStudio } from './studio'

function setup() {
  render(
    <DesignStudio>
      <DesignFields show="all" />
      <DesignUndo />
      <DesignStartOver />
    </DesignStudio>,
  )
}
const name = () => screen.getByLabelText('Name') as HTMLInputElement
const type = (value: string) => fireEvent.change(name(), { target: { value } })
const undo = () => screen.getByRole('button', { name: 'Undo' })
const startOver = () => screen.getAllByRole('button', { name: 'Start over' }).at(-1) as HTMLButtonElement
const picked = (label: string) => screen.getByRole('radiogroup', { name: label }).querySelector('[aria-checked="true"]')?.getAttribute('aria-label') ?? null

describe('the studio', () => {
  beforeEach(() => jest.useFakeTimers({ now: 1_000_000 }))
  afterEach(() => jest.useRealTimers())

  it('undoes a word typed in one go as one change, then a color pick on its own', async () => {
    setup()
    await waitFor(() => expect(name()).toBeTruthy())
    expect(undo()).toHaveProperty('disabled', true)
    expect(startOver()).toHaveProperty('disabled', true)

    type('R')
    type('RI')
    type('RIVERA')
    act(() => void jest.advanceTimersByTime(2000))
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Jersey color' })).getByRole('radio', { name: 'Navy' }))
    expect(picked('Jersey color')).toBe('Navy')

    fireEvent.click(undo())
    expect(picked('Jersey color')).toBeNull()
    expect(name().value).toBe('RIVERA')
    fireEvent.click(undo())
    expect(name().value).toBe('')
    expect(undo()).toHaveProperty('disabled', true)
  })

  it('a pause in typing starts a new change', async () => {
    setup()
    await waitFor(() => expect(name()).toBeTruthy())
    type('RIV')
    act(() => void jest.advanceTimersByTime(2000))
    type('RIVERA')
    fireEvent.click(undo())
    expect(name().value).toBe('RIV')
  })

  it('starts over after asking, and Undo brings the design back', async () => {
    setup()
    await waitFor(() => expect(name()).toBeTruthy())
    type('RIVERA')
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Jersey color' })).getByRole('radio', { name: 'Red' }))

    fireEvent.click(startOver())
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(name().value).toBe('RIVERA')

    fireEvent.click(startOver())
    fireEvent.click(startOver())
    expect(name().value).toBe('')
    expect(picked('Jersey color')).toBeNull()
    expect(startOver()).toHaveProperty('disabled', true)

    fireEvent.click(undo())
    expect(name().value).toBe('RIVERA')
    expect(picked('Jersey color')).toBe('Red')
  })
})
