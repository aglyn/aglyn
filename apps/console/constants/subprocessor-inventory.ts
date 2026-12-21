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

import { foldPluginSubprocessors } from '@aglyn/aglyn/plugin-manager/plugin-subprocessors'
import { PLUGIN_SUBPROCESSORS } from './plugins.subprocessors.generated'

/**
 * Every third-party host this repo's own code names, and what it receives
 * (AGL-1648).
 *
 * ## The defect this exists to fix
 *
 * On 2026-08-24 Linear was found to be a live subprocessor receiving customer
 * personal data, appearing on no published list. The console's "Report an
 * issue" dialog posts to `api.linear.app/graphql` with the reporter's email
 * and account id, their organization's id, name, plan and their role, the host
 * id and name, a correlation id, the build identifiers, the viewport and the
 * user-agent, plus whatever they typed.
 *
 * The missing row was the cheap half and is already published. The expensive
 * half is that FOUR green checks were running over that code and every one of
 * them was structurally incapable of seeing it:
 *
 *   `check:dependency-egress`   walks the PACKAGE CLOSURE for host literals.
 *                               This is a first-party `fetch` in our own
 *                               source; no package on disk names Linear.
 *   `cookie-inventory.spec.ts`  keys on cookie WRITES. Linear sets none.
 *   `assist-anthropic-…gate`    pins one env var name, `ANTHROPIC_API_KEY`.
 *                               A guard keyed on a name only ever finds the
 *                               vendor it was already written about.
 *   `check:legal-drift`         compares PROSE TO PROSE. It cannot see code,
 *                               by design, and says so.
 *
 * Four detectors, four different blind spots, one uncovered union. So the key
 * here is deliberately none of theirs: it is the OUTBOUND HOST, because that
 * is the thing data actually leaves through. A host is what an Annex III row
 * is ultimately about, it is invariant to which env var holds the credential
 * and to whether the vendor ships a package, and it is the one property
 * `api.linear.app` could not have hidden behind.
 *
 * ## The registry is the source for the published list
 *
 * `/legal/subprocessors` is besigner content on the live marketing site — not
 * a file in this repo — and `/legal/dpa` §7.1 makes that page Annex III to the
 * SCCs by incorporation. Nothing in the build can read it. What the build CAN
 * do is refuse the state that makes it wrong: a third-party host reached by
 * our code with no declaration here, and no declaration here without a
 * `publishedOn` date recording that the page and its change log were updated.
 *
 * That is why `publishedOn` is required rather than optional. It is not
 * decoration: writing it is the moment someone has to go and look at the page.
 * `derivePublishedRows()` turns this file into the row set the page must
 * carry, so the comparison is mechanical for whoever next edits it.
 *
 * A recipient only a plugin's code reaches is declared by that plugin rather
 * than written here. `plugins.subprocessors.generated.ts` carries every
 * plugin's declarations as data, and `EGRESS_HOSTS` folds them in beside the
 * entries below through `foldPluginSubprocessors`, which refuses a host
 * declared twice. The plugin's declaration is the one place that row's
 * wording lives, and it owes the same `publishedOn` date as every entry here.
 * The same goes for a host only a plugin's code names that is no recipient,
 * and for a plugin's own use of a host declared here: the plugin writes it,
 * and the fold carries it in.
 *
 * ## ⚠️ NO NOTICE-PERIOD ARITHMETIC LIVES HERE, AND THAT IS DELIBERATE
 *
 * Do not assert `mayBeginProcessingOn === publishedOn + 30 days`, or any other
 * notice window, anywhere in this registry.
 *
 * DPA §7.2 and the Subprocessors intro carry NO advance-notice obligation —
 * not thirty days, and not an unfixed period either. Code that computed a
 * notice window would reassert a commitment the legal text does not make, and
 * a guard that enforces a promise the DPA does not contain is a liability
 * rather than a control.
 *
 * **That reasoning expires the moment the first customer signs.** From the
 * first signature, any subsequent subprocessor addition needs a real
 * notification mechanism, and re-adding both the DPA clause and the arithmetic
 * becomes work, not a nicety. GDPR Art. 28(2) contemplates the controller
 * having an opportunity to object; the DPA currently offers none, which was
 * flagged before the decision and accepted. Whoever reads this after the first
 * customer signs: this paragraph is the trigger.
 *
 * ## What the sweep cannot see — read before trusting a green
 *
 *  - **A host built at runtime.** Firebase Realtime Database is reached
 *    through `databaseURL` from client config, so no literal for it exists in
 *    `apps/` or `libs/` at all. That whole class lives in `SDK_EGRESS` below
 *    and is pinned by an imported symbol instead, the same trick
 *    `THIRD_PARTY_COOKIES` uses for cookies no scan of ours can find.
 *  - **A host inside a comment.** The sweep skips comment lines, because
 *    otherwise the Apache licence header in every file would drown it. A
 *    `fetch` commented out is not a data flow; a `fetch` whose URL is only in
 *    a docblock is invisible, and that is the accepted cost.
 *  - **What a marketplace plugin bundle contacts.** Not in this repo.
 *  - **A host an AUTHOR typed.** The largest invisible class, and the one
 *    most likely to be misfiled — in either direction. A site owner may paste
 *    any `https` address into an image field, a post, a cover, or a `url(...)`
 *    in their own CSS, and the visitor's browser then fetches it directly. No
 *    literal for it can exist here, because our code never names it, and no
 *    input validator sees it either: `sanitizeAuthorCss` refuses the SCHEME
 *    and deliberately never the host.
 *
 *    **Those hosts are not Annex III rows, and must not be added as ones**
 *    (AGL-1736). Annex III lists the sub-processors AGLYN engages; this
 *    recipient was engaged by the customer, who is the controller for their
 *    own visitors, and we introduced nobody — we provided a canvas. The set
 *    is also per-customer, unbounded, and changes with any edit, so it is not
 *    enumerable even in principle and a catch-all row naming the CATEGORY
 *    would be a vendor entry that names no vendor.
 *
 *    Note the boundary against `not-a-subprocessor` below, because it is
 *    narrow and the YouTube and Vimeo entries sit on the other side of it:
 *    that disposition is for a customer-chosen destination OUR CODE NAMES, so
 *    a reader who greps the tree and finds the literal has somewhere to land.
 *    A host only the customer ever names has no literal to declare, so it
 *    gets no entry here at all. Silence in this file is therefore NOT the
 *    disclosure — the disclosure is a product property, stated on the trust
 *    page and in the Privacy Policy and DPA clauses that say Aglyn does not
 *    proxy the request and that the site owner names their own hosts.
 *  - **What a vendor's own package contacts.** That is
 *    `check:dependency-egress` and its 152-row register; this file is its
 *    complement, not its replacement. Neither subsumes the other — that was
 *    the whole lesson.
 *  - **Whether the published page actually says any of this.** No repo check
 *    can read besigner content. `derivePublishedRows()` makes the comparison
 *    one a person can do in a minute; it does not do it for them.
 */

/** What a declaration says about a host the sweep found. */
export type EgressDisposition =
  /**
   * A third party that receives data. It MUST appear on `/legal/subprocessors`
   * and MUST carry the change-log date on which it was published.
   */
  | 'subprocessor'
  /**
   * A request really is made to this host, and it is still not an Annex III
   * row. Only two reasons qualify, and the entry has to say which: no personal
   * data of a customer or their visitors reaches it, or the destination is
   * chosen by the customer rather than by Aglyn. "It seemed minor" is not one.
   */
  | 'not-a-subprocessor'
  /**
   * The literal is never fetched: an XML namespace, a JSON-LD `@context`, a
   * link we render for a human to click, a placeholder in a form field, an
   * example value in a config fixture. No request, no recipient.
   */
  | 'no-request'

/** One third-party host, and the reason it is allowed to be in the tree. */
export interface EgressHost {
  readonly disposition: EgressDisposition
  /**
   * Why this host is in the codebase at all, in the words the next reader
   * needs. For `no-request` and `not-a-subprocessor` this is the evidence for
   * the claim, not a restatement of it.
   */
  readonly reason: string
  /**
   * What the recipient actually receives. For a `subprocessor` this is the
   * text the Annex III "data processed" cell has to cover — write it from the
   * code, not from the vendor's marketing. For the other dispositions it says
   * what does NOT go, which is the load-bearing half.
   */
  readonly dataReceived: string
  /** The legal entity, where one receives data. */
  readonly entity?: string
  /** Where it processes, as the published table states it. */
  readonly region?: string
  /** The published purpose cell, grouped per entity on the page. */
  readonly purpose?: string
  /**
   * The `/legal/subprocessors` change-log date on which this host's entity was
   * published, `YYYY-MM-DD`. Required for every `subprocessor`.
   *
   * This is the whole mechanism. A new vendor host cannot go green here
   * without a date, and a date cannot be written honestly without opening the
   * page. It is NOT a notice period and nothing computes with it — see the
   * warning at the top of this file.
   */
  readonly publishedOn?: string
}

