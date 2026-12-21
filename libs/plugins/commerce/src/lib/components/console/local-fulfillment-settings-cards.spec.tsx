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
 * Pickup per location and the Local delivery card (AGL-3624): what each save
 * writes. Both replace their map WHOLE, so a field the merchant cleared is
 * cleared rather than deep-merged back, and both write the normalized shape
 * checkout reads.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'

const mockSetDoc = jest.fn(async () => undefined)
const mockUpdateDoc = jest.fn(async () => undefined)
let mockStore: any = {}
let mockStoreFromCache = false
let mockPickupHours = 'Mo-Fr 09:00-17:00'

jest.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => segments.join('/'),
  query: (name: string) => name,
  limit: () => undefined,
  doc: (_db: unknown, ...segments: string[]) => segments.join('/'),
  getCountFromServer: async () => ({ data: () => ({ count: 1 }) }),
  deleteDoc: jest.fn(async () => undefined),
  setDoc: (...args: unknown[]) => mockSetDoc(...(args as [])),
  updateDoc: (...args: unknown[]) => mockUpdateDoc(...(args as [])),
}))

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useFirestoreCollection: () => ({
    data: [
      {
        $id: 'main',
        name: 'Main Street',
        isDefault: true,
        postalAddress: { line1: '1 Main St' },
        pickup: { enabled: true, hours: mockPickupHours, instructions: 'Old note' },
      },
    ],
    status: 'success',
    fromCache: false,
  }),
  useFirestoreDoc: () => ({ data: mockStore, status: 'success', fromCache: mockStoreFromCache }),
  useOrgPlan: () => ({ org: { $id: 'org-1', plan: 'pro' }, ready: true }),
  useHostResourceApi: () => jest.fn(),
  useUser: () => ({ data: { uid: 'uid-owner', getIdToken: jest.fn(async () => 'tok') } }),
  writeGuardedBySeed: jest.requireActual('@aglyn/tenant-feature-instance').writeGuardedBySeed,
}))

jest.mock('@aglyn/shared-ui-snackstack', () => ({ useSnackbar: () => ({ enqueueSnackbar: jest.fn() }) }))
jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({ children, HeaderProps }: { children: ReactNode; HeaderProps?: { action?: ReactNode } }) => (
    <div>
      {HeaderProps?.action}
      {children}
    </div>
  ),
  MdiIcon: () => null,
  useConfirmationContext: () => ({ confirm: jest.fn() }),
}))
jest.mock('@aglyn/shared-ui-jsx/components/quota-readout.component', () => () => null)

import LocationsCard from './locations-card.component'
import LocalDeliverySettingsCard from './local-delivery-settings-card.component'

beforeEach(() => {
  jest.clearAllMocks()
  mockStore = {}
  mockStoreFromCache = false
  mockPickupHours = 'Mo-Fr 09:00-17:00'
  ;(global as any).fetch = jest.fn(async () => ({ ok: true, json: async () => ({ radius: false }) }))
})

