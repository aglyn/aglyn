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
 * The editor's settings for what a shopper sees (AGL-4345): any other color
 * beside a set of swatches, and what a saved design is called.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { TemplateEditor } from './template-editor'

jest.mock('./catalog', () => ({
  ...jest.requireActual('./catalog'),
  useCatalogProducts: () => ({ ready: true, products: [{ id: 'jersey', name: 'Jersey', imageUrl: null, options: [{ name: 'Design', values: ['Strike', 'Fade'] }], addOns: [] }] }),
}))

const data = {
  name: 'Team jersey',
  productIds: ['jersey'],
  palettes: [{ id: 'ink', name: 'Ink', colors: [{ name: 'Black', hex: '#000000' }] }],
  views: [{ id: 'back', name: 'Back', widthIn: 20, heightIn: 28 }],
  zones: [
    { id: 'name', viewId: 'back', kind: 'text', label: 'Name', placeholder: 'YOURNAME', paletteId: 'ink', x: 0.1, y: 0.1, width: 0.8, height: 0.1 },
    { id: 'number', viewId: 'back', kind: 'number', label: 'Number', x: 0.3, y: 0.3, width: 0.4, height: 0.3 },
    { id: 'logo', viewId: 'back', kind: 'logo', label: 'Logo', x: 0.3, y: 0.7, width: 0.4, height: 0.2 },
  ],
}

const update = jest.fn(async (id: string, patch: { data: Record<string, unknown> }) => ({ ok: true, value: { id, data: patch.data, published: true, files: [] } }))
const open = () =>
  render(
    <TemplateEditor
      hostId="h1"
      storage={{ update, readFile: async () => null } as never}
      record={{ id: 't1', data, published: true, files: [] } as never}
      onSaved={() => undefined}
      onClose={() => undefined}
    />,
  )
const saved = async () => {
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^save/i })))
  return update.mock.calls[update.mock.calls.length - 1][1].data as { zones: Array<Record<string, unknown>>; savedName?: unknown; printColors?: unknown; palettes: unknown }
}

beforeEach(() => update.mockClear())

it('names saved designs by the choices and pieces picked, in that order, and shows an example', async () => {
  open()
  fireEvent.click(screen.getByRole('tab', { name: 'Settings' }))
  const field = screen.getByRole('combobox', { name: 'Name saved designs by' })
  for (const name of ['Design', 'Name', 'Number']) {
    fireEvent.mouseDown(field)
    // A logo is no name, so it is not offered.
    expect(within(screen.getByRole('listbox')).queryByRole('option', { name: 'Logo' })).toBeNull()
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name }))
  }
  expect(screen.getByText(/Such as “Strike · YOURNAME #24”/)).toBeTruthy()
  expect((await saved()).savedName).toEqual([{ choice: 'Design' }, { zoneId: 'name' }, { zoneId: 'number' }])
})

it('offers any other color beside a zone’s swatches, and only where there are swatches', async () => {
  open()
  const zone = (name: string) => fireEvent.pointerDown(screen.getByRole('button', { name: `${name}: drag to move` }))
  zone('Number')
  expect(screen.getByRole('button', { name: 'Remove Number' })).toBeTruthy()
  expect(screen.queryByLabelText('Shoppers may also pick any other color')).toBeNull()
  zone('Name')
  fireEvent.click(screen.getByLabelText('Shoppers may also pick any other color'))
  expect((await saved()).zones[0]).toMatchObject({ id: 'name', anyColor: true })
})

it('turns on CMYK, takes the shop’s own ink values, and refuses a file that is no profile (AGL-4350)', async () => {
  open()
  fireEvent.click(screen.getByRole('tab', { name: 'Colors' }))
  expect(screen.queryByLabelText('Black CMYK')).toBeNull()
  fireEvent.click(screen.getByLabelText('We print in CMYK'))
  const ink = screen.getByLabelText('Black CMYK')
  fireEvent.change(ink, { target: { value: '60, 40, 40' } })
  expect(screen.getByText('Four numbers from 0 to 100')).toBeTruthy()
  fireEvent.change(ink, { target: { value: 'C60 M40 Y40 K100' } })
  expect(screen.queryByText('Four numbers from 0 to 100')).toBeNull()
  const wrong = Object.assign(new File(['nope'], 'press.icc'), { arrayBuffer: async () => new ArrayBuffer(8) })
  await act(async () => void fireEvent.change(screen.getByLabelText('CMYK profile'), { target: { files: [wrong] } }))
  expect(screen.getByText(/not a CMYK printer profile/)).toBeTruthy()
  const kept = await saved()
  expect(kept.printColors).toEqual({ mode: 'cmyk' })
  expect(kept.palettes).toEqual([{ id: 'ink', name: 'Ink', colors: [{ name: 'Black', hex: '#000000', cmyk: [60, 40, 40, 100] }] }])
})
