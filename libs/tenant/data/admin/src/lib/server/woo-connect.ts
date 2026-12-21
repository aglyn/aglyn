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
 * STORE APPS THAT SPEAK WOOCOMMERCE, THE PURE HALF.
 *
 * Many apps a store owner already uses — print-on-demand suppliers such as
 * Tapstitch first — connect to a store only through their own WooCommerce
 * connector: the owner types the store's address, the app sends them to
 * `{store}/wc-auth/v1/authorize`, they approve, and the store posts a
 * consumer key and secret to the app's `callback_url`. The app then calls the
 * WooCommerce REST API (`/wp-json/wc/v3/…`) with them.
 *
 * Every store on this platform answers that flow on its own domain. This file
 * holds the rules that need no store: the credential format WooCommerce uses,
 * the authorize request's parameters, the scopes a link grants, and how a
 * request presents its key. The storage half is `woo-connect-store.ts`; the
 * REST surface itself belongs to the commerce plugin.
 *
 * A link is a CONNECTION in the sense of `connector-oauth-store.ts`: one
 * document in `oauthGrants`, naming the workspace and the person who
 * approved it, so it is listed and disconnected with the other connected
 * apps and ends when that person leaves or loses "Manage API keys". It also
 * names the one SITE it was approved for, and a key never reaches another.
 */
import { WOO_CONSENT_PATH } from '@aglyn/aglyn/app-utils/connector-discovery'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { ApiScope } from './api-keys'
import { isReservedClientName, sanitizeClientName } from './connector-oauth'

// ── Credentials ─────────────────────────────────────────────────────────────

/** WooCommerce's own prefixes; apps check them. */
export const WOO_CONSUMER_KEY_PREFIX = 'ck_'
export const WOO_CONSUMER_SECRET_PREFIX = 'cs_'

/** Top-level collection; doc id = SHA-256 of the consumer key. */
export const WOO_CREDENTIALS_COLLECTION = 'wooCredentials'

/** The `clientId` a link's connection carries, so it is never mistaken for an OAuth client's. */
export const WOO_CONNECTION_CLIENT_ID = 'woocommerce'

/** What a link's connection records as its kind. */
export const WOO_CONNECTION_KIND = 'woocommerce'

/**
 * A link lasts while it is used: each use moves its end a year on. A key
 * WooCommerce issues never expires, but one nobody has used for a year is a
 * key nobody will miss.
 */
export const WOO_CONNECTION_IDLE_TTL_MS = 365 * 24 * 60 * 60 * 1000

/** A fresh consumer key and secret, shaped exactly as WooCommerce shapes them. */
export function generateWooCredentials(): { consumerKey: string; consumerSecret: string } {
  return {
    consumerKey: `${WOO_CONSUMER_KEY_PREFIX}${randomBytes(20).toString('hex')}`,
    consumerSecret: `${WOO_CONSUMER_SECRET_PREFIX}${randomBytes(20).toString('hex')}`,
  }
}

const KEY_PATTERN = /^ck_[0-9a-f]{40}$/
const SECRET_PATTERN = /^cs_[0-9a-f]{40}$/

export const isWooConsumerKeyFormat = (value: unknown): value is string =>
  typeof value === 'string' && KEY_PATTERN.test(value)
export const isWooConsumerSecretFormat = (value: unknown): value is string =>
  typeof value === 'string' && SECRET_PATTERN.test(value)

