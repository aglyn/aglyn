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
import { signWooWebhook, wooActionBody, wooTopicsForEvent, wooWebhookHeaders } from './woo-webhooks'

describe('WooCommerce webhook delivery', () => {
  it('delivers a paid order as created and updated, and later changes as updated', () => {
    expect(wooTopicsForEvent('order.paid')).toEqual(['order.created', 'order.updated', 'action.woocommerce_order_status_processing'])
    expect(wooTopicsForEvent('order.fulfilled')).toEqual(['order.updated', 'action.woocommerce_order_status_completed'])
    expect(wooTopicsForEvent('order.delivered')).toEqual(['order.updated', 'action.woocommerce_order_status_completed'])
    expect(wooTopicsForEvent('order.refunded')).toEqual(['order.updated', 'action.woocommerce_order_status_refunded'])
    expect(wooTopicsForEvent('order.cancelled')).toEqual(['order.updated', 'action.woocommerce_order_status_cancelled'])
    expect(wooTopicsForEvent('return.requested')).toEqual([])
  })

  it('sends an action hook WooCommerce’s body and headers: the action and the order id', () => {
    const topic = 'action.woocommerce_order_status_processing'
    expect(JSON.parse(wooActionBody(topic, 1001))).toEqual({ action: 'woocommerce_order_status_processing', arg: 1001 })
    const headers = wooWebhookHeaders({ hook: { id: 1, topic, secret: 'k' }, deliveryId: 'e1.1', source: 'https://shop.example', body: '{}' })
    expect(headers['x-wc-webhook-resource']).toBe('action')
    expect(headers['x-wc-webhook-event']).toBe('woocommerce_order_status_processing')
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
