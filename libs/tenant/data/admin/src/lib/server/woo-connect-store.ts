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
 * STORE APPS THAT SPEAK WOOCOMMERCE, THE STORAGE HALF (see `woo-connect.ts`).
 *
 * - A link is one connection in `oauthGrants` (`kind: 'woocommerce'`, with
 *   the site it was approved for) and one credential in `wooCredentials`,
 *   keyed by the SHA-256 of the consumer key and holding only the SHA-256 of
 *   the secret. Both are written in one batch, and the raw pair exists only
 *   in the post to the app's callback.
 * - A key is good while its connection is: not disconnected, its person
 *   still an org-wide member holding "Manage API keys" (the connected-apps
 *   standard), its site still the workspace's. Each check reads the
 *   connection, so Disconnect takes effect on the next call.
 */
import { Timestamp } from 'firebase-admin/firestore'
import { type ApiScope, normalizeScopes } from './api-keys'
import { CONNECTOR_GRANTS_COLLECTION, describeRedirectTarget, generateConnectorGrantId } from './connector-oauth'
import { checkConnectorLiveness, endsConnection, type LivenessCheck, revokeConnectorGrant } from './connector-oauth-store'
import { firebaseAdmin } from './firebase-admin'
import { getOrgForHost } from './organizations'
import {
  generateWooCredentials,
  hashWooSecret,
  isWooConsumerKeyFormat,
  isWooConsumerSecretFormat,
  type PresentedWooCredentials,
  sameDigest,
  scopesForWooPermissions,
  truncatedWooKey,
  WOO_CONNECTION_CLIENT_ID,
  WOO_CONNECTION_IDLE_TTL_MS,
  WOO_CONNECTION_KIND,
  WOO_CREDENTIALS_COLLECTION,
  type WooCallbackPayload,
  type WooKeyPermissions,
  wooKeyIdFor,
} from './woo-connect'

function db(): FirebaseFirestore.Firestore {
  return firebaseAdmin.app().firestore()
}

const at = (ms: number) => Timestamp.fromMillis(ms)
const msOf = (value: unknown): number =>
  value && typeof (value as { toMillis?: unknown }).toMillis === 'function'
    ? (value as { toMillis: () => number }).toMillis()
    : 0
const isoOf = (value: unknown): string | null => {
  const ms = msOf(value)
  return ms ? new Date(ms).toISOString() : null
}

/** How often a link's `lastUsedAt` and end may be moved, at most. */
const TOUCH_INTERVAL_MS = 60_000

// ── Minting ─────────────────────────────────────────────────────────────────

export interface MintWooConnectionInput {
  orgId: string
  hostId: string
  uid: string
  email: string | null
  appName: string
  permissions: WooKeyPermissions
  callbackUrl: string
  /** The app's own reference for the store, kept to show in Settings. */
  appUserId: string
}

export interface MintedWooConnection {
  grantId: string
  payload: WooCallbackPayload
}

/**
 * Create a link: its connection and its credential, in one batch. Answers the
 * body to post to the app's callback, which is the only place the raw key and
 * secret ever exist.
 */
export async function mintWooConnection(input: MintWooConnectionInput, now = Date.now()): Promise<MintedWooConnection> {
  const grantId = generateConnectorGrantId()
  const { consumerKey, consumerSecret } = generateWooCredentials()
  const scopes = scopesForWooPermissions(input.permissions)
  const batch = db().batch()
  batch.create(db().collection(CONNECTOR_GRANTS_COLLECTION).doc(grantId), {
    grantId,
    kind: WOO_CONNECTION_KIND,
    orgId: input.orgId,
    hostId: input.hostId,
    uid: input.uid,
    connectedByEmail: input.email,
    clientId: WOO_CONNECTION_CLIENT_ID,
    clientName: input.appName,
    redirectHost: describeRedirectTarget(input.callbackUrl).label,
    appUserId: input.appUserId.slice(0, 200),
    truncatedKey: truncatedWooKey(consumerKey),
    scopes,
    createdAt: at(now),
    lastUsedAt: null,
    revokedAt: null,
    revokedReason: null,
    expiresAt: at(now + WOO_CONNECTION_IDLE_TTL_MS),
  })
  batch.create(db().collection(WOO_CREDENTIALS_COLLECTION).doc(hashWooSecret(consumerKey)), {
    grantId,
    orgId: input.orgId,
    hostId: input.hostId,
    uid: input.uid,
    secretHash: hashWooSecret(consumerSecret),
    createdAt: at(now),
    expiresAt: at(now + WOO_CONNECTION_IDLE_TTL_MS),
  })
  await batch.commit()
  return {
    grantId,
    payload: {
      key_id: wooKeyIdFor(grantId),
      user_id: input.appUserId,
      consumer_key: consumerKey,
      consumer_secret: consumerSecret,
      key_permissions: input.permissions,
    },
  }
}

