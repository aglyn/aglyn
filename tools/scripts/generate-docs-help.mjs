#!/usr/bin/env node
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
 * Generates the contextual-help topic registry from the docs site frontmatter
 * (AGL-602). Source of truth: apps/docs/docs. Emits four GENERATED files:
 *
 *   apps/console/constants/docs-help.generated.ts      (all feature pages)
 *   apps/console/constants/docs-help-excerpts.generated.ts
 *                                                       (their tooltip prose)
 *   libs/besigner/feature/designer/src/lib/utils/docs-help.generated.ts
 *                                                       (the besigner subset)
 *   libs/aglyn/src/lib/app-utils/docs-help.generated.ts (the plugin subset)
 *
 * Each topic carries the page's title and the exact set of heading anchor
 * slugs found on that page, so docsHelp()/besignerDocsUrl() can type-check the
 * anchor a caller deep-links to. The console's excerpts sit in a file of their
 * own because they are read on hover and nowhere else: see the note at the top
 * of the emitted file. Re-run after editing apps/docs:
 *
 *   node tools/scripts/generate-docs-help.mjs          (write the files)
 *   node tools/scripts/generate-docs-help.mjs --check  (fail if stale; CI)
 *
 * The docs help system: see docs/DOCS_HELP_REGISTRY.md.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..')
const DOCS_ROOT = join(ROOT, 'apps/docs/docs')
const CONSOLE_OUT = join(ROOT, 'apps/console/constants/docs-help.generated.ts')
const CONSOLE_EXCERPTS_OUT = join(
  ROOT,
  'apps/console/constants/docs-help-excerpts.generated.ts',
)
const BESIGNER_OUT = join(
  ROOT,
  'libs/besigner/feature/designer/src/lib/utils/docs-help.generated.ts',
)
const PLUGIN_OUT = join(ROOT, 'libs/aglyn/src/lib/app-utils/docs-help.generated.ts')
const PLUGIN_SECTIONS_OUT = join(
  ROOT,
  'libs/aglyn/src/lib/app-utils/docs-help-sections.generated.ts',
)

