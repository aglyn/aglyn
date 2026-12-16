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

import type { CollectionFieldDefinition } from '@aglyn/aglyn/app-utils/collection-fields'
import { act, fireEvent, render, screen } from '@testing-library/react'
import CollectionFieldsEditor, {
  collectionFieldRowProblem,
} from '../components/content/collection-fields-editor.component'
import EntryCustomFields, {
  customFieldsEditorStateFor,
  customFieldsPayloadFrom,
  customFieldValueProblem,
} from '../components/content/entry-custom-fields.component'

const FIELDS: CollectionFieldDefinition[] = [
  { name: 'raceClass', label: 'Class', type: 'text' },
  { name: 'laps', label: 'Laps', type: 'number' },
  { name: 'gatesOpen', label: 'Gates open', type: 'date' },
  { name: 'sponsorLogo', label: 'Sponsor logo', type: 'image' },
]

describe('collection entry fields in the console (AGL-4292 follow-up)', () => {
  it('a row needs a label and a free, valid name', () => {
    expect(collectionFieldRowProblem({ name: 'laps', label: '' }, [])).toMatch(/label/)
    expect(collectionFieldRowProblem({ name: 'url', label: 'Link' }, [])).toMatch(/built-in/)
    expect(collectionFieldRowProblem({ name: 'laps', label: 'Laps' }, [{ name: 'laps' }])).toMatch(
      /already/,
    )
    expect(collectionFieldRowProblem({ name: 'laps', label: 'Laps' }, [])).toBeUndefined()
  })

  it('adds a field named from its label and saves the list', async () => {
    const onSave = jest.fn()
    render(<CollectionFieldsEditor value={[]} collectionSlug="races" onSave={onSave} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add field' }))
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'Race class' } })
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('raceClass')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save fields' }))
    })
    expect(onSave).toHaveBeenCalledWith([
      { name: 'raceClass', label: 'Race class', type: 'text' },
    ])
  })

  it('keeps a saved field name fixed', () => {
    render(<CollectionFieldsEditor value={FIELDS.slice(0, 1)} onSave={jest.fn()} />)
    expect((screen.getByLabelText('Name') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Save fields' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('round-trips an entry: stored values in, typed payload out, blanks deleted', () => {
    const state = customFieldsEditorStateFor({ laps: 12, raceClass: 'Pro', junk: { a: 1 } })
    expect(state).toEqual({ laps: '12', raceClass: 'Pro' })
    expect(
      customFieldsPayloadFrom({ ...state, gatesOpen: '2027-03-06', raceClass: '' }, FIELDS),
    ).toEqual({ raceClass: null, laps: 12, gatesOpen: '2027-03-06', sponsorLogo: null })
    expect(customFieldValueProblem(FIELDS[1], 'twelve')).toMatch(/number/)
    expect(customFieldValueProblem(FIELDS[1], '12')).toBeUndefined()
  })

  it('draws one input per field with its token, and a library button for images', () => {
    const onChange = jest.fn()
    const onChooseImage = jest.fn()
    render(
      <EntryCustomFields
        definitions={FIELDS}
        value={{ laps: '3' }}
        onChange={onChange}
        onChooseImage={onChooseImage}
      />,
    )
    expect(screen.getByText('{{entry.laps}}')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Laps'), { target: { value: '4' } })
    expect(onChange).toHaveBeenCalledWith({ laps: '4' })
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }))
    expect(onChooseImage).toHaveBeenCalledWith('sponsorLogo')
  })
})
