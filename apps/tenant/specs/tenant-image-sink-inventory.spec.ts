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
 * The tenant image-sink inventory is DERIVED from the repo, not remembered
 * (AGL-1725).
 *
 * An image sink is any line on the published render path that turns a stored
 * string into a URL a browser — or a crawler, or an inbox, or an OS install
 * prompt — will fetch. Every one of them is a third-party host learning a
 * VISITOR's IP and a `Referer` naming our customer's site, and the visitor is
 * not our user and has no channel to tell us. That is the whole reason this
 * issue outranks its console twin (AGL-1701).
 *
 * ## Why a guard and not a list
 *
 * AGL-1725 has been re-swept by hand three times — 2026-08-14, 08-17 and
 * 08-20 — and every sweep found the previous list wrong. Not wrong at the
 * edges: the 08-20 pass found four sinks recorded as unguarded that had been
 * fixed weeks earlier, a fifth commit against the issue the body never
 * mentioned, and a count of "26 remaining" that was really 11. The prose in
 * `security-origins.js` still says "28 image sinks" and that number has not
 * been true since. A list of sinks maintained by remembering to update it is
 * the thing this codebase demonstrably cannot do.
 *
 * So the population is swept off the source tree on every run and compared,
 * in BOTH directions, against the declarations below. A new sink fails the
 * build. A sink that goes away fails the build. A sink that moves between
 * guard classes fails the build.
 *
 * ## The unknown case FAILS
 *
 * There is no "probably fine" branch. A file that matches a marker and is not
 * declared is a red build with one decision to make, and the decision has to
 * be written down as a reason, not as a classification alone. That is the
 * `host-content-media-coverage.spec.ts` shape (AGL-1867), for the same reason:
 * the dangerous mistake is not a wrong entry, it is a MISSING one, and nothing
 * about the running code can notice a missing one.
 *
 * ## What this guard does NOT claim
 *
 * It does not claim the classifications are correct — a human wrote those. It
 * claims that every sink has one, that no sink is outside the inventory, and
 * that changing a file's sink population forces somebody to look again. It
 * also cannot see a sink whose marker it has no pattern for; the
 * non-emptiness floor in the first case is the only defence against a marker
 * list that has quietly stopped matching, and it is a floor, not a proof.
 *
 * FORCED RED, both directions, before this was committed. See the report on
 * AGL-1725 for the exact runs.
 */

