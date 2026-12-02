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

import { isWooCompatiblePath, WOO_ROUTE_SEGMENTS } from './woo-compatible-path'
import { RESERVED_SCREEN_ROUTE_SEGMENTS } from './screen-slug'

describe('isWooCompatiblePath', () => {
  const none = new URLSearchParams()
  it.each(['/wp-json', '/wp-json/', '/wp-json/wc/v3/products', '/wc-auth/v1/authorize'])('takes %s', (path) => {
    expect(isWooCompatiblePath(path, none)).toBe(true)
  })

  it('takes WordPress’s plain-permalink form on the home page only', () => {
    expect(isWooCompatiblePath('/', new URLSearchParams('rest_route=/wc/v3/products'))).toBe(true)
    expect(isWooCompatiblePath('/shop', new URLSearchParams('rest_route=/wc/v3/products'))).toBe(false)
  })

  it.each(['/', '/wp-jsonx', '/shop/wp-json', '/wc-auth'])('leaves %s to the site', (path) => {
    expect(isWooCompatiblePath(path, none)).toBe(false)
  })

  it('reserves its segments so no page can be published at them', () => {
    for (const segment of WOO_ROUTE_SEGMENTS) expect(RESERVED_SCREEN_ROUTE_SEGMENTS).toContain(segment)
  })
})
