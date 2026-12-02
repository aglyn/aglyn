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

// lockdown-423: handled — the route asks `lockdownRefusal` itself (through `connectorSiteRefusal`), for the site the proven key names, before any read or write of its records; a locked site never reaches it through the tenant middleware either.

/*==========================================
 * A STORE THAT ANSWERS LIKE WOOCOMMERCE, ON ITS OWN DOMAIN.
 *
 * Apps that connect to stores only through their WooCommerce connector —
 * print-on-demand suppliers first among them — link a store here exactly as
 * they link a WooCommerce one. The tenant middleware sends a store's
 * `/wp-json/…`, `/?rest_route=…` and `/wc-auth/…` requests to
 * `/api/commerce/woo/{tenantHost}`, with the original path in
 * `x-aglyn-woo-path`, and this route answers:
 *
 * - `/wc-auth/v1/authorize` → the console's approval page for this site
 *   (`/oauth/woocommerce`), which mints the link's key, posts it to the app
 *   and sends the owner back to the app.
 * - `/wp-json/` and `/wp-json/wc/v3` → the indexes apps probe.
 * - `/wp-json/wc/v3/{products,orders,webhooks,system_status,settings,…}`
 *   with the key (HTTP Basic or `consumer_key`/`consumer_secret`), in
 *   `woo-products.ts`, `woo-orders.ts` and `woo-system.ts`.
 *
 * ## A machine's route, with every gate of its own
 * The app's servers call with the link's key and name no member, so the route
 * is registered as a MACHINE's, as ShipStation's is: HTTPS only, a per-site
 * per-address budget, the key proven before anything about the site is read,
 * then the site's commerce, plan, release and lockdown gates
 * (`connectorSiteRefusal`), then the link's scopes and its person's site
 * permission inside each writer.
 *
 * ## Every request is logged
 * Method, path, which query parameters (never their values), which body
 * fields, the answer's status and how long it took, under
 * `hosts/{hostId}/wooRequests` for 30 days: what an app actually calls is
 * learned from this log, not guessed. Keys and secrets are never written.
 *=========================================*/

import { PLATFORM_BRAND_NAME } from '@aglyn/aglyn/app-utils/platform-brand'
import { readClientIp } from '@aglyn/aglyn/app-utils/request-ip'
import { createResourceUid } from '@aglyn/aglyn/server'
import {
  consumeRateLimit,
  firebaseAdmin,
  getHostDocAdmin,
  getOrgForHost,
  readWooCredentials,
  validateWooAuthorizeRequest,
  verifyWooCredentials,
  WOO_CONNECTION_UNAVAILABLE,
  wooConsentUrl,
} from '@aglyn/tenant-data-admin'
import type { ApiV1Context } from '@aglyn/tenant-data-admin/server/api-v1-kit'
import { connectorSiteRefusal, requestIsSecure } from '../shipping-connector-gates'
import type { WooRequestContext } from './woo-context'
import { handleWooOrders } from './woo-orders'
import { handleWooProducts } from './woo-products'
import { WOO_NAMESPACES, wooError, wooNotFound } from './woo-shapes'
import { handleWooSystem, wcNamespaceIndex, type WooStoreFacts, wpJsonIndex } from './woo-system'

/** Requests per minute, per site and calling address. */
export const WOO_RATE_LIMIT = 600

/** The largest body read. A product with fifty variations is well under it. */
export const WOO_MAX_BODY_BYTES = 1024 * 1024

/** How long a request log entry is kept. */
export const WOO_REQUEST_LOG_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** The header the tenant middleware carries the original path in. */
export const WOO_PATH_HEADER = 'x-aglyn-woo-path'

const CNAME_PREFIX = 'cname--'

// ── The site the request reached ────────────────────────────────────────────

const hostIdCache = new Map<string, { hostId: string | null; atMs: number }>()
const HOST_ID_TTL_MS = 5 * 60_000