import { readFileSync, readdirSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const REPO_ROOT = resolve(__dirname, '../../..')

/**
 * Everything that can put an image URL on a published tenant page.
 *
 * `libs/aglyn` and `libs/aglyn-node-renderer` are in scope because the two
 * sinks this issue is named for live there and in `libs/plugins/mui`: the
 * author `<style>` block and the Styles-panel `sx`. `libs/plugins` is swept
 * WHOLE rather than plugin-by-plugin — a new plugin is exactly the event that
 * adds a sink nobody remembers to record, and a scope list of plugin names
 * would have to be maintained by the same memory this guard replaces.
 */
const SOURCE_ROOTS = [
  'apps/tenant/app',
  'apps/tenant/components',
  'libs/plugins',
  'libs/tenant',
  'libs/aglyn-node-renderer/src',
  'libs/aglyn/src',
]

/**
 * Built output and agent worktrees.
 *
 * `.claude` matters here in a way a `.next` bundle does not: a worktree is a
 * full second checkout of this repo, so a sink another agent is mid-way
 * through adding would be swept in as if it were committed, and this guard
 * would demand a classification for a line that does not exist on this branch.
 */
const SKIPPED_DIRECTORIES = new Set([
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nx',
  'coverage',
  'out',
  '.turbo',
  '.claude',
])

/**
 * The marker patterns, one line at a time.
 *
 * Deliberately syntactic rather than semantic. A precise sink detector would
 * have to resolve `src={someExpression}` back to its origin, which is a type
 * checker's job and would fail open on every indirection; these match the
 * SHAPE that emits an image, and the declaration below carries the judgement
 * about where the value came from.
 *
 * The count they produce is a fingerprint, not a semantic sink count: a
 * `<CardMedia component="img">` contributes one marker, and so does a
 * `<style>` block. What matters is that the number MOVES when the file's
 * image surface changes, which is the event that has to be noticed.
 */
const MARKERS: ReadonlyArray<readonly [string, RegExp]> = [
  // `<Box component="img">` / `<CardMedia component="img">` — MUI's form, and
  // the most common sink in the repo by a wide margin.
  ['element', /component=\s*(?:"img"|'img'|\{\s*['"]img['"]\s*\})/],
  // A bare `<img`, including the line-broken JSX form. `\b` and not `[\s/>]`:
  // the attribute usually starts on the NEXT line, so an end-of-line `<img`
  // is the normal case and matching it was not optional.
  ['element', /<img\b/],
  ['poster', /\bposter\s*=\s*\{/],
  // CSS `url()` reached through a style object — the collection cover's
  // `background-image`, and anything else composed the same way.
  ['css-url', /backgroundImage\s*:/],
  ['css-url', /\bbackground\s*:\s*[`'"][^`'"]*url\(/],
  // A raw `<style>` element is the sink no source-level allowlist can ever
  // see, which is this issue's headline. Matching the ELEMENT rather than the
  // author field means a new one — ours or an author's — has to be declared
  // either way, and "it is only our own constant CSS" becomes a claim written
  // down rather than assumed.
  ['author-css', /<style\b/],
  ['author-css', /sanitizeAuthorSx\s*\(/],
  // Out-of-band consumers: no browser, no CSP, so `img-src` structurally
  // cannot govern any of these however AGL-1726 is decided.
  ['metadata', /\bopenGraph\s*:/],
  ['metadata', /\btwitter\s*:\s*\{/],
  ['metadata', /rel=["']icon["']/],
  ['manifest', /\bicons\b\s*[:=]/],
  ['jsonld', /\bimage\s*:\s*[A-Za-z_$[]/],
  // A template token that renders a product or collection image into a
  // merchant's own page copy.
  ['token', /['"][a-zA-Z]+\.image['"]/],
  // Google Merchant feed.
  ['feed', /image_link/],
]

/**
 * How the value reaching the sink is constrained TODAY. Never a prediction,
 * never an intention — what the code does on this commit.
 */
type SinkGuard =
  /**
   * Routed through `resolveMediaSrc` / `siteRelativeMediaSrc` /
   * `absoluteMediaSrc`. That resolves the three stored generations of a media
   * reference and passes ANY other string through untouched — no scheme
   * check, no host check (`media-ref.ts`, and the docblock says it is
   * deliberate). So: an arbitrary host, including over `http:`.
   */
  | 'media-ref'
  /**
   * Additionally refuses a scheme with no defence — `isRefusedAuthorImageSrc`,
   * `sanitizeAuthorCss`, `sanitizeAuthorSx`, markdown-lite's `safeImageUrl`,
   * or the collection cover's own `https:`-or-relative regex. Host still open,
   * by AGL-1725's decision: the site owner is the controller for their own
   * visitors and hotlinking is an advertised feature.
   */
  | 'scheme-guard'
  /**
   * The stored string reaches the sink with NOTHING applied. This is the open
   * work, and the set of files carrying it is pinned exactly below so it can
   * neither grow nor shrink unnoticed.
   */
  | 'raw'
  /** A platform constant or platform-computed URL; no author string reaches it. */
  | 'platform'
  /**
   * Hands the stored string on to a consumer that resolves it. The resolver is
   * the sink; this line is a projection. Recorded rather than ignored because
   * "somebody downstream handles it" is exactly the assumption that has to be
   * re-checked when the downstream changes.
   */
  | 'projection'
  /**
   * Not a published tenant page — a console surface, the besigner, an email
   * body, a marketplace listing. The actor pair is AGL-1701's (our own user's
   * IP, a host their org chose), not this issue's (a stranger's IP).
   */
  | 'off-tenant'

interface DeclaredSinkFile {
  /** Marker hits this file is expected to produce. */
  readonly markers: number
  /**
   * The WEAKEST guard in the file, not a summary. A file with six resolved
   * sinks and one raw one is `raw` — that is the one that decides the risk,
   * and averaging it away is how a hole hides inside a mostly-fine file.
   */
  readonly guard: SinkGuard
  /** What reaches the sink, and why that is the guard it has. */
  readonly why: string
}

/**
 * Verified against `b432a5ed3` by reading every line, not by trusting the
 * previous sweep. Three corrections to the issue body are recorded in the
 * reasons below: the commerce storefront sinks are no longer raw (`9a517e5ec`
 * gave them `siteRelativeMediaSrc`), plugin stylesheets are a FOURTH raw-CSS
 * surface the inventory never named, and what remains raw is the out-of-band
 * set — JSON-LD, the merchant feed, the page tokens — not the storefront.
 */
const DECLARED: Readonly<Record<string, DeclaredSinkFile>> = {
  'apps/tenant/app/[host]/[scheme]/search/search-results.component.tsx': {
    markers: 1,
    guard: 'projection',
    why: 'A product result\'s photo on the site search page. The URL is resolved by resolveMediaSrc in libs/tenant/runtime/src/lib/site-search.ts (with the host id) from the product card\'s imageUrl or first mediaUrls entry, which the merchant set in the product editor.',
  },
  'apps/tenant/app/[host]/[scheme]/[[...slug]]/catch-all-client.tsx': {
    markers: 2,
    guard: 'media-ref',
    why: 'The white-label brand logo through resolveMediaSrc. Its <style> carries ELEMENT_HIDDEN_STYLE_TEXT, a build-time constant. The entry cover and the markdown body images moved to collection-fallback.tsx with the renderer that emits them (AGL-2706) — same two sinks, same resolver, one file along.',
  },
  'apps/tenant/app/[host]/[scheme]/[[...slug]]/collection-fallback.tsx': {
    markers: 2,
    guard: 'media-ref',
    why: 'The legacy collection renderer, split out of catch-all-client so its markdown parser is not on every page (AGL-2706): the entry cover and the markdown body images, both through resolveMediaSrc, exactly as they were. The body image is additionally scheme-checked at parse time by markdown-lite\'s safeImageUrl (AGL-1713); the cover is not.',
  },
  'apps/tenant/app/[host]/[scheme]/[[...slug]]/page.tsx': {
    markers: 15,
    guard: 'raw',
    why: 'og:image/twitter:image and Article.image go through resolveSocialImage → absoluteMediaSrc. The fifteenth marker is an entry\'s own share image (AGL-4292), the first source of the same resolveSocialImage call its cover already goes through. The author page adds three more of the same (AGL-2518/AGL-2689): the ProfilePage.mainEntity portrait through absoluteMediaSrc, and the head\'s own two sources — an author-supplied share card and the portrait it falls back to — through resolveSocialImage, all from an author record the customer wrote. The Product JSON-LD emits seededProduct.mediaUrls with no resolver at all, and a crawler fetches it with no browser and no CSP, so no img-src can ever cover it. The fourteenth marker is the sign-in visibility <style> (AGL-4231): SIGN_IN_VISIBILITY_STYLE, a constant in libs/aglyn/src/lib/app-utils/sign-in-visibility.ts built only from our own attribute names, so no author text and no image reaches it.',
  },
  'apps/tenant/app/[host]/admin-bar/admin-bar.tsx': {
    markers: 2,
    guard: 'media-ref',
    why: "The bar mounts only for an authenticated editor of this site, and its favicon is resolved by the edit-context route with the same resolver the layout's <link rel=icon> uses. Its <style> is BAR_CSS, ours.",
  },
  'apps/tenant/app/[host]/[scheme]/layout.tsx': {
    markers: 2,
    guard: 'media-ref',
    why: "The site favicon, the org brand favicon and its dark-tab partner (the brand profile's faviconDarkUrl, emitted as a second <link rel=icon> under prefers-color-scheme: dark — the one literal marker), the apple-touch-icons (AGL-3382) and the navigation loader logos, all through resolveMediaSrc since AGL-1407. The favicon and touch-icon sets are mapped from siteFaviconLinks / siteAppleTouchIconLinks in libs/aglyn/src/lib/app-utils/site-icon-set.ts (AGL-3484): each href is that resolved src, or the same src with an `?icon=` query naming a size our own CDN draws, so the set adds no host the resolver did not already admit. Site-relative is correct here: a page is present to resolve against. The second marker is the self-hosted theme-font `<style>` (AGL-3485): its @font-face rules are rebuilt from the theme's validated font fields and point at the site's own font route, never echoed from author text.",
  },
  'apps/tenant/app/[host]/[scheme]/aglyn-preview/preview-banner.tsx': {
    markers: 1,
    guard: 'platform',
    why: "The PREVIEW bar over a team-only preview of a site, page or unpublished entry (AGL-3205, AGL-4086). The one marker is the spacer's <style> (AGL-4152), which sets `:root{--aglyn-preview-bar-height:44px}` for muiAppBar's `overHero` offset: both halves are module constants in this file, PREVIEW_BAR_HEIGHT_VAR and BAR_HEIGHT_PX, and no prop reaches the template. The props the bar does take (status, publish time, sentence, console link) render as text and an <a href>, never into CSS, and the file has no url() anywhere, so nothing in it fetches an image.",
  },
  'apps/tenant/app/api/_legal-intake/chrome.ts': {
    markers: 1,
    guard: 'platform',
    why: 'The DMCA/counter-notice intake page chrome. PAGE_STYLE is a module constant in this file and no host document is read to build it.',
  },
  'apps/tenant/app/api/host/[hostId]/route.ts': {
    markers: 1,
    guard: 'projection',
    why: 'The host projection API hands seo.image on as stored; resolveSocialImage absolutizes it at the surface that renders it. Nothing is fetched here.',
  },
  'apps/tenant/app/api/locked/route.ts': {
    markers: 2,
    guard: 'media-ref',
    why: "The lockdown interstitial. Its <style> is inline constant CSS; its icon links (AGL-3382) are the site's seo.favicon/appIcon through resolveMediaSrc, with an `?icon=` size query when the src is our own CDN's (AGL-3484), emitted only for a bandwidth cap or containment, never for a lock.",
  },
  'apps/tenant/components/site-status-screen.component.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'The last-resort status screen renders brandLogoUrl out of the host-brand context, which the layout resolved before putting it there.',
  },
  'libs/aglyn-node-renderer/src/lib/components/leaf.tsx': {
    markers: 1,
    guard: 'scheme-guard',
    why: "node.sx is the Styles panel's output and backgroundImage is a first-class field there, so sanitizeAuthorSx scrubs it before the merge — never props.sx, which is our own components' styles.",
  },
  'libs/aglyn/src/lib/app-utils/agent-openapi.ts': {
    markers: 1,
    guard: 'platform',
    why: "Not a sink: the `icons` marker is the JSON SCHEMA that DESCRIBES the web app manifest's `icons[].src` member in `/openapi.json` (AGL-2722). It is a `{ type: 'string' }` under a property key, so the only thing this file emits for it is the word `src` in a published description. The manifest's real icon URLs are built by `buildSiteManifest` in `apps/tenant/utils/site-icons.ts` (AGL-3484), outside this sweep's roots: the resolved app icon, favicon or logo made absolute against the host's public origin, then `siteManifestIcons` in `site-icon-set.ts` appends an `?icon=` query naming a size our own CDN draws — no host the resolver did not already admit. No author string is read here and no URL is produced here.",
  },
  'libs/aglyn/src/lib/app-utils/seo-page-facts.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink: the `image:` marker is a `SeoImage` fact the SEO check reads off a page's node tree (AGL-2910, AGL-3501) — the stored src and its alt text, so a finding can name the image whose alt is missing. It is judged by seo-audit.ts in the console's SEO check and by the AI plugin's SEO jobs; nothing here renders the src or emits a URL on a tenant page.",
  },
  'libs/aglyn/src/lib/app-utils/docs-index.generated.ts': {
    markers: 3,
    guard: 'platform',
    why: "Not a sink: the docs search index (AGL-2939), generated by tools/scripts/generate-docs-help.mjs from apps/docs — our own help pages' headings and excerpts, three of which happen to read an `image:` marker inside prose (two about CSS `image: none`, one in the AI guides added for AGL-3660). No author string reaches it and no URL is produced here; it is read by the console's issue-report deflection and the assistant's grounding, never on a tenant page.",
  },
  'libs/aglyn/src/lib/app-utils/default-site.ts': {
    markers: 1,
    guard: 'platform',
    why: "The starter site's SEO (AGL-3497): the `image:` marker is `defaultSiteSeo`'s sharing image, `DEFAULT_SITE_IMAGES.hero.src` — a same-origin `/_static/starter/` path to a photo shipped in the tenant app's own public folder. provision-host.ts stores it as a new site's `seo.image`; from then on it is the owner's stored value, rendered through resolveSocialImage like any other. No author string reaches this file and no third-party host is named.",
  },
  'libs/plugins/commerce/src/lib/server/tap-to-pay-launch.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "Never on a tenant render: the planner behind the Tap to Pay on iPhone launch announcement (AGL-4061), run by staff from a console route. The `image` markers are the report's `image` flag (whether the email carries Apple's hero image) and its computation from `tapToPayLaunchMergeValues`; the image itself is a platform-configured hosted address that goes only into the EMAIL's HTML, which no site visitor's browser renders.",
  },
  'libs/plugins/commerce/src/lib/server/tap-to-pay-launch-admin.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Never on a tenant render: the console staff route that runs the Tap to Pay launch announcement (AGL-4061). The `image` marker is the run's audit row recording whether the email carried Apple's image; the email goes to workspace owners and admins, and no site page or visitor sees it.",
  },
  'libs/aglyn/src/lib/app-utils/screen-seo-update.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: `buildScreenSeoUpdate`, the pure rebuild of a page's stored `seo` map from an edit (AGL-1437), moved here from apps/console/constants/screen-seo.ts (which now only re-exports it, and is outside this sweep's roots) so the public API can save a page's search listing on the server (AGL-4235). Its callers are the besigner's Screen Properties SEO panel, the SEO card on the console's page view and the API's page-seo-write.ts. The marker is the `image: string` member of `ScreenSocialImageDraft`, the media reference a member picked in the console, carried into the map as stored. Nothing here renders or fetches it: the tenant head reads the stored `seo.image` through resolveSocialImage, which calls absoluteMediaSrc.",
  },
  'libs/tenant/data/admin/src/lib/server/api-v1-site-settings.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: `pageView`, a page as the public REST API returns it (AGL-4235), served only by the console app's /api/v1 route (and its /api/mcp tools) to an authenticated API caller with `pages:read` or `seo:write`. The marker is the page's `seo.image` returned as JSON exactly as stored; the API fetches nothing and no visitor's browser receives this response. On a published page that same stored value is resolved by resolveSocialImage (absoluteMediaSrc) in the tenant's page head before any browser requests it.",
  },
  'libs/tenant/data/admin/src/lib/server/api-v1-site-settings-description.ts': {
    markers: 2,
    guard: 'platform',
    why: "Not a sink: both `image:` markers are OpenAPI SCHEMA entries in `/openapi.json` (AGL-4235), the `image` member of the SiteSeo schema and of a Page's `seo` object, each a `nullableField(stringField(…))` whose only output is our own description text. Like agent-openapi.ts, no author string is read here and no URL is produced here.",
  },
  'libs/tenant/data/admin/src/lib/server/site-seo-write.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: `siteSeoView`, a site's search listing as the public REST API returns it (AGL-4235), served only by the console app's /api/v1 route (and its /api/mcp tools) to an authenticated API caller with `seo:read` or `seo:write`. The marker is the site's `seo.image` returned as JSON exactly as stored and read-only here (the write never touches it); no visitor's browser receives this response. On a published page the stored value is resolved by resolveSocialImage (absoluteMediaSrc) in the tenant's page head before any browser requests it.",
  },
  'libs/plugins/domains/src/lib/server/domain-connect/return-page.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the page a DNS provider sends the owner back to after one-click DNS (AGL-3963), served only by the domains plugin's console API route (`consoleApi` in plugins.config.json; the plugin registers no tenant surface). The marker is its inline <style>, a constant written in this file with no url() in it; no author or visitor string reaches it.",
  },
  'libs/plugins/design-studio/src/lib/components/preview.tsx': {
    markers: 3,
    guard: 'platform',
    why: "Design Studio's live preview (AGL-4288). Every image it shows comes from the site's own plugin storage: the template's artwork is read through `storage.readFile` and shown as a `blob:` URL made in the page (after recoloring an SVG), and a shopper's logos use `storage.fileUrl`, which is `pluginRecordFileUrl`'s same-origin `/api/plugin-storage/file?…` path. The `new Image()` src is one of those same URLs, drawn to a canvas for the cart picture. No stored author string is ever used as an image address, so no third-party host is reached.",
  },
  'libs/plugins/design-studio/src/lib/components/my-designs.tsx': {
    markers: 1,
    guard: 'platform',
    why: "The small picture beside each design in My Designs (AGL-4348). Its only src is `storage.fileUrl(record.id, line.previewFileId)`, which is `pluginRecordFileUrl`'s same-origin `/api/plugin-storage/file?…` path: the record and file ids are only query parameters of that path. A design with no stored picture draws an empty box. No stored author or visitor string is ever used as an image address, so no third-party host is reached.",
  },
  'libs/plugins/design-studio/src/lib/components/console/design-dialog.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "Never on a tenant render: the dialog that opens a design in the console, from an order line (AGL-4288) and from the Saved designs tab (AGL-4352). The img is the design's stored preview, through `storage.fileUrl` (the console's own `/api/plugin-storage/file` path), seen only by the site's team.",
  },
  'libs/plugins/design-studio/src/lib/components/console/saved-designs-list.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "Never on a tenant render: the small picture beside each design on the console's Saved designs tab (AGL-4352). Its only src is `storage.fileUrl(record.id, line.previewFileId)` (the console's own `/api/plugin-storage/file` path), seen only by the site's team.",
  },
  'libs/plugins/design-studio/src/lib/components/console/zone-canvas.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "Never on a tenant render: the console's Design Studio template editor (AGL-4288). The background image is the template's artwork as a `blob:` URL read from the site's plugin storage, shown to the team member drawing the zones.",
  },
  'libs/plugins/ai/src/lib/providers/vertex-image.ts': {
    markers: 3,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the Vertex AI photo provider (AGL-3602) runs only in the console's AI media route. The `image` the sweep sees is the generated picture's BYTES, returned to that route, which stores them as an upload in the site's media library; no URL is rendered for a visitor from here.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-job-products-step.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the products job step (AGL-2916) runs on the console's AI jobs beat and its inline doors. `product.imageUrl` is handed to `readAiProductImage`, which reads the photo's bytes server-side for the model; no URL is rendered for a visitor.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-product-image.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the products job's photo reader (AGL-2916), called only by that job step on the console. It resolves the product's first media item to an asset of the site's or org's own media library and returns re-encoded bytes for the model, never a URL for a page.",
  },
  'libs/plugins/ai/src/lib/runtime/ai-doctrine-validators.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the building doctrine's validators (AGL-2935), run only inside `runValidatedGeneration` in runtime/ai-doctrine.ts, which the AI plan step (jobs/ai-job-plan-step.ts) calls for a generation job on the console's AI job doors. The marker is the `image` key of `MEDIA_IMAGE_PROPS`, the table naming which component props hold a media reference; rule 17 reads those props on a generated node tree to sum the recorded sizes of the library images it places. Nothing here emits a URL or renders a page: the tree it scores is a draft a member opens in the besigner.",
  },
  'libs/plugins/ai/src/lib/runtime/ai-eval-live.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the AI eval harness's live recorders and grader (AGL-2937, AGL-3074), imported only by the AI plugin's own specs and run from a developer's machine by `npm run eval:ai-live`, never by a deployment. Both markers are a product's photo on its way to a model: the `image` seams handed to the products job step, which read a committed fixture under tools/ai-eval/fixtures in place of the storage download, and the `read.image` picture part `readAiProductImage` re-encodes for the grader. Neither is a URL, and nothing here renders a page.",
  },
  'libs/plugins/ai/src/lib/site-import/fixtures/site-import-crawl-recordings.ts': {
    markers: 9,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: synthetic recorded pages for the Bring my site crawler (AGL-3974, AGL-3976, AGL-4152), imported only by the AI plugin's own specs (site-import-crawl, site-import-waves, ai-job-import-step, ai-jobs), never by a route or a page. Every marker is an `<img>` `src`, `data-src` or `srcset` inside a recorded HTML string for an invented business (one in the address shape of Wix's media CDN, one a `data:` pixel), served to a spec by the crawler's fetch stub and never fetched; no deployment reads the file and nothing here renders a page.",
  },
  'libs/plugins/ai/src/lib/site-import/fixtures/site-import-wave-recordings.ts': {
    markers: 5,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the multi-wave synthetic site the Bring my site wave specs (AGL-3976) read through the crawler's fetch stub, imported only by site-import-waves.spec.ts and ai-job-import-step.spec.ts. Every marker is an `<img src>` inside a recorded HTML string for an invented business (cdn.harbor-dental.com), served to a spec by the crawler's fetch stub and never fetched; no deployment reads the file and nothing here renders a page.",
  },
  'libs/plugins/ai/src/lib/site-import/site-import-crawl.ts': {
    markers: 3,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the AglynBot crawler for Bring my site (AGL-3974, AGL-3976), run only by the console's import door (server/ai-site-import-route.ts) and the import job step (jobs/ai-job-import-step.ts) on the console's AI job runner. One marker is `siteImportPagePromptText`'s `[image: <alt>]` placeholder, the text line the model reads in place of a crawled picture; it carries the alt text, never the address. The other two are the crawled page's `icons` field and its copy from the extract (AGL-4083): addresses the crawler READ, kept as data for the logo candidates. The crawled pictures, the logo among them, reach a site only through the media library's ingest (site-import-images.ts, jobs/ai-site-import-look.ts), never as a remote URL.",
  },
  'libs/plugins/ai/src/lib/site-import/site-import-html.ts': {
    markers: 18,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the Bring my site page extractor (AGL-3974, AGL-4083, AGL-4106), imported only by the crawler above on the console's AI job runner. Every marker READS an old page: the `icons` and `og:image` fields of the extract and their caps; the `<picture>` reader, which rewrites a picture's first `<source>` into an `<img>` inside the extractor's own working string so the tokenizer reads one shape; the inline-`<svg>` icon reader (`readSvgIcons`), which keeps an icon's drawing as data, never an address; the `<style>` collector for the stylesheet reader; and a linked card's picture address in the extract's anchors. And the video reader (`readVideos`, AGL-4140): it finds a play button's `<img>` and takes it out of the button's words, reads the head's `og:image` as an `og:video`'s poster, and writes each film's marker with its poster as an `<img>` inside it, in the extractor's own working string, so the tokenizer reads the poster as a picture of the page. Nothing it returns is rendered: a picture it finds, a poster among them, reaches a site only through the media library's ingest (site-import-images.ts), never as a remote URL.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-job-import-step.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: Bring my site's import job step (AGL-3976), run only on the console's AI job runner. The marker is `aiSiteImportFaviconOf` (AGL-4139) reading the crawled head's `icons` to choose the address the site's own icon is made from; the look pass (jobs/ai-site-import-look.ts) copies that file in through the media library's ingest and writes the library's `src` to `seo.favicon`, never the old site's address.",
  },
  'libs/plugins/ai/src/lib/site-import/site-import-css.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the Bring my site stylesheet reader (AGL-4106), imported only by the layout reader (site-import-layout.ts) on the console's AI job runner. Both markers are a parsed background's `image`: a `url(...)` the reader READ out of the old page's CSS and keeps as data for the section's backdrop. It never fetches or renders it; a picture of the old site reaches a site only through the media library's ingest (site-import-images.ts), never as a remote URL.",
  },
  'libs/plugins/ai/src/lib/site-import/site-import-layout.ts': {
    markers: 3,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the Bring my site layout reader (AGL-4106), imported only by the crawler on the console's AI job runner. One marker copies the extract's inline-SVG icon drawings (viewBox, path, a cleaned svg) into the layout, never an address; the other two are `icons` COUNTS in `siteImportLayoutCounts` (a number and its zero). Nothing it returns is rendered as a remote URL.",
  },
  'libs/plugins/ai/src/lib/model/ai-site-import-fidelity.ts': {
    markers: 3,
    guard: 'off-tenant',
    why: 'Not a sink, and never on a tenant render: the Bring my site fidelity scorer (AGL-4109), pure counting over what an import read and what it built, used by its replay fixture and the report script. All three markers are its `icons` tally, a number, and no URL passes through it.',
  },
  'libs/plugins/ai/src/lib/model/ai-site-import.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the Bring my site job model (AGL-4106), types and pure helpers used by the import door and the import job on the console's AI job runner. Both markers are the layout's `icons` field and `siteImportLayoutWithoutDrawings`, which drops the drawings for a lighter page: SVG shapes the reader copied from the old page's inline `<svg>`, never an address. Nothing in the file renders.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-site-import-compile.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: Bring my site's page compiler (AGL-4107), imported only by the AI job steps that build a page (jobs/ai-job-import-step.ts, ai-job-page-step.ts, ai-job-page-language.ts) and the layout language that reads its document, all run for a job on the console's AI job runner. The marker is `icons: []` in the layout it reads from a page's lines when the reader drew none: an empty list of the old page's inline SVG shapes, never an address. What it returns is screen data the job saves; the tenant renders the saved nodes through the ordinary element path.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-site-import-improve.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: generative Improve it (AGL-4152), behind `release_ai_site_import_generative`, imported only by the page language (jobs/ai-job-page-language.ts) for a job on the console's AI job runner. The marker is a line of the model's prompt, `- image: text describes a picture the page should have…`, explaining the image block kind; it reads as a JSON-LD `image:` and is handed to the model as words, never an address. What the job returns is screen data it saves; the tenant renders the saved nodes through the ordinary element path.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-site-import-look.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: Bring my site's look pass (AGL-4084), run only by the import job step on the console's AI job runner. The marker writes the site's share picture, `seo.image`, and the value is the `src` the media library's ingest returned for the home page's `og:image` it just copied in (`bringInSiteImportPhotos`): the site's own library reference, never the old site's address. The tenant renders it as it renders a share picture the SEO card sets.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-site-inspiration-signals.ts': {
    markers: 4,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: Sites I like's signal reader (AGL-3975), behind `release_ai_site_inspiration`, imported only by the site job's plan and look steps (jobs/ai-site-inspiration.ts, ai-job-plan-step.ts, ai-job-site-look.ts) on the console's AI job runner. Every marker is a pattern it matches against a liked page's HTML to count or locate things (`<style>` blocks, `<img>`/`<picture>` for density and a gallery, an `<img>` in the header as the logo's place); it reads the page and keeps only closed-set signals, and never emits an address or renders anything.",
  },
  'libs/plugins/ai/src/lib/runtime/ai-palette.generated.ts': {
    markers: 4,
    guard: 'platform',
    why: "Not a sink: the AI palette (AGL-2905), generated by libs/plugins/ai/scripts/generate-ai-palette.mts from the component bundles — the JSON SCHEMA that DESCRIBES each component's props, and the prompt catalog each surface is described to the model with. One marker is the Social Links element's `twitter` property key; the other three are the Image element's catalog line, `- image: A picture from your media library…`, in the screen, layout and component catalogs, which read as a JSON-LD `image:` once the catalog stopped repeating a name that only spells its id (AGL-3433). It is handed to the model as a prompt; nothing in it is rendered, and no author string reaches it.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-job-seo-step.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the `seo` generation job step (AGL-2910), loaded only through its lazy registration in jobs/ai-jobs.ts, which runs it for a job on the console's AI job doors and from the job beat (jobs/ai-jobs-beat.ts). Both markers are the `image` key of the input it hands `generateSeoFields` in runtime/seo-fields.ts: for a page's listing, the share image's current description and the page text beside the same picture; for a product's listing, `null`. Neither is a URL, and the step writes nothing: what it returns is a proposal, applied only when a member saves it in the console.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-job-settings-step.ts': {
    markers: 1,
    guard: 'projection',
    why: "Not a sink, and never on a tenant render: the build's `settings` step (AGL-3748), run for a job on the console's AI job doors and from the job beat. The marker is the `'seo.image'` field path it writes onto the host document. The value is `mediaNodeSrc` of a public, non-deleted image in this site's own media library or its org's library where `visibleToHost` admits the site, the same writer the Social image card's picker uses, so it is a `media:` reference or that asset's own stored URL, never a string from the model. The tenant renders it through resolveSocialImage → absoluteMediaSrc like any other stored seo.image.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-job-component-step.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the `component` generation job step (AGL-2908), loaded only through its lazy registration in jobs/ai-jobs.ts, which runs it for a job on the console's AI job doors and from the job beat (jobs/ai-jobs-beat.ts). The marker is the word `image` in the step's INSTRUCTION TEXT, the line telling the model which property kind may bind an Image's src. It is prose handed to the model, not a value: no author string reaches it and no URL is produced here. What the step returns is a draft component a member opens in the besigner.",
  },
  'libs/plugins/ai/src/lib/server/ai-assist-prompts.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the copy assistant's mode prompts (AGL-2937), composed for /api/ai/assist on the console. The marker is `image: src, alt` in the prose listing which props the model may set on a generated node, and the same block tells it to leave the src EMPTY. It is instruction text, not a value: no author string reaches it and no URL is produced here.",
  },
  'libs/plugins/ai/src/lib/layout-language/ai-layout-frame-source.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the header and footer brought in as the source builds them (AGL-4108), used by layout-language/ai-layout-frame.ts and the AI job steps (jobs/ai-job-import-step.ts, ai-job-layout-language.ts) on the console's AI job runner. The marker is the `icons` binding for the Social Links element it adds, whose props are the profile LINKS keyed by network (`to`, a page link, never an image); the element draws its own icon set. Nothing in the file renders; the job saves the tree and the tenant renders it through the Social Links element.",
  },
  'libs/plugins/ai/src/lib/layout-language/ai-layout-language.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the layout language's prompt and reader (AGL-3660), used by the AI job steps that design a page or a header and footer (jobs/ai-job-page-language.ts, jobs/ai-job-layout-language.ts), which run for a job on the console's AI job doors and from the job beat (jobs/ai-jobs-beat.ts). The marker is the `image:` line of the INSTRUCTION TEXT, telling the model an image block is a description that becomes alt text and that the owner adds the picture. It is prose handed to the model, not a value: the compiler (ai-layout-compiler.ts) writes no src for an image block, so no URL is produced here.",
  },
  'libs/plugins/ai/src/lib/runtime/site-inventory.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the AI job's server-side read of what a site already holds (AGL-3080), which the plan and page steps (jobs/ai-job-plan-step.ts, jobs/ai-job-site-step.ts) call for a job on the console's AI job doors and from the job beat. The marker is `image:` in readIndexedDatasets — a BOOLEAN saying a dataset field is the data plugin's Image type (AGL-3616), so the job knows which field holds a record's photo. No URL is read or produced here; the photo itself reaches a page through the repeat binding and resolveMediaSrc on render.",
  },
  'libs/plugins/ai/src/lib/runtime/seo-fields.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: SEO by AI's listing request (AGL-2910), whose `generateSeoFields` the `seo` job step (jobs/ai-job-seo-step.ts) calls for a job on the console's AI job doors and from the job beat. The marker is the `Share image:` line of the prompt `aiSeoFieldsPrompt` writes for the model: the image's current description and the page text beside it, as words, never its URL. Nothing here renders a page or emits a URL; what the model returns is a proposal, applied only when a member saves it in the console.",
  },
  'libs/plugins/ai/src/lib/jobs/ai-site-publish.ts': {
    markers: 1,
    guard: 'projection',
    why: "Not a sink, and never on a tenant render: a guided start's publish (AGL-3988), called by the site and build job steps (jobs/ai-job-site-step.ts, jobs/ai-job-build-step.ts) on the console's AI job doors and the job beat. The marker is the `'seo.image'` field path `aiSiteShareImageUpdates` writes onto the host document. The value is the `src` of an image node on the site's own published pages, and `libraryPhotosOf` keeps only a `media:` reference with recorded dimensions, so it is never a string from the model or an outside address. The tenant renders it through resolveSocialImage → absoluteMediaSrc like any other stored seo.image.",
  },
  'libs/plugins/ai/src/lib/jobs/fixtures/ai-site-late-photos-laurel-fork.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: production's Laurel Fork Photography start recorded for the late photo pass spec (AGL-3988), imported only by jobs/ai-site-late-photos-agl3988.spec.ts. The marker is the `image: string` field of the covers' TYPE annotation; the values are the platform's own `/_static/starter/` paths production wrote, read by a spec and never rendered.",
  },
  'libs/plugins/ai/src/lib/layout-language/ai-layout-pictures.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the layout language's picture placer (AGL-3660, AGL-3988), used by the page and site job steps (jobs/ai-job-page-step.ts, ai-job-site-content.ts, ai-job-site-datasets.ts, ai-site-late-photos.ts, ai-site-publish.ts) on the console's AI job runner. The marker is `image: slot.imageId` in the list of pictures left on a starter photo for the late photo pass: the image NODE's id, not an address. The photos it places are media-library references, rendered through resolveMediaSrc on the page.",
  },
  'libs/plugins/ai/src/lib/model/ai-site-photos.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Not a sink, and never on a tenant render: the guided start's photo bookkeeping types (AGL-3988), imported by the AI job steps and, as types only, by model/ai-jobs.types.ts. The marker is the `image: string` field of `AiSiteStarterSlot`, the image NODE's id a starter photo still sits on; no address is held or emitted here.",
  },
  'libs/aglyn/src/lib/app-utils/author-css.ts': {
    markers: 2,
    guard: 'scheme-guard',
    why: 'This file IS the scheme rule: sanitizeAuthorCss, sanitizeAuthorSx and isRefusedAuthorImageSrc. The markers are its own recursion over nested sx slices.',
  },
  'libs/aglyn/src/lib/app-utils/collection-entries.ts': {
    markers: 1,
    guard: 'projection',
    why: "The {{entry.authorImage}} token (AGL-2486): the author record's portrait string, handed to whatever node an author bound it into. This file resolves nothing — the value is a stored reference until a renderer asks, and every renderer that can show it (the Entry Author card, the Image element) calls resolveMediaSrc. Binding it into a text field prints the reference and fetches nothing.",
  },
  'libs/aglyn/src/lib/app-utils/content-authors.ts': {
    markers: 1,
    guard: 'raw',
    why: "An author profile's avatar, read out of the raw document with only a length bound applied, and emitted into Article.author JSON-LD. Out of band, so no browser policy sees it.",
  },
  'libs/aglyn/src/lib/app-utils/collection-event-json-ld.ts': {
    markers: 1,
    guard: 'projection',
    why: "An event entry's `Event.image` (AGL-4292): the caller passes absolute URLs it already resolved, and the one caller, buildJsonLd in apps/tenant/app/[host]/[scheme]/[[...slug]]/page.tsx, passes the entry cover through resolveSocialImage, the resolver Article.image uses. Emitted into JSON-LD. Out of band, so no browser policy sees it.",
  },
  'libs/aglyn/src/lib/app-utils/site-entity-json-ld.ts': {
    markers: 1,
    guard: 'media-ref',
    why: "A LocalBusiness site entity's `image` (AGL-3398): the same URL as its `logo`, which hostSeoEntityImageJsonLd in content-authors resolves through absoluteMediaSrc from host.seo.entity.logo. Emitted into the site-entity JSON-LD. Out of band, so no browser policy sees it.",
  },
  'libs/aglyn/src/lib/plugin-manager/plugin-styles-ui.tsx': {
    markers: 1,
    guard: 'scheme-guard',
    why: "A FOURTH raw-CSS surface, never in the issue's inventory: a marketplace plugin's own stylesheet, rendered unlayered into the published document. registerPluginStyles and capturePluginStyles both run sanitizeAuthorCss, so it carries the same scheme rule — but the actor pair is AGL-1701 case #4 (a publisher's host in front of another org's visitors), not this issue's.",
  },
  'libs/plugins/ai/src/lib/components/site-chat-panel.tsx': {
    markers: 1,
    guard: 'projection',
    why: 'A card photo in the AI chat panel (AGL-4250): a product, stay or listing image the server resolved with resolveMediaSrc for the site the chat answers on (commerce site-chat-tools.ts, ai site-chat-platform.ts candidates), from the photo the merchant set on that product or stay. The model never writes a card: cards come only from the site\'s own tools and search sources.',
  },
  'libs/plugins/commerce/src/lib/components/cart.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'The cart line image, given siteRelativeMediaSrc by 9a517e5ec so a white-label storefront stops naming aglyn.app. Resolution only — the scheme is still open here, unlike the events and marketing sinks.',
  },
  'libs/plugins/data/src/lib/components/dataset-field-inputs.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The preview thumbnail beside a dataset record's Image field (AGL-3763), in the console's record editor on the site and organization Data pages. The src is the record's stored value through resolveMediaSrc with the site's id: a media-library pick, or an https link the workspace member typed under \"Use a link instead\". The reader is that member, signed in to the console, so the IP at risk is theirs, never a site visitor's.",
  },
  'libs/plugins/commerce/src/lib/components/console/quote-proofs.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The console's quote editor (AGL-4096), never a tenant render: a proof's thumbnail is a blob: URL of bytes the member's browser fetched with their own token from POST /api/commerce/quote {action:'file'}, which streams the quote's private object. No stored or author URL reaches it, and no third-party host.",
  },
  'libs/plugins/commerce/src/lib/components/quote-proof-panel.tsx': {
    markers: 1,
    guard: 'platform',
    why: "The customer's quote page (AGL-4096): a proof image whose src this file builds itself, `/api/commerce/quote-proof?hostId=&q=&t=&file=`, a path on the page's own origin. That gated route checks the signed link and streams the quote's private object; no stored URL, author string or other host reaches the src.",
  },
  'libs/plugins/commerce/src/lib/utils/quote-email-content.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "The quote EMAIL (AGL-4097), never a tenant render: the composer of the `quote-sent` site email's tokens, called only by the console's Send quote route (server/quote-email.ts). Its `<img>` src is `quoteProofLinkUrl`'s, `{site origin}/api/commerce/quote-proof?hostId=&q=&t=&file=` on the business's own site, the same gated route the quote page draws its proofs from, which checks the signed link and streams the quote's private object. The reader is the customer in their mailbox, whose image proxy fetches it from our site; no stored or author URL and no third-party host reaches the src, and the file name it prints is escaped.",
  },
  'libs/plugins/commerce/src/lib/tenant-emails.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Email catalog copy, never a tenant render (AGL-4097): the marker is the `quote.proofImages` merge token's SAMPLE, an `<img>` on the reserved example host shop.example.com that the console's Emails page shows as what the token holds. It is a documentation string compiled into the tenant email catalog; nothing renders it on a site page, and the real value comes from utils/quote-email-content.ts.",
  },
  'libs/plugins/commerce/src/lib/components/console/order-detail-dialog.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "Console order dialog (AGL-4289): a line's design preview, as the line extension's resolver answered it and `cleanLineExtensionView` kept it (https or a same-site path only), shown to the merchant's staff. Never drawn on a tenant page; the IP at risk is the merchant's own.",
  },
  'libs/plugins/commerce/src/lib/components/console/product-editor-dialog.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: 'The merchant editing their own catalogue in the console, picker-only. The IP at risk is the merchant\'s own.',
  },
  'libs/plugins/commerce/src/lib/components/console/product-builder-fields.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The product editor's picture-card thumbnails in the console (AGL-4205): the merchant previews the picture they chose from their own media library for a variant or an add-on choice. Picker-only, never a tenant render; the IP at risk is the merchant's own.",
  },
  'libs/plugins/commerce/src/lib/components/console/pos/pos-product-grid.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The till's product tiles on the console's register page (AGL-3607). The tile image is the product's first media item, or its imageUrl, through resolveMediaSrc with the site's id. The reader is the merchant's own cashier on the store's own device, signed in to the console, so the IP at risk is the store's, never a visitor's.",
  },
  'libs/plugins/commerce/src/lib/components/console/pos-display/brand-screen.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The store's logo on the customer display (AGL-3608), the console's public kiosk page at `/kiosk/commerce/pos-display`, which only a display paired to a register can read. The src is the branding server/pos-display.ts answers, where the host's logoUrl and logoDarkUrl go through resolveMediaSrc. The device is the store's own screen turned toward the counter, so the request comes from the store's network, not a site visitor's.",
  },
  'libs/plugins/commerce/src/lib/components/console/pos-kiosk/kiosk-menu.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The product tiles on the self-service kiosk (AGL-3623), the console's public kiosk page at `/kiosk/commerce/pos-kiosk`, which only a kiosk paired to a register can read. The src is the catalog server/pos-kiosk.ts answers, where each product's first media item goes through resolveMediaSrc with the site's id. The device is the store's own tablet in the store, so the request comes from the store's network, not a site visitor's.",
  },
  'libs/plugins/commerce/src/lib/components/console/pos-ops/pos-day-totals-card.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The printable day totals (AGL-4037), printed from the console's Orders page beside the shift history. The marker is its `<style>`, the receipt's own POS_RECEIPT_STYLES constant imported from pos-receipt.ts; the document carries no image and no URL, only the store name and the escaped report rows.",
  },
  'libs/plugins/commerce/src/lib/components/console/pos-ops/pos-check-ins-card.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The printable check-in list (AGL-4043), printed from the console's Orders page beside the day totals. The marker is its `<style>`, the receipt's own POS_RECEIPT_STYLES constant imported from pos-receipt.ts; the document carries no image and no URL, only the day and the escaped names, items and wristbands.",
  },
  'libs/plugins/commerce/src/lib/components/console/pos-reader-splash-setting.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The reader start-up screen choice on the console's POS devices card (AGL-4048). The preview `<img>` shows the workspace logo URL or the media-library image the merchant picked in the console's own media picker, to the signed-in manager choosing it; nothing here renders on a site.",
  },
  'libs/plugins/commerce/src/lib/components/console/pos-reader-splash-staff-page.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "Staff → Reader start-up screen in the console (AGL-4048). The preview src is a `blob:` URL from URL.createObjectURL over the staff route's own rendered PNG (pos-reader-splash-api.ts), shown only to staff.",
  },
  'libs/plugins/commerce/src/lib/server/pos-reader-splash-admin.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "The console's staff route for the default start-up screen (AGL-4048). The markers are `image` fields of the route's own types — a media-library reference staff uploaded and the plan it returns — sent to Stripe as a Terminal Configuration file, never into a site page.",
  },
  'libs/plugins/commerce/src/lib/server/pos-reader-splash.ts': {
    markers: 3,
    guard: 'off-tenant',
    why: "Server-side rendering of a store's reader start-up screen (AGL-4048) for Stripe Terminal. The markers are a cache key built from the image's media id, the read of that media-library asset through locateMediaAsset, and the planned image field; the result is uploaded to Stripe for the card reader's idle screen, never served to a site visitor.",
  },
  'libs/plugins/waivers/src/lib/components/paper-waiver-dialog.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "Recording a paper waiver in the console (AGL-4042). The preview src is a `data:image/jpeg` URL from canvas.toDataURL — the photo the staff member just picked on their own device, read through a `blob:` URL and shrunk in the browser before upload; it is shown only in the console dialog.",
  },
  'libs/plugins/waivers/src/lib/components/signature-detail-dialog.component.tsx': {
    markers: 2,
    guard: 'off-tenant',
    why: "A signed waiver's record in the console (AGL-4042). Both srcs are `blob:` URLs (URL.createObjectURL) over the drawn signature and the paper photo, fetched with the staff member's token from the waivers route out of private Storage; neither is a site URL, and the dialog is console-only.",
  },
  'libs/plugins/commerce/src/lib/components/console/pos-ops/pos-receipt.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "The 80 mm thermal receipt (AGL-3609), printed from a hidden frame on the console's register and order pages. Its `<style>` is POS_RECEIPT_STYLES, a literal in this file. The logo is the host's stored logoUrl through posReceiptLogoUrl in this file: absoluteMediaSrc with the site's id against the console's origin, then kept only if it is https:, and escaped into the attribute. The printing device is the store's own.",
  },
  'libs/plugins/commerce/src/lib/components/console/pos-ops/pos-shift-report.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The printable Z report (AGL-3609), printed from the console's shift history and register. The marker is its `<style>`, the receipt's own POS_RECEIPT_STYLES constant imported from pos-receipt.ts; the document carries no image and no URL, only escaped report rows.",
  },
  'libs/plugins/commerce/src/lib/printing/product-labels.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "The printable product and shelf labels (AGL-3619), opened from the console's product labels dialog for the store's label printer. The marker is the page's `<style>`: literal CSS whose only interpolations are the width and height of a size from the LABEL_SIZES table in this file. The labels carry text and an inline SVG barcode, no image URL.",
  },
  'libs/plugins/commerce/src/lib/server/woo/woo-products.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "The WooCommerce-compatible products API (AGL-4265): JSON answered to a store app a workspace admin linked (Tapstitch and the like) at the store's /wp-json, never a page a visitor's browser loads. The image src is the picture URL that same app sent when it saved the variation, echoed back to it; the category image is the literal null.",
  },
  'libs/plugins/sales-channels/src/lib/model/feed-columns.ts': {
    markers: 9,
    guard: 'projection',
    why: "The shopping-channel feeds' image_link and additional_image_link columns (AGL-3637), written into an XML, CSV or TSV file a channel's fetcher reads, never into a page a visitor's browser loads. Every URL is the catalog's: core.product-catalog's offers, whose photos commerce resolves in absoluteImage (libs/plugins/commerce/src/lib/server/product-catalog.ts), which keeps an absolute http(s) URL, joins a site-relative path to the store's origin and drops anything else.",
  },
  'libs/plugins/sales-channels/src/lib/server/connect/google-merchant.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "imageLink and additionalImageLinks in a Merchant API productInputs:insert body (AGL-3637), sent from the console's sync route to Google, never rendered. The URLs are the feed row's, from resolveOffer over the same catalog offers.",
  },
  'libs/plugins/sales-channels/src/lib/server/connect/meta-catalog.ts': {
    markers: 3,
    guard: 'off-tenant',
    why: "image_link and additional_image_link in a Meta items_batch request (AGL-3637), sent from the console's sync route to Graph, never rendered. The URLs are the feed row's, from resolveOffer over the same catalog offers.",
  },
  'libs/plugins/shipping/src/lib/model/printables.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "The packing slips and the label sheet a batch prints (AGL-3612), opened in a tab of their own from the console's orders list batch widget. Both markers are a `<style>` holding PAGE_STYLE, a literal in this file. Neither page has an image: each label is an `Open label` link written only when the carrier's URL is https, and every typed value is escaped.",
  },
  'libs/plugins/commerce/src/lib/components/product-detail.tsx': {
    markers: 2,
    guard: 'projection',
    why: 'The gallery and its thumbnail strip render galleryImage and photoSrc from useProductPageState (product-page-state.ts), which resolve through siteRelativeMediaSrc with the site id. The Product JSON-LD moved there too.',
  },
  'libs/plugins/commerce/src/lib/components/product-blocks-view.tsx': {
    markers: 2,
    guard: 'projection',
    why: "The Product gallery element (the product page built from separate Besigner elements): the hero and thumbnails render galleryImage and photoSrc from useProductPageState (product-page-state.ts), resolved through siteRelativeMediaSrc with the site id, the same as Product detail.",
  },
  'libs/plugins/commerce/src/lib/components/product-page-state.ts': {
    markers: 1,
    guard: 'raw',
    why: 'The Product JSON-LD shared by Product detail and the Product element emits view.mediaUrls wholesale with no resolver, deliberately — and that is the copy a crawler fetches.',
  },
  'libs/plugins/commerce/src/lib/components/product-choice-cards.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: "The product builder's picture cards (AGL-4205): a variant's or an add-on choice's imageUrl, set by the merchant from the media library, through siteRelativeMediaSrc with the site's id. Resolution only; no scheme refusal, like the gallery beside it.",
  },
  'libs/plugins/commerce/src/lib/components/product-grid.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'Storefront grid tile through siteRelativeMediaSrc (9a517e5ec). Resolution only; no scheme refusal.',
  },
  'libs/plugins/commerce/src/lib/components/related-products.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'Related-product strip through siteRelativeMediaSrc (9a517e5ec). Resolution only; no scheme refusal.',
  },
  'libs/plugins/commerce/src/lib/components/wishlist.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'Wishlist tile through siteRelativeMediaSrc (9a517e5ec). Resolution only; no scheme refusal.',
  },
  'libs/plugins/commerce/src/lib/server/site-page-resolver.ts': {
    markers: 3,
    guard: 'raw',
    why: 'The product.image and collection.image page tokens substitute the stored string straight into a merchant\'s own page copy, with no resolver between the store and the render. The third, `shareCard`, is a projection: it puts the product or collection image into the composed screen SEO, which page.tsx hands to resolveSocialImage like any screen image.',
  },
  'libs/plugins/crm/src/lib/components/record-files-card.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "A thumbnail of a file the team attached to a CRM record, drawn on the record page in the console. The reader is a member of the workspace that uploaded it, so the IP at risk is the team's own, not a visitor's. The `src` is `resolveMediaSrc` over a reference this card builds itself from the org id and a stored media id — no author string reaches it — and a file the reader may not see resolves to nothing and is listed by name with no image.",
  },
  'libs/plugins/data/src/lib/record-pages/record-page-resolver.server.ts': {
    markers: 1,
    guard: 'projection',
    why: "Composes a dataset record's stored image into the record page's screen SEO, ahead of the template's (AGL-3475); page.tsx hands that SEO to resolveSocialImage, as it does a collection entry's cover. Nothing is fetched here.",
  },
  'libs/plugins/email/src/lib/components/email-blocks.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: 'An email body, not a page. A remote image here is an open-tracking pixel aimed at the RECIPIENT, which is a different problem with a different owner — recorded so it is not mistaken for a tenant sink.',
  },
  'libs/plugins/email/src/lib/unsubscribe-link.ts': {
    markers: 1,
    guard: 'scheme-guard',
    why: "The sending site's logo on the unsubscribe and preference pages. NOT off-tenant: the reader is an email recipient, so the IP at risk is a visitor's, exactly this issue's actor pair. `safeLogoUrl` resolves the stored `logo` token through absoluteMediaSrc and then keeps the result only if it matches https:, so http: and every unknown scheme are dropped to the wordmark; the host stays open, as everywhere else under AGL-1725. The page additionally carries `<meta name=\"referrer\" content=\"no-referrer\">` and the img carries referrerpolicy=\"no-referrer\", because THIS URL names the recipient and carries the HMAC that authorizes acting on it — so the image host learns an IP and not the link.",
  },
  'libs/plugins/events-calendar/src/lib/components/calendar-parts.tsx': {
    markers: 1,
    guard: 'scheme-guard',
    why: "The events calendar v2 event detail's cover (AGL-4252): rendered only when isRefusedAuthorImageSrc lets occurrence.coverImage through, so http: and unknown schemes render no image; the host stays open, as everywhere else under AGL-1725. The occurrence comes from the calendar door, which resolved the stored reference (event-calendar.server.ts).",
  },
  'libs/plugins/events-calendar/src/lib/model/event-calendar-feed.ts': {
    markers: 1,
    guard: 'projection',
    why: "The Event JSON-LD the calendar v2 builds (AGL-4252) carries the `image` it is handed, which is the occurrence's cover as event-calendar.server.ts's coverOf resolved it through resolveSocialImage. Nothing here resolves or fetches; a crawler reads the result, so no browser policy applies.",
  },
  'libs/plugins/events-calendar/src/lib/server/event-calendar.server.ts': {
    markers: 1,
    guard: 'media-ref',
    why: "The calendar v2 door's coverOf (AGL-4252) hands the stored coverImage to resolveSocialImage, which absolutizes a media: reference against the site and passes any other string through, the same as the Event List's door in server.ts.",
  },
  'libs/plugins/events-calendar/src/lib/components/event-list.tsx': {
    markers: 3,
    guard: 'media-ref',
    why: "The rendered cover refuses http: and unknown schemes via isRefusedAuthorImageSrc (8ccf1ce3f); the Event JSON-LD alongside it goes through resolveSocialImage, which resolves but does not refuse.",
  },
  'libs/plugins/events-calendar/src/lib/server.ts': {
    markers: 1,
    guard: 'media-ref',
    why: "The server-rendered Event JSON-LD reads coverImage off the document and hands it to resolveSocialImage, which absolutizes a media: reference and passes any other string through. A crawler fetches this one, so no browser policy applies.",
  },
  'libs/plugins/music/src/lib/components/music-player.tsx': {
    markers: 1,
    guard: 'scheme-guard',
    why: "The Music player's cover art (AGL-3716), only ever musicCoverSrc's answer: a library reference resolved through resolveMediaSrc, or an https: address the owner typed; any other scheme renders no image.",
  },
  'libs/plugins/music/src/lib/components/music-sources.ts': {
    markers: 1,
    guard: 'scheme-guard',
    why: 'musicCoverSrc (AGL-3716): media refs and CDN paths through resolveMediaSrc; anything else must be https: or is dropped. Host still open, by AGL-1725.',
  },
  'libs/plugins/marketing/src/lib/components/site-runtime.tsx': {
    markers: 1,
    guard: 'scheme-guard',
    why: 'The marketing popup image, refusing http: and unknown schemes via isRefusedAuthorImageSrc (8ccf1ce3f). https to any host renders as stored, by decision.',
  },
  'libs/plugins/marketplace/src/lib/components/listing-content.component.tsx': {
    markers: 4,
    guard: 'off-tenant',
    why: 'A marketplace listing page in the console — a publisher-supplied logo, screenshots and lightbox. AGL-1701 case #4 owns this actor pair; it never renders on a customer site.',
  },
  'libs/plugins/marketplace/src/lib/model/listing-social-card.ts': {
    markers: 2,
    guard: 'off-tenant',
    why: "The same console listing page's SOCIAL CARD (AGL-876, moved out of the console app by AGL-3080). Both markers are the publisher's own preview art and logo, resolved once for the `og:image` the console's `/[orgSlug]/marketplace/[listingId]` head emits. The reader is a crawler fetching a CONSOLE URL, so the actor pair is AGL-1701's: an org's own listing page, never a customer's site. Nothing here renders on a tenant page, and a listing that must not be described answers nothing at all.",
  },
  'libs/plugins/marketplace/src/lib/components/listing-detail-editor.component.tsx': {
    markers: 2,
    guard: 'off-tenant',
    why: "The publisher's own EDITOR for their listing (AGL-869, moved out of the console app by AGL-3080). One marker previews the listing's `previewImageUrl` through `resolveMediaSrc`; the other previews a screenshot the same publisher just picked from their own library. The reader is a signed-in member of the org that owns the listing, on a console URL, looking at art they are in the middle of choosing — AGL-1701's actor pair, never a customer's site. `apps/tenant` does not import the marketplace plugin.",
  },
  'libs/plugins/marketplace/src/lib/components/site-starter-review-detail.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: "The staff review page of a site starter in the console (AGL-4049). The marker is the listing's preview picture, shown to staff deciding whether to list it; no visitor ever reaches this page.",
  },
  'libs/plugins/marketplace/src/lib/components/listing-image.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: 'The listing card image on the same console surface, and the besigner standalone preview of it.',
  },
  // The collection elements, one module each since AGL-3401. Five images,
  // all through resolveMediaSrc. The two portraits differ from the rest only
  // in where the string comes from — an author RECORD the customer wrote, not
  // a node prop (AGL-2486/2518) — and they are the SAME record field rendered
  // at two sizes, so neither is a new class of input.
  'libs/plugins/mui/src/lib/components/collection-entry-body.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'The markdown body image, through resolveMediaSrc (inside mediaBodyImageAttributes). It is additionally scheme-checked at parse time by markdown-lite (AGL-1713); the other four collection images are not.',
  },
  'libs/plugins/mui/src/lib/components/collection-related.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'Each related entry\'s stored cover image, stamped onto the block by expandCollectionRelated and resolved here through resolveMediaSrc.',
  },
  'libs/plugins/mui/src/lib/components/collection-entry-meta.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'The byline avatar, through resolveMediaSrc; an unresolved `{{token}}` renders no image at all.',
  },
  'libs/plugins/mui/src/lib/components/collection-entry-author.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'The Entry Author card portrait: the routed author record\'s `image`, resolved through resolveMediaSrc; an unresolved `{{token}}` renders no image at all.',
  },
  'libs/plugins/mui/src/lib/components/collection-author-profile.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'The Author Profile portrait — the same record field as the Entry Author card, at a larger size — through resolveMediaSrc.',
  },
  'libs/plugins/mui/src/lib/components/custom-html.tsx': {
    markers: 1,
    guard: 'scheme-guard',
    why: "The author's own <style> block — the first of the two sinks this issue is named for. sanitizeAuthorCss rewrites a refused target to url(about:invalid) so the surrounding shorthand stays well-formed. The style ATTRIBUTE route is covered by sanitizeAuthorHtml, because DOMPurify performs no CSS filtering of its own.",
  },
  'libs/plugins/forms/src/lib/components/form-design-preview.component.tsx': {
    markers: 1,
    guard: 'off-tenant',
    why: 'A console preview of a form design, rendered into a sandboxed srcDoc frame with no same-origin and no network of its own. The <style> is a literal constant in this file; nothing an author wrote reaches it, and the frame never renders on a customer site.',
  },
  'libs/plugins/forms/src/lib/components/form.tsx': {
    markers: 1,
    guard: 'platform',
    why: 'A one-rule <style> hiding the honeypot field. The selector is generated by us and the declaration is a literal; no author string reaches it.',
  },
  'libs/plugins/mui/src/lib/components/app-bar.ts': {
    markers: 1,
    guard: 'platform',
    why: "Not a sink: the marker is `backgroundImage: 'none'` in the App Bar's own `overHeroSx` (AGL-3660), which REMOVES the bar's gradient while it lies over a page's photo cover. A module constant of the MUI plugin; no author string reaches it and no URL is produced.",
  },
  'libs/plugins/mui/src/lib/components/image.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: "The advertised hotlink. This component's own field help tells authors to paste the URL of an image hosted somewhere else, which is why a host allowlist is not late here but impossible.",
  },
  'libs/plugins/mui/src/lib/components/markdown.tsx': {
    markers: 1,
    guard: 'scheme-guard',
    why: 'Body images take markdown-lite\'s safeImageUrl at parse time — https and media: only since AGL-1713 — and then resolveMediaSrc.',
  },
  'libs/plugins/mui/src/lib/components/product.tsx': {
    markers: 1,
    guard: 'media-ref',
    why: 'The canvas Product card resolves its stored imageUrl with siteRelativeMediaSrc. Resolution only.',
  },
  'libs/plugins/mui/src/lib/components/video.tsx': {
    markers: 3,
    guard: 'media-ref',
    why: 'The video poster frame, now in three places: the inline `<video poster>`, the lightbox trigger\'s `<img>` (AGL-2744), and the poster handed to the lightbox dialog. All three are the same stored `poster` prop through the same resolver — `mediaVariantSrc` for the two single-url sinks and `resolveMediaSrc` for the `<img>` that also gets a `?w=` srcSet — so the host surface is unchanged from when this was one marker. The video src itself is media-src, a different directive, and out of this inventory on purpose.',
  },
  'libs/plugins/mui/src/lib/components/image-lightbox.tsx': {
    markers: 2,
    guard: 'projection',
    why: "The picture lightbox (AGL-3717): the full-size picture a visitor opened and the gallery's thumbnail strip. This module resolves nothing itself. Every `src` and `srcset` it renders is read, at the press, off an `<img>` the Image element already put on the page (`image-lightbox-items.ts` `pictureOf`), and that `<img>` took its url from `resolveMediaSrc` and its candidates from `mediaCdnSrcSet` in `image.tsx` — so the lightbox reaches exactly the hosts the page already reached, and is a projection of the `image.tsx` entry rather than a sink with reach of its own.",
  },
  'libs/plugins/mui/src/lib/components/video-lightbox.tsx': {
    markers: 1,
    guard: 'projection',
    why: 'The dialog `<video poster>` (AGL-2744). This module resolves nothing itself: `video.tsx` calls `Aglyn.mediaVariantSrc` and passes the finished url in as a prop, which is why the marker here is a projection of the entry above rather than a second sink with its own reach.',
  },
  'libs/plugins/outreach/src/lib/runtime/unsubscribe-route.ts': {
    markers: 1,
    guard: 'platform',
    why: "The one-click unsubscribe confirmation page (AGL-2981), answered by the plugin API dispatchers for a link mailed in a List-Unsubscribe header. The marker is the `<style>` built in `outreachUnsubscribePage` in this file: six declarations of type and margin, every one a literal in the template string beside it, and no `url()` anywhere in it. Nothing a member or an author stored reaches the page at all — its title and body are module constants, escaped, and the page carries no logo, no brand image and no script, deliberately, so that it renders for a stranger with nothing of ours fetched. It is also never a tenant render: it is a recipient link, gated by its own signature rather than by the site pipeline.",
  },
  'libs/plugins/outreach/src/lib/engine/open-tracking.ts': {
    markers: 1,
    guard: 'off-tenant',
    why: "Email, never a tenant render: the open-tracking image (AGL-3395) in the HTML part `outreachOpenTrackedHtml` writes for a sequence email whose sequence counts opens. `pixelUrl` is our own short link — `deps.clickLinkUrl` in runtime/send-job.ts (or the step test in routes/step-test-routes.ts) builds it from a fresh `newOutreachLinkId` on the outreach link host or the console's `/api/outreach/l/<id>` path, and returns nothing without an HTTPS origin. No author or member string reaches the src; it is escaped into the attribute regardless. The fetch it causes lands on our own route, which is the whole point of it.",
  },
  'libs/plugins/themes/src/lib/presets/ant-design.ts': {
    markers: 1,
    guard: 'platform',
    why: "Not a sink: the marker is `backgroundImage: 'none'` in a built-in theme's `MuiPaper` style (AGL-3405), which REMOVES MUI's dark-mode overlay. The theme is a module constant of the Themes plugin, copied onto a site when it is picked; no author string reaches it and no URL is produced.",
  },
  'libs/plugins/themes/src/lib/presets/bootstrap.ts': {
    markers: 1,
    guard: 'platform',
    why: "Not a sink: the marker is `backgroundImage: 'none'` in a built-in theme's `MuiPaper` style (AGL-3405), which REMOVES MUI's dark-mode overlay. The theme is a module constant of the Themes plugin, copied onto a site when it is picked; no author string reaches it and no URL is produced.",
  },
  'libs/plugins/themes/src/lib/presets/carbon.ts': {
    markers: 1,
    guard: 'platform',
    why: "Not a sink: the marker is `backgroundImage: 'none'` in a built-in theme's `MuiPaper` style (AGL-3405), which REMOVES MUI's dark-mode overlay. The theme is a module constant of the Themes plugin, copied onto a site when it is picked; no author string reaches it and no URL is produced.",
  },
  'libs/plugins/themes/src/lib/presets/cupertino.ts': {
    markers: 1,
    guard: 'platform',
    why: "Not a sink: the marker is `backgroundImage: 'none'` in a built-in theme's `MuiPaper` style (AGL-3405), which REMOVES MUI's dark-mode overlay. The theme is a module constant of the Themes plugin, copied onto a site when it is picked; no author string reaches it and no URL is produced.",
  },
  'libs/plugins/themes/src/lib/presets/fluent.ts': {
    markers: 1,
    guard: 'platform',
    why: "Not a sink: the marker is `backgroundImage: 'none'` in a built-in theme's `MuiPaper` style (AGL-3405), which REMOVES MUI's dark-mode overlay. The theme is a module constant of the Themes plugin, copied onto a site when it is picked; no author string reaches it and no URL is produced.",
  },
  'libs/plugins/themes/src/lib/presets/material3.ts': {
    markers: 1,
    guard: 'platform',
    why: "Not a sink: the marker is `backgroundImage: 'none'` in a built-in theme's `MuiPaper` style (AGL-3405), which REMOVES MUI's dark-mode overlay. The theme is a module constant of the Themes plugin, copied onto a site when it is picked; no author string reaches it and no URL is produced.",
  },
  'libs/plugins/themes/src/lib/presets/minimal.ts': {
    markers: 1,
    guard: 'platform',
    why: "Not a sink: the marker is `backgroundImage: 'none'` in a built-in theme's `MuiPaper` style (AGL-3405), which REMOVES MUI's dark-mode overlay. The theme is a module constant of the Themes plugin, copied onto a site when it is picked; no author string reaches it and no URL is produced.",
  },
  'libs/tenant/runtime/src/lib/collection-fallback-nodes.ts': {
    markers: 1,
    guard: 'scheme-guard',
    why: "The collection cover background-image, https-or-relative since 8ebf69f9c. It rides props.sx composed by us from a stored field, NOT node.sx, so the leaf scrub does not reach it and this guard is load-bearing. An entry with a featured video (AGL-2956) hands the same stored cover to a Video node as its `poster` instead, and only when that same https-or-relative rule passes; `video.tsx` resolves it through `videoPosterSrc`. The handoff is an object-literal prop, so no marker counts it.",
  },
  'libs/tenant/runtime/src/lib/compose-collection-page.ts': {
    markers: 3,
    guard: 'projection',
    why: "Composes the entry's shareImage (AGL-4292) or else its coverImage into the screen SEO that page.tsx then hands to resolveSocialImage. Nothing is fetched here.",
  },
  'libs/tenant/runtime/src/lib/author-page-nodes.ts': {
    markers: 1,
    guard: 'projection',
    why: "Sets the routed author's stored `image` as a PROP on the built-in page's Author Profile node. The string is passed on untouched; ContentAuthorProfile in libs/plugins/mui/src/lib/components/collection-author-profile.tsx resolves it with resolveMediaSrc at render, which is the same resolver and the same record field the Entry Author card already uses (AGL-2518). Nothing is fetched here.",
  },
  'libs/aglyn/src/lib/app-utils/content-author-profile.ts': {
    markers: 2,
    guard: 'projection',
    why: "Two projections of the same record field (AGL-2518): the `{{author.image}}` token, RAW because a token map is a string map with no rendering host to resolve against, and the Author Profile fill, which sets it as a node prop. Both are resolved downstream by resolveMediaSrc inside ContentAuthorProfile. Nothing is fetched here, and nothing is escaped here either — safeJsonLd is what turns a value into markup.",
  },
}

