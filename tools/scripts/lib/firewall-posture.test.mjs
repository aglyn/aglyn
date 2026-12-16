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

// Guard the guard. check-firewall-posture.mjs is trusted to notice when bot
// protection stops protecting, and a checker that reports "posture fine"
// because it asserted nothing is indistinguishable from a healthy firewall —
// which is exactly how a PUT that returns 200 while deleting managed rules got
// through in the first place.
//
// Every case below starts from a config that is KNOWN GOOD (it mirrors the
// live aglyn-tenant document, minus the secret) and damages exactly one thing,
// then asserts the SPECIFIC finding rather than merely `ok === false`. A test
// that only checks `ok` passes just as happily when the detector has collapsed
// into "return false".
//
// Nothing here touches the network or the real Vercel config.
//
//   npm run test:firewall-posture

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  EXPECTED_POSTURE,
  evaluatePosture,
  evaluateProject,
  evaluateRule,
  fetchFirewallConfig,
  formatReport,
  validatePostureTable,
} from './firewall-posture.mjs'

const here = dirname(fileURLToPath(import.meta.url))

const tenantExpected = EXPECTED_POSTURE.find((e) => e.project === 'aglyn-tenant')
const consoleExpected = EXPECTED_POSTURE.find((e) => e.project === 'aglyn-console')
const pluginsExpected = EXPECTED_POSTURE.find((e) => e.project === 'aglyn-plugins')

const bypass = (action = 'bypass') => ({
  mitigate: { redirect: null, action, rateLimit: null, actionDuration: null },
})

/**
 * Read off the declaration rather than transcribed, for the same reason the
 * table names `PROBE_HEADER_CONDITION` once: a sixteen-alternative regex
 * copied by hand into a fixture drifts silently, and the resulting red reads
 * as a checker bug rather than a typo. The cases that matter for this
 * condition are the damage tests below, which mutate it away from whatever it
 * is; none of them depend on the literal.
 */
const CRAWLER_UA_PATTERN = EXPECTED_POSTURE.find(
  (e) => e.project === 'aglyn-tenant',
).bypassRules.find((r) => r.name === 'Social preview crawler bypass').conditions[0].value

/**
 * The AI agent allowlist, read off the declaration for the same reason and
 * with more force behind it: the pattern names two dozen agents, and it gained
 * `aglyn-cli` in the commit after the one that introduced it, so a literal
 * transcribed here would already be a commit behind.
 */
const AI_AGENT_UA_PATTERN = EXPECTED_POSTURE.find(
  (e) => e.project === 'aglyn-tenant',
).bypassRules.find((r) => r.name === 'AI agent bypass').conditions[0].value

/** The technology detector allowlist (AGL-2096), read off the declaration. */
const TECH_DETECTOR_UA_PATTERN = EXPECTED_POSTURE.find(
  (e) => e.project === 'aglyn-tenant',
).bypassRules.find((r) => r.name === 'Technology detector bypass').conditions[0].value

/**
 * The media CDN's edge rate limit as the API returns it (AGL-2812), built off
 * the declaration so the window, limit and key are never transcribed. Both
 * mounts carry it, and in both it sits DIRECTLY AHEAD of the asset bypass —
 * behind it, it would count nothing.
 */
const MEDIA_RATE_LIMIT = tenantExpected.rateLimitRules[0]
const mediaRateLimitRule = (id) => ({
  name: MEDIA_RATE_LIMIT.name,
  id,
  active: true,
  valid: true,
  action: {
    mitigate: {
      redirect: null,
      action: 'rate_limit',
      rateLimit: {
        ...MEDIA_RATE_LIMIT.rateLimit,
        keys: [...MEDIA_RATE_LIMIT.rateLimit.keys],
        action: MEDIA_RATE_LIMIT.exceeded,
      },
      actionDuration: null,
    },
  },
  conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '/api/media/cdn' }] }],
})

/**
 * The site import rule's secret as a fixture holds it: as long as a real one,
 * never shaped like one (the last test in this file refuses 64 hex digits).
 */
const SITE_IMPORT_STUB_SECRET = 'not-the-real-site-import-secret-value-here'

/** The live-good aglyn-tenant config, with the probe secret stubbed. */
function healthyTenantConfig() {
  return {
    firewallEnabled: true,
    version: 4,
    managedRules: { bot_protection: { active: true, action: 'challenge' } },
    ips: [],
    rules: [
      {
        name: 'CI and uptime probe bypass',
        id: 'rule_ci_and_uptime_probe_bypass_9U7qre',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          { conditions: [{ op: 'eq', type: 'header', key: 'x-aglyn-probe', value: 'not-the-real-token' }] },
        ],
      },
      {
        name: 'Plugin job runner bypass',
        id: 'rule_plugin_job_runner_bypass_LnyY2A',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          {
            conditions: [
              { type: 'path', op: 'eq', value: '/api/plugins/run-jobs' },
              { op: 'ex', type: 'header', key: 'x-plugin-jobs-secret', value: '' },
            ],
          },
        ],
      },
      {
        name: 'Health endpoint bypass',
        id: 'rule_health_endpoint_bypass_X48B7Y',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '/api/health' }] }],
      },
      {
        name: 'Email link bypass',
        id: 'rule_email_link_bypass_Kp2Vd1',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          '/api/email/unsubscribe',
          '/api/email/preferences',
          '/api/email/resubscribe',
          '/api/email/confirm',
        ].map((value) => ({ conditions: [{ type: 'path', op: 'eq', value }] })),
      },
      {
        name: 'Publish revalidate bypass',
        id: 'rule_publish_revalidate_bypass_Qs7Tn4',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          {
            conditions: [
              { type: 'path', op: 'eq', value: '/api/revalidate' },
              { op: 'ex', type: 'header', key: 'x-revalidate-secret', value: '' },
            ],
          },
        ],
      },
      mediaRateLimitRule('rule_media_cdn_per_ip_rate_limit_T4n8Qx'),
      {
        name: 'Public asset delivery bypass',
        id: 'rule_public_asset_delivery_bypass_Zb9Hm6',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '/api/media/cdn' }] }],
      },
      {
        name: 'Crawler metadata bypass',
        id: 'rule_crawler_metadata_bypass_Rj3Wc8',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          ...[
            '/robots.txt',
            '/sitemap.xml',
            '/manifest.webmanifest',
            '/api/manifest',
            '/api/collections-rss',
            // Agent discovery and the two API routes the middleware rewrites
            // them onto, live since 2026-09-09 (AGL-2716). These are what an
            // agent whose User-Agent nobody has heard of reads first.
            '/llms.txt',
            '/openapi.json',
            '/api/llms',
            '/api/openapi',
            // The RFC 9727 API catalog and its rewrite target, live since
            // 2026-09-10 (AGL-2750). Both spellings, for the reason the feed
            // below states: a WAF matches the path the CLIENT asked for.
            '/.well-known/api-catalog',
            '/api/api-catalog',
            // The site's own icon for favicon services (declared in the table).
            '/favicon.ico',
            '/_static/favicon.ico',
          ].map((value) => ({ conditions: [{ type: 'path', op: 'eq', value }] })),
          // The sixth mouth, added live 2026-09-03: `/sitemap.xml` is an index
          // now, and the children it names live under this prefix (AGL-2520).
          { conditions: [{ type: 'path', op: 'pre', value: '/sitemaps/' }] },
          // The LINKABLE feed path (AGL-2716). `/api/collections-rss` above is
          // the rewrite target, and a WAF matches the path the client asked
          // for, so the only address anyone can link to needs its own mouth.
          { conditions: [{ type: 'path', op: 're', value: '/rss\\.xml$' }] },
          // The `.md` spelling of any page, live since 2026-09-15 (AGL-3018).
          // `/llms.txt` above tells an unnamed agent to append `.md` to any
          // path; until this group existed, everything it invited the reader
          // to answered 429. The lookahead keeps `/api/`, `/_next/` and
          // `/_static/` challenged — without it `\\.md$` admits
          // `/api/<anything>.md`, measured.
          {
            conditions: [
              {
                type: 'path',
                op: 're',
                value: '^/(?!api/|_next/|_static/).*\\.md$',
              },
            ],
          },
        ],
      },
      {
        name: 'Social preview crawler bypass',
        id: 'rule_social_preview_crawler_bypass_Vt5Ly2',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          { conditions: [{ type: 'user_agent', op: 're', value: CRAWLER_UA_PATTERN }] },
        ],
      },
      {
        name: 'AI agent bypass',
        id: 'rule_ai_agent_bypass_Nw8Jd3',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          { conditions: [{ type: 'user_agent', op: 're', value: AI_AGENT_UA_PATTERN }] },
        ],
      },
      // Live since 2026-09-10 (AGL-2748): the two endpoints `/openapi.json`
      // ADVERTISES. The document was on the crawler allowlist and the
      // endpoints it names were not, so the contract was readable and
      // unusable. Absent from this fixture until AGL-3018, which is why the
      // drift workflow read red every day from 2026-09-10 on.
      {
        name: 'Public read API bypass',
        id: 'rule_public_read_api_bypass_0R1Wk2',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          { conditions: [{ type: 'path', op: 'eq', value: '/api/host' }] },
          { conditions: [{ type: 'path', op: 'eq', value: '/api/screen' }] },
        ],
      },
      {
        name: 'Store review + app verification bypass',
        id: 'rule_store_review_tenant',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          { conditions: [{ type: 'path', op: 'eq', value: '/support' }] },
          { conditions: [{ type: 'path', op: 'eq', value: '/contact' }] },
          { conditions: [{ type: 'path', op: 'pre', value: '/legal/' }] },
          { conditions: [{ type: 'path', op: 'pre', value: '/.well-known/' }] },
        ],
      },
      // AGL-4085: Bring my site's crawler through our own edge. ONE group with
      // both conditions, appended last, so it sits behind the media CDN limit.
      {
        name: 'Site import crawler bypass',
        id: 'rule_site_import_crawler',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          {
            conditions: [
              { type: 'header', op: 'eq', key: 'x-aglyn-import', value: SITE_IMPORT_STUB_SECRET },
              { type: 'user_agent', op: 're', value: '^AglynBot/' },
            ],
          },
        ],
      },
      // AGL-4097: the quote email's inline proofs, fetched by mailbox image
      // proxies. One exact path, appended last as it was inserted live.
      {
        name: 'Quote proof image bypass',
        id: 'rule_quote_proof_image_bypass',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'path', op: 'eq', value: '/api/commerce/quote-proof' }] }],
      },
      // AGL-4265: store apps calling a store's WooCommerce API. One prefix,
      // appended last as it was published live.
      {
        name: 'WooCommerce API bypass',
        id: 'rule_woocommerce_api_bypass',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '/wp-json' }] }],
      },
      // AGL-2096: technology detectors (Wappalyzer, BuiltWith, Netcraft).
      // One User-Agent group, appended last as it was inserted live.
      {
        name: 'Technology detector bypass',
        id: 'rule_tech_detector_bypass',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'user_agent', op: 're', value: TECH_DETECTOR_UA_PATTERN }] }],
      },
    ],
  }
}

