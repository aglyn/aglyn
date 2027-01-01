/**
 * @jest-environment node
 *
 * @license
 * Copyright 2027 Aglyn LLC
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

import { GET, POST } from './route'

const PAGE = '<html><head><script src="handler.js"></script></head></html>'
const fetchMock = jest.fn()

describe('/api/auth/firebase-handler (AGL-4355)', () => {
  const realFetch = global.fetch
  const project = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID
  beforeEach(() => {
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'demo'
    fetchMock.mockReset().mockResolvedValue(
      new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8' } }),
    )
    global.fetch = fetchMock as never
  })
  afterAll(() => {
    global.fetch = realFetch
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = project
  })

  it('passes a SAML answer on as it came and marks the page', async () => {
    const body = 'SAMLResponse=a%2Bb%3D&RelayState=r'
    const response = await POST(
      new Request('https://auth.example.com/__/auth/handler', {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
      }),
    )
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://demo.firebaseapp.com/__/auth/handler')
    expect(init).toMatchObject({ method: 'POST', body })
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.text()).toContain('__aglynSaml = true')
  })

  it('serves the guarded page on a GET and sends no query upstream', async () => {
    const response = await GET(
      new Request('https://auth.example.com/__/auth/handler?apiKey=k&code=secret'),
    )
    expect(fetchMock.mock.calls[0][0]).toBe('https://demo.firebaseapp.com/__/auth/handler')
    expect(await response.text()).toContain('__aglynSaml = false')
  })

  it('answers 502 when Firebase does not', async () => {
    jest.spyOn(console, 'error').mockImplementationOnce(() => undefined)
    fetchMock.mockRejectedValueOnce(new Error('down'))
    expect((await GET(new Request('https://auth.example.com/'))).status).toBe(502)
  })
})
