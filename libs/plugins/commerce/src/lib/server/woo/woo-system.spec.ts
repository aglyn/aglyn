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

import type { WooRequestContext } from './woo-context'
import { handleWooSystem } from './woo-system'

const store = { name: 'Shop', origin: 'https://shop.example' }

function get(route: string) {
  const url = new URL(`https://shop.example/wp-json/wc/v3/${route}`)
  const ctx = { request: new Request(url), url, segments: route.split('/'), namespace: 'wc/v3' } as unknown as WooRequestContext
  return handleWooSystem(ctx, store)
}

describe('WooCommerce settings', () => {
  it('answers the weight unit, grams, from the products group and one setting at a time', async () => {
    const group = (await (await get('settings/products'))?.json()) as Array<{ id: string; value: string }>
    expect(group.find((setting) => setting.id === 'woocommerce_weight_unit')?.value).toBe('g')
    const one = await get('settings/products/woocommerce_weight_unit')
    expect(one?.status).toBe(200)
    expect(await one?.json()).toMatchObject({ id: 'woocommerce_weight_unit', value: 'g' })
    expect((await get('settings/general/woocommerce_weight_unit'))?.status).toBe(200)
    expect((await get('settings/products/woocommerce_no_such_setting'))?.status).toBe(404)
  })
})
