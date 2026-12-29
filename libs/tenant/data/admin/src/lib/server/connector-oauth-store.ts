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
 * CONNECTOR SIGN-IN, THE STORE (AGL-4225).
 *
 * Five Admin-SDK-only collections, deny-all in the rules:
 *
 *  - `oauthClients/{clientId}` — a registration: name, redirect addresses,
 *    and an `expiresAt` that every use pushes on. Unused ones lapse.
 *  - `oauthCodes/{sha256}` — one approval, waiting to be exchanged. Bound to
 *    the client, the address, the PKCE challenge, the workspace, the person
 *    and the access chosen. Single use; a second use revokes what the first
 *    produced.
 *  - `oauthGrants/{grantId}` — a CONNECTION: one app, one workspace, one
 *    person. What Settings lists and Disconnect revokes, and the identity a
 *    connector's calls are rate limited and attributed under.
 *  - `oauthRefreshTokens/{sha256}` — rotated on every use; an old one that
 *    comes back revokes the connection.
 *  - `oauthAccessTokens/{sha256}` — one hour each.
 *
 * ONE SIGN-IN MAY COVER SEVERAL WORKSPACES (AGL-4347). Each still gets its
 * own `oauthGrants` document, so Settings, Disconnect, rate limits, billing,
 * attribution and erasure stay per workspace; what they share is a
 * `connectionId`, and the credentials of such a sign-in name every grant
 * (`grantIds`) and that id. Disconnecting one workspace leaves the others
 * working. The mark is the `connectionId`, never the count: a sign-in made
 * for several goes on requiring each call to name its workspace even after
 * all but one were disconnected, so a call meant for a workspace that left
 * can never land in the one that stayed. A sign-in for one workspace is
 * stored exactly as it was before (`grantId`, `orgId`, no `connectionId`).
 *
 * Every `expiresAt` is a Firestore Timestamp and carries a TTL policy, and
 * every reader checks it too: TTL deletion is a background sweep that can lag
 * by a day, so it is housekeeping and never the check.
 *
 * A CONNECTION IS LIVE only while its person still belongs to the workspace
 * with the "Manage API keys" permission (`org.apiKeys`) — the permission it
 * took to connect — and the connection is not revoked. That is checked on
 * EVERY call (`verifyConnectorAccessToken`), not only at refresh: a removed
 * member's app stops on its next call rather than an hour later. A
 * connection found dead that way is revoked, so Settings stops listing it.
 * Workspace lockdown and the plan check run per call in `authenticateApiV1`,
 * the same chokepoint API keys go through. A full lock also refuses a
 * refresh — as "try again later", never as a dead credential — and revokes
 * nothing: a lock is temporary, and a connection survives it as a key does.
 */
import { isOrgWideMember } from '@aglyn/aglyn/app-utils/organizations'
import { checkEntitlement } from '@aglyn/aglyn/app-utils/plan-entitlements'
import { Timestamp } from 'firebase-admin/firestore'
import { type ApiKeyGrant, type ApiScope, normalizeScopes } from './api-keys'
import {
  accessLevelOf,
  CONNECTOR_ACCESS_TOKEN_TTL_MS,
  CONNECTOR_ACCESS_TOKENS_COLLECTION,
  CONNECTOR_CLIENT_IDLE_TTL_MS,
  CONNECTOR_CLIENT_UNUSED_TTL_MS,
  CONNECTOR_CLIENTS_COLLECTION,
  CONNECTOR_CODE_TTL_MS,
  CONNECTOR_CODES_COLLECTION,
  CONNECTOR_GRANTS_COLLECTION,
  CONNECTOR_REFRESH_REUSE_GRACE_MS,
  CONNECTOR_REFRESH_TOKEN_TTL_MS,
  CONNECTOR_REFRESH_TOKENS_COLLECTION,
  type ConnectorAccessLevel,
  describeRedirectTarget,
  generateConnectorAccessToken,
  deriveConnectorClientId,
  generateConnectorCode,
  generateConnectorGrantId,
  generateConnectorRefreshToken,
  hashConnectorSecret,
  isConnectorAccessTokenFormat,
  isConnectorClientIdFormat,
  isConnectorCodeFormat,
  isConnectorGrantIdFormat,
  isConnectorRefreshTokenFormat,
  type RegisteredConnectorClient,
  verifyPkceS256,
} from './connector-oauth'
import { firebaseAdmin } from './firebase-admin'
import { getLockdownVerdict } from './lockdown'
import { consumeRateLimit } from './rate-limit-store'
import { memberHasOrgPermission, resolveOrgMembership } from './organizations'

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

/** What a refresh refused by a lock tells the client to wait, in seconds. */
const LOCKED_RETRY_AFTER_SEC = 300

/** How often `lastUsedAt` may be written for one connection, at most. */
const LAST_USED_WRITE_INTERVAL_MS = 60_000
/** How often a client's idle clock may be pushed on, at most. */
const CLIENT_TOUCH_INTERVAL_MS = 24 * 60 * 60 * 1000

// ── Liveness ────────────────────────────────────────────────────────────────

/** Why a connection may not be used, or `live`. */
export type ConnectorLiveness = 'live' | 'not_member' | 'no_permission' | 'locked' | 'plan'

export interface ConnectorLivenessOptions {
  /** Also refuse a workspace that a full lock covers for this person. */
  lockdown?: boolean
  /** Also refuse a workspace whose plan lacks API access. */
  entitlement?: boolean
}

/**
 * May `uid` still act for `orgId` through a connector?
 *
 * The same standard the API keys route holds a key MANAGER to: an org-wide
 * member (a site collaborator's reach is a list of sites, and a connector
 * reads org-wide) holding `org.apiKeys`. No staff bypass — a connection acts
 * as a person, and staff are not that person.
 */
export async function checkConnectorLiveness(
  orgId: string,
  uid: string,
  options: ConnectorLivenessOptions = {},
): Promise<ConnectorLiveness> {
  const membership = await resolveOrgMembership(uid, orgId)
  if (!membership || !isOrgWideMember(membership.member)) return 'not_member'
  if (!(await memberHasOrgPermission(orgId, membership.member, 'org.apiKeys'))) {
    return 'no_permission'
  }
  if (options.lockdown || options.entitlement) {
    const org = (await db().collection('orgs').doc(orgId).get()).data()
    if (!org) return 'not_member'
    if (options.lockdown && (await getLockdownVerdict({ uid, org, intent: 'read' }))) {
      return 'locked'
    }
    if (options.entitlement && !checkEntitlement(org, 'apiAccess')) return 'plan'
  }
  return 'live'
}

