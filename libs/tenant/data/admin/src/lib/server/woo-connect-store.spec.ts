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
 *
 * @jest-environment node
 */

import { postWooCallback, type WooCallbackDeps } from './woo-connect-store'

const payload = {
  key_id: 1,
  user_id: 'store-42',
  consumer_key: 'ck_x',
  consumer_secret: 'cs_y',
  key_permissions: 'read_write' as const,
}

function deps(overrides: Partial<WooCallbackDeps> = {}) {
  const calls: Array<{ url: string; init: Record<string, unknown> }> = []
  const close = jest.fn(async () => undefined)
  const given: WooCallbackDeps = {
    resolvePublicIp: async () => '203.0.113.7',
    createPinnedDispatcher: () => ({ close }),
    fetch: async (url, init) => {
      calls.push({ url, init })
      return new Response('{}', { status: 200 })
    },
    ...overrides,
  }
  return { given, calls, close }
}

describe('postWooCallback', () => {
  it('posts the key as JSON through the pinned socket, following no redirect', async () => {
    const { given, calls, close } = deps()
    await expect(postWooCallback('https://api.example.com/cb', payload, given)).resolves.toEqual({ ok: true })
    expect(calls).toHaveLength(1)
    expect(calls[0].init['method']).toBe('POST')
    expect(calls[0].init['redirect']).toBe('manual')
    expect(JSON.parse(String(calls[0].init['body']))).toEqual(payload)
    expect(close).toHaveBeenCalled()
  })

  it.each(['http://api.example.com/cb', 'https://api.example.com:8443/cb', 'https://u:p@api.example.com/cb', 'nonsense'])(
    'refuses %s before sending anything',
    async (address) => {
      const { given, calls } = deps()
      await expect(postWooCallback(address, payload, given)).resolves.toEqual({ ok: false, reason: 'address' })
      expect(calls).toHaveLength(0)
    },
  )

  it('refuses a name that resolves to a private address', async () => {
    const { given, calls } = deps({ resolvePublicIp: async () => null })
    await expect(postWooCallback('https://internal.example.com/cb', payload, given)).resolves.toEqual({ ok: false, reason: 'address' })
    expect(calls).toHaveLength(0)
  })

  it('counts only a 2xx as accepted', async () => {
    const { given } = deps({ fetch: async () => new Response('', { status: 302 }) })
    await expect(postWooCallback('https://api.example.com/cb', payload, given)).resolves.toEqual({ ok: false, reason: 'status', status: 302 })
  })

  it('reports a network failure', async () => {
    const { given } = deps({
      fetch: async () => {
        throw new Error('ECONNRESET')
      },
    })
    await expect(postWooCallback('https://api.example.com/cb', payload, given)).resolves.toEqual({ ok: false, reason: 'network' })
  })
})
