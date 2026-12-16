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
 * Commerce domain model (AGL-411): pure types + logic relocated from the
 * core `@aglyn/aglyn` app-utils — the commerce plugin owns its domain.
 * Context-free and framework-free, so both the plugin's client components
 * and its `/server` handlers (and other plugins/apps via
 * `@aglyn/plugins-commerce/model`) can import it.
 */
export * from './commerce'
export * from './commerce-cart'
export * from './line-extensions'
export * from './commerce-check-in'
export * from './commerce-currency'
export * from './commerce-currency-setup'
export * from './commerce-connect-transfer'
export * from './commerce-discounts'
export * from './commerce-dispute'
export * from './commerce-topics'
export * from './commerce-gift-cards'
export * from './commerce-orders'
export * from './commerce-quotes'
export * from './commerce-quote-pay'
export * from './commerce-quote-proofs'
export * from './commerce-quote-email'
export * from './commerce-quote-messages'
export * from './commerce-quote-request'
export * from './commerce-invoices'
export * from './commerce-printers'
export * from './commerce-pos'
export * from './commerce-pos-offline'
export * from './commerce-pos-kiosk'
export * from './product-modifiers'
export * from './commerce-promotions'
export * from './commerce-receipt'
export * from './commerce-reservations'
export * from './commerce-shipping'
export * from './commerce-stock-holds'
export * from './commerce-subscription-status'
export * from './subscription-view'
export * from './commerce-tax'
export * from './commerce-tax-decision'
export * from './commerce-tax-step'
export * from './order-figures'
export * from './order-list-fields'
export * from './purchase-analytics'
export * from './tracking-url'
export * from './buyer-notifications'
export * from './order-fulfillment'
export * from './order-local-fulfillment'
export * from './local-fulfillment-settings'
export * from './order-events'
export * from './commerce-returns'
export * from './order-shipping-export'
export * from './order-status-view'
export * from './order-webhooks'
export * from './shipstation'
export * from './commerce-payment-methods'
export * from './product-channel'
export * from './order-annotations'
export * from './product-write'
export * from './product-reviews'
export * from './online-orders'