/**
 * Which refusals END a connection: the person is no longer an org-wide
 * member, or no longer holds "Manage API keys". A lock or a plan change is
 * the workspace's passing state, and refuses without revoking (AGL-4225).
 */
export function endsConnection(verdict: ConnectorLiveness): boolean {
  return verdict === 'not_member' || verdict === 'no_permission'
}

/** Injected by tests; the real check otherwise. */
export type LivenessCheck = typeof checkConnectorLiveness

// ── Clients ─────────────────────────────────────────────────────────────────

export interface ConnectorClientRegistration {
  clientId: string
  clientName: string
  redirectUris: string[]
  /** When the client was first registered — a repeat keeps the original. */
  issuedAtMs: number
  /** False when an identical registration already existed and was reused. */
  created: boolean
}

export interface RegisterOptions {
  /**
   * May this call create a NEW client? The route says no when the caller's
   * address has spent its creation budget; a repeat of an existing
   * registration is still answered. `null` is returned when creating was
   * needed and refused.
   */
  mayCreate?: boolean
}

/**
 * Store a validated registration, IDEMPOTENTLY. The caller has run
 * `validateClientRegistration`.
 *
 * The id is derived from the registration (`deriveConnectorClientId`), so an
 * identical one finds its own document: it is returned as it stands and at
 * most its idle clock is pushed on, at most once a day — never a second
 * document. A lapsed one (past `expiresAt`, not yet swept) is registered
 * afresh in place. One transaction, so two identical registrations at once
 * cannot both create.
 */
export async function registerConnectorClient(
  input: { clientName: string; redirectUris: string[] },
  now = Date.now(),
  options: RegisterOptions = {},
): Promise<ConnectorClientRegistration | null> {
  const clientId = deriveConnectorClientId(input.clientName, input.redirectUris)
  const ref = db().collection(CONNECTOR_CLIENTS_COLLECTION).doc(clientId)
  return db().runTransaction(async (tx): Promise<ConnectorClientRegistration | null> => {
    const snap = await tx.get(ref)
    const existing = snap.exists ? (snap.data() ?? {}) : null
    if (existing && msOf(existing.expiresAt) > now) {
      // A repeat extends only a client a person has approved. An unapproved
      // one keeps the week it was created with, however often it is
      // re-registered — otherwise repeats could keep junk alive forever and
      // the storage bound in the register route would not hold.
      if (existing.firstUsedAt && now - msOf(existing.lastUsedAt) >= CLIENT_TOUCH_INTERVAL_MS) {
        tx.update(ref, { lastUsedAt: at(now), expiresAt: at(now + CONNECTOR_CLIENT_IDLE_TTL_MS) })
      }
      return {
        clientId,
        clientName: String(existing.clientName ?? input.clientName),
        redirectUris: Array.isArray(existing.redirectUris) ? existing.redirectUris.map(String) : input.redirectUris,
        issuedAtMs: msOf(existing.createdAt) || now,
        created: false,
      }
    }
    if (options.mayCreate === false) return null
    tx.set(ref, {
      clientId,
      clientName: input.clientName,
      redirectUris: input.redirectUris,
      createdAt: at(now),
      lastUsedAt: at(now),
      firstUsedAt: null,
      expiresAt: at(now + CONNECTOR_CLIENT_UNUSED_TTL_MS),
    })
    return { clientId, clientName: input.clientName, redirectUris: input.redirectUris, issuedAtMs: now, created: true }
  })
}

/** A live registration, or `null` when it is unknown or has lapsed. */
export async function readConnectorClient(
  clientId: unknown,
  now = Date.now(),
): Promise<RegisteredConnectorClient | null> {
  if (!isConnectorClientIdFormat(clientId)) return null
  const snap = await db().collection(CONNECTOR_CLIENTS_COLLECTION).doc(clientId).get()
  if (!snap.exists) return null
  const data = snap.data() ?? {}
  if (msOf(data.expiresAt) <= now) return null
  return {
    clientId,
    clientName: String(data.clientName ?? ''),
    redirectUris: Array.isArray(data.redirectUris) ? data.redirectUris.map(String) : [],
  }
}

/** Push a client's idle clock on. At most once a day; never fails the caller. */
async function touchConnectorClient(clientId: string, now: number): Promise<void> {
  try {
    const ref = db().collection(CONNECTOR_CLIENTS_COLLECTION).doc(clientId)
    const snap = await ref.get()
    if (!snap.exists) return
    const data = snap.data() ?? {}
    // A first approval promotes an unused registration to its full idle life
    // at once; after that, at most one write a day.
    const promote = !data.firstUsedAt
    if (!promote && now - msOf(data.lastUsedAt) < CLIENT_TOUCH_INTERVAL_MS) return
    await ref.update({
      lastUsedAt: at(now),
      expiresAt: at(now + CONNECTOR_CLIENT_IDLE_TTL_MS),
      ...(promote ? { firstUsedAt: at(now) } : {}),
    })
  } catch {
    // Housekeeping only: a missed touch costs at most a later re-registration.
  }
}

/** Unapproved clients one account may approve — promote to the full idle life — per day. */
export const CONNECTOR_PROMOTIONS_PER_DAY = 20

/**
 * May `uid` approve `clientId` now? Always for a client already approved by
 * anyone. For a client nobody has approved yet, the first approval promotes
 * it from the week an unapproved registration lives to the full idle life,
 * so each account may promote at most {@link CONNECTOR_PROMOTIONS_PER_DAY}
 * distinct clients a day — otherwise one account's approvals could keep an
 * unlimited number of junk registrations alive. Counted on the durable
 * per-key limiter, so it holds across instances.
 */
export async function reserveClientPromotion(uid: string, clientId: string, now = Date.now()): Promise<boolean> {
  const snap = await db().collection(CONNECTOR_CLIENTS_COLLECTION).doc(clientId).get()
  if (snap.exists && snap.data()?.firstUsedAt) return true
  const result = await consumeRateLimit(`oauth-promote:${uid}`, {
    limit: CONNECTOR_PROMOTIONS_PER_DAY,
    windowMs: 24 * 60 * 60 * 1000,
    now,
  })
  return result.allowed
}