/**
 * Data-protection supervisory authorities, rendered as links in the member
 * lodging-a-complaint disclosure (`apps/console/utils/server/member-state-exposure.ts`).
 *
 * Thirty hosts from one file, all the same shape: GDPR Art. 77 gives a data
 * subject the right to complain to their own authority, so the console prints
 * that authority's address. Aglyn never requests any of them, and pushing them
 * through the same declaration as a real recipient would bury the four rows
 * that matter under thirty that do not.
 */
export const SUPERVISORY_AUTHORITY_HOSTS: readonly string[] = [
  'azop.hr',
  'cnpd.public.lu',
  'dataprotection.gov.sk',
  'ico.org.uk',
  'idpc.org.mt',
  'naih.hu',
  'tietosuoja.fi',
  'uodo.gov.pl',
  'uoou.gov.cz',
  'vdai.lrv.lt',
  'www.aepd.es',
  'www.aki.ee',
  'www.autoriteitpersoonsgegevens.nl',
  'www.autoriteprotectiondonnees.be',
  'www.bfdi.bund.de',
  'www.cnil.fr',
  'www.cnpd.pt',
  'www.cpdp.bg',
  'www.dataprotection.gov.cy',
  'www.dataprotection.ie',
  'www.dataprotection.ro',
  'www.datatilsynet.dk',
  'www.datatilsynet.no',
  'www.datenschutzstelle.li',
  'www.dpa.gr',
  'www.dsb.gv.at',
  'www.dvi.gov.lv',
  'www.garanteprivacy.it',
  'www.imy.se',
  'www.ip-rs.si',
  'www.personuvernd.is',
]

const SUPERVISORY_AUTHORITY_ENTRY: EgressHost = {
  disposition: 'no-request',
  reason:
    'A GDPR Art. 77 supervisory-authority address, printed as a link in the console so a member can find their own regulator. Rendered, never requested.',
  dataReceived:
    'Nothing from us. A member who clicks the link visits their regulator directly, and that visit is between them and the regulator.',
}

/**
 * The published purpose cells of the two advertising entities, shared by each
 * entity's hosts so the derived row cannot read differently host to host.
 */
const META_ADVERTISING_PURPOSE =
  "Advertising measurement and retargeting on Aglyn's own surfaces — the marketing site, the console and the docs — and on a customer site whose owner has enabled the advertising question and configured a pixel"
const LINKEDIN_ADVERTISING_PURPOSE =
  "Advertising measurement and retargeting on Aglyn's own surfaces — the marketing site, the console and the docs — and on a customer site whose owner has enabled the advertising question and configured a partner id"

/**
 * The third-party hosts this registry declares itself: every host named in
 * `apps/`, `libs/` and `tools/` but those a plugin declares, which
 * `EGRESS_HOSTS` below folds in.
 *
 * Adding an entry with `disposition: 'subprocessor'` is the point at which
 * someone must publish the row. Do not add one to make the suite pass.
 */