// Docs pages that are not feature topics (chrome / internal-only routes).
const EXCLUDE = [/^operations\//, /^intro$/, /^whats-new$/]

// Friendly call-site keys whose auto-derived key would differ. Keep these
// stable — call sites (docsHelp('billing', …)) depend on them. Everything
// else derives its key from the path; a collision fails generation and tells
// you to add an alias here.
const CONSOLE_ALIASES = {
  account: '/workspace-and-billing/signing-in-and-sessions',
  billing: '/workspace-and-billing/billing-and-plans/overview',
  components: '/building-sites/besigner/reusable-components',
  content: '/building-sites/site-templates/overview',
  gettingStarted: '/getting-started/create-a-site',
  interactions: '/building-sites/besigner/interactions-and-custom-html',
  members: '/guides/member-accounts',
  pos: '/commerce-and-bookings/commerce/pos-and-reservations',
  // `screens`, `layouts` and `versionsAndPublishing` need no alias — they
  // auto-derive from their own page basenames (AGL-2486). The hub page that
  // kept the old `…/screens-and-layouts/overview` URL alive derives
  // `screensAndLayouts` from its parent directory.
  team: '/workspace-and-billing/teams-and-roles/overview',
  // The workspace's Import & export hub (AGL-3535); `importAndExport` stays the plugin guide's.
  transferHub: '/workspace-and-billing/import-and-export',
  workflows: '/marketing-and-automation/workflows-and-actions/overview',
}

// The besigner designer lib can't import console constants, so it gets its own
// generated subset. Keys are the besignerDocsUrl() page ids.
//
// EVERY key here must have a real call site (AGL-2130). This list held nine
// topics and the besigner referenced exactly one of them —
// `responsiveStyling` — so eight of the nine were a generated, type-checked
// promise of a help link that no surface in the product could follow. That is
// the `API_SCOPES` failure in another costume: a declaration nobody enforces
// reads as a feature, and the only symptom is its absence.
//
// So the rule is the one that file states: a topic lands here in the same
// change that ships the surface linking to it, never ahead of it.
// `apps/console/specs/besigner-docs-topics.spec.ts` fails when the two drift.
//
// Removed here, and each named with its destination in AGL-2167: besigner,
// dragDropHierarchy, textEditing, reusableComponents, interactions, bindings,
// screens, seo. Re-add one line at a time, beside its call site.
const BESIGNER_TOPICS = {
  besigner: '/building-sites/besigner/overview',
  bindings: '/building-sites/bindings/overview',
  dragDropHierarchy: '/building-sites/besigner/drag-drop-hierarchy',
  elementCatalog: '/building-sites/besigner/element-catalog',
  interactions: '/building-sites/besigner/interactions-and-custom-html',
  // The besigner's only screens/layouts link is the app bar's "Shared layout"
  // control, which is about LAYOUTS — so the topic is `layouts`, not the
  // combined page it used to point at (AGL-2486).
  layouts: '/building-sites/screens-and-layouts/layouts',
  // The Attributes panel's Repeat section links here (AGL-3111) — the two
  // scopes and the hundred-record ceiling are more than a field tooltip holds.
  repeat: '/building-sites/besigner/repeat',
  responsiveStyling: '/building-sites/besigner/responsive-styling',
  reusableComponents: '/building-sites/besigner/reusable-components',
  seo: '/building-sites/seo/overview',
  textEditing: '/building-sites/besigner/text-editing',
}

// The first-party plugin consoles — Products, POS, Bookings, Emails, Data,
// Contacts, Inbox, Logic, Marketing, Redirects, Workflows, Events, Marketplace
// — live in `libs/plugins/*`, which cannot import the console's constants
// either. Every one of their 55 headered cards shipped with no help affordance
// at all, and the console's own coverage guard could not see a single one of
// them because it walks `apps/console` (AGL-2213).
//
// Same rule as BESIGNER_TOPICS: a topic lands here in the same change that
// ships the surface linking to it, never ahead of it.
// `libs/aglyn/src/lib/app-utils/plugin-card-help.spec.ts` fails when the two
// drift in either direction.
const PLUGIN_TOPICS = {
  actionsBuilder: '/marketing-and-automation/workflows-and-actions/actions-builder',
  aglynAssist: '/getting-started/aglyn-assist',
  aiAutomations: '/ai/automations-with-ai',
  aiCrm: '/ai/crm-by-ai',
  // What Aglyn AI learned from a site's edits, on Setup → Business profile (AGL-3661).
  aiBusinessProfile: '/ai/business-profile',
  aiExperiments: '/ai/ab-tests-with-ai',
  // The AI feature guides behind the AI plugin's own dialogs, cards and
  // field hints (AGL-3660): each surface links its own section rather than
  // the overview.
  aiAllotments: '/ai/ai-allotments',
  aiAssistBuilds: '/ai/assist-builds',
  aiComponent: '/building-sites/components/generate-a-component-with-aglyn-ai',
  aiCreate: '/ai/create-with-ai',
  aiCredits: '/ai/ai-credits',
  aiEmail: '/marketing-and-automation/email-campaigns/generate-with-ai',
  aiForm: '/ai/generate-a-form',
  aiImages: '/ai/create-images',
  aiJobs: '/ai/ai-jobs-and-activity',
  aiLayout: '/building-sites/screens-and-layouts/layouts',
  aiPage: '/building-sites/screens-and-layouts/generate-a-page',
  aiSite: '/ai/generate-a-site',
  aiSiteLooks: '/ai/site-looks',
  aiStart: '/ai/start-with-ai',
  // "Bring my site" on Create site's start and its import job's page
  // (AGL-3976). Unlisted while `release_ai_site_import` is off; see
  // PLUGIN_UNLISTED_TOPICS.
  aiImport: '/ai/bring-my-site',
  aiTemplate: '/building-sites/site-templates/templates-library',
  // "Choose your starter"'s marketplace shelf (AGL-4049): what an empty
  // shelf links to, behind `release_site_starters` like the page's own
  // rolling-out note.
  siteStarters: '/building-sites/site-templates/site-starters',
  aiMarketing: '/ai/marketing-with-ai',
  // The Ad conversions card on a site's setup page (AGL-3694), whose guide
  // is unlisted until AD_CONVERSIONS_TOKEN_KEY is set. The Tracking tab's
  // TikTok and Pinterest fields are console core, so `adTracking` is a
  // console topic (derived from its path), not a plugin one.
  adConversions: '/marketing-and-automation/analytics/connect-conversions-api',
  aiInsights: '/marketing-and-automation/analytics/insights',
  aiLogic: '/ai/logic-with-ai',
  aiProducts: '/ai/products-with-ai',
  aiSeo: '/building-sites/seo/seo-by-ai',
  aiMonitoring: '/staff-console/ai-monitoring',
  aiThemes: '/ai/theme-assist',
  assistSignals: '/staff-console/assist-signals',
  billing: '/workspace-and-billing/billing-and-plans/overview',
  bindings: '/building-sites/bindings/overview',
  bookings: '/commerce-and-bookings/bookings/overview',
  buildAWorkflow: '/marketing-and-automation/workflows-and-actions/build-a-workflow',
  catalog: '/commerce-and-bookings/commerce/catalog',
  commerce: '/commerce-and-bookings/commerce/overview',
  // The Currencies card beside Store settings (AGL-4248).
  currencies: '/commerce-and-bookings/commerce/currencies',
  commerceEndToEnd: '/guides/commerce-end-to-end',
  // The Quotes cards on the Orders tab and the Checkout settings (AGL-4094).
  quotes: '/commerce-and-bookings/commerce/quotes-and-proofs',
  // The ShipStation card under the store's Settings (AGL-3613).
  shipStation: '/commerce-and-bookings/commerce/use-shipstation',
  // The Connected store apps card on a store's Integrations page.
  wooConnectApps: '/commerce-and-bookings/commerce/connect-tapstitch',
  // The ShippingEasy card under the store's Settings (AGL-3633).
  shippingEasy: '/commerce-and-bookings/commerce/use-shippingeasy',
  // The Local delivery card under the store's Settings (AGL-3707).
  pickupAndDelivery: '/commerce-and-bookings/commerce/pickup-and-local-delivery',
  companies: '/content-and-data/crm/companies',
  consoleTour: '/getting-started/console-tour',
  contactActivities: '/content-and-data/crm/activities',
  contacts: '/content-and-data/crm/overview',
  contactRecord: '/content-and-data/crm/contact-record',
  crmTasks: '/content-and-data/crm/tasks',
  crmReports: '/content-and-data/crm/reports',
  crmEmailTemplates: '/content-and-data/crm/email-templates',
  contactFields: '/content-and-data/crm/custom-fields',
  crmLeads: '/content-and-data/crm/leads',
  crmSettings: '/content-and-data/crm/settings',
  crmSharing: '/content-and-data/crm/sharing',
  crmViews: '/content-and-data/crm/views',
  datasets: '/content-and-data/datasets/overview',
  // The abuse/report triage topic: the marketplace's report queue moved into
  // the plugin with its staff page in AGL-3080 and links here.
  abuseReports: '/staff-console/abuse-reports',
  // The staff site and organization pages' plugin cards — Automations and
  // Email campaigns (AGL-3379, AGL-3380) — link to their staff-console
  // headings.
  staffConsole: '/staff-console/overview',
  deals: '/content-and-data/crm/deals',
  designedEmails: '/marketing-and-automation/email-campaigns/designed-emails',
  emailCampaigns: '/marketing-and-automation/email-campaigns/overview',
  // The Email platforms cards on a site's setup page (AGL-3639).
  emailPlatforms: '/marketing-and-automation/email-campaigns/email-platforms',
  // The Couriers card under the store's Settings, the order dialog's Courier
  // section and the Pickup & delivery queue's "Send a courier" (AGL-3695).
  // Unlisted until the console holds COURIERS_TOKEN_KEY; see
  // PLUGIN_UNLISTED_TOPICS.
  couriers: '/commerce-and-bookings/commerce/couriers',
  // The Fulfillment networks cards under the store's Settings and the order
  // dialog's section (AGL-3634). Unlisted until the deployment offers a
  // network; see PLUGIN_UNLISTED_TOPICS.
  fulfillmentNetworks: '/commerce-and-bookings/commerce/fulfillment-networks',
  // The Inventory and ERP card under the store's Settings and the order
  // dialog's section (AGL-3642). Unlisted until the deployment sets
  // INVENTORY_SYNC_TOKEN_KEY; see PLUGIN_UNLISTED_TOPICS.
  inventorySync: '/commerce-and-bookings/commerce/inventory-and-erp-sync',
  // The AfterShip, Route and Narvar cards under the store's Settings and the
  // order dialog's Tracking and protection section (AGL-3635). Unlisted until
  // the deployment offers a service; see PLUGIN_UNLISTED_TOPICS.
  postPurchase: '/commerce-and-bookings/commerce/tracking-and-protection',
  // The Marketplaces cards under the store's Settings and the order dialog's
  // section (AGL-3638). Unlisted until the deployment offers a marketplace;
  // see PLUGIN_UNLISTED_TOPICS.
  marketplaces: '/commerce-and-bookings/commerce/marketplaces',
  // The Delivery apps cards under the store's Settings and the register's
  // delivery orders (AGL-3644). Unlisted until the deployment offers a
  // service; see PLUGIN_UNLISTED_TOPICS.
  deliveryApps: '/commerce-and-bookings/commerce/delivery-apps',
  // The Rewards cards under the store's Promotions and the order dialog's
  // Rewards section (AGL-3640).
  loyalty: '/commerce-and-bookings/commerce/rewards-and-referrals',
  // The Rewards account card above the program, for a merchant's own Smile.io
  // or Yotpo Loyalty account (AGL-3677). Unlisted until the deployment sets
  // LOYALTY_CONNECTORS_TOKEN_KEY; see PLUGIN_UNLISTED_TOPICS.
  loyaltyConnectors: '/commerce-and-bookings/commerce/connect-smile-io-or-yotpo',
  events: '/content-and-data/events/overview',
  eventsCalendar: '/content-and-data/events/calendar',
  forms: '/content-and-data/forms/overview',
  funnels: '/marketing-and-automation/analytics/funnels',
  installYourFirstPlugin: '/guides/install-your-first-plugin',
  inviteTeammates: '/workspace-and-billing/teams-and-roles/invite-teammates',
  marketingOverlays: '/marketing-and-automation/marketing-overlays/overview',
  membersOnly: '/workspace-and-billing/teams-and-roles/members-only',
  // Fulfillment, returns, invoices and order webhooks (AGL-3611): the
  // Returns section, the Returns settings card and the Order webhooks card.
  ordersAndReturns: '/commerce-and-bookings/commerce/orders-and-returns',
  // The Customer notifications card under the store's Settings (AGL-3707).
  orderNotifications: '/commerce-and-bookings/commerce/order-notifications',
  // The organization's automations, on the org Automation hub and the site
  // Actions section's panel (AGL-3302).
  orgAutomations: '/marketing-and-automation/workflows-and-actions/org-automations',
  // Sequences: mailboxes, compliance settings, sequences and enrollments
  // (AGL-2978, AGL-2980).
  plugins: '/developers/plugins/overview',
  pos: '/commerce-and-bookings/commerce/pos-and-reservations',
  // The Accounting page's connection and activity cards (AGL-3614), listed
  // since `release_accounting` turned on for every workspace (2026-11-16).
  connectQuickbooksOnline: '/commerce-and-bookings/commerce/connect-quickbooks-online',
  connectXero: '/commerce-and-bookings/commerce/connect-xero',
  // A Codat connection's Accounting cards (AGL-3776). Unlisted: no Codat key
  // is set on aglyn.com, so the option is not offered; see PLUGIN_UNLISTED_TOPICS.
  connectOtherAccounting: '/commerce-and-bookings/commerce/connect-other-accounting-software',
  // The shipping settings card under the store's Settings (AGL-3612).
  shipping: '/commerce-and-bookings/commerce/shipping',
  // The Shipping labels and Carrier accounts cards on Shipping & delivery,
  // and the Shipping labels card on Billing → Usage (AGL-3808). Listed with a
  // Rolling out note: the cards draw nothing until a carrier platform exists.
  shippingLabels: '/commerce-and-bookings/commerce/shipping-labels-and-live-rates',
  // The Your shipping accounts card on Shipping & delivery (AGL-3808).
  ownShippingAccounts: '/commerce-and-bookings/commerce/ship-with-your-own-easyship-sendcloud-or-shipperhq',
  // The Discounts and Coupons cards under Promotions (AGL-3714).
  discountsAndCoupons: '/commerce-and-bookings/commerce/discounts-and-coupons',
  // The Dropship suppliers card under the store's Settings (AGL-3714).
  dropshipSuppliers: '/commerce-and-bookings/commerce/dropship-suppliers',
  // The Trustpilot and Yotpo Reviews cards under the store's Settings and
  // the order dialog's Review invitations section (AGL-3699).
  reviewPlatforms: '/commerce-and-bookings/commerce/review-platforms',
  // The Help desks card on a site's Setup → Integrations (AGL-3824). Listed
  // with a Rolling out note: the card draws nothing until the console holds
  // HELP_DESKS_TOKEN_KEY.
  helpDesks: '/commerce-and-bookings/commerce/help-desks',
  // The Tax service card under the store's Settings (AGL-3631).
  taxServices: '/commerce-and-bookings/commerce/tax-services',
  // The Print on demand card under the store's Settings, and its product and
  // order widgets (AGL-3641). Unlisted while rolling out; see
  // PLUGIN_UNLISTED_TOPICS.
  printOnDemand: '/commerce-and-bookings/commerce/print-on-demand',
  // Shifts, staff PINs and register returns (AGL-3609).
  posOperations: '/commerce-and-bookings/commerce/pos-operations',
  posHardware: '/commerce-and-bookings/commerce/pos-hardware',
  publishAPlugin: '/developers/plugins/publish-a-plugin',
  /*
   * The marketplace's REVIEW QUEUE moved into the plugin with its staff page
   * (AGL-3080). A reviewer links at the two reference pages a submission is
   * checked against.
   *
   * `staffConsole` is deliberately NOT here: the queue's page-level help
   * names it, but through `PageHeaderHelp`, which carries a plain string the
   * CONSOLE resolves against its own full registry. Only a
   * `pluginDocsHelp('x')` call site needs a row in this subset, which is
   * what `plugin-card-help.spec.ts` holds it to.
   */
  manifestAndEnvs: '/developers/plugins/reference/manifest-and-envs',
  sandboxSecurity: '/developers/plugins/reference/sandbox-security',
  publisherHandbook: '/developers/plugins/publishing/publisher-handbook',
  redirects: '/building-sites/redirects/overview',
  salesChannels: '/commerce-and-bookings/commerce/sales-channels',
  sequences: '/content-and-data/crm/sequences',
  webhooks: '/marketing-and-automation/workflows-and-actions/webhooks',
  // The Live chat card on a site's setup page (AGL-3698).
  liveChat: '/building-sites/live-chat',
  // The AI chat card on a site's setup page (AGL-4250).
  aiSiteChat: '/ai/site-chat',
  // The domains plugin's Get a domain card on the Custom Domain page
  // (AGL-3962).
  // The Verify with ChatGPT card on a site's Setup → SEO page, which the
  // domains plugin contributes beside the search engine verification card.
  chatgptVerification: '/building-sites/seo/overview',
  buyADomain: '/building-sites/custom-domains/buy-a-domain',
  // The workspace's Domains page (AGL-4040).
  manageDomains: '/building-sites/custom-domains/manage-domains',
  // The Zapier card on a site's setup page (AGL-3643). Unlisted until the
  // deployment sets ZAPIER_APP_URL; see PLUGIN_UNLISTED_TOPICS.
  zapier: '/marketing-and-automation/workflows-and-actions/zapier',
  // The waivers plugin's Waivers page: its waivers, its signatures and the
  // waiver editor (AGL-4042).
  waivers: '/commerce-and-bookings/commerce/waivers',
  // The phone plugin's Phone page (AGL-4251).
  phone: '/content-and-data/crm/phone',
}

// The PLUGIN_TOPICS keys allowed to name an `unlisted: true` page. Such a page
// documents a feature its release flag still hides, so it stays out of the
// console registry, the besigner subset and every listing. A plugin card may
// still link it when the card itself renders only behind that same flag: the
// reader who can see the card is the reader the page was written for.
const PLUGIN_UNLISTED_TOPICS = new Set([
  // The Ad conversions card draws nothing until the console holds
  // AD_CONVERSIONS_TOKEN_KEY, the gate the guide waits on (AGL-3694).
  'adConversions',
  // A Codat connection's cards draw nothing until the console holds
  // CODAT_API_KEY, the gate the guide waits on (AGL-3776).
  'connectOtherAccounting',
  // The Couriers card, the order's Courier section and the queue's "Send a
  // courier" draw nothing until the console holds COURIERS_TOKEN_KEY, the gate
  // the guide waits on (AGL-3695).
  'couriers',
  // The Fulfillment networks cards draw nothing until the console holds
  // FULFILLMENT_NETWORKS_TOKEN_KEY and a network's app, the gate the guide
  // waits on (AGL-3634).
  'fulfillmentNetworks',
  // The Inventory and ERP card draws nothing until the console holds
  // INVENTORY_SYNC_TOKEN_KEY, the gate the guide waits on (AGL-3642).
  'inventorySync',
  // The Tracking and protection cards draw nothing until the console holds
  // POST_PURCHASE_VENDORS and POST_PURCHASE_TOKEN_KEY, the gate the guide
  // waits on (AGL-3635).
  'postPurchase',
  // The Marketplaces cards draw nothing until the console holds
  // MARKETPLACES_TOKEN_KEY and a marketplace's app, the gate the guide waits
  // on (AGL-3638).
  'marketplaces',
  // The Print on demand card draws nothing until the deployment holds
  // PRINT_ON_DEMAND_TOKEN_KEY, the same gate the guide waits on (AGL-3641).
  'printOnDemand',
  // The Delivery apps cards and the register's queue draw nothing until the
  // console holds a service's partner credentials, the gate the guide waits
  // on (AGL-3644).
  'deliveryApps',
  // The Zapier card draws nothing until the console holds ZAPIER_APP_URL, the
  // published app's link, which the guide waits on too (AGL-3643).
  'zapier',
  // The Rewards account card draws nothing until the console holds
  // LOYALTY_CONNECTORS_TOKEN_KEY, the gate the guide waits on (AGL-3677).
  'loyaltyConnectors',
  // "Bring my site" draws nothing until `release_ai_site_import` is on for
  // the workspace, the flag the guide waits on (AGL-3976).
  'aiImport',
])

// ── Docs parsing ──────────────────────────────────────────────────────────

/** Docusaurus/github-slugger heading slug: lowercase, drop punctuation, then
 * every run-preserving space → hyphen (so "A & B" → "a--b"). */
function slugify(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/ /g, '-')
}