// ── Codes ───────────────────────────────────────────────────────────────────

export interface MintCodeInput {
  clientId: string
  redirectUri: string
  codeChallenge: string
  orgId: string
  /**
   * Every workspace approved, when there are several (AGL-4347); `orgId` is
   * then the first of them. Left out, the approval is for `orgId` alone.
   */
  orgIds?: readonly string[]
  uid: string
  /** The approver's address, shown in Settings as who connected the app. */
  email: string | null
  scopes: readonly ApiScope[]
  resource: string | null
}

/** Record an approval and return the one-time code that redeems it. */
export async function mintConnectorCode(input: MintCodeInput, now = Date.now()): Promise<string> {
  const scopes = normalizeScopes(input.scopes)
  if (!scopes.length) throw new Error('A connection needs at least one scope')
  const orgIds = [...new Set([input.orgId, ...(input.orgIds ?? [])])]
  const code = generateConnectorCode()
  await db()
    .collection(CONNECTOR_CODES_COLLECTION)
    .doc(hashConnectorSecret(code))
    .create({
      clientId: input.clientId,
      redirectUri: input.redirectUri,
      codeChallenge: input.codeChallenge,
      orgId: input.orgId,
      ...(orgIds.length > 1 ? { orgIds } : {}),
      uid: input.uid,
      email: input.email ?? null,
      scopes,
      resource: input.resource,
      createdAt: at(now),
      expiresAt: at(now + CONNECTOR_CODE_TTL_MS),
      usedAt: null,
      grantId: null,
    })
  await touchConnectorClient(input.clientId, now)
  return code
}

// ── Token responses ─────────────────────────────────────────────────────────

/** RFC 6749 §5.1, as the token endpoint returns it. */
export interface ConnectorTokenResponse {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  refresh_token: string
  scope: string
}

/**
 * `tokens` on success; `error` and `description` otherwise. Flat rather than
 * a discriminated union: `strictNullChecks` is off repo-wide, and narrowing
 * on a boolean literal does not survive it.
 */
export interface ConnectorTokenResult {
  ok: boolean
  tokens?: ConnectorTokenResponse
  /** For the activity log: one per workspace, set only when the exchange created them. */
  connected?: Array<{ grantId: string; orgId: string; uid: string; email: string | null; clientName: string }>
  error?: 'invalid_grant' | 'invalid_scope' | 'invalid_target' | 'temporarily_unavailable'
  /**
   * The code or refresh token was well-formed and resolved to NOTHING: the
   * one kind of failure the token endpoint counts against the caller's
   * address. A secret that resolved and was refused for another reason —
   * reuse, expiry, the wrong client — is not a guess and is not counted.
   */
  unknown?: boolean
  /** With `temporarily_unavailable`: seconds until a retry is worth making. */
  retryAfterSec?: number
  description?: string
}

const invalidGrant = (description: string): ConnectorTokenResult => ({
  ok: false,
  error: 'invalid_grant',
  description,
})

/** What a pair of credentials stands for: one grant, or several under a connection. */
interface TokenSubject {
  /** Set when the sign-in was for several workspaces (AGL-4347). */
  connectionId: string | null
  grantIds: string[]
  /** The workspace, when the sign-in was for one. */
  orgId: string
  uid: string
  clientId: string
  scopes: ApiScope[]
}

/** The grants a stored code or token stands for, whichever way it names them. */
function grantIdsOf(data: FirebaseFirestore.DocumentData): string[] {
  const ids = Array.isArray(data.grantIds) ? data.grantIds : [data.grantId]
  return ids.filter(isConnectorGrantIdFormat)
}

const connectionIdOf = (data: FirebaseFirestore.DocumentData): string | null =>
  isConnectorGrantIdFormat(data.connectionId) ? data.connectionId : null

const scopesOf = (data: FirebaseFirestore.DocumentData): ApiScope[] =>
  normalizeScopes(Array.isArray(data.scopes) ? data.scopes.map(String) : [])

/** Write the access and refresh token documents for `grant` inside `tx`. */
function issueTokens(
  tx: FirebaseFirestore.Transaction,
  grant: TokenSubject,
  now: number,
): ConnectorTokenResponse {
  const store = db()
  const names = grant.connectionId
    ? { connectionId: grant.connectionId, grantIds: grant.grantIds }
    : { grantId: grant.grantIds[0], orgId: grant.orgId }
  const accessToken = generateConnectorAccessToken()
  const refreshToken = generateConnectorRefreshToken()
  tx.create(store.collection(CONNECTOR_ACCESS_TOKENS_COLLECTION).doc(hashConnectorSecret(accessToken)), {
    ...names,
    uid: grant.uid,
    clientId: grant.clientId,
    scopes: grant.scopes,
    createdAt: at(now),
    expiresAt: at(now + CONNECTOR_ACCESS_TOKEN_TTL_MS),
  })
  tx.create(store.collection(CONNECTOR_REFRESH_TOKENS_COLLECTION).doc(hashConnectorSecret(refreshToken)), {
    ...names,
    uid: grant.uid,
    clientId: grant.clientId,
    createdAt: at(now),
    expiresAt: at(now + CONNECTOR_REFRESH_TOKEN_TTL_MS),
    rotatedAt: null,
  })
  // The client outlives every refresh token issued to it: its idle clock is
  // pushed past this token's life in the same transaction that writes it.
  tx.update(store.collection(CONNECTOR_CLIENTS_COLLECTION).doc(grant.clientId), {
    lastUsedAt: at(now),
    expiresAt: at(now + CONNECTOR_CLIENT_IDLE_TTL_MS),
  })
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: Math.floor(CONNECTOR_ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refreshToken,
    scope: grant.scopes.join(' '),
  }
}

// ── Revocation ──────────────────────────────────────────────────────────────

/** Why a connection ended. Stored on it; never shown with any secret. */
export type ConnectorRevokeReason =
  | 'disconnected'
  | 'client_revoked'
  | 'code_replayed'
  | 'refresh_replayed'
  | 'replaced'
  | ConnectorLiveness

