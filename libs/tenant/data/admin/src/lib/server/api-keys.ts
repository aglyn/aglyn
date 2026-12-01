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
 * Customer API keys (AGL-616). Keys authenticate the public REST API
 * (`/api/v1/**`). Only a SHA-256 hash of the key is ever stored — the raw
 * token is shown to the user exactly once, at creation. The Firestore doc id
 * IS the hash, so verification is an O(1) `get()` and the hash never leaves
 * the server (listings return metadata only). The `apiKeys` collection is
 * deny-all in the security rules; all access is Admin-SDK only.
 *
 * The token/hash/format/scope helpers are pure and unit-tested; the storage
 * functions wrap the Admin SDK.
 */
import { createHash, randomBytes } from 'node:crypto'
import { firebaseAdmin } from './firebase-admin'

/**
 * Scopes a key can be granted, as `resource:action`. Every entry must be
 * enforced by a real endpoint — a mintable scope that grants nothing reads
 * as a broken permission (AGL-899 removed `contacts:write` on those grounds,
 * and AGL-2276 re-added it in the same change that shipped the writes, which
 * is the condition AGL-899 set).
 */
export const API_SCOPES = [
  'datasets:read',
  'datasets:write',
  'contacts:read',
  // AGL-2276. Contacts used to arrive only through the four site capture
  // points, so an integration that OWNS the customer list upstream — a CRM,
  // a mailing tool, a migration off another platform — could read the
  // audience and never add to it. The write is metered against the same
  // audience bands capture is (AGL-890): `checkContactQuota` on the create,
  // and the monthly rollup counts `orgs/{orgId}/contacts` whatever wrote
  // them, so an API-created contact bills exactly like a form-captured one.
  // The scope covers the create, the tag/notes edit the console's Contacts
  // page already makes, and the delete — never `email`, which is the dedupe
  // key, and never `sources`/`interactions`, which are provenance.
  'contacts:write',
  'sites:read',
  // AGL-2462. An integration could write a dataset record over /v1 and had no
  // way to make a live page show it: `getDatasets` caches for 60s behind
  // `tenant-data:{hostId}` and the catch-all page is `revalidate = 60`, and
  // time-based ISR is stale-while-revalidate — so the visitor AFTER the window
  // can still get the old copy. A cache expiring is not a publish.
  //
  // Its OWN scope rather than a `sites:write` covering two very different
  // powers. Publishing is not a site edit: it changes no stored field, and it
  // is the one /v1 call whose cost lands on a different service — up to 250
  // dropped pages, each re-rendering at roughly 40 Firestore reads. A key that
  // syncs a catalogue should not thereby be able to spend that, and an
  // integration that only needs to flush its own writes should not have to
  // hold a scope that could rename the site. Bounded by a per-HOST hourly
  // budget on top of the per-key request limit, because one call and 250
  // dropped pages are not the same unit of cost.
  'sites:publish',
  // AGL-2465. Everything downstream of a site was automatable and creating
  // the site was not: `handleSites` 405'd every non-GET, so an agency
  // onboarding a client could push its datasets, contacts and media and still
  // had to open a browser to make the site those things go in.
  //
  // CREATE ONLY — no rename, no delete, and the omissions are deliberate
  // rather than unfinished. `hosts/rename` authorizes off the host projection
  // alone — the member's own entry in `memberRoles`, which must equal
  // `admin` — and an API key is an ORG credential with no uid, so that gate
  // has no translation at all; giving it one is a permission decision, not a
  // port. `hosts/delete` runs
  // `recursiveDelete` over the whole site plus a storage prefix wipe with no
  // hold and no soft-delete, and the type-the-name confirmation that guards it
  // is console UI only — a one-field irreversible delete is the last thing to
  // put behind a bearer token, and whether it should exist at all is a product
  // decision that has not been made.
  //
  // Replay-safe, which is what actually blocked this: site creation is the
  // most expensive object here to duplicate — it takes a `hostLimit` slot,
  // writes `hostIndex` and runs `syncOrgAuthProjections` across every member —
  // and `/v1` publishes idempotency as a contract. A POST that succeeded
  // server-side but lost its response now replays the original site rather
  // than minting a second one.
  'sites:write',
  'forms:read',
  // AGL-2127. A lead sync could READ a submission and never record that it
  // had — so it re-pushed the same lead on every poll, or kept its own
  // high-water mark against a list ordered by document id rather than by
  // time. `read` is the flag the console already toggles on the same
  // document, so the scope grants exactly the state the integration needs
  // (plus the delete that lets it purge after export), and nothing that
  // rewrites what a visitor actually typed.
  'forms:write',
  // Commerce and media reads (AGL-1928). Each is separate from `sites:read`
  // for the same reason `forms:read` is: a key handed to a fulfilment or
  // accounting integration needs the order history and nothing else, and a
  // key that syncs a catalogue into a PIM should not thereby be able to read
  // every form submission a site has ever taken. Read-only on purpose —
  // writes here move money or stock and want their own decision, in the same
  // change that ships them (the AGL-899 rule for `contacts:write`).
  'orders:read',
  // AGL-2461. The read-only note above says commerce writes wait for "their
  // own decision, in the same change that ships them" because they "move
  // money or stock". Recording a shipment does NEITHER — `fulfill-order.ts`'s
  // own header says so: "a forward status flip plus a timeline entry, no
  // stock moved, no money moved" — so it is precisely the write that rule
  // admits, and it is the day-one commerce automation: a 3PL, ShipStation, or
  // a warehouse's own system marking an order shipped with a tracking number.
  // A public API that can take an order and never ship it is a fulfilment
  // dead end.
  //
  // Fulfilment ONLY. `cancelled` and `refunded` are refused by name with a
  // 400: those move stock and money through their own transactions, and this
  // scope must never become the door around them. The transition rule itself
  // is not re-implemented here at all — the commerce plugin serves the
  // resource and writes through the same transaction its console route
  // takes, so the API can never write a status the console forbids.
  'orders:write',
  'products:read',
  // AGL-4235. A catalogue synced from a PIM, a supplier feed or an assistant
  // working the store could read a site's products and never change one, so
  // every price change and new line was a trip to the console. Create, edit
  // and delete a site's products and their variants.
  //
  // Its own scope rather than an extension of `orders:write`, which records a
  // shipment and moves neither stock nor money: a product change does move
  // what a visitor can buy and for how much, and a product that is on sale
  // shows it on the live site at once. A fulfilment integration that marks
  // orders shipped should not thereby be able to reprice the shop.
  'products:write',
  // AGL-3643. A site's bookings were the one record an integration could not
  // read at all — not a booking app's sync, not a Zapier trigger's sample —
  // though a booking is as much a customer's record as an order. Read-only
  // on purpose, and its own scope for the reason `orders:read` is: a key
  // handed to a scheduling or calendar tool needs the appointments and
  // nothing else. Writes (moving or canceling one, which tells the guest and
  // can refund them) want their own decision, in the change that ships them.
  'bookings:read',
  'media:read',
  // AGL-2463. `media:read` was the only media scope, so an agency onboarding a
  // client site could automate everything about that site except putting its
  // images in it — an integration could LIST the library and never add to it,
  // which stops the asset pipeline at the one step that matters.
  //
  // Create only: no replace, no delete, no edit of an existing file's metadata.
  // A key handed to a migration tool should be able to fill a library and not
  // to empty one, and the destructive half wants its own decision in the change
  // that ships it — the same rule that kept this scope out until now.
  //
  // Charged, not free: the create goes through `mediaStorageGate`, the same
  // helper the console's four ingress routes use, and consumes the existing
  // per-GB storage dimension rather than inventing a per-upload one.
  'media:write',
  // AGL-2606. The CRM v2 collections (AGL-2595) — companies, pipelines,
  // deals, tasks and activities — sit beside `contacts` and were reachable
  // only from the console, so the integration that owns the sales process
  // upstream (a CRM sync, a dialer logging calls, a billing system closing
  // deals) could read the people and nothing they were doing with them.
  //
  // ONE pair for the five resources rather than five, because a key that
  // needs any of them needs the set: a deal names a company and a contact, a
  // task names a deal, an activity names all three, and a key that could
  // read deals but not the pipelines whose stages they cite would hand back
  // stage ids it cannot explain. The contact's own CRM profile — phone, job
  // title, company, owner, lifecycle stage — stays under `contacts:*`, since
  // it is a field of the contact and reads with the contact.
  //
  // Reads are org-wide, as every read on this surface is: a key is an
  // organization credential. Writes name the site they belong to and are
  // stamped in that site's scope (`crmCreateStamp`), so an API-created deal
  // lands exactly where a console-created one would, and never wider.
  'crm:read',
  'crm:write',
  // AGL-4235. A site's pages: each one's name, address, whether it is
  // published, its search listing fields, and what is on it — the elements a
  // page is built from, read as the Besigner holds them (the waiting draft
  // when there is one, otherwise the saved version). Its own scope because
  // `sites:read` grants the site's name and addresses and nothing it is made
  // of, and a key that lists sites for a dashboard should not thereby list
  // every page or read what is on it.
  'pages:read',
  // AGL-4235. Add, rename, move, reorder and delete a site's pages, and edit
  // what is on a page. A content edit is saved to the page's draft, exactly
  // where an edit in the Besigner waits, and goes live only through a publish
  // (`sites:publish`), so this scope alone never changes what a visitor sees
  // on a page's content. A page created here starts unpublished. Its own
  // scope, apart from `pages:read`, because building pages is a power an
  // owner grants on purpose, and apart from `sites:publish`, so an app can
  // draft changes for a person to review before anything goes live.
  'pages:write',
  // AGL-4235. A site's templates: the page templates a new page can start
  // from. A later step adds reusable components and layouts under the same
  // pair. Read-only for now; a page is created from a template through
  // `pages:write`.
  'components:read',
  // AGL-4235. How the site and each page are described to search engines:
  // the title, description and sharing image a result shows, at site level
  // and per page. A pair of its own, apart from `pages:read`, because an SEO
  // tool needs exactly these fields and nothing else about the site, and a
  // write here changes what the live site tells every crawler at once.
  'seo:read',
  'seo:write',
  // AGL-4235. The site's business details — the console's Setup → Business
  // card: name, slogan, phone, email, address and social links, which the
  // live site shows in its header, footer and contact sections. One home in
  // the product, so one pair here, and apart from `sites:write` (which only
  // creates a site) because changing what a business publishes about itself
  // is a grant an owner makes on purpose.
  'business:read',
  'business:write',
] as const

