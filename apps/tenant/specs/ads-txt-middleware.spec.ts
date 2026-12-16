/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it
 * is silently ignored, and `NextRequest`/`NextResponse` need real web globals.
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

/**
 * `/app-ads.txt` and `/ads.txt` reach `/api/ads-txt` from the edge.
 *
 * Both paths are shaped `name.ext`, which the catch-all matcher refuses, so
 * each needs its own matcher entry AND its own rewrite; either missing is a
 * 404 on every site. The file asked for travels as a HEADER, because a
 * rewrite target's query does not reach the handler (AGL-1501).
 *
 * `hostVerdict` memoizes per isolate, so every case uses a DISTINCT host.
 */

const TENANT_DEMO_HOST = 'localhost:4500'

const originalFetch = global.fetch

beforeAll(() => {
  global.fetch = (async () =>
    new Response(
      JSON.stringify({
        locked: false,
        attribution: true,
        overQuota: false,
        contained: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof global.fetch
})
afterAll(() => {
  global.fetch = originalFetch
  delete process.env.AGLYN_TENANT_DEMO
})

import { NextRequest } from 'next/server'
import { config, middleware } from '../middleware'

beforeEach(() => {
  jest.restoreAllMocks()
  jest.spyOn(console, 'debug').mockImplementation(() => undefined)
})

async function run(host: string, path: string): Promise<Response> {
  process.env.AGLYN_TENANT_DEMO = host
  const req = new NextRequest(
    new Request(`http://${TENANT_DEMO_HOST}${path}`, {
      headers: { host: TENANT_DEMO_HOST },
    }),
  )
  return (await middleware(req, {} as never)) as Response
}

describe('ad seller files at the edge', () => {
  it('lists both paths in the matcher', () => {
    expect(config.matcher).toEqual(
      expect.arrayContaining(['/ads.txt', '/app-ads.txt']),
    )
  })

  it.each([
    ['ads-app', '/app-ads.txt', 'app-ads'],
    ['ads-web', '/ads.txt', 'ads'],
  ])('rewrites %s %s to /api/ads-txt, naming the file', async (host, path, file) => {
    const response = await run(host, path)
    const rewrite = response.headers.get('x-middleware-rewrite') ?? ''
    expect(new URL(rewrite).pathname).toBe('/api/ads-txt')
    expect(response.headers.get('x-middleware-request-x-aglyn-ads-txt')).toBe(file)
    expect(response.headers.get('x-middleware-request-x-aglyn-tenant-host')).toBe(host)
  })

  it('leaves robots.txt on its own route', async () => {
    const response = await run('ads-robots', '/robots.txt')
    const rewrite = response.headers.get('x-middleware-rewrite') ?? ''
    expect(new URL(rewrite).pathname).toBe('/api/robots')
    expect(response.headers.get('x-middleware-request-x-aglyn-ads-txt')).toBeNull()
  })
})
