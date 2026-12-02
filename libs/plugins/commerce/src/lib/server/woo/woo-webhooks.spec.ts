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

import { createHmac } from 'node:crypto'
import { signWooWebhook, wooTopicsForEvent, wooWebhookHeaders } from './woo-webhooks'

describe('WooCommerce webhook delivery', () => {
  it('delivers a paid order as created and updated, and later changes as updated', () => {
    expect(wooTopicsForEvent('order.paid')).toEqual(['order.created', 'order.updated'])
    for (const event of ['order.fulfilled', 'order.delivered', 'order.refunded', 'order.cancelled']) {
      expect(wooTopicsForEvent(event)).toEqual(['order.updated'])
    }
    expect(wooTopicsForEvent('return.requested')).toEqual([])
  })

  it('signs as WooCommerce does: base64 HMAC-SHA256 of the raw body', () => {
    const body = '{"id":1001}'
    expect(signWooWebhook(body, 's3cret')).toBe(createHmac('sha256', 's3cret').update(body).digest('base64'))
  })

  it('sends WooCommerce’s headers', () => {
    const headers = wooWebhookHeaders({
      hook: { id: 7, topic: 'order.updated', secret: 'k' },
      deliveryId: 'e1.7',
      source: 'https://shop.example.com',
      body: '{}',
    })
    expect(headers).toMatchObject({
      'x-wc-webhook-topic': 'order.updated',
      'x-wc-webhook-resource': 'order',
      'x-wc-webhook-event': 'updated',
      'x-wc-webhook-id': '7',
      'x-wc-webhook-delivery-id': 'e1.7',
      'x-wc-webhook-source': 'https://shop.example.com/',
    })
    expect(headers['x-wc-webhook-signature']).toBe(signWooWebhook('{}', 'k'))
  })
})