/**
 * The console as actually deployed: the probe rule; ONE machine-traffic rule
 * that is a single hole with seventeen mouths (sixteen exact paths and one
 * `/api/health` prefix); since 2026-08-23, the plugin loader control plane
 * bypass — one exact path plus one prefix; and since 2026-09-10 the customer
 * REST API prefix, which is the whole paid programmatic surface.
 *
 * The path list must stay complete, not merely plausible. Since AGL-2520 the
 * checker asserts COVERAGE as well as scope, so a fixture missing a declared
 * path now fails here — which is the point: this fixture is what "live and
 * healthy" means, and it had drifted three paths behind the declaration
 * without any test noticing.
 */
const NATIVE_BEARER_RE = '^Bearer [A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$'
const PLUGIN_WEBHOOKS_RE =
  '^/api/(fulfillment-networks/webhooks/(shipbob|shipmonk|flexport)|print-on-demand/webhooks/(printful|printify)|shipping/webhooks/(shippo|easypost|easyship|sendcloud)|couriers/webhooks/doordash|delivery-apps/webhooks/(doordash|uber-eats|grubhub))$'

const NATIVE_DOORS_RE =
  '^/api/auth/(native-handoff/redeem|sso-lookup|resolve-identifier|send-password-reset|passkeys/signin/(options|verify))$'

function healthyConsoleConfig() {
  const paths = [
    '/api/billing/webhook',
    '/api/billing/report-usage',
    '/api/billing/usage-alerts',
    '/api/billing/usage-email',
    '/api/admin/audit-archive',
    '/api/admin/backfill-scope',
    '/api/admin/finish-domain-attachments',
    '/api/admin/firestore-export',
    '/api/admin/reap-plugin-artifacts',
    '/api/admin/reverify-plugin-versions',
    '/api/admin/run-erasures',
    '/api/email/events',
    '/api/campaigns/process-scheduled',
    '/api/lists/materialize',
    '/api/crm/inbound',
    '/api/crm/task-reminders',
  ]
  return {
    firewallEnabled: true,
    version: 2,
    managedRules: { bot_protection: { active: true, action: 'challenge' } },
    ips: [],
    rules: [
      {
        name: 'CI and uptime probe bypass',
        id: 'rule_probe_console',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          { conditions: [{ op: 'eq', type: 'header', key: 'x-aglyn-probe', value: 'not-the-real-token' }] },
        ],
      },
      {
        name: 'Machine traffic bypass',
        id: 'rule_machine_console',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          { conditions: [{ op: 'pre', type: 'path', value: '/api/health' }] },
          ...paths.map((value) => ({ conditions: [{ op: 'eq', type: 'path', value }] })),
        ],
      },
      {
        name: 'Cron bypass',
        id: 'rule_cron_console',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          {
            conditions: [
              { type: 'path', op: 're', value: '^/api/(admin|billing)/' },
              { type: 'header', op: 'ex', key: 'x-cron-secret' },
            ],
          },
        ],
      },
      {
        name: 'Customer REST API bypass',
        id: 'rule_customer_rest_api_console',
        active: true,
        valid: true,
        action: bypass(),
        // A PREFIX, where the machine-traffic rule above pins exact paths:
        // `/api/v1` is a catch-all whose surface is the API's own resource
        // list, so an exact list would go stale the first time a resource was
        // added — and go stale as a customer's integration being answered
        // HTML (AGL-2727).
        conditionGroup: [{ conditions: [{ op: 'pre', type: 'path', value: '/api/v1' }] }],
      },
      {
        name: 'Plugin loader control plane bypass',
        id: 'rule_loader_console',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          { conditions: [{ op: 'eq', type: 'path', value: '/api/marketplace/listing-versions' }] },
          { conditions: [{ op: 'pre', type: 'path', value: '/api/plugin-host-origins' }] },
        ],
      },
      mediaRateLimitRule('rule_media_cdn_rate_limit_console'),
      {
        name: 'Public asset delivery bypass',
        id: 'rule_public_asset_console',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '/api/media/cdn' }] }],
      },
      {
        name: 'Crawler metadata bypass',
        id: 'rule_crawler_metadata_console',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'path', op: 'eq', value: '/robots.txt' }] }],
      },
      {
        name: 'Click-tracking link bypass',
        id: 'rule_click_tracking_links_console',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          {
            conditions: [
              { type: 'host', op: 'pre', value: 'links.' },
              { type: 'path', op: 're', value: '^/([A-Za-z0-9]{6,32}|_aglyn/link-host)$' },
            ],
          },
          { conditions: [{ type: 'path', op: 'pre', value: '/api/outreach/l/' }] },
          { conditions: [{ type: 'path', op: 'eq', value: '/api/outreach/click' }] },
        ],
      },
      {
        name: 'Shipping connector bypass',
        id: 'rule_shipping_connectors_console',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          { conditions: [{ type: 'path', op: 'pre', value: '/api/commerce/shipstation/' }] },
          { conditions: [{ type: 'path', op: 'pre', value: '/api/commerce/shippingeasy/' }] },
        ],
      },
      {
        name: 'Store review + app verification bypass',
        id: 'rule_store_review_console',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '/.well-known/' }] }],
      },
      {
        name: 'MCP + connector sign-in bypass',
        id: 'rule_mcp_connector_sign_in',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          {
            conditions: [
              { type: 'path', op: 're', value: '^/api/(mcp(/server-card)?|oauth/(register|token|revoke))$' },
            ],
          },
        ],
      },
      // AGL-4225: the console's tab icon for favicon services, one anchored path.
      {
        name: 'Console favicon bypass',
        id: 'rule_console_favicon',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'path', op: 're', value: '^/favicon\\.ico$' }] }],
      },
      // The six signed-out pages for link-preview crawlers, and their two pictures.
      {
        name: 'Signed-out page preview bypass',
        id: 'rule_signed_out_preview',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          {
            conditions: [
              {
                type: 'user_agent',
                op: 're',
                value:
                  'facebookexternalhit|Facebot|Twitterbot|LinkedInBot|Slackbot|WhatsApp|TelegramBot|Discordbot|Pinterest|redditbot|SkypeUriPreview|Applebot|Embedly|Iframely|Cardyb|Mastodon|GoogleImageProxy',
              },
              {
                type: 'path',
                op: 're',
                value: '^/(signin|signup|reset-password|account-recovery|verify-email|sso)$',
              },
            ],
          },
          {
            conditions: [
              {
                type: 'path',
                op: 're',
                value:
                  '^/_static/images/(social/aglyn-console-social-card|brand/app-icon/light-solid-180)\\.png$',
              },
            ],
          },
        ],
      },
      {
        name: 'Native app API bypass',
        id: 'rule_native_app_api',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [
          {
            conditions: [
              { type: 'path', op: 'pre', value: '/api/' },
              { type: 'header', op: 're', key: 'authorization', value: NATIVE_BEARER_RE },
            ],
          },
          { conditions: [{ type: 'path', op: 're', value: NATIVE_DOORS_RE }] },
        ],
      },
      {
        name: 'Plugin webhook bypass',
        id: 'rule_plugin_webhooks',
        active: true,
        valid: true,
        action: bypass(),
        conditionGroup: [{ conditions: [{ type: 'path', op: 're', value: PLUGIN_WEBHOOKS_RE }] }],
      },
    ],
  }
}

