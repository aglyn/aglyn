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
  allowWooConsent,
  checkRateLimit,
  denyWooConsent,
  describeWooConsent,
  emailUnverifiedResponse,
  firebaseAdmin,
  isImpersonationSession,
  logOrgActivity,
  type RateLimitState,
  readCappedBody,
} from '@aglyn/tenant-data-admin'
import { recordWithoutFailing, refuseWhereSignInIsNotServed } from '../../_lib/connector-oauth-http'
import { invalidIdTokenResponse } from '../../_lib/invalid-id-token-response'

// lockdown-423: via libs/tenant/data/admin/src/lib/server/woo-connect-consent.ts — describe marks a paused workspace
// `blocked: locked`, and allow refuses it before any key is minted.

/**
 * `POST /api/oauth/woocommerce` — the approval behind `/oauth/woocommerce`,
 * where a store's `/wc-auth/v1/authorize` sends its owner when an app links
 * the store through its WooCommerce connector. `describe`, `allow` or `deny`
 * the request in `query`; the rules are `woo-connect-consent.ts`. Signed-in
 * console session only (a Firebase ID token), never an impersonation, and a
 * verified email, as the connector consent route requires.
 */
export const dynamic = 'force-dynamic'

const ALLOWS_PER_WINDOW = 20
const ALLOWS_WINDOW_MS = 10 * 60_000
const allowsByAccount = new Map<string, RateLimitState>()
const MAX_BODY_BYTES = 16 * 1024

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: Request): Promise<Response> {
  const elsewhere = refuseWhereSignInIsNotServed(request)
  if (elsewhere) return elsewhere
  const authorization = request.headers.get('authorization') ?? ''
  const idToken = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
  if (!idToken) return json({ error: 'Unauthenticated' }, 401)
  const text = await readCappedBody(request, MAX_BODY_BYTES)
  if (text === null) return json({ error: 'Too large' }, 413)
  let body: Record<string, unknown>
  try {
    body = JSON.parse(text || '{}')
  } catch {
    return json({ error: 'Invalid JSON' }, 400)
  }
  const action = String(body['action'] ?? '')
  const query = typeof body['query'] === 'string' ? body['query'] : ''
  try {
    const decoded = await firebaseAdmin.app().auth().verifyIdToken(idToken)
    if (isImpersonationSession(decoded)) {
      return json({ error: 'Only the account holder can connect an app', reason: 'impersonation' }, 403)
    }
    if (!decoded.email_verified) return emailUnverifiedResponse()

    if (action === 'describe') {
      const described = await describeWooConsent(decoded.uid, query)
      if ('message' in described) return json({ error: described.message, reason: described.reason }, described.status)
      return json(described.description)
    }
    if (action === 'deny') {
      const denied = await denyWooConsent(decoded.uid, query)
      return 'redirectTo' in denied ? json(denied) : json({ error: denied.error, reason: 'request_error' }, 400)
    }
    if (action !== 'allow') return json({ error: 'Unknown action' }, 400)

    const allowance = checkRateLimit(`woo-consent-allow:${decoded.uid}`, {
      limit: ALLOWS_PER_WINDOW,
      windowMs: ALLOWS_WINDOW_MS,
      store: allowsByAccount,
    })
    if (!allowance.allowed) return json({ error: 'Too many approvals — wait a few minutes and try again', reason: 'rate_limited' }, 429)
    const allowed = await allowWooConsent({ uid: decoded.uid, email: decoded.email ?? null, query })
    if ('error' in allowed) return json({ error: allowed.error, reason: allowed.reason }, allowed.status)
    await recordWithoutFailing(() =>
      logOrgActivity(allowed.orgId, { uid: decoded.uid, email: decoded.email }, 'Connected an app to a store', {
        type: 'org',
        id: allowed.grantId,
        name: allowed.appName,
      }),
    )
    return json({ redirectTo: allowed.redirectTo })
  } catch (error) {
    const unauthenticated = invalidIdTokenResponse(error)
    if (unauthenticated) return unauthenticated
    console.error('woocommerce consent failed', error instanceof Error ? error.name : 'unknown')
    return json({ error: 'Something went wrong' }, 500)
  }
}