const DECLARED_EGRESS_HOSTS: Record<string, EgressHost> = {
  // MARK – Stripe

  'api.stripe.com': {
    disposition: 'subprocessor',
    entity: 'Stripe, Inc.',
    region: 'United States',
    purpose:
      'Payment processing, subscription billing, and payouts to merchants who sell through the Services',
    publishedOn: '2026-08-05',
    reason:
      'The payments API, reached from 44 first-party server modules — platform billing, storefront checkout, bookings, marketplace, Connect onboarding and the refund paths. The broadest first-party egress in the repo.',
    dataReceived:
      "The paying person's name, email and billing address, card details entered directly into Stripe's own elements, line items and amounts, the merchant's Connect account identity and payout details, and the org identifiers carried on metadata.",
  },

  'files.stripe.com': {
    disposition: 'subprocessor',
    entity: 'Stripe, Inc.',
    region: 'United States',
    purpose:
      'Payment processing, subscription billing, and payouts to merchants who sell through the Services',
    publishedOn: '2026-08-05',
    reason:
      "Stripe's file upload API, called by the card reader start-up screen (AGL-4048, server/pos-reader-splash.ts) to upload the idle-screen image a Terminal Configuration points at. The same entity and purpose as api.stripe.com, on Stripe's separate upload host.",
    dataReceived:
      "The start-up screen image for a store's card readers: the platform's default artwork, the workspace's own logo drawn on a plain screen, or an image the merchant picked from their media library.",
  },

  // MARK – Vercel

  'api.vercel.com': {
    disposition: 'subprocessor',
    entity: 'Vercel Inc.',
    region: 'United States',
    purpose:
      'Application hosting, and programmatic management of the custom domains customers attach to their sites',
    publishedOn: '2026-08-05',
    reason:
      'The domains API, called when a customer attaches or detaches a custom domain, when a workspace subdomain redirect is reconciled, and by the deploy and firewall tooling.',
    dataReceived:
      'The customer-chosen domain name, the project it is attached to, and the verification records for it. Hosting itself carries every request to the Services, which is the wider basis for the row.',
  },

  'aglyn-tenant-aglyn.vercel.app': {
    disposition: 'not-a-subprocessor',
    reason:
      "Aglyn-owned: the platform's own tenant deployment on Vercel, by its project alias. The render monitor (`libs/tenant/data/admin/src/lib/server/render-monitor.ts`, AGL-3571) asks it to render one real published page per run, naming the site with `?tenantHost=` and passing the platform's automation-bypass secret, so a render that hangs is seen before visitors see it. It is the platform's own application on Vercel, already the hosting row above, not a new recipient.",
    dataReceived:
      "Nothing personal: a request for an already-published public page of a customer site, made by the platform itself — the site's host name, the page path, the probe header and the bypass secret. No visitor, member or customer record.",
  },

  // MARK – Public DNS and registry lookups (domain transfer preflight)

  'data.iana.org': {
    disposition: 'not-a-subprocessor',
    reason:
      "IANA's public RDAP bootstrap file. The domain transfer preflight (`libs/plugins/domains/src/lib/server/transfer-preflight.ts`) reads it once per instance to learn which registry answers RDAP for a domain's ending, before a transfer is charged.",
    dataReceived:
      'Nothing personal: a plain GET for one static, public JSON file. No domain name, workspace, member or visitor record is sent.',
  },
  'cloudflare-dns.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Cloudflare's public DNS-over-HTTPS resolver. The domain transfer preflight asks it whether the domain a workspace wants to move here is DNSSEC-signed (its DS records), so a transfer the registrar would refuse is stopped before the card is held.",
    dataReceived:
      'Nothing personal: the public domain name being transferred and the DNS record type asked for, the same query any resolver sees. No workspace, member, contact or visitor record.',
  },

  // MARK – Apple Push Notification service

  'api.push.apple.com': {
    disposition: 'subprocessor',
    entity: 'Apple Inc.',
    region: 'United States',
    purpose: 'Delivery of push notifications to the mobile apps on an iPhone or iPad',
    publishedOn: '2026-10-07',
    reason:
      "APNs' production endpoint, reached over HTTP/2 from `libs/tenant/data/admin/src/lib/server/push-apns.ts` for a device registered with the production environment, when a notification's recipient has a push transport (AGL-3651). The same Apple row the push token declaration below names (AGL-3648).",
    dataReceived: "The notification's title and body, its deep link, and the device push token.",
  },
  'api.sandbox.push.apple.com': {
    disposition: 'subprocessor',
    entity: 'Apple Inc.',
    region: 'United States',
    purpose: 'Delivery of push notifications to development builds of the mobile apps on an iPhone or iPad',
    publishedOn: '2026-10-07',
    reason:
      "APNs' sandbox endpoint, the same sender's route for a device a development build registered with `apnsEnvironment: 'sandbox'` (AGL-3651).",
    dataReceived: "The notification's title and body, its deep link, and the device push token.",
  },

  // MARK – Resend

  'log-drain-receiver-543499566626.us-central1.run.app': {
    disposition: 'not-a-subprocessor',
    reason:
      "The platform's own Cloud Run service. `check-log-drain-drift` asks it, from a repo tool, which build it is running, so no third party is involved.",
    dataReceived:
      'Nothing personal: a plain GET with no body, answered with the build stamp.',
  },
  'api.resend.com': {
    disposition: 'subprocessor',
    entity: 'Resend (Plus Five Five, Inc.)',
    region: 'United States',
    purpose: 'Transactional email delivery',
    publishedOn: '2026-08-05',
    reason:
      'The single send endpoint every system email leaves through — invitations, security alerts, receipts, and the storefront mail a merchant sends their own customers.',
    dataReceived:
      "The recipient's email address, the rendered subject and body — which for storefront mail contains the merchant's customer's name and order — and the delivery tag used to attribute webhooks.",
  },

  // MARK – Linear
  //
  // THE ONE THIS FILE EXISTS FOR. It is left first in the reader's mind on
  // purpose: this row is the regression test, and the spec names the host
  // explicitly in its anti-vacuity assertion so a broken sweep cannot quietly
  // stop finding it.

  'api.linear.app': {
    disposition: 'subprocessor',
    entity: 'Linear Orbit, Inc.',
    region: 'United States',
    purpose:
      "Filing and triage of issue reports submitted through the console's \"Report an issue\" dialog",
    publishedOn: '2026-08-24',
    reason:
      'The GraphQL endpoint the console files issue reports into, live on `LINEAR_API_KEY` in production. Undisclosed until 2026-08-24 while four separate green checks ran over it — see the header of this file.',
    dataReceived:
      "The report text the reporter writes, their email address and account identifier, their organization's name, identifier, plan and their role in it, the site the report was filed from, a correlation id, the application build identifiers, and the browser viewport and user-agent.",
  },

  // MARK – Google LLC
  //
  // One legal entity, many hosts, and they are NOT collapsed into one entry.
  // Collapsing is how a Google product ends up undisclosed while "Google" is
  // on the page: `www.google-analytics.com` below receives commerce events
  // under no consent gate, which is a different disclosure from Firestore
  // holding a customer's documents, and a single "Google" row hides that.

  'firestore.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Firebase / Google Cloud)',
    region: 'United States',
    purpose:
      'Primary application database, file storage, authentication, backups, and platform logging',
    publishedOn: '2026-08-05',
    reason:
      'The database REST surface, used by the export and backup-health routes and by the index tooling. The SDK path to the same store is pinned in `SDK_EGRESS`.',
    dataReceived:
      'Everything the product stores: organization and member records, site content, orders and their customers, and the audit log.',
  },
  'firebasestorage.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Firebase / Google Cloud)',
    region: 'United States',
    purpose:
      'Primary application database, file storage, authentication, backups, and platform logging',
    publishedOn: '2026-08-05',
    reason:
      'Media upload, replace, download-token and preview-image paths, plus the API v1 resource URLs handed to customers.',
    dataReceived:
      'Every file a customer or their site visitors upload, and the filenames and paths around them.',
  },
  'storage.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Firebase / Google Cloud)',
    region: 'United States',
    purpose:
      'Primary application database, file storage, authentication, backups, and platform logging',
    publishedOn: '2026-08-05',
    reason:
      'The bucket surface behind backup verification, the media-reference backfill and the marketplace artifact store — the GCS bucket that is deliberately invisible to Firebase tooling.',
    dataReceived:
      'Database export archives, which contain the full contents of the store, and published plugin artifacts.',
  },
  'identitytoolkit.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Firebase / Google Cloud)',
    region: 'United States',
    purpose:
      'Primary application database, file storage, authentication, backups, and platform logging',
    publishedOn: '2026-08-05',
    reason:
      'The Identity Platform admin surface, used by the org lockdown path to disable accounts and by the authorized-domains tooling.',
    dataReceived:
      'Account identifiers, email addresses, and the disabled/enabled state a lockdown sets.',
  },
  'logging.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Firebase / Google Cloud)',
    region: 'United States',
    purpose:
      'Primary application database, file storage, authentication, backups, and platform logging',
    publishedOn: '2026-08-18',
    reason:
      'Cloud Logging `entries:write`, the sink for client-side error reports and beacons from customer sites.',
    dataReceived:
      'Technical diagnostic information about errors in the Services, such as error details, the page and code where an error occurred, the application version, and general characteristics of the browser and device.',
  },
  'recaptchaenterprise.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Firebase / Google Cloud)',
    region: 'United States',
    purpose:
      'Primary application database, file storage, authentication, backups, and platform logging',
    publishedOn: '2026-08-05',
    reason:
      'The reCAPTCHA Enterprise admin API, used to keep the App Check key\'s domain allowlist in step with the custom console domains customers add.',
    dataReceived:
      'Domain names customers have attached. No end-user data — the assessment traffic itself is browser-side and belongs to the App Check integration.',
  },
  'firebaserules.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Firebase / Google Cloud)',
    region: 'United States',
    purpose:
      'Primary application database, file storage, authentication, backups, and platform logging',
    publishedOn: '2026-08-05',
    reason:
      'The security-rules control plane, reached by the rules deploy and drift tooling and by the publish-journey health probe, which reads the live ruleset to confirm publishing is still authorized (AGL-2586).',
    dataReceived:
      'Rule source text. A control plane for the same store, carrying no customer data of its own — listed rather than exempted because the entity is the unit a reader cares about.',
  },
  'www.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Firebase / Google Cloud)',
    region: 'United States',
    purpose:
      'Primary application database, file storage, authentication, backups, and platform logging',
    publishedOn: '2026-08-05',
    reason:
      'The Drive API surface used by the legal-document drift and snapshot checkers to read the master Docs, and the service-account certificate URL in the self-host CI fixture.',
    dataReceived:
      "Aglyn's own legal document text, read not written. No customer data.",
  },
  'oauth2.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Firebase / Google Cloud)',
    region: 'United States',
    purpose:
      'Primary application database, file storage, authentication, backups, and platform logging',
    publishedOn: '2026-08-05',
    reason:
      'Service-account token exchange for the Drive reads above and for the admin surfaces, and the refresh-token exchange the account-holder audience sync makes before it calls the Data Manager API (AGL-3780).',
    dataReceived:
      "Aglyn's own service-account assertion, and the operator's own OAuth client id, client secret and refresh token for the audience sync. No customer data.",
  },

  /**
   * ⚑ The under-disclosed one, and the reason a "Google" row is not enough.
   *
   * `libs/tenant/data/admin/src/lib/server/ga4-measurement-protocol.ts` posts
   * `purchase`, `refund`, `subscription_cancelled` and `site_published` to the
   * Measurement Protocol from the SERVER. Two properties make it different
   * from the browser-side analytics already disclosed:
   *
   *  1. There is no consent gate on this path. The browser tag is behind the
   *     consent banner; a server POST is not, and cannot be.
   *  2. The protocol requires a `client_id`. Where the browser's real one was
   *     not captured at checkout start, the code SYNTHESIZES one from the
   *     Stripe customer id — a stable pseudonymous identifier for a specific
   *     paying person, derived from a payment record, sent to an analytics
   *     product.
   *
   * `sanitizeEventParams` mitigates the payload. It does not change either of
   * those two facts, and neither is covered by an analytics row written about
   * a browser tag. Recorded here as under-disclosed rather than quietly
   * folded into the Firebase entry.
   */
  'www.google-analytics.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Google Analytics)',
    region: 'United States',
    purpose:
      'Product and commerce analytics, including server-reported purchase and subscription events',
    publishedOn: '2026-08-18',
    reason:
      'The GA4 Measurement Protocol endpoint, posted to from the server on `GA4_MEASUREMENT_ID` + `GA4_API_SECRET`. Under-disclosed: the published analytics row was written about the browser tag, and this path has no consent gate.',
    dataReceived:
      'Purchase, refund, subscription-cancellation and site-publication events with their amounts and currency, the host they belong to, and a `client_id` that is either the browser\'s own GA id or, failing that, a value synthesized from the Stripe customer id.',
  },
  'www.googletagmanager.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Google Analytics)',
    region: 'United States',
    purpose:
      'Product and commerce analytics, including server-reported purchase and subscription events, and the Google Tag Manager container and Google Ads tag where either is configured',
    publishedOn: '2026-08-18',
    reason:
      "The gtag loader injected into a customer site that has configured its own measurement id, and the same host serving `gtm.js` for a Google Tag Manager container and `gtag/js` for a Google Ads id on Aglyn's own surfaces. Browser-side, and behind the consent gate — unlike the Measurement Protocol path above.",
    dataReceived:
      "Page views and events from a visitor's browser, with the identifiers gtag sets. Loaded only where an id is configured and, in prior-consent regions, only after the visitor allowed analytics. ⚠️ A CONTAINER is a loader rather than a tag: what it fetches is configured in Google's interface and is not visible from this repository, so this row describes what the container can carry and cannot enumerate what a given container holds.",
  },
  'datamanager.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Google Analytics)',
    region: 'United States',
    purpose:
      'Product and commerce analytics, including server-reported purchase and subscription events, and the Google Tag Manager container and Google Ads tag where either is configured',
    publishedOn: '2026-08-18',
    reason:
      "The Data Manager API's `audienceMembers:ingest` and `audienceMembers:remove`, reached from the nightly account-holder audience sync (`libs/tenant/data/admin/src/lib/server/ad-audience-sync.ts`, AGL-3780) when the `GOOGLE_AUDIENCE_SYNC_*` variables are set and `release_ad_audience_sync` is on, to keep the operator's own Google Ads Customer Match list of US account holders in step. The Data Manager API, not the Google Ads API, because Google stopped accepting Customer Match uploads through the latter for projects with no recent use. Disclosed in Privacy Policy §3 (legal v15, published 2026-10-14) and in this entity's /legal/subprocessors row (purpose and data, change log October 14, 2026); `release_ad_audience_sync` still gates any send.",
    dataReceived:
      "For each account holder the nightly sync finds eligible — a verified address, not staff, not locked, banned or opted out, and a United States billing or sign-up country — the SHA-256 hash of the address normalized as Google documents, and nothing else about the person; on later nights, the hashes of accounts no longer eligible, to remove them. No address in the clear, no name, no account id. Also the operator's own OAuth access token, which authenticates each call.",
  },
  'fonts.googleapis.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Google Fonts)',
    region: 'United States',
    purpose: "Serving web fonts to the site editor and to the payment form in a site's checkout",
    publishedOn: '2026-10-07',
    reason:
      "The stylesheet host for the font families a site owner picks in the theme: the besigner editor links it, and a published site's server reads it to rebuild the rules on the site's own origin, so a visitor's browser no longer asks it for a theme font (AGL-3656). A visitor's browser still reaches it from the in-page checkout, whose payment fields fetch their face through Stripe.js. Also the blog-cover generator.",
    dataReceived:
      "A visitor's IP address and user-agent, as an unavoidable property of the browser fetching the stylesheet. No account or order data.",
  },
  'fonts.gstatic.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (Google Fonts)',
    region: 'United States',
    purpose: "Serving web fonts to the site editor and to the payment form in a site's checkout",
    publishedOn: '2026-10-07',
    reason:
      "The font-file host preconnected from the besigner editor pages. A published site no longer sends visitors to it (AGL-3656): its server fetches each theme font file once and serves it from the site's own `/api/fonts` route.",
    dataReceived:
      "A visitor's IP address and user-agent. No account or order data.",
  },

  // MARK – Meta

  'connect.facebook.net': {
    disposition: 'subprocessor',
    entity: 'Meta Platforms, Inc.',
    region: 'United States',
    purpose:
      META_ADVERTISING_PURPOSE,
    publishedOn: '2026-08-27',
    reason:
      'The Meta Pixel loader in `libs/aglyn/src/lib/app-utils/advertising-tags.ts`, mounted on a tenant page by the tenant runtime, on the console by `apps/console/components/advertising-tags.component.tsx`, and on the docs site by its standalone copy in `apps/docs/src/advertising-tags.ts`. Disclosed by CAPABILITY rather than by rollout, which is the standing rule — the code can load it, so the document says so.',
    dataReceived:
      'Page views and conversion events from a visitor whose recorded consent grants advertising on a surface that asks about it, with the identifiers the pixel sets. On the console that visitor may be signed in, so the pageviews describe an identified account holder moving through a product rather than an anonymous reader of a marketing page.',
  },

  /**
   * Core's since AGL-3780. The host was a plugin's customer-chosen
   * destination until the platform's own audience sync began sending there,
   * and a host carries one disposition, so it takes the stricter one — the
   * Wistia rule. The sales-channels and ad-conversions plugins declare their
   * customer-chosen uses of it, which ride on this entry.
   */
  'graph.facebook.com': {
    disposition: 'subprocessor',
    entity: 'Meta Platforms, Inc.',
    region: 'United States',
    purpose:
      META_ADVERTISING_PURPOSE,
    publishedOn: '2026-08-27',
    reason:
      "The Marketing API's Custom Audiences replace session (`POST /{audience}/usersreplace`), reached from the nightly account-holder audience sync (`libs/tenant/data/admin/src/lib/server/ad-audience-sync.ts`, AGL-3780) when `META_AUDIENCE_SYNC_ACCESS_TOKEN` and `META_AUDIENCE_SYNC_AUDIENCE_ID` are set and `release_ad_audience_sync` is on, to keep the operator's own customer-list audience of US account holders in step for retargeting and prospecting exclusion. Disclosed in Privacy Policy §3 (legal v15, published 2026-10-14) and in this entity's /legal/subprocessors row (purpose and data, change log October 14, 2026); `release_ad_audience_sync` still gates any send.",
    dataReceived:
      "For each account holder the nightly sync finds eligible — a verified address, not staff, not locked, banned or opted out, and a United States billing or sign-up country — the SHA-256 hash of the address normalized as Meta documents, and nothing else about the person; on later nights, the hashes of accounts no longer eligible, to remove them. No address in the clear, no name, no account id. Also the operator's own access token, which authenticates each call.",
  },

  // MARK – TikTok and Pinterest (a site owner's own tags, AGL-3694)

  'analytics.tiktok.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Customer-chosen destination. The TikTok Pixel loader in `libs/aglyn/src/lib/app-utils/advertising-tags.ts`, mounted by the tenant runtime only on a customer site whose owner configured their OWN TikTok pixel id on Setup → Tracking and enabled the advertising question, with that owner's id. The platform runs no TikTok pixel of its own on any surface.",
    dataReceived:
      "Page views and conversion events (product views, add-to-carts, checkouts, purchases, form submissions — no field values) from a visitor whose recorded consent grants advertising on that site, with the identifiers the pixel sets, sent to the site owner's TikTok account. Nothing from the platform's own records.",
  },
  's.pinimg.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Customer-chosen destination. The Pinterest Tag loader in `libs/aglyn/src/lib/app-utils/advertising-tags.ts`, mounted by the tenant runtime only on a customer site whose owner configured their OWN Pinterest tag id on Setup → Tracking and enabled the advertising question, with that owner's id; its beacons go to `ct.pinterest.com`. The platform runs no Pinterest tag of its own on any surface.",
    dataReceived:
      "Page views and conversion events (add-to-carts, purchases, form submissions — no field values) from a visitor whose recorded consent grants advertising on that site, with the identifiers the tag sets, sent to the site owner's Pinterest account. Nothing from the platform's own records.",
  },

  // MARK – LinkedIn

  'snap.licdn.com': {
    disposition: 'subprocessor',
    entity: 'LinkedIn Corporation',
    region: 'United States',
    purpose:
      LINKEDIN_ADVERTISING_PURPOSE,
    publishedOn: '2026-08-27',
    reason:
      'The LinkedIn Insight Tag loader in `libs/aglyn/src/lib/app-utils/advertising-tags.ts`, mounted on the same three first-party surfaces as the Meta Pixel above. Disclosed by CAPABILITY rather than by rollout, the same standing rule Meta is declared under — the code can load it, so the document says so.',
    dataReceived:
      "Page views and conversion events from a visitor whose consent state permits advertising on a surface that asks about it, with the identifiers the tag sets. LinkedIn additionally sets cookies on its own domain, which a page on our origin cannot read or clear. On the console that visitor may be signed in, so the same caveat the Meta row carries applies here.",
  },

  'api.linkedin.com': {
    disposition: 'subprocessor',
    entity: 'LinkedIn Corporation',
    region: 'United States',
    purpose:
      LINKEDIN_ADVERTISING_PURPOSE,
    publishedOn: '2026-08-27',
    reason:
      "The Marketing API's DMP segment users endpoint (`POST /rest/dmpSegments/{id}/users`), reached from the nightly account-holder audience sync (`libs/tenant/data/admin/src/lib/server/ad-audience-sync.ts`, AGL-3780) when `LINKEDIN_AUDIENCE_SYNC_ACCESS_TOKEN` and `LINKEDIN_AUDIENCE_SYNC_SEGMENT_ID` are set and `release_ad_audience_sync` is on, to keep the operator's own matched audience of US account holders in step. Disclosed in Privacy Policy §3 (legal v15, published 2026-10-14) and in this entity's /legal/subprocessors row (purpose and data, change log October 14, 2026); `release_ad_audience_sync` still gates any send.",
    dataReceived:
      "For each account holder the nightly sync finds eligible — a verified address, not staff, not locked, banned or opted out, and a United States billing or sign-up country — the SHA-256 hash of the address normalized as LinkedIn documents, and nothing else about the person; on later nights, the hashes of accounts no longer eligible, to remove them. No address in the clear, no name, no account id. Also the operator's own access token, which authenticates each call.",
  },

  // MARK – Wistia
  //
  // One host, two relationships. On a customer site an author pastes their
  // own Wistia link, which is that customer's choice of vendor, in the shape
  // of the YouTube and Vimeo embeds below. The platform also plays its own
  // films on its marketing site through the same element, and there the
  // platform chose the vendor. A host carries one disposition, so it takes
  // the stricter one: a published row, on the same footing as the analytics
  // and advertising tags on the platform's own surfaces.

  'fast.wistia.net': {
    disposition: 'subprocessor',
    entity: 'Wistia, Inc.',
    region: 'United States',
    purpose:
      'Hosting and streaming Aglyn’s own films on its marketing site, aglyn.com. The player loads when a visitor presses play on a film. On a page built to show a single film, it loads with the page for a visitor whose privacy choices on aglyn.com permit analytics. For every other visitor and page, nothing is requested from Wistia before a press',
    publishedOn: '2026-09-15',
    reason:
      "The Wistia player frame the Video element (`libs/plugins/mui/src/lib/components/video.tsx`) loads when a visitor presses play, or with the page when the element's `loadPlayer` switch is on and the visitor's stored consent grants analytics, at an address core's `video-embed-provider.ts` rebuilds from the media id and the plugin's declaration (`libs/plugins/mui/src/lib/video-embed-providers.ts`) alone. Declared a subprocessor because the platform plays its own films on its marketing site through it. A Wistia link a customer's author pastes on their own site is still that customer's choice, as a YouTube or Vimeo link is, and gets no row of its own.",
    dataReceived:
      "From a visitor who presses play, or whose stored consent grants analytics on a page that loads the player with the page: the browser's requests for the player and, once it plays, the film, carrying the visitor's IP address and user-agent, and the viewing data Wistia's player reports. `video.tsx` adds Wistia's `doNotTrack` option to a pressed player unless the visitor's stored consent grants analytics, so a visitor still deciding, refused, opted out or sending GPC gets a player that does not record a viewing session; a player loaded with the page is loaded only for a visitor whose consent grants analytics. Either way the player keeps its own local storage inside its frame from the moment it loads. A visitor who neither presses play nor opens such a page with that consent sends nothing.",
  },

  // YouTube's still of a film (AGL-4140). The player below is the author's
  // choice of vendor; this picture is not. A YouTube film placed with no
  // poster shows YouTube's own thumbnail, which the visitor's browser loads
  // from Google with the page, before any press, because the PLATFORM chose
  // to draw it rather than ask the author for a poster. So it is a published
  // row of its own, unlike the player.
  //
  // Published on /legal/subprocessors on November 5, 2026 (its change-log
  // date), from the Subprocessors master's revision 50. The flag
  // `release_video_embed_posters` turns on separately.
  'i.ytimg.com': {
    disposition: 'subprocessor',
    entity: 'Google LLC (YouTube)',
    region: 'United States (Google operates a global service)',
    purpose:
      'Showing YouTube’s own thumbnail as the poster of a YouTube video a customer’s site places without a poster of its own, until a visitor presses play',
    publishedOn: '2026-11-05',
    reason:
      "The still the Video element (`libs/plugins/mui/src/lib/components/video.tsx`) shows as the poster of a YouTube film with none, at `https://i.ytimg.com/vi/{id}/hqdefault.jpg`, an address core's `videoEmbedPosterSrc` rebuilds from the media id and the plugin's declaration (`libs/plugins/mui/src/lib/video-embed-providers.ts`) alone. Shown only where the site's workspace has `release_video_embed_posters` on, which is also the only place the tenant's `img-src` admits the origin (`apps/tenant/middleware.ts`). Declared a subprocessor because the platform, not the author, chose to load it: an author who wants nothing requested from YouTube before a press picks their own poster.",
    dataReceived:
      "From every visitor to a page that shows such a film, as the page loads and whether or not they press play: the browser's request for the picture, carrying the visitor's IP address and user-agent. The image is requested with no referrer, so the page's address is not sent, and nothing from the platform's own records goes with it.",
  },

  // MARK – Requests that are made, and are still not Annex III rows
  //
  // Two admissible reasons only: nothing personal reaches the host, or the
  // customer chose the destination rather than Aglyn. Each entry says which.

  'www.youtube-nocookie.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Customer-chosen destination. A YouTube link a site author pasted into their own page plays in YouTube's privacy-enhanced player: framed by the Video embed block as it comes into view (`loading='lazy'`), or by the Video element (AGL-4140) once a visitor presses play, or with the page for a visitor whose stored consent grants analytics when the element's `loadPlayer` switch is on. Either way the address is rebuilt from the media id alone (`parseVideoEmbedSrc`, and core's `video-embed-provider.ts` over the plugin's declaration). Aglyn selected no video vendor; the author did, and could equally paste a different one. The privacy-enhanced host is used precisely so the default carries less. YouTube's still of a poster-less film is another matter, declared on its own host, `i.ytimg.com`, above.",
    dataReceived:
      "From a visitor whose browser loads the player, at any of the moments above: what the player's frame receives from the visitor's browser, IP address and user-agent, and the viewing YouTube's player records. Nothing from the platform's own records.",
  },
  'player.vimeo.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Customer-chosen destination, the same shape as the YouTube player above: a Vimeo link a site author pasted plays in Vimeo's player, framed by the Video embed block as it comes into view, or by the Video element (AGL-4140) after a press or with the page as above. Both rebuild the address from the media id alone; the element's carries `dnt=1` on every address, the block's carries none. Vimeo serves no still at an address built from the id, so the element asks the author for a poster and requests nothing from Vimeo before its player loads.",
    dataReceived:
      "From a visitor whose browser loads the player, at any of the moments above: what the player's frame receives from the visitor's browser, IP address and user-agent, and, from the Video embed block's player, which sends no `dnt=1`, the viewing Vimeo's player records. Nothing from the platform's own records.",
  },
  'picsum.photos': {
    disposition: 'not-a-subprocessor',
    reason:
      'Placeholder imagery in the demo-seed and screenshot-capture scripts. It reaches production only as image URLs on Aglyn-owned demo orgs; no customer site is seeded with it, and no customer record ever names it.',
    dataReceived:
      "A demo page visitor's IP and user-agent when their browser loads the placeholder. No customer data exists on those orgs to send.",
  },

  // The two Google control-plane endpoints `check:app-check-debug-tokens`
  // calls (AGL-2402). Google LLC is already an Annex III recipient and these
  // add no new one — but the registry keys on the HOST and deliberately does
  // not collapse a vendor into one entry (see the note above the Google
  // block), so each is declared on its own terms.
  //
  // They are `not-a-subprocessor` on the FIRST admissible reason, not the
  // second: no customer chose them, and nothing personal reaches them. This
  // is Aglyn asking Google about Aglyn's own project, from an operator's
  // shell. No tenant, member or site-visitor record is in scope of the
  // process, so there is none to send.
  //
  // NOT `no-request`: both are really fetched. That disposition would be a
  // lie, and the lie is the failure mode this registry exists to prevent.

  // Google Web Risk (AGL-3451, AGL-3459). Google LLC is already an Annex III
  // recipient; this host is declared on its own terms, like every Google
  // host here.
  //
  // TWO MODES, ONE DISPOSITION — read before changing either. What is sent
  // is a runtime switch, `platformSettings/webRisk.lookupMode`:
  //
  //  - `'host'`, the default and production's setting: the bare origin of a
  //    third-party site and nothing else — `webRiskUriForHost` builds
  //    `https://<host>/`. Nothing personal reaches Google, which is what keeps
  //    this entry `not-a-subprocessor` on the FIRST admissible reason.
  //  - `'url'`, built and OFF: each link's address as well — scheme, host and
  //    path, as `normalizeReputationLink` reduces it. A path can name a person
  //    (`/team/jane-doe`), so this mode makes Google a recipient for a new
  //    purpose. The order is fixed: the Subprocessors page names the purpose
  //    first (gdoc master, then the page; the draft is
  //    `Legal/Proposed/2026-10-01-web-risk-full-links/`), then this entry
  //    becomes `subprocessor` with its entity, region, purpose and that
  //    change-log date as `publishedOn`, and only then is the switch flipped.
  //    No check can see the switch, so this paragraph is the gate.
  'webrisk.googleapis.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Google Web Risk `uris.search`, asked by the phishing screen whether a third-party site that a published page, a redirect rule or an outgoing tenant email links to is listed as phishing, malware or unwanted software (`libs/tenant/data/admin/src/lib/server/web-risk.ts`). It authenticates as the platform's own service account, and is asked only about hosts that are neither the workspace's nor the platform's own, a known brand's or a common social link. Declared on the default `'host'` lookup mode, the one production runs; the `'url'` mode below is off until the Subprocessors page names it.",
    dataReceived:
      "In the default `'host'` mode: the bare origin `https://<host>/` of the third-party site, plus the platform's own service-account access token. Nothing personal: never a path, a query string, page or email content, a recipient address, or any customer, member or visitor identifier. In `'url'` mode (AGL-3459), which is built and switched off: also each link's address — its scheme, host and a path of at most 512 characters, cut before any segment carrying an email address or an unrendered merge tag — never its query string, fragment or `user:password@`, and at most 20 addresses per page, redirect or email. What comes back is the list the host or address is on, if any, and how long that answer holds.",
  },
  'firebase.googleapis.com': {
    disposition: 'not-a-subprocessor',
    reason:
      'Firebase Management `projects.searchApps`, called only by the operator CLI `npm run check:app-check-debug-tokens` to enumerate Aglyn\'s OWN Firebase apps so the next call can ask whether a debug token is still registered on each. It is never imported by the console or tenant runtime — no request-serving code path reaches it — and it authenticates as the operator running it, not as any customer.',
    dataReceived:
      "Aglyn's own project id and the operator's own Google ADC access token. No customer, member or visitor personal data exists anywhere in this path to send; what comes back is Aglyn's own app list.",
  },
  'firebaseappcheck.googleapis.com': {
    disposition: 'not-a-subprocessor',
    reason:
      'App Check `debugTokens.list`, called by the same operator CLI to prove no standing attestation bypass is registered on a live app. Same shape as the Management call above: Aglyn interrogating Aglyn\'s own project configuration, outside any request-serving path.',
    dataReceived:
      "Aglyn's own project and app ids, plus the operator's own access token. No customer data is in scope; the response carries debug-token metadata (`name`, `displayName`, `updateTime`) and, by API design, never a token value.",
  },
  'analyticsdata.googleapis.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "The GA4 Data API, read by the operator CLI `npm run check:funnel-conversions` to ask how many people reached the signup and sign-in pages against how many accounts and sessions actually resulted. It exists because the ratio is the only signal that would have caught the 2026-09-01 signup outage on its first day — fourteen visitors, zero accounts — and nothing was watching it. It is never imported by the console or tenant runtime, so no request-serving code path reaches it, and it authenticates as the operator's own service account against Aglyn's own property.",
    dataReceived:
      "Aglyn's own GA4 property id and a date range. What comes back is aggregate counts — page views, sessions and event totals for Aglyn's own marketing and console pages. No identifier for any person is sent, and none is requested: the query asks for totals by date and event name only.",
  },
  'analyticsadmin.googleapis.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "The GA4 Admin API, read by the same operator CLI (`npm run check:funnel-conversions`) for one field: the property's reporting time zone. GA4 reports an hour as a wall-clock hour in that zone, so the alarm has to cut its window on the property's clock or the page views and the conversions it compares would describe different hours. No customer data is in scope. It is never imported by the console or tenant runtime, so no request-serving code path reaches it, and it authenticates as the operator's own credential against the operator's own property.",
    dataReceived:
      "The operator's own GA4 property id. What comes back is that property's settings record — display name, currency and time zone. Nothing about any person is sent or returned.",
  },
  'stats.uptimerobot.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "The uptime vendor's public status-page API, read by the operator CLI `npm run check:uptime-monitors` to compare the monitor inventory documented in `docs/UPTIME_AND_SLA.md` with the monitors that actually exist, and to read each monitor's last recorded downtime — the answer to whether a check has ever been red. The endpoint is the same unauthenticated feed the public status page renders from; the request carries no credential and no header beyond a user agent. It is never imported by the console or tenant runtime, so no request-serving code path reaches it.",
    dataReceived:
      "Nothing about any person. The request names the public status page by its id; what comes back is the operator's own monitor list — monitor names, up/down state, creation time, last-downtime timestamps and uptime ratios.",
  },
  'cloudfunctions.googleapis.com': {
    disposition: 'not-a-subprocessor',
    reason:
      'Cloud Functions `functions.list`, read by the operator CLI `npm run check:functions-drift` and by the promotion deploy guard to ask when each scheduled function was last deployed. `firebase deploy --only functions` ships outside the git pipeline, so this is the only way to tell a shipped function from a merged one. It is never imported by the console or tenant runtime — no request-serving code path reaches it — and it authenticates as the operator running it, using Application Default Credentials rather than the Firebase service account, which carries no permission on this API at all.',
    dataReceived:
      "Aglyn's own project id and the operator's own access token. No customer, member or visitor personal data exists anywhere in this path to send; what comes back is deployment metadata about Aglyn's own functions — resource name, region, state and `updateTime`.",
  },

  // Google Cloud control-plane endpoints named by the operator scripts that
  // provision alerting and scheduled jobs: the platform configuring or starting
  // something in its own project, with no tenant, member or visitor record in
  // scope to send. `not-a-subprocessor` on the first admissible reason, and NOT
  // `no-request` — both are really called.

  'monitoring.googleapis.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Cloud Monitoring v3, called only by the operator script `tools/scripts/setup-alert-slack-channel.mjs`: it lists the project's notification channels and alert policies, adds the existing Slack channel to every outage policy that lacks it (a PATCH with `updateMask=notificationChannels`), then reads the policies back to prove the route is attached. No console or tenant code imports it, so no request-serving path reaches it, and it authenticates as the operator running it — Monitoring refuses the Firebase service account.",
    dataReceived:
      "The project id, the resource names of alert policies and notification channels, and the operator's own access token. No customer, member or visitor personal data exists anywhere in this path to send; what comes back is the project's own alerting configuration.",
  },

  // MARK – Literals that are never fetched
  //
  // Namespaces, contexts, link text, form placeholders, fixture values. Each
  // one is here so the sweep stays exhaustive: an unexplained host is the
  // failure state, and "obviously fine" is what was said about Linear.

  'woocommerce.com': {
    disposition: 'no-request',
    reason:
      "The plugin URL in the WooCommerce system status a store's /wp-json answers to a linked store app (AGL-4265, libs/plugins/commerce/src/lib/server/woo/woo-system.ts), the value a real WooCommerce install reports for itself. A string in a JSON answer, never fetched.",
    dataReceived: 'Nothing. No request is made.',
  },
  'www.w3.org': {
    disposition: 'no-request',
    reason:
      'XML namespace URIs, in the RSS `atom:` declaration, the admin bar and the icon and image components. A namespace is an identifier that happens to look like a URL.',
    dataReceived: 'Nothing. No request is made.',
  },
  'schemas.android.com': {
    disposition: 'no-request',
    reason:
      "The Android resource namespace URI (`xmlns:android`) in the vector drawables and adaptive icon `tools/scripts/lib/native-brand.mjs` generates for the native Android app (AGL-3651). An identifier inside the XML the build compiles.",
    dataReceived: 'Nothing. No request is made.',
  },
  'androidpublisher.googleapis.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Release tooling, not the product. `tools/scripts/native-release.mjs` (AGL-3800) uploads the team's own signed Android app bundle to a Google Play testing track through the Play Developer API, when a team member runs a release. No customer site, console request or visitor ever reaches it.",
    dataReceived:
      "The platform's own release artifacts: the signed app bundle, its version code and the testing track, under the publisher service account's short-lived token. No customer, member or visitor record.",
  },
  'iamcredentials.googleapis.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Release tooling, not the product. `tools/scripts/native-release.mjs` (AGL-3800) asks IAM Credentials for a short-lived access token by impersonating the Play publisher service account, so the release needs no key file. It runs only when a team member runs a release.",
    dataReceived:
      "The releasing team member's own Google credential and the publisher service account's name and scope. No customer, member or visitor record.",
  },
  'developer.apple.com': {
    disposition: 'no-request',
    reason:
      "A link in Apple's required Tap to Pay on iPhone disclaimer (`https://developer.apple.com/tap-to-pay/regions/`) in the launch email's footer (`libs/shared/util/email/src/lib/tap-to-pay-launch-emails.ts`, AGL-4061). Printed text a reader may follow; our code never requests it.",
    dataReceived: 'Nothing from us. A recipient who opens the link visits Apple directly.',
  },
  'www.apple.com': {
    disposition: 'no-request',
    reason:
      'The property-list DTD identifier (`<!DOCTYPE plist … "http://www.apple.com/DTDs/PropertyList-1.0.dtd">`) in the export options plist `tools/scripts/native-release.mjs` writes for `xcodebuild -exportArchive` (AGL-3800). A document type identifier, never fetched.',
    dataReceived: 'Nothing. No request is made.',
  },
  'ns.adobe.com': {
    disposition: 'no-request',
    reason:
      "The XMP namespace URIs (`x:`, `xmp:`, `photoshop:`, `tiff:`, `exif:`, `xmpRights:`, `pdf:`) the media library reads and writes inside a file's own metadata packet (AGL-3331), and the XMP signature string a JPEG or PNG block begins with. Identifiers inside the file, matched as text.",
    dataReceived: 'Nothing. No request is made.',
  },
  'purl.org': {
    disposition: 'no-request',
    reason:
      "The Dublin Core namespace URIs (`dc:`, `dcterms:`) inside XMP packets and Office `core.xml` documents, read and written by the media library's file-details editor (AGL-3331). Identifiers inside the file.",
    dataReceived: 'Nothing. No request is made.',
  },
  'purl.oclc.org': {
    disposition: 'no-request',
    reason:
      "The Strict Office Open XML namespace URIs for extended and custom document properties (`app.xml`, `custom.xml`), which a Strict-conformance Word, Excel or PowerPoint file declares in place of the transitional ones; recognized by the media library's file-details reader (AGL-3331). Identifiers inside the file.",
    dataReceived: 'Nothing. No request is made.',
  },
  'schemas.openxmlformats.org': {
    disposition: 'no-request',
    reason:
      "The Office Open XML package, relationship and property namespace URIs in a Word, Excel or PowerPoint file's `core.xml`, `app.xml` and `custom.xml`, read and written by the media library's file-details editor (AGL-3331). Identifiers inside the file.",
    dataReceived: 'Nothing. No request is made.',
  },
  'iptc.org': {
    disposition: 'no-request',
    reason:
      "The IPTC Photo Metadata Core XMP namespace URI (`Iptc4xmpCore:`), read and written inside a photo's metadata packet by the media library (AGL-3331). Identifiers inside the file.",
    dataReceived: 'Nothing. No request is made.',
  },
  'cipa.jp': {
    disposition: 'no-request',
    reason:
      "The CIPA `exifEX:` XMP namespace URI for EXIF 2.3 properties (lens, body serial), read from a photo's metadata packet by the media library (AGL-3331). An identifier inside the file.",
    dataReceived: 'Nothing. No request is made.',
  },
  'creativecommons.org': {
    disposition: 'no-request',
    reason:
      "The Creative Commons `cc:` XMP namespace URI for a photo's license properties, read inside its metadata packet by the media library (AGL-3331). An identifier inside the file.",
    dataReceived: 'Nothing. No request is made.',
  },
  'www.metadataworkinggroup.com': {
    disposition: 'no-request',
    reason:
      "The Metadata Working Group `mwg-rs:` region namespace URI, recognized inside a photo's XMP packet by the media library (AGL-3331). An identifier inside the file.",
    dataReceived: 'Nothing. No request is made.',
  },
  'www.sitemaps.org': {
    disposition: 'no-request',
    reason:
      'The sitemap XML namespace URI, declared on the sitemap the tenant app serves. An identifier, dereferenced by nobody.',
    dataReceived: 'Nothing. No request is made.',
  },
  'base.google.com': {
    disposition: 'no-request',
    reason:
      'The `g:` namespace URI of the Google Merchant product feed the commerce plugin generates. The feed is served BY us and fetched by whoever the merchant gives it to.',
    dataReceived: 'Nothing. No request is made.',
  },
  'json-schema.org': {
    disposition: 'no-request',
    reason:
      'The `jsonSchemaDialect` identifier emitted in the per-site OpenAPI document (AGL-2716), naming which JSON Schema draft the document conforms to. A version string in a document we publish; never dereferenced by us, and an agent that resolves it does so on its own account.',
    dataReceived: 'Nothing. No request is made.',
  },
  'static.modelcontextprotocol.io': {
    disposition: 'no-request',
    reason:
      'The `$schema` identifier the MCP Server Card (`/api/mcp/server-card`, SEP-2127) and the MCP Registry `server.json` must carry, naming the schema version they conform to (AGL-4225). A version string in documents we publish; never dereferenced by us, and a client that resolves it does so on its own account.',
    dataReceived: 'Nothing. No request is made.',
  },
  'schema.org': {
    disposition: 'no-request',
    reason:
      'The JSON-LD `@context` value emitted in structured data on published pages and product details. Consumed by crawlers reading our HTML; never dereferenced by us.',
    dataReceived: 'Nothing. No request is made.',
  },
  'schemas.xmlsoap.org': {
    disposition: 'no-request',
    reason:
      'SAML attribute-name URIs used to read claims out of an enterprise IdP assertion. Identifiers in a document we parse.',
    dataReceived: 'Nothing. No request is made.',
  },
  'console.cloud.google.com': {
    disposition: 'no-request',
    reason:
      'A deep link staff click from the plugin-review screen to inspect an artifact. Rendered as an anchor.',
    dataReceived:
      'Nothing from us. A staff member who clicks it authenticates to Google themselves.',
  },
  'console.firebase.google.com': {
    disposition: 'no-request',
    reason:
      'A staff deep link from the email-health admin screen, pointing at the Firebase console for the same project.',
    dataReceived:
      'Nothing from us. A staff member who clicks it authenticates to Google themselves.',
  },
  'groups.google.com': {
    disposition: 'no-request',
    reason:
      'Printed in the contact-address checker\'s error text, telling an operator where to confirm a Google Group exists before adding it to PROVISIONED_CONTACT_ADDRESSES — an unprovisioned @aglyn.com address accepts mail and suppresses the bounce (AGL-1577), so it cannot be verified by sending to it. The operator opens the URL themselves; no code path fetches it.',
    dataReceived: 'Nothing. It is a sentence in a diagnostic.',
  },
  'console.developers.google.com': {
    disposition: 'no-request',
    reason:
      'Printed in the legal-drift checker\'s error text, telling an operator where to enable the Drive API when the call is refused.',
    dataReceived: 'Nothing. It is a sentence in a diagnostic.',
  },
  'ads.google.com': {
    disposition: 'no-request',
    reason:
      'A staff deep link to the Google Ads campaign a paid signup came from (AGL-3590). Rendered as an anchor.',
    dataReceived:
      'Nothing from us. A staff member who clicks it authenticates to Google themselves.',
  },
  'dashboard.stripe.com': {
    disposition: 'no-request',
    reason:
      'A staff deep link from the email-health admin screen, pointing at the Stripe dashboard for the same account.',
    dataReceived:
      'Nothing from us. A staff member who clicks it authenticates to Stripe themselves.',
  },
  'invoice.stripe.com': {
    disposition: 'no-request',
    reason:
      'The pay link in a Site Care project invoice email (AGL-3970). Its value is the `hosted_invoice_url` Stripe returns for the invoice, and the catalog shows a sample of it. Rendered as a link.',
    dataReceived:
      'Nothing from us. The owner who clicks it opens the invoice on Stripe\'s own page.',
  },
  'linear.app': {
    disposition: 'no-request',
    reason:
      'Issue-URL construction in the release-notes tooling, so a changelog line links to its issue. The API host is the separate `api.linear.app` entry, which IS a subprocessor.',
    dataReceived: 'Nothing. The URL is written into a changelog.',
  },
  // MARK – GitHub
  //
  // `api.github.com` arrived with AGL-2537, when Main Gate's red reporter
  // stopped deduplicating against a Linear issue and started writing a commit
  // status instead. It is CI tooling reaching the forge that already holds the
  // repository, not a path any customer record travels.

  'api.github.com': {
    disposition: 'not-a-subprocessor',
    reason:
      "Main Gate's red reporter reads and writes a commit status on this repository, keyed on the graded sha, so the same red is not announced twice. It runs only inside GitHub Actions, against the repository GitHub already hosts, with the workflow's own GITHUB_TOKEN. No product code path reaches it and no Service request can trigger it.",
    dataReceived:
      'A commit sha from this repository, a status context naming the failing gate jobs, and a link to the Actions run. No personal data and no customer data exist on that path to send.',
  },
  // `registry.npmjs.org` arrived with AGL-3201, when the dist-tag tool began
  // asking the registry for a version's own document rather than waiting out
  // the package document's edge cache. It is release tooling reading the
  // registry this repository's packages are published to.
  'registry.npmjs.org': {
    disposition: 'not-a-subprocessor',
    reason:
      "The release tool `npm run dist-tags` asks the public npm registry whether a version of this repository's own `@aglyn/*` packages exists yet, reading that version's document because the package document is cached at the edge for five minutes. It runs only in the publish workflow or an operator's terminal. It is never imported by the console or tenant runtime, so no request-serving code path reaches it.",
    dataReceived:
      'An unauthenticated GET naming one package and one version from this repository. No personal data and no customer data exist on that path to send.',
  },
  'github.com': {
    disposition: 'no-request',
    reason:
      'A form placeholder on the plugin publish form, the seller panel\'s repository link, the docs site footer, and the release tooling\'s tag URLs.',
    dataReceived:
      'Nothing from us. A publisher who types their own repository URL is choosing where their readers go.',
  },
  'x.com': {
    disposition: 'no-request',
    reason:
      'Social-profile link construction in the marketplace seller panel, from a handle the seller entered.',
    dataReceived: 'Nothing. A link is rendered.',
  },
  'twitter.com': {
    disposition: 'no-request',
    reason:
      'Share-link construction in the collection block, built from the page URL.',
    dataReceived: 'Nothing until a visitor clicks, at which point they are the one visiting.',
  },
  'linkedin.com': {
    disposition: 'no-request',
    reason:
      'Social-profile link construction in the marketplace seller panel.',
    dataReceived: 'Nothing. A link is rendered.',
  },
  'www.linkedin.com': {
    disposition: 'no-request',
    reason: 'Share-link construction in the collection block.',
    dataReceived: 'Nothing until a visitor clicks.',
  },
  'www.facebook.com': {
    disposition: 'no-request',
    reason:
      'Share-link construction in the collection block. Distinct from `connect.facebook.net`, which is the pixel loader and IS declared as a subprocessor.',
    dataReceived: 'Nothing until a visitor clicks.',
  },
  'mail.google.com': {
    disposition: 'no-request',
    reason:
      "The Sequences enrollment page links a member to a sequence email's thread in the mailbox the organization connected (AGL-3332).",
    dataReceived:
      "Nothing. A link is rendered; clicking it opens the member's own Gmail.",
  },
  'operator-ci.firebaseio.com': {
    disposition: 'no-request',
    reason:
      "A placeholder value in the self-host CI environment fixture — the database URL shape an operator's own project would have. The project does not exist.",
    dataReceived: 'Nothing. It is an example string in a fixture.',
  },
}