const evalConsole = (config) => evaluateProject({ expected: consoleExpected, config })

const evalTenant = (config) => evaluateProject({ expected: tenantExpected, config })
const findingsFor = (config) => evalTenant(config).findings.join('\n')
const ruleNamed = (config, name) => config.rules.find((r) => r.name === name)

// ── The control: the known-good document must pass ─────────────────────────
// Without this, every red below could be produced by a checker that fails on
// everything.

test('the live-good tenant config passes', () => {
  const result = evalTenant(healthyTenantConfig())
  assert.deepEqual(result.findings, [])
  assert.equal(result.ok, true)
})

// ── The PUT fingerprint ────────────────────────────────────────────────────

test('bot_protection deleted entirely (the PUT-returns-200 fingerprint) fails', () => {
  const config = healthyTenantConfig()
  delete config.managedRules.bot_protection
  const findings = findingsFor(config)
  assert.match(findings, /bot_protection is ABSENT/)
  // The finding must name the cause, because the operator's next move is a
  // repair, and repairing this with another PUT re-breaks it.
  assert.match(findings, /PATCH managedRules\.update/)
  assert.equal(evalTenant(config).ok, false)
})

test('a whole managedRules object wiped by a PUT fails', () => {
  const config = healthyTenantConfig()
  config.managedRules = {}
  assert.match(findingsFor(config), /bot_protection is ABSENT/)
})

test('bot_protection present but inactive fails', () => {
  const config = healthyTenantConfig()
  config.managedRules.bot_protection.active = false
  assert.match(findingsFor(config), /bot_protection\.active is false, expected true/)
})

test('bot_protection downgraded from challenge to log fails', () => {
  const config = healthyTenantConfig()
  config.managedRules.bot_protection.action = 'log'
  assert.match(findingsFor(config), /bot_protection\.action is "log", expected "challenge"/)
})

test('firewallEnabled false fails even with every rule intact', () => {
  const config = healthyTenantConfig()
  config.firewallEnabled = false
  assert.match(findingsFor(config), /firewallEnabled is false.*every rule below is inert/s)
})

// ── Bypass-rule scope decay: the quiet one ─────────────────────────────────

test('the console cron bypass decayed to PATH-ONLY fails', () => {
  const config = healthyConsoleConfig()
  const rule = ruleNamed(config, 'Cron bypass')
  // Still named, still active, still a bypass — and now every admin and
  // billing route is reachable without the secret header.
  rule.conditionGroup[0].conditions = [{ type: 'path', op: 're', value: '^/api/(admin|billing)/' }]
  const findings = evalConsole(config).findings.join('\n')
  assert.match(findings, /NO LONGER REQUIRES header x-cron-secret exists/)
  assert.equal(evalConsole(config).ok, false)
})

test('the native app bypass decayed to PATH-ONLY fails — every /api route would skip the challenge', () => {
  const config = healthyConsoleConfig()
  ruleNamed(config, 'Native app API bypass').conditionGroup[0].conditions = [
    { type: 'path', op: 'pre', value: '/api/' },
  ]
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /NO LONGER REQUIRES header authorization re/)
})

test('the native app bypass loosened to ANY authorization header fails', () => {
  // `Bearer x` and a bare header would then skip the challenge too.
  const config = healthyConsoleConfig()
  ruleNamed(config, 'Native app API bypass').conditionGroup[0].conditions[1] = {
    type: 'header',
    op: 'ex',
    key: 'authorization',
  }
  assert.equal(evalConsole(config).ok, false)
})

test('the native sign-in doors widened to the whole /api/auth prefix fails', () => {
  const config = healthyConsoleConfig()
  ruleNamed(config, 'Native app API bypass').conditionGroup[1].conditions = [
    { type: 'path', op: 'pre', value: '/api/auth/' },
  ]
  assert.equal(evalConsole(config).ok, false)
})

test('the native app bypass missing its sign-in doors group fails — the apps could not sign in', () => {
  const config = healthyConsoleConfig()
  ruleNamed(config, 'Native app API bypass').conditionGroup.pop()
  assert.equal(evalConsole(config).ok, false)
})

test('the plugin runner rule decayed to PATH-ONLY fails', () => {
  const config = healthyTenantConfig()
  const rule = ruleNamed(config, 'Plugin job runner bypass')
  // Drop the header condition — the rule still exists, still bypasses, still
  // has the right name, and now lets anything reach the job runner.
  rule.conditionGroup[0].conditions = [{ type: 'path', op: 'eq', value: '/api/plugins/run-jobs' }]
  const findings = findingsFor(config)
  assert.match(findings, /NO LONGER REQUIRES header x-plugin-jobs-secret exists/)
  assert.equal(evalTenant(config).ok, false)
})

test('the plugin runner rule decayed to HEADER-ONLY fails', () => {
  const config = healthyTenantConfig()
  const rule = ruleNamed(config, 'Plugin job runner bypass')
  rule.conditionGroup[0].conditions = [{ op: 'ex', type: 'header', key: 'x-plugin-jobs-secret', value: '' }]
  assert.match(findingsFor(config), /NO LONGER REQUIRES path eq "\/api\/plugins\/run-jobs"/)
})

test('a SECOND, wider condition group re-opens the rule and fails', () => {
  // The subtle decay: the original group is untouched and still fully scoped,
  // so any check that looks for "a group that matches" reports clean. Groups
  // are OR'd, so this config bypasses on path alone.
  const config = healthyTenantConfig()
  const rule = ruleNamed(config, 'Plugin job runner bypass')
  rule.conditionGroup.push({
    conditions: [{ type: 'path', op: 'eq', value: '/api/plugins/run-jobs' }],
  })
  const findings = findingsFor(config)
  assert.match(findings, /condition group 2 of 2/)
  assert.match(findings, /NO LONGER REQUIRES header x-plugin-jobs-secret exists/)
})

test('a rule stripped of all condition groups fails', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, 'Plugin job runner bypass').conditionGroup = []
  assert.match(findingsFor(config), /NO condition groups — it would match every request/)
})

// ── Coverage decay: the one that got through (AGL-2520) ────────────────────
// Scope asks whether every live group is narrow enough. It cannot ask whether
// a group is THERE, and both multi-mouth mechanisms — `valueAnyOf` and
// `alsoRequiresGroups` — are satisfied vacuously by a group that does not
// exist. The checker reported a clean match against a tenant rule that was
// missing the `/sitemaps/` group for as long as it took to notice by hand.

test('a rule missing a declared alternate group fails', () => {
  // The exact state AGL-2520 shipped the code into: `/sitemap.xml` names
  // children under `/sitemaps/`, the table declares the prefix group they
  // need, and the live rule does not have it yet. Every child sitemap answers
  // a crawler 429 while nothing anywhere is red.
  const config = healthyTenantConfig()
  const rule = ruleNamed(config, 'Crawler metadata bypass')
  rule.conditionGroup = rule.conditionGroup.filter(
    (group) => group.conditions[0].value !== '/sitemaps/',
  )
  const findings = findingsFor(config)
  assert.match(findings, /declares an alternate group path pre "\/sitemaps\/" but NO condition group carries it/)
  assert.equal(evalTenant(config).ok, false)
})

