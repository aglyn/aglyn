/**
 * @jest-environment jsdom
 */
/**
 * @jest-environment node
 *
 * Must stay the FIRST block comment in the file — Jest reads the pragma only
 * from the opening docblock, so a license header above it silently leaves the
 * suite on jsdom.
 *
 * @license
 * Copyright 2026 Aglyn LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *

/**
 * The announcement bar's fields (AGL-4292): following the next event is a
 * plain choice of collection, its fields are buttons rather than typed
 * tokens, nothing-coming-up is a choice between other text and hiding, every
 * field has a full row, and the colours are the Besigner's colour picker.
 */

import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import type { HostAnnouncementBar } from '@aglyn/aglyn'
import { overlayCopyTokensShownAsTyped } from '../model/overlay-copy'
import AnnouncementBarFields from './announcement-bar-fields.component'

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => ({}),
  useFirestoreDoc: () => ({ data: undefined }),
  useFirestoreCollection: () => ({
    data: [
      { $id: 'c1', slug: 'races', name: 'Races', schemaType: 'SportsEvent' },
      { $id: 'c2', slug: 'blog', name: 'Blog', schemaType: 'BlogPosting' },
    ],
    status: 'success',
  }),
}))
jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: () => 'collections',
  query: (path: string) => path,
  limit: () => undefined,
  doc: () => ({}),
}))

const COPY = {
  editable: (text?: string) => text ?? '',
  stored: (text?: string) => text,
  storedWithin: (text?: string) => text ?? '',
  preview: (text?: string) => text ?? '',
  shownAsTyped: (text?: string) => overlayCopyTokensShownAsTyped(text, {}, null),
  pending: () => false,
}

let latest: Partial<HostAnnouncementBar> = {}
function Harness(props: { initial?: Partial<HostAnnouncementBar> }) {
  const [value, setValue] = useState<Partial<HostAnnouncementBar>>(props.initial ?? {})
  latest = value
  return (
    <AnnouncementBarFields
      hostId="host-1"
      host={null}
      value={value}
      onChange={(patch) => setValue((previous) => ({ ...previous, ...patch }))}
      copy={COPY}
    />
  )
}

const pick = (label: string, option: string) => {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }))
  const listbox = screen.getAllByRole('listbox').at(-1) as HTMLElement
  fireEvent.click(within(listbox).getByText(option))
}

describe('AnnouncementBarFields (AGL-4292)', () => {
  it('offers only event collections to follow, and starts the text from the event', () => {
    render(<Harness />)
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Follow the next event' }))
    const options = within(screen.getByRole('listbox'))
    expect(options.queryByText('Blog')).toBeNull()
    fireEvent.click(options.getByText('Races'))

    expect(latest.nextEventCollection).toBe('races')
    expect(latest.text).toBe('Next: {{next.races.title}} · {{next.races.eventDates}}')
    // A next-event token is not flagged as something a visitor would read.
    expect(screen.queryByText(/would show as typed|shown as typed/i)).toBeNull()
    expect(screen.getByText("Leave empty to link to the event's own page.")).toBeTruthy()
  })

  it('adds event fields with a click, not typed tokens', () => {
    render(<Harness initial={{ nextEventCollection: 'races', text: 'Next:' }} />)
    fireEvent.click(screen.getByText('Venue'))
    expect(latest.text).toBe('Next: {{next.races.eventVenue}}')
  })

  it('shows other text, or hides the bar, while nothing is coming up', () => {
    render(<Harness initial={{ nextEventCollection: 'races', text: 'x' }} />)
    // Hidden until the owner says otherwise.
    expect(screen.queryByLabelText('Text while nothing is coming up')).toBeNull()
    pick('When nothing is coming up', 'Show other text')
    expect(latest.noEventText).toBe('More events coming soon')
    fireEvent.change(screen.getByLabelText('Text while nothing is coming up'), {
      target: { value: 'Season starts in March' },
    })
    expect(latest.noEventText).toBe('Season starts in March')
    pick('When nothing is coming up', 'Hide the bar')
    expect(latest.noEventText).toBe('')
  })

  it('gives the text and the link a full row each, so nothing is cut off', () => {
    render(<Harness initial={{ href: 'https://example.com/a/very/long/link/that/used/to/be/cut/off' }} />)
    for (const label of ['Text', 'Link (optional)']) {
      const control = screen.getByLabelText(label).closest('.MuiFormControl-root')
      expect(control?.className).toContain('MuiFormControl-fullWidth')
    }
  })

  it('picks colours with the colour picker, swatch and all', () => {
    render(<Harness initial={{ backgroundColor: '#111827' }} />)
    const background = screen.getByLabelText('Background') as HTMLInputElement
    expect(background.value).toBe('#111827')
    // The picker's swatch button sits in the field, as in the Besigner.
    const control = background.closest('.MuiFormControl-root') as HTMLElement
    expect(within(control).getByRole('button')).toBeTruthy()
    fireEvent.change(background, { target: { value: '#ff0000' } })
    expect(latest.backgroundColor).toBe('#ff0000')
  })
})
