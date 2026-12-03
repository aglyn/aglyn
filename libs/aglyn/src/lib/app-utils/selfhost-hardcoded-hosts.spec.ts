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

import { execFileSync } from 'child_process'
import { readFileSync } from 'fs'
import { resolve } from 'path'

/**
 * Self-host ratchet: Aglyn's own hostnames may not appear in runtime code
 * except where it is written down WHY (AGL-2195).
 *
 * The rule: a self-host operator changes Aglyn-branded URLs and identifying
 * values by setting an environment variable, never by editing the source.
 * `NEXT_PUBLIC_TENANT_DOMAIN` and
 * `NEXT_PUBLIC_WORKSPACE_DOMAIN` exist and are honoured by `TENANT_APEX` and
 * `WORKSPACE_DOMAIN` — and were then ignored by four surfaces that re-derived
 * the apex by hand, including the JSON-LD a published site emits. A
 * self-hoster who set the variable got a deployment that honoured it in the
 * revalidation path and printed OUR apex into their sites' structured data.
 *
 * ## Why an exact count per file rather than a file allowlist
 *
 * A file allowlist is satisfiable by adding a new hard-coding to a file that
 * is already listed — which is precisely how the fourth copy of the apex got
 * in. The count is the guard. It is meant to be brittle: changing it is a
 * decision, and the reason string is where the decision is recorded.
 *
 * ## What it reads, and what it deliberately cannot see
 *
 * Enumerated from `git ls-files`, never a filesystem walk (AGL-2116): a walk
 * sweeps `.next/` and `dist/`, which inline every constant and would report a
 * different repo depending on whether the reader had built. Comments are
 * stripped first, so the docblocks explaining these decisions — this one
 * included — cannot themselves trip it. Stripping `//` inside a string
 * literal can HIDE a match but never invent one, so the guard errs strict.
 *
 * Out of scope on purpose:
 *  - `*.spec.*` / `specs/` — fixtures naming our hosts are fixtures.
 *  - `docs-index.generated.ts` — a build artefact of `apps/docs`, whose
 *    prose is Aglyn's own documentation and is regenerated, not edited.
 *  - `apps/docs/**`, `*.md`, `.env*.example`, `constants/legal/**` — prose and
 *    published legal snapshots, which are Aglyn's own by construction
 *    (`feedback_legal_snapshots_are_publication_first`).
 */
const REPO_ROOT = resolve(__dirname, '../../../../..')

/** Word-bounded so `this.store.aglyn.components` is not an `aglyn.com`. */
const AGLYN_HOST = /aglyn\.(app|com|io)\b/g

const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs)$/
const NOT_A_TEST = /\.spec\.|\.e2e\.|\.test\.|\/specs\//
const GENERATED = /docs-index\.generated\./

/**
 * Comments removed, so the prose explaining a decision cannot pass for the
 * decision.
 *
 * The line-comment pass refuses to fire on `://`, and that clause is the whole
 * guard. Written the obvious way — `/\/\/.*$/gm` — it ate the scheme separator
 * of every URL literal, so `` `https://${host.subdomain}.aglyn.app` `` stripped
 * down to `` `https: `` and the hardest-hitting hard-coding in the repo was
 * invisible. Verified by reverting the AGL-2195 fix in a scratch worktree and
 * watching this stay GREEN; a guard that cannot see a URL is a guard that
 * certifies its absence.
 *
 * Erring the other way is safe: a `//` inside a string that is NOT a URL now
 * survives, which can only add matches, never remove them.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/.*$/gm, '$1 ')
}

/**
 * Every remaining occurrence, with the reason it is allowed to stay.
 *
 * `count` is the number of surviving occurrences after comments are stripped.
 * A reason of the form "…must be fixed…" is a debt marker, not an approval:
 * it names the issue that will remove it.
 */