test('a rule missing ONE of its declared paths fails, and names that path', () => {
  // The same defect through the other mechanism. Five of the six mouths
  // remain and every one of them still carries a path on the allowlist, so
  // the scope assertion is perfectly satisfied — while `robots.txt` is
  // challenged and a crawler cannot read the site's exclusions at all.
  const config = healthyTenantConfig()
  const rule = ruleNamed(config, 'Crawler metadata bypass')
  rule.conditionGroup = rule.conditionGroup.filter(
    (group) => group.conditions[0].value !== '/robots.txt',
  )
  const findings = findingsFor(config)
  assert.match(findings, /declares path eq "\/robots\.txt" but NO condition group carries it/)
  // ⚠️ The assertion that makes the one above mean something. A coverage
  // finding must not be reachable by way of the scope check firing on the
  // groups that remain — they are untouched and still correct, so a `NO
  // LONGER REQUIRES` here would mean the two assertions are entangled and
  // neither is measuring what its name says.
  assert.doesNotMatch(findings, /NO LONGER REQUIRES/)
})

test('the console rule missing its /api/health prefix group fails', () => {
  // Not a tenant-only property: the same mechanism guards the alternate that
  // keeps `uptime-probe.yml` from reading a false outage.
  const config = healthyConsoleConfig()
  const rule = config.rules.find((r) => r.name === 'Machine traffic bypass')
  rule.conditionGroup = rule.conditionGroup.filter(
    (group) => group.conditions[0].op !== 'pre',
  )
  const findings = evalConsole(config).findings.join('\n')
  assert.match(findings, /declares an alternate group path pre "\/api\/health" but NO condition group carries it/)
  assert.equal(evalConsole(config).ok, false)
})

test('coverage does not fire while every declared mouth is present', () => {
  // The discrimination case: a config damaged ONLY in scope must produce a
  // scope finding and no coverage finding, or the two are the same detector
  // wearing two names.
  const config = healthyTenantConfig()
  ruleNamed(config, 'Crawler metadata bypass').conditionGroup.push({
    conditions: [{ type: 'path', op: 'eq', value: '/api/undeclared-hole' }],
  })
  const findings = findingsFor(config)
  assert.match(findings, /NO LONGER REQUIRES/)
  assert.doesNotMatch(findings, /NO condition group carries it/)
})

test('the mode guard rejects an empty valueAnyOf', () => {
  // An empty allowlist rejects every live value, so the rule reports as fully
  // decayed — a red that reads as a firewall problem and is a table typo.
  const problems = validatePostureTable([
    {
      project: 'p',
      expect: 'protected',
      bypassRules: [
        { name: 'r', conditions: [{ type: 'path', op: 'eq', valueAnyOf: [] }] },
      ],
    },
  ])
  assert.match(problems.join('\n'), /declares an empty `valueAnyOf`/)
})

test('the mode guard rejects an empty alsoRequiresGroups', () => {
  const problems = validatePostureTable([
    {
      project: 'p',
      expect: 'protected',
      bypassRules: [
        {
          name: 'r',
          conditions: [{ type: 'path', op: 'eq', value: '/x' }],
          alsoRequiresGroups: [],
        },
      ],
    },
  ])
  assert.match(problems.join('\n'), /declares an empty `alsoRequiresGroups`/)
})

test('an empty condition group fails', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, 'Plugin job runner bypass').conditionGroup = [{ conditions: [] }]
  assert.match(findingsFor(config), /has no conditions — that group matches every request/)
})

// ── Bypass-rule presence, state and secrets ────────────────────────────────

test('a missing probe bypass rule fails', () => {
  const config = healthyTenantConfig()
  config.rules = config.rules.filter((r) => r.name !== 'CI and uptime probe bypass')
  assert.match(findingsFor(config), /"CI and uptime probe bypass" is MISSING/)
})

test('a deactivated bypass rule fails', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, 'CI and uptime probe bypass').active = false
  assert.match(findingsFor(config), /is present but INACTIVE/)
})

test('a bypass rule whose mitigation changed away from bypass fails', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, 'CI and uptime probe bypass').action = bypass('deny')
  assert.match(findingsFor(config), /no longer mitigates with "bypass" \(found "deny"\)/)
})

test('a probe rule whose secret value was blanked fails', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, 'CI and uptime probe bypass').conditionGroup[0].conditions[0].value = ''
  assert.match(findingsFor(config), /NO LONGER REQUIRES header x-aglyn-probe eq <non-empty, redacted>/)
})

test('a probe rule matching a DIFFERENT header key fails', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, 'CI and uptime probe bypass').conditionGroup[0].conditions[0].key = 'x-something-else'
  assert.match(findingsFor(config), /NO LONGER REQUIRES header x-aglyn-probe/)
})

test('an undeclared active bypass rule fails', () => {
  const config = healthyTenantConfig()
  config.rules.push({
    name: 'Temporary debugging bypass',
    id: 'rule_oops',
    active: true,
    valid: true,
    action: bypass(),
    conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '/' }] }],
  })
  assert.match(findingsFor(config), /UNDECLARED active bypass rule "Temporary debugging bypass"/)
})

test('a non-bypass custom rule is not reported as an undeclared hole', () => {
  const config = healthyTenantConfig()
  config.rules.push({
    name: 'Block a bad crawler',
    active: true,
    valid: true,
    action: bypass('deny'),
    conditionGroup: [{ conditions: [{ type: 'user_agent', op: 'sub', value: 'BadBot' }] }],
  })
  assert.deepEqual(evalTenant(config).findings, [])
})

test('a config with no rules at all fails for every declared rule', () => {
  const config = healthyTenantConfig()
  config.rules = []
  const findings = evalTenant(config).findings
  assert.equal(findings.length, tenantExpected.bypassRules.length + tenantExpected.rateLimitRules.length)
  assert.ok(findings.every((f) => /is MISSING/.test(f)))
})

// ── Absent configs, and the known-gap mode ─────────────────────────────────

test('a protected project with NO config at all fails', () => {
  const result = evaluateProject({ expected: tenantExpected, config: null })
  assert.match(result.findings.join('\n'), /NO firewall configuration exists at all/)
  assert.equal(result.ok, false)
})

test('a known-gap project with no config passes but WARNS', () => {
  const result = evaluateProject({ expected: pluginsExpected, config: null })
  assert.equal(result.ok, true)
  assert.equal(result.findings.length, 0)
  assert.match(result.warnings.join('\n'), /UNPROTECTED \(known gap\)/)
  assert.match(result.warnings.join('\n'), /plugin loader origin/)
})

test('a known-gap project that silently GAINS a config fails, so the table cannot lie', () => {
  const result = evaluateProject({ expected: pluginsExpected, config: healthyTenantConfig() })
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /declares "aglyn-plugins" an UNPROTECTED known gap, but a live/)
  assert.match(result.findings.join('\n'), /move this entry to expect: 'protected'/)
})

// ── The console's machine-traffic bypass, which is one hole with many mouths ─

test('the console posture as deployed passes', () => {
  const result = evalConsole(healthyConsoleConfig())
  assert.deepEqual(result.findings, [])
  assert.equal(result.ok, true)
})

test('one more group for an undeclared path fails', () => {
  // The whole point of declaring the allowlist. Appending a group is how a
  // scoped bypass quietly becomes a wide one, and groups are OR'd so every
  // declared path still looks right beside it.
  //
  // Counted in words rather than by number on purpose: the previous name and
  // comment each carried a count, both went stale as paths were added, and a
  // test whose name misdescribes what it does is read as the truth long
  // before anyone re-derives it.
  const config = healthyConsoleConfig()
  ruleNamed(config, 'Machine traffic bypass').conditionGroup.push({
    conditions: [{ op: 'eq', type: 'path', value: '/api/orgs' }],
  })
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /NO LONGER REQUIRES path eq one of 16 declared paths/)
})

test('the finding NAMES what the offending group bypasses', () => {
  /*
   * Measured cost of it not doing so: a live `/api/log-drain` group (a route
   * deleted when the receiver moved to Cloud Run) read as "the path condition
   * was dropped", and answering "which path?" took a query against the Vercel
   * API. The finding should be enough to act on by itself.
   */
  const config = healthyConsoleConfig()
  ruleNamed(config, 'Machine traffic bypass').conditionGroup.push({
    conditions: [{ op: 'eq', type: 'path', value: '/api/long-since-deleted' }],
  })
  assert.match(
    evalConsole(config).findings.join('\n'),
    /That group bypasses: path eq "\/api\/long-since-deleted"/,
  )
})