/** Pickup sits in the location row's ⋮ menu. */
const openPickup = () => {
  fireEvent.click(screen.getByRole('button', { name: 'More actions for Main Street' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Pickup' }))
}

describe('pickup at a location', () => {
  it('replaces the location’s pickup whole, so a cleared field is cleared', async () => {
    render(<LocationsCard hostId="host-1" />)
    expect(screen.getByText('Pickup', { selector: '.MuiChip-label' })).toBeTruthy()
    openPickup()
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Arrival instructions'), { target: { value: '' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockUpdateDoc).toHaveBeenCalledTimes(1))
    expect(mockUpdateDoc).toHaveBeenCalledWith('hosts/host-1/locations/main', {
      pickup: { enabled: true, hours: 'Mo-Fr 09:00-17:00' },
    })
    expect(mockSetDoc).not.toHaveBeenCalled()
  })

  it('picks hours by clicking and stores them as the same lines', async () => {
    render(<LocationsCard hostId="host-1" />)
    openPickup()
    const dialog = await screen.findByRole('dialog')
    expect((within(dialog).getByLabelText('Open on Friday') as HTMLInputElement).checked).toBe(true)
    expect((within(dialog).getByLabelText('Open on Saturday') as HTMLInputElement).checked).toBe(false)
    fireEvent.click(within(dialog).getByLabelText('Open on Saturday'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockUpdateDoc).toHaveBeenCalledTimes(1))
    expect(mockUpdateDoc).toHaveBeenCalledWith('hosts/host-1/locations/main', {
      pickup: { enabled: true, hours: 'Mo-Sa 09:00-17:00', instructions: 'Old note' },
    })
  })

  it('will not save saved hours that do not read until they are set again', async () => {
    mockPickupHours = 'weekdays'
    render(<LocationsCard hostId="host-1" />)
    openPickup()
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/could not be read \(line 1\)/)).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(dialog).getByLabelText('Open on Monday'))
    expect((within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('the Local delivery card', () => {
  /**
   * The first press is never refused for a late server (AGL-4047): Save is
   * held while the settings read is the cache's, with the reason beside it,
   * and the edit is saved onto what the server confirms.
   */
  it('keeps a Save pressed during the hold, then saves the edit onto the server’s settings', async () => {
    mockStore = { localDelivery: { enabled: true, country: 'US', zones: [], windows: '' } }
    mockStoreFromCache = true
    const { rerender } = render(<LocalDeliverySettingsCard hostId="host-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Add zone' }))
    expect(screen.getByRole('status').textContent).toBe('Checking your local delivery settings with the server…')
    // Kept, not dropped (AGL-4047): pressed during the hold, it says Saving…
    // and writes nothing until the server answers.
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeTruthy()
    expect(mockSetDoc).not.toHaveBeenCalled()

    // The delivery country was changed elsewhere since the cached snapshot.
    mockStore = { localDelivery: { enabled: true, country: 'CA', zones: [], windows: '' } }
    mockStoreFromCache = false
    rerender(<LocalDeliverySettingsCard hostId="host-1" />)

    await waitFor(() => expect(mockSetDoc).toHaveBeenCalledTimes(1))
    const [, value] = mockSetDoc.mock.calls[0] as unknown as [string, any]
    expect(value.localDelivery.country).toBe('CA')
    expect(value.localDelivery.zones).toHaveLength(1)
  })

  it('writes the normalized settings whole under mergeFields, leaving the rest of the document alone', async () => {
    mockStore = { tax: { mode: 'none' } }
    render(<LocalDeliverySettingsCard hostId="host-1" />)
    fireEvent.click(screen.getByLabelText('Deliver orders yourself'))
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'us' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add zone' }))
    fireEvent.change(screen.getByLabelText('Postal codes'), { target: { value: '627*, 62801-62899' } })
    fireEvent.change(screen.getByLabelText('Fee ($)'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Minimum order ($)'), { target: { value: '20' } })
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
      fireEvent.click(screen.getByLabelText(`Open on ${day}`))
    }
    expect(screen.queryByText(/Checkout won’t offer delivery yet/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockSetDoc).toHaveBeenCalledTimes(1))
    const [path, value, options] = mockSetDoc.mock.calls[0] as unknown as [string, any, any]
    expect(path).toBe('hosts/host-1/settings/store')
    expect(options).toEqual({ mergeFields: ['localDelivery'] })
    expect(value.localDelivery).toEqual({
      enabled: true,
      country: 'US',
      zones: [
        {
          id: expect.any(String),
          name: 'Local delivery',
          kind: 'postcode',
          postcodes: ['627*', '62801-62899'],
          feeCents: 500,
          minimumCents: 2000,
        },
      ],
      windows: 'Mo-Fr 09:00-12:00',
    })
  })

  it('says what stops checkout from offering delivery', () => {
    mockStore = { localDelivery: { enabled: true, country: 'US' } }
    render(<LocalDeliverySettingsCard hostId="host-1" />)
    expect(
      screen.getByText('Checkout won’t offer delivery yet: Add at least one delivery zone. Add at least one delivery window.'),
    ).toBeTruthy()
  })

  it('offers distance zones only where the address check can place addresses', async () => {
    render(<LocalDeliverySettingsCard hostId="host-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Add zone' }))
    expect(screen.queryByLabelText('Matched by')).toBeNull()
  })

  it('takes dollar amounts with cents key by key (AGL-4311)', async () => {
    const typeKeys = (input: HTMLInputElement, keys: string) => {
      fireEvent.change(input, { target: { value: '' } })
      for (const key of keys) fireEvent.change(input, { target: { value: input.value + key } })
    }
    render(<LocalDeliverySettingsCard hostId="host-1" />)
    fireEvent.click(screen.getByLabelText('Deliver orders yourself'))
    fireEvent.click(screen.getByRole('button', { name: 'Add zone' }))
    const fee = screen.getByLabelText('Fee ($)') as HTMLInputElement
    const minimum = screen.getByLabelText('Minimum order ($)') as HTMLInputElement
    const freeOver = screen.getByLabelText('Free over ($)') as HTMLInputElement
    typeKeys(fee, '4.')
    expect(fee.value).toBe('4.')
    typeKeys(fee, '4.99')
    typeKeys(minimum, '20.50')
    typeKeys(freeOver, '0.5')
    expect([fee.value, minimum.value, freeOver.value]).toEqual(['4.99', '20.50', '0.5'])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockSetDoc).toHaveBeenCalledTimes(1))
    const [, value] = mockSetDoc.mock.calls[0] as unknown as [string, any]
    expect(value.localDelivery.zones[0]).toMatchObject({
      feeCents: 499,
      minimumCents: 2050,
      freeOverCents: 50,
    })
  })
})