/**
 * End a connection. Every token it issued dies with it, because every token
 * check reads the connection. Idempotent: an ended connection stays ended
 * with its first reason. `expiresAt` moves to now so the TTL sweep clears it.
 */
export async function revokeConnectorGrant(
  grantId: string,
  reason: ConnectorRevokeReason,
  now = Date.now(),
): Promise<boolean> {
  if (!isConnectorGrantIdFormat(grantId)) return false
  const ref = db().collection(CONNECTOR_GRANTS_COLLECTION).doc(grantId)
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (!snap.exists || snap.data()?.revokedAt) return false
    tx.update(ref, { revokedAt: at(now), revokedReason: reason, expiresAt: at(now) })
    return true
  })
}

/** End every grant in `grantIds`; one that fails does not spare the others. */
async function revokeConnectorGrants(
  grantIds: readonly string[],
  reason: ConnectorRevokeReason,
  now: number,
): Promise<void> {
  await Promise.all(grantIds.map((id) => revokeConnectorGrant(id, reason, now).catch(() => undefined)))
}

// ── Exchange ────────────────────────────────────────────────────────────────

export interface ExchangeCodeInput {
  code: unknown
  clientId: unknown
  redirectUri: unknown
  codeVerifier: unknown
  /** RFC 8707 `resource`, when the client sent one. Must match the code's. */
  resource?: unknown
}

/**
 * Trade a code for the first credentials, creating the connection.
 *
 * The code is checked twice. A first read outside any transaction finds the
 * workspace and person so liveness — membership, permission, lock, plan —
 * can be asked (those reads are not this transaction's to hold). Then ONE
 * transaction re-reads the code, refuses it if anything changed, marks it
 * used, and creates the connection and both tokens together: two concurrent
 * exchanges cannot both commit, and nothing is ever half-issued.
 *
 * A code presented after it was used is not just refused: the connection it
 * produced is revoked (RFC 6749 §4.1.2) — but ONLY when the replay carries
 * the client id, the redirect address and a PKCE verifier that answers the
 * code's challenge. A spent code alone (from a browser history, a log, a
 * screenshot) proves nothing about who holds the verifier, and letting it
 * revoke would hand anyone who saw the address a way to disconnect the
 * person. Without the bindings a replay is a plain `invalid_grant`.
 *
 * Bindings that do not match (client, address, verifier) refuse WITHOUT
 * spending the code, so a third party that learns a code cannot burn it out
 * from under the client it was issued to.
 *
 * An approval for several workspaces (AGL-4347) creates one grant for each
 * that is still live; one that stopped being live in between is left out,
 * and the exchange is refused only when none is left.
 */
export async function exchangeConnectorCode(
  input: ExchangeCodeInput,
  options: { now?: number; liveness?: LivenessCheck } = {},
): Promise<ConnectorTokenResult> {
  const now = options.now ?? Date.now()
  const liveness = options.liveness ?? checkConnectorLiveness
  if (!isConnectorCodeFormat(input.code)) return invalidGrant('The code is not valid')
  const ref = db().collection(CONNECTOR_CODES_COLLECTION).doc(hashConnectorSecret(input.code))

  const bindingsHold = (data: FirebaseFirestore.DocumentData): string | null => {
    if (input.clientId !== data.clientId) return 'The code was issued to another client'
    if (typeof input.redirectUri !== 'string' || input.redirectUri !== data.redirectUri) {
      return 'redirect_uri does not match the one the code was issued for'
    }
    if (!verifyPkceS256(input.codeVerifier, data.codeChallenge)) {
      return 'code_verifier does not match the code_challenge'
    }
    // The route has already held a sent `resource` to this server's MCP
    // endpoint; here it must also agree with the one the approval named.
    if (
      typeof input.resource === 'string' &&
      input.resource &&
      typeof data.resource === 'string' &&
      input.resource !== data.resource
    ) {
      return 'resource does not match the authorization request'
    }
    return null
  }

  const first = await ref.get()
  if (!first.exists) return { ...invalidGrant('The code is not valid'), unknown: true }
  const preview = first.data() ?? {}
  if (preview.usedAt) {
    if (bindingsHold(preview)) return invalidGrant('The code is not valid')
    await revokeConnectorGrants(grantIdsOf(preview), 'code_replayed', now)
    return invalidGrant('The code has already been used')
  }
  if (msOf(preview.expiresAt) <= now) return invalidGrant('The code has expired')
  const mismatch = bindingsHold(preview)
  if (mismatch) return invalidGrant(mismatch)

  const uid = String(preview.uid ?? '')
  const several = Array.isArray(preview.orgIds) && preview.orgIds.length > 1
  const approved: string[] = several ? preview.orgIds.map(String) : [String(preview.orgId ?? '')]
  const verdicts = await Promise.all(
    approved.map((orgId) => liveness(orgId, uid, { lockdown: true, entitlement: true })),
  )
  const grants = approved
    .filter((_, index) => verdicts[index] === 'live')
    .map((orgId) => ({ orgId, grantId: generateConnectorGrantId() }))
  if (!grants.length) return invalidGrant('The approval is no longer valid')

  const client = await readConnectorClient(preview.clientId, now)
  if (!client) return invalidGrant('The client is no longer registered')

  const connectionId = several ? generateConnectorGrantId() : null
  const grantIds = grants.map((grant) => grant.grantId)
  type Outcome =
    | { kind: 'issued'; tokens: ConnectorTokenResponse; email: string | null }
    | { kind: 'replayed'; grantIds: string[] }
    | { kind: 'refused'; description: string }
  const outcome: Outcome = await db().runTransaction(async (tx): Promise<Outcome> => {
    const snap = await tx.get(ref)
    if (!snap.exists) return { kind: 'refused', description: 'The code is not valid' }
    const data = snap.data() ?? {}
    if (data.usedAt) {
      if (bindingsHold(data)) return { kind: 'refused', description: 'The code is not valid' }
      return { kind: 'replayed', grantIds: grantIdsOf(data) }
    }
    if (msOf(data.expiresAt) <= now) return { kind: 'refused', description: 'The code has expired' }
    const changed = bindingsHold(data)
    if (changed) return { kind: 'refused', description: changed }

    const scopes = scopesOf(data)
    if (!scopes.length) return { kind: 'refused', description: 'The approval grants nothing' }
    const email = typeof data.email === 'string' ? data.email : null
    tx.update(ref, { usedAt: at(now), ...(connectionId ? { grantIds } : { grantId: grantIds[0] }) })
    for (const { grantId, orgId } of grants) {
      tx.create(db().collection(CONNECTOR_GRANTS_COLLECTION).doc(grantId), {
        grantId,
        ...(connectionId ? { connectionId } : {}),
        orgId,
        uid,
        connectedByEmail: email,
        clientId: client.clientId,
        clientName: client.clientName,
        redirectHost: describeRedirectTarget(String(data.redirectUri)).label,
        scopes,
        createdAt: at(now),
        lastUsedAt: at(now),
        revokedAt: null,
        revokedReason: null,
        expiresAt: at(now + CONNECTOR_REFRESH_TOKEN_TTL_MS),
      })
    }
    const tokens = issueTokens(
      tx,
      { connectionId, grantIds, orgId: grants[0].orgId, uid, clientId: client.clientId, scopes },
      now,
    )
    return { kind: 'issued', tokens, email }
  })

  if (outcome.kind === 'replayed') {
    await revokeConnectorGrants(outcome.grantIds, 'code_replayed', now)
    return invalidGrant('The code has already been used')
  }
  if (outcome.kind === 'refused') return invalidGrant(outcome.description)

  await replaceEarlierConnections({ grants, clientId: client.clientId, uid }, now)
  return {
    ok: true,
    tokens: outcome.tokens,
    connected: grants.map(({ grantId, orgId }) => ({
      grantId,
      orgId,
      uid,
      email: outcome.email,
      clientName: client.clientName,
    })),
  }
}