// ── Verifying ───────────────────────────────────────────────────────────────

export interface VerifiedWooConnection {
  orgId: string
  hostId: string
  /** The connection id: what rate limits and attribution follow. */
  grantId: string
  uid: string
  scopes: ApiScope[]
  /** The name the app gave itself. */
  appName: string
}

/** A read failed: the caller says "try again" rather than "unauthorized". */
export const WOO_CONNECTION_UNAVAILABLE = 'unavailable' as const

/**
 * Resolve the key a request presents, for the site the request reached.
 * `null` when the pair is malformed, unknown, wrong, for another site, or its
 * connection has ended or is no longer live (a "no" from liveness that ends
 * connections also revokes this one, as a connector's does).
 */
export async function verifyWooCredentials(
  presented: PresentedWooCredentials,
  hostId: string,
  options: { now?: number; liveness?: LivenessCheck; orgIdForHost?: (hostId: string) => Promise<string | null> } = {},
): Promise<VerifiedWooConnection | null | typeof WOO_CONNECTION_UNAVAILABLE> {
  const now = options.now ?? Date.now()
  const liveness = options.liveness ?? checkConnectorLiveness
  const orgIdForHost = options.orgIdForHost ?? (async (id: string) => (await getOrgForHost(id))?.orgId ?? null)
  if (!isWooConsumerKeyFormat(presented.consumerKey) || !isWooConsumerSecretFormat(presented.consumerSecret)) return null
  try {
    const credential = await db().collection(WOO_CREDENTIALS_COLLECTION).doc(hashWooSecret(presented.consumerKey)).get()
    const stored = credential.data()
    if (!credential.exists || !stored) return null
    if (!sameDigest(String(stored.secretHash ?? ''), hashWooSecret(presented.consumerSecret))) return null
    if (stored.hostId !== hostId) return null
    const grantRef = db().collection(CONNECTOR_GRANTS_COLLECTION).doc(String(stored.grantId ?? ''))
    const grantSnap = await grantRef.get()
    const grant = grantSnap.data()
    if (!grantSnap.exists || !grant || grant.revokedAt || grant.kind !== WOO_CONNECTION_KIND) return null
    if (grant.hostId !== hostId || grant.orgId !== stored.orgId || grant.uid !== stored.uid) return null
    if (msOf(grant.expiresAt) <= now) return null
    // The site may have moved to another workspace since the link was made;
    // the old workspace's link stops reaching it, as its API keys do.
    if ((await orgIdForHost(hostId)) !== grant.orgId) return null
    const verdict = await liveness(String(grant.orgId), String(grant.uid))
    if (verdict !== 'live') {
      if (endsConnection(verdict)) await revokeConnectorGrant(grantRef.id, verdict, now).catch(() => undefined)
      return null
    }
    if (now - msOf(grant.lastUsedAt) > TOUCH_INTERVAL_MS) {
      const expiresAt = at(now + WOO_CONNECTION_IDLE_TTL_MS)
      grantRef.update({ lastUsedAt: at(now), expiresAt }).catch(() => undefined)
      credential.ref.update({ expiresAt }).catch(() => undefined)
    }
    return {
      orgId: String(grant.orgId),
      hostId,
      grantId: grantRef.id,
      uid: String(grant.uid),
      scopes: normalizeScopes(Array.isArray(grant.scopes) ? grant.scopes.map(String) : []),
      appName: String(grant.clientName ?? ''),
    }
  } catch {
    return WOO_CONNECTION_UNAVAILABLE
  }
}

// ── Listing ─────────────────────────────────────────────────────────────────

/** A site's link as its Integrations page lists it. No secret, no hash. */
export interface PublicWooConnection {
  grantId: string
  appName: string
  /** Where its keys were sent. */
  sentTo: string
  /** The last seven characters of its key, as the app may show it. */
  keyEnding: string | null
  connectedBy: string | null
  connectedAt: string | null
  lastUsedAt: string | null
  access: 'read' | 'read_write'
}

/**
 * Whether a link still acts for its store: not ended, not expired, the site
 * still in the link's workspace, and the person who approved it still able
 * to. What a request's key is checked against, for a webhook the link
 * registered. Does not slide the link's expiry: only the app's own calls do.
 */
export async function wooConnectionIsLive(
  grantId: string,
  hostId: string,
  now = Date.now(),
  options: { liveness?: typeof checkConnectorLiveness } = {},
): Promise<boolean> {
  if (!grantId) return false
  const grantSnap = await db().collection(CONNECTOR_GRANTS_COLLECTION).doc(grantId).get()
  const grant = grantSnap.data()
  if (!grantSnap.exists || !grant || grant.revokedAt || grant.kind !== WOO_CONNECTION_KIND || grant.hostId !== hostId) return false
  if (msOf(grant.expiresAt) <= now) return false
  if ((await getOrgForHost(hostId))?.orgId !== grant.orgId) return false
  return (await (options.liveness ?? checkConnectorLiveness)(String(grant.orgId), String(grant.uid))) === 'live'
}