export type ApiScope = (typeof API_SCOPES)[number]

/** Live-key token prefix. A `_test_` variant can follow the same shape later. */
export const API_KEY_TOKEN_PREFIX = 'aglyn_sk_'

/** Top-level collection; doc id = the token hash. */
export const API_KEYS_COLLECTION = 'apiKeys'

/** How much of the raw token is retained (plaintext) for display/identification. */
const DISPLAY_BODY_CHARS = 6

/** Stored document. `createdAt`/`lastUsedAt`/etc. are Firestore Timestamps. */
export interface ApiKeyDocument {
  /** Public, stable id shown in the UI and used for revoke (never the hash). */
  keyId: string
  orgId: string
  name: string
  /** e.g. `aglyn_sk_ab12cd…` — enough to recognize a key, not to use it. */
  keyPrefix: string
  scopes: ApiScope[]
  createdBy: string
  createdAt: FirebaseFirestore.Timestamp
  lastUsedAt: FirebaseFirestore.Timestamp | null
  revokedAt: FirebaseFirestore.Timestamp | null
  expiresAt: FirebaseFirestore.Timestamp | null
}

/** Metadata safe to return to a client (no hash, no raw token). */
export interface PublicApiKey {
  keyId: string
  name: string
  keyPrefix: string
  scopes: ApiScope[]
  createdAt: string | null
  lastUsedAt: string | null
  revokedAt: string | null
  expiresAt: string | null
}