/**
 * A client that connects the same person to the same workspace again is
 * replacing its credentials, not adding a second set: the earlier connection
 * is ended, so Settings shows one row per app and an abandoned refresh token
 * cannot be revived. A different app, workspace or person is untouched.
 */
async function replaceEarlierConnections(
  current: { grants: ReadonlyArray<{ grantId: string; orgId: string }>; clientId: string; uid: string },
  now: number,
): Promise<void> {
  try {
    const snap = await db()
      .collection(CONNECTOR_GRANTS_COLLECTION)
      .where('clientId', '==', current.clientId)
      .where('uid', '==', current.uid)
      .get()
    for (const doc of snap.docs) {
      const data = doc.data()
      if (data.revokedAt || current.grants.some((grant) => grant.grantId === doc.id)) continue
      if (!current.grants.some((grant) => grant.orgId === data.orgId)) continue
      await revokeConnectorGrant(doc.id, 'replaced', now)
    }
  } catch {
    // The new connection is already valid; an old row left listed is cosmetic
    // and still dies on its own refresh-token expiry.
  }
}

// ── Refresh ─────────────────────────────────────────────────────────────────

export interface RefreshInput {
  refreshToken: unknown
  clientId: unknown
  /** Optional narrowing, space-separated. Never a widening. */
  scope?: unknown
}

/**
 * Rotate a refresh token: the presented one is spent and a new pair issued.
 *
 * A refresh token presented AFTER it was rotated is evidence that two
 * parties hold it, and the connection is revoked — the legitimate client
 * re-connects, the other loses everything (OAuth 2.1 §4.3.1). The exception
 * is {@link CONNECTOR_REFRESH_REUSE_GRACE_MS} right after the rotation: a
 * client that lost the answer and retries is refused (`invalid_grant`) but
 * the connection survives, and the pair the first call issued keeps working.
 * The retry gets no credentials, so the window grants nothing to a thief.
 *
 * Liveness is asked here with the lock check on. A removed member, or one
 * who lost the permission, ends the connection at the latest at the next
 * refresh. A full lock is answered `temporarily_unavailable` with a retry
 * time and changes nothing, because `invalid_grant` would make the client
 * throw its refresh token away and disconnect the person over a lock.
 *
 * A sign-in for several workspaces (AGL-4347) refreshes while ANY of them is
 * live. One whose person lost it is ended and dropped from the new pair; one
 * that is only locked stays in it, and its own calls are refused until the
 * lock lifts.
 */
