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
  declarePluginDomainEvents,
  subscribePluginDomainEvent,
  type PluginDomainEventEnvelope,
} from '@aglyn/aglyn/plugin-manager/plugin-domain-events'
import { BUNDLE_ID } from '../constants/bundle-common'
import {
  CHECKOUT_STARTED_EVENT_DECLARATION,
  COMMERCE_EVENT_DECLARATIONS,
  ORDER_CANCELLED_EVENT,
  ORDER_DELIVERED_EVENT,
  ORDER_FULFILLED_EVENT,
  ORDER_PAID_EVENT,
  ORDER_REFUNDED_EVENT,
} from '../model/order-events'

/**
 * Commerce's events as workflow triggers (AGL-3611).
 *
 * The workflows plugin listens to host events, flat key/value payloads it
 * puts in an automation's scope. Commerce subscribes to its own order and
 * return events and raises each as the host event its declaration names
 * (`orderPaid`, `orderFulfilled`, …), declared in `plugins.config.json` so
 * every trigger picker lists them. The automation engine is never imported:
 * the host event bus is the seam.
 */

/** The flat scope an automation reads: the order's facts, then the event's own. */
export function hostEventPayloadFor(
  envelope: Pick<PluginDomainEventEnvelope, 'event' | 'payload'>,
): Record<string, string | number | boolean> {
  const payload = (envelope.payload ?? {}) as Record<string, any>
  const order = (payload.order ?? {}) as Record<string, any>
  const flat: Record<string, string | number | boolean> = {}
  const put = (key: string, value: unknown) => {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      flat[key] = value
    }
  }
  put('orderId', order.id)
  put('orderNumber', typeof order.number === 'number' ? `#${order.number}` : order.id)
  put('status', order.status)
  put('channel', order.channel)
  put('email', order.customerEmail)
  put('name', order.customerName)
  put('totalCents', order.totals?.totalCents)
  put('currency', order.currency)
  const fulfillment = payload.fulfillment as Record<string, any> | undefined
  if (fulfillment) {
    put('fulfillmentId', fulfillment.id)
    put('carrier', fulfillment.carrier)
    put('trackingNumber', fulfillment.trackingNumber)
    put('trackingUrl', fulfillment.trackingUrl)
  }
  const refund = payload.refund as Record<string, any> | undefined
  if (refund) {
    put('refundCents', refund.amountCents)
    put('fullRefund', refund.full)
  }
  const returned = payload.return as Record<string, any> | undefined
  if (returned) {
    put('returnId', returned.id)
    put('returnStatus', returned.status)
    put('returnRefundCents', returned.refundCents)
  }
  return flat
}

/**
 * Declares commerce's events and subscribes the trigger bridge, from the
 * server declarations. `emitHostEvent` arrives with the first event, not
 * with the boot.
 */
export function registerCommerceEventTriggers(): void {
  declarePluginDomainEvents([...COMMERCE_EVENT_DECLARATIONS, CHECKOUT_STARTED_EVENT_DECLARATION], { pluginId: BUNDLE_ID })
  for (const declaration of COMMERCE_EVENT_DECLARATIONS) {
    subscribePluginDomainEvent(
      declaration.event,
      async (envelope) => {
        const { emitCommerceHostEvent } = await import('./order-event-host-emit')
        await emitCommerceHostEvent(envelope.hostId, declaration.hostEvent, hostEventPayloadFor(envelope))
      },
      // Named, so the outbox records it apart from the webhook subscriber
      // this plugin also registers.
      { pluginId: BUNDLE_ID, name: 'workflow-triggers' },
    )
    // The merchant's own webhooks (AGL-3611). Its own subscriber name, so a
    // failing endpoint is retried without raising the workflow trigger again.
    subscribePluginDomainEvent(
      declaration.event,
      async (envelope) => {
        const { deliverOrderEventToWebhooks } = await import('./order-webhooks')
        await deliverOrderEventToWebhooks(envelope)
      },
      { pluginId: BUNDLE_ID, name: 'webhooks' },
    )
    // Webhooks an app registered through the store's WooCommerce connector
    // (`server/woo/woo-webhooks.ts`). Its own name, so each is retried apart.
    subscribePluginDomainEvent(
      declaration.event,
      async (envelope) => {
        const { deliverWooWebhooks } = await import('./woo/woo-webhooks')
        await deliverWooWebhooks(envelope)
      },
      { pluginId: BUNDLE_ID, name: 'woo-webhooks' },
    )
  }
  // The review-request email (AGL-3736): a fulfilled or delivered order —
  // or a paid one with nothing to ship — is scheduled for its request. Its
  // own subscriber name; scheduling is idempotent on the order.
  for (const event of REVIEW_REQUEST_EVENTS) {
    subscribePluginDomainEvent(
      event,
      async (envelope) => {
        const { scheduleReviewRequestFromEvent } = await import('./review-requests')
        await scheduleReviewRequestFromEvent(envelope)
      },
      { pluginId: BUNDLE_ID, name: 'review-requests' },
    )
  }
  // ShippingEasy (AGL-3633): a paid order is sent to the merchant's
  // ShippingEasy account, and a canceled or refunded one is canceled there.
  // Its own subscriber name, so a ShippingEasy outage is retried without
  // re-posting the merchant's webhooks. A site with no connection costs one
  // document read.
  for (const event of SHIPPINGEASY_EVENTS) {
    subscribePluginDomainEvent(
      event,
      async (envelope) => {
        const { deliverOrderEventToShippingEasy } = await import('./shippingeasy')
        await deliverOrderEventToShippingEasy(envelope)
      },
      { pluginId: BUNDLE_ID, name: 'shippingeasy' },
    )
  }
}

/** The order events that schedule a review request (AGL-3736). */
export const REVIEW_REQUEST_EVENTS = [ORDER_FULFILLED_EVENT, ORDER_DELIVERED_EVENT, ORDER_PAID_EVENT] as const

/** The order events that change what ShippingEasy should hold. */
export const SHIPPINGEASY_EVENTS = [ORDER_PAID_EVENT, ORDER_CANCELLED_EVENT, ORDER_REFUNDED_EVENT] as const
