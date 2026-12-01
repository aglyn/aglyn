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

import { fireEvent, render, screen } from '@testing-library/react'
import NewStoreTaxQuestion from './new-store-tax-question.component'

function last(answer: jest.Mock) {
  return answer.mock.calls[answer.mock.calls.length - 1]
}

describe('NewStoreTaxQuestion (AGL-4061)', () => {
  it('asks with nothing chosen, and hands over no answer until one is chosen', () => {
    const answer = jest.fn()
    render(<NewStoreTaxQuestion orgId="org-1" answer={answer} />)
    expect(screen.getByText('Do you charge sales tax?')).toBeTruthy()
    for (const radio of screen.getAllByRole('radio')) expect((radio as HTMLInputElement).checked).toBe(false)
    expect(last(answer)).toEqual(['commerce', null])
    expect(screen.getByText(/decide in Products → Taxes before your first sale/)).toBeTruthy()
  })

  it('hands over No and Stripe Tax as chosen', () => {
    const answer = jest.fn()
    render(<NewStoreTaxQuestion orgId="org-1" answer={answer} />)
    fireEvent.click(screen.getByRole('radio', { name: /^No/ }))
    expect(last(answer)).toEqual(['commerce', expect.objectContaining({ choice: 'none' })])
    fireEvent.click(screen.getByRole('radio', { name: /^Stripe Tax/ }))
    expect(last(answer)).toEqual(['commerce', expect.objectContaining({ choice: 'stripe' })])
  })

  it('hands over a fixed rate only once it can be saved, and says what is missing', () => {
    const answer = jest.fn()
    render(<NewStoreTaxQuestion orgId="org-1" answer={answer} />)
    fireEvent.click(screen.getByRole('radio', { name: /^A fixed rate/ }))
    expect(last(answer)).toEqual(['commerce', null])
    const rate = screen.getByRole('textbox', { name: 'Rate %' })
    fireEvent.change(rate, { target: { value: '8.25' } })
    fireEvent.blur(rate)
    expect(screen.getByText('Enter the two-letter country code, like US.')).toBeTruthy()
    expect(last(answer)).toEqual(['commerce', null])
    fireEvent.change(screen.getByRole('textbox', { name: 'Country' }), { target: { value: 'us' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'State' }), { target: { value: 'tx' } })
    expect(last(answer)).toEqual(['commerce', { choice: 'manual', pct: '8.25', country: 'US', state: 'TX' }])
  })

  it('takes its answer back when it goes away', () => {
    const answer = jest.fn()
    const { unmount } = render(<NewStoreTaxQuestion orgId="org-1" answer={answer} />)
    fireEvent.click(screen.getByRole('radio', { name: /^No/ }))
    unmount()
    expect(last(answer)).toEqual(['commerce', null])
  })
})
