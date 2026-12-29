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
 * Every side at once (AGL-4312): Design Sides under a View Switcher with an
 * All button show together, a side button puts the others away, and All
 * brings them back. Sample words draw full strength, without the field's
 * name, and without a box for an empty logo spot.
 */

import { fireEvent, render, screen } from '@testing-library/react'

const template = {
  name: 'Team jersey',
  productIds: ['jersey'],
  palettes: [],
  views: [
    { id: 'front', name: 'Front', widthIn: 20, heightIn: 28 },
    { id: 'back', name: 'Back', widthIn: 20, heightIn: 28 },
  ],
  zones: [
    { id: 'name', viewId: 'back', kind: 'text', label: 'Name on jersey', placeholder: 'YOURNAME', maxLength: 14, x: 0.1, y: 0.1, width: 0.8, height: 0.1 },
    { id: 'chest', viewId: 'front', kind: 'text', label: 'Chest words', maxLength: 10, x: 0.1, y: 0.3, width: 0.8, height: 0.1 },
    { id: 'logo', viewId: 'front', kind: 'logo', label: 'Chest logo', x: 0.3, y: 0.5, width: 0.4, height: 0.2 },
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
import { DesignViewSwitcher } from './pieces'
import { DesignPreview, DesignSide } from './preview'
import { DesignStudio } from './studio'

function setup(previewProps: Record<string, unknown> = {}, sideProps: Record<string, unknown> = {}) {
  render(
    <DesignStudio>
      <DesignViewSwitcher allLabel="All" />
      <DesignSide viewName="Front" data-testid="side-front" {...sideProps}>
        <DesignPreview showEmptyZones {...previewProps} />
        <p>Front</p>
      </DesignSide>
      <DesignSide viewName="Back" data-testid="side-back" {...sideProps}>
        <DesignPreview showEmptyZones {...previewProps} />
        <p>Back</p>
      </DesignSide>
    </DesignStudio>,
  )
}
const shown = (testId: string) => getComputedStyle(screen.getByTestId(testId)).display !== 'none'

describe('Design Sides and the All button', () => {
  it('shows every side, one side, then every side again', async () => {
    setup()
    const all = await screen.findByRole('button', { name: 'All' })
    expect(all.getAttribute('aria-pressed')).toBe('true')
    expect(shown('side-front') && shown('side-back')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(shown('side-front')).toBe(false)
    expect(shown('side-back')).toBe(true)
    expect(all.getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Back' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(all)
    expect(shown('side-front') && shown('side-back')).toBe(true)
  })

  it('a preview inside a side shows that side', async () => {
    setup()
    expect(await screen.findByRole('img', { name: 'Team jersey, Front' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Team jersey, Back' })).toBeTruthy()
  })

  it('sample words draw full strength, never the field’s name, with no empty logo box', async () => {
    setup({ sampleWords: true })
    const back = await screen.findByRole('img', { name: 'Team jersey, Back' })
    const sample = back.querySelector('text')
    expect(sample?.textContent).toBe('YOURNAME')
    expect(sample?.getAttribute('opacity')).toBe('1')
    const front = screen.getByRole('img', { name: 'Team jersey, Front' })
    // The chest words have no sample, so nothing is drawn there; nor a logo box.
    expect(front.querySelector('text')).toBeNull()
    expect(front.querySelectorAll('div[class]').length).toBe(0)
  })

  it('without sample words, an empty spot is drawn faint with its name, and a logo spot gets a box', async () => {
    setup()
    const front = await screen.findByRole('img', { name: 'Team jersey, Front' })
    const words = front.querySelector('text')
    expect(words?.textContent).toBe('Chest words')
    expect(words?.getAttribute('opacity')).toBe('0.35')
  })

  it('clicking a side opens it alone while every side shows, where the store allows it (AGL-4345)', async () => {
    setup({}, { clickToOpen: true })
    await screen.findByRole('button', { name: 'All' })
    fireEvent.click(screen.getByRole('img', { name: 'Team jersey, Back' }))
    expect(shown('side-front')).toBe(false)
    expect(shown('side-back')).toBe(true)
    // One side in front: there is nothing more to open.
    expect(screen.queryByRole('button', { name: 'Open Back' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open Front' }))
    expect(shown('side-front')).toBe(true)
    expect(shown('side-back')).toBe(false)
  })

  it('a click on a side does nothing where the store leaves it off', async () => {
    setup()
    fireEvent.click(await screen.findByRole('img', { name: 'Team jersey, Back' }))
    expect(shown('side-front') && shown('side-back')).toBe(true)
  })
})
