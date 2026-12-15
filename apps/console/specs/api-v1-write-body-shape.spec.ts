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

import type { ApiV1Context } from '../utils/api-v1'
import { serveApiV1 } from '../utils/api-v1-service'

/**
 * A write whose body is not an object, or an update that names no field, is
 * answered 400 by `serveApiV1` (the function `/api/v1` and `/api/mcp` both
 * call) before any handler runs. It used to read as `{}`, and an update of
 * `{}` answered 200 with the record unchanged: callers believed a stage move
 * had landed when nothing was written.
 *
 * The Firestore here throws on any use, which proves the refusal comes before
 * a handler touches data.
 */
const untouchable = new Proxy(
  {},
  {
    get() {
      throw new Error('a refused write must not reach Firestore')
    },
  },
) as FirebaseFirestore.Firestore

const context: ApiV1Context = {
  orgId: 'org-1',
  keyId: 'key-1',
  keyName: 'Body shape check',
  credential: 'api_key',
  scopes: ['crm:write', 'crm:read'],
  org: { plan: 'pro' } as ApiV1Context['org'],
  firestore: untouchable,
  headers: { 'X-RateLimit-Limit': '120' },
} as ApiV1Context

const send = (method: string, segments: string[], body: string) =>
  serveApiV1(
    new Request(`https://app.example.com/api/v1/${segments.join('/')}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body,
    }),
    context,
    segments,
  )

describe('a write body that is not an object is a 400 on every write endpoint', () => {
  it.each([
    ['PATCH', ['deals', 'd1']],
    ['PATCH', ['contacts', 'c1']],
    ['PATCH', ['companies', 'co1']],
    ['POST', ['activities']],
  ])('%s /v1/%s with body sent as a JSON string', async (method, segments) => {
    const response = await send(method, segments, JSON.stringify(JSON.stringify({ stageId: 'lost' })))
    expect(response.status).toBe(400)
    expect(response.headers.get('X-RateLimit-Limit')).toBe('120')
    const { error } = await response.json()
    expect(error).toMatchObject({ type: 'bad_request', code: 'validation_failed' })
    expect(error.fields.body).toMatch(/^Must be an object, not a JSON string/)
  })

  it('refuses an array body the same way', async () => {
    const response = await send('POST', ['activities'], '[{"kind":"note"}]')
    expect(response.status).toBe(400)
    expect((await response.json()).error.fields).toEqual({ body: 'Must be an object' })
  })

  it('refuses an update with no field to change, rather than answering 200', async () => {
    for (const body of ['{}', '']) {
      const response = await send('PATCH', ['deals', 'd1'], body)
      expect(response.status).toBe(400)
      expect((await response.json()).error.fields).toEqual({
        body: 'Must name at least one field to change',
      })
    }
  })
})