test('a group with NO conditions says so where the paths would be', () => {
  // The genuinely wide case must not read as an empty list of paths.
  const config = healthyConsoleConfig()
  const rule = ruleNamed(config, 'Machine traffic bypass')
  rule.conditionGroup.push({ conditions: [{ op: 'eq', type: 'header', value: 'x' }] })
  assert.match(
    evalConsole(config).findings.join('\n'),
    /That group bypasses: header eq/,
  )
})

test('a group that drops its path condition entirely fails', () => {
  const config = healthyConsoleConfig()
  ruleNamed(config, 'Machine traffic bypass').conditionGroup.push({ conditions: [] })
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /has no conditions/)
})

test('losing the machine-traffic rule fails — billing and every cron would be challenged', () => {
  const config = healthyConsoleConfig()
  config.rules = config.rules.filter((r) => r.name !== 'Machine traffic bypass')
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /"Machine traffic bypass" is MISSING/)
})

// ── The plugin loader control plane bypass (AGL-2483, 2026-08-23) ──────────
//
// This rule exists because challenging these two endpoints does not degrade
// the plugin sandbox, it BREAKS it: with the host-origins lookup blocked, the
// loader omits the customer's own domain from `frame-ancestors` and the
// browser refuses the iframe. So the failure direction of losing this rule is
// a customer-visible outage, and each decay below has to be caught by name.

const LOADER_RULE = 'Plugin loader control plane bypass'

test('losing the loader bypass fails — custom-domain sites could not frame a plugin', () => {
  const config = healthyConsoleConfig()
  config.rules = config.rules.filter((r) => r.name !== LOADER_RULE)
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /"Plugin loader control plane bypass" is MISSING/)
})

test('the loader bypass deactivated fails', () => {
  const config = healthyConsoleConfig()
  ruleNamed(config, LOADER_RULE).active = false
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /Plugin loader control plane bypass" is present but INACTIVE/)
})

test('listing-versions widened from `eq` to `pre` fails — it would admit listing-versions-*', () => {
  // The sharp one. `pre` looks like a harmless generalisation and reads
  // identically in the Vercel UI, but it opens every sibling route whose path
  // merely STARTS with the declared one.
  const config = healthyConsoleConfig()
  const group = ruleNamed(config, LOADER_RULE).conditionGroup.find((g) =>
    g.conditions.some((c) => c.value === '/api/marketplace/listing-versions'),
  )
  group.conditions[0].op = 'pre'
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /NO LONGER REQUIRES path eq "\/api\/marketplace\/listing-versions"/)
})

test('a THIRD group on the loader bypass, for an undeclared path, fails', () => {
  // Groups are OR'd, so a rule can be re-opened without touching either
  // existing group. Appending `/api/admin` here would hand the whole staff
  // surface a bot-protection bypass while both declared groups still read
  // exactly right.
  const config = healthyConsoleConfig()
  ruleNamed(config, LOADER_RULE).conditionGroup.push({
    conditions: [{ op: 'pre', type: 'path', value: '/api/admin' }],
  })
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /condition group 3 of 3/)
})

test('the host-origins prefix retargeted to another route fails', () => {
  const config = healthyConsoleConfig()
  const group = ruleNamed(config, LOADER_RULE).conditionGroup.find((g) =>
    g.conditions.some((c) => c.value === '/api/plugin-host-origins'),
  )
  group.conditions[0].value = '/api/plugin'
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  // Named specifically: `/api/plugin` also prefixes `/api/plugins/run-jobs`,
  // so this widening would hand the job runner a second, undeclared bypass.
  assert.match(result.findings.join('\n'), /NO LONGER REQUIRES path eq "\/api\/marketplace\/listing-versions"/)
})

test('the loader bypass mitigating with something other than bypass fails', () => {
  const config = healthyConsoleConfig()
  ruleNamed(config, LOADER_RULE).action = bypass('challenge')
  const result = evalConsole(config)
  assert.equal(result.ok, false)
  assert.match(result.findings.join('\n'), /no longer mitigates with "bypass"/)
})

// ── Health endpoint bypass decay (AGL-2486) ────────────────────────────────
// This rule is the only thing keeping `tenant-health` and `beacon-heartbeat
// tenant` green: without it the challenge answers GCP with a 429 checkpoint
// and both go to 0%, which is how they sat for three days. It decays in two
// opposite directions and BOTH are failures — losing it puts the monitoring
// back in the dark, and widening it unchallenges routes that are not health
// endpoints. Each shape below has to be caught by name.

test('losing the health bypass fails — the tenant uptime checks would go dark again', () => {
  const config = healthyTenantConfig()
  config.rules = config.rules.filter((r) => r.name !== 'Health endpoint bypass')
  assert.match(findingsFor(config), /"Health endpoint bypass" is MISSING/)
})

test('the health bypass deactivated fails', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, 'Health endpoint bypass').active = false
  assert.match(findingsFor(config), /"Health endpoint bypass" is present but INACTIVE/)
})

test('the health bypass narrowed from `pre` to `eq` fails — the beacon heartbeat is a SUBPATH', () => {
  // `/api/health` would still answer 200 and a one-URL smoke test would call
  // it fixed, while `/api/health/error-beacon` — the `beacon-heartbeat
  // tenant` check — stayed challenged and stayed at 0%.
  const config = healthyTenantConfig()
  ruleNamed(config, 'Health endpoint bypass').conditionGroup = [
    { conditions: [{ type: 'path', op: 'eq', value: '/api/health' }] },
  ]
  assert.match(findingsFor(config), /"Health endpoint bypass" NO LONGER REQUIRES path pre "\/api\/health"/)
})

test('the health bypass widened to the whole /api prefix fails', () => {
  // The dangerous direction: one character deleted from the prefix and every
  // tenant API route is unchallenged, while the rule still passes any check
  // that merely looks for a rule of this name matching a path.
  const config = healthyTenantConfig()
  ruleNamed(config, 'Health endpoint bypass').conditionGroup = [
    { conditions: [{ type: 'path', op: 'pre', value: '/api' }] },
  ]
  assert.match(findingsFor(config), /"Health endpoint bypass" NO LONGER REQUIRES path pre "\/api\/health"/)
})

test('a SECOND, wider group on the health bypass re-opens it and fails', () => {
  // The original group is untouched and still correctly scoped; the hole is
  // the appended one. `conditionGroup` entries are OR'd, so this is the decay
  // that survives any check looking for "a group that matches".
  const config = healthyTenantConfig()
  const rule = ruleNamed(config, 'Health endpoint bypass')
  rule.conditionGroup = [
    ...rule.conditionGroup,
    { conditions: [{ type: 'path', op: 'pre', value: '/' }] },
  ]
  assert.match(findingsFor(config), /"Health endpoint bypass" \(condition group 2 of 2\) NO LONGER REQUIRES/)
})

test('the health bypass mitigating with something other than bypass fails', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, 'Health endpoint bypass').action = bypass('deny')
  assert.match(findingsFor(config), /no longer mitigates with "bypass"/)
})

// ── Aggregate + strict mode ────────────────────────────────────────────────

function configsMatchingLiveToday() {
  return new Map([
    ['aglyn-tenant', healthyTenantConfig()],
    ['aglyn-docs', docsConfig()],
    ['aglyn-console', healthyConsoleConfig()],
    ['aglyn-plugins', null],
  ])
}

function docsConfig() {
  const config = healthyTenantConfig()
  // Not a filter of the tenant's rules: docs declares a NARROWER metadata set
  // (no manifest, no feed), so the tenant's five-group rule would fail here on
  // the paths docs does not declare.
  config.rules = [
    ...config.rules.filter((r) => r.name === 'CI and uptime probe bypass'),
    {
      name: 'Social preview crawler bypass',
      id: 'rule_social_preview_docs',
      active: true,
      valid: true,
      action: bypass(),
      conditionGroup: [
        { conditions: [{ type: 'user_agent', op: 're', value: CRAWLER_UA_PATTERN }] },
      ],
    },
    {
      // Docs carries the agent allowlist for the same reason the tenant does:
      // the API reference is the one surface an agent must read to call
      // anything at all (AGL-2716).
      name: 'AI agent bypass',
      id: 'rule_ai_agent_docs',
      active: true,
      valid: true,
      action: bypass(),
      conditionGroup: [
        { conditions: [{ type: 'user_agent', op: 're', value: AI_AGENT_UA_PATTERN }] },
      ],
    },
    {
      name: 'Crawler metadata bypass',
      id: 'rule_crawler_metadata_docs',
      active: true,
      valid: true,
      action: bypass(),
      conditionGroup: ['/robots.txt', '/sitemap.xml'].map((value) => ({
        conditions: [{ type: 'path', op: 'eq', value }],
      })),
    },
    {
      name: 'Store review + app verification bypass',
      id: 'rule_store_review_docs',
      active: true,
      valid: true,
      action: bypass(),
      conditionGroup: [
        '/workspace-and-billing/manage-account',
        '/workspace-and-billing/manage-account/',
      ].map((value) => ({ conditions: [{ type: 'path', op: 'eq', value }] })),
    },
  ]
  return config
}

