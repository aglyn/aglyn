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

import { readFormSubmit } from './embed-handoff'

describe('form.submit: reading the payload', () => {
  it('refuses a form the block does not allow', () => {
    expect(readFormSubmit({ formId: 'other', fields: { a: 'b' } }, 'f1')).toEqual({ ok: false, error: 'not-allowed' })
  })

  it('refuses a payload with nothing to send', () => {
    expect(readFormSubmit({ formId: 'f1' }, 'f1')).toEqual({ ok: false, error: 'invalid' })
  })

  it('refuses internal field names and files that are not files', () => {
    expect(readFormSubmit({ formId: 'f1', fields: { __formFile: 'x' } }, 'f1')).toEqual({ ok: false, error: 'invalid' })
    expect(readFormSubmit({ formId: 'f1', files: { Logos: 'not a file' } }, 'f1')).toEqual({ ok: false, error: 'invalid' })
  })

  it('refuses an answer past the submit route’s limit', () => {
    expect(readFormSubmit({ formId: 'f1', fields: { Notes: 'x'.repeat(2001) } }, 'f1')).toEqual({ ok: false, error: 'invalid' })
  })

  it('takes files by field, names an unnamed one, and answers the field with the names', () => {
    const logo = new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' })
    const canvas = new Blob(['png'], { type: 'image/png' })
    const read = readFormSubmit({ formId: 'f1', fields: { 'Kit #': 1042 }, files: { Logos: [logo, canvas] } }, 'f1')
    expect(read).toMatchObject({ ok: true })
    if (!('value' in read)) throw new Error('expected a value')
    expect(read.value.fields).toEqual({ 'Kit #': '1042', Logos: 'logo.svg, file-2.png' })
    expect(read.value.files.map((entry) => [entry.field, entry.file.name])).toEqual([
      ['Logos', 'logo.svg'],
      ['Logos', 'file-2.png'],
    ])
  })
})

describe('fieldWords', () => {
  it('reads a field key as words in the confirm sheet', async () => {
    const { fieldWords } = await import('./embed-handoff-prepare')
    expect(fieldWords('kitDetails')).toBe('Kit details')
    expect(fieldWords('logo_rights')).toBe('Logo rights')
    expect(fieldWords('notes')).toBe('Notes')
    expect(fieldWords('Kit #')).toBe('Kit #')
    expect(fieldWords('Your name')).toBe('Your name')
  })
})
