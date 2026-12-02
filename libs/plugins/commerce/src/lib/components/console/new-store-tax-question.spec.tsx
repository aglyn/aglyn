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
    expect(last(answer)).toEqual(['commerce', null, null])
    expect(screen.getByText(/decide in Products → Taxes before your first sale/)).toBeTruthy()
  })

  it('hands over No and Stripe Tax as chosen', () => {
    const answer = jest.fn()
    render(<NewStoreTaxQuestion orgId="org-1" answer={answer} />)
    fireEvent.click(screen.getByRole('radio', { name: /^No/ }))
    expect(last(answer)).toEqual(['commerce', { choice: 'none' }, null])
    fireEvent.click(screen.getByRole('radio', { name: /^Stripe Tax/ }))
    expect(last(answer)).toEqual(['commerce', { choice: 'stripe' }, null])
  })

  it('hands over a fixed rate still being typed with what is missing, so the create is held, not made without it', () => {
    const answer = jest.fn()
    render(<NewStoreTaxQuestion orgId="org-1" answer={answer} />)
    fireEvent.click(screen.getByRole('radio', { name: /^A fixed rate/ }))
    expect(last(answer)).toEqual([
      'commerce',
      expect.objectContaining({ choice: 'manual' }),
      'Enter a rate above 0 and up to 100, like 8.25.',
    ])
    const rate = screen.getByRole('textbox', { name: 'Rate %' })
    fireEvent.change(rate, { target: { value: '8.25' } })
    fireEvent.blur(rate)
    expect(screen.getByText('Enter the two-letter country code, like US.')).toBeTruthy()
    expect(last(answer)).toEqual([
      'commerce',
      expect.objectContaining({ choice: 'manual', pct: '8.25' }),
      'Enter the two-letter country code, like US.',
    ])
    fireEvent.change(screen.getByRole('textbox', { name: 'Country' }), { target: { value: 'us' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'State' }), { target: { value: 'tx' } })
    expect(last(answer)).toEqual(['commerce', { choice: 'manual', pct: '8.25', country: 'US', state: 'TX' }, null])
  })

  it('keeps its answer with the shell when it goes away, and starts from it when drawn again', () => {
    const answer = jest.fn()
    const { unmount } = render(<NewStoreTaxQuestion orgId="org-1" answer={answer} />)
    fireEvent.click(screen.getByRole('radio', { name: /^A fixed rate/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Rate %' }), { target: { value: '8.25' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Country' }), { target: { value: 'US' } })
    const handed = last(answer)[1]
    const calls = answer.mock.calls.length
    unmount()
    expect(answer.mock.calls.length).toBe(calls)
    render(<NewStoreTaxQuestion orgId="org-1" answer={answer} answered={() => handed} />)
    expect((screen.getByRole('radio', { name: /^A fixed rate/ }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByRole('textbox', { name: 'Rate %' }) as HTMLInputElement).value).toBe('8.25')
    expect((screen.getByRole('textbox', { name: 'Country' }) as HTMLInputElement).value).toBe('US')
    expect(last(answer)).toEqual(['commerce', { choice: 'manual', pct: '8.25', country: 'US', state: '' }, null])
  })
})
