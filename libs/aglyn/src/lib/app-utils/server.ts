/**
 * @license
 * Copyright 2022 Aglyn LLC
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
 * Server-safe app-utils: every app-util EXCEPT the client-only React
 * contexts (see ./contexts). Nothing here calls `createContext` at module
 * scope, so this barrel — re-exported by `@aglyn/aglyn/server` — is safe to
 * import from tenant Server Components (AGL-405). The full `./index` barrel
 * re-adds the contexts for client consumers.
 */
export * from './binding-token-catalog'
export * from './binding-tokens'
export * from './breadcrumb-json-ld'
// What a search listing holds and how long each field may be (AGL-2910):
// the SEO editors and anything that proposes a value read one catalog.
export * from './seo-listing-fields'
// `VideoObject` for the Video elements a page actually ships (AGL-2747).
// Beside the other structured-data builders, and server-only like them: only
// the route emits JSON-LD, and a crawler-facing block has no client caller.
export * from './video-object'
// `FAQPage` for the FAQ section a page draws (AGL-3574): the same input, the
// same reason, and server-only for the same one — only the route emits it.
export * from './faq-page'
export * from './collection-delete'
export * from './collection-component-ids'
export * from './collection-element-options'
export * from './collection-entries'
export * from './collection-kind'
export * from './collection-slug'
export * from './content-authors'
// NOT re-exported: `./local-business` and `./site-entity-json-ld` (AGL-3383).
// This barrel is the whole namespace a realm bundle is handed and part of the
// runtime a published page loads (`check:tenant-wire-weight`); the site
// entity's JSON-LD and the LocalBusiness allow-list are read only by the
// tenant page's server render and the console's Setup → SEO card, which import
// them by path (`@aglyn/aglyn/app-utils/...`).
export * from './content-query-fields'
export * from './content-schema-type'
// Event collections (AGL-4292): the event fields, the Upcoming/Past lists and
// the `{{entry.event*}}` tokens the Collection Entries expansion reads.
export * from './collection-event'
export * from './collection-event-json-ld'
// A collection's own entry fields and Sort by (AGL-4292 follow-up).
export * from './collection-fields'
export * from './next-event-tokens'
export * from './content-author-profile'
export * from './url-slug'
export * from './child-contract'
export * from './child-contract-compose'
// The one reading of `restrictChildren`/`restrictParent`, shared by the
// besigner's drop check and the AI plugin's node-tree validator (AGL-2905).
export * from './lineal-order'
// What a portable node tree must satisfy before it lands on a canvas that did
// not author it (AGL-2939): a tree installed from another workspace and a tree
// a model generated both pass through it.
export * from './node-definition-sanitizer'
export * from './console-routes'
// What a stored screen-link value means, with no React attached — the
// where-used scan reads these on the server (AGL-703).
export * from './screen-link-value'
// Which entries a page's links name (AGL-3118). The tenant render reads
// exactly those entry documents, so the walk runs on the server.
export * from './link-references'
export * from './analytics-path-key'
// Which page of a site a counted path is (AGL-4253): the Analytics Pages table.
export * from './page-traffic'
export * from './contacts'
// A lead's or a contact's email state (AGL-3245): the last verdict on its
// address, in words a person can act on, mirrored from the senders' lists.
export * from './email-state'
// A field whose choices an admin keeps (AGL-3510): standard values built in,
// the organization's own beside them, and the judge every write asks. Pure,
// and named for no plugin — a plugin's registry of picklists sits on top.
export * from './picklists'
// The records that sit beside a contact — companies, pipelines, deals, tasks,
// activities, field definitions (AGL-2595). Pure like `contacts`, and beside
// it because `ContactFacet` names its lifecycle stage and custom-value types;
// the scope stamp every CRM creator writes lives here too.
export * from './crm'
// Email templates, snippets and the merge-field resolver (AGL-2658): the
// letter a rep keeps under a name, and the one grammar the send route and
// the dialog fill it in by. Pure like `crm`, and beside it because a
// template is scoped the way a task is.
export * from './crm-email-templates'
// A person's privacy erasure from one workspace (AGL-2623): the request's
// shape and id, the marker a record carries while it waits, and the lists
// the dialog and the docs share. Pure like `crm`; the sweep is server-side.
export * from './person-erasure'
// A task's reminder at its own time (AGL-2659): which reminder a save
// leaves, whether one is owed, and the words the notification and the mail
// say. Pure like `crm`, read by the hourly route and by every writer of the
// field.
// Reading a received email (AGL-2657): the address in a header, the thread
// a subject belongs to, the reply above the quoted history — and the domain
// the platform receives mail on. Pure; every surface that reads mail it was
// sent reads it this way.
export * from './email-text'
export * from './inbound-mail-domain'
// A member's own addresses in a workspace (AGL-2975): the ones they have
// confirmed count as theirs wherever the roster is asked who wrote a
// message. Pure; the store and the confirmation link are server-side.
export * from './member-email-aliases'
// The CSV cell grammar the exports write with (AGL-2621), and the target a
// mapped column names for a custom field — named rather than starred, because
// an importer built on this file exports the shared ceilings under its own
// names.
export {
  csvCell,
  csvDocument,
  customImportTarget,
  customImportTargetKey,
  importNoMailServerSentence,
} from './csv-import'
export type {
  ImportChunkResult,
  ImportDroppedValue,
  ImportSkippedRow,
} from './csv-import'
// What a VALUE under a custom contact field may be, and the coercion every
// door applies to one (AGL-2601): a mapped form field, an API `custom` body,
// and the carry-over that keeps a mapping across a publish. Pure like `crm`.
export * from './contact-custom-fields'
// The consent JOIN (`docs/specs/email-overhaul.md` §3f). Pure, and it composes
// `contacts` for the normalizer, so it sits directly beside it. No Node
// builtin, which is what keeps it out of the `/server`-only group `person-key`
// belongs to.
export * from './consent-groups'
export * from './marketing-consent'
// A refusal kept after the record it was written on is deleted (AGL-3338),
// read back through the same parser as the record's own.
export * from './retained-refusals'
// The ENROLLMENT-time half of the same question, beside its reader for the
// same reason: `marketing-consent` decides whether a recorded basis lets us
// mail somebody, and this decides what basis putting them on a list may
// record. Two enrollment surfaces import it — the Inbox assignment route and
// the Emails console's audience card — and neither could import the other.
export * from './enrollment-basis'
// Reading the FILE a merchant arrives with (`docs/specs/email-competitive-gaps.md`
// G5/P4), directly after the policy it hands its addresses to: parsing and
// mechanical screening only, so that an import asks the enrollment question
// through the same module the one-address add path asks it through rather
// than answering it a second way.
// The dynamic-list rule (§3b/§3c), beside it for the same reasons: pure, and
// it composes `contacts` for the segment vocabulary rather than restating it.
export * from './dynamic-list-rule'
// The subscribable streams a recipient can leave one at a time
// (`docs/specs/email-competitive-gaps.md` §1f). Pure, and read from all three
// sides of the feature: the composer picks one, the send path signs it into
// the unsubscribe link, and the unauthenticated preference page renders the
// catalog. No Node builtin, so it stays out of the `/server`-only group.
export * from './subscription-topics'
export * from './compose-layout-nodes'
// Layout properties applied through the chain (AGL-2893).
export * from './compose-layout-props'
// A screen's per-page restyling of its layout's elements (AGL-3286).
export * from './layout-style-overrides'
export * from './document-landmark'
export * from './functions'
export * from './compose-reusable-components'
// Where a reusable component is placed — pages or emails (AGL-3287).
export * from './reusable-component-kind'
export * from './compress'
export * from './merge-node-sx'
export * from './palette-sx'
export * from './scheme-sx'
// An element pinned to one color scheme (AGL-3284).
export * from './element-color-scheme'
export * from './sign-in-visibility'
export * from './create-resource-uid'
export * from './decompress'
export * from './stored-nodes'
export * from './strip-undefined'
export * from './organizations'
export * from './org-permissions'
// The AI verdict on either membership axis (AGL-2927). After both modules it
// composes: the org catalog for org-wide members, the host role for site
// collaborators.
export * from './host-permissions'
export * from './password-policy'
export * from './idp-profile'
export * from './onboarding-deep-link'
// The platform team's ask that a workspace buy a plan (AGL-3466), beside the
// plan intent its button carries into Billing.
export * from './upgrade-proposal'
// Where an account came from (AGL-1731). Beside the plan intent because
// they are the same hop — the marketing CTA's query string — and both are
// remembered on `users/{uid}` across the verification wall.
export * from './utm-attribution'
// What a record is filed under: the edge between a container a plugin keeps
// (a campaign) and the forms, screens and contacts it gathers. Beside the
// attribution above because the two answer opposite questions: attribution
// records where somebody CAME from, this records what a merchant DECLARED
// belongs together.
export * from './container-membership'
export * from './deployment-shape'
// Which browser origins may complete a signed direct-to-GCS upload (AGL-1452).
// GCS matches the origin list EXACTLY, so every serving console name needs its
// own entry — the rule nobody could be expected to remember at attach time.
export * from './upload-cors'
// The docs-help subset the first-party plugin consoles read (AGL-2213) — the
// console's own registry lives in apps/console/constants and a lib cannot
// import an app.
export * from './docs-help'
export * from './platform-brand'
export * from './plan-entitlements'
// No site checkout offers buy-now-pay-later (AGL-4198).
export * from './buy-now-pay-later'
// Aglyn AI credits by the block (AGL-4144): the block and the arithmetic
// `plan-entitlements` folds into the plan's included credits.
export * from './ai-credit-blocks'
export * from './billing-term'
// The free plan's bandwidth hard cap (AGL-1967/2070/2155). After
// `plan-entitlements`, which owns the predicate it keys off.
export * from './bandwidth-cap'
// Video and file delivery as bandwidth (AGL-3474), in the band's own units.
export * from './media-bandwidth'
// The month every monthly counter is keyed by, and the boundary it lifts on.
export * from './utc-month'
export * from './forms'
// What a form's DESIGN must still satisfy for its submissions to arrive.
// After `forms`, whose field walk it reads the drawn fields with.
export * from './form-contract'
export * from './visitor-record-ceiling'
export * from './health-report'
// Did a webhook delivery actually DO anything (AGL-1954)? After
// `health-report`, whose billing verdict consumes the counts this produces.
export * from './webhook-delivery'
export * from './support-tiers'
// Site Care requests (AGL-3959): the arithmetic, and the two modules any
// staff-recorded, approval-gated charge reuses (AGL-3970).
export * from './site-care'
export * from './owner-approval-record'
export * from './append-only-history'
// Site Care projects (AGL-3970): the flat quote, its split and its record.
export * from './site-care-project'
export * from './release-flags'
// Who runs THIS deployment, and where its notices go (AGL-2016). Ordered
// before the four surfaces that print it, all of which used to declare their
// own `support@aglyn.com` literal.
export * from './operator-identity'
export * from './lockdown'
export * from './media-quarantine'
export * from './media-takedown-reach'
export * from './upload-inspection'
export * from './abuse-report'
// The other three quarters of §512 (AGL-1983): the put-back procedure that
// answers a notice, and the strike ledger that conditions the safe harbour.
export * from './dmca-counter-notice'
export * from './repeat-infringer'
// `addBusinessDays` briefly existed TWICE — once here in './support-tiers'
// and once in './dmca-counter-notice' — and two `export *` made the name
// ambiguous, TS2308'ing this barrel and every tsconfig that reads it. The
// interleave was fixed twice in parallel: once by naming a winner here, and
// once by deleting the second definition so './dmca-counter-notice' imports
// this one. Only the deletion survives, so the disambiguating re-export that
// stood on this line is gone with it — `export *` is unambiguous again.
//
// The concern that argued for keeping two copies is worth answering rather
// than dropping: a later tweak to the SUPPORT SLA window must never silently
// move the §512(g)(2)(C) put-back deadline. It cannot. This function embeds
// no window — it is "add N business days", and N is the argument. The two
// windows live in their own constants (`SUPPORT_*` there,
// `COUNTER_NOTICE_*_BUSINESS_DAYS` in the DMCA module) and never meet. What
// SHOULD stay shared is the day arithmetic itself: two copies of a weekend
// rule are two chances to disagree about which day a deadline falls on.
export * from './org-override-reason'
export * from './host-tokens'
export * from './variables'
// What happened on a site that an automation can start on: the platform's
// own event and the ones plugins declare (AGL-3080).
export * from './host-events'
export * from './expand-repeatables'
export * from './org-roles'
export * from './markdown-lite'
export * from './notifications'
// The operator alert registry (AGL-3377); OPERATOR_ALERT_NOTIFICATION_TYPES
// lives here now, derived from it.
export * from './operator-alerts'
export * from './definition-canvas-tree'
export * from './ensure-canvas-root'
export * from './repair-canvas-nodes'
export * from './detect-template-placeholders'
export * from './guarded-version-save'
export * from './version-draft'
export * from './local-storage-budget'
export * from './measure-node-map'
export * from './resolve-named-tokens'
export * from './screen-route'
export * from './host-naming'
export * from './name-search'
export * from './artifact-list-keys'
export * from './name-match'
export * from './api-plugins'
export * from './plugin-api-rate-limit'
// The same-origin gate on visitor-facing plugin writes (AGL-1880). After
// `plugin-api-rate-limit`, whose `isMachinePluginApiPath` it reuses so the
// two gates exempt exactly the same machine surfaces.
export * from './plugin-api-cross-origin'
// What a published page does when a visitor does something (AGL-3080): the
// platform's interaction vocabulary, which the workflows plugin builds its
// automations on.
export * from './site-interactions'
export * from './element-animation'
export * from './attribution-guard'
export * from './node-interactions'
export * from './element-ui'
export * from './element-commands'
export * from './image-upload-types'
export * from './site-brand-files'
export * from './sanitize-svg'
export * from './media-folders'
export * from './media-metadata'
export * from './media-ref'
export * from './rendered-widths'
// After `media-ref`, whose reference grammar it reads stored URLs with.
export * from './paid-media-source'
export * from './author-css'
// The isomorphic HTML rule (AGL-1901), after the CSS one it depends on.
export * from './author-html'
export * from './csv'
export * from './csv-upload'
export * from './artifact-provenance'
export * from './repeat-query'
export * from './plugin-manifest'
// After `plugin-manifest`, whose revocation predicates it asks the kill
// question with, and after `media-ref`, whose grammar decides what counts as a
// first-party image.
export * from './email-starter-policy'
export * from './safe-json-ld'
// Agent readiness (AGL-2716): content negotiation, the Markdown rendering of a
// page, `/llms.txt` and the per-site OpenAPI document. All pure, all server-safe.
export * from './accept-negotiation'
export * from './agent-api-catalog'
export * from './agent-openapi'
export * from './author-html-markdown'
export * from './llms-txt'
export * from './page-markdown'
export * from './request-geo'
export * from './request-ip'
export * from './search-indexing'
// Authorized ad sellers: a site's `/ads.txt` and `/app-ads.txt`.
export * from './ads-txt'
// Preview: a site or page only its team can see (AGL-4086).
export * from './site-preview'
export * from './seo-title'
export * from './sitemap'
export * from './visitor-consent'
export * from './social-image'
export * from './scope-tokens'
export * from './org-billing-doc'
export * from './stripe-deployment-mode'
export * from './deferred-image'