/** The site a tenant host label (`acme`, `cname--shop.acme.com`) names. */
export async function hostIdForTenantHost(label: string, now = Date.now()): Promise<string | null> {
  const key = label.trim().toLowerCase()
  if (!key || key.length > 300) return null
  const cached = hostIdCache.get(key)
  if (cached && now - cached.atMs < HOST_ID_TTL_MS) return cached.hostId
  const hosts = firebaseAdmin.app().firestore().collection('hosts')
  const query = key.startsWith(CNAME_PREFIX)
    ? hosts.where('cname', '==', key.slice(CNAME_PREFIX.length))
    : hosts.where('subdomain', '==', key)
  const snap = await query.select().limit(1).get()
  const hostId = snap.docs[0]?.id ?? null
  if (hostIdCache.size > 2000) hostIdCache.clear()
  hostIdCache.set(key, { hostId, atMs: now })
  return hostId
}

// ── Paths ───────────────────────────────────────────────────────────────────

export type WooPath =
  | { kind: 'authorize' }
  | { kind: 'index' }
  | { kind: 'namespace'; namespace: string }
  | { kind: 'route'; namespace: string; segments: string[] }
  | { kind: 'unknown' }

/**
 * What a request asks for, from the original path (or WordPress's plain
 * permalink form, `?rest_route=/wc/v3/orders`).
 */
export function parseWooPath(pathname: string, search: URLSearchParams): WooPath {
  const restRoute = search.get('rest_route')
  let path = (restRoute !== null ? `/wp-json${restRoute.startsWith('/') ? '' : '/'}${restRoute}` : pathname).replace(/\/+$/, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    return { kind: 'unknown' }
  }
  if (path === '/wc-auth/v1/authorize') return { kind: 'authorize' }
  if (path === '/wp-json' || path === '') return { kind: 'index' }
  if (!path.startsWith('/wp-json/')) return { kind: 'unknown' }
  const rest = path.slice('/wp-json/'.length)
  for (const namespace of WOO_NAMESPACES) {
    if (namespace === 'wc-auth/v1') continue
    if (rest === namespace) return { kind: 'namespace', namespace }
    if (rest.startsWith(`${namespace}/`)) {
      const segments = rest.slice(namespace.length + 1).split('/').filter(Boolean)
      return { kind: 'route', namespace, segments }
    }
  }
  return { kind: 'unknown' }
}

// ── The log ─────────────────────────────────────────────────────────────────

/** The body's field names, and for a few small descriptive fields their values. */
function bodySummary(body: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(body).slice(0, 60)
  const summary: Record<string, unknown> = { bodyKeys: keys }
  for (const field of ['status', 'type', 'topic', 'scope']) {
    if (typeof body[field] === 'string') summary[`body_${field}`] = String(body[field]).slice(0, 60)
  }
  if (Array.isArray(body['meta_data'])) {
    summary['metaKeys'] = (body['meta_data'] as Array<Record<string, unknown>>)
      .map((entry) => String(entry?.['key'] ?? ''))
      .filter(Boolean)
      .slice(0, 40)
  }
  if (Array.isArray(body['attributes'])) {
    summary['attributeNames'] = (body['attributes'] as Array<Record<string, unknown>>)
      .map((entry) => String(entry?.['name'] ?? entry?.['id'] ?? ''))
      .slice(0, 10)
  }
  return summary
}

/** Query parameter names, never values: `consumer_secret` is one of them. */
const queryKeys = (search: URLSearchParams) => [...new Set([...search.keys()])].slice(0, 40)

async function writeLog(hostId: string, entry: Record<string, unknown>): Promise<void> {
  const now = Date.now()
  await firebaseAdmin
    .app()
    .firestore()
    .collection('hosts')
    .doc(hostId)
    .collection('wooRequests')
    .doc(createResourceUid())
    .set({ ...entry, atMs: now, expiresAt: firebaseAdmin.firestore.Timestamp.fromMillis(now + WOO_REQUEST_LOG_TTL_MS) })
    .catch((error: unknown) => console.warn('woo: request not logged', hostId, error instanceof Error ? error.message : error))
}

