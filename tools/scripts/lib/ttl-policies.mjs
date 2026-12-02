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

// The Firestore TTL policies the platform expects, in a module with NO side
// effects so a guard can import them (AGL-2014).
//
// They used to live inline in `set-firestore-ttl.mjs`, which authenticates and
// calls the Firestore Admin API at import time — unimportable, therefore
// untestable, therefore free to drift. And it did: the script carried one
// policy while `docs/FIRESTORE_MANUAL_CONFIG.md` recorded eight — five ACTIVE
// and three declared-and-owed. The four missing ACTIVE ones were applied to
// `aglyn-main` by hand with `gcloud` and never came back to the script. On the
// cloud project the drift was invisible (those policies were already ACTIVE);
// on a self-host install the script is the only reproducible way to get TTL at
// all, and it delivered one policy out of eight.
//
// `ttl-policies.test.mjs` re-derives this list from the doc's table and fails
// on any disagreement, in either direction.

/**
 * Collections whose documents expire, and the timestamp field to expire on.
 *
 * Ordered as the doc's table orders them, so a diff between the two reads
 * cleanly.
 *
 * @type {ReadonlyArray<{ collection: string, field: string, why: string }>}
 */
export const TTL_POLICIES = Object.freeze([
  {
    collection: 'rateLimits',
    field: 'expiresAt',
    // AGL-794/795 — one document per (hashed key, window). Without a policy
    // these accumulate at roughly one per caller per minute, forever.
    why: 'ephemeral rate-limit windows',
  },
  {
    collection: 'mediaTombstones',
    field: 'expiresAt',
    // AGL-1467 — each holds a deleted media document verbatim. Bounded to the
    // bucket's 7-day soft-delete window: past it a tombstone can only produce a
    // failed restore while still being a copy of customer data.
    why: 'DAM undo records, bounded to the 7-day soft-delete window',
  },
  {
    collection: 'cspViolationDaily',
    field: 'expiresAt',
    // AGL-1799 — one doc per (day × app × directive × disposition × origin).
    why: 'durable CSP-violation counters, 60-day retention',
  },
  {
    collection: 'analytics',
    field: 'expiresAt',
    // AGL-1844 — per-day pageview/serve/redirect counters on hosts and orgs.
    why: 'per-day analytics counters, 400 days',
  },
  {
    collection: 'screenAnalytics',
    field: 'expiresAt',
    // AGL-1844 — the same counters per screen, same policy.
    why: 'per-screen analytics counters, 400 days',
  },

  // ── Declared after the list left the script ────────────────────────────────
  // Each of these is declared in the index file, stamped by its writer and
  // recorded in FIRESTORE_MANUAL_CONFIG.md. A policy belongs in this list from
  // the day it is declared, not the day it goes live: the list is what the
  // platform's retention policy IS, and `set-firestore-ttl.mjs` enables any
  // that a project lacks while skipping those already ACTIVE. Whether each is
  // live on aglyn-main is recorded in the doc, not here. Nothing here applies
  // anything on import — only `set-firestore-ttl.mjs` does, and only when run.
  {
    collection: 'funnelJourneys',
    field: 'expiresAt',
    // AGL-3605 — one recorded site visit, for funnels.
    why: 'recorded site visits for funnels, 90 days',
  },
  {
    collection: 'funnelResults',
    field: 'expiresAt',
    // AGL-3605 — a funnel's cached result.
    why: 'cached funnel results, 2 days',
  },
  {
    collection: 'assistExchanges',
    field: 'expiresAt',
    // AGL-1972 — the verbatim question/answer/uid half of an Assist exchange.
    why: 'verbatim Assist exchanges, 180 days',
  },
  {
    collection: 'aiCrmAnswers',
    field: 'expiresAt',
    // AGL-2917 — a CRM job's answer under `orgs/{orgId}/aiCrmAnswers/{jobId}`:
    // a record's summary, an email draft or an import's matches, written from a
    // person's CRM record. The step stamps a two-week expiry.
    why: 'AI answers written from CRM records, 14 days',
  },
  {
    collection: 'aiJobs',
    field: 'expiresAt',
    // AGL-2904 — an AI generation job holds the customer's brief verbatim, the
    // step ledger and the creating uid. `createAiJob` stamps the same 180-day
    // clock as an Assist exchange.
    why: 'AI generation jobs (verbatim brief), 180 days',
  },
  {
    collection: 'aiInsights',
    field: 'expiresAt',
    // AGL-2915 — an insight job's answer under `orgs/{orgId}/aiInsights/{jobId}`:
    // the question verbatim and the tables of figures it was written from. The
    // step stamps the job's own 180-day expiry.
    why: 'AI insight answers (verbatim question, figure tables), 180 days',
  },
  {
    collection: 'months',
    field: 'expiresAt',
    // AGL-2928 — a person's monthly AI usage rollup under
    // `orgs/{orgId}/aiUsageByUser/{uid}/months/{YYYY-MM}`. Kept thirteen months
    // past the month it describes (`AI_USAGE_BY_USER_RETENTION_MONTHS`).
    why: 'per-user monthly AI usage, 13 months',
  },
  {
    collection: 'churnSurveyDetails',
    field: 'expiresAt',
    // AGL-1978 — churn survey free text, split out so it can expire without
    // taking the closed-set `reason` (the funnel breakdown) with it.
    why: 'churn survey free text, 365 days',
  },
  {
    collection: 'apiIdempotency',
    field: 'expiresAt',
    // AGL-618/AGL-1978 — replay keys that also store the original response
    // body, i.e. a second copy of every record created through the REST API.
    why: 'REST/POS/marketplace replay keys, 30 days',
  },
  {
    collection: 'authHandoffs',
    field: 'expiresAt',
    // AGL-1902 — a cross-domain session handoff record. It holds the SHA-256
    // of two secrets that together buy a session plus the uid it would mint
    // for, so an unexpired leftover is the one document worth stealing.
    // Expiry is enforced in code as well; this bounds the row itself.
    why: 'cross-domain session handoff records',
  },
  {
    collection: 'nativeHandoffs',
    field: 'expiresAt',
    // AGL-3816 — a native app's console hand-off code (its SHA-256, the PKCE
    // challenge and the uid). Redeemable for 120 seconds and consumed on
    // redemption; this bounds a code nobody redeemed.
    why: 'native app console hand-off codes',
  },
  // AGL-4225 — connector sign-in. Codes, access and refresh tokens are kept
  // as SHA-256 only; connections name a workspace and a person; clients are
  // open registrations. Every reader checks `expiresAt` itself.
  { collection: 'oauthCodes', field: 'expiresAt', why: 'connector one-time codes, 5 minutes' },
  { collection: 'oauthAccessTokens', field: 'expiresAt', why: 'connector access tokens, 1 hour' },
  { collection: 'oauthRefreshTokens', field: 'expiresAt', why: 'connector refresh tokens, 90 days' },
  { collection: 'oauthGrants', field: 'expiresAt', why: 'connector connections, 90 days sliding' },
  { collection: 'oauthClients', field: 'expiresAt', why: 'connector client registrations, 91 days idle' },
  {
    collection: 'packageImports',
    field: 'expiresAt',
    // AGL-3543 — a site package import's record under
    // `hosts/{hostId}/packageImports/{importId}`. Kept the 7-day undo window
    // and a day (`PACKAGE_LEDGER_RETENTION_MS`).
    why: 'site package import records, 8 days',
  },
  {
    collection: 'snapshots',
    field: 'expiresAt',
    // AGL-3543 — the verbatim previous content of every item a package import
    // replaced, in pieces beneath its record. TTL does not cascade, so each
    // piece carries the record's clock.
    why: 'site package undo snapshots (verbatim content), 8 days',
  },
  {
    collection: 'writtenPaths',
    field: 'expiresAt',
    // AGL-3543 — the paths a package import wrote, for undo to delete.
    why: 'site package written-path lists, 8 days',
  },
  {
    collection: 'imports',
    field: 'expiresAt',
    // AGL-3549 — an email list import's ledger under
    // `orgs/{orgId}/lists/{listId}/imports/{jobId}`: sample shared-mailbox
    // addresses and who stated permission. Kept while its job can write
    // (`LIST_IMPORT_LEDGER_RETENTION_MS`).
    why: 'email list import ledgers (sample addresses), 15 days',
  },
  {
    collection: 'orderWebhookDeliveries',
    field: 'expiresAt',
    // AGL-3611 — one signed order-webhook delivery under
    // `hosts/{hostId}/orderWebhookDeliveries/{deliveryId}`, with the request
    // body it posted (`ORDER_WEBHOOK_LOG_RETENTION_MS`).
    why: 'order webhook delivery logs (order payloads), 30 days',
  },
  {
    collection: 'printJobs',
    field: 'expiresAt',
    // AGL-3619 — a cloud receipt printer's job under
    // `hosts/{hostId}/printJobs/{jobId}`, with the receipt or report it
    // prints (`PRINT_JOB_RETENTION_MS`).
    why: 'register print jobs (receipt content), 7 days',
  },
  {
    collection: 'shippingQuoteCache',
    field: 'expiresAt',
    // AGL-3612 — cached carrier rates (10 minutes) and held label quotes
    // (30 minutes); both are also refused by age on read.
    why: 'cached carrier rate quotes, 30 minutes',
  },
  {
    collection: 'zapierHookDeliveries',
    field: 'expiresAt',
    // AGL-3643 — top level: one event reached one Zapier REST hook, so an
    // outbox retry does not post it again. Ids only, no customer data
    // (`ZAPIER_DELIVERY_MARKER_RETENTION_MS`).
    why: 'Zapier hook delivery markers (ids only), 3 days',
  },
  {
    collection: 'stockPhotoSearches',
    field: 'expiresAt',
    // AGL-3660 — top level: what a stock photo library answered a search,
    // kept the 24 hours Pixabay's terms ask (`STOCK_PHOTO_SEARCH_CACHE_MS`);
    // also refused by age on read. No workspace's data.
    why: 'stock photo search answers, 24 hours',
  },
  {
    collection: 'adConversionConsents',
    field: 'expiresAt',
    // AGL-3694 — top level: a checkout's advertising consent, written only
    // where the shopper granted it on a site with an Ad conversions
    // connection (`CONSENT_TTL_MS`); deleted earlier when its order is sent.
    why: 'checkout advertising consents for ad conversions, 14 days',
  },
  {
    collection: 'adConversionEvents',
    field: 'expiresAt',
    // AGL-3694 — top level: a purchase or lead owed to one Ad conversions
    // connection, hashed user data while pending (`EVENT_TTL_MS`).
    why: 'ad conversion events owed to a merchant ad account, 14 days',
  },
  {
    collection: 'reviewTokens',
    field: 'expiresAt',
    // AGL-3736 — a review-request email's single-use review link, stored
    // hashed and bound to one order, product and email (`server/review-tokens.ts`);
    // also refused by age on read.
    why: 'single-use review links from review-request emails, 60 days',
  },
  {
    collection: 'posHardwareSales',
    field: 'expiresAt',
    // AGL-4038 — Aglyn's own record of each POS hardware sale (seller of
    // record): kept past erasure as a tax and reseller record, and this is
    // what ends it. `posHardwareSaleRecord` stamps `posHardwareSaleExpiry`.
    why: 'POS hardware sale records (tax and reseller), 7 years from the sale',
  },
  {
    collection: 'wooCredentials',
    field: 'expiresAt',
    // A store's WooCommerce-connector key, hashed; slides with use like its
    // `oauthGrants` connection (`WOO_CONNECTION_IDLE_TTL_MS`).
    why: 'WooCommerce-connector store keys, 365 days idle',
  },
  {
    collection: 'wooRequests',
    field: 'expiresAt',
    // `hosts/{hostId}/wooRequests`: each call an app made to the store's
    // `/wp-json` surface — method, path, query keys, status (`woo-route.ts`).
    why: 'WooCommerce-connector request log, 30 days',
  },
])
