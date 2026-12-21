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

/**
 * Pause online orders: a store-wide switch, like Shopify's. While it is on,
 * the website keeps every product, price and builder page, but no online sale
 * door takes an order: Buy now, the cart's checkout and adding to the cart
 * all refuse. In-person sales (the register, the kiosk, the POS apps), draft
 * orders, invoices and quote pay links keep working.
 *
 * Stored at `hosts/{hostId}/settings/store.onlineOrdersPaused`; absent is off.
 */
export const ONLINE_ORDERS_PAUSED_FIELD = 'onlineOrdersPaused'

/** What every online sale door answers while orders are paused (HTTP 409). */
export const ONLINE_ORDERS_PAUSED_ERROR = 'Online orders are paused for this store.'

/** The machine-readable reason beside {@link ONLINE_ORDERS_PAUSED_ERROR}. */
export const ONLINE_ORDERS_PAUSED_CODE = 'orders_paused'

/** The refusal body every online sale door sends while orders are paused. */
export const ONLINE_ORDERS_PAUSED_BODY = {
  error: ONLINE_ORDERS_PAUSED_ERROR,
  code: ONLINE_ORDERS_PAUSED_CODE,
} as const

/**
 * Whether a store has paused online orders, from its `settings/store`
 * document. Only an explicit `true` pauses: every store saved before the
 * switch existed keeps selling.
 */
export function onlineOrdersPaused(storeSettings: unknown): boolean {
  return (
    Boolean(storeSettings) &&
    typeof storeSettings === 'object' &&
    (storeSettings as Record<string, unknown>)[ONLINE_ORDERS_PAUSED_FIELD] === true
  )
}

/**
 * What the product page says where its buy buttons are while orders are
 * paused. With a free mockup on offer (its button's words, '' for the
 * default), the mockup is named as the way on.
 */
export function onlineOrdersPausedNote(mockupLabel?: string): string {
  return mockupLabel === undefined
    ? 'Online orders are paused. Contact us to order.'
    : `Online orders are paused. Use ${mockupLabel.trim() || 'Get a free mockup'} or contact us to order.`
}