for (const host of SUPERVISORY_AUTHORITY_HOSTS) {
  DECLARED_EGRESS_HOSTS[host] = SUPERVISORY_AUTHORITY_ENTRY
}

/**
 * Every third-party host named in `apps/`, `libs/` and `tools/`, keyed by
 * host, checked in both directions by `subprocessor-inventory.spec.ts`: the
 * declarations above, and every host a plugin declares.
 *
 * A plugin's recipients fold in as `subprocessor` entries carrying their
 * published row; its other hosts fold in with the disposition and the
 * evidence it wrote for them, on the terms `EgressDisposition` sets for
 * every entry here; and its use of a host declared elsewhere is appended to
 * that host's own entry — reason after reason, data after data — so the host
 * keeps one disposition and one published row while its entry names every
 * use. `foldPluginSubprocessors` throws when this module loads if a plugin
 * claims a host this registry or another plugin already declares, or uses a
 * host nothing declares.
 */
export const EGRESS_HOSTS: Record<string, EgressHost> = foldPluginSubprocessors<EgressHost>(
  DECLARED_EGRESS_HOSTS,
  PLUGIN_SUBPROCESSORS,
  (declaration) => ({
    disposition: 'subprocessor',
    entity: declaration.entity,
    region: declaration.region,
    purpose: declaration.purpose,
    publishedOn: declaration.publishedOn,
    reason: declaration.reason,
    dataReceived: declaration.dataReceived,
  }),
  {
    toHostEntry: (declaration) => ({
      disposition: declaration.disposition,
      reason: declaration.reason,
      dataReceived: declaration.dataReceived,
    }),
    withUse: (entry, use) => ({
      ...entry,
      reason: `${entry.reason} ${use.reason}`,
      dataReceived: `${entry.dataReceived} ${use.dataReceived}`,
    }),
  },
)

