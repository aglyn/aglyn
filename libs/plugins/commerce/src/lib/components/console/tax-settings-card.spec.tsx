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
 * A tax rate with a decimal can be typed one key at a time (AGL-4311).
 *
 * The manual "%" box was bound to the stored number, so `8.` became `8` on
 * the next render, the dot vanished, and `8.25` was saved as `825`. Stripe
 * then refused the rate and draft orders and checkout failed. The lodging and
 * service boxes lost the dot the same way.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { setSeedConfirmWaitMs } from '@aglyn/tenant-feature-instance/hooks/helpers/listen-confirmation'
import { setDoc } from 'firebase/firestore'
import type { ReactNode } from 'react'
import TaxSettingsCard from './tax-settings-card.component'

const storeDoc = {
  tax: {
    mode: 'manual',
    pricesIncludeTax: false,
    rates: [{ country: 'US', state: 'TX', pct: 0 }],
  },
}

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useFirestoreDoc: () => ({ data: storeDoc, status: 'success', fromCache: false }),
  useUser: () => ({ data: { uid: 'uid-owner', getIdToken: async () => 'token-owner' } }),
  writeGuardedBySeed: jest.requireActual('@aglyn/tenant-feature-instance').writeGuardedBySeed,
}))

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  doc: () => ({}),
  setDoc: jest.fn().mockResolvedValue(undefined),
}))

const enqueueSnackbar = jest.fn()
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar }),
}))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MdiIcon: () => null,
}))

beforeEach(() => {
  jest.clearAllMocks()
  ;(globalThis as any).fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({}),
  })
})
beforeAll(() => setSeedConfirmWaitMs(0))
afterAll(() => setSeedConfirmWaitMs())

/**
 * Types into a box the way a person does: one key at a time, each change
 * starting from what the box shows after the last render.
 */
const typeKeys = (input: HTMLInputElement, keys: string) => {
  fireEvent.change(input, { target: { value: '' } })
  for (const key of keys) {
    fireEvent.change(input, { target: { value: input.value + key } })
  }
}

const saveButton = () =>
  screen.getByRole('button', { name: 'Save tax settings' }) as HTMLButtonElement

const savedTax = async () => {
  fireEvent.click(saveButton())
  await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
  return (setDoc as jest.Mock).mock.calls[0][1].tax
}

describe('TaxSettingsCard rate boxes (AGL-4311)', () => {
  it('keeps the dot while 8.25 is typed into a manual rate, and saves 8.25', async () => {
    render(<TaxSettingsCard hostId="host-1" />)
    const box = screen.getByLabelText('%') as HTMLInputElement

    fireEvent.change(box, { target: { value: '' } })
    fireEvent.change(box, { target: { value: box.value + '8' } })
    fireEvent.change(box, { target: { value: box.value + '.' } })
    // Mid-typing, the trailing dot stays on screen.
    expect(box.value).toBe('8.')
    fireEvent.change(box, { target: { value: box.value + '2' } })
    fireEvent.change(box, { target: { value: box.value + '5' } })
    expect(box.value).toBe('8.25')

    const tax = await savedTax()
    expect(tax.rates[0].pct).toBe(8.25)
  })

  it('takes 0.5 in a manual rate', async () => {
    render(<TaxSettingsCard hostId="host-1" />)
    const box = screen.getByLabelText('%') as HTMLInputElement
    typeKeys(box, '0.5')
    expect(box.value).toBe('0.5')
    expect((await savedTax()).rates[0].pct).toBe(0.5)
  })

  it('takes 6.25 as a lodging rate', async () => {
    render(<TaxSettingsCard hostId="host-1" />)
    const [lodging] = screen.getAllByLabelText('Rate %') as HTMLInputElement[]
    typeKeys(lodging, '6.25')
    expect(lodging.value).toBe('6.25')
    expect((await savedTax()).lodging.pct).toBe(6.25)
  })

  it('takes 8.25 as a service rate', async () => {
    render(<TaxSettingsCard hostId="host-1" />)
    const [, service] = screen.getAllByLabelText('Rate %') as HTMLInputElement[]
    typeKeys(service, '8.25')
    expect(service.value).toBe('8.25')
    expect((await savedTax()).service.pct).toBe(8.25)
  })

  it('refuses 825: the box says why, and Save does not save', async () => {
    render(<TaxSettingsCard hostId="host-1" />)
    const box = screen.getByLabelText('%') as HTMLInputElement
    typeKeys(box, '825')

    expect(box.value).toBe('825')
    expect(box.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Enter a rate between 0 and 100.')).toBeTruthy()
    expect(saveButton().disabled).toBe(true)
    fireEvent.click(saveButton())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(setDoc).not.toHaveBeenCalled()

    // Corrected, it saves.
    typeKeys(box, '8.25')
    expect(screen.queryByText('Enter a rate between 0 and 100.')).toBeNull()
    expect((await savedTax()).rates[0].pct).toBe(8.25)
  })

  it('refuses a lodging rate that is not a number', async () => {
    render(<TaxSettingsCard hostId="host-1" />)
    const [lodging] = screen.getAllByLabelText('Rate %') as HTMLInputElement[]
    typeKeys(lodging, '8..2')
    expect(lodging.value).toBe('8..2')
    expect(screen.getByText('Enter a rate between 0 and 100.')).toBeTruthy()
    expect(saveButton().disabled).toBe(true)
  })
})