// ── The route ───────────────────────────────────────────────────────────────

async function readBody(request: Request): Promise<Record<string, unknown> | 'too_large' | 'invalid'> {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'DELETE') return {}
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > WOO_MAX_BODY_BYTES) return 'too_large'
  const text = await request.text()
  if (text.length > WOO_MAX_BODY_BYTES) return 'too_large'
  if (!text.trim()) return {}
  const type = String(request.headers.get('content-type') ?? '')
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text))
  }
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : 'invalid'
  } catch {
    return 'invalid'
  }
}

function storeOrigin(request: Request, url: URL): string {
  const forwarded = String(request.headers.get('x-forwarded-host') ?? '').split(',')[0].trim()
  return `https://${forwarded || url.host}`
}

function authorizePage(status: number, message: string): Response {
  const escaped = message.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect an app</title>` +
      `<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5">` +
      `<h1 style="font-size:1.4rem">This app could not be connected</h1><p>${escaped}</p>` +
      `<p>Go back to the app and try again. If it keeps happening, contact the app’s support and mention ${PLATFORM_BRAND_NAME}.</p></body>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
  )
}

/** `GET/POST/PUT/PATCH/DELETE /api/commerce/woo/{tenantHost}` — see the file comment. */
export async function wooRoute(request: Request, context: { params: Record<string, string | string[]> }): Promise<Response> {
  const started = Date.now()
  const raw = context.params['host']
  const label = decodeURIComponent(String(Array.isArray(raw) ? raw[0] : (raw ?? '')))
  const url = new URL(request.url)
  const originalPath = request.headers.get(WOO_PATH_HEADER) ?? url.pathname
  const path = parseWooPath(originalPath, url.searchParams)
  const hostId = await hostIdForTenantHost(label).catch(() => null)
  if (!hostId) return wooError(404, 'rest_no_route', 'No store is served at this address.')

  const log: Record<string, unknown> = {
    method: request.method,
    path: (url.searchParams.get('rest_route') ? `?rest_route=${url.searchParams.get('rest_route')}` : originalPath).slice(0, 300),
    queryKeys: queryKeys(url.searchParams),
    userAgent: String(request.headers.get('user-agent') ?? '').slice(0, 200),
    ip: readClientIp(request.headers) ?? null,
  }
  let response: Response
  try {
    response = await answer(request, url, path, hostId, log)
  } catch (error) {
    console.error('woo: request failed', hostId, log['path'], error)
    log['error'] = error instanceof Error ? error.message.slice(0, 300) : 'unknown'
    response = wooError(500, 'woocommerce_rest_internal_error', `${PLATFORM_BRAND_NAME} could not answer this request. Try again.`)
  }
  log['status'] = response.status
  log['ms'] = Date.now() - started
  await writeLog(hostId, log)
  return response
}

async function answer(request: Request, url: URL, path: WooPath, hostId: string, log: Record<string, unknown>): Promise<Response> {
  const method = request.method === 'HEAD' ? 'GET' : request.method
  if (path.kind === 'unknown') return wooNotFound()

  if (path.kind === 'authorize') {
    if (method !== 'GET') return authorizePage(405, 'Open this address in a browser.')
    const params = Object.fromEntries(url.searchParams)
    const validation = validateWooAuthorizeRequest(params)
    log['appName'] = typeof params['app_name'] === 'string' ? params['app_name'].slice(0, 60) : null
    if ('reason' in validation) return authorizePage(400, validation.reason)
    const consoleOrigin = process.env['NEXT_PUBLIC_CONSOLE_URL']?.trim() || 'https://app.aglyn.com'
    return new Response(null, {
      status: 302,
      headers: { location: wooConsentUrl(consoleOrigin, hostId, url.searchParams), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
    })
  }

  const host = (await getHostDocAdmin(hostId)) as Record<string, unknown> | null
  const store: WooStoreFacts = {
    name: String(host?.['name'] ?? host?.['subdomain'] ?? 'Store'),
    origin: storeOrigin(request, url),
  }
  if (path.kind === 'index') return wpJsonIndex(store)
  if (path.kind === 'namespace') return wcNamespaceIndex(path.namespace)

  if (!requestIsSecure(request)) {
    return wooError(400, 'woocommerce_rest_insecure', 'Use the https:// address of this store.')
  }
  const ip = readClientIp(request.headers) ?? 'unknown'
  const rate = await consumeRateLimit(`woo:${hostId}:${ip}`, { limit: WOO_RATE_LIMIT, windowMs: 60_000 })
  if (!rate.allowed) {
    return wooError(429, 'woocommerce_rest_too_many_requests', 'Too many requests; try again shortly.', {
      'retry-after': String(Math.max(1, Math.ceil((rate.resetMs - Date.now()) / 1000))),
    })
  }

  const presented = readWooCredentials(request.headers, url.searchParams)
  if (!presented) return wooError(401, 'woocommerce_rest_cannot_view', 'Sorry, you cannot list resources.')
  log['auth'] = presented.via
  const verified = await verifyWooCredentials(presented, hostId)
  if (verified === WOO_CONNECTION_UNAVAILABLE) {
    return wooError(503, 'woocommerce_rest_unavailable', 'The store could not check this key just now. Try again.')
  }
  if (!verified) return wooError(401, 'woocommerce_rest_authentication_error', 'Consumer key is invalid.')
  log['grantId'] = verified.grantId
  log['appName'] = verified.appName

  const refused = await connectorSiteRefusal(request, hostId)
  if (refused) return wooError(refused.status, 'woocommerce_rest_cannot_view', await refused.text())

  const body = await readBody(request)
  if (body === 'too_large') return wooError(413, 'woocommerce_rest_too_large', 'The request body is too large.')
  if (body === 'invalid') return wooError(400, 'rest_invalid_json', 'The request body is not valid JSON.')
  if (method !== 'GET') Object.assign(log, bodySummary(body))

  const owner = await getOrgForHost(hostId)
  if (!owner || owner.orgId !== verified.orgId) return wooError(401, 'woocommerce_rest_authentication_error', 'Consumer key is invalid.')
  const firestore = firebaseAdmin.app().firestore()
  const api: ApiV1Context = {
    orgId: verified.orgId,
    keyId: verified.grantId,
    keyName: verified.appName,
    credential: 'connected_app',
    uid: verified.uid,
    scopes: verified.scopes,
    org: owner.org,
    firestore,
    headers: {},
    site: { id: hostId, snapshot: await firestore.collection('hosts').doc(hostId).get() },
  }
  // A body-less PUT with fields in the query is how some clients send a
  // small update; WooCommerce reads both.
  const mergedBody = method === 'GET' ? {} : { ...Object.fromEntries([...url.searchParams].filter(([key]) => !/^consumer_|^oauth_|^rest_route$/.test(key))), ...body }
  const ctx: WooRequestContext = {
    hostId,
    origin: store.origin,
    api,
    grantId: verified.grantId,
    appName: verified.appName,
    request: new Request(request.url, { method, headers: request.headers }),
    url,
    segments: path.segments,
    namespace: path.namespace,
    body: method === 'GET' ? {} : mergedBody,
    note: (entry) => Object.assign(log, entry),
  }

  const resource = path.segments[0]
  const answered =
    resource === 'products'
      ? await handleWooProducts(ctx)
      : resource === 'orders'
        ? await handleWooOrders(ctx)
        : await handleWooSystem(ctx, store)
  return answered ?? wooNotFound()
}
