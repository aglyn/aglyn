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
 * Shipping settings must say which destinations the merchant's zones leave
 * uncovered (AGL-1791).
 *
 * AGL-1721 made checkout REFUSE a destination no zone covers — the honest
 * outcome, and the merchant never chose it. What makes this a beta-blocking
 * gap rather than a cosmetic one is that the refusal happens on the
 * storefront while the only page that could explain it said nothing, so the
 * first signal a merchant gets is a shopper telling them the store would not
 * take an order.
 *
 * The assertions that matter are the NEGATIVE ones. A coverage line is easy
 * to make appear; the expensive failure is warning a merchant who is fine —
 * a store that ships nothing at all, or one whose rest-of-world zone already
 * reaches everywhere. Each of those is pinned here alongside the warning, and
 * the card is driven through the form (typing a zone, clicking the fix)
 * rather than by handing the component a settings object, so what is checked
 * is what a merchant would see.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import ShippingSettingsCard from './shipping-settings-card.component'

/** Mutable so each spec seeds the listener before rendering. */
const listener: { shipping: unknown } = { shipping: undefined }

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useUser: () => ({ data: null }),
  useFirestoreDoc: () => ({
    data: { shipping: listener.shipping },
    status: 'success',
    fromCache: false,
  }),
  writeGuardedBySeed: jest.requireActual('@aglyn/tenant-feature-instance')
    .writeGuardedBySeed,
}))

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  doc: () => ({}),
  setDoc: jest.fn().mockResolvedValue(undefined),
}))

/** Whether the site can price by carrier (AGL-3612), as the route answers. */
const carrierAnswer: { available: boolean; services: Array<{ serviceKey: string; label: string }> } = {
  available: false,
  services: [],
}

jest.mock('@aglyn/shared-util-http/authorized-token', () => ({
  authorizedFetch: jest.fn(async () => ({ ok: true, json: async () => carrierAnswer })),
}))

jest.mock('@aglyn/shared-ui-snackstack', () => ({
  useSnackbar: () => ({ enqueueSnackbar: jest.fn() }),
}))

jest.mock('@aglyn/shared-ui-jsx', () => ({
  CardDisplay: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MdiIcon: () => null,
}))

/** The card's text, joined, so a claim can be asserted absent as well. */
const cardText = () => document.body.textContent ?? ''

beforeEach(() => {
  jest.clearAllMocks()
  listener.shipping = undefined
  carrierAnswer.available = false
  carrierAnswer.services = []
})

