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

import { isPluginMachineRoute, resolvePluginApiMatch, unregisterPluginApiRoute } from '@aglyn/aglyn/server'

/**
 * Which app serves the WooCommerce surface. The tenant middleware rewrites a
 * store's `/wp-json/…` and `/wc-auth/…` to that store's OWN `/api`, whose
 * dispatcher loads only the `tenantApi` surface (`registerCommerceApi`).
 * Registered on the console's surface alone, every call an app made to a
 * store answered 404 in production.
 */
describe('the WooCommerce route surface', () => {
  afterEach(() => unregisterPluginApiRoute('commerce/woo/:host'))

  it('is served by the store sites, as a machine route', async () => {
    unregisterPluginApiRoute('commerce/woo/:host')
    const { registerCommerceApi } = await import('../../server')
    registerCommerceApi()
    expect(resolvePluginApiMatch('commerce/woo/my-store')?.params).toEqual({ host: 'my-store' })
    expect(isPluginMachineRoute('commerce/woo/my-store')).toBe(true)
  })
})