const ALLOWED: Array<{ file: string; count: number; reason: string }> = [
  {
    file: 'libs/plugins/phone/src/lib/server/platform.ts',
    count: 1,
    reason:
      "AGL-4251. DEFAULT_CONSOLE_ORIGIN is only the `||` fallback of `NEXT_PUBLIC_CONSOLE_URL`, the origin Twilio's webhooks are pointed at; a self-host operator sets that variable to their own console, and Phone reaches Twilio only with the operator's own TWILIO_* credentials set.",
  },
  {
    file: 'apps/console/utils/server/email-health.ts',
    count: 1,
    reason:
      'EXPECTED_FROM_DOMAIN derives from operatorIdentity().supportEmail; the literal is the not-yet-configured fallback. Moved from the email-health route so the operator alerts tick runs the same checks (AGL-3377).',
  },
  {
    file: 'libs/shared/util/email/src/lib/email-palette.ts',
    count: 2,
    reason:
      "AGL-3370. The email twin of the tenant.theme.ts row below: which hosts' mail wears the OPERATOR's own palette rather than the site's. The two literals are the `??` default of `NEXT_PUBLIC_PLATFORM_BRAND_HOSTS` and nothing else reads them; a self-host operator points that variable at their own domain, and on a self-hosted instance no sending host ever equals the defaults, so every site's mail correctly takes its own palette.",
  },
  {
    file: 'libs/shared/ui/theme/src/lib/platform-brand.ts',
    count: 2,
    reason:
      "AGL-2703. Which hosts wear the OPERATOR's own brand rather than the neutral tenant palette. The two literals are the `??` default of `NEXT_PUBLIC_PLATFORM_BRAND_HOSTS` and nothing else reads them: a self-host operator points that variable at their own marketing domain, and their customers keep resolving the tenant default either way. Left as the default so the platform's own deployment needs no variable to keep its brand. On a self-hosted instance the literals are inert — no host there ever equals them, so every site correctly gets the tenant palette.",
  },
  {
    file: 'libs/plugins/ai/src/lib/site-import/site-import-crawl.ts',
    count: 1,
    reason:
      "AGL-3983. The page the site-import crawler's user agent names (`AglynBot/1.0 (+…)`), for a site owner who wants to know what read their site: Aglyn's Bring my site guide on docs.aglyn.com (there is no separate bot page). The literal is the `??` default of `SITE_IMPORT_BOT_INFO_URL` and nothing else reads it: a self-host operator points that variable at their own page about their crawler, so their deployment never tells a site it was read by Aglyn. Left as the default so the platform's own deployment needs no variable.",
  },
  {
    file: 'libs/aglyn/src/lib/app-utils/inbound-mail-domain.ts',
    count: 1,
    reason:
      "AGL-2657. The domain the platform receives mail on — the CRM's capture addresses, and the domain no member alias may claim. The literal is the default of `CRM_INBOUND_DOMAIN` and nothing else reads it: a self-host operator points that variable at the receiving domain their own mail provider verified, and every reader takes what the variable answers. Left as the default so the platform's own deployment needs no variable to work.",
  },
  {
    file: 'libs/tenant/data/admin/src/lib/server/upload-cors-reconcile.ts',
    count: 1,
    reason:
      "AGL-1452. The upload-CORS reconcile. The literal is the PLATFORM's own console origin, held as the one entry the reconcile refuses to release on detach — a self-host operator's bucket needs their own origin, which is derived from their Vercel project, not this constant. Removing it would let a detach withdraw the platform's own permission to upload.",
  },
  {
    file: 'tools/scripts/native-release.mjs',
    count: 1,
    reason:
      "AGL-3800. Operator-only release tooling: it archives, signs and uploads Aglyn's own native apps to TestFlight and Play testing tracks from the operator's Mac, and ships in no app or server. The literal is the Android package name of Aglyn's store listing (`com.aglyn.app`), which names an application in Aglyn's Play developer account, not a host any deployment resolves. A self-hoster publishing their own apps changes the bundle ids in the apps' own build config and this table together.",
  },
  {
    file: 'tools/scripts/lib/upload-cors-drift.mjs',
    count: 1,
    reason:
      "AGL-3243. The shared module `check:upload-cors`, `reconcile-workspace-domains.mjs` and the signup canary all take their deployment coordinates from. The literal is the `??` default of `NEXT_PUBLIC_WORKSPACE_DOMAIN` and nothing else reads it: every caller resolves that variable first, and a self-host operator points it at the domain their own workspaces are attached under. It belongs here rather than in each reader because the three must name the SAME host for a slug, which three separate defaults cannot guarantee — the same reason `CONSOLE_PROJECT` and `TEAM_SCOPE` sit beside it. Ops tooling run by an operator and never shipped in any app; nothing a tenant site resolves reaches it.",
  },
  {
    file: 'tools/scripts/check-upload-cors.mjs',
    count: 1,
    reason:
      'AGL-1452. The daily upload-CORS drift checker. The literal is the default project fallback for a build tool that is never shipped; a self-host operator runs it against their own project id.',
  },
  {
    file: 'tools/scripts/release-changelog-entry.mjs',
    count: 1,
    reason:
      "AGL-3211. The promotion's own changelog publisher, a release script run from CI and never shipped. The literal is the `??` default of `TENANT_ORIGIN` and nothing else reads it: it builds the origin the script POSTs `/api/revalidate` to after writing the entry, and a self-host operator points that variable at the site they actually serve. Left as the default so the platform's own promotion needs no variable to drop its changelog's cache. Inert on a self-hosted instance in the strongest sense — the call is best-effort and already swallows its own failure, so an origin nobody runs resolves to a quiet skip rather than a failed publish.",
  },
  {
    file: 'tools/scripts/lib/prod-canary.mjs',
    count: 10,
    reason:
      "AGL-3567 and AGL-3571. The post-deploy production canary, run from GitHub Actions after the platform's own tenant and console deploys and never shipped in any app. Its literals are the platform's Vercel alias patterns it reads deployments by, the platform apex it spells site names under, and the fallback pages it renders (Aglyn's own: `aglyn.com` pages with images and forms, and `demo.aglyn.app` — one per tenant host-resolution path — and `app.aglyn.com`), each replaced by the `CANARY_TENANT_HOSTS`/`CANARY_CONSOLE_HOST` repo variables, which is where production names the real client pages. Operator-only ops tooling: a self-hosted instance has no Vercel aliases for it to read and nothing that runs it.",
  },
  {
    file: 'libs/tenant/data/admin/src/lib/server/render-monitor.ts',
    count: 4,
    reason:
      "AGL-3571. `PLATFORM_RENDER_PAGES`, Aglyn's own marketing pages the render monitor renders on Aglyn's own console when its `RENDER_MONITOR_PAGES` is unset, and nowhere else (production names the real client pages in that variable): `resolveRenderMonitorPages` applies the list only when `VERCEL_PROJECT_ID` is Aglyn's console project id, and only together with Aglyn's tenant render origin, which answers solely to Aglyn's automation bypass. On any other install — another Vercel project, a container with no `VERCEL_PROJECT_ID` — the list is never read; an operator names their own pages with `RENDER_MONITOR_PAGES` and `RENDER_MONITOR_RENDER_ORIGIN`. Spec: render-monitor.spec.ts, \"renders Aglyn's own fallback pages on Aglyn's own console only\".",
  },
  {
    file: 'apps/console/constants/subprocessor-inventory.ts',
    count: 3,
    reason:
      "AGL-1577 and AGL-2963. PROSE, not a host. One occurrence sits inside a `reason` string explaining why an unprovisioned @aglyn.com address cannot be verified by test send — the default routing rule accepts mail for a non-existent address and suppresses the bounce, so the operator has to confirm the Google Group exists instead. The other two sit in the Wistia row's `purpose`, which restates the published Subprocessors page: the platform's own films play on its marketing site, aglyn.com, and load with the page there only for a visitor whose privacy choices on aglyn.com permit analytics. All three are English sentences in documentation fields; nothing parses, fetches or resolves them, and a self-hoster's deployment reaches nothing because of them.",
  },
  {
    file: 'apps/console/utils/stripe-dunning-schedule.ts',
    count: 1,
    reason:
      'AGL-2430. A documentation constant recording the exact URL a human pastes into the LIVE Stripe Dashboard so card-failure emails reach a page where the card can be changed. Grepped for importers: there are none — it never executes, and a self-host operator resolves nothing from it. It names `app.` deliberately, not the apex, which is the fact being recorded.',
  },
  {
    file: 'tools/scripts/check-external-facts.mjs',
    count: 6,
    reason:
      'AGL-2193. The daily external-fact checker. Its hostnames are the checker\'s OWN self-test fixtures — including deliberate negative controls such as `aglyn.com.evil.net` that must NOT match. A build tool, never shipped, and the literals are the test data.',
  },
  {
    file: 'libs/plugins/ai/src/lib/site-import/fixtures/aglyn-com-recordings.ts',
    count: 1,
    reason:
      'AGL-4083. Test data, never shipped at runtime: the recordings of aglyn.com that the Bring my site replay specs read (site-import-crawl, site-import-html, the import build specs). The domain IS the recording: every recorded address, sitemap and robots.txt line is that site, and the importer itself names no host of ours.',
  },
  {
    file: 'libs/plugins/ai/src/lib/site-import/fixtures/site-layout-recordings.ts',
    count: 1,
    reason:
      'AGL-4106. Test data, never shipped at runtime: the origin of the five aglyn.com pages the Bring my site layout, menu and stylesheet replay specs read (site-import-layout, site-import-nav, site-import-css). The domain IS the recording: every recorded address is that site, and the reader itself names no host of ours.',
  },
  {
    file: 'libs/plugins/marketplace/src/lib/model/listing-social-card.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL; the literal is its default.',
  },
  {
    file: 'apps/console/app/api/_lib/auth-action-url.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL; the literal is its default.',
  },
  {
    file: 'libs/plugins/outreach/src/lib/mailboxes/oauth-redirect.ts',
    count: 1,
    reason:
      "The same shape as `auth-action-url.ts` above, and modelled on it by name: `DEFAULT_CONSOLE_ORIGIN` is the `??` default of NEXT_PUBLIC_CONSOLE_URL and nothing else reads the literal, so an operator who sets that variable never evaluates it. It matters more here than for an auth email, because a mailbox's OAuth callback must be an address the operator REGISTERED with the provider — a self-hoster who left the variable unset would send Google to a console that is not theirs, and Google would refuse it as an unregistered redirect_uri rather than leak anything. That is the right failure: loud, at connect time, on a deployment that has not been configured. AGL-3228 added the fallback; this row is the decision it implies.",
  },
  {
    file: 'libs/aglyn/src/lib/app-utils/mobile-push.ts',
    count: 1,
    reason:
      "AGL-3651. `com.aglyn.app` is the Aglyn app's bundle identifier, which APNs takes as the push topic; it reads as `aglyn.app` but names a store listing, not a host, and no request is sent to it. A rebuilt app registers under its own bundle id.",
  },
  {
    file: 'libs/plugins/commerce/src/lib/server/woo/woo-route.ts',
    count: 1,
    reason:
      "AGL-4265: the `||` default of NEXT_PUBLIC_CONSOLE_URL when a store's /wc-auth/v1/authorize sends its owner to the console to approve a WooCommerce app, read only when the variable is unset, as the accounting and outreach rows do.",
  },
  {
    file: 'libs/plugins/commerce/src/lib/server/woo/woo-system.ts',
    count: 1,
    reason:
      "AGL-4265: the `_links.help` href in the /wp-json index a linked WooCommerce app reads. A string in a JSON answer to that app, never fetched or rendered for a visitor; a self-host serves the same index and the link points at the upstream docs.",
  },
  {
    file: 'libs/tenant/data/admin/src/lib/server/woo-connect-consent.ts',
    count: 1,
    reason:
      "AGL-4265: the store address the WooCommerce approval page shows when a site has no custom domain, `<subdomain>.aglyn.app`, the label an owner checks before allowing an app. Display text, not a request.",
  },
  {
    file: 'libs/plugins/accounting/src/lib/server/oauth-redirect.ts',
    count: 1,
    reason:
      "AGL-3614, the outreach mailbox row above in the accounting plugin: `DEFAULT_CONSOLE_ORIGIN` is the `||` default of NEXT_PUBLIC_CONSOLE_URL, read only when the variable is unset. Intuit and Xero refuse a redirect_uri the operator never registered, so an unconfigured self-host fails loudly at Connect rather than sending a ledger grant to Aglyn's console.",
  },
  {
    file: 'libs/shared/util/email/src/lib/outbound-phishing-screen.ts',
    count: 3,
    reason:
      'A recognition list, not a destination: the phishing screen compares ' +
      'link hosts against the platform brand’s official domains to catch a ' +
      'lookalike (AGL-3365). Nothing is fetched, linked or sent there.',
  },
  {
    file: 'libs/tenant/data/admin/src/lib/server/render-system-email.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL; the literal is its default.',
  },
  {
    file: 'apps/console/app/api/_lib/security-alerts.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL; the literal is its default.',
  },
  {
    file: 'apps/console/app/api/_lib/success-manager.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL; the literal is its default.',
  },
  {
    file: 'apps/console/app/api/_lib/usage-alert-email.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL; the literal is its default.',
  },
  {
    file: 'apps/console/app/api/admin/enterprise-billing/route.ts',
    count: 1,
    reason:
      'Request origin, then NEXT_PUBLIC_APP_URL, then the literal — a third-order fallback.',
  },
  {
    file: 'apps/console/app/api/auth/activity/route.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_WORKSPACE_DOMAIN with the same default.',
  },
  {
    file: 'apps/console/app/api/errors/route.ts',
    count: 2,
    reason:
      'DOCS_ORIGIN reads NEXT_PUBLIC_AGLYN_DOCS_URL / NEXT_PUBLIC_DOCS_ORIGIN; the second literal is the malformed-value fallback.',
  },
  {
    file: 'apps/console/app/api/health/billing/route.ts',
    count: 1,
    reason:
      'Reader of STRIPE_WEBHOOK_URL; the literal is its default.',
  },
  {
    file: 'apps/console/app/layout.tsx',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL; the literal is its default.',
  },
  {
    file: 'apps/console/components/create-org-dialog.component.tsx',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_WORKSPACE_DOMAIN with the same default.',
  },
  {
    file: 'apps/console/components/editor-hint-cookie.component.tsx',
    count: 2,
    reason:
      'AGL-2197 — `aglyn.io` stays as an Aglyn alias apex, included ONLY while WORKSPACE_DOMAIN is still ours.',
  },
  {
    file: 'apps/console/components/org-switcher-nav.component.tsx',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_WORKSPACE_DOMAIN with the same default.',
  },
  {
    file: 'apps/console/constants/cookie-inventory.ts',
    count: 3,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL, NEXT_PUBLIC_WORKSPACE_DOMAIN and NEXT_PUBLIC_TENANT_DOMAIN; the three literals are their defaults. This registry feeds the Cookie Policy, so a self-hosted deployment must be able to name its OWN surfaces rather than publish a compliance document naming Aglyn hosts (AGL-2412).',
  },
  {
    file: 'apps/console/constants/docs-links.ts',
    count: 1,
    reason:
      'DOCS_BASE_URL — the ONE reader of NEXT_PUBLIC_DOCS_ORIGIN (and the ' +
      'legacy NEXT_PUBLIC_AGLYN_DOCS_URL); the literal is its default. ' +
      'Assist citations re-export it rather than reading again (AGL-2014).',
  },
  {
    file: 'apps/console/constants/workspace-domain.ts',
    count: 1,
    reason:
      'WORKSPACE_DOMAIN — the console reader of NEXT_PUBLIC_WORKSPACE_DOMAIN.',
  },
  {
    file: 'apps/docs/docusaurus.config.ts',
    count: 1,
    reason:
      'Reader of DOCS_URL; the literal is its default (a docs build, not runtime).',
  },
  {
    file: 'apps/docs/src/components/PdfGuides.tsx',
    count: 1,
    reason:
      'schema.org publisher url for Aglyn\'s own setup guides (docs build, not runtime).',
  },
  {
    file: 'apps/docs/src/data/pdf-guides.ts',
    count: 1,
    reason:
      'Address of the setup-guide PDFs in Aglyn\'s own org media library, so they rank under aglyn.com (docs build, not runtime).',
  },
  {
    file: 'apps/tenant/app/[host]/[scheme]/[[...slug]]/site-analytics.tsx',
    count: 1,
    reason:
      'AGL-1731. CONSOLE_ORIGIN — reader of NEXT_PUBLIC_CONSOLE_URL, the same ' +
      'variable and the same default as the three other tenant-runtime ' +
      'readers, and documented as such under `NEXT_PUBLIC_CONSOLE_URL` in ' +
      'apps/docs/docs/developers/self-hosting.md. It is the campaign-hop ' +
      'ALLOWLIST, not a destination: the one origin whose links get a ' +
      '`utm_*` put on them, so widening it is what would leak. ' +
      '`utm-forwarding.ts` itself writes no host and invents no default ' +
      "— it normalises the caller's origin and returns a no-op uninstaller " +
      'when that yields nothing, so an operator who configures the variable ' +
      'to their own console never reaches this literal, and one who sets it ' +
      'empty gets forwarding switched off rather than links decorated toward ' +
      'us. Landed unlisted in 9e1ade2fc, which left this ratchet red on main.',
  },
  {
    file: 'apps/tenant/app/[host]/admin-bar/admin-bar-slot.tsx',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL; the literal is its default.',
  },
  {
    file: 'apps/tenant/app/api/api-catalog/route.ts',
    count: 1,
    reason:
      'AGL-2750, lowered from 2 by AGL-4225: the console origin now comes from ' +
      '`platformConsoleOrigin()` (the MCP entry needs the same origin the sign-in ' +
      'documents use), so only the NEXT_PUBLIC_DOCS_ORIGIN default is left here. ' +
      'Originally: readers of NEXT_PUBLIC_CONSOLE_URL and NEXT_PUBLIC_DOCS_ORIGIN, ' +
      'whose literals are only their `||` defaults — case (a), the same shape and ' +
      'the same two variables as `api/edit-context/route.ts` below and the ' +
      "middleware's console redirect. Both are documented in `.env.selfhost.example` " +
      '(lines 69 and 595), so an operator who followed setup has already pointed ' +
      'them at their own console and docs, and the catalog this route publishes ' +
      'names those. What the literals cover is Aglyn own cloud, where neither ' +
      'variable is set on the `aglyn-tenant` project.',
  },
  {
    file: 'apps/tenant/app/api/edit-context/route.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_CONSOLE_URL; the literal is its default.',
  },
  {
    file: 'apps/tenant/middleware.ts',
    count: 10,
    reason:
      'Vercel-only host routing gated on IS_VERCEL, plus the NEXT_PUBLIC_CONSOLE_URL default. The edge bundle cannot import TENANT_APEX; a self-host serves its apex through the AGLYN_TENANT_HOST_CNAME branch above it. Widening that to a wildcard is AGL-2202.',
  },
  {
    file: 'apps/tenant/utils/edit-hint-cookies.ts',
    count: 2,
    reason:
      'consoleReturnAllowlist (shared by the edit-hint set and clear bounces) prefers NEXT_PUBLIC_CONSOLE_URL and falls back to our two console origins ONLY when nothing is configured (AGL-2016).',
  },
  {
    file: 'libs/aglyn/src/lib/app-utils/docs-help.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_DOCS_ORIGIN; the literal is its default.',
  },
  {
    file: 'libs/shared/util/email/src/lib/email-media-src.ts',
    count: 1,
    reason:
      "The email mirror of TENANT_APEX. `shared-util-email` is tagged scope:shared and cannot import @aglyn/aglyn, so the copy is structural; apps/console/specs/email-media-src-drift.spec.ts holds the two to the same answer, including under a configured apex.",
  },
  {
    file: 'libs/shared/util/email/src/lib/platform-sending-domain.ts',
    count: 1,
    reason:
      "`tenantWebApex()` — the mail layer's reader of NEXT_PUBLIC_TENANT_DOMAIN, and the literal is only its `||` default. The same structural copy as email-media-src.ts above and for the same reason: `shared-util-email` is tagged scope:shared and cannot import TENANT_APEX from @aglyn/aglyn. The mail apex built on it is separately configurable through AGLYN_TENANT_MAIL_APEX and defaults to `mail.{web apex}`, so an operator who sets the tenant domain gets a sending namespace inside their own zone rather than inside ours; platform-sending-domain.spec.ts holds this function to the configured value, so the default cannot become the answer for a deployment that set one.",
  },
  {
    file: 'libs/aglyn/src/lib/app-utils/tenant-apex.ts',
    count: 1,
    reason:
      'TENANT_APEX — the one reader of NEXT_PUBLIC_TENANT_DOMAIN; the literal is its default.',
  },
  {
    file: 'libs/aglyn/src/lib/app-utils/media-ref.ts',
    count: 3,
    reason:
      'First-party media hosts. NOT a bare list: `operatorFirstPartyApexes()` merges the operator TENANT_APEX, console host and workspace domain into it, so an operator\'s own hosts are first-party too. This is the pattern the others should copy.',
  },
  {
    file: 'libs/aglyn/src/lib/app-utils/platform-brand.ts',
    count: 3,
    reason:
      'PLATFORM_SUPPORT_URL — last fallback after the operator support ' +
      'address. Plus PLATFORM_HOME_URL, the badge destination, whose literal ' +
      'is reached ONLY when `isAglynOperatedBrand()` — a renamed self-host ' +
      'deployment resolves it to null and gets an unlinked badge rather than ' +
      'a link advertising us on its own customers\' sites. Plus ' +
      'PLATFORM_EMAIL_LOGO_URL (AGL-3322), the wordmark at the head of the ' +
      'platform\'s own system email, gated the same way: a renamed ' +
      'deployment reads NEXT_PUBLIC_PLATFORM_EMAIL_LOGO_URL or draws its ' +
      'product name as text, never our logo.',
  },
  {
    file: 'libs/aglyn/src/lib/app-utils/published-legal-pages.ts',
    count: 1,
    reason:
      'LEGAL_ORIGIN — the one reader of NEXT_PUBLIC_OPERATOR_LEGAL_ORIGIN. ' +
      "The console's constants/shared.ts imports this rather than reading " +
      'the variable a second time (AGL-2014).',
  },
  {
    file: 'libs/aglyn/src/lib/foundation/constants/_internal.ts',
    count: 1,
    reason:
      'The startup banner Apache-2.0 authorship line, which points at the software itself rather than at the operator. Deliberate — the support line beside it IS operator-driven.',
  },
  {
    file: 'libs/besigner/feature/designer/src/lib/utils/docs-help.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_DOCS_ORIGIN; the literal is its default.',
  },
  {
    file: 'libs/shared/util/email/src/lib/system-email-catalog.ts',
    count: 2,
    reason:
      'SAMPLE_CONSOLE_ORIGIN, the default for the staff email-designer preview. The ten literal samples build on it (AGL-2202), and SAMPLE_SUPPORT_URL stopped being a literal of its own when the support entry point became a console route (AGL-3262) — it is now that origin plus `/support`, so an operator who sets NEXT_PUBLIC_CONSOLE_URL gets their own console in the sample. The second is SAMPLE_DOCS_ORIGIN (AGL-3692), the `||` default of NEXT_PUBLIC_DOCS_ORIGIN for the getting-started emails\' docs-link SAMPLES only; `shared-util-email` may not import the console\'s DOCS_BASE_URL, and the real send fills those links from DOCS_BASE_URL, so an operator who sets the variable gets their own docs in both.',
  },
  {
    file: 'libs/shared/util/next/src/lib/use-continue-url.ts',
    count: 1,
    reason:
      'Shared-lib reader of NEXT_PUBLIC_WORKSPACE_DOMAIN; cannot import the console constant.',
  },
  {
    file: 'libs/tenant/data/admin/src/lib/server/platform-domain-names.ts',
    count: 3,
    reason:
      'RESERVED_DOMAIN_SUFFIXES — a BLOCKLIST of names nobody may claim as a custom console or site domain. Naming our own there is correct in both deployment shapes, and the SELF-HOST apex is covered separately by reading TENANT_APEX at call time rather than by adding it here (AGL-1430). Moved out of console-domains.ts so both domain surfaces read one list.',
  },
  {
    file: 'libs/tenant/data/admin/src/lib/server/workspace-domains.ts',
    count: 1,
    reason:
      'The server-side twin of WORKSPACE_DOMAIN — same env, same default.',
  },
  {
    file: 'tools/deploy/verify-production-aliases.mjs',
    count: 4,
    reason:
      'Verifies Aglyn own Vercel aliases after a promotion. Meaningless anywhere else and never shipped.',
  },
  {
    file: 'tools/e2e/starter-root-wire.mjs',
    count: 1,
    reason:
      'An e2e assertion message naming the host the tenant must NOT redirect to.',
  },
  {
    file: 'tools/lint-rules/no-remote-image-service.mjs',
    count: 2,
    reason:
      'A lint rule\'s first-party host list. Build-time only, never shipped, and additive.',
  },
  {
    file: 'tools/marketing/verify-applier.mjs',
    count: 1,
    reason:
      "AGL-2922. The blog-copy link checker, and the literal is the SUBJECT of " +
      "the check rather than a destination. `DOCS_ORIGIN` is the prefix that " +
      "tells an Aglyn docs link apart from a marketing route; the only thing " +
      "done with it is `href.slice()` and then `existsSync` against " +
      "`apps/docs/docs/<page>.md` in this repo. The file opens no socket and " +
      "spawns nothing, so no deployment resolves anything through it. Same " +
      "shape as check-external-facts.mjs above: a build harness, never shipped " +
      "and never imported by an app, whose whole job is verifying Aglyn's own " +
      "published surfaces. Parameterizing the host would empty it of meaning, " +
      "because the pages these decks link to are ours by construction — a " +
      "self-hoster has no `tools/marketing/blog-copy` and never runs it. " +
      "⚠️ A grep of this file finds TWO `aglyn.com`; this guard measures ONE. " +
      "The second is the sitemap URL in the docblock above LIVE_ROUTES, which " +
      "`stripComments` removes by design, so the prose recording a decision " +
      "cannot pass for the decision. Do not raise this to 2 to match a grep: " +
      "the comparison is exact and an inflated count fails exactly as a " +
      "missing row does. If it ever legitimately measures 2, the cause is a " +
      "COMMENT BOUNDARY, not a new hard-coding: `stripComments` pairs `/*` " +
      "with the NEXT `*/`, so adding or removing a block comment anywhere " +
      "above LIVE_ROUTES can re-pair the boundary and expose the sitemap URL " +
      "to the scan — the mechanism that had lib/firewall-posture.mjs reading " +
      "1 where five literals had never moved (AGL-2716). Read the boundary " +
      "before you touch the number.",
  },
  {
    file: 'tools/plugin-loader/origin/api/load.mjs',
    count: 3,
    reason:
      'The CONSOLE_ORIGIN / TENANT_APEX defaults, which PLUGIN_LOADER_CONSOLE_URL and PLUGIN_LOADER_TENANT_DOMAIN override (AGL-2196).',
  },
  {
    file: 'tools/scripts/lib/gated-media-backfill.mjs',
    count: 3,
    reason:
      'AGL-2814. An operator backfill run against the platform\'s own production after the ' +
      'gated-media fix, never shipped in a build. The apexes mirror FIRST_PARTY_APEXES in ' +
      'media-ref.ts so it recognizes the platform\'s own stored media URLs.',
  },
  {
    file: 'tools/scripts/backfill-subdomain-redirects.mjs',
    count: 1,
    reason:
      'Reader of AGLYN_TENANT_APEX; the literal is its default.',
  },
  {
    file: 'tools/scripts/check-contact-addresses.mjs',
    count: 3,
    reason:
      "AGL-2400. The contact-address guard's own output: two verdict strings " +
      'naming the domain it swept, and the Groups admin URL ' +
      '(`groups.google.com/a/aglyn.com/g/<name>/members`) printed in the ' +
      'remediation hint, which is an instruction to a human, not a fetch. ' +
      'The script makes NO network call of any kind — deliberately, so it ' +
      'needs no credential — so it cannot reach our infrastructure from ' +
      "anyone's deployment, which is the AGL-2124 failure this ratchet " +
      'exists to prevent. Internal CI guard over this repo\'s tracked files; ' +
      'a self-hoster never runs it. Landed unlisted in 94b6a011c, which left ' +
      'this ratchet red on main.',
  },
  {
    file: 'tools/scripts/check-legal-index-dates.mjs',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_OPERATOR_LEGAL_ORIGIN; the literal is its ' +
      'default. Internal tool — a self-hoster runs it against their own ' +
      'origin.',
  },
  {
    file: 'tools/scripts/check-personal-identifiers.mjs',
    count: 1,
    reason:
      "The personal-identifier guard's own remediation advice: one string " +
      'telling a developer to keep the domain on a fixture address while ' +
      'changing the local-part to a role account. Never a constructed URL, ' +
      'and a build tool that is never shipped — a self-hoster runs it ' +
      'against their own tree.',
  },
  {
    file: 'tools/scripts/check-week-one-preflight.mjs',
    count: 11,
    reason:
      "Aglyn's own launch-week pre-flight (AGL-1617). Never shipped and never imported by an app: it reads OUR five live legal pages and the five demo hosts by name, because the thing it checks IS our launch. A self-hoster has no use for it, so there is nothing here to make configurable. The twelfth occurrence was the shared drive's mount path, which named a workstation account rather than a host and now comes from AGLYN_DRIVE_MOUNT.",
  },
  {
    file: 'tools/scripts/check-retired-colours.mjs',
    count: 1,
    reason:
      'Reader of a base-URL argument; the literal is its default. Internal tool.',
  },
  {
    file: 'tools/scripts/prove-site-import-edge.mjs',
    count: 1,
    reason:
      "Internal proof of Aglyn's own tenant firewall rule (AGL-4085); the literal is its default URL. It must hit a host the platform serves.",
  },
  {
    file: 'tools/scripts/lib/site-import-edge-proof.mjs',
    count: 5,
    reason:
      "The proof's host check (AGL-4085): the secret may only be sent to aglyn.com or a <name>.aglyn.app the tenant project serves, so it names them.",
  },
  {
    file: 'tools/scripts/generate-blog-covers.mjs',
    count: 1,
    reason:
      'Renders Aglyn own marketing blog covers. Internal tool.',
  },
  {
    file: 'tools/scripts/publish-pricing-site-care-project-prices.mjs',
    count: 1,
    reason:
      "Publishes the Site Care project price list onto Aglyn's own marketing /pricing screen; the literal is the console preview link it prints when done. Internal tool, never shipped to a self-host operator.",
  },
  {
    file: 'tools/scripts/lib/provisioned-mailboxes.mjs',
    count: 22,
    reason:
      'AGL-2400. The registry of which @aglyn.com addresses are provisioned ' +
      'to RECEIVE mail: sixteen intake addresses, one sender, and five ' +
      'inside the `UNVERIFIED_PROVISIONING` provenance rows (one of which ' +
      'is `docs.aglyn.com/trust`, naming the page that publishes `help@`). ' +
      'These literals are the SUBJECT of the comparison, not a destination — ' +
      'the file constructs no URL, makes no network call, and is imported ' +
      'only by check-contact-addresses.mjs and its node:test suite. Nothing ' +
      'here is configurable because there is nothing to configure: the list ' +
      "answers 'which addresses has Aglyn provisioned', so parameterising it " +
      'would empty it of meaning. A self-hoster who forks and wants the same ' +
      'guard over their own addresses replaces the list, exactly as with ' +
      'lib/uptime-targets.mjs. ' +
      "⚠️ The sweep's own domain is hardcoded a 23rd time in `ADDRESS_RE`, " +
      'which this ratchet cannot see: the source reads `aglyn\\.com` and the ' +
      "backslash defeats AGLYN_HOST's literal dot. Recorded so a future " +
      'reader is not misled into thinking 22 is the whole story. Landed ' +
      'unlisted in 94b6a011c, which left this ratchet red on main.',
  },
  {
    file: 'apps/zapier/lib/api.js',
    count: 1,
    reason:
      "AGL-3643. `DEFAULT_API_URL`, `'https://app.aglyn.com/api'`, is the `||` DEFAULT of the Zapier app's `AGLYN_API_URL` and nothing else reads the literal — the `@aglyn/cli` row's shape. The app runs on Zapier's platform under the operator's own Zapier developer account, never in an Aglyn deployment; a self-hoster who publishes it sets `AGLYN_API_URL` (`zapier env:set`) to their own console and the literal is never evaluated. No tenant site's runtime reaches it.",
  },
  {
    file: 'libs/cli/src/lib/cli.ts',
    count: 2,
    reason:
      "AGL-2717. Two literals in the published `@aglyn/cli`, and neither is a host a self-hoster's deployment resolves. (1) `'https://app.aglyn.com/api/v1'` is the `??` DEFAULT of `AGLYN_API_URL` and nothing else reads it — the shape this allowlist's own guidance names as belonging here — so an operator points that variable, or `--base`, at their own instance and the literal is never evaluated. (2) `(+https://aglyn.com)` is the contact URL inside this client's own User-Agent, which is correct however the client is pointed: a self-hoster running `@aglyn/cli` is running OUR tool, and the operator of a site it fetches needs somewhere to complain about the tool rather than about the instance. Neither is reachable by a tenant site's runtime; this file ships only in the CLI package.",
  },
  {
    file: 'tools/scripts/lib/firewall-posture.mjs',
    count: 5,
    reason:
      "Five `serves` / `why` labels naming which Aglyn-operated Vercel project a posture row is about: the tenant's '*.aglyn.app and their custom domains', 'docs.aglyn.com', 'app.aglyn.com', 'plugins.aglyn.com' and the plugin loader's 'plugins.aglyn.com/load'. Internal ops tool: it asserts the WAF configuration of Aglyn's OWN Vercel projects through the Vercel API, so a self-hoster has nothing for it to check and never runs it. Every one is report text for a human reading the output, not an input to any behaviour. ⚠️ THE PREVIOUS COUNT OF 1 WAS AN ARTIFACT, not a ratchet (corrected 2026-09-09, AGL-2716). It claimed 'RATCHETED 5 -> 1 … the AGL-2483 pass moved the other four into prose that stripComments removes'. The four were never moved: `stripComments` pairs `/*` with the NEXT `*/` non-greedily, and a comment boundary in that file happened to span these four CODE lines and swallow them. Adding an unrelated block comment re-paired the boundary and all five reappeared at once — the same four, still in code, never having gone anywhere. The ratchet compares EXACTLY, so a decrease fails too; if these ever genuinely go away, lower the count and say what removed them.",
  },
  {
    file: 'tools/scripts/lib/stripe-webhook-health.mjs',
    count: 1,
    reason:
      'Reader of STRIPE_WEBHOOK_URL, the same variable the console health route honours; the literal is its default (AGL-2202).',
  },
  {
    file: 'tools/scripts/lib/uptime-targets.mjs',
    count: 2,
    reason:
      "The uptime probe's two default targets, moved out of probe-uptime.mjs so a test can read them without firing a production sweep (AGL-1617). Overridable on the command line and by CONSOLE_BASE_URL / TENANT_BASE_URL. Internal tool.",
  },
  {
    file: 'tools/scripts/lib/front-door.mjs',
    count: 2,
    reason:
      "The front-door probe's two canary origins — the published-site canary on the tenant apex, and Aglyn's own marketing home on the custom-domain path (AGL-2709). Same shape and same reasoning as lib/uptime-targets.mjs beside it: the defaults of `frontDoorPlan`, overridable per canary on probe-uptime.mjs's command line, which is how the test drives them at localhost. Internal ops tool — it asks whether AGLYN's own front doors answer, so a self-hoster has nothing here for their deployment to resolve and never runs it.",
  },
  {
    file: 'tools/scripts/reap-plugin-artifacts.mjs',
    count: 1,
    reason:
      'Reader of CONSOLE_BASE_URL; the literal is its default.',
  },
  {
    file: 'tools/scripts/reconcile-workspace-domains.mjs',
    count: 2,
    reason:
      'Internal ops script against Aglyn production; one occurrence is a reader of NEXT_PUBLIC_WORKSPACE_DOMAIN.',
  },
  {
    file: 'tools/scripts/reverify-plugin-versions.mjs',
    count: 1,
    reason:
      'Reader of CONSOLE_BASE_URL; the literal is its default.',
  },
  {
    file: 'libs/aglyn/src/lib/app-utils/tenant-dns-targets.ts',
    count: 1,
    reason:
      'Reader of NEXT_PUBLIC_AGLYN_TENANT_HOST_CNAME; the literal is its default. The console card, the DNS check and the domains plugin all read it here (AGL-3963).',
  },
  {
    file: 'libs/plugins/domains/src/lib/server/domain-connect/config.ts',
    count: 1,
    reason:
      "AGL-3963. The Domain Connect provider id Aglyn's own templates are published under — an identifier in the DNS providers' template catalog, not a host any deployment resolves — and the default of `DOMAIN_CONNECT_PROVIDER_ID`, which nothing else reads. A self-host operator publishes templates under their own id and sets the variable; until they also set `DOMAIN_CONNECT_PRIVATE_KEY`, one-click DNS is off and the id is never sent.",
  },
  {
    file: 'tools/scripts/domain-connect-key.mjs',
    count: 1,
    reason:
      "AGL-3963. Operator-only tooling that makes the Domain Connect signing key and prints, or with `--publish` writes, its public-key TXT records. The literal is the default of `--zone` / `DOMAIN_CONNECT_PUB_KEY_DOMAIN`, the zone Aglyn's templates name as `syncPubKeyDomain`; an operator passes their own. Ships in no app or server.",
  },
]

