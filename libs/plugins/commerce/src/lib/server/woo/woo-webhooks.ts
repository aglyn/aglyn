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

/*==========================================
 * WEBHOOKS, DELIVERED AS WOOCOMMERCE DELIVERS THEM.
 *
 * An app that links a store through its WooCommerce connector may register
 * webhooks (`POST /wc/v3/webhooks`, `woo-system.ts`) rather than poll for
 * orders. Commerce's own order events drive them, through the plugin event
 * outbox like the merchant's order webhooks: a failed delivery throws, and
 * the outbox retries it with its backoff; a hook that already took the event
 * is not sent it again.
 *
 *  - `order.paid` → `order.created` and `order.updated`. A store order
 *    exists for an app once it is paid: an unpaid checkout is never listed.
 *  - fulfilled, delivered, refunded, cancelled → `order.updated`.
 *  - each of those also fires WooCommerce's status action, the topic
 *    `action.woocommerce_order_status_<status>`: paid is `processing`,
 *    fulfilled and delivered are `completed`, then `refunded` and
 *    `cancelled`. Fulfillment apps subscribe to the paid one to import an
 *    order. WooCommerce sends an action hook `{ action, arg }`, `arg` being
 *    the order id, and so does this.
 *
 * A resource hook's body is the order exactly as `GET /wc/v3/orders/{id}` answers it. The
 * headers are WooCommerce's: `X-WC-Webhook-Topic`, `-Resource`, `-Event`,
 * `-ID`, `-Delivery-ID`, `-Source`, and `-Signature`, the base64 HMAC-SHA256
 * of the body under the hook's secret. Each call goes through
 * `fetchConfiguredPublicUrl` (https, public address, no redirect). A hook
 * whose link has ended is skipped.
 *=========================================*/

import type { PluginDomainEventEnvelope } from '@aglyn/aglyn/plugin-manager/plugin-domain-events'
import { fetchConfiguredPublicUrl, firebaseAdmin, wooConnectionIsLive } from '@aglyn/tenant-data-admin'
import { PLUGIN_EVENT_MAX_ATTEMPTS } from '@aglyn/tenant-data-admin/server/plugin-event-outbox'
import { createHmac } from 'node:crypto'
import { shapeStoreOrders } from './woo-orders'
import { readWebhooks, type StoredWebhook } from './woo-meta'
import { WOO_REPORTED_VERSION, WP_REPORTED_VERSION } from './woo-shapes'

/** How long an app's receiver has to answer, as WooCommerce allows it. */
export const WOO_WEBHOOK_TIMEOUT_MS = 15_000
const DELIVERY_LOG_TTL_MS = 30 * 86_400_000

/** The WooCommerce status action one store event fires, if any. */
export function wooActionForEvent(event: string): string | null {
  const status: Record<string, string> = {
    'order.paid': 'processing',
    'order.fulfilled': 'completed',
    'order.delivered': 'completed',
    'order.refunded': 'refunded',
    'order.cancelled': 'cancelled',
  }
  return status[event] ? `woocommerce_order_status_${status[event]}` : null
}

/** The WooCommerce topics one store event is delivered as. */
export function wooTopicsForEvent(event: string): string[] {
  const action = wooActionForEvent(event)
  if (!action) return []
  const resource = event === 'order.paid' ? ['order.created', 'order.updated'] : ['order.updated']
  return [...resource, `action.${action}`]
}

/** The body WooCommerce sends an action hook: the hook's name and its argument. */
export function wooActionBody(topic: string, orderId: number | string): string {
  return JSON.stringify({ action: topic.slice('action.'.length), arg: orderId })
}

/** WooCommerce's signature: base64 HMAC-SHA256 of the raw body under the hook's secret. */
export function signWooWebhook(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('base64')
}

/** The headers WooCommerce sends with a delivery. */
export function wooWebhookHeaders(input: {
  hook: Pick<StoredWebhook, 'id' | 'topic' | 'secret'>
  deliveryId: string
  source: string
  body: string
}): Record<string, string> {
  const [resource, event] = input.hook.topic.split('.')
  return {
    'content-type': 'application/json',
    'user-agent': `WooCommerce/${WOO_REPORTED_VERSION} Hookshot (WordPress/${WP_REPORTED_VERSION})`,
    'x-wc-webhook-source': input.source.endsWith('/') ? input.source : `${input.source}/`,
    'x-wc-webhook-topic': input.hook.topic,
    'x-wc-webhook-resource': resource ?? '',
    'x-wc-webhook-event': event ?? '',
    'x-wc-webhook-signature': signWooWebhook(input.body, input.hook.secret),
    'x-wc-webhook-id': String(input.hook.id),
    'x-wc-webhook-delivery-id': input.deliveryId,
  }
}

type Fetch = typeof fetchConfiguredPublicUrl

