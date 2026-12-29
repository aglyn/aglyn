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

import { readRequestCookies } from '../app-utils/request-cookies'
import { resetPluginServicesForTests } from './plugin-services'
import { listPluginSiteAccountReaders, registerPluginSiteAccountReader } from './plugin-site-accounts'

const request = (cookie?: string) => ({ headers: { get: () => cookie ?? null } }) as unknown as Request

describe('site accounts (AGL-4346)', () => {
  afterEach(() => resetPluginServicesForTests())

  it('names the plugin each reader belongs to', async () => {
    const reader = { readAccount: async () => ({ accountId: 'm1' }) }
    registerPluginSiteAccountReader(reader, { pluginId: 'acme.accounts' })
    const readers = await listPluginSiteAccountReaders()
    expect(readers.map((entry) => entry.pluginId)).toEqual(['acme.accounts'])
    await expect(readers[0].reader.readAccount({ hostId: 'h1', cookies: {} })).resolves.toEqual({ accountId: 'm1' })
  })

  it('reads a request’s cookies, keeping one that is badly encoded', () => {
    expect(readRequestCookies(request('a=1; b=x%20y; c=%E0%A4%A; =skip; d=e=f'))).toEqual({ a: '1', b: 'x y', c: '%E0%A4%A', d: 'e=f' })
    expect(readRequestCookies(request())).toEqual({})
  })
})