test('the posture matching the live configs today passes', () => {
  const result = evaluatePosture({ configs: configsMatchingLiveToday() })
  assert.equal(result.ok, true)
  assert.equal(result.failedCount, 0)
  assert.equal(result.gapCount, 1, 'plugins is the only remaining known gap')
})

test('--strict turns the known gaps into a failure', () => {
  const result = evaluatePosture({ configs: configsMatchingLiveToday(), strict: true })
  assert.equal(result.ok, false)
})

test('one damaged project fails the whole run', () => {
  const configs = configsMatchingLiveToday()
  const damaged = healthyTenantConfig()
  delete damaged.managedRules.bot_protection
  configs.set('aglyn-tenant', damaged)
  const result = evaluatePosture({ configs })
  assert.equal(result.ok, false)
  assert.equal(result.failedCount, 1)
})

test('a project missing from the fetched map is treated as having no config', () => {
  // Never as "nothing to say". A lookup miss must not read as clean.
  const result = evaluatePosture({ configs: new Map() })
  assert.equal(result.ok, false)
  assert.equal(result.failedCount, 3, 'the three protected projects fail; the one gap warns')
})

test('the report names the safe PATCH repair when something failed', () => {
  const configs = configsMatchingLiveToday()
  const damaged = healthyTenantConfig()
  damaged.managedRules = {}
  configs.set('aglyn-tenant', damaged)
  const report = formatReport(evaluatePosture({ configs }))
  assert.match(report, /do NOT repair it with PUT/)
  assert.match(report, /managedRules\.update/)
  assert.match(report, /^FAIL aglyn-tenant/m)
})

// ── The table itself ───────────────────────────────────────────────────────

test('the shipped posture table is well-formed', () => {
  assert.deepEqual(validatePostureTable(EXPECTED_POSTURE), [])
})

test('the table covers all four Vercel projects', () => {
  assert.deepEqual(
    EXPECTED_POSTURE.map((e) => e.project).sort(),
    ['aglyn-console', 'aglyn-docs', 'aglyn-plugins', 'aglyn-tenant'],
  )
})

test('the mode guard rejects an entry with no expect mode', () => {
  const problems = validatePostureTable([{ project: 'aglyn-x', serves: 'something' }])
  assert.match(problems.join('\n'), /`expect` must be 'protected' or 'unprotected'/)
})

test('the mode guard rejects an unprotected entry with no rationale', () => {
  const problems = validatePostureTable([{ project: 'aglyn-x', expect: 'unprotected' }])
  assert.match(problems.join('\n'), /must carry a `gap` rationale/)
})

test('the mode guard rejects a bypass rule with no declared conditions', () => {
  // An unscoped declaration would make the scope assertion vacuous — the rule
  // would "pass" no matter how wide it got.
  const problems = validatePostureTable([
    { project: 'aglyn-x', expect: 'protected', bypassRules: [{ name: 'wide open', conditions: [] }] },
  ])
  assert.match(problems.join('\n'), /declares no conditions/)
})

test('the mode guard rejects duplicate project entries', () => {
  const problems = validatePostureTable([
    { project: 'aglyn-x', expect: 'protected', bypassRules: [] },
    { project: 'aglyn-x', expect: 'protected', bypassRules: [] },
  ])
  assert.match(problems.join('\n'), /duplicate entry/)
})

// ── evaluateRule directly ──────────────────────────────────────────────────

test('evaluateRule reports a missing rule with its rationale', () => {
  const expected = tenantExpected.bypassRules.find((r) => r.name === 'Plugin job runner bypass')
  assert.match(evaluateRule(expected, null).join('\n'), /is MISSING — the every-minute pluginJobsBeat/)
})

// ── Transport ──────────────────────────────────────────────────────────────

test('a 404 means "no config has ever existed", not an error', () => {
  return fetchFirewallConfig({
    token: 't',
    projectId: 'aglyn-console',
    fetchImpl: async () => ({ status: 404, ok: false }),
  }).then((result) => {
    assert.equal(result.ok, true)
    assert.equal(result.config, null)
    assert.equal(result.status, 404)
  })
})

test('a 403 is an operational failure, never a clean read', () => {
  return fetchFirewallConfig({
    token: 't',
    projectId: 'aglyn-tenant',
    fetchImpl: async () => ({ status: 403, ok: false, json: async () => ({ error: { code: 'forbidden' } }) }),
  }).then((result) => {
    assert.equal(result.ok, false)
    assert.match(result.error, /HTTP 403/)
  })
})

test('a network failure is an operational failure', () => {
  return fetchFirewallConfig({
    token: 't',
    projectId: 'aglyn-tenant',
    fetchImpl: async () => {
      throw new Error('ECONNRESET')
    },
  }).then((result) => {
    assert.equal(result.ok, false)
    assert.match(result.error, /ECONNRESET/)
  })
})

// ── This repository is PUBLIC ──────────────────────────────────────────────

test('no shared-secret value is hard-coded in the checker or its library', () => {
  // The probe rule matches on a 64-hex-character shared secret that the API
  // returns in the config body. Asserting it literally would publish it.
  for (const file of ['firewall-posture.mjs', join('..', 'check-firewall-posture.mjs')]) {
    const source = readFileSync(join(here, file), 'utf8')
    assert.equal(
      /\b[0-9a-f]{64}\b/.test(source),
      false,
      `${file} contains something shaped like a 64-hex secret`,
    )
  }
})

test('the click-tracking bypass decayed to HOST-ONLY fails — every console route on a link domain would skip the challenge', () => {
  const config = healthyConsoleConfig()
  const rule = ruleNamed(config, 'Click-tracking link bypass')
  rule.conditionGroup[0].conditions = [{ type: 'host', op: 'pre', value: 'links.' }]
  const { ok, findings } = evalConsole(config)
  assert.equal(ok, false)
  assert.match(findings.join('\n'), /Click-tracking link bypass/)
})

test('losing the click-tracking bypass fails — a mail scanner would get a challenge instead of the redirect', () => {
  const config = healthyConsoleConfig()
  config.rules = config.rules.filter((rule) => rule.name !== 'Click-tracking link bypass')
  const { ok, findings } = evalConsole(config)
  assert.equal(ok, false)
  assert.match(findings.join('\n'), /Click-tracking link bypass.*MISSING/)
})

// ── The media CDN's edge rate limit (AGL-2812) ─────────────────────────────
// Every case damages one thing in a known-good config and asserts the finding
// that names it. The order case is the one that matters most: a rate-limit
// rule behind the bypass it shares a path with reads back present, active and
// valid, and counts nothing.

const MEDIA_LIMIT_NAME = MEDIA_RATE_LIMIT.name
const tenantFindings = (config) => evalTenant(config).findings.join('\n')

test('the media rate limit is declared on both mounts, ahead of the asset bypass, never challenging', () => {
  for (const expected of [tenantExpected, consoleExpected]) {
    const rule = (expected.rateLimitRules ?? []).find((r) => r.name === MEDIA_LIMIT_NAME)
    assert.ok(rule, `${expected.project} declares the media rate limit`)
    assert.equal(rule.precedes, 'Public asset delivery bypass')
    assert.ok(expected.bypassRules.some((r) => r.name === rule.precedes), 'and keeps the bypass it precedes')
    assert.deepEqual(rule.conditions, [{ type: 'path', op: 'pre', value: '/api/media/cdn' }])
    assert.deepEqual([...rule.rateLimit.keys], ['ip'])
    // Log or a 429, and nothing else: the crawlers and mail image proxies this
    // path serves can answer neither a challenge nor a 403. Going from one to
    // the other changes this field and the live rule together.
    assert.ok(['log', 'rate_limit'].includes(rule.exceeded), `${expected.project}: ${rule.exceeded}`)
  }
})

