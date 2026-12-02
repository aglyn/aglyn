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

import { parseWooPath } from './woo-route'

describe('parseWooPath', () => {
  const none = new URLSearchParams()

  it('finds the authorize page, the index and each namespace', () => {
    expect(parseWooPath('/wc-auth/v1/authorize', none)).toEqual({ kind: 'authorize' })
    expect(parseWooPath('/wp-json/', none)).toEqual({ kind: 'index' })
    expect(parseWooPath('/wp-json/wc/v3', none)).toEqual({ kind: 'namespace', namespace: 'wc/v3' })
  })

  it('splits a route into its segments', () => {
    expect(parseWooPath('/wp-json/wc/v3/products/1001/variations', none)).toEqual({
      kind: 'route',
      namespace: 'wc/v3',
      segments: ['products', '1001', 'variations'],
    })
    expect(parseWooPath('/wp-json/wc-shipment-tracking/v3/orders/5/shipment-trackings', none)).toMatchObject({
      kind: 'route',
      namespace: 'wc-shipment-tracking/v3',
    })
  })

  it('reads WordPress’s plain-permalink rest_route', () => {
    expect(parseWooPath('/', new URLSearchParams('rest_route=/wc/v3/orders'))).toEqual({
      kind: 'route',
      namespace: 'wc/v3',
      segments: ['orders'],
    })
  })

  it('answers unknown for anything else', () => {
    expect(parseWooPath('/wp-json/wp/v2/posts', none)).toEqual({ kind: 'unknown' })
    expect(parseWooPath('/wp-json/%E0%A4%A', none)).toEqual({ kind: 'unknown' })
  })
})
