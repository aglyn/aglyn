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
 * The bookings console must not rewrite a service from a seed the server
 * never confirmed (AGL-1358).
 *
 * Editing copies a whole stored service into `draft` and writes every field
 * of it back under `merge: true`, which protects nothing. `windows` is the
 * one that matters: the weekly availability map, rebuilt in full on every
 * save, so a cached seed re-opens slots that were closed and closes ones
 * customers can already book — and `priceUsd` goes back to whatever that
 * snapshot charged.
 *
 * Both directions asserted. The positive control matters most: this guard
 * stands in front of the ordinary save.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { setSeedConfirmWaitMs } from '@aglyn/tenant-feature-instance/hooks/helpers/listen-confirmation'
import { setDoc } from 'firebase/firestore'
import type { ReactNode } from 'react'
import BookingsConsolePage from './bookings-console-page'

/** Mutable so each spec picks the listener's verdict before rendering. */
const listener = {
  fromCache: false,
  status: 'success' as 'success' | 'error',
}

const serviceDocs = [
  {
    $id: 'svc-1',
    name: 'Consultation',
    durationMinutes: 45,
    priceUsd: 120,
    timezone: 'UTC',
    // The availability a stale seed would rebuild from.
    windows: { 1: [{ start: 540, end: 1020 }] },
  },
]
const collections: Record<string, Array<Record<string, unknown>>> = {
  services: serviceDocs,
  bookings: [],
}

/** The quota-enforcing create path, so a NEW service is distinguishable. */
const mockCreateResource = jest.fn().mockResolvedValue({ id: 'svc-new' })

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useMerchantPayments: () => ({ state: 'ready', settled: true, ready: true, blocked: false, reason: null, href: null }),
  useFirestore: () => ({}),
  useFirestoreCollection: (build: () => unknown) => ({
    data: collections[build() as string] ?? [],
    status: listener.status,
    fromCache: listener.fromCache,
  }),
  useHostResourceApi: () => mockCreateResource,
  // Present because the page reads it for the refund route's bearer token
  // (AGL-2315). A wholesale mock is a CLOSED WORLD: any export the component
  // tree reaches must be here or the render throws.
  useUser: () => ({ data: null }),
  // The REAL guard, not a stub. A stub would let the write through whatever
  // the page passed it, which is the one thing this spec disproves.
  writeGuardedBySeed: jest.requireActual('@aglyn/tenant-feature-instance')
    .writeGuardedBySeed,
}))

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: (_db: unknown, ...segments: string[]) =>
    segments[segments.length - 1],
  query: (name: string) => name,
  orderBy: () => undefined,
  limit: () => undefined,
  doc: () => ({}),
  setDoc: jest.fn().mockResolvedValue(undefined),
  updateDoc: jest.fn().mockResolvedValue(undefined),
}))

const enqueueSnackbar = jest.fn()
jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar }),
}))
// The REAL barrel is spread in, and only the three things this file needs to
// control are replaced (AGL-2431). A factory that listed its exports was a
// closed world: the page renders whatever the barrel exports, so the first
// component to reach for a fourth — `HelpTip`, for a help affordance on the
// reminder line — got `undefined` and every test here died with "Element type
// is invalid" pointing at BookingsConsolePage, which is not where the fault
// was. A mock that has to be edited whenever the component under test grows
// is a mock that manufactures false reds.
jest.mock('@aglyn/shared-ui-jsx', () => ({
  ...jest.requireActual('@aglyn/shared-ui-jsx'),
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MdiIcon: () => null,
  useConfirmationContext: () => ({
    confirm: jest.fn().mockResolvedValue(undefined),
  }),
}))

/** A plan that entitles bookings and clears the cap, so nothing is refused
 * for that reason instead of the one under test. */
const ORG = { plan: 'pro' } as never

beforeEach(() => {
  jest.clearAllMocks()
  listener.fromCache = false
  listener.status = 'success'
})

const renderPage = () =>
  render(<BookingsConsolePage hostId="host-1" entitled org={ORG} />)

