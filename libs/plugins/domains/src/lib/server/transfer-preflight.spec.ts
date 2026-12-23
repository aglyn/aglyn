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

import { resetTransferPreflightCache, transferPreflight } from './transfer-preflight'

const NOW = Date.parse('2026-12-17T12:00:00Z')
const DAY = 24 * 60 * 60 * 1000

const BOOTSTRAP = { services: [[['com', 'net'], ['https://rdap.example-registry.test/v1/']]] }

/** A fetch answering IANA's bootstrap, the registry's RDAP and DNS over HTTPS. */
function fakeFetch(rdap: unknown, ds: unknown = { Status: 0, Answer: [] }) {
  const seen: string[] = []
  const impl = (async (url: string) => {
    seen.push(url)
    const answer = (status: number, body: unknown) =>
      ({ ok: status === 200, status, json: async () => body }) as Response
    if (url.startsWith('https://data.iana.org/')) return answer(200, BOOTSTRAP)
    if (url.startsWith('https://rdap.example-registry.test/')) {
      return rdap === null ? answer(503, {}) : answer(200, rdap)
    }
    if (url.startsWith('https://cloudflare-dns.com/')) return ds === null ? answer(503, {}) : answer(200, ds)
    return answer(404, {})
  }) as unknown as typeof fetch
  return { impl, seen }
}

const record = (overrides: Record<string, unknown> = {}) => ({
  status: ['active'],
  events: [{ eventAction: 'registration', eventDate: new Date(NOW - 900 * DAY).toISOString() }],
  secureDNS: { delegationSigned: false },
  ...overrides,
})

const check = (fetchImpl: typeof fetch, domain = 'testbakery.com') =>
  transferPreflight(domain, { fetchImpl, nowMs: NOW })

beforeEach(() => resetTransferPreflightCache())

describe('what the registry shows before a transfer is charged (AGL-4316)', () => {
  it('lets an unlocked, unsigned, long-held name through', async () => {
    const { impl, seen } = fakeFetch(record())
    expect(await check(impl)).toEqual({ ok: 'yes' })
    expect(seen).toContain('https://rdap.example-registry.test/v1/domain/testbakery.com')
  })

  it('refuses a name whose delegation is signed (DNSSEC on)', async () => {
    const { impl } = fakeFetch(record({ secureDNS: { delegationSigned: true } }))
    expect(await check(impl)).toEqual({ ok: 'no', code: 'dnssec' })
  })

  it('reads a DS record at the parent when the registry does not say', async () => {
    const { impl, seen } = fakeFetch(record({ secureDNS: undefined }), { Status: 0, Answer: [{ type: 43, data: '2371 13 2 ABCD' }] })
    expect(await check(impl)).toEqual({ ok: 'no', code: 'dnssec' })
    expect(seen.some((url) => url.includes('type=DS'))).toBe(true)
  })

  it.each([['client transfer prohibited'], ['clientTransferProhibited'], ['server transfer prohibited']])(
    'refuses a locked name (%s)',
    async (status) => {
      const { impl } = fakeFetch(record({ status: ['active', status] }))
      expect(await check(impl)).toEqual({ ok: 'no', code: 'locked' })
    },
  )

  it('refuses a name registered in the last 60 days, with the days left', async () => {
    const { impl } = fakeFetch(
      record({ events: [{ eventAction: 'registration', eventDate: new Date(NOW - 20 * DAY).toISOString() }] }),
    )
    expect(await check(impl)).toEqual({ ok: 'no', code: 'too-new', days: 40 })
  })

  it('refuses a name transferred in the last 60 days, though registered long ago', async () => {
    const { impl } = fakeFetch(
      record({
        events: [
          { eventAction: 'registration', eventDate: new Date(NOW - 2000 * DAY).toISOString() },
          { eventAction: 'transfer', eventDate: new Date(NOW - 59.5 * DAY).toISOString() },
          { eventAction: 'last changed', eventDate: new Date(NOW - 1 * DAY).toISOString() },
        ],
      }),
    )
    expect(await check(impl)).toEqual({ ok: 'no', code: 'too-new', days: 1 })
  })

  it('never refuses on what it could not read', async () => {
    expect(await check(fakeFetch(null, null).impl)).toEqual({ ok: 'yes' })
    // An ending IANA lists no RDAP server for.
    expect(await check(fakeFetch(record()).impl, 'testbakery.io')).toEqual({ ok: 'yes' })
  })

  it('still refuses DNSSEC from DNS when the registry does not answer', async () => {
    const { impl } = fakeFetch(null, { Status: 0, Answer: [{ type: 43 }] })
    expect(await check(impl)).toEqual({ ok: 'no', code: 'dnssec' })
  })
})