describe('ShippingSettingsCard coverage (AGL-1791)', () => {
  it('names the destinations checkout turns away, and offers the fix', () => {
    // Checkout collects the countries the zones name, so the gap is a zone
    // nothing is priced on.
    listener.shipping = {
      zones: [
        { id: 'us', name: 'Domestic', countries: ['US'] },
        { id: 'nz', name: 'New Zealand', countries: ['NZ'] },
      ],
      rates: [
        {
          id: 'std',
          zoneId: 'us',
          name: 'Standard',
          kind: 'flat',
          amountCents: 799,
        },
      ],
    }
    render(<ShippingSettingsCard hostId="host-1" />)

    const warning = screen.getByRole('alert')
    expect(warning.textContent).toContain('turns away 1 of the 2 destinations')
    // The countries by name, not by code: a merchant reading this page is
    // being told which orders they are losing.
    expect(warning.textContent).toContain('No rate reaches New Zealand')
    // A warning with no action is noise, so the one-click fix rides on it.
    expect(
      screen.getByRole('button', { name: 'Add rest-of-world zone' }),
    ).toBeTruthy()
  })

  it('stays quiet for a merchant who ships nowhere', () => {
    // The store that has never configured shipping is NOT misconfigured:
    // `planCheckoutShipping` refuses nobody when no rate resolves anywhere.
    // Warning here would fire on every store selling downloads.
    render(<ShippingSettingsCard hostId="host-1" />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(cardText()).toContain('charges no shipping and turns nobody away')
    expect(cardText()).not.toContain('turns away')
  })

  it('stays quiet for a rest-of-world zone that reaches everywhere', () => {
    listener.shipping = {
      zones: [{ id: 'world', name: 'Everywhere', countries: ['*'] }],
      rates: [
        {
          id: 'any',
          zoneId: 'world',
          name: 'Standard',
          kind: 'flat',
          amountCents: 999,
        },
      ],
    }
    render(<ShippingSettingsCard hostId="host-1" />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(cardText()).toContain(
      'Checkout can price shipping to every country it can collect an address for',
    )
    // One '*' zone asks the shopper nothing, so the extra-step note is wrong
    // here — and it is the note most likely to be shown unconditionally.
    expect(cardText()).not.toContain('Rates differ by destination')
  })

  it('says when the zones added a checkout step the merchant never chose', () => {
    listener.shipping = {
      zones: [
        { id: 'us', name: 'Domestic', countries: ['US'] },
        { id: 'world', name: 'Everywhere else', countries: ['*'] },
      ],
      rates: [
        {
          id: 'std',
          zoneId: 'us',
          name: 'Standard',
          kind: 'flat',
          amountCents: 799,
        },
        {
          id: 'intl',
          zoneId: 'world',
          name: 'International',
          kind: 'flat',
          amountCents: 2999,
        },
      ],
    }
    render(<ShippingSettingsCard hostId="host-1" />)
    // Nobody is refused, so there is nothing to warn about...
    expect(screen.queryByRole('alert')).toBeNull()
    // ...but every shopper is now asked where the parcel is going.
    expect(cardText()).toContain('Rates differ by destination')
  })

  it('points at the missing rate when a rest-of-world zone is already saved', () => {
    // The gap a merchant is least likely to find: a specific zone with no
    // rates SUPPRESSES the '*' fallback, so naming Europe and pricing nothing
    // on it refuses Europe. Adding another '*' zone would not help, so the
    // card must not offer that button.
    listener.shipping = {
      zones: [
        { id: 'eu', name: 'Europe', countries: ['DE', 'FR'] },
        { id: 'world', name: 'Everywhere else', countries: ['*'] },
      ],
      rates: [
        {
          id: 'any',
          zoneId: 'world',
          name: 'Standard',
          kind: 'flat',
          amountCents: 999,
        },
      ],
    }
    render(<ShippingSettingsCard hostId="host-1" />)
    const warning = screen.getByRole('alert')
    expect(warning.textContent).toContain('Germany, France')
    expect(warning.textContent).toContain('missing is a rate on the zone')
    expect(
      screen.queryByRole('button', { name: 'Add rest-of-world zone' }),
    ).toBeNull()
  })

  it('follows the form as it is typed, before anything is saved', () => {
    // The whole point of computing off `current`: a merchant widening a zone
    // sees the answer move under their hands, not after a round trip.
    listener.shipping = {
      zones: [
        { id: 'us', name: 'Domestic', countries: ['US'] },
        { id: 'nz', name: 'New Zealand', countries: ['NZ'] },
      ],
      rates: [
        {
          id: 'std',
          zoneId: 'us',
          name: 'Standard',
          kind: 'flat',
          amountCents: 799,
        },
      ],
    }
    render(<ShippingSettingsCard hostId="host-1" />)
    expect(screen.getByRole('alert').textContent).toContain('New Zealand')

    // Add New Zealand to the priced zone through the country picker.
    const picker = screen.getAllByLabelText('Countries')[0] as HTMLInputElement
    fireEvent.change(picker, { target: { value: 'New Zea' } })
    fireEvent.click(screen.getByRole('option', { name: 'New Zealand' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(cardText()).toContain(
      'Checkout can price shipping to every destination',
    )
  })

  it('adds a rest-of-world ZONE only, leaving the price to the merchant', () => {
    listener.shipping = {
      zones: [
        { id: 'us', name: 'Domestic', countries: ['US'] },
        { id: 'nz', name: 'New Zealand', countries: ['NZ'] },
      ],
      rates: [
        {
          id: 'std',
          zoneId: 'us',
          name: 'Standard',
          kind: 'flat',
          amountCents: 799,
        },
      ],
    }
    render(<ShippingSettingsCard hostId="host-1" />)
    fireEvent.click(
      screen.getByRole('button', { name: 'Add rest-of-world zone' }),
    )

    // The new zone's picker holds the one Rest of world chip.
    expect(screen.getAllByLabelText('Countries')).toHaveLength(3)
    expect(screen.getAllByText('Rest of world')).toHaveLength(1)
    // A rate defaulted here would post at a price nobody chose, and a blank
    // flat rate resolves to FREE — so the warning correctly persists until
    // the merchant prices the new zone, and the button is gone.
    expect(screen.getByRole('alert').textContent).toContain(
      'missing is a rate on the zone',
    )
    expect(
      screen.queryByRole('button', { name: 'Add rest-of-world zone' }),
    ).toBeNull()
  })
  it('marks a rate row checkout would drop, on the row that causes it', () => {
    // `resolveCheckoutShippingOptions` skips a blank name because Stripe
    // requires a display name — so the row looks priced here and exists
    // nowhere else. The coverage block can only report the destination it
    // costs; the cause has to be said on the row.
    listener.shipping = {
      zones: [{ id: 'us', name: 'Domestic', countries: ['US'] }],
      rates: [
        { id: 'std', zoneId: 'us', name: 'Standard', kind: 'flat', amountCents: 799 },
        { id: 'oops', zoneId: 'us', name: '', kind: 'flat', amountCents: 999 },
      ],
    }
    render(<ShippingSettingsCard hostId="host-1" />)
    const names = screen.getAllByLabelText(/^Name/) as HTMLInputElement[]
    expect(names).toHaveLength(2)
    expect(names[0].getAttribute('aria-invalid')).toBe('false')
    expect(names[1].getAttribute('aria-invalid')).toBe('true')
    expect(cardText()).toContain('checkout drops it')

    // And it clears as soon as the merchant names it.
    fireEvent.change(names[1], { target: { value: 'Express' } })
    expect(cardText()).not.toContain('checkout drops it')
  })
})

describe('live carrier rates (AGL-3612)', () => {
  const zone = { id: 'us', name: 'Domestic', countries: ['US'] }

  it('offers the Carrier rates kind only where the site can quote carriers', async () => {
    listener.shipping = {
      zones: [zone],
      rates: [{ id: 'std', zoneId: 'us', name: 'Standard', kind: 'flat', amountCents: 799 }],
    }
    const { unmount } = render(<ShippingSettingsCard hostId="host-1" />)
    await act(async () => undefined)
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Type' }))
    expect(screen.queryByRole('option', { name: 'Carrier rates' })).toBeNull()
    unmount()

    carrierAnswer.available = true
    render(<ShippingSettingsCard hostId="host-1" />)
    await act(async () => undefined)
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Type' }))
    expect(screen.getByRole('option', { name: 'Carrier rates' })).toBeTruthy()
  })

  it('shows a saved carrier rate’s services, markup, handling and fallback, and asks for a fallback', async () => {
    carrierAnswer.available = true
    carrierAnswer.services = [
      { serviceKey: 'usps:priority', label: 'USPS Priority Mail' },
      { serviceKey: 'ups:ground', label: 'UPS Ground' },
    ]
    listener.shipping = {
      zones: [zone],
      rates: [
        { id: 'std', zoneId: 'us', name: 'Standard', kind: 'flat', amountCents: 799 },
        { id: 'live', zoneId: 'us', name: 'Carrier', kind: 'carrier', carrier: { services: ['ups:ground'], markupPct: 10 } },
      ],
    }
    render(<ShippingSettingsCard hostId="host-1" />)
    await waitFor(() => expect(screen.getByLabelText('UPS Ground')).toBeTruthy())
    expect((screen.getByLabelText('UPS Ground') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('USPS Priority Mail') as HTMLInputElement).checked).toBe(false)
    expect((screen.getByLabelText('Markup (%)') as HTMLInputElement).value).toBe('10')
    expect(cardText()).toContain('checkout can’t price without a quote')
  })
})

describe('the dollar and percent boxes take decimals key by key (AGL-4311)', () => {
  /** Types into a box one key at a time, each change building on what it shows. */
  const typeKeys = (input: HTMLElement, keys: string) => {
    const box = input as HTMLInputElement
    fireEvent.change(box, { target: { value: '' } })
    for (const key of keys) fireEvent.change(box, { target: { value: box.value + key } })
    return box.value
  }

  it('keeps every typed figure and saves it in cents', async () => {
    listener.shipping = {
      zones: [{ id: 'us', name: 'Domestic', countries: ['US'] }],
      rates: [
        { id: 'free', zoneId: 'us', name: 'Standard', kind: 'free_over', amountCents: 799, freeOverCents: 5000, minSubtotalCents: 1000 },
        { id: 'tiers', zoneId: 'us', name: 'By subtotal', kind: 'price_tiers', tiers: [{ upTo: 5000, amountCents: 500 }] },
        { id: 'live', zoneId: 'us', name: 'Carrier', kind: 'carrier', carrier: { services: [], fallbackRateId: 'free' } },
      ],
    }
    render(<ShippingSettingsCard hostId="host-1" />)
    await act(async () => undefined)

    const [flatPrice, tierPrice] = screen.getAllByLabelText('Price ($)')
    // Mid-typing, the trailing dot stays on screen.
    expect(typeKeys(flatPrice, '7.')).toBe('7.')
    expect(typeKeys(flatPrice, '7.95')).toBe('7.95')
    expect(typeKeys(screen.getByLabelText('Free at subtotal ($)'), '49.50')).toBe('49.50')
    expect(typeKeys(screen.getByLabelText('Minimum order price ($)'), '10.25')).toBe('10.25')
    expect(typeKeys(screen.getByLabelText('Maximum order price ($)'), '99.99')).toBe('99.99')
    expect(typeKeys(screen.getByLabelText('Up to subtotal ($)'), '25.5')).toBe('25.5')
    expect(typeKeys(tierPrice, '3.25')).toBe('3.25')
    expect(typeKeys(screen.getByLabelText('Markup (%)'), '7.5')).toBe('7.5')
    expect(typeKeys(screen.getByLabelText('Handling fee ($)'), '1.50')).toBe('1.50')

    fireEvent.click(screen.getByRole('button', { name: 'Save shipping settings' }))
    const { setDoc } = jest.requireMock('firebase/firestore') as { setDoc: jest.Mock }
    await waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1))
    const [free, tiers, live] = setDoc.mock.calls[0][1].shipping.rates
    expect(free).toMatchObject({ amountCents: 795, freeOverCents: 4950, minSubtotalCents: 1025, maxSubtotalCents: 9999 })
    expect(tiers.tiers[0]).toEqual({ upTo: 2550, amountCents: 325 })
    expect(live.carrier).toMatchObject({ markupPct: 7.5, handlingCents: 150 })
  })
})
