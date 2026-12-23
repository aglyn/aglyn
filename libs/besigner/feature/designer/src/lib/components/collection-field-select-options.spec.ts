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

import { FieldComponentType } from '@aglyn/aglyn'
import {
  collectionFieldSelectOptions,
  resolveAttributeField,
} from './element-props-form.component'

const BASE = [
  { value: 'collection', label: 'Collection order' },
  { value: 'title', label: 'Title' },
]
const FIELDS = {
  races: [
    { name: 'laps', label: 'Laps', type: 'number' },
    { name: 'raceClass', label: 'Class', type: 'text' },
  ],
  blog: [
    { name: 'readingTime', label: 'Reading time', type: 'number' },
    { name: 'laps', label: 'Laps (again)', type: 'number' },
  ],
}

describe('Sort by lists the collection’s own fields (AGL-4292 follow-up)', () => {
  it('appends the named collection’s fields after the built-ins', () => {
    expect(collectionFieldSelectOptions(BASE, FIELDS, 'races', '')).toEqual([
      ...BASE,
      { value: 'laps', label: 'Laps' },
      { value: 'raceClass', label: 'Class' },
    ])
  })

  it('a blank collection (a list template) offers every collection’s fields once', () => {
    expect(
      collectionFieldSelectOptions(BASE, FIELDS, '', '').map((option) => option.value),
    ).toEqual(['collection', 'title', 'laps', 'raceClass', 'readingTime'])
  })

  it('keeps a stored name the collection no longer declares', () => {
    expect(collectionFieldSelectOptions(BASE, FIELDS, 'races', 'gone').at(-1)).toEqual({
      value: 'gone',
      label: 'gone (not a field of this collection)',
    })
  })

  it('resolveAttributeField applies it to a Select that asks for it', () => {
    const field = resolveAttributeField(
      {
        name: 'sortBy',
        component: FieldComponentType.SELECT,
        options: BASE,
        collectionFieldOptions: true,
      },
      { values: { collectionSlug: 'races' }, collectionFields: FIELDS },
    )
    expect(field['options'].map((option: any) => option.value)).toEqual([
      'collection',
      'title',
      'laps',
      'raceClass',
    ])
  })
})