/** SHA-256 hex: the key's document id, and the secret as stored. */
export function hashWooSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/** Compare two hex digests in constant time. */
export function sameDigest(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

/** The last seven characters of a key, as WooCommerce shows a key in its list. */
export const truncatedWooKey = (consumerKey: string): string => consumerKey.slice(-7)

export interface PresentedWooCredentials {
  consumerKey: string
  consumerSecret: string
  /** Where they came from, for the request log. */
  via: 'basic' | 'query'
}

/**
 * The key and secret a request presents, the two ways WooCommerce accepts
 * over HTTPS: HTTP Basic (key as user, secret as password), or the
 * `consumer_key` and `consumer_secret` query parameters. `null` when neither
 * carries a pair. OAuth 1.0a signatures are WooCommerce's plain-HTTP scheme
 * and are not accepted: every store here is HTTPS.
 */
export function readWooCredentials(
  headers: Pick<Headers, 'get'>,
  search: URLSearchParams,
): PresentedWooCredentials | null {
  const authorization = String(headers.get('authorization') ?? '')
  if (/^basic\s+/i.test(authorization)) {
    try {
      const decoded = Buffer.from(authorization.replace(/^basic\s+/i, '').trim(), 'base64').toString('utf8')
      const colon = decoded.indexOf(':')
      if (colon > 0) {
        return { consumerKey: decoded.slice(0, colon), consumerSecret: decoded.slice(colon + 1), via: 'basic' }
      }
    } catch {
      // Fall through to the query.
    }
  }
  const consumerKey = search.get('consumer_key')
  const consumerSecret = search.get('consumer_secret')
  if (consumerKey && consumerSecret) return { consumerKey, consumerSecret, via: 'query' }
  return null
}

// ── Scopes ──────────────────────────────────────────────────────────────────

/** The three permissions a WooCommerce key can carry. */
export type WooKeyPermissions = 'read' | 'write' | 'read_write'

export const WOO_KEY_PERMISSIONS: readonly WooKeyPermissions[] = ['read', 'write', 'read_write']

/**
 * The platform scopes a link grants: the store's products and orders, and
 * nothing else — not its pages, contacts or money. `write` alone reads too,
 * because every WooCommerce write answers the record it wrote.
 */
export function scopesForWooPermissions(permissions: WooKeyPermissions): ApiScope[] {
  const read: ApiScope[] = ['products:read', 'orders:read']
  const write: ApiScope[] = ['products:write', 'orders:write']
  return permissions === 'read' ? read : [...read, ...write]
}

/** The permission a stored scope list amounts to, for the app's own view of its key. */
export function wooPermissionsOf(scopes: readonly string[]): WooKeyPermissions {
  return scopes.includes('products:write') || scopes.includes('orders:write') ? 'read_write' : 'read'
}

// ── The authorize request ───────────────────────────────────────────────────

/** The parameters `/wc-auth/v1/authorize` takes, as WooCommerce names them. */
export const WOO_AUTHORIZE_PARAMS = ['app_name', 'scope', 'user_id', 'return_url', 'callback_url'] as const

export interface WooAuthorizeRequest {
  appName: string
  permissions: WooKeyPermissions
  /** The app's own reference for the store, echoed back verbatim. */
  userId: string
  returnUrl: string
  callbackUrl: string
}

export type WooAuthorizeValidation =
  | { ok: true; request: WooAuthorizeRequest }
  | { ok: false; reason: string }

const MAX_URL_LENGTH = 2048
const MAX_USER_ID_LENGTH = 200

function readUrl(value: unknown, httpsOnly: boolean): URL | null {
  if (typeof value !== 'string' || !value || value.length > MAX_URL_LENGTH) return null
  try {
    const url = new URL(value)
    if (url.username || url.password) return null
    if (httpsOnly ? url.protocol !== 'https:' : url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return url
  } catch {
    return null
  }
}

/**
 * Check an authorize request the way WooCommerce does, and a little harder.
 * WooCommerce requires the callback to be HTTPS; the return address may be
 * HTTP or HTTPS. The app's name is cleaned as a connector's is and may not
 * present itself as the platform.
 */
export function validateWooAuthorizeRequest(params: Record<string, unknown>): WooAuthorizeValidation {
  const appName = sanitizeClientName(params['app_name'])
  if (typeof params['app_name'] !== 'string' || !params['app_name'].trim()) {
    return { ok: false, reason: 'The app did not say what it is called (app_name).' }
  }
  if (isReservedClientName(appName)) return { ok: false, reason: 'The app’s name is not allowed.' }
  const scope = String(params['scope'] ?? '')
  if (!(WOO_KEY_PERMISSIONS as readonly string[]).includes(scope)) {
    return { ok: false, reason: 'The app asked for an unknown permission (scope).' }
  }
  const userId = String(params['user_id'] ?? '')
  if (!userId || userId.length > MAX_USER_ID_LENGTH) {
    return { ok: false, reason: 'The app did not name its account (user_id).' }
  }
  const returnUrl = readUrl(params['return_url'], false)
  if (!returnUrl) return { ok: false, reason: 'The app’s return address is not a web address (return_url).' }
  const callbackUrl = readUrl(params['callback_url'], true)
  if (!callbackUrl) return { ok: false, reason: 'The app’s callback address must be an https address (callback_url).' }
  return {
    ok: true,
    request: {
      appName,
      permissions: scope as WooKeyPermissions,
      userId,
      returnUrl: returnUrl.href,
      callbackUrl: callbackUrl.href,
    },
  }
}

/** The address the app's page is sent back to, with WooCommerce's `success` and `user_id`. */
export function buildWooReturnUrl(returnUrl: string, success: boolean, userId: string): string {
  const url = new URL(returnUrl)
  url.searchParams.set('success', success ? '1' : '0')
  url.searchParams.set('user_id', userId)
  return url.href
}

/** The body WooCommerce posts to `callback_url`, field for field. */
export interface WooCallbackPayload {
  key_id: number
  user_id: string
  consumer_key: string
  consumer_secret: string
  key_permissions: WooKeyPermissions
}

/**
 * A stable integer for a link, which WooCommerce sends as `key_id`: the first
 * six bytes of the grant id's digest. Apps store it; nothing here reads it
 * back.
 */
export function wooKeyIdFor(grantId: string): number {
  return parseInt(createHash('sha256').update(grantId).digest('hex').slice(0, 12), 16) % 2_000_000_000
}

/**
 * Where a store's `/wc-auth/v1/authorize` sends the owner: the console's
 * approval page, with the site and the app's request carried verbatim.
 */
export function wooConsentUrl(consoleOrigin: string, hostId: string, search: URLSearchParams): string {
  const url = new URL(WOO_CONSENT_PATH, consoleOrigin)
  url.searchParams.set('site', hostId)
  for (const name of WOO_AUTHORIZE_PARAMS) {
    const value = search.get(name)
    if (value !== null) url.searchParams.set(name, value)
  }
  return url.href
}
