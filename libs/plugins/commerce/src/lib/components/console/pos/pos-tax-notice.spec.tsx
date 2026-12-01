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

import { render, screen } from '@testing-library/react'

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useStoreSettingsHref: (_hostId: string, page: string) => `/acme/hosts/shop/products/${page}`,
}))

import PosTaxNotice from './pos-tax-notice.component'

describe('PosTaxNotice (AGL-4061)', () => {
  it('draws nothing once the store has decided, or when the server does not say', () => {
    const { container, rerender } = render(<PosTaxNotice hostId="h" taxDecided canDecideTax />)
    expect(container.textContent).toBe('')
    rerender(<PosTaxNotice hostId="h" taxDecided={undefined} canDecideTax />)
    expect(container.textContent).toBe('')
  })

  it('offers "Decide sales tax", to Products → Taxes, to someone who may decide', () => {
    render(<PosTaxNotice hostId="h" taxDecided={false} canDecideTax />)
    expect(screen.getByText(/has not set up sales tax yet/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Decide sales tax' }).getAttribute('href')).toBe(
      '/acme/hosts/shop/products/taxes',
    )
  })

  it('asks anyone else to fetch the store owner, with no link', () => {
    render(<PosTaxNotice hostId="h" taxDecided={false} canDecideTax={false} />)
    expect(screen.getByText(/Ask the store owner to set up sales tax\./)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says the register’s own refusal when the store decided on something it can’t take in person', () => {
    const refusal = 'This store uses automatic tax, which the register can’t calculate for an in-person sale.'
    const { rerender } = render(<PosTaxNotice hostId="h" taxDecided canDecideTax taxRefusal={refusal} />)
    expect(screen.getByText(refusal)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Decide sales tax' })).toBeTruthy()
    rerender(<PosTaxNotice hostId="h" taxDecided canDecideTax={false} taxRefusal={refusal} />)
    expect(screen.getByText(refusal)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