/**
 * Recipients reached through an SDK that builds its own host, which the URL
 * sweep is structurally unable to find.
 *
 * Same idea as `THIRD_PARTY_COOKIES` in `cookie-inventory.ts`: where a scan of
 * our source cannot see the thing, pin a symbol that proves we still load it,
 * so at minimum a dropped integration loses its published row.
 */
export interface SdkEgress {
  /** A symbol that must still appear in the tree, proving we still reach it. */
  readonly token: string
  readonly entity: string
  readonly reason: string
  readonly dataReceived: string
  readonly publishedOn: string
}

export const SDK_EGRESS: Record<string, SdkEgress> = {
  /**
   * ⚑ The second under-disclosed finding. Realtime Database is a DIFFERENT
   * Google product from Firestore, with its own storage, its own rules file
   * (`cloud/firebase-database.rules.json`) and its own retention behaviour,
   * and its host comes from `databaseURL` in client config — so no literal for
   * it exists anywhere in `apps/` or `libs/` and the sweep above will never
   * name it. Presence writes who is editing what, live, from every console
   * session. The published entry covers the entity; it does not name this
   * product, and a reader asking "where does my editing activity go" cannot
   * find out from the page.
   */
  'Firebase Realtime Database (presence)': {
    token: 'getDatabase',
    entity: 'Google LLC (Firebase / Google Cloud)',
    reason:
      'Live co-editing presence in `apps/console/hooks/use-presence.ts`. Its host is assembled from client config, so the URL sweep cannot see it.',
    dataReceived:
      'Which account is viewing or editing which screen, component or layout, with a display name and a connection heartbeat, for as long as the tab is open.',
    publishedOn: '2026-08-05',
  },
  /**
   * The browser half of the payments integration. `api.stripe.com` above is
   * ours calling Stripe; this is Stripe's own script running in the payer's
   * browser, which is why the card number never reaches our servers at all.
   */
  'Stripe.js (browser)': {
    token: 'loadStripe',
    entity: 'Stripe, Inc.',
    reason:
      "Stripe's own elements, loaded into the console checkout and every storefront that takes payment.",
    dataReceived:
      'Card details, typed directly into fields Stripe serves, plus the device signals Stripe uses for fraud prevention.',
    publishedOn: '2026-08-05',
  },
  /**
   * The native apps receive push straight from the platform's own push
   * service: Apple's for an iPhone, iPad or Mac, Google's for an Android device.
   * The token is the collection every registered device push token is stored
   * in, which any sender reads; Apple's hosts are also declared above.
   */
  'Apple Push Notification service': {
    token: 'MOBILE_DEVICES_COLLECTION',
    entity: 'Apple Inc.',
    reason:
      'Delivery of a push notification to the app on an iPhone, iPad or Mac, to the device push token the app registered.',
    dataReceived: "The notification's title and body, and the device push token.",
    publishedOn: '2026-10-07',
  },
  'Firebase Cloud Messaging': {
    token: 'MOBILE_DEVICES_COLLECTION',
    entity: 'Google LLC (Firebase / Google Cloud)',
    reason:
      'Delivery of a mobile push notification to the mobile app on an Android device, to the device push token the app registered.',
    dataReceived: "The notification's title and body, and the device push token.",
    publishedOn: '2026-10-07',
  },
  /**
   * App Check's attestation traffic is browser-side and reaches Google's
   * reCAPTCHA endpoints under a host the provider chooses. The admin API we
   * call ourselves is the separate `recaptchaenterprise.googleapis.com` entry.
   */
  'reCAPTCHA Enterprise (App Check)': {
    token: 'ReCaptchaEnterpriseProvider',
    entity: 'Google LLC (Firebase / Google Cloud)',
    reason:
      'Firebase App Check attestation, run in the browser on every console and storefront session.',
    dataReceived:
      'The device and behavioural signals reCAPTCHA collects to score the session as human, tied to the site key rather than to an account.',
    publishedOn: '2026-08-05',
  },
}