/**
 * The open work, pinned by name (AGL-1725).
 *
 * Every file whose weakest sink applies nothing at all. Asserted as an EXACT
 * set, which is what makes it a decision record rather than a note: closing
 * one of these turns this guard red and forces the issue to be updated in the
 * same commit, and a new raw sink turns it red the other way.
 *
 * What they have in common is that they are all OUT-OF-BAND consumers —
 * JSON-LD read by a crawler, a Merchant feed read by Google, page tokens
 * substituted server-side. No browser fetches them from a document, so no
 * `img-src` can ever govern them however AGL-1726 is decided. The storefront
 * sinks that dominated earlier readings of this issue are no longer here.
 */
const RAW_SINK_FILES = [
  'apps/tenant/app/[host]/[scheme]/[[...slug]]/page.tsx',
  'libs/aglyn/src/lib/app-utils/content-authors.ts',
  'libs/plugins/commerce/src/lib/components/product-page-state.ts',
  'libs/plugins/commerce/src/lib/server/site-page-resolver.ts',
]

const stripBlockComments = (source: string): string =>
  // Newlines preserved so reported line numbers are the file's own. Replacing
  // a comment with '' renumbers everything after it, which turned an earlier
  // draft of this sweep into a confident liar.
  source.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))

const sweep = (() => {
  const files: string[] = []
  const walk = (directory: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) walk(path)
        continue
      }
      if (!/\.tsx?$/.test(entry.name)) continue
      // Specs excluded for the reason the media-coverage guard gives: a
      // fixture `<img>` in a test is not a render decision, and demanding a
      // declaration for one trains people to declare things they do not mean.
      if (/\.(spec|test)\.tsx?$/.test(entry.name)) continue
      files.push(path)
    }
  }
  for (const root of SOURCE_ROOTS) walk(resolve(REPO_ROOT, root))

  const hits = new Map<string, { count: number; lines: number[] }>()
  for (const path of files) {
    const lines = stripBlockComments(readFileSync(path, 'utf8')).split('\n')
    const matched: number[] = []
    lines.forEach((line, index) => {
      const code = line.replace(/\/\/.*$/, '')
      // One marker per line, first match wins: `<CardMedia component="img">`
      // split across two lines is two markers and that is fine, but the same
      // line matching two patterns must not be counted twice.
      if (MARKERS.some(([, pattern]) => pattern.test(code))) {
        matched.push(index + 1)
      }
    })
    if (matched.length > 0) {
      hits.set(relative(REPO_ROOT, path), {
        count: matched.length,
        lines: matched,
      })
    }
  }
  return hits
})()