/** One POST; `null` when it was taken (2xx), otherwise why not. Never throws. */
async function post(url: string, init: { headers: Record<string, string>; body: string }, fetchImpl: Fetch): Promise<{ status: number | null; error: string | null }> {
  try {
    const result = await fetchImpl(url, { method: 'POST', headers: init.headers, body: init.body, signal: AbortSignal.timeout(WOO_WEBHOOK_TIMEOUT_MS) })
    if ('refusal' in result) return { status: null, error: `refused: ${result.refusal}` }
    return { status: result.status, error: result.status >= 200 && result.status < 300 ? null : `answered ${result.status}` }
  } catch (caught) {
    return { status: null, error: String((caught as Error)?.name ?? 'network') }
  }
}

/**
 * The ping WooCommerce sends when a webhook is saved active: a form post of
 * `webhook_id`, which some apps wait for before they count the hook as set
 * up. Its answer is only logged.
 */
export async function pingWooWebhook(hook: StoredWebhook, source: string, fetchImpl: Fetch = fetchConfiguredPublicUrl) {
  const body = new URLSearchParams({ webhook_id: String(hook.id) }).toString()
  const headers = { ...wooWebhookHeaders({ hook, deliveryId: '0', source, body }), 'content-type': 'application/x-www-form-urlencoded' }
  return post(hook.delivery_url, { headers, body }, fetchImpl)
}

export interface WooWebhookDeps {
  fetchImpl?: Fetch
  now?: () => number
  isLive?: (grantId: string, hostId: string) => Promise<boolean>
}

/** The subscriber: delivers one store event to every live hook that takes it. */
export async function deliverWooWebhooks(envelope: PluginDomainEventEnvelope, deps: WooWebhookDeps = {}): Promise<{ delivered: number; failed: number }> {
  const topics = wooTopicsForEvent(envelope.event)
  if (!topics.length) return { delivered: 0, failed: 0 }
  const firestore = firebaseAdmin.app().firestore()
  const hooks = (await readWebhooks(firestore, envelope.hostId)).filter((hook) => hook.status === 'active' && topics.includes(hook.topic))
  if (!hooks.length) return { delivered: 0, failed: 0 }
  const orderId = String(((envelope.payload ?? {}) as { order?: { id?: unknown } }).order?.id ?? '')
  if (!orderId) return { delivered: 0, failed: 0 }
  const hostRef = firestore.collection('hosts').doc(envelope.hostId)
  const orderSnap = await hostRef.collection('orders').doc(orderId).get()
  if (!orderSnap.exists) return { delivered: 0, failed: 0 }
  const [order] = await shapeStoreOrders(firestore, envelope.hostId, [{ id: orderId, data: orderSnap.data() ?? {} }])
  const orderBody = JSON.stringify(order)
  const wooOrderId = (order as { id?: number | string } | undefined)?.id ?? orderId
  const isLive = deps.isLive ?? ((grantId: string, hostId: string) => wooConnectionIsLive(grantId, hostId))
  const fetchImpl = deps.fetchImpl ?? fetchConfiguredPublicUrl
  const clock = deps.now ?? Date.now
  const final = envelope.attempt >= PLUGIN_EVENT_MAX_ATTEMPTS
  const liveByGrant = new Map<string, Promise<boolean>>()
  let delivered = 0
  let failed = 0
  for (const hook of hooks) {
    if (!liveByGrant.has(hook.grantId)) liveByGrant.set(hook.grantId, isLive(hook.grantId, envelope.hostId).catch(() => false))
    if (!(await liveByGrant.get(hook.grantId))) continue
    const logRef = hostRef.collection('wooRequests').doc(`webhook.${envelope.id}.${hook.id}`.replace(/\//g, '_'))
    if ((await logRef.get()).get('status') === 'delivered') {
      delivered += 1
      continue
    }
    const startedAt = clock()
    const deliveryId = `${envelope.id}.${hook.id}`
    const body = hook.topic.startsWith('action.') ? wooActionBody(hook.topic, wooOrderId) : orderBody
    const result = await post(hook.delivery_url, { headers: wooWebhookHeaders({ hook, deliveryId, source: hook.source ?? '', body }), body }, fetchImpl)
    const ok = result.error === null
    if (ok) delivered += 1
    else failed += 1
    await logRef
      .set({
        kind: 'webhook',
        topic: hook.topic,
        webhookId: hook.id,
        grantId: hook.grantId,
        event: envelope.event,
        orderId,
        status: ok ? 'delivered' : final ? 'failed' : 'retrying',
        httpStatus: result.status,
        error: result.error,
        attempt: envelope.attempt,
        atMs: startedAt,
        ms: Math.max(0, clock() - startedAt),
        expiresAt: firebaseAdmin.firestore.Timestamp.fromMillis(startedAt + DELIVERY_LOG_TTL_MS),
      })
      .catch(() => undefined)
  }
  if (failed > 0 && !final) throw new Error(`${failed} WooCommerce webhook(s) did not take ${envelope.event}`)
  return { delivered, failed }
}