function trackedSourceFiles(): string[] {
  return execFileSync('git', ['ls-files', 'apps', 'libs', 'cloud', 'tools'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((file) => SOURCE.test(file))
    .filter((file) => !NOT_A_TEST.test(file))
    .filter((file) => !GENERATED.test(file))
}

/**
 * file → the surviving occurrences themselves, comments removed.
 *
 * The matched strings are kept, not just tallied, so a failure can name the
 * literals it found. `count` is `.length`, so what the message prints and what
 * the assertions compare are the same measurement — a message that computed
 * the count a second way could tell an author to paste a number that then
 * fails (`feedback_a_green_check_only_proves_what_it_reads`).
 *
 * Deliberately NOT line numbers: `stripComments` collapses each block comment
 * to a single space, so positions in the stripped text do not correspond to
 * lines in the file, and printing them would send authors to the wrong line.
 */
function observed(): Map<string, string[]> {
  const found = new Map<string, string[]>()
  for (const file of trackedSourceFiles()) {
    let source: string
    try {
      source = readFileSync(resolve(REPO_ROOT, file), 'utf8')
    } catch {
      continue
    }
    const matches = stripComments(source).match(AGLYN_HOST)
    if (matches?.length) found.set(file, matches)
  }
  return found
}

/**
 * ## Why the remedy is in the output
 *
 * On 2026-08-24 this ratchet went red on `main` three times in one working
 * day, alongside `check:hardcoded-colours` and `check:brand-literals` once
 * each — five reds, every one the same shape: a file landed, its row was
 * missing, and the author found out from CI. The guard was right every time.
 * What cost the round trip is that its output named a path and stopped, so the
 * author still had to find this file, work out how the count is measured, and
 * guess the shape of a row.
 *
 * `remedy()` in tools/scripts/lib/ratchet-baseline.mjs gave the two ratchet
 * SCRIPTS exactly this (AGL-2486). This spec is jest, not one of those
 * scripts, so it did not get the treatment; this is the equivalent.
 *
 * ## What it deliberately does NOT do
 *
 * It prints the measured count, and it does not print a reason. The stub it
 * emits — `reason: 'WHY.'` — is a syntactically valid row that this file's
 * FIRST assertion rejects, because a reason is the only part of the decision a
 * measurement cannot make. Pasting the row unchanged trades one red for
 * another rather than buying silence.
 *
 * And nothing here relaxes a comparison. Each assertion still fails on exactly
 * the set it failed on before; the message is derived from that same set.
 *
 * ## Why the rows are ALSO written to stderr
 *
 * Jest indents by four spaces both the `received` string of a diff and
 * anything sent through `console`, so a row printed either way is not
 * paste-able as it stands — which defeats the point of printing a row.
 * `process.stderr.write` is the one path jest passes through untouched
 * (measured, not assumed), so `report()` echoes just the rows there, at column
 * zero. The reasoning stays in the assertion, where it survives anywhere only
 * the failure is reported; only the mechanical part is duplicated.
 */
const SPEC_PATH = 'libs/aglyn/src/lib/app-utils/selfhost-hardcoded-hosts.spec.ts'

/** The paste-able row, with the count measured by `observed()` itself. */
function allowRow(file: string, count: number): string {
  return `  {\n    file: '${file}',\n    count: ${count},\n    reason: 'WHY.',\n  },`
}

/** The question a row is an answer to. Both remedies end with it. */
const DECIDE =
  '\nA row is a DECISION, not a formality. Settle which of these is true:\n' +
  '  (a) operator-only build/CI/ops code a self-hoster never runs, or a\n' +
  '      reader of an env var whose literal is only its `??` default — then\n' +
  '      a row is right, and the reason records WHICH of those it is; or\n' +
  "  (b) it constructs something a self-hoster's own deployment resolves —\n" +
  '      then do NOT add a row. Make it configurable in the\n' +
  "      `process.env['NEXT_PUBLIC_…'] ?? 'literal'` shape the entries above\n" +
  '      describe, and the occurrence stops being a hard-coding.\n' +
  '\nAglyn is Apache-2.0 and self-hostable, so a hardcoded Aglyn host in code a\n' +
  'third party runs makes THEIR deployment reach OUR infrastructure. A docs\n' +
  "build once defaulted to Aglyn's GA4 property, error collector and health\n" +
  "endpoints, so a third party's build reported their readers to us and showed\n" +
  'our uptime as theirs (AGL-2124).\n'

function unlistedRemedy(files: Array<[string, string[]]>): string {
  return (
    `\n${files.length} file(s) hard-code an Aglyn hostname with no allowlist entry:\n\n` +
    files
      .map(
        ([file, hits]) =>
          `  ${file}\n      ${hits.length} occurrence(s): ${[...new Set(hits)].sort().join(', ')}`,
      )
      .join('\n') +
    `\n\nIf they belong, add these rows to ALLOWED in\n  ${SPEC_PATH}\n\n` +
    files.map(([file, hits]) => allowRow(file, hits.length)).join('\n') +
    '\n\nThe counts are MEASURED by this spec — paste them as they stand, and do\n' +
    'not adjust one to make a red green; that is the failure this guard exists\n' +
    "to catch. The reason is a stub on purpose: it fails this file's first\n" +
    'assertion until you replace it, because that sentence is the guard.\n' +
    DECIDE
  )
}

function driftRemedy(rows: Array<[string, number, number]>): string {
  return (
    `\n${rows.length} allowlisted file(s) no longer match their recorded count:\n\n` +
    rows
      .map(([file, allowed, count]) => `  ${file}\n      allowed ${allowed}, found ${count}`)
      .join('\n') +
    `\n\nCorrect the count — and the reason with it — in\n  ${SPEC_PATH}\n\n` +
    rows.map(([file, , count]) => allowRow(file, count)).join('\n') +
    '\n\n⚠️ A DECREASE fails too, deliberately: an allowance nobody tightens stops\n' +
    'describing the file it guards (AGL-2483). If occurrences went away, lower\n' +
    'the count and say in the reason what removed them.\n' +
    '⚠️ An INCREASE is a NEW hard-coding in a file that was already allowed —\n' +
    'which is exactly how the fourth copy of the tenant apex got in. Raising the\n' +
    'number is the last step, not the first.\n' +
    DECIDE
  )
}

function staleRemedy(files: string[]): string {
  return (
    `\n${files.length} allowlist entry(ies) no longer describe anything:\n\n` +
    files.map((file) => `  ${file}`).join('\n') +
    `\n\nThe file no longer hard-codes an Aglyn hostname (or no longer exists).\n` +
    `Delete its row from ALLOWED in\n  ${SPEC_PATH}\n\n` +
    'A stale row is a standing permission nobody is using, and it is what makes\n' +
    'the next hard-coding in that file invisible. Deleting it is the whole fix.\n'
  )
}

/**
 * Echo the paste-able rows at column zero, then hand the message back to be
 * asserted on.
 *
 * Returns `message` unchanged, so the caller's assertion is still `toBe('')`
 * over a string that is non-empty on exactly the same condition as the array
 * it came from — the echo is output, never a branch in the detection.
 */
function report(message: string, paste = ''): string {
  if (message && paste) {
    process.stderr.write(
      `\n──── paste into ALLOWED in ${SPEC_PATH} ────\n\n` +
        `${paste}\n\n` +
        '──── then replace every `WHY.` with the reason ────\n\n',
    )
  }
  return message
}

describe("Aglyn's own hostnames in runtime code (self-host ratchet)", () => {
  const found = observed()
  const allowed = new Map(ALLOWED.map((entry) => [entry.file, entry.count]))

  it('every allowlist entry states a reason', () => {
    const unreasoned = ALLOWED.filter((entry) => entry.reason.trim().length <= 20)
      .map((entry) => `  ${entry.file}\n      reason is ${entry.reason.trim().length} chars`)
      .sort()
    expect(
      report(
        unreasoned.length
          ? `\n${unreasoned.length} allowlist entry(ies) carry no reason:\n\n` +
              unreasoned.join('\n') +
              '\n\nA row without a sentence is a count with nobody behind it, and a\n' +
              "stub reason is what this spec's remedy prints precisely so that it\n" +
              'cannot be pasted into silence. Write why the hostname may stay — the\n' +
              'measurement cannot answer that.\n' +
              DECIDE
          : '',
      ),
    ).toBe('')
  })

  it('no file hard-codes an Aglyn hostname without an allowlist entry', () => {
    const unlisted = [...found]
      .filter(([file]) => !allowed.has(file))
      .sort(([a], [b]) => a.localeCompare(b))
    expect(
      report(
        unlisted.length ? unlistedRemedy(unlisted) : '',
        unlisted.map(([file, hits]) => allowRow(file, hits.length)).join('\n'),
      ),
    ).toBe('')
  })

  it('no allowlist entry is stale — every listed file still has one', () => {
    const stale = [...allowed.keys()].filter((file) => !found.has(file)).sort()
    expect(report(stale.length ? staleRemedy(stale) : '')).toBe('')
  })

  it('no allowlisted file gained an occurrence', () => {
    const drifted = [...found]
      .filter(([file, hits]) => allowed.has(file) && allowed.get(file) !== hits.length)
      .map(([file, hits]): [string, number, number] => [
        file,
        allowed.get(file) as number,
        hits.length,
      ])
      .sort(([a], [b]) => a.localeCompare(b))
    expect(
      report(
        drifted.length ? driftRemedy(drifted) : '',
        drifted.map(([file, , count]) => allowRow(file, count)).join('\n'),
      ),
    ).toBe('')
  })
})
