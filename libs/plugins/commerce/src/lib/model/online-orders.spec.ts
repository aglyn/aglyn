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

import { ONLINE_ORDERS_PAUSED_BODY, onlineOrdersPaused } from './online-orders'

describe('onlineOrdersPaused', () => {
  it('pauses only on an explicit true', () => {
    expect(onlineOrdersPaused({ onlineOrdersPaused: true })).toBe(true)
    expect(onlineOrdersPaused({ onlineOrdersPaused: false })).toBe(false)
    expect(onlineOrdersPaused({ onlineOrdersPaused: 'true' })).toBe(false)
    expect(onlineOrdersPaused({ currency: 'usd' })).toBe(false)
    expect(onlineOrdersPaused(null)).toBe(false)
    expect(onlineOrdersPaused(undefined)).toBe(false)
  })

  it('refuses in the words and code every door sends', () => {
    expect(ONLINE_ORDERS_PAUSED_BODY).toEqual({
      error: 'Online orders are paused for this store.',
      code: 'orders_paused',
    })
  })
})