test('the media rate limit sits far above every legitimate burst measured for it', () => {
  // Measured 2026-10-01 (see the declaration): the heaviest public page
  // scrolled end to end, the same page with every srcset width fetched, and
  // the function's own per-address ceilings, 600 images + 180 other files.
  const HEAVY_PAGE = 58
  const EVERY_WIDTH_OF_EVERY_IMAGE = 244
  const FUNCTION_SERVES_ONE_ADDRESS = 600 + 180
  const { limit, window } = MEDIA_RATE_LIMIT.rateLimit
  assert.equal(window, 60)
  assert.ok(limit >= 20 * HEAVY_PAGE)
  assert.ok(limit >= 5 * EVERY_WIDTH_OF_EVERY_IMAGE)
  assert.ok(limit > FUNCTION_SERVES_ONE_ADDRESS, 'the edge never refuses what the function would still serve')
})

test('a missing media rate limit fails on either mount', () => {
  const tenant = healthyTenantConfig()
  tenant.rules = tenant.rules.filter((r) => r.name !== MEDIA_LIMIT_NAME)
  assert.match(tenantFindings(tenant), /rate-limit rule "Media CDN per-IP rate limit" is MISSING/)
  const console_ = healthyConsoleConfig()
  console_.rules = console_.rules.filter((r) => r.name !== MEDIA_LIMIT_NAME)
  assert.match(evalConsole(console_).findings.join('\n'), /rate-limit rule "Media CDN per-IP rate limit" is MISSING/)
})

test('a media rate limit BEHIND the asset bypass fails — it would count nothing', () => {
  // Where `rules.insert` leaves a new rule: at the end.
  const config = healthyTenantConfig()
  const rule = ruleNamed(config, MEDIA_LIMIT_NAME)
  config.rules = [...config.rules.filter((r) => r !== rule), rule]
  const findings = tenantFindings(config)
  assert.match(findings, /is evaluated AFTER "Public asset delivery bypass"/)
  assert.match(findings, /PATCH rules\.priority, value \d+/)
  assert.equal(evalTenant(config).ok, false)
})

test('the PATCH rules.priority index the finding names puts the rule directly ahead of the bypass', () => {
  const config = healthyConsoleConfig()
  const rule = ruleNamed(config, MEDIA_LIMIT_NAME)
  const rest = config.rules.filter((r) => r !== rule)
  config.rules = [...rest, rule]
  const index = Number(/value (\d+)/.exec(evalConsole(config).findings.join('\n'))[1])
  // What rules.priority does with that index: take the rule out, put it back
  // at the index. The result must pass.
  config.rules = [...rest.slice(0, index), rule, ...rest.slice(index)]
  assert.deepEqual(evalConsole(config).findings, [])
})

test('a media rate limit with no bypass to precede raises no order finding of its own', () => {
  const config = healthyTenantConfig()
  config.rules = config.rules.filter((r) => r.name !== 'Public asset delivery bypass')
  const findings = tenantFindings(config)
  assert.match(findings, /bypass rule "Public asset delivery bypass" is MISSING/)
  assert.doesNotMatch(findings, /evaluated AFTER/)
})

test('a raised limit, a changed window or a different key each fail by name', () => {
  for (const [field, value, pattern] of [
    ['limit', MEDIA_RATE_LIMIT.rateLimit.limit * 10, /has limit \d+, declared \d+/],
    ['window', 600, /has window 600, declared 60/],
    ['algo', 'token_bucket', /has algo "token_bucket", declared "fixed_window"/],
    ['keys', ['ja4'], /counts by \["ja4"\], declared \["ip"\]/],
  ]) {
    const config = healthyTenantConfig()
    ruleNamed(config, MEDIA_LIMIT_NAME).action.mitigate.rateLimit[field] = value
    assert.match(tenantFindings(config), pattern, field)
  }
})

test('a media rate limit switched to CHALLENGE past the limit fails, naming who cannot answer it', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, MEDIA_LIMIT_NAME).action.mitigate.rateLimit.action = 'challenge'
  const findings = tenantFindings(config)
  assert.match(findings, /answers "challenge" past the limit, declared "rate_limit"/)
  assert.match(findings, /unanswerable for the crawlers and mail image proxies/)
})

test('logging live while the table says it enforces fails, so the two change together', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, MEDIA_LIMIT_NAME).action.mitigate.rateLimit.action = 'log'
  const findings = tenantFindings(config)
  assert.match(findings, /answers "log" past the limit, declared "rate_limit"/)
  assert.doesNotMatch(findings, /unanswerable/)
})

test('a media rate limit that is no longer a rate limit fails', () => {
  const config = healthyTenantConfig()
  const rule = ruleNamed(config, MEDIA_LIMIT_NAME)
  rule.action = bypass('log')
  const findings = tenantFindings(config)
  assert.match(findings, /no longer mitigates with "rate_limit" \(found "log"\)/)
  assert.match(findings, /carries no rateLimit settings/)
})

test('an inactive or invalid media rate limit fails', () => {
  const config = healthyConsoleConfig()
  const rule = ruleNamed(config, MEDIA_LIMIT_NAME)
  rule.active = false
  rule.valid = false
  const findings = evalConsole(config).findings.join('\n')
  assert.match(findings, /rate-limit rule "Media CDN per-IP rate limit" is present but INACTIVE/)
  assert.match(findings, /rate-limit rule "Media CDN per-IP rate limit" is marked invalid/)
})

test('a media rate limit WIDENED by an appended group fails, naming what the group counts', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, MEDIA_LIMIT_NAME).conditionGroup.push({
    conditions: [{ type: 'path', op: 'pre', value: '/' }],
  })
  const findings = tenantFindings(config)
  assert.match(findings, /condition group 2 of 2\) NO LONGER REQUIRES path pre "\/api\/media\/cdn"/)
  assert.match(findings, /That group counts: path pre "\/"/)
})

test('a media rate limit with no condition groups fails — it would count the whole project', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, MEDIA_LIMIT_NAME).conditionGroup = []
  assert.match(tenantFindings(config), /has NO condition groups — it would count every request on the project/)
})

test('an undeclared persistent action on the media rate limit fails — it blocks the address everywhere', () => {
  const config = healthyTenantConfig()
  ruleNamed(config, MEDIA_LIMIT_NAME).action.mitigate.actionDuration = '1h'
  assert.match(tenantFindings(config), /persistent action of "1h", declared null: an address past the limit is then blocked on every path/)
})

test('the rate limit is not mistaken for an undeclared bypass, and does not hide one', () => {
  const config = healthyTenantConfig()
  assert.doesNotMatch(tenantFindings(config), /UNDECLARED/)
  config.rules.push({
    name: 'Sneaky media hole',
    id: 'rule_sneaky',
    active: true,
    valid: true,
    action: bypass(),
    conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '/api/media' }] }],
  })
  assert.match(tenantFindings(config), /UNDECLARED active bypass rule "Sneaky media hole"/)
})