/** Open the stored row's editor and press the dialog's save. */
function editFirstServiceAndSave() {
  fireEvent.click(screen.getByRole('group', { name: 'Consultation' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save service' }))
}

/** Long enough for a press that was going to write to have written. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

// This spec pins the refusal, not the wait before it (AGL-4120).
beforeAll(() => setSeedConfirmWaitMs(0))
afterAll(() => setSeedConfirmWaitMs())

describe('BookingsConsolePage (AGL-1358)', () => {
  it('KEEPS a Save pressed on a service seeded from an unconfirmed read, keeping it open', async () => {
    listener.fromCache = true
    renderPage()

    editFirstServiceAndSave()
    await settle()
    // Held, not refused: nothing was pressed into the wait, and the reason
    // sits beside the held control (AGL-4047).
    // Kept, not dropped (AGL-4047): no confirmation came within the
    // guard's wait (0 in this spec), so the press ends in the guard's refusal.
    await waitFor(() =>
      expect(enqueueSnackbar).toHaveBeenCalledWith(
        expect.stringMatching(/could not confirm your .+ with the server yet, so nothing was saved/),
        expect.anything(),
      ),
    )
    expect(screen.getAllByRole('status').map((note) => note.textContent)).toContain(
      'Checking your service with the server…',
    )
    expect(setDoc).not.toHaveBeenCalled()
    // …and the dialog is still open with what was being edited.
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toEqual(
      'Consultation',
    )
  })

  it('SAVES normally once the server has confirmed the seed', async () => {
    renderPage()

    editFirstServiceAndSave()

    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
    const [, payload] = (setDoc as jest.Mock).mock.calls[0]
    expect(payload.priceUsd).toBe(120)
    // Written explicitly (AGL-3475): switching a label back to the price has
    // to land `fixed` over the stored label, which `merge: true` would keep.
    expect(payload.priceDisplay).toBe('fixed')
    // The whole availability map is rebuilt into the payload every time.
    expect(payload.windows[1]).toEqual([{ start: 540, end: 1020 }])
  })

  it('REFUSES when the services read failed, and says so differently', async () => {
    listener.status = 'error'
    renderPage()

    editFirstServiceAndSave()

    await waitFor(() => expect(enqueueSnackbar).toHaveBeenCalled())
    expect(setDoc).not.toHaveBeenCalled()
    expect(enqueueSnackbar.mock.calls[0][0]).toEqual(
      expect.stringMatching(/could not be loaded/i),
    )
  })

  /**
   * A NEW service is built from blanks and goes through the quota-enforcing
   * resources API at a fresh uid, so it can overwrite nothing — and the first
   * snapshot of any listener is `fromCache: true`, so guarding it would
   * refuse a save that was never unsafe. Asserted, not assumed.
   */
  it('still creates a NEW service while the listener is unconfirmed', async () => {
    listener.fromCache = true
    renderPage()

    fireEvent.click(screen.getByRole('button', { name: 'Add service' }))
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Deep clean' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save service' }))

    await waitFor(() => expect(mockCreateResource).toHaveBeenCalledTimes(1))
    expect(setDoc).not.toHaveBeenCalled()
  })
})

/**
 * A merchant setting a booking price is told no tax is added (AGL-2028).
 *
 * ## Why this is the unambiguous half
 *
 * Whether a service is taxable is jurisdiction-specific and frequently the
 * opposite answer from goods, so `bookings/server.ts` computes nothing by a
 * stated decision (AGL-2000) and AGL-2028 holds the open question of what the
 * right answer is. That question is a tax position and is not settled here.
 *
 * What IS unambiguous is that the merchant was never told. A service business
 * is one of the three named ICPs; a merchant who configured a rate in
 * Products → Taxes has every reason to assume it covers the
 * appointments they sell on the same site, and nothing on this screen said
 * otherwise. The decision was recorded in the source and in the tax ledger —
 * both places the merchant cannot see — while the surface where they type the
 * price stayed silent. An undisclosed decision about someone else's tax
 * liability is the part that needed fixing regardless of how the rate question
 * is eventually answered.
 *
 * It states the MECHANISM and makes no remittance determination, the same
 * constraint `describeOrderTaxMode` ships under: who owes which authority what
 * attaches by operation of law and belongs to counsel (AGL-1904/AGL-1956).
 */
describe('the booking price says what it does not include (AGL-2028)', () => {
  it('tells the merchant no tax is added, on the field where they set it', () => {
    renderPage()
    fireEvent.click(screen.getByRole('button', { name: 'Add service' }))

    const disclosure = screen.getByText(/no tax is added/i)
    expect(disclosure).toBeTruthy()
    // Names the settings a merchant would otherwise assume covers this, and
    // says the mechanism rather than making a remittance determination.
    expect(disclosure.textContent).toEqual(expect.stringMatching(/tax/i))
    expect(disclosure.textContent).toEqual(
      expect.stringMatching(/commerce|store/i),
    )
  })

  /**
   * On the EDIT path too, not only on create. A merchant revisiting a service
   * they priced months ago is the likelier reader of this, and a disclosure
   * that only appears once is one most merchants never see.
   */
  it('says it on an existing service as well as a new one', () => {
    renderPage()
    fireEvent.click(screen.getByRole('group', { name: 'Consultation' }))
    expect(screen.getByText(/no tax is added/i)).toBeTruthy()
  })
})