export async function refreshConnectorTokens(
  input: RefreshInput,
  options: { now?: number; liveness?: LivenessCheck } = {},
): Promise<ConnectorTokenResult> {
  const now = options.now ?? Date.now()
  const liveness = options.liveness ?? checkConnectorLiveness
  if (!isConnectorRefreshTokenFormat(input.refreshToken)) {
    return invalidGrant('The refresh token is not valid')
  }
  const ref = db()
    .collection(CONNECTOR_REFRESH_TOKENS_COLLECTION)
    .doc(hashConnectorSecret(input.refreshToken))

  const first = await ref.get()
  if (!first.exists) return { ...invalidGrant('The refresh token is not valid'), unknown: true }
  const preview = first.data() ?? {}
  if (input.clientId !== preview.clientId) return invalidGrant('The refresh token was issued to another client')
  const grantIds = grantIdsOf(preview)
  if (preview.rotatedAt) {
    if (!withinReuseGrace(preview.rotatedAt, now)) {
      await revokeConnectorGrants(grantIds, 'refresh_replayed', now)
    }
    return invalidGrant('The refresh token has already been used')
  }
  if (msOf(preview.expiresAt) <= now) return invalidGrant('The refresh token has expired')

  const grantRefs = grantIds.map((id) => db().collection(CONNECTOR_GRANTS_COLLECTION).doc(id))
  const held = (await Promise.all(grantRefs.map((grantRef) => grantRef.get())))
    .map((snap, index) => ({ grantId: grantIds[index], data: snap.exists ? snap.data() : undefined }))
    .filter(({ data }) => data && !data.revokedAt)
  if (!held.length) return invalidGrant('The connection has ended')
  const verdicts = await Promise.all(
    held.map(({ data }) => liveness(String(data?.orgId ?? ''), String(preview.uid ?? ''), { lockdown: true })),
  )
  // Losing membership or the permission ends a workspace's grant, whatever
  // the others answer; it is revoked before the transaction, which then
  // leaves it out of the new pair.
  await Promise.all(
    verdicts.map((verdict, index) =>
      endsConnection(verdict)
        ? revokeConnectorGrant(held[index].grantId, verdict, now).catch(() => undefined)
        : undefined,
    ),
  )
  if (!verdicts.includes('live')) {
    // A lock is temporary and is the workspace's or the platform's state, not
    // the person's: the refresh is refused and the connection kept, exactly
    // as an API key survives a lock.
    if (verdicts.includes('locked')) {
      return {
        ok: false,
        error: 'temporarily_unavailable',
        description: 'The workspace is locked; try again later',
        retryAfterSec: LOCKED_RETRY_AFTER_SEC,
      }
    }
    return invalidGrant('The connection is no longer valid')
  }
  const ended = new Set(held.filter((_, index) => endsConnection(verdicts[index])).map(({ grantId }) => grantId))

  const clientRef = db().collection(CONNECTOR_CLIENTS_COLLECTION).doc(String(preview.clientId))
  type Outcome =
    | { kind: 'issued'; tokens: ConnectorTokenResponse }
    | { kind: 'replayed'; graced: boolean }
    | { kind: 'refused'; error: 'invalid_grant' | 'invalid_scope'; description: string }
  const outcome: Outcome = await db().runTransaction(async (tx): Promise<Outcome> => {
    // ONE read, never three. Separate `tx.get`s are separate RPCs: the first
    // opens the transaction and the others name it by id. Two refreshes of one
    // token deadlock on purpose (each holds the token, one commits the grant),
    // and when the store aborts a loser's read for that, a sibling read still
    // in flight is answered "Transaction is invalid or closed" — which is not
    // retryable, so the loser threw instead of retrying into `replayed`.
    // `getAll` takes every lock in the request that opens the
    // transaction, so contention can only surface as a retryable abort.
    const [snap, clientSnap, ...grantSnaps] = await tx.getAll(ref, clientRef, ...grantRefs)
    if (!snap.exists) return { kind: 'refused', error: 'invalid_grant', description: 'The refresh token is not valid' }
    const data = snap.data() ?? {}
    if (data.rotatedAt) return { kind: 'replayed', graced: withinReuseGrace(data.rotatedAt, now) }
    if (!clientSnap.exists) {
      return { kind: 'refused', error: 'invalid_grant', description: 'The client is no longer registered' }
    }
    if (msOf(data.expiresAt) <= now) {
      return { kind: 'refused', error: 'invalid_grant', description: 'The refresh token has expired' }
    }
    const kept = grantSnaps.flatMap((grantSnap, index) => {
      const grant = grantSnap.exists ? grantSnap.data() : undefined
      return grant && !grant.revokedAt && !ended.has(grantIds[index]) ? [{ grant, index }] : []
    })
    if (!kept.length) {
      return { kind: 'refused', error: 'invalid_grant', description: 'The connection has ended' }
    }
    const granted = normalizeScopes(kept.flatMap(({ grant }) => scopesOf(grant)))
    let scopes = granted
    if (typeof input.scope === 'string' && input.scope.trim()) {
      const asked = input.scope.split(' ').filter(Boolean)
      if (asked.some((scope) => !granted.includes(scope as ApiScope))) {
        return { kind: 'refused', error: 'invalid_scope', description: 'scope may only narrow the connection' }
      }
      scopes = normalizeScopes(asked)
    }
    if (!scopes.length) return { kind: 'refused', error: 'invalid_grant', description: 'The connection grants nothing' }

    tx.update(ref, { rotatedAt: at(now) })
    const connectionId = connectionIdOf(data)
    for (const { index } of kept) {
      tx.update(grantRefs[index], {
        // With several, a refresh says nothing about which was used: only a
        // call that names a workspace moves its "last used".
        ...(connectionId ? {} : { lastUsedAt: at(now) }),
        expiresAt: at(now + CONNECTOR_REFRESH_TOKEN_TTL_MS),
      })
    }
    const [{ grant }] = kept
    const tokens = issueTokens(
      tx,
      {
        connectionId,
        grantIds: kept.map(({ index }) => grantIds[index]),
        orgId: String(grant.orgId),
        uid: String(grant.uid),
        clientId: String(grant.clientId),
        scopes,
      },
      now,
    )
    return { kind: 'issued', tokens }
  })

  if (outcome.kind === 'replayed') {
    if (!outcome.graced) {
      await revokeConnectorGrants(grantIds, 'refresh_replayed', now)
    }
    return invalidGrant('The refresh token has already been used')
  }
  if (outcome.kind === 'refused') {
    return { ok: false, error: outcome.error, description: outcome.description }
  }
  return { ok: true, tokens: outcome.tokens }
}

/** Was a refresh token rotated so recently that a reuse is a lost-answer retry? */
function withinReuseGrace(rotatedAt: unknown, now: number): boolean {
  const rotated = msOf(rotatedAt)
  return rotated > 0 && now - rotated < CONNECTOR_REFRESH_REUSE_GRACE_MS
}

// ── Revocation endpoint (RFC 7009) ──────────────────────────────────────────

/**
 * Revoke whatever `token` is, if it belongs to `clientId`.
 *
 * A refresh token ends the whole connection — it is the long-lived half, and
 * a client revoking it is disconnecting — every workspace it covers. An access token ends only itself.
 * Anything unknown, malformed or another client's is ignored: RFC 7009 §2.2
 * answers 200 either way, so this never tells a caller what exists.
 */
export async function revokeConnectorToken(
  input: { token: unknown; clientId: unknown },
  now = Date.now(),
): Promise<void> {
  const { token, clientId } = input
  if (isConnectorRefreshTokenFormat(token)) {
    const snap = await db()
      .collection(CONNECTOR_REFRESH_TOKENS_COLLECTION)
      .doc(hashConnectorSecret(token))
      .get()
    const data = snap.data()
    if (snap.exists && data && data.clientId === clientId) {
      await Promise.all(grantIdsOf(data).map((id) => revokeConnectorGrant(id, 'client_revoked', now)))
    }
    return
  }
  if (isConnectorAccessTokenFormat(token)) {
    const ref = db().collection(CONNECTOR_ACCESS_TOKENS_COLLECTION).doc(hashConnectorSecret(token))
    const snap = await ref.get()
    if (snap.exists && snap.data()?.clientId === clientId) await ref.delete()
  }
}

// ── Verification (the `/api/v1` door) ───────────────────────────────────────

