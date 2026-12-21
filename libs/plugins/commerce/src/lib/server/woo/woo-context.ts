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

import type { ApiV1Context } from '@aglyn/tenant-data-admin/server/api-v1-kit'

/** One proven request to a site's WooCommerce surface. */
export interface WooRequestContext {
  hostId: string
  /** The store's own address, `https://shop.example.com`. */
  origin: string
  /** The context the store's own product and order writers take. */
  api: ApiV1Context
  /** The link the key belongs to. */
  grantId: string
  appName: string
  request: Request
  url: URL
  /** The route below `/wc/v3`, split: `['products', '1042', 'variations']`. */
  segments: string[]
  /** The namespace the route was called under: `wc/v3`, `wc/v2`, `wc-shipment-tracking/v3`. */
  namespace: string
  /** The request's JSON body, read once. */
  body: Record<string, unknown>
  /** What the request log keeps besides the method, path and status. */
  note: (entry: Record<string, unknown>) => void
}

/** A synthetic request carrying a JSON body to one of the store's own writers. */
export function jsonRequest(method: string, body: unknown, idempotencyKey?: string): Request {
  return new Request('https://woocommerce.invalid/', {
    method,
    headers: {
      'content-type': 'application/json',
      ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
    },
    body: JSON.stringify(body ?? {}),
  })
}

/** A writer's answer, read: its status and JSON body. */
export async function readAnswer(response: Response): Promise<{ status: number; body: unknown }> {
  const body: unknown = await response.json().catch(() => null)
  return { status: response.status, body }
}
