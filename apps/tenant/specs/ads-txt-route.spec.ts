/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it
 * is silently ignored, and the route handler needs real `Request`/`Response`.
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
 * `/app-ads.txt` and `/ads.txt`, at the route boundary.
 *
 * Done means: a site owner pastes lines into Setup → SEO, and
 * `GET /app-ads.txt` on the site answers exactly those lines, 200, as plain text.
 * The builder's tidying is unit-tested in `libs/aglyn`; this is about what
 * the route decides around it — which file, which site, and when to 404.
 */
export {}

const mockHost: {
  record: Record<string, unknown> | null
  error: unknown
} = { record: null, error: null }

let mockLockdownRefusal: Response | null = null

jest.mock('../utils/get-host', () => ({
  __esModule: true,
  default: async () => ({ host: mockHost.record, error: mockHost.error }),
}))

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  visitorContentRefusal: async () => mockLockdownRefusal,
}))

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { GET } = require('../app/api/ads-txt/route')

const ADMOB = 'google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0'

/** A request as the middleware forwards it: host and file as headers. */
function rewritten(file: string, host = 'demo'): Request {
  return new Request('https://demo.aglyn.app/app-ads.txt', {
    headers: {
      host: 'demo.aglyn.app',
      'x-aglyn-tenant-host': host,
      'x-aglyn-ads-txt': file,
    },
  })
}

beforeEach(() => {
  mockHost.record = {
    $id: 'host-demo',
    seo: { appAdsTxt: `${ADMOB}\r\n`, adsTxt: 'example.com, 1, RESELLER' },
  }
  mockHost.error = null
  mockLockdownRefusal = null
})

describe('GET /app-ads.txt', () => {
  it('answers exactly the pasted lines, 200, as cacheable plain text', async () => {
    const response = await GET(rewritten('app-ads'))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(`${ADMOB}\n`)
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8')
    expect(response.headers.get('Cache-Control')).toBe(
      's-maxage=300, stale-while-revalidate=3600',
    )
  })

  it('serves /ads.txt from its own field', async () => {
    const response = await GET(rewritten('ads'))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('example.com, 1, RESELLER\n')
  })

  it('404s a site that has no text for the file', async () => {
    mockHost.record = { $id: 'host-demo', seo: { appAdsTxt: '  \n' } }
    expect((await GET(rewritten('app-ads'))).status).toBe(404)
    expect((await GET(rewritten('ads'))).status).toBe(404)
  })

  it('still serves for a site that discourages search engines', async () => {
    // An ad network checking a seller list is not indexing the site.
    ;(mockHost.record as any).seo.discourageSearchEngines = true
    expect((await GET(rewritten('app-ads'))).status).toBe(200)
  })

  it('refuses while the site is locked down', async () => {
    // The public path of a locked host never reaches here; a direct
    // `/api/ads-txt?host=` call does, because the matcher excludes `/api`.
    mockLockdownRefusal = new Response('locked', { status: 423 })
    expect((await GET(rewritten('app-ads'))).status).toBe(423)
  })

  it('404s an unresolvable site, an unnamed site and an unknown file', async () => {
    expect((await GET(rewritten('robots'))).status).toBe(404)
    expect((await GET(new Request('https://demo.aglyn.app/api/ads-txt'))).status).toBe(404)
    mockHost.record = null
    expect((await GET(rewritten('app-ads'))).status).toBe(404)
  })

  it('takes the host and file from the query on a direct call', async () => {
    const response = await GET(
      new Request('https://demo.aglyn.app/api/ads-txt?host=demo&file=app-ads'),
    )
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(`${ADMOB}\n`)
  })
})