/** What a connector's access token resolves to — a key's shape plus the person. */
export interface VerifiedConnectorToken {
  orgId: string
  /** The connection id, so rate limits and attribution follow the connection. */
  keyId: string
  scopes: ApiScope[]
  /** The name the app registered under — what its writes are attributed to. */
  name: string
  /** The person who connected it; the user-scope lockdown applies to them. */
  uid: string
}

/** One workspace a sign-in for several covers (AGL-4347). */
export interface ConnectionWorkspace {
  orgId: string
  /** This workspace's own grant: what its calls are limited and attributed under. */
  keyId: string
  /** What the token may do there. */
  scopes: ApiScope[]
}

/**
 * What the access token of a sign-in for several workspaces resolves to
 * (AGL-4347): no workspace yet. A caller picks one and opens it with
 * {@link openConnectionWorkspace}, which is where liveness is asked.
 */
export interface VerifiedConnection {
  /** Not a grant: the id the sign-in's grants share, for calls that reach no workspace. */
  connectionId: string
  uid: string
  name: string
  /** At least one; ended grants are already left out. */
  workspaces: ConnectionWorkspace[]
}

/**
 * What {@link verifyConnectorAccessToken} answers when it could not find out:
 * a read failed. Distinct from `null` (the token is no good) so the caller
 * can say "try again" rather than "sign in again", and charge nobody for it.
 */
export const CONNECTOR_TOKEN_UNAVAILABLE = 'unavailable' as const

/**
 * Resolve an access token: the principal; `null` when it is malformed,
 * unknown, expired, or its connection has ended or is no longer live; or
 * {@link CONNECTOR_TOKEN_UNAVAILABLE} when a read failed.
 *
 * Reads the token, then the connection, then asks liveness: a Disconnect,
 * a removed member or a revoked permission takes effect on the next call.
 * A liveness answer of "no" revokes the connection; a READ that fails does
 * not — a Firestore blip is not evidence about the person, nor about the
 * token, so it is reported as unavailable and nothing is revoked.
 */
export async function verifyConnectorAccessToken(
  token: string,
  options: { now?: number; liveness?: LivenessCheck } = {},
): Promise<VerifiedConnectorToken | VerifiedConnection | null | typeof CONNECTOR_TOKEN_UNAVAILABLE> {
  const now = options.now ?? Date.now()
  if (!isConnectorAccessTokenFormat(token)) return null
  try {
    const snap = await db()
      .collection(CONNECTOR_ACCESS_TOKENS_COLLECTION)
      .doc(hashConnectorSecret(token))
      .get()
    if (!snap.exists) return null
    const data = snap.data() ?? {}
    if (msOf(data.expiresAt) <= now) return null
    const grantIds = grantIdsOf(data)
    const snaps = await Promise.all(
      grantIds.map((id) => db().collection(CONNECTOR_GRANTS_COLLECTION).doc(id).get()),
    )
    const tokenScopes = scopesOf(data)
    const connectionId = connectionIdOf(data)
    const grants = snaps.flatMap((grantSnap, index) => {
      const grant = grantSnap.exists ? grantSnap.data() : undefined
      if (!grant || grant.revokedAt || grant.uid !== data.uid) return []
      // The token of one workspace names it; the token of several names the
      // connection its grants share. Either way the two must agree.
      if (connectionId ? grant.connectionId !== connectionId : grant.orgId !== data.orgId) return []
      return [{ grantId: grantIds[index], grant }]
    })
    if (!grants.length) return null
    const name = String(grants[0].grant.clientName ?? '')
    const uid = String(data.uid)
    const workspaces = grants.map(({ grantId, grant }) => ({
      orgId: String(grant.orgId),
      keyId: grantId,
      scopes: scopesOf(grant).filter((scope) => tokenScopes.includes(scope)),
    }))
    if (connectionId) return { connectionId, uid, name, workspaces }
    return await openGrant({ uid, name }, workspaces[0], grants[0].grant, options)
  } catch {
    return CONNECTOR_TOKEN_UNAVAILABLE
  }
}

/** True for a sign-in that covers several workspaces, which has none chosen yet. */
export function isVerifiedConnection(
  verified: VerifiedConnectorToken | VerifiedConnection,
): verified is VerifiedConnection {
  return 'connectionId' in verified
}

/**
 * Open one workspace of a connection for a call: the same principal, the same
 * liveness check and the same consequences the token of a single-workspace
 * sign-in gets. `null` when the connection does not cover it or it has ended
 * — which says nothing about the connection's other workspaces.
 */
export async function openConnectionWorkspace(
  connection: VerifiedConnection,
  orgId: string,
  options: { now?: number; liveness?: LivenessCheck } = {},
): Promise<VerifiedConnectorToken | null | typeof CONNECTOR_TOKEN_UNAVAILABLE> {
  const workspace = connection.workspaces.find((candidate) => candidate.orgId === orgId)
  if (!workspace) return null
  try {
    const snap = await db().collection(CONNECTOR_GRANTS_COLLECTION).doc(workspace.keyId).get()
    const grant = snap.exists ? snap.data() : undefined
    if (!grant || grant.revokedAt) return null
    return await openGrant(connection, workspace, grant, options)
  } catch {
    return CONNECTOR_TOKEN_UNAVAILABLE
  }
}

/** Ask liveness for one grant, end it if the answer ends it, and note its use. Throws on a failed read. */
async function openGrant(
  person: { uid: string; name: string },
  workspace: ConnectionWorkspace,
  grant: FirebaseFirestore.DocumentData,
  options: { now?: number; liveness?: LivenessCheck },
): Promise<VerifiedConnectorToken | null> {
  const now = options.now ?? Date.now()
  const verdict = await (options.liveness ?? checkConnectorLiveness)(workspace.orgId, person.uid)
  if (verdict !== 'live') {
    // Awaited: only a refusal pays for it, and Settings should stop
    // listing the connection by the time this caller hears 401.
    if (endsConnection(verdict)) {
      await revokeConnectorGrant(workspace.keyId, verdict, now).catch(() => undefined)
    }
    return null
  }
  if (now - msOf(grant.lastUsedAt) > LAST_USED_WRITE_INTERVAL_MS) {
    db()
      .collection(CONNECTOR_GRANTS_COLLECTION)
      .doc(workspace.keyId)
      .update({ lastUsedAt: at(now) })
      .catch(() => undefined)
  }
  return { ...workspace, name: person.name, uid: person.uid }
}