function stripQuotes(value) {
  return value?.replace(/^["']|["']$/g, '')
}

/** Read one markdown file → { title, excerpt, anchors[] } or null. */
/** An HTML comment: Docusaurus renders nothing of it. */
const HTML_COMMENT = /<!--[\s\S]*?-->/g

function readDocPage(absPath) {
  const source = readFileSync(absPath, 'utf8')
  const fm = source.match(/^---\n([\s\S]*?)\n---/)
  if (!fm) return null
  // An `unlisted` page is kept out of every listing until the feature it
  // describes is available (AGL-3614). It is read all the same so that a
  // PLUGIN_TOPICS entry can name it: see `unlistedOk` in emitPlugins.
  const unlisted = /^unlisted:\s*true\s*$/m.test(fm[1])
  const title = stripQuotes(fm[1].match(/^title:\s*(.+)$/m)?.[1])
  const excerpt = stripQuotes(fm[1].match(/^description:\s*(.+)$/m)?.[1])
  if (!title || !excerpt) return null

  const anchors = []
  const sections = new Map()
  const seen = new Set()
  // A heading inside an HTML comment is not published: a section held back
  // until its feature is configured (AGL-3696) must not become a help link.
  const body = source.slice(fm[0].length).replace(HTML_COMMENT, '')
  for (const match of body.matchAll(/^#{2,4}\s+(.+?)\s*$/gm)) {
    const explicit = match[1].match(/\{#([^}]+)\}\s*$/)
    const slug = explicit
      ? explicit[1]
      : slugify(match[1].replace(/\{#[^}]+\}\s*$/, ''))
    if (slug && !seen.has(slug)) {
      seen.add(slug)
      anchors.push(`#${slug}`)
      const section = readSection(body, match)
      if (section) sections.set(`#${slug}`, section)
    }
  }
  return { title, excerpt, anchors, sections, unlisted }
}

/**
 * Markdown → the plain text a tooltip prints: link text without its target,
 * no emphasis markers, no backticks, no inline HTML, one line.
 */
function plainText(markdown) {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__/g, '')
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s.,;:!?)]|$)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    // Tags and comments only: a `<` or `<=` quoted in inline code is text.
    .replace(/<!--[\s\S]*?-->|<\/?[A-Za-z][^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The opening sentence of a passage, capped at a tooltip's two lines. */
function firstSentence(text) {
  let sentence = text.match(/^(.{40,}?[.!?])(?=\s|$)/)?.[1] ?? text
  // "Sign in to the console." is a step, not an explanation — a short
  // opener brings the sentence after it.
  if (sentence.length < 60 && sentence.length < text.length) {
    sentence = text.match(/^(.{40,}?[.!?]\s+.+?[.!?])(?=\s|$)/)?.[1] ?? sentence
  }
  // A section that opens on a `value` in backticks starts lowercase.
  sentence = sentence.charAt(0).toUpperCase() + sentence.slice(1)
  const capped =
    sentence.length > 220
      ? `${sentence.slice(0, 217).replace(/\s+\S*$/, '')}…`
      : sentence
  // "…what visitors see and what is submitted:" introduces a list the
  // tooltip does not carry, so the colon would point at nothing.
  return capped.replace(/:$/, '.')
}

/**
 * A heading's tooltip: the heading itself and the opening sentence of the
 * prose under it (AGL-3707). An `anchor` used to change only where "Open
 * documentation" landed — the tooltip still printed the PAGE's title and
 * description, so twenty cards linking twenty sections of one page all
 * showed the same blurb. Null when the heading opens straight into a
 * sub-heading, a table or a code block: the page's own text stands in.
 */
function readSection(source, match) {
  const title = plainText(match[1].replace(/\{#[^}]+\}\s*$/, ''))
  const start = match.index + match[0].length
  const next = source.slice(start).search(/^#{1,4}\s/m)
  const body = (next === -1 ? source.slice(start) : source.slice(start, start + next))
    .replace(/```[\s\S]*?```/g, '')
  const blocks = body
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part && !/^(!\[|:::|<|\||import |export )/.test(part))
  if (!title || !blocks.length) return null
  // A list's first item, not the list run together.
  const firstItem = (block) =>
    plainText(
      block
        .split(/\n(?=\s*(?:[-*]|\d+\.)\s)/)[0]
        .replace(/^\s*(?:[-*]|\d+\.)\s+/, ''),
    )
  let lead = firstItem(blocks[0])
  // "Opening a deal shows:" says nothing until the list it opens — so a lead
  // that ends on its colon carries the list's first item with it.
  // A one-line opener ("Sign in to the console.") borrows the next block too.
  if ((lead.endsWith(':') || lead.length < 60) && lead.length < 120 && blocks[1]) {
    lead = `${lead} ${firstItem(blocks[1])}`
  }
  const excerpt = firstSentence(lead)
  return excerpt ? { title, excerpt } : null
}

/** Walk apps/docs/docs → Map<urlPath, {title, excerpt, anchors}>. */
function collectDocs() {
  const pages = new Map()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.name.endsWith('.md') && !entry.name.startsWith('_')) {
        const rel = full.slice(DOCS_ROOT.length + 1).replace(/\.md$/, '')
        if (EXCLUDE.some((re) => re.test(rel))) continue
        const page = readDocPage(full)
        if (page) pages.set(`/${rel}`, page)
      }
    }
  }
  walk(DOCS_ROOT)
  return pages
}

/** The listed pages: every registry but the plugin subset reads only these. */
function listedDocs(pages) {
  return new Map([...pages].filter(([, page]) => !page.unlisted))
}

// ── Linked sections ─────────────────────────────────────────────────────────

// Where help call sites live. Read as files rather than through git so the
// pre-commit check can run this generator in a scratch tree built from the
// index (check-staged-docs-registries.mjs).
const SOURCE_ROOTS = ['apps/console', 'libs']
const SOURCE_SKIP = new Set(['node_modules', '.next', 'dist', 'out', 'coverage'])
// Only a file that spells an anchor literal can link a section. The
// pre-commit check copies the indexed files matching the same pattern into
// its scratch tree — keep the two in step.
const ANCHOR_LITERAL = /['"`]#[a-z0-9]/
// How far past a topic key an anchor literal may sit and still be that
// topic's: a call's override object, with a title and an excerpt before it.
const LINK_REACH = 600

/**
 * The section tooltips worth carrying: every `(topic, '#anchor')` pair that a
 * console or plugin source file names together (AGL-3707).
 *
 * All 2,400 headings' prose would be ~260 KB, and the plugin subset is
 * imported synchronously by every plugin console — so only the sections
 * something links to are emitted. The match is a file-level pair rather than
 * a parse of each call shape (`docsHelp`, `pluginDocsHelp`, `help={{…}}`,
 * `DocsHelpTip`, the notification-section table…): it can only over-include,
 * which costs a few bytes, and a pair it misses still shows the page's text.
 */
function linkedSections(topicPaths, pages) {
  const linked = new Map()
  const visit = (file) => {
    const source = readFileSync(file, 'utf8')
    if (!ANCHOR_LITERAL.test(source)) return
    const anchors = [
      ...source.matchAll(/['"`](#[a-z0-9][a-z0-9-]*)['"`]/g),
    ].map((m) => ({ anchor: m[1], at: m.index }))
    for (const [key, path] of topicPaths) {
      const page = pages.get(path)
      for (const named of source.matchAll(new RegExp(`['"\`]${key}['"\`]`, 'g'))) {
        // An anchor belongs to the topic named just before it — the shape of
        // every call: `docsHelp('topic', { anchor: '#x' })`.
        for (const { anchor, at } of anchors) {
          if (at < named.index || at - named.index > LINK_REACH) continue
          if (!page?.sections.has(anchor)) continue
          if (!linked.has(key)) linked.set(key, new Set())
          linked.get(key).add(anchor)
        }
      }
    }
  }
  const walk = (dir) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (SOURCE_SKIP.has(entry.name)) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (
        /\.tsx?$/.test(entry.name) &&
        !/\.(spec|test)\.tsx?$/.test(entry.name) &&
        !entry.name.endsWith('.generated.ts')
      ) {
        visit(full)
      }
    }
  }
  for (const root of SOURCE_ROOTS) walk(join(ROOT, root))
  return linked
}

/** `{ topic: { '#anchor': render(section) } }`, keys sorted for stable diffs. */
function emitSectionMap(linked, topicPaths, pages, render) {
  return [...linked.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((key) => {
      const page = pages.get(topicPaths.get(key))
      const rows = [...linked.get(key)]
        .sort((a, b) => a.localeCompare(b))
        .map((anchor) => `    ${tsString(anchor)}: ${render(page.sections.get(anchor))},`)
      return `  ${key}: {\n${rows.join('\n')}\n  },`
    })
    .join('\n')
}

// ── Key derivation ──────────────────────────────────────────────────────────

const toCamel = (segment) =>
  segment.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())

/** Auto key: camelCase parent dir for an `overview` page, else basename. */
function autoKey(urlPath) {
  const parts = urlPath.replace(/^\//, '').split('/')
  const base = parts[parts.length - 1]
  const parent = parts[parts.length - 2]
  return toCamel(base === 'overview' && parent ? parent : base)
}

/** Assign a stable key to every doc path (aliases win; collisions throw). */
function assignKeys(pages) {
  const pathToKey = new Map()
  const keyToPath = new Map()

  for (const [key, path] of Object.entries(CONSOLE_ALIASES)) {
    if (!pages.has(path)) {
      throw new Error(
        `CONSOLE_ALIASES.${key} points at ${path}, which no longer exists under apps/docs/docs. Update the alias in tools/scripts/generate-docs-help.mjs.`,
      )
    }
    pathToKey.set(path, key)
    keyToPath.set(key, path)
  }

  for (const path of pages.keys()) {
    if (pathToKey.has(path)) continue
    const key = autoKey(path)
    const clash = keyToPath.get(key)
    if (clash) {
      throw new Error(
        `Docs help key collision: '${key}' derives from both ${clash} and ${path}. Add a CONSOLE_ALIASES entry to disambiguate in tools/scripts/generate-docs-help.mjs.`,
      )
    }
    pathToKey.set(path, key)
    keyToPath.set(key, path)
  }
  return pathToKey
}

// ── Emit ────────────────────────────────────────────────────────────────────

const LICENSE = `/**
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
 */`

const GENERATED_NOTE = `// GENERATED FILE — do not edit. Regenerate with:
//   node tools/scripts/generate-docs-help.mjs
// Source of truth: apps/docs/docs frontmatter + headings (AGL-602).`

/** TS string literal, single-quoted with escaping, matching repo style. */
function tsString(value) {
  const escaped = value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  return `'${escaped}'`
}

function emitConsole(pages, pathToKey, linked) {
  const entries = [...pages.entries()]
    .map(([path, page]) => [pathToKey.get(path), path, page])
    .sort((a, b) => a[0].localeCompare(b[0]))

  const topics = entries
    .map(
      ([key, path, page]) =>
        `  ${key}: {\n    path: ${tsString(path)},\n    title: ${tsString(page.title)},\n  },`,
    )
    .join('\n')

  const anchors = entries
    .filter(([, , page]) => page.anchors.length > 0)
    .map(
      ([key, , page]) =>
        `  ${key}: [${page.anchors.map(tsString).join(', ')}],`,
    )
    .join('\n')

  const keyToPath = new Map(entries.map(([key, path]) => [key, path]))
  const sectionTitles = emitSectionMap(linked, keyToPath, pages, (section) =>
    tsString(section.title),
  )

  return `${LICENSE}
${GENERATED_NOTE}

export interface DocsHelpTopic {
  /** Docs-site path, e.g. \`/content-and-data/media/overview\`. */
  path: string
  /** Docs page title. */
  title: string
}

// A topic's tooltip prose lives in \`docs-help-excerpts.generated.ts\` — the
// path and title are wanted the moment a help button renders, the excerpt only
// once a tooltip opens.
export const DOCS_HELP_TOPICS = {
${topics}
} as const satisfies Record<string, DocsHelpTopic>

export type DocsHelpTopicKey = keyof typeof DOCS_HELP_TOPICS

// Heading anchors present on each topic's docs page. Only topics with H2–H4
// headings appear; a topic absent here has no linkable anchors.
export const DOCS_HELP_ANCHORS = {
${anchors}
} as const satisfies Partial<
  Record<DocsHelpTopicKey, readonly \`#\${string}\`[]>
>

// The heading each linked anchor opens on — the tooltip's title when a call
// names an anchor and no title of its own (AGL-3707). Synchronous, like the
// page titles, because it is the help button's accessible name. Only the
// anchors something links to; see linkedSections() in the generator.
export const DOCS_HELP_SECTION_TITLES: {
  readonly [K in DocsHelpTopicKey]?: { readonly [anchor: \`#\${string}\`]: string }
} = {
${sectionTitles}
}

type AnchorMap = typeof DOCS_HELP_ANCHORS

/** Valid heading anchors for a topic (\`never\` when the page has none). */
export type DocsHelpAnchor<K extends DocsHelpTopicKey> =
  K extends keyof AnchorMap ? AnchorMap[K][number] : never
`
}

function emitConsoleExcerpts(pages, pathToKey, linked) {
  const entries = [...pages.entries()]
    .map(([path, page]) => [pathToKey.get(path), page])
    .sort((a, b) => a[0].localeCompare(b[0]))

  const excerpts = entries
    .map(([key, page]) => `  ${key}: ${tsString(page.excerpt)},`)
    .join('\n')

  const keyToPath = new Map(
    [...pages.keys()].map((path) => [pathToKey.get(path), path]),
  )
  const sectionExcerpts = emitSectionMap(linked, keyToPath, pages, (section) =>
    tsString(section.excerpt),
  )

  return `${LICENSE}
${GENERATED_NOTE}

import type { DocsHelpTopicKey } from './docs-help.generated'

/**
 * The tooltip prose for every help topic — each docs page's frontmatter
 * description, verbatim.
 *
 * Apart from the registry beside it because of when it is read: a help
 * button's \`path\` is its own \`href\` and its \`title\` its accessible name,
 * both wanted the moment the button renders, while the excerpt is wanted only
 * once someone opens the tooltip. Kept together they were ~20 KB of prose
 * parsed by every console page for a hover most visits never make;
 * \`DocsHelpExcerpt\` fetches this module when a tooltip mounts.
 *
 * A missing key is a compile error, so no topic can lose its excerpt quietly.
 */
export const DOCS_HELP_EXCERPTS = {
${excerpts}
} as const satisfies Record<DocsHelpTopicKey, string>

/**
 * The opening sentence under each linked heading — the tooltip's prose when a
 * call names an anchor and no excerpt of its own (AGL-3707). Without it every
 * anchor on a page printed that page's description, so one blurb stood in for
 * twenty different cards.
 */
export const DOCS_HELP_SECTION_EXCERPTS: {
  readonly [K in DocsHelpTopicKey]?: { readonly [anchor: \`#\${string}\`]: string }
} = {
${sectionExcerpts}
}
`
}

function emitBesigner(pages) {
  const entries = Object.entries(BESIGNER_TOPICS).sort((a, b) =>
    a[0].localeCompare(b[0]),
  )
  for (const [key, path] of entries) {
    if (!pages.has(path)) {
      throw new Error(
        `BESIGNER_TOPICS.${key} points at ${path}, which no longer exists under apps/docs/docs. Update tools/scripts/generate-docs-help.mjs.`,
      )
    }
  }

  const map = entries
    .map(([key, path]) => `  ${key}: ${tsString(path)},`)
    .join('\n')

  const anchors = entries
    .filter(([, path]) => pages.get(path).anchors.length > 0)
    .map(
      ([key, path]) =>
        `  ${key}: [${pages.get(path).anchors.map(tsString).join(', ')}],`,
    )
    .join('\n')

  return `${LICENSE}
${GENERATED_NOTE}

// The besigner designer lib can't import the console constants, so it carries
// its own generated subset of the docs help registry.

export const BESIGNER_DOCS = {
${map}
} as const satisfies Record<string, string>

export type BesignerDocsKey = keyof typeof BESIGNER_DOCS

export const BESIGNER_DOCS_ANCHORS = {
${anchors}
} as const satisfies Partial<Record<BesignerDocsKey, readonly \`#\${string}\`[]>>

type BesignerAnchorMap = typeof BESIGNER_DOCS_ANCHORS

/** Valid heading anchors for a besigner docs page (\`never\` when none). */
export type BesignerDocsAnchor<K extends BesignerDocsKey> =
  K extends keyof BesignerAnchorMap ? BesignerAnchorMap[K][number] : never
`
}

function emitPlugins(pages, linked) {
  const entries = Object.entries(PLUGIN_TOPICS).sort((a, b) =>
    a[0].localeCompare(b[0]),
  )
  for (const [key, path] of entries) {
    if (!pages.has(path)) {
      throw new Error(
        `PLUGIN_TOPICS.${key} points at ${path}, which no longer exists under apps/docs/docs. Update tools/scripts/generate-docs-help.mjs.`,
      )
    }
    if (pages.get(path).unlisted && !PLUGIN_UNLISTED_TOPICS.has(key)) {
      throw new Error(
        `PLUGIN_TOPICS.${key} points at ${path}, which is \`unlisted: true\`. Only a topic in PLUGIN_UNLISTED_TOPICS may, and only when every surface linking it is behind the same release flag as the page.`,
      )
    }
  }

  const topics = entries
    .map(([key, path]) => {
      const page = pages.get(path)
      return `  ${key}: {\n    path: ${tsString(path)},\n    title: ${tsString(page.title)},\n    excerpt: ${tsString(page.excerpt)},\n  },`
    })
    .join('\n')

  const anchors = entries
    .filter(([, path]) => pages.get(path).anchors.length > 0)
    .map(
      ([key, path]) =>
        `  ${key}: [${pages.get(path).anchors.map(tsString).join(', ')}],`,
    )
    .join('\n')

  const sectionTitles = emitSectionMap(linked, new Map(entries), pages, (section) =>
    tsString(section.title),
  )

  return `${LICENSE}
${GENERATED_NOTE}

// The first-party plugin consoles live in \`libs/plugins/*\` and cannot import
// the console's constants, so they carry their own generated subset of the
// docs help registry — the topics their cards actually link to, and no others.

export interface PluginDocsTopic {
  /** Docs-site path, e.g. \`/commerce-and-bookings/commerce/overview\`. */
  path: string
  /** Docs page title. */
  title: string
  /** Verbatim docs frontmatter description — the tooltip excerpt. */
  excerpt: string
}

export const PLUGIN_DOCS = {
${topics}
} as const satisfies Record<string, PluginDocsTopic>

export type PluginDocsKey = keyof typeof PLUGIN_DOCS

export const PLUGIN_DOCS_ANCHORS = {
${anchors}
} as const satisfies Partial<Record<PluginDocsKey, readonly \`#\${string}\`[]>>

/**
 * The heading each linked anchor opens on — the tooltip's title when a call
 * names an anchor and no title of its own (AGL-3707). Synchronous because it
 * is the help button's accessible name; the section's prose is in
 * \`docs-help-sections.generated.ts\`, fetched when a tooltip opens.
 */
export const PLUGIN_DOCS_SECTION_TITLES: {
  readonly [K in PluginDocsKey]?: { readonly [anchor: \`#\${string}\`]: string }
} = {
${sectionTitles}
}

type PluginAnchorMap = typeof PLUGIN_DOCS_ANCHORS

/** Valid heading anchors for a plugin docs page (\`never\` when none). */
export type PluginDocsAnchor<K extends PluginDocsKey> =
  K extends keyof PluginAnchorMap ? PluginAnchorMap[K][number] : never
`
}

function emitPluginSectionExcerpts(pages, linked) {
  const excerpts = emitSectionMap(
    linked,
    new Map(Object.entries(PLUGIN_TOPICS)),
    pages,
    (section) => tsString(section.excerpt),
  )
  return `${LICENSE}
${GENERATED_NOTE}

import type { PluginDocsKey } from './docs-help.generated'

/**
 * The opening sentence under each heading a plugin card links — that card's
 * tooltip prose (AGL-3707).
 *
 * A module of its own because the plugin help subset is imported by every
 * plugin console up front, and four hundred sections of prose are ~30 KB
 * gzipped that no page needs until someone opens a tooltip.
 * \`PluginDocsSectionExcerpt\` fetches this module when one does.
 */
export const PLUGIN_DOCS_SECTION_EXCERPTS: {
  readonly [K in PluginDocsKey]?: { readonly [anchor: \`#\${string}\`]: string }
} = {
${excerpts}
}
`
}

// ── Main ──────────────────────────────────────────────────────────────────

const allPages = collectDocs()
const pages = listedDocs(allPages)
const pathToKey = assignKeys(pages)
const consoleLinked = linkedSections(
  new Map([...pages.keys()].map((path) => [pathToKey.get(path), path])),
  pages,
)
const pluginLinked = linkedSections(new Map(Object.entries(PLUGIN_TOPICS)), allPages)
const outputs = [
  [CONSOLE_OUT, emitConsole(pages, pathToKey, consoleLinked)],
  [CONSOLE_EXCERPTS_OUT, emitConsoleExcerpts(pages, pathToKey, consoleLinked)],
  [BESIGNER_OUT, emitBesigner(pages)],
  [PLUGIN_OUT, emitPlugins(allPages, pluginLinked)],
  [PLUGIN_SECTIONS_OUT, emitPluginSectionExcerpts(allPages, pluginLinked)],
]

const check = process.argv.includes('--check')
let stale = false
for (const [file, content] of outputs) {
  const current = (() => {
    try {
      return readFileSync(file, 'utf8')
    } catch {
      return null
    }
  })()
  if (current === content) continue
  stale = true
  if (check) {
    console.error(`STALE  ${file.slice(ROOT.length + 1)}`)
  } else {
    writeFileSync(file, content)
    console.log(`wrote  ${file.slice(ROOT.length + 1)}`)
  }
}

if (check && stale) {
  console.error(
    '\nThe docs help registry is out of date with apps/docs.\n' +
      'Run: node tools/scripts/generate-docs-help.mjs',
  )
  process.exit(1)
}
if (!stale) console.log(`docs help registry up to date (${pages.size} topics)`)