test('a rate-limit declaration that asserts less than it appears to is refused at startup', () => {
  const base = tenantExpected.rateLimitRules[0]
  const withLimit = (patch) => [
    { ...tenantExpected, rateLimitRules: [{ ...base, ...patch, rateLimit: { ...base.rateLimit, ...(patch.rateLimit ?? {}) } }] },
  ]
  assert.match(
    validatePostureTable(withLimit({ precedes: 'No such bypass' })).join('\n'),
    /`precedes` "No such bypass", which is not a declared bypass rule/,
  )
  assert.match(validatePostureTable(withLimit({ conditions: [] })).join('\n'), /declares no conditions/)
  assert.match(validatePostureTable(withLimit({ rateLimit: { window: 3600 } })).join('\n'), /window` from 10 to 600/)
  assert.match(validatePostureTable(withLimit({ rateLimit: { limit: 0 } })).join('\n'), /positive whole `rateLimit\.limit`/)
  assert.match(validatePostureTable(withLimit({ exceeded: 'block' })).join('\n'), /needs `exceeded` set to one of/)
  assert.match(
    validatePostureTable([{ ...pluginsExpected, rateLimitRules: [base] }]).join('\n'),
    /an 'unprotected' entry cannot declare `rateLimitRules`/,
  )
})

test('the shipping connector bypass needs both connectors, each by its own prefix (AGL-3633)', () => {
  const config = healthyConsoleConfig()
  const rule = ruleNamed(config, 'Shipping connector bypass')
  rule.conditionGroup = rule.conditionGroup.filter(
    (group) => group.conditions[0].value !== '/api/commerce/shippingeasy/',
  )
  assert.match(evalConsole(config).findings.join('\n'), /Shipping connector bypass/)

  const widened = healthyConsoleConfig()
  ruleNamed(widened, 'Shipping connector bypass').conditionGroup[0].conditions[0].value = '/api/commerce'
  assert.match(evalConsole(widened).findings.join('\n'), /Shipping connector bypass/)
})

test('the plugin webhook bypass names each webhook route exactly (AGL-3846)', () => {
  const missing = healthyConsoleConfig()
  missing.rules = missing.rules.filter((rule) => rule.name !== 'Plugin webhook bypass')
  assert.match(evalConsole(missing).findings.join('\n'), /Plugin webhook bypass/)

  const widened = healthyConsoleConfig()
  ruleNamed(widened, 'Plugin webhook bypass').conditionGroup[0].conditions[0].value = '^/api/[a-z-]+/webhooks/'
  assert.match(evalConsole(widened).findings.join('\n'), /Plugin webhook bypass/)
})

// ── Bring my site's crawler through our own edge (AGL-4085) ────────────────

const SITE_IMPORT_RULE = 'Site import crawler bypass'
const siteImportGroup = (config) => ruleNamed(config, SITE_IMPORT_RULE).conditionGroup[0]

test('the tenant declares the site import bypass: the secret AND the AglynBot user agent, in one group', () => {
  const rule = tenantExpected.bypassRules.find((r) => r.name === SITE_IMPORT_RULE)
  assert.ok(rule, 'declared on the tenant')
  assert.deepEqual(
    rule.conditions.map((c) => [c.type, c.op, c.key ?? null]),
    [
      ['header', 'eq', 'x-aglyn-import'],
      ['user_agent', 're', null],
    ],
  )
  assert.equal(rule.conditions[1].value, '^AglynBot/')
  assert.equal(rule.conditions[0].valueNonEmpty, true)
  assert.ok(rule.conditions[0].valueMinLength >= 32)
  assert.equal(rule.conditions[0].value, undefined, 'the secret is never declared literally')
  assert.equal(rule.follows, MEDIA_LIMIT_NAME)
  // Only the tenant serves customer sites; neither the console nor the docs
  // may grow the hole.
  for (const expected of EXPECTED_POSTURE.filter((e) => e.project !== 'aglyn-tenant')) {
    assert.equal((expected.bypassRules ?? []).some((r) => r.name === SITE_IMPORT_RULE), false, expected.project)
  }
})

test('the site import bypass decayed to USER-AGENT-ONLY fails — anyone could call themselves AglynBot', () => {
  const config = healthyTenantConfig()
  siteImportGroup(config).conditions = [{ type: 'user_agent', op: 're', value: '^AglynBot/' }]
  assert.match(
    tenantFindings(config),
    /Site import crawler bypass" NO LONGER REQUIRES header x-aglyn-import eq <at least 32 characters, redacted>/,
  )
})

test('the site import bypass decayed to HEADER-ONLY fails — a leaked secret would pass any client', () => {
  const config = healthyTenantConfig()
  siteImportGroup(config).conditions = [
    { type: 'header', op: 'eq', key: 'x-aglyn-import', value: SITE_IMPORT_STUB_SECRET },
  ]
  const findings = tenantFindings(config)
  assert.match(findings, /Site import crawler bypass" NO LONGER REQUIRES user_agent re "\^AglynBot\/"/)
  // The finding names what the group still matches, and must not print the
  // secret the API returned in doing so: the drift log is public.
  assert.match(findings, /That group bypasses: header x-aglyn-import eq <42 characters, redacted>/)
  const report = formatReport(
    evaluatePosture({ configs: new Map([...configsMatchingLiveToday(), ['aglyn-tenant', config]]) }),
  )
  assert.equal(report.includes(SITE_IMPORT_STUB_SECRET), false, 'the report prints the secret')
})

test('no finding prints a live header secret, whichever condition the group lost', () => {
  // The probe rule's own case: the key changed, so the group no longer
  // carries the declared condition and the finding describes the one it has.
  const config = healthyTenantConfig()
  ruleNamed(config, 'CI and uptime probe bypass').conditionGroup[0].conditions[0].key = 'x-something-else'
  const findings = tenantFindings(config)
  assert.match(findings, /That group bypasses: header x-something-else eq <18 characters, redacted>/)
  assert.equal(findings.includes('not-the-real-token'), false)
  // A regular expression is a pattern, not a secret, and stays readable.
  const native = healthyConsoleConfig()
  ruleNamed(native, 'Native app API bypass').conditionGroup[0].conditions[0].value = '/api/v2/'
  assert.match(evalConsole(native).findings.join('\n'), /header authorization re "\^Bearer/)
})

test('a SECOND group carrying only the user agent re-opens the site import bypass and fails', () => {
  // The two conditions split across two OR'd groups admit each half alone.
  const config = healthyTenantConfig()
  const [header, agent] = siteImportGroup(config).conditions
  ruleNamed(config, SITE_IMPORT_RULE).conditionGroup = [{ conditions: [header] }, { conditions: [agent] }]
  const findings = tenantFindings(config)
  assert.match(findings, /Site import crawler bypass" \(condition group 1 of 2\) NO LONGER REQUIRES user_agent/)
  assert.match(findings, /Site import crawler bypass" \(condition group 2 of 2\) NO LONGER REQUIRES header x-aglyn-import/)
})

test('a site import secret typed short, or blanked, fails — and the finding never prints it', () => {
  for (const value of ['test', '']) {
    const config = healthyTenantConfig()
    siteImportGroup(config).conditions[0].value = value
    const findings = tenantFindings(config)
    assert.match(findings, /NO LONGER REQUIRES header x-aglyn-import eq <at least 32 characters, redacted>/)
  }
  const report = formatReport(evaluatePosture({ configs: configsMatchingLiveToday() }))
  assert.equal(report.includes(SITE_IMPORT_STUB_SECRET), false)
})

test('the site import user agent loosened from the anchored prefix fails', () => {
  for (const value of ['AglynBot', '^AglynBot', '.*', 'AglynBot|Mozilla']) {
    const config = healthyTenantConfig()
    siteImportGroup(config).conditions[1].value = value
    assert.match(tenantFindings(config), /Site import crawler bypass" NO LONGER REQUIRES user_agent re "\^AglynBot\/"/)
  }
})

test('the site import bypass on another header key fails', () => {
  const config = healthyTenantConfig()
  siteImportGroup(config).conditions[0].key = 'x-aglyn-probe'
  assert.match(tenantFindings(config), /NO LONGER REQUIRES header x-aglyn-import/)
})

test('a missing site import bypass fails, naming what it is for', () => {
  const config = healthyTenantConfig()
  config.rules = config.rules.filter((r) => r.name !== SITE_IMPORT_RULE)
  assert.match(tenantFindings(config), /bypass rule "Site import crawler bypass" is MISSING — Bring my site/)
})

test('the site import bypass AHEAD of the media rate limit fails — its requests would go uncounted there', () => {
  const config = healthyTenantConfig()
  const rule = ruleNamed(config, SITE_IMPORT_RULE)
  config.rules = [rule, ...config.rules.filter((r) => r !== rule)]
  const findings = tenantFindings(config)
  assert.match(findings, /"Site import crawler bypass" is evaluated BEFORE "Media CDN per-IP rate limit"/)
  // The index the finding names puts it directly behind the limit, and passes.
  const index = Number(/BEFORE "Media CDN per-IP rate limit".*value (\d+)\./.exec(findings)[1])
  const rest = config.rules.filter((r) => r !== rule)
  config.rules = [...rest.slice(0, index), rule, ...rest.slice(index)]
  assert.deepEqual(evalTenant(config).findings, [])
})

test('the follows check is silent while either rule is missing; each has its own finding', () => {
  const config = healthyTenantConfig()
  config.rules = config.rules.filter((r) => r.name !== MEDIA_LIMIT_NAME)
  const findings = tenantFindings(config)
  assert.match(findings, /rate-limit rule "Media CDN per-IP rate limit" is MISSING/)
  assert.doesNotMatch(findings, /evaluated BEFORE/)
})

test('a declaration whose follows or length floor asserts nothing is refused at startup', () => {
  const rule = tenantExpected.bypassRules.find((r) => r.name === SITE_IMPORT_RULE)
  const withRule = (patch) => [
    { ...tenantExpected, bypassRules: [...tenantExpected.bypassRules.filter((r) => r !== rule), { ...rule, ...patch }] },
  ]
  assert.match(
    validatePostureTable(withRule({ follows: 'No such limit' })).join('\n'),
    /`follows` "No such limit", which is not a declared rate-limit rule of this project/,
  )
  assert.match(
    validatePostureTable(
      withRule({ conditions: [{ ...rule.conditions[0], valueMinLength: 0 }, rule.conditions[1]] }),
    ).join('\n'),
    /declares a `valueMinLength` that is not a positive whole number/,
  )
  assert.deepEqual(validatePostureTable(withRule({})), [])
})
