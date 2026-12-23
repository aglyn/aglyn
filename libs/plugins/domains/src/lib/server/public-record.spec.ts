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

import {
  assessPublicRecord,
  IANA_RDAP_BOOTSTRAP,
  rdapBaseFor,
  readPublicRecord,
  registrarRecordUrl,
  resetPublicRecordCache,
  type PublicRecordDeps,
} from './public-record'

/** What a public lookup shows about the registrant (AGL-4318). */

const REGISTRANT = { name: 'Alex Test', email: 'alex@testbakery.com' }
const SERVICES: [string[], string[]][] = [
  [['com'], ['https://rdap.registry.example/com/v1/']],
  [['co.uk', 'uk'], ['https://rdap.uk.example/']],
]

const card = (fields: [string, unknown][]) => ['vcard', [['version', {}, 'text', '4.0'], ...fields.map(([k, v]) => [k, {}, 'text', v])]]
const registrant = (fields: [string, unknown][]) => ({ roles: ['registrant'], vcardArray: card(fields) })
const REGISTRY = {
  links: [
    { rel: 'self', href: 'https://rdap.registry.example/com/v1/domain/testbakery.com' },
    { rel: 'related', href: 'https://rdap.registrar.example/domain/testbakery.com' },
  ],
  entities: [{ roles: ['registrar'], vcardArray: card([['fn', 'Example Registrar']]) }],
}
const REDACTED = { entities: [registrant([['fn', 'REDACTED FOR PRIVACY'], ['email', 'https://contact.registrar.example/form']])] }
const SHOWN = {
  entities: [registrant([['fn', 'Alex  Test'], ['adr', ['', '', '1 Main St', 'Waco', 'TX', '76701', 'US']], ['email', 'Alex@TestBakery.com']])],
}

function deps(pages: Record<string, unknown>): PublicRecordDeps & { read: jest.Mock } {
  return {
    now: () => 1_000_000,
    read: jest.fn(async (url: string) =>
      url in pages
        ? { ok: true, status: 200, body: JSON.stringify(pages[url]) }
        : { ok: true, status: 404, body: '' },
    ) as never,
  }
}

beforeEach(() => resetPublicRecordCache())

describe('finding the record', () => {
  it('picks the registry for the longest matching ending', () => {
    expect(rdapBaseFor('testbakery.com', SERVICES)).toBe('https://rdap.registry.example/com/v1/')
    expect(rdapBaseFor('testbakery.co.uk', SERVICES)).toBe('https://rdap.uk.example/')
    expect(rdapBaseFor('testbakery.zz', SERVICES)).toBeNull()
  })

  it('follows only an https link to the registrar’s record', () => {
    expect(registrarRecordUrl(REGISTRY)).toBe('https://rdap.registrar.example/domain/testbakery.com')
    expect(registrarRecordUrl({ links: [{ rel: 'related', href: 'http://rdap.registrar.example/domain/x.com' }] })).toBeNull()
    expect(registrarRecordUrl({})).toBeNull()
  })
})

describe('reading it', () => {
  it('says hidden when the registrant is listed without the stored name or email', () => {
    expect(assessPublicRecord(REDACTED, [REGISTRANT])).toEqual({ state: 'hidden', shows: [] })
  })

  it('names what is shown, ignoring case and spacing', () => {
    expect(assessPublicRecord(SHOWN, [REGISTRANT])).toEqual({ state: 'shown', shows: ['name', 'email'] })
  })

  it('can’t answer from a record that lists no registrant', () => {
    expect(assessPublicRecord(REGISTRY, [REGISTRANT])).toBeNull()
  })

  it('checks the details sent at registration and a pending edit alike', () => {
    const edited = { name: 'Testbakery LLC', email: 'hello@testbakery.com' }
    expect(assessPublicRecord(SHOWN, [edited, REGISTRANT])).toEqual({ state: 'shown', shows: ['name', 'email'] })
    expect(assessPublicRecord(SHOWN, [edited])).toEqual({ state: 'hidden', shows: [] })
  })
})

describe('the lookup', () => {
  it('walks IANA → registry → registrar, and caches the answer', async () => {
    const d = deps({
      [IANA_RDAP_BOOTSTRAP]: { services: SERVICES },
      'https://rdap.registry.example/com/v1/domain/testbakery.com': REGISTRY,
      'https://rdap.registrar.example/domain/testbakery.com': REDACTED,
    })
    expect(await readPublicRecord('testbakery.com', [REGISTRANT], d)).toEqual({ state: 'hidden', shows: [], checkedAtMs: 1_000_000 })
    const calls = d.read.mock.calls.length
    await readPublicRecord('testbakery.com', [REGISTRANT], d)
    expect(d.read.mock.calls.length).toBe(calls)
  })

  it('says unknown for a thin registry record with no registrar link, and retries it next time', async () => {
    const d = deps({
      [IANA_RDAP_BOOTSTRAP]: { services: SERVICES },
      'https://rdap.registry.example/com/v1/domain/testbakery.com': { entities: [] },
    })
    expect((await readPublicRecord('testbakery.com', [REGISTRANT], d)).state).toBe('unknown')
    const calls = d.read.mock.calls.length
    await readPublicRecord('testbakery.com', [REGISTRANT], d)
    expect(d.read.mock.calls.length).toBeGreaterThan(calls)
  })

  it('never throws when a server fails', async () => {
    const d: PublicRecordDeps = { now: () => 1, read: async () => Promise.reject(new Error('boom')) }
    expect((await readPublicRecord('testbakery.com', [REGISTRANT], d)).state).toBe('unknown')
  })
})