/** A row as `/legal/subprocessors` has to carry it. */
export interface PublishedRow {
  readonly entity: string
  readonly purpose: string
  readonly region: string
  readonly publishedOn: string
  /** Every declared host and SDK folded into this entity's row. */
  readonly reaches: readonly string[]
}

/**
 * The row set the published table must carry, derived from the registry.
 *
 * This is what makes the registry the source rather than a second opinion.
 * Grouped by entity because the page is a table of entities, not of hosts —
 * one Google row covers many endpoints, and the endpoints are what the "data
 * processed" cell has to be written from.
 *
 * Comparing this to the live page is still a human step: the page is besigner
 * content, no check in this repo can read it, and pretending otherwise is the
 * exact failure mode `check:legal-drift` already documents about itself. What
 * this removes is the part that was actually hard — knowing what the page
 * ought to say.
 */
export function derivePublishedRows(): PublishedRow[] {
  const rows = new Map<string, PublishedRow & { reaches: string[] }>()
  const add = (
    entity: string,
    purpose: string,
    region: string,
    publishedOn: string,
    reach: string,
  ) => {
    const existing = rows.get(entity)
    if (existing) {
      existing.reaches.push(reach)
      return
    }
    rows.set(entity, { entity, purpose, region, publishedOn, reaches: [reach] })
  }

  for (const [host, entry] of Object.entries(EGRESS_HOSTS)) {
    if (entry.disposition !== 'subprocessor') continue
    add(
      String(entry.entity),
      String(entry.purpose),
      String(entry.region),
      String(entry.publishedOn),
      host,
    )
  }
  for (const [name, entry] of Object.entries(SDK_EGRESS)) {
    const row = rows.get(entry.entity)
    if (row) {
      row.reaches.push(name)
      continue
    }
    // An SDK-only recipient still owes a row; it just has no host to group
    // under, so the purpose has to be written on the page by hand.
    add(entry.entity, '(SDK-only recipient)', '(see page)', entry.publishedOn, name)
  }

  return [...rows.values()]
    .map((row) => ({ ...row, reaches: [...row.reaches].sort() }))
    .sort((a, b) => a.entity.localeCompare(b.entity))
}