const HOW_TO_FIX =
  `Declare it in DECLARED in this file, with the guard it actually has ` +
  `TODAY and a reason saying what reaches it:\n` +
  `  • media-ref   — resolveMediaSrc / siteRelativeMediaSrc / ` +
  `absoluteMediaSrc. Resolves a stored reference; passes any other string ` +
  `through untouched, so an arbitrary host over any scheme.\n` +
  `  • scheme-guard — additionally refuses http: and unknown schemes ` +
  `(isRefusedAuthorImageSrc, sanitizeAuthorCss/Sx, safeImageUrl). Host ` +
  `still open, by AGL-1725's decision.\n` +
  `  • raw         — nothing applied. Add the file to RAW_SINK_FILES too, ` +
  `and say on AGL-1725 why it is acceptable to ship that way.\n` +
  `  • platform    — a constant of ours; no author string reaches it. Say ` +
  `WHERE the constant comes from, not that it is one.\n` +
  `  • projection  — handed on to a resolver elsewhere. NAME the resolver.\n` +
  `  • off-tenant  — console, besigner, email or marketplace. Say which ` +
  `surface, because "not a tenant page" is the claim most likely to rot.\n\n` +
  `"It is probably fine" is not a reason. Guessing is the entire failure ` +
  `this guard exists to stop — three hand sweeps of AGL-1725 each found the ` +
  `previous one wrong.`