/** One site's live links, newest first. */
export async function listWooConnections(orgId: string, hostId: string, now = Date.now()): Promise<PublicWooConnection[]> {
  if (!orgId || !hostId) return []
  const snap = await db()
    .collection(CONNECTOR_GRANTS_COLLECTION)
    .where('orgId', '==', orgId)
    .where('kind', '==', WOO_CONNECTION_KIND)
    .get()
  return snap.docs
    .map((doc) => doc.data())
    .filter((data) => data.hostId === hostId && !data.revokedAt && msOf(data.expiresAt) > now)
    .sort((a, b) => msOf(b.createdAt) - msOf(a.createdAt))
    .map((data) => {
      const scopes = Array.isArray(data.scopes) ? data.scopes.map(String) : []
      return {
        grantId: String(data.grantId),
        appName: String(data.clientName ?? ''),
        sentTo: String(data.redirectHost ?? ''),
        keyEnding: typeof data.truncatedKey === 'string' ? data.truncatedKey : null,
        connectedBy: typeof data.connectedByEmail === 'string' ? data.connectedByEmail : null,
        connectedAt: isoOf(data.createdAt),
        lastUsedAt: isoOf(data.lastUsedAt),
        access: scopes.includes('products:write') || scopes.includes('orders:write') ? 'read_write' : 'read',
      }
    })
}

/**
 * Disconnect one of a site's links. `false` when it is not this site's, not
 * a link, or has already ended.
 */
export async function disconnectWooConnection(orgId: string, hostId: string, grantId: unknown, now = Date.now()): Promise<boolean> {
  if (typeof grantId !== 'string' || !grantId) return false
  const snap = await db().collection(CONNECTOR_GRANTS_COLLECTION).doc(grantId).get()
  const data = snap.data()
  if (!snap.exists || !data || data.orgId !== orgId || data.hostId !== hostId || data.kind !== WOO_CONNECTION_KIND) {
    return false
  }
  if (data.revokedAt) return false
  return revokeConnectorGrant(grantId, 'disconnected', now)
}

// ── The callback ────────────────────────────────────────────────────────────

/** How long the app's callback has to answer, as WooCommerce allows it. */
export const WOO_CALLBACK_TIMEOUT_MS = 15_000

export type WooCallbackOutcome = { ok: true } | { ok: false; reason: 'address' | 'status' | 'network'; status?: number }

/** The guard primitives and the transport, injectable for a spec. */
export interface WooCallbackDeps {
  resolvePublicIp(hostname: string): Promise<string | null>
  createPinnedDispatcher(ip: string): unknown
  fetch(url: string, init: Record<string, unknown>): Promise<Response>
}

// The SSRF guard loads undici, so it is loaded on the first callback rather
// than by everything that imports this package's barrel.
async function loadRealDeps(): Promise<WooCallbackDeps> {
  const guard = await import('./serve-plugin-fetch')
  return {
    resolvePublicIp: guard.resolvePublicIp,
    createPinnedDispatcher: guard.createPinnedDispatcher,
    fetch: (url, init) => fetch(url, init as RequestInit),
  }
}

/**
 * Post the new key to the app's callback, as WooCommerce does: JSON, and only
 * a 2xx counts. The address is the app's to choose, so the post goes through
 * the platform's SSRF guard — https on the default port, a name resolving
 * only to public addresses, a socket pinned to the address checked — and
 * follows no redirect.
 */
export async function postWooCallback(
  callbackUrl: string,
  payload: WooCallbackPayload,
  given?: WooCallbackDeps,
): Promise<WooCallbackOutcome> {
  let url: URL
  try {
    url = new URL(callbackUrl)
  } catch {
    return { ok: false, reason: 'address' }
  }
  if (url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || url.password) {
    return { ok: false, reason: 'address' }
  }
  const deps = given ?? (await loadRealDeps())
  const ip = await deps.resolvePublicIp(url.hostname)
  if (!ip) return { ok: false, reason: 'address' }
  const dispatcher = deps.createPinnedDispatcher(ip)
  try {
    const response = await deps.fetch(url.href, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(WOO_CALLBACK_TIMEOUT_MS),
      dispatcher,
    })
    await response.body?.cancel().catch(() => undefined)
    return response.status >= 200 && response.status < 300 ? { ok: true } : { ok: false, reason: 'status', status: response.status }
  } catch {
    return { ok: false, reason: 'network' }
  } finally {
    const closable = dispatcher as { close?: () => Promise<void> }
    await closable.close?.().catch(() => undefined)
  }
}