// ── Consent: which workspaces may be connected ──────────────────────────────

/** A workspace the consent screen offers. */
export interface ConnectableWorkspace {
  orgId: string
  name: string
  slug: string
  /** False when the plan lacks API access: shown, with the way to upgrade. */
  entitled: boolean
}

/** Most workspaces the consent screen considers for one person. */
const MAX_CONNECTABLE_WORKSPACES = 100

/**
 * The workspaces `uid` could connect an app to: those where they are an
 * org-wide member holding "Manage API keys", and that no lock covers for
 * them. A workspace without the plan is INCLUDED, flagged, so the screen can
 * say what it needs rather than leave it out; one the person cannot manage
 * is not theirs to offer and is left out.
 */
export async function listConnectableWorkspaces(uid: string): Promise<ConnectableWorkspace[]> {
  const memberships = await db()
    .collection('users')
    .doc(uid)
    .collection('orgs')
    .limit(MAX_CONNECTABLE_WORKSPACES)
    .get()
  const results = await Promise.all(
    memberships.docs.map(async (entry): Promise<ConnectableWorkspace | null> => {
      const orgId = entry.id
      try {
        const membership = await resolveOrgMembership(uid, orgId)
        if (!membership || !isOrgWideMember(membership.member)) return null
        if (!(await memberHasOrgPermission(orgId, membership.member, 'org.apiKeys'))) return null
        const org = (await db().collection('orgs').doc(orgId).get()).data()
        if (!org) return null
        if (await getLockdownVerdict({ uid, org, intent: 'write' })) return null
        return {
          orgId,
          name: String(org.name ?? '') || String(org.slug ?? orgId),
          slug: String(org.slug ?? ''),
          entitled: checkEntitlement(org, 'apiAccess'),
        }
      } catch {
        // One unreadable workspace must not hide the others.
        return null
      }
    }),
  )
  return results
    .filter((workspace): workspace is ConnectableWorkspace => workspace !== null)
    .sort((a, b) => a.name.localeCompare(b.name))
}

// ── Settings: Connected apps ────────────────────────────────────────────────

/** A connection as Settings lists it. No hash, no secret, no client id. */
export interface PublicConnectorGrant {
  grantId: string
  appName: string
  /** Where the app received its code: a website's host, `<scheme>://`, or `this computer`. */
  returnsTo: string
  connectedBy: string | null
  connectedAt: string | null
  lastUsedAt: string | null
  access: ConnectorAccessLevel
}

/** The workspace's live connections, newest first. */
export async function listConnectorGrants(orgId: string, now = Date.now()): Promise<PublicConnectorGrant[]> {
  if (!orgId) return []
  const snap = await db().collection(CONNECTOR_GRANTS_COLLECTION).where('orgId', '==', orgId).get()
  return snap.docs
    .map((doc) => doc.data())
    .filter((data) => !data.revokedAt && msOf(data.expiresAt) > now)
    .sort((a, b) => msOf(b.createdAt) - msOf(a.createdAt))
    .map((data) => ({
      grantId: String(data.grantId),
      appName: String(data.clientName ?? ''),
      returnsTo: String(data.redirectHost ?? ''),
      connectedBy: typeof data.connectedByEmail === 'string' ? data.connectedByEmail : null,
      connectedAt: isoOf(data.createdAt),
      lastUsedAt: isoOf(data.lastUsedAt),
      access: accessLevelOf(Array.isArray(data.scopes) ? data.scopes.map(String) : []),
    }))
}

/**
 * Disconnect one of the workspace's connections. `false` when it is not this
 * workspace's or has already ended — a connection id from another workspace
 * is indistinguishable from an unknown one.
 */
export async function disconnectConnectorGrant(
  orgId: string,
  grantId: unknown,
  now = Date.now(),
): Promise<{ disconnected: boolean; appName: string | null }> {
  if (!orgId || !isConnectorGrantIdFormat(grantId)) return { disconnected: false, appName: null }
  const snap = await db().collection(CONNECTOR_GRANTS_COLLECTION).doc(grantId).get()
  const data = snap.data()
  if (!snap.exists || !data || data.orgId !== orgId || data.revokedAt) {
    return { disconnected: false, appName: null }
  }
  const disconnected = await revokeConnectorGrant(grantId, 'disconnected', now)
  return { disconnected, appName: String(data.clientName ?? '') }
}

/**
 * A connection read the way `readApiKeyGrant` reads a key, for something the
 * connection SET UP that acts on its behalf later — a REST hook it
 * subscribed. `null` once the connection has ended or is no longer live, so
 * nothing it set up outlives it.
 */
export async function readConnectorGrantAsKey(
  orgId: string,
  grantId: string,
  options: { now?: number; liveness?: LivenessCheck } = {},
): Promise<ApiKeyGrant | null> {
  const now = options.now ?? Date.now()
  const liveness = options.liveness ?? checkConnectorLiveness
  if (!orgId || !isConnectorGrantIdFormat(grantId)) return null
  const snap = await db().collection(CONNECTOR_GRANTS_COLLECTION).doc(grantId).get()
  const data = snap.data()
  if (!snap.exists || !data || data.orgId !== orgId || data.revokedAt) return null
  if (msOf(data.expiresAt) <= now) return null
  if ((await liveness(orgId, String(data.uid ?? ''))) !== 'live') return null
  return {
    keyId: grantId,
    name: String(data.clientName ?? ''),
    scopes: normalizeScopes(Array.isArray(data.scopes) ? data.scopes.map(String) : []),
  }
}

/** True when `keyId` names a connection rather than an API key. */
export function isConnectorKeyId(keyId: string): boolean {
  return isConnectorGrantIdFormat(keyId)
}

/**
 * For erasure: every connector document naming `orgId`, by collection. A
 * token for several workspaces names none of them, only its grants, so the
 * erased workspace's grant is what goes and the token stops opening it.
 */
export const CONNECTOR_ORG_KEYED_COLLECTIONS = [
  CONNECTOR_GRANTS_COLLECTION,
  CONNECTOR_CODES_COLLECTION,
  CONNECTOR_ACCESS_TOKENS_COLLECTION,
  CONNECTOR_REFRESH_TOKENS_COLLECTION,
] as const