describe('the tenant image-sink inventory is derived from the repo (AGL-1725)', () => {
  it('sweeps a plausible number of image sinks off the source tree', () => {
    // The floor, and it is first for the reason AGL-1867's guard puts its own
    // floor first: a marker list that stopped matching would empty this sweep
    // and leave every assertion below comparing two empty sets — forever
    // green, having proved nothing, while being believed.
    expect(sweep.size).toBeGreaterThanOrEqual(30)
    const total = [...sweep.values()].reduce((sum, hit) => sum + hit.count, 0)
    expect(total).toBeGreaterThanOrEqual(50)
    // The two sinks this issue is NAMED for, by file. If a refactor moves
    // either one, the count assertion below reports a number; this reports
    // which sink went missing.
    expect([...sweep.keys()]).toEqual(
      expect.arrayContaining([
        'libs/plugins/mui/src/lib/components/custom-html.tsx',
        'libs/aglyn-node-renderer/src/lib/components/leaf.tsx',
        'libs/plugins/mui/src/lib/components/image.tsx',
      ]),
    )
  })

  it('declares every file the sweep finds', () => {
    const undeclared = [...sweep.entries()].filter(([file]) => !(file in DECLARED))
    if (undeclared.length > 0) {
      throw new Error(
        `These files emit an image URL on the tenant render path and the ` +
          `AGL-1725 inventory does not name them:\n\n` +
          undeclared
            .map(([file, hit]) => `  • ${file}  (lines ${hit.lines.join(', ')})`)
            .join('\n') +
          `\n\nEvery one is a third-party host that can learn a VISITOR's IP ` +
          `and a Referer naming our customer's site. The visitor is not our ` +
          `user and has no channel to tell us, which is why this outranks ` +
          `its console twin.\n\n${HOW_TO_FIX}`,
      )
    }
  })

  it('names no file the repo has stopped emitting images from', () => {
    const stale = Object.keys(DECLARED).filter((file) => !sweep.has(file))
    // A declaration for a sink that no longer exists is worse than no
    // declaration: it is a decision about something that is not there, and it
    // is what a reader counts when they ask how big the problem is.
    expect(stale).toEqual([])
  })

  it('agrees with each file about how many sinks it has', () => {
    const drifted = Object.entries(DECLARED)
      .filter(([file]) => sweep.has(file))
      .map(([file, declared]) => ({
        file,
        declared: declared.markers,
        found: sweep.get(file)!.count,
        lines: sweep.get(file)!.lines,
      }))
      .filter((row) => row.declared !== row.found)
    if (drifted.length > 0) {
      throw new Error(
        `The declared sink count no longer matches the file:\n\n` +
          drifted
            .map(
              (row) =>
                `  • ${row.file}: declared ${row.declared}, found ` +
                `${row.found} (lines ${row.lines.join(', ')})`,
            )
            .join('\n') +
          `\n\nA count that moved UP is a new sink — classify it. A count ` +
          `that moved DOWN is a sink that went away, or a refactor that put ` +
          `two markers on one line; either way somebody has to look, because ` +
          `the alternative is the number in this file drifting from the code ` +
          `exactly as the number in the issue body did.\n\n${HOW_TO_FIX}`,
      )
    }
  })

  it('pins the set of sinks that apply nothing at all', () => {
    const raw = Object.entries(DECLARED)
      .filter(([, declared]) => declared.guard === 'raw')
      .map(([file]) => file)
      .sort()
    // Exact, in both directions. Closing one of these has to turn this red so
    // the issue is updated in the same commit — the failure mode AGL-1725's
    // own body demonstrated by recording four fixed sinks as unfixed.
    expect(raw).toEqual([...RAW_SINK_FILES].sort())
  })

  it('makes every declaration say what reaches the sink', () => {
    for (const [file, declared] of Object.entries(DECLARED)) {
      // Length is a crude proxy and it is the honest one available: the
      // entries that rot are the ones somebody added in a hurry, and a
      // one-liner is what that looks like.
      expect([file, declared.why.length > 80]).toEqual([file, true])
      expect([file, declared.markers > 0]).toEqual([file, true])
    }
  })

  it('keeps the two author-CSS sinks scheme-guarded', () => {
    // The headline of this issue, asserted by name rather than by count. Both
    // are free-text CSS: no input validator and no source allowlist can see
    // either, and a CSP cannot discriminate them from the advertised <img>
    // hotlink, so the source-level scheme rule is the only control they have.
    expect(
      DECLARED['libs/plugins/mui/src/lib/components/custom-html.tsx'].guard,
    ).toBe('scheme-guard')
    expect(
      DECLARED['libs/aglyn-node-renderer/src/lib/components/leaf.tsx'].guard,
    ).toBe('scheme-guard')
    // And the third and fourth, found after the issue was filed: the style
    // ATTRIBUTE route through sanitizeAuthorHtml, and plugin stylesheets.
    expect(
      DECLARED['libs/aglyn/src/lib/plugin-manager/plugin-styles-ui.tsx'].guard,
    ).toBe('scheme-guard')
  })
})