/** The resolved principal after a successful key verification. */
export interface VerifiedApiKey {
  orgId: string
  keyId: string
  scopes: ApiScope[]
  /**
   * The name the organization gave the key — what a feed attributes the
   * key's writes to (AGL-2632). Every minted key carries one; empty only
   * for a document written before the field was required.
   */
  name: string
  /**
   * The member who created the key. A key acts for the workspace, not for
   * them; this is read only where a call's effect is a member's permission
   * rather than a scope — `optimize: false` on a media upload (AGL-4259),
   * honoured while they still hold "Upload images without compression".
   */
  createdBy?: string
}

// ── Pure helpers (unit-tested; no I/O) ──────────────────────────────────────

/** True if `value` is one of the known scopes. */
export function isApiScope(value: string): value is ApiScope {
  return (API_SCOPES as readonly string[]).includes(value)
}

/** Keep only valid, de-duplicated scopes, preserving `API_SCOPES` order. */
export function normalizeScopes(scopes: readonly string[]): ApiScope[] {
  const set = new Set(scopes.filter(isApiScope) as ApiScope[])
  return API_SCOPES.filter((scope) => set.has(scope))
}

/** SHA-256 hex of a raw token — the Firestore doc id and lookup key. */
export function hashApiKey(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Structural check before hashing/looking up — cheap reject of junk input. */
export function isValidApiKeyFormat(token: string): boolean {
  return (
    typeof token === 'string' &&
    token.startsWith(API_KEY_TOKEN_PREFIX) &&
    /^[A-Za-z0-9_-]{24,}$/.test(token.slice(API_KEY_TOKEN_PREFIX.length))
  )
}

/**
 * Generate a fresh token plus the derived hash and display prefix. The raw
 * `token` is the only time the secret exists in plaintext — persist the hash,
 * hand the token to the user once.
 */
export function generateApiKeyToken(): {
  token: string
  hash: string
  keyPrefix: string
} {
  const body = randomBytes(24).toString('base64url')
  const token = `${API_KEY_TOKEN_PREFIX}${body}`
  return {
    token,
    hash: hashApiKey(token),
    keyPrefix: `${API_KEY_TOKEN_PREFIX}${body.slice(0, DISPLAY_BODY_CHARS)}…`,
  }
}

/** True when the granted scopes include the one an operation requires. */
export function hasScope(
  granted: readonly ApiScope[],
  required: ApiScope,
): boolean {
  return granted.includes(required)
}

/** A random public key id (`key_…`), distinct from the secret and its hash. */
export function generateKeyId(): string {
  return `key_${randomBytes(9).toString('base64url')}`
}

// ── Storage (Admin SDK) ─────────────────────────────────────────────────────

function collection() {
  return firebaseAdmin.app().firestore().collection(API_KEYS_COLLECTION)
}

const tsToIso = (
  value: FirebaseFirestore.Timestamp | null | undefined,
): string | null => (value ? value.toDate().toISOString() : null)

/** Public projection of a stored key — never includes the hash/doc id. */
export function toPublicApiKey(doc: ApiKeyDocument): PublicApiKey {
  return {
    keyId: doc.keyId,
    name: doc.name,
    keyPrefix: doc.keyPrefix,
    scopes: doc.scopes ?? [],
    createdAt: tsToIso(doc.createdAt),
    lastUsedAt: tsToIso(doc.lastUsedAt),
    revokedAt: tsToIso(doc.revokedAt),
    expiresAt: tsToIso(doc.expiresAt),
  }
}

export interface MintApiKeyInput {
  orgId: string
  name: string
  scopes: readonly string[]
  createdBy: string
  /** Optional absolute expiry, epoch ms. */
  expiresAtMs?: number | null
}

/**
 * Create a key for an org. Returns the raw `token` (show once) and the public
 * metadata. Invalid scopes are dropped; at least one valid scope is required.
 */
export async function mintApiKey(
  input: MintApiKeyInput,
): Promise<{ token: string; key: PublicApiKey }> {
  const scopes = normalizeScopes(input.scopes)
  if (scopes.length === 0) {
    throw new Error('An API key needs at least one valid scope')
  }
  const { Timestamp, FieldValue } = firebaseAdmin.firestore
  const { token, hash, keyPrefix } = generateApiKeyToken()
  const keyId = generateKeyId()
  const expiresAt =
    input.expiresAtMs != null ? Timestamp.fromMillis(input.expiresAtMs) : null

  const doc = {
    keyId,
    orgId: input.orgId,
    name: input.name.slice(0, 120),
    keyPrefix,
    scopes,
    createdBy: input.createdBy,
    createdAt: FieldValue.serverTimestamp(),
    lastUsedAt: null,
    revokedAt: null,
    expiresAt,
  }
  // `create` (not set) so a hash collision can never overwrite another key.
  await collection().doc(hash).create(doc)

  return {
    token,
    key: {
      keyId,
      name: doc.name,
      keyPrefix,
      scopes,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null,
      expiresAt: expiresAt ? expiresAt.toDate().toISOString() : null,
    },
  }
}

/**
 * Resolve a raw token to its org/scopes, or `null` if it is malformed,
 * unknown, revoked, or expired. Refreshes `lastUsedAt` at most once a minute
 * (fire-and-forget) to avoid a write on every request.
 */
export async function verifyApiKey(
  token: string,
): Promise<VerifiedApiKey | null> {
  if (!isValidApiKeyFormat(token)) return null
  const snap = await collection().doc(hashApiKey(token)).get()
  if (!snap.exists) return null
  const data = snap.data() as ApiKeyDocument

  if (data.revokedAt) return null
  const now = Date.now()
  if (data.expiresAt && data.expiresAt.toMillis() <= now) return null

  const lastUsedMs = data.lastUsedAt ? data.lastUsedAt.toMillis() : 0
  if (now - lastUsedMs > 60_000) {
    snap.ref
      .update({ lastUsedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp() })
      .catch(() => undefined)
  }

  return {
    orgId: data.orgId,
    keyId: data.keyId,
    scopes: data.scopes ?? [],
    name: String(data.name ?? ''),
    ...(data.createdBy ? { createdBy: String(data.createdBy) } : {}),
  }
}

/** All keys for an org, newest first (metadata only). */
export async function listApiKeys(orgId: string): Promise<PublicApiKey[]> {
  const snap = await collection().where('orgId', '==', orgId).get()
  return snap.docs
    .map((doc) => toPublicApiKey(doc.data() as ApiKeyDocument))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
}

/** Revoke a key by its public id. Returns false if not found/already revoked. */
export async function revokeApiKey(
  orgId: string,
  keyId: string,
): Promise<boolean> {
  const snap = await collection().where('orgId', '==', orgId).get()
  const match = snap.docs.find(
    (doc) => (doc.data() as ApiKeyDocument).keyId === keyId,
  )
  if (!match || (match.data() as ApiKeyDocument).revokedAt) return false
  await match.ref.update({
    revokedAt: firebaseAdmin.firestore.FieldValue.serverTimestamp(),
  })
  return true
}

/** What a key may still do, read by its public id (AGL-3643). */
export interface ApiKeyGrant {
  keyId: string
  name: string
  scopes: ApiScope[]
}

/**
 * The key's grant as it stands now, by its public id: `null` when the key is
 * unknown to the organization, revoked or expired. For something a key SET
 * UP earlier that acts on its behalf later — a REST hook it subscribed —
 * which must stop when the key does, and never outlive a revoke.
 */
export async function readApiKeyGrant(
  orgId: string,
  keyId: string,
  now = Date.now(),
): Promise<ApiKeyGrant | null> {
  if (!orgId || !keyId) return null
  const snap = await collection()
    .where('orgId', '==', orgId)
    .where('keyId', '==', keyId)
    .limit(1)
    .get()
  const doc = snap.docs[0]
  if (!doc) return null
  const data = doc.data() as ApiKeyDocument
  if (data.revokedAt) return null
  if (data.expiresAt && data.expiresAt.toMillis() <= now) return null
  return { keyId: data.keyId, name: String(data.name ?? ''), scopes: normalizeScopes(data.scopes ?? []) }
}
