/**
 * @jest-environment node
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
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Timestamp } from 'firebase-admin/firestore'
import { refuseMalformedWriteBody, serialize, writeBodyProblem } from './api-v1-kit'

const ISO = '2026-11-19T12:00:00.000Z'

describe('serialize (AGL-4235)', () => {
  it('gives a Timestamp as its ISO string', () => {
    expect(serialize(Timestamp.fromDate(new Date(ISO)))).toBe(ISO)
  })

  it('gives a plain Date as its ISO string, never an empty object', () => {
    expect(serialize(new Date(ISO))).toBe(ISO)
  })

  it('gives a Date nested in an object or an array as its ISO string', () => {
    expect(serialize({ updatedAt: new Date(ISO), seo: { at: new Date(ISO) } })).toEqual({ updatedAt: ISO, seo: { at: ISO } })
    expect(serialize([new Date(ISO), { at: new Date(ISO) }])).toEqual([ISO, { at: ISO }])
  })

  it('gives an invalid Date as null rather than throwing', () => {
    expect(serialize(new Date('not a date'))).toBeNull()
    expect(serialize({ at: new Date(Number.NaN) })).toEqual({ at: null })
  })

  it('leaves plain values as they are', () => {
    expect(serialize({ name: 'About', order: 2, live: true, none: null })).toEqual({ name: 'About', order: 2, live: true, none: null })
    expect(serialize(undefined)).toBeUndefined()
  })
})

describe('a write body that is not an object is refused, never read as {}', () => {
  it('refuses a JSON string holding an object, and says it was sent as text', () => {
    const raw = JSON.stringify(JSON.stringify({ stageId: 'lost' }))
    expect(writeBodyProblem('PATCH', raw)).toMatch(/^Must be an object, not a JSON string/)
    expect(writeBodyProblem('POST', raw)).toMatch(/^Must be an object, not a JSON string/)
  })

  it('refuses any other JSON that is not an object', () => {
    for (const raw of ['"lost"', '[]', '[{"stageId":"lost"}]', '42', 'true', 'null']) {
      expect(writeBodyProblem('PATCH', raw)).toBe('Must be an object')
    }
  })

  it('refuses a body that is not JSON at all', () => {
    expect(writeBodyProblem('PATCH', '{stageId: lost}')).toBe('Must be a JSON object')
  })

  it('refuses an update that names no field, empty or {}', () => {
    expect(writeBodyProblem('PATCH', '')).toBe('Must name at least one field to change')
    expect(writeBodyProblem('PATCH', '{}')).toBe('Must name at least one field to change')
    expect(writeBodyProblem('patch', ' {} ')).toBe('Must name at least one field to change')
  })

  it('lets an empty POST through: an action may take no body', () => {
    expect(writeBodyProblem('POST', '')).toBeNull()
    expect(writeBodyProblem('POST', '{}')).toBeNull()
  })

  it('passes an object body, and never reads a GET or a DELETE', () => {
    expect(writeBodyProblem('PATCH', '{"stageId":"lost"}')).toBeNull()
    expect(writeBodyProblem('GET', '"x"')).toBeNull()
    expect(writeBodyProblem('DELETE', '')).toBeNull()
  })
})

describe('refuseMalformedWriteBody', () => {
  const patch = (body: string, type = 'application/json') =>
    new Request('https://app.example.com/api/v1/deals/d1', {
      method: 'PATCH',
      headers: type ? { 'content-type': type } : {},
      body,
    })

  it('answers 400 validation_failed naming field `body`, with the caller headers', async () => {
    const response = await refuseMalformedWriteBody(
      patch(JSON.stringify('{"stageId":"lost"}')),
      { 'X-RateLimit-Limit': '120' },
    )
    expect(response?.status).toBe(400)
    expect(response?.headers.get('X-RateLimit-Limit')).toBe('120')
    const { error } = await (response as Response).json()
    expect(error.code).toBe('validation_failed')
    expect(error.fields.body).toMatch(/^Must be an object/)
  })

  it('leaves the body readable for the handler when it passes', async () => {
    const request = patch('{"stageId":"lost"}')
    expect(await refuseMalformedWriteBody(request)).toBeNull()
    expect(await request.json()).toEqual({ stageId: 'lost' })
  })

  it('does not read a body sent as something other than JSON', async () => {
    expect(await refuseMalformedWriteBody(patch('"x"', 'multipart/form-data; boundary=b'))).toBeNull()
  })
})
