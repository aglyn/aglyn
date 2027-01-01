/**
 * @license
 * Copyright 2027 Aglyn LLC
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

import { withAuthHandlerGuard } from '../../../../utils/auth-handler-guard'

// lockdown-423: exempt — Firebase's own sign-in page, before there is a session or an org.

/**
 * Firebase's sign-in handler, served with our guard ahead of its scripts
 * (AGL-4355; `auth-handler-guard` says what the guard mends).
 *
 * `next.config.js` rewrites `/__/auth/handler` here, so the address the browser
 * and every identity provider know does not change. Firebase renders a POST (a
 * SAML answer, Apple's form post) by writing the body into the page, so the
 * body is passed on as it came.
 */
export const dynamic = 'force-dynamic'

async function handler(request: Request): Promise<Response> {
  const project = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID
  if (!project) return new Response('Not found', { status: 404 })

  const posted = request.method === 'POST'
  const body = posted ? await request.text() : undefined
  let upstream: Response
  try {
    upstream = await fetch(`https://${project}.firebaseapp.com/__/auth/handler`, {
      method: posted ? 'POST' : 'GET',
      headers: posted
        ? {
            'Content-Type':
              request.headers.get('content-type') ?? 'application/x-www-form-urlencoded',
          }
        : undefined,
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
  } catch (error) {
    console.error('[auth] the Firebase sign-in handler did not answer', error)
    return new Response('The sign-in service did not answer. Go back and try again.', {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  }

  const html = await upstream.text()
  const saml = posted && new URLSearchParams(body).has('SAMLResponse')
  return new Response(upstream.ok ? withAuthHandlerGuard(html, saml) : html, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
    },
  })
}

export const GET = handler
export const POST = handler
