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

import type { NextMiddleware } from 'next/server'
import { NextResponse } from 'next/server'
// Deep imports (not the barrel) so the edge bundle takes three pure functions
// rather than the theme library's React context providers — the same reason
// the `[host]` layout deep-imports them (AGL-405).
import {
  COLOR_SCHEME_HINT_HEADER,
  parseColorSchemeHint,
} from '@aglyn/shared-ui-theme/util/color-scheme-hint'
// Deep import for the same reason (AGL-2716): `wantsMarkdown` is one pure
// function, and reaching it through `@aglyn/aglyn/server` would pin that whole
// barrel — every app-util, every foundation type — into the edge bundle.
import {
  isPageUnacceptable,
  notAcceptableBody,
  wantsMarkdown,
} from '@aglyn/aglyn/app-utils/accept-negotiation'
// Deep import for the same reason, and this one imports nothing itself: two
// string constants, not a barrel (AGL-3205).
import {
  ENTRY_PREVIEW_PARAM,
  ENTRY_PREVIEW_ROUTE_SEGMENT,
} from '@aglyn/aglyn/app-utils/entry-preview-link'
// Deep import for the same reason: preview's cookie names and its path test,
// from a leaf with no imports of its own (AGL-4086).
import {
  isSitePreviewRequest,
  SITE_PREVIEW_COOKIE,
  SITE_PREVIEW_EDIT_HINT_COOKIE,
} from '@aglyn/aglyn/app-utils/site-preview'
// Deep import for the same reason: the leaving notice's path, from a leaf
// with no imports of its own (AGL-3452).
import { LEAVING_NOTICE_PATH } from '@aglyn/aglyn/app-utils/leaving-notice'
// Deep import for the same reason: which page requests answer the site's 503
// page as a 503, from a leaf with no imports of its own (AGL-4110).
import {
  SITE_NOTICE_DEADLINE_MS,
  SITE_NOTICE_REQUEST_HEADER,
  SITE_UNAVAILABLE_RETRY_AFTER_SECONDS,
  siteUnavailableForRequest,
} from '@aglyn/aglyn/app-utils/site-unavailable'
// Deep import for the same reason: one pure function with no imports, the
// merge a site redirect applies to the visitor's query string.
import { withVisitorQuery } from '@aglyn/aglyn/app-utils/redirect-query'
// Deep import for the same reason: which paths are the store's WooCommerce
// surface, from a leaf with no imports of its own.
import { isWooCompatiblePath } from '@aglyn/aglyn/app-utils/woo-compatible-path'
import {
  ADS_TXT_KIND_HEADER,
  adsTxtKindForPath,
} from '@aglyn/aglyn/app-utils/ads-txt'
import { nativeAppAssociationRoute } from '@aglyn/aglyn/app-utils/native-app-association'
// Deep import for the same reason: a leaf with no imports of its own.
import { boundedAwait } from '@aglyn/shared-util-http/bounded-await'
// Deep import for the same reason: the sign-in hint's names and its repair
// (AGL-4231), a module with no imports of its own.
import {
  SIGNED_IN_HINT_MAX_AGE_SECONDS,
  signedInHintCorrections,
} from '@aglyn/aglyn/app-utils/sign-in-hint-cookie'
import { resolveSchemeRouteSegment } from '@aglyn/shared-ui-theme/util/scheme-route-segment'
// Deep import for the same reason: the declared video hosts' player origins,
// compiled data with no plugin behind it, which `frame-src` must admit.
import {
  videoEmbedPlayerOrigins,
  videoEmbedPosterOrigins,
} from '@aglyn/aglyn/plugin-manager/video-embed-provider'
import {
  parseThemeModeCookie,
  THEME_MODE_COOKIE,
} from '@aglyn/shared-ui-theme/util/theme-mode-cookie'
// Shared with `with-aglyn.nextjs.config.js` so the frame-ancestors allowlist
// has one definition (AGL-523). Root-level because the config is plain
// CommonJS outside the nx graph and must `require` the same file — see the
// console middleware for the full reasoning.
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
  baseCspDirectives,
  isSecureTransport,
  reportingDirectives,
  reportingEndpointsHeader,
  tenantConnectSrcDirective,
  tenantFontSrcDirective,
  tenantFormActionDirective,
  tenantFrameSrcDirective,
  tenantImgSrcDirective,
  tenantMediaSrcDirective,
} from '../../security-origins'
import { middlewareDebug, middlewareHeartbeat } from './utils/middleware-log'

/**
 * NO SANCTIONS GEO-BLOCK HERE, ON PURPOSE (AGL-1492).
 *
 * The block lives in `apps/console/constants/sanctions-geo.ts` and is wired
 * into the console only. It was considered here and deliberately not added:
 *
 * ToS §3.6 forbids "you" — the party that registers for the Services, per the
 * §2 definition — from accessing them from an embargoed region. §2 separately
 * defines an "End User" as a visitor to a customer's Host, expressly "as
 * distinct from your Account with Aglyn". A visitor in Havana reading a
 * customer's blog is not Aglyn onboarding a sanctioned customer; the party
 * being served is the customer, who was screened at signup by the console
 * block and is screened again by Stripe at payment.
 *
 * Wiring it here would instead geo-block **every customer's website, worldwide,
 * on their own custom domains** — silently deciding, on their behalf and
 * without their knowledge, who may read their content. That is a product
 * decision with real customer impact, and it is not one the Terms require. If
 * it is ever wanted, it belongs to a customer as a per-Host setting they opt
 * into, not to a compliance commit.
 *
 * If you are here to "close the gap": it is not a gap. Read ToS §§2, 3.6.
 */

/**
 * The way you configure your matcher items depend on your route structure.
 * E.g. if you decide to put all your posts under `/posts/[postSlug]`,
 * you'll need to add an extra matcher item "/posts/:path*".
 *
 * The reason we do this is to prevent the TOFIXmiddleware from matching
 * absolute paths like "demo.vercel.pub/_sites/steven" and have the content
 * from `steven` be served.

 * Match all paths except for:
 * 1 /api routes
 * 2 /_next (Next.js internals)
 * 3 /_static (the one directory inside /public)
 * 4 all root files inside /public (e.g. /robots.txt)
 *
 * `/fonts` and `/examples` were on this list until AGL-2076. Neither
 * directory has ever existed in `apps/tenant/public` — they are leftovers
 * from the starter kit — and excluding them cost customers the slugs.
 *
 * Here's a breakdown of each matcher item:
 * @example
 * "/" - Matches the root path of the site.
 * @example
 * "/([^/.]*)" - Matches all first-level paths (e.g.
 *   demo.vercel.pub/platforms-starter-kit) but exclude `/public` files by
 *   excluding paths containing `.` (e.g. /logo.png)
 * @example
 * "/_sites/:path*" – for all custom hostnames under the `/_sites/[host]*`
 *   dynamic route (demo.vercel.pub, platformize.co) we do this to make sure
 *   "demo.vercel.pub/_sites/steven" is not matched and throws a 404.
 */
export const config = {
  // prettier-ignore
  matcher: [
    // '/',
    // '/([^/.]*)',
    // '/(\\?\\!favicon.ico|robots.txt)',
    // '/(\\?\\!_next|_static|api)/:path*',
    // '/_sites/:path*',
    //
    // The exclusions are anchored to a WHOLE first segment (AGL-2076). They
    // used to be bare prefixes — `(?!api|_next|_static|fonts|examples|…)` —
    // and a bare prefix swallows every slug that merely starts with one: an
    // author's `/api-docs`, `/apiary`, `/fontsize` or `/examples-gallery`
    // never reached this middleware, so no host rewrite happened and Next
    // matched the path as `[host]` with an EMPTY slug. Measured on production
    // before the change: `/apitest` answered 404 with
    // `x-matched-path: /[host]/[[...slug]]` and a host parameter of
    // "apitest". `(?![\w-])` is the boundary rather than `(?:\/|$)` because
    // Next wraps this source in a larger regex with optional `.rsc`/`.json`
    // suffixes, where a `$` would no longer mean end-of-path.
    //
    // `fonts` and `examples` are GONE rather than anchored. They came from
    // the Vercel platforms starter kit this app was forked from, and
    // `apps/tenant/public` holds `_static/` and `robots.txt` — it has never
    // held either directory. They were costing every customer two perfectly
    // ordinary page slugs to protect nothing.
    //
    // The three that remain are real: `/api/*` are this app's route handlers,
    // `/_next/*` is Next's own output, `/_static/*` is the public directory.
    // They are also the three that `RESERVED_SCREEN_ROUTE_SEGMENTS` refuses
    // as slugs, so the console tells an author instead of publishing a page
    // to an address that cannot answer.
    '/((?!(?:api|_next|_static)(?![\\w-])|[\\w-]+\\.\\w+).*)',
    // Per-host SEO files, rewritten to the api routes with the resolved
    // tenant host (SEO Toolkit).
    '/sitemap.xml',
    '/robots.txt',
    '/manifest.webmanifest',
    // Authorized ad sellers, per host: what an ad network fetches from the
    // site root to check who may sell its inventory (`ads-txt.ts`). Shaped
    // `name.ext`, which the catch-all refuses, like the three above.
    '/ads.txt',
    '/app-ads.txt',
    // The origin-level icons a browser or link unfurler falls back to
    // (AGL-3382), rewritten per host for the same `name.ext` reason.
    '/favicon.ico',
    '/apple-touch-icon.png',
    '/apple-touch-icon-precomposed.png',
    // Per-collection RSS (AGL-1385), same reason as the three above: the
    // matcher excludes anything shaped `name.ext`, so a feed path would never
    // reach a route at all.
    '/:collection/rss.xml',
    // Child sitemaps (AGL-2520). The catch-all above already reaches these —
    // its `name.ext` exclusion only looks at the FIRST segment — but they are
    // listed for the same reason the feed is: a per-host SEO file whose route
    // is a rewrite should be findable in the matcher, not only in the handler.
    '/sitemaps/:section/:page.xml',
    // Agent-facing discovery files (AGL-2716), rewritten like the three SEO
    // files above and needed here for the same reason: both are shaped
    // `name.ext`, which the catch-all's own exclusion refuses.
    '/llms.txt',
    '/openapi.json',
    // The API catalog (RFC 9727, AGL-2750). Listed for the same reason as the
    // two above and one of its own: the catch-all's exclusion refuses a first
    // segment shaped `name.ext`, and `.well-known` is exactly that shape.
    '/.well-known/api-catalog',
    // The native apps' association documents (AGL-3817), listed for the same
    // reason as the catalog above; the branch at the top of the middleware
    // rewrites them before any host is resolved.
    '/.well-known/apple-app-site-association',
    '/.well-known/assetlinks.json',
    // The `.md` spelling of a page (llmstxt.org), e.g. `/pricing.md`. A NESTED
    // path such as `/blog/post.md` already reaches the catch-all — its
    // `name.ext` exclusion only looks at the first segment — but a top-level
    // one does not, so it needs an entry of its own.
    //
    // The three reserved prefixes are excluded here exactly as they are in the
    // catch-all: `/api/…`, Next's own output and the public directory must
    // never be reinterpreted as a page just because a file under them ends
    // `.md`.
    '/((?!(?:api|_next|_static)(?![\\w-])).+\\.md)',
  ],
}

type EnvVercelEnv = 'production' | 'development' | 'preview' | undefined

// Preview/branch deployment urls have no tenant subdomain, so the host is
// resolved from a ?tenantHost= override (persisted in a cookie for
// subsequent navigations) and falls back to the demo host.
const TENANT_HOST_PARAM = 'tenantHost'
const TENANT_HOST_COOKIE = 'aglyn-tenant-host'

/**
 * The icon paths rewritten to `/api/site-icon`, and which icon each asks for
 * (AGL-3382). iOS requests the `-precomposed` spelling first on some
 * versions, so it answers exactly like the plain one.
 */
const SITE_ICON_PATHS: Record<string, 'favicon' | 'apple-touch-icon'> = {
  '/favicon.ico': 'favicon',
  '/apple-touch-icon.png': 'apple-touch-icon',
  '/apple-touch-icon-precomposed.png': 'apple-touch-icon',
}

/**
 * The `x-powered-by` value (AGL-2088). A local READ, not an import.
 *
 * The canonical definition is `PLATFORM_GENERATOR_NAME` in
 * `libs/aglyn/.../platform-brand.ts`, and the `<meta name="generator">` tag
 * reads it from there. This file cannot: middleware runs in the edge runtime,
 * and every other middleware in the repo — console included — imports only
 * app-local `constants/` or the root `security-origins`, precisely so a
 * server-only graph (firebase-admin, the entitlement resolvers) never gets
 * dragged into an edge bundle.
 *
 * It was a bare `'Aglyn'` literal, which was fine while the canonical value
 * was also a literal. AGL-2153 made the brand configurable, and at that moment
 * a hand-copied literal stopped being a duplicate and became a DIVERGENCE: a
 * self-hoster who renamed the product would have served
 * `<meta name="generator">` with their name and `x-powered-by` with ours, on
 * the same response. So the copy reads the same env var under the same name —
 * one value, one name (AGL-733) — rather than restating the answer.
 *
 * Dot notation is required, not stylistic: Next substitutes `NEXT_PUBLIC_*`
 * textually in the dot form only, and the bracket form reads `undefined` in an
 * edge bundle exactly as it does in the browser (AGL-2037).
 *
 * The copy is kept honest by assertion rather than by hope:
 * `platform-fingerprint-headers.spec.ts` imports the lib constant and asserts
 * the header this middleware actually emits equals it, so a rename in one
 * place fails a test instead of quietly shipping two different names to
 * detectors that key on the string.
 */
const PLATFORM_GENERATOR_NAME =
  process.env.NEXT_PUBLIC_PLATFORM_BRAND_NAME?.trim() || 'Aglyn'

/**
 * The color-scheme client hint this origin negotiates. A local READ, for the
 * reason `PLATFORM_GENERATOR_NAME` above is one.
 *
 * The canonical definition is `COLOR_SCHEME_HINT_HEADER` in the theme library,
 * which is what the scheme resolution below reads the request header by.
 * Naming it again here for the header this origin EMITS keeps that half of the
 * negotiation free of a library import — an edge-bundle rule this file holds
 * so no future edit can drag a server-only graph into the edge at one remove.
 *
 * The copy is kept honest by assertion rather than by hope:
 * `color-scheme-client-hint.spec.ts` imports the library constant and asserts
 * the header this middleware actually emits equals it, so a rename in one
 * place fails a test instead of quietly advertising a token the resolver no
 * longer reads — a mismatch that would leave every browser negotiating a hint
 * nothing consumes.
 */
const COLOR_SCHEME_HINT = 'Sec-CH-Prefers-Color-Scheme'

/**
 * Lockdown verdict at the REQUEST level (AGL-1501). The edge runtime cannot
 * query Firestore (see the `cname--` sentinel above), so the verdict comes
 * from this deployment's own Node route — the same fetch-a-verdict pattern
 * the console middleware uses for slug/domain verdicts — memoized per
 * isolate so a hot host costs one fetch per TTL, not one per request.
 *
 * Sitting HERE and not only in the (ISR-cached) loader is the point: a
 * taken-down host must stop serving CACHED pages immediately, and only the
 * middleware runs before the cache. 30s memo + the lockdown route's own
 * revalidation fan-out bound the worst-case stale window to seconds, not
 * the page's `revalidate = 60`.
 *
 * FAIL OPEN on any error: an unreachable verdict route is an outage, not a
 * lockdown — same posture as the console middleware's verdict fetches. The
 * loader's own lockdown branch is the defence in depth behind this.
 */
const LOCKDOWN_VERDICT_TTL_MS = 30_000
/**
 * How long a request waits on the verdict before serving as if it were
 * unreachable — fail open on the lock, stale on the lists, as a thrown fetch
 * always has (AGL-3565). Generous on purpose: a cold verdict route answers
 * well inside it, and a lock that reads open for one TTL is the cost of
 * reaching it; the bound exists so a verdict that NEVER answers cannot hold
 * every page of the site to the platform's function limit.
 */
const LOCKDOWN_VERDICT_DEADLINE_MS = 8_000
const lockdownVerdicts = new Map<
  string,
  {
    at: number
    blocked: boolean
    attribution: boolean
    overQuota: boolean
    contained: boolean
    approvedImageHosts: string[]
    approvedMediaHosts: string[]
    approvedFontHosts: string[]
    approvedFormActions: string[]
    approvedConnectHosts: string[]
    approvedFrameHosts: string[]
    runsMeasurement: boolean
    siteOrigins: string[]
    preview: boolean
    previewPaths: string[]
    maintenance: boolean
    videoEmbedPosters: boolean
  }
>()

/**
 * The site's notice page, read so it can go out as a 503 (AGL-4110).
 *
 * The same address, asked again by this middleware: the marker sends that
 * request down the plain rewrite, so the page comes from the cached catch-all
 * exactly as a 200 would. The cookie and the color-scheme hint are the two
 * things the route is chosen by, so the visitor reads the same route they
 * would have been sent to.
 *
 * Only `null` means "no page to send", and the caller serves the plain rewrite
 * then: the notice with a 200, which is a wrong status on the right page. A
 * firewall challenge, a redirect or a render with a status of its own lands
 * there too, so none of them can reach a visitor as a 503.
 *
 * The body is read as text because `fetch` has already decoded it. The answer's
 * `content-encoding` still says `br`, so its headers must not be copied.
 */
async function siteNoticePage(
  req: Request,
): Promise<{ html: string; contentType: string | null } | null> {
  const headers = new Headers({ [SITE_NOTICE_REQUEST_HEADER]: '1' })
  for (const name of ['cookie', COLOR_SCHEME_HINT_HEADER]) {
    const value = req.headers.get(name)
    if (value) headers.set(name, value)
  }
  return boundedAwait(
    (signal) =>
      fetch(req.url, { headers, redirect: 'manual', signal })
        .then(async (page) =>
          page.status === 200
            ? {
                html: await page.text(),
                contentType: page.headers.get('content-type'),
              }
            : null,
        )
        .catch(() => null),
    SITE_NOTICE_DEADLINE_MS,
    null,
    'tenant-middleware.site-notice',
  )
}

/**
 * Should this request be replaced by the 503 notice? (AGL-1511)
 *
 * A READ-ONLY lock answers false: the entire point of that mode is that the
 * customer's site keeps serving and earning while writes are frozen, so the
 * one thing this function must never do for it is take the pages away. The
 * site's WRITE endpoints refuse separately (`visitorWriteRefusal`), which is
 * where they have to be anyway — `/api` is not in this middleware's matcher.
 *
 * An unrecognised or absent `mode` blocks, matching the pure default: a
 * strictness this build cannot read is treated as `full`, so an older
 * verdict route meeting a newer middleware fails toward the shipped
 * behaviour rather than toward serving a locked site.
 */
async function hostVerdict(
  origin: string,
  tenantHost: string,
): Promise<{
  blocked: boolean
  attribution: boolean
  overQuota: boolean
  contained: boolean
  approvedImageHosts: string[]
  approvedMediaHosts: string[]
  approvedFontHosts: string[]
  approvedFormActions: string[]
  approvedConnectHosts: string[]
  approvedFrameHosts: string[]
  runsMeasurement: boolean
  siteOrigins: string[]
  preview: boolean
  previewPaths: string[]
  maintenance: boolean
  videoEmbedPosters: boolean
}> {
  const cached = lockdownVerdicts.get(tenantHost)
  if (cached && Date.now() - cached.at < LOCKDOWN_VERDICT_TTL_MS) {
    return {
      blocked: cached.blocked,
      attribution: cached.attribution,
      overQuota: cached.overQuota,
      contained: cached.contained,
      approvedImageHosts: cached.approvedImageHosts,
      approvedMediaHosts: cached.approvedMediaHosts,
      approvedFontHosts: cached.approvedFontHosts,
      approvedFormActions: cached.approvedFormActions,
      approvedConnectHosts: cached.approvedConnectHosts,
      approvedFrameHosts: cached.approvedFrameHosts,
      runsMeasurement: cached.runsMeasurement,
      siteOrigins: cached.siteOrigins,
      preview: cached.preview,
      previewPaths: cached.previewPaths,
      maintenance: cached.maintenance,
      videoEmbedPosters: cached.videoEmbedPosters,
    }
  }
  let blocked = false
  // Platform attribution (AGL-2088) rides on the SAME verdict — the route
  // already holds the host and org docs the answer needs, so a header that
  // honours the `whiteLabel` entitlement costs no additional edge round trip.
  //
  // ⚠️ THE TWO FIELDS FAIL IN OPPOSITE DIRECTIONS, and the initialisers above
  // and here are the whole mechanism. `blocked` starts false so an unreachable
  // verdict keeps customer sites serving — an outage is not a takedown.
  // `attribution` starts false so the same unreachable verdict emits NOTHING:
  // a fetch that throws, a non-200, unparseable JSON, or a response from an
  // older deployment that has no `attribution` field at all must never be read
  // as "this site is not white-labelled". Only an explicit `true` emits.
  let attribution = false
  // THE FREE PLAN'S BANDWIDTH CAP (AGL-1967/2070/2155), and it starts FALSE
  // with `blocked` rather than with `attribution`, because it fails in the
  // same direction: an unreachable verdict, a non-200, unparseable JSON, or a
  // response from an older deployment that has no `overQuota` field at all
  // must all keep the site serving. A cap is a cost control; an outage that
  // reads as a cap would take every free site on the platform down at once,
  // which is a far worse day than the egress bill it was protecting.
  //
  // ⚠️ ENFORCING HERE IS THE POINT, exactly as it is for the lock. Only the
  // middleware runs before the ISR cache, and a capped site's remaining
  // egress is served from that cache — a gate in the loader alone would let a
  // viral free site keep serving its hot pages indefinitely while the cap
  // "engaged" against pages nobody was requesting.
  let overQuota = false
  // The abuse ceiling (AGL-2690) rides the same verdict and fails the same
  // way: false when the route is unreachable, so a verdict we could not read
  // never takes a site off the air.
  let contained = false
  /**
   * ⚠️ THIS ONE FAILS BY GOING STALE, not by emptying (AGL-1152).
   *
   * The three flags above each fail toward a safe CONSTANT. This cannot: an
   * empty list is not a neutral default, it is the strictest possible policy,
   * and once `img-src` is enforcing it would blank every approved host's
   * images on every site that uses one — turning a verdict outage into a
   * platform-wide visual outage on customers' businesses.
   *
   * So the initialiser is the LAST KNOWN GOOD list rather than `[]`, read from
   * the memo even when that entry has aged out. A site that has been served
   * once keeps its policy through an outage; a cold instance that has never
   * reached the verdict route gets `[]`, which is the shipped baseline and
   * still serves first-party and Storage images.
   *
   * The route answers `approvedImageHosts: null` from its own catch for the
   * same reason — "we could not ask" and "this owner approved nothing" are
   * different facts and must not share an encoding.
   */
  let approvedImageHosts: string[] = cached?.approvedImageHosts ?? []
  // Stale-retentive exactly like images above: a verdict outage must not read
  // as "the owner approved nothing".
  let approvedMediaHosts: string[] = cached?.approvedMediaHosts ?? []
  let approvedFontHosts: string[] = cached?.approvedFontHosts ?? []
  let approvedFormActions: string[] = cached?.approvedFormActions ?? []
  // Stale-retentive with the four beside it, and the one whose loss is
  // quietest: a `srcdoc` iframe inherits `connect-src`, so an emptied list
  // during a verdict outage would break an author's embedded widget rather
  // than anything of ours.
  let approvedConnectHosts: string[] = cached?.approvedConnectHosts ?? []
  // Stale-retentive with the rest: a site's embedded video or booking widget
  // must not go to an empty box because a verdict fetch failed.
  let approvedFrameHosts: string[] = cached?.approvedFrameHosts ?? []
  // Stale-retentive for the same reason as the list beside it: losing this to
  // an outage would blank a site's analytics beacons rather than its images,
  // which is quieter and therefore worse.
  let runsMeasurement: boolean = cached?.runsMeasurement ?? false
  // Stale-retentive with the rest: a site's own addresses going missing during
  // an outage would refuse its own images.
  let siteOrigins: string[] = cached?.siteOrigins ?? []
  // Preview (AGL-4086) is stale-retentive too, and it is safe in BOTH
  // directions: it only decides whether a request carrying a team cookie is
  // sent around the cache to be checked. What the PUBLIC sees is the loader's
  // decision, from the host document, so a verdict outage can neither show a
  // site in preview to a stranger nor hide a public one.
  let preview: boolean = cached?.preview ?? false
  let previewPaths: string[] = cached?.previewPaths ?? []
  // Maintenance mode (AGL-4110) starts FALSE, with `blocked`, and is not
  // stale-retentive: it only decides whether the 503 page the loader already
  // serves goes out as a 503. An unreachable verdict therefore sends it as it
  // always went, a 200, rather than holding a 503 on a site that may have come
  // back while the verdict was away. An outage is not a maintenance window.
  let maintenance = false
  // Video host stills (AGL-4140): stale-retentive with `runsMeasurement`. A
  // page cached while the flag was on shows a still, and a verdict outage
  // must not refuse it; a cold instance that never read a verdict starts off,
  // the shipped policy.
  let videoEmbedPosters: boolean = cached?.videoEmbedPosters ?? false
  try {
    // The body is read inside the deadline too: a verdict that never answers,
    // or answers with a body that never ends, is the outage case below — not
    // a request every page of the site waits on (AGL-3565).
    const verdict = await boundedAwait(
      (signal) =>
        fetch(
          `${origin}/api/lockdown-verdict?host=${encodeURIComponent(tenantHost)}`,
          { headers: { accept: 'application/json' }, signal },
        ).then(async (response) =>
          response.ok ? { data: await response.json().catch(() => null) } : null,
        ),
      LOCKDOWN_VERDICT_DEADLINE_MS,
      null,
      'tenant-middleware.lockdown-verdict',
    )
    if (verdict) {
      const data = verdict.data as {
        locked?: boolean
        mode?: string
        attribution?: boolean
        overQuota?: boolean
        contained?: boolean
        approvedImageHosts?: unknown
        approvedMediaHosts?: unknown
        approvedFontHosts?: unknown
        approvedFormActions?: unknown
        approvedConnectHosts?: unknown
        approvedFrameHosts?: unknown
        runsMeasurement?: boolean
        siteOrigins?: unknown
        preview?: unknown
        previewPaths?: unknown
        maintenance?: unknown
        videoEmbedPosters?: unknown
      } | null
      blocked = data?.locked === true && data?.mode !== 'read-only'
      attribution = data?.attribution === true
      overQuota = data?.overQuota === true
      contained = data?.contained === true
      // Only an ARRAY replaces what we hold. `null` is the route saying it
      // could not read the host doc, and an older deployment that predates
      // this field sends nothing at all — both must keep the last known good
      // list rather than silently narrowing the policy.
      const strings = (value: unknown): string[] =>
        (value as unknown[]).filter(
          (entry): entry is string => typeof entry === 'string',
        )
      if (Array.isArray(data?.approvedMediaHosts)) {
        approvedMediaHosts = strings(data.approvedMediaHosts)
      }
      if (Array.isArray(data?.approvedFontHosts)) {
        approvedFontHosts = strings(data.approvedFontHosts)
      }
      if (Array.isArray(data?.approvedFormActions)) {
        approvedFormActions = strings(data.approvedFormActions)
      }
      if (Array.isArray(data?.approvedConnectHosts)) {
        approvedConnectHosts = strings(data.approvedConnectHosts)
      }
      if (Array.isArray(data?.approvedFrameHosts)) {
        approvedFrameHosts = strings(data.approvedFrameHosts)
      }
      if (Array.isArray(data?.approvedImageHosts)) {
        approvedImageHosts = data.approvedImageHosts.filter(
          (entry): entry is string => typeof entry === 'string',
        )
      }
      if (typeof data?.runsMeasurement === 'boolean') {
        runsMeasurement = data.runsMeasurement
      }
      if (Array.isArray(data?.siteOrigins)) {
        siteOrigins = data.siteOrigins.filter(
          (entry): entry is string => typeof entry === 'string',
        )
      }
      if (typeof data?.preview === 'boolean') preview = data.preview
      if (typeof data?.videoEmbedPosters === 'boolean') {
        videoEmbedPosters = data.videoEmbedPosters
      }
      maintenance = data?.maintenance === true
      if (Array.isArray(data?.previewPaths)) {
        previewPaths = strings(data.previewPaths)
      }
    }
  } catch {
    // Fail open on the lock and the cap, closed on the attribution.
  }
  lockdownVerdicts.set(tenantHost, {
    at: Date.now(),
    blocked,
    attribution,
    overQuota,
    contained,
    approvedImageHosts,
    approvedMediaHosts,
    approvedFontHosts,
    approvedFormActions,
    approvedConnectHosts,
    approvedFrameHosts,
    runsMeasurement,
    siteOrigins,
    preview,
    previewPaths,
    maintenance,
    videoEmbedPosters,
  })
  return {
    blocked,
    attribution,
    overQuota,
    contained,
    approvedImageHosts,
    approvedMediaHosts,
    approvedFontHosts,
    approvedFormActions,
    approvedConnectHosts,
    approvedFrameHosts,
    runsMeasurement,
    siteOrigins,
    preview,
    previewPaths,
    maintenance,
    videoEmbedPosters,
  }
}

/**
 * Does this request carry a team cookie? (AGL-4086)
 *
 * PRESENCE ONLY. No secret lives at the edge: the preview route verifies the
 * cookie in Node — the site-preview token against the site the request
 * resolved to, the edit hint against the account and its role on this site —
 * and a forged or stale one buys an uncached render of exactly what the
 * public sees. The `x-revalidate-secret` rule is the same division.
 */
function carriesSitePreviewCookie(req: Parameters<NextMiddleware>[0]): boolean {
  return Boolean(
    req.cookies.get(SITE_PREVIEW_COOKIE)?.value ||
      req.cookies.get(SITE_PREVIEW_EDIT_HINT_COOKIE)?.value,
  )
}

/**
 * Site redirects keep the visitor's query string.
 *
 * The loader applies a site's redirect rules from an ISR-cached render keyed
 * on the PATH, so the query never reaches it: `example.com/booth?ref=flyer`
 * arrived at the rule's destination without `ref`. Only this middleware sees
 * the query, and it cannot read Firestore, so a request that CARRIES one asks
 * `/api/redirect-verdict` whether its path redirects — the fetch-a-verdict
 * pattern of the lockdown check above — and answers the redirect itself with
 * the visitor's parameters merged in (`withVisitorQuery`: the rule's own
 * parameters win, the rest are added).
 *
 * A request without a query is untouched: it costs no fetch, and the loader's
 * redirect serves it exactly as before. Memoized per host and path for as long
 * as a rule edit takes to go live through the loader (30s), negative answers
 * included, since most query-bearing requests are ordinary pages with
 * campaign tags.
 *
 * FAILS TOWARD THE PAGE: an unreachable or slow verdict means no redirect
 * here, the request is rewritten as usual, and the loader still redirects it —
 * without the visitor's query, which is the old behaviour, never a lost rule.
 */
const REDIRECT_VERDICT_TTL_MS = 30_000
/** Short, unlike the lockdown deadline: the page is the fallback, not an outage. */
const REDIRECT_VERDICT_DEADLINE_MS = 1_500
/** Bounds the memo; the oldest entry goes first. */
const REDIRECT_VERDICT_MAX_ENTRIES = 2_000
const redirectVerdicts = new Map<
  string,
  { at: number; destination: string | null; statusCode: number }
>()

async function redirectVerdict(
  origin: string,
  tenantHost: string,
  pathname: string,
): Promise<{ destination: string; statusCode: number } | null> {
  const key = `${tenantHost} ${pathname}`
  const cached = redirectVerdicts.get(key)
  if (cached && Date.now() - cached.at < REDIRECT_VERDICT_TTL_MS) {
    return cached.destination
      ? { destination: cached.destination, statusCode: cached.statusCode }
      : null
  }
  const verdict = await boundedAwait(
    (signal) =>
      fetch(
        `${origin}/api/redirect-verdict?host=${encodeURIComponent(tenantHost)}&path=${encodeURIComponent(pathname)}`,
        { headers: { accept: 'application/json' }, signal },
      ).then(async (response) =>
        response.ok ? await response.json().catch(() => null) : null,
      ),
    REDIRECT_VERDICT_DEADLINE_MS,
    null,
    'tenant-middleware.redirect-verdict',
  ).catch(() => null)
  // Not memoized when the route could not answer: the next request asks again
  // rather than holding a guess for 30 seconds.
  if (!verdict || typeof verdict !== 'object') return null
  const data = verdict as { destination?: unknown; statusCode?: unknown }
  const destination =
    typeof data.destination === 'string' && data.destination
      ? data.destination
      : null
  const statusCode = [301, 302, 307, 308].includes(data.statusCode as number)
    ? (data.statusCode as number)
    : 302
  if (redirectVerdicts.size >= REDIRECT_VERDICT_MAX_ENTRIES) {
    const oldest = redirectVerdicts.keys().next().value
    if (oldest !== undefined) redirectVerdicts.delete(oldest)
  }
  redirectVerdicts.set(key, { at: Date.now(), destination, statusCode })
  return destination ? { destination, statusCode } : null
}

export const middleware: NextMiddleware = async (req, event) => {
  // At most one line per isolate per five minutes: what keeps the log-drain
  // receiver's one-hour silence watcher honest now that the per-request trace
  // below is off by default (AGL-4121, `utils/middleware-log.ts`).
  middlewareHeartbeat()
  // The native apps' association documents (AGL-3817), FIRST: they are not a
  // page of any site, so no host is resolved, no lockdown verdict is spent and
  // no cookie is set. The route answers only for the platform's own home host
  // and 404s on every customer domain.
  const associationRoute = nativeAppAssociationRoute(req.nextUrl.pathname)
  if (associationRoute) {
    return NextResponse.rewrite(new URL(associationRoute, req.url))
  }
  const reqHost = req?.headers?.get('host') || 'app.aglyn.com'
  const AGLYN_TENANT_HOST_CNAME = process.env.AGLYN_TENANT_HOST_CNAME
  const AGLYN_TENANT_DEMO = process.env.AGLYN_TENANT_DEMO
  const VERCEL_ENV = process.env.VERCEL_ENV as EnvVercelEnv
  const IS_VERCEL = process.env.VERCEL
  /**
   * A real deployment, as opposed to localhost dev (AGL-2177).
   *
   * `IS_VERCEL` was doing two jobs and only one of them was Vercel's. Every
   * host-resolution branch below was gated on it, including the branch built
   * for an operator's own apex — so on a self-host container, where
   * `docker/tenant.Dockerfile` sets `AGLYN_STANDALONE=1` and never sets
   * `VERCEL`, NOTHING matched, control fell to the `default:` fallback, and
   * every visitor to every published site was 307'd to `app.aglyn.com`. The
   * serving half of a self-host install was inert, and its traffic went to us.
   *
   * So the two questions are separated. This one is "is this a deployment",
   * and it gates the branches that are true of ANY deployment: the operator's
   * configured apex, and the custom-domain fallback. `IS_VERCEL` stays exactly
   * where the branch is about AGLYN's own infrastructure — `.aglyn.app` and
   * `.vercel.app` — because those are our hostnames and must not start
   * matching on somebody else's box.
   */
  const IS_DEPLOYED = Boolean(IS_VERCEL) || process.env.AGLYN_STANDALONE === '1'
  const NODE_ENV = process.env.NODE_ENV
  const PROD_NODE_ENV = NODE_ENV === 'production'
  const PROD_VERCEL_ENV = VERCEL_ENV === 'production'
  const PREV_VERCEL_ENV = VERCEL_ENV === 'preview'

  middlewareDebug(
    'process.env.VERCEL_ENV=',
    VERCEL_ENV,
    'process.env.AGLYN_TENANT_DEMO=',
    AGLYN_TENANT_DEMO,
    'process.env.VERCEL=',
    IS_VERCEL,
    'reqHost=',
    reqHost,
    "req?.headers?.get('host')=",
    req?.headers?.get('host'),
  )

  // If localhost, assign the host value manually
  // If prod, get the custom domain/subdomain value by removing the root URL
  // (in the case of "test.vercel.app", "vercel.app" is the root URL)
  let tenantHost: string

  /**
   * The apex an operator's own site subdomains hang off (AGL-2217).
   *
   * WITHOUT this branch a self-host install serves ONE site. With
   * `AGLYN_TENANT_HOST_CNAME=sites.example.com`, `acme.sites.example.com`
   * matched the `.${AGLYN_TENANT_HOST_CNAME}` case below — which assigns the
   * APEX rather than stripping it — so every subdomain resolved to the same
   * tenant host. Measured through the real middleware:
   * `acme.sites.example.com` and `bravo.sites.example.com` both rewrote to
   * `/sites.example.com/`.
   *
   * `selfhost-host-resolution.spec.ts` was green throughout, because it
   * asserted only that a container does not 307 the visitor away. Serving the
   * wrong site is not a redirect.
   *
   * Read from `NEXT_PUBLIC_TENANT_DOMAIN`, and matched ONLY when it is set:
   * unset — which is how Aglyn's own deployment runs — this case is `false &&
   * …` and can never fire, so our routing is untouched. Set to `aglyn.app` it
   * strips exactly what the `IS_VERCEL` branch below already strips, so it is
   * unchanged in that shape too.
   *
   * The port is dropped before the comparison; the branches below compare the
   * raw `Host`, which quietly excludes an operator terminating TLS on a
   * non-standard port behind their proxy.
   */
  const TENANT_SUBDOMAIN_APEX = process.env.NEXT_PUBLIC_TENANT_DOMAIN?.trim()
  const reqHostname = reqHost.split(':')[0].toLowerCase()

  switch (true) {
    // An operator's own `{site}.{apex}` (AGL-2217), ahead of the apex case
    // below because both match and only this one recovers the subdomain.
    case Boolean(TENANT_SUBDOMAIN_APEX) &&
      reqHostname.endsWith(`.${TENANT_SUBDOMAIN_APEX}`): {
      const label = reqHostname.slice(
        0,
        -(String(TENANT_SUBDOMAIN_APEX).length + 1),
      )
      middlewareDebug(
        'Tenant Host Switch=',
        'operator-apex',
        'TENANT_SUBDOMAIN_APEX=',
        TENANT_SUBDOMAIN_APEX,
        'label=',
        label,
      )
      // A multi-label prefix (`a.b.sites.example.com`) is not a site name;
      // fall through to the custom-domain path rather than inventing one.
      if (label && !label.includes('.')) {
        tenantHost = label
        break
      }
      tenantHost = `cname--${reqHostname}`
      break
    }
    // Deployment
    case IS_DEPLOYED && reqHost === AGLYN_TENANT_HOST_CNAME:
    case IS_DEPLOYED && reqHost.endsWith(`.${AGLYN_TENANT_HOST_CNAME}`):
      middlewareDebug(
        'Tenant Host Switch',
        'assign',
        'reqHost == AGLYN_TENANT_HOST_CNAME=',
        reqHost === AGLYN_TENANT_HOST_CNAME,
        'reqHost.endsWith(`.${AGLYN_TENANT_HOST_CNAME}`)=',
        reqHost.endsWith(`.${AGLYN_TENANT_HOST_CNAME}`),
      )
      tenantHost = AGLYN_TENANT_HOST_CNAME
      break
    // Subdomain deployment
    case IS_VERCEL && reqHost.endsWith(`.aglyn.app`):
      middlewareDebug(
        'Tenant Host Switch=',
        'replace',
        'request.endsWith=',
        '.aglyn.app',
        '.replace(`.aglyn.app`)=',
        reqHost.replace(`.aglyn.app`, ''),
      )
      tenantHost = reqHost.replace(`.aglyn.app`, '')
      break
    // Vercel deployment urls (preview, branch and canonical project domains)
    case IS_VERCEL && reqHost.endsWith('.vercel.app'):
    case reqHost === 'app.aglyn.com':
    case reqHost === 'localhost:4500': {
      const override =
        req.nextUrl.searchParams.get(TENANT_HOST_PARAM) ||
        req.cookies.get(TENANT_HOST_COOKIE)?.value
      middlewareDebug(
        'Tenant Host Switch=',
        'assign',
        "reqHost.endsWith('.vercel.app')=",
        reqHost.endsWith('.vercel.app'),
        "reqHost === 'app.aglyn.com'=",
        reqHost === 'app.aglyn.com',
        "reqHost === 'localhost:4500'=",
        reqHost === 'localhost:4500',
        'override=',
        override,
        'request.match=',
        override || AGLYN_TENANT_DEMO || 'demo',
      )
      tenantHost = override || AGLYN_TENANT_DEMO || 'demo'
      break
    }
    // Local preview dev/test
    case reqHost.endsWith(`.localhost:4500`):
      middlewareDebug(
        'Tenant Host Switch=',
        'replace',
        'request.endsWith=',
        '.localhost:4500',
        '.replace(`.localhost:4500`)=',
        reqHost.replace(`.localhost:4500`, ''),
      )
      tenantHost = reqHost.replace(`.localhost:4500`, '') || 'demo'
      break
    default: {
      // Custom domains (AGL-166): any other hostname is a customer domain
      // CNAMEd at Vercel. The edge runtime can't query Firestore, so the
      // hostname travels as a `cname--` sentinel and getStaticProps
      // resolves it via host.cname (unknown domains 404 there). Only
      // host-shaped names proceed; garbage still bounces to the console.
      const hostname = reqHost.split(':')[0].toLowerCase()
      if (
        IS_DEPLOYED &&
        /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(
          hostname,
        )
      ) {
        middlewareDebug('Tenant Host Switch=', 'cname', 'hostname=', hostname)
        tenantHost = `cname--${hostname}`
        break
      }
      // The CONFIGURED console, not ours (AGL-2176). A visitor who reached a
      // self-hoster's tenant runtime on a name it cannot resolve was sent to
      // Aglyn's sign-in page — their user, our domain, mid-session.
      const consoleOrigin =
        process.env.NEXT_PUBLIC_CONSOLE_URL?.trim() || 'https://app.aglyn.com'
      middlewareDebug(
        'Tenant Host Switch=',
        'Redirecting',
        'req.nextUrl.pathname=',
        req.nextUrl.pathname,
        'Destination=',
        consoleOrigin,
      )
      return NextResponse.redirect(consoleOrigin)
    }
  }

  if (
    req.nextUrl.pathname === '/login' &&
    (req.cookies.get('next-auth.session-token') ||
      req.cookies.get('__Secure-next-auth.session-token'))
  ) {
    middlewareDebug(
      'Tenant Host Switch=',
      'Redirecting',
      '/login=',
      req.cookies.get('next-auth.session-token'),
      '"" OR=',
      req.cookies.get('__Secure-next-auth.session-token'),
    )
    return NextResponse.redirect(new URL('/', req.url))
  }

  // Lockdown (AGL-1501): a locked host serves the 503 notice for EVERY
  // matched path — pages, sitemap, robots, manifest, feeds — before any
  // cached HTML can answer. Checked ahead of the SEO rewrites on purpose so
  // a taken-down site stops advertising its content too.
  const verdict = await hostVerdict(req.nextUrl.origin, tenantHost)
  // The bandwidth cap (AGL-2155) and the abuse ceiling (AGL-2690) rewrite to
  // the SAME notice route, which re-derives which of the three it is and words
  // itself accordingly. A lock OUTRANKS a cap outranks a containment by
  // falling first: all three serve a 503, but a staff takedown must not be
  // described to a visitor as a traffic limit.
  //
  // The ceiling is here rather than left to the loader for the reason the cap
  // is: the notice a contained site serves comes out of the ISR cache, so a
  // state the loader alone decides is a state cached pages sail straight past.
  // It is also the state with no write to hook — it clears by the calendar —
  // so this verdict, recomputed every time the memo expires, is what bounds
  // the month roll to seconds instead of to the page's revalidate window.
  if (verdict.blocked || verdict.overQuota || verdict.contained) {
    const lockedUrl = req.nextUrl.clone()
    lockedUrl.pathname = '/api/locked'
    lockedUrl.search = ''
    lockedUrl.searchParams.set('host', tenantHost)
    // The host ALSO travels as a request header, exactly like the SEO
    // rewrites below: a route handler behind a rewrite sees the ORIGINAL
    // request URL, so a query set on the rewrite target alone never reaches
    // it (verified against a production-mode server, AGL-1501) — the header
    // is what survives.
    const lockedHeaders = new Headers(req.headers)
    lockedHeaders.set('x-aglyn-tenant-host', tenantHost)
    return NextResponse.rewrite(lockedUrl, {
      request: { headers: lockedHeaders },
    })
  }

  // The leaving notice (AGL-3452): a new free site's links to other domains
  // come to `/_aglyn/leaving` on the site's own host. Served by an api route
  // for the reasons `/api/locked` is — status codes and no page chrome — and
  // reached through this rewrite so it is only ever answered for the site the
  // request's own host resolved to. Below the lockdown branch, so a locked
  // site's notice is the lockdown notice.
  if (req.nextUrl.pathname === LEAVING_NOTICE_PATH) {
    const leavingUrl = req.nextUrl.clone()
    leavingUrl.pathname = '/api/leaving'
    // The header, not a query: a rewrite target's query does not reach the
    // handler (AGL-1501), and the visitor's own query is the notice's input.
    const leavingHeaders = new Headers(req.headers)
    leavingHeaders.set('x-aglyn-tenant-host', tenantHost)
    return NextResponse.rewrite(leavingUrl, {
      request: { headers: leavingHeaders },
    })
  }

  // A store that answers like WooCommerce: apps that link stores only through
  // their WooCommerce connector call `/wp-json/…` (or WordPress's plain form,
  // `/?rest_route=…`) and send the owner to `/wc-auth/v1/authorize` on the
  // store's own domain. All of it is the commerce plugin's machine route
  // (`commerce/woo/:host`), handed the host label in the path and the
  // original path in a header, because a rewrite target's query does not
  // reach the handler (AGL-1501) while the original URL does. Below the
  // lockdown branch, so a locked site answers nothing here either; above the
  // redirects, so a site redirect can never capture an app's API call.
  if (isWooCompatiblePath(req.nextUrl.pathname, req.nextUrl.searchParams)) {
    const wooUrl = req.nextUrl.clone()
    wooUrl.pathname = `/api/commerce/woo/${encodeURIComponent(tenantHost)}`
    const wooHeaders = new Headers(req.headers)
    wooHeaders.set('x-aglyn-tenant-host', tenantHost)
    wooHeaders.set('x-aglyn-woo-path', req.nextUrl.pathname)
    return NextResponse.rewrite(wooUrl, { request: { headers: wooHeaders } })
  }

  // Site redirects keep the visitor's query string: see `redirectVerdict`.
  // Below the lockdown and leaving branches, so a locked site redirects
  // nowhere; skipped for an entry preview, whose token is the query.
  if (
    req.nextUrl.search &&
    (req.method === 'GET' || req.method === 'HEAD') &&
    !req.nextUrl.searchParams.has(ENTRY_PREVIEW_PARAM)
  ) {
    const redirect = await redirectVerdict(
      req.nextUrl.origin,
      tenantHost,
      req.nextUrl.pathname,
    )
    if (redirect) {
      // Absolute against the request (AGL-4153): Next's middleware adapter
      // parses `Location` with no base, so an on-site destination such as
      // `/pricing?plan=pro` threw there and the request failed as a 500. An
      // absolute destination comes out as it went in, and the adapter turns a
      // same-host one back into a relative `Location` itself.
      return new NextResponse(null, {
        status: redirect.statusCode,
        headers: {
          Location: new URL(
            withVisitorQuery(redirect.destination, req.nextUrl.search),
            req.url,
          ).toString(),
        },
      })
    }
  }

  // Per-host SEO files resolve through api routes (SEO Toolkit). Clone the
  // request URL so the host query survives the rewrite.
  //
  // `manifest.webmanifest` joins them for the same reason (AGL-1252): the
  // matcher above excludes anything matching `[\w-]+\.\w+`, so a manifest
  // served from a `[host]/…` route would never be rewritten and would 404 on
  // every site.
  const SEO_REWRITES: Record<string, string> = {
    '/sitemap.xml': '/api/sitemap',
    '/robots.txt': '/api/robots',
    '/manifest.webmanifest': '/api/manifest',
    // Agent discovery (AGL-2716). Same shape and same reason as the three
    // above: a per-host file whose contents are a function of the host record,
    // so it cannot be a static file in `public/`.
    '/llms.txt': '/api/llms',
    '/openapi.json': '/api/openapi',
    // RFC 9727 reserves the public path; the handler is an api route like its
    // neighbours, because the document is a function of the host record.
    '/.well-known/api-catalog': '/api/api-catalog',
  }
  // A collection's feed at `/{collection}/rss.xml` (AGL-1385). The feed route
  // has existed since AGL-81 and was reachable only as
  // `/api/collections-rss?host=cname--acme.com&collection=blog` — a URL whose
  // host parameter is an internal sentinel, so nothing could link to it and
  // nothing did. This is the linkable form: no host to get right, and it
  // survives a domain change because the middleware resolves the host per
  // request.
  const rssMatch = /^\/([\w-]+)\/rss\.xml$/.exec(req.nextUrl.pathname)
  // A child sitemap — `/sitemaps/{section}/{page}.xml` (AGL-2520). `/sitemap.xml`
  // above is now the INDEX that names these, and each one answers for a single
  // section of the site so no file can outgrow the protocol's 50,000-URL cap.
  //
  // Only the PREFIX is matched here, and the whole path is forwarded: the
  // section grammar has one parser, in the route handler, and duplicating it in
  // the edge bundle would be a second definition free to drift. The path is
  // forwarded rather than left to be re-read because a rewrite target's query
  // is not guaranteed to reach a route handler while the original request URL
  // is (AGL-1501) — this carries the answer either way.
  const childSitemap = req.nextUrl.pathname.startsWith('/sitemaps/')
  // The origin-level icons (AGL-3382). `/favicon.ico` was a static file in
  // `public/` — Aglyn's mark — and the touch icons were 404s, so every
  // unfurler that found no link on the page previewed the site as Aglyn. Which
  // of the two was asked for travels as a header, like the collection above.
  const siteIcon = SITE_ICON_PATHS[req.nextUrl.pathname]
  if (siteIcon) {
    const iconUrl = req.nextUrl.clone()
    iconUrl.pathname = '/api/site-icon'
    iconUrl.searchParams.set('host', tenantHost)
    iconUrl.searchParams.set('icon', siteIcon)
    const iconHeaders = new Headers(req.headers)
    iconHeaders.set('x-aglyn-tenant-host', tenantHost)
    iconHeaders.set('x-aglyn-site-icon', siteIcon)
    return NextResponse.rewrite(iconUrl, { request: { headers: iconHeaders } })
  }
  // `/ads.txt` and `/app-ads.txt` (`ads-txt.ts`): one route serves both, so
  // which file was asked for travels in a header, as the icon does above.
  const adsTxt = adsTxtKindForPath(req.nextUrl.pathname)
  if (adsTxt) {
    const adsUrl = req.nextUrl.clone()
    adsUrl.pathname = '/api/ads-txt'
    adsUrl.searchParams.set('host', tenantHost)
    adsUrl.searchParams.set('file', adsTxt)
    const adsHeaders = new Headers(req.headers)
    adsHeaders.set('x-aglyn-tenant-host', tenantHost)
    adsHeaders.set(ADS_TXT_KIND_HEADER, adsTxt)
    return NextResponse.rewrite(adsUrl, { request: { headers: adsHeaders } })
  }
  const seoPathname = rssMatch
    ? '/api/collections-rss'
    : childSitemap
      ? '/api/sitemap'
      : SEO_REWRITES[req.nextUrl.pathname]
  if (seoPathname) {
    const seoUrl = req.nextUrl.clone()
    seoUrl.pathname = seoPathname
    seoUrl.searchParams.set('host', tenantHost)
    if (rssMatch) seoUrl.searchParams.set('collection', rssMatch[1])
    if (childSitemap) {
      seoUrl.searchParams.set('sitemapPath', req.nextUrl.pathname)
    }
    // The query can be dropped across rewrites, so the resolved tenant host
    // also travels as a request header the api routes prefer.
    const seoHeaders = new Headers(req.headers)
    seoHeaders.set('x-aglyn-tenant-host', tenantHost)
    /*
      The COLLECTION travels the same way (AGL-2716), and until now it did not.

      `host` was given a header for exactly this reason and its neighbour was
      left on the query alone, so `/{collection}/rss.xml` resolved the site and
      then answered `400 Missing host or collection` — MEASURED against the dev
      server, where the rewrite target's query does not reach the handler. It is
      the same trap AGL-1501 documents for `/api/locked` and that the Markdown
      route below carries its path around.
    */
    if (rssMatch) seoHeaders.set('x-aglyn-collection', rssMatch[1])
    if (childSitemap) {
      seoHeaders.set('x-aglyn-sitemap-path', req.nextUrl.pathname)
    }
    return NextResponse.rewrite(seoUrl, { request: { headers: seoHeaders } })
  }

  /*
   * MARKDOWN CONTENT NEGOTIATION (AGL-2716, acceptmarkdown.com).
   *
   * Two spellings reach the same handler, and both have to be decided HERE
   * rather than in the page:
   *
   *  - `Accept: text/markdown`, parsed properly — q-values, specificity and
   *    `q=0` — by `wantsMarkdown`. A substring test on this header serves raw
   *    Markdown to Chrome, whose document `Accept` ends in the full wildcard.
   *  - a `.md` suffix on the path, which is the llmstxt.org convention and the
   *    only spelling available to an agent whose fetch tool sets no headers.
   *
   * WHY MIDDLEWARE. A `page.tsx` can only return a React tree, so the
   * catch-all has no way to answer one request with HTML and the next with
   * `text/markdown`. A rewrite to a route handler does — and it also keeps the
   * ISR cache honest, because the two representations become two paths and
   * therefore two cache keys, rather than one key that can serve neither
   * honestly. That is the same trade the scheme segment below makes.
   *
   * Placed AFTER the lockdown check and the SEO rewrites, deliberately: a
   * locked site must not answer a Markdown request with its content, and
   * `/robots.txt` is a text file that has no Markdown variant to negotiate.
   */
  /*
   * 406 NOT ACCEPTABLE — the fourth of acceptmarkdown.com's four checks, and
   * the one that is easy to get dangerously wrong.
   *
   * This fires ONLY when the request accepts NEITHER representation the site
   * can produce: every entry in `Accept` is either unmatched or explicitly
   * refused with `q=0`. `Accept: application/pdf` is the case. A missing
   * header, the full wildcard, `text/html`, `text/markdown` and every real
   * browser header all fall through — the guide's own warning is that
   * implementations 406 far too eagerly, and a 406 on an ordinary page request
   * is an outage for whoever sent it.
   *
   * The body lists what IS available, as RFC 9110 §15.5.7 recommends, because
   * the client here is an agent: one that is told the alternatives can retry
   * correctly on its next call instead of writing the URL off.
   *
   * `no-store`, because the correct answer to this URL depends entirely on a
   * request header — caching the refusal would hand it to the next client that
   * asked properly.
   */
  const accept = req.headers.get('accept')
  if (isPageUnacceptable(accept)) {
    return new Response(notAcceptableBody(accept), {
      status: 406,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        Vary: 'Accept',
        'Cache-Control': 'no-store',
      },
    })
  }

  const markdownSuffix = /\.md$/i.test(req.nextUrl.pathname)
  /*
    `/search` is EXCLUDED, and not because it is hard.

    The results page computes its results in the BROWSER — the server render is
    the empty shell, and `search-results.component.tsx` says so. A Markdown
    variant of it would therefore be a heading and no results: a document that
    answers the question wrongly rather than not at all. Serving HTML here is
    the honest answer, and `/openapi.json` describes the search operation as
    HTML-only for the same reason, so nothing advertises a variant that does
    not exist.
  */
  const negotiable = !req.nextUrl.pathname.startsWith('/search')
  if (negotiable && (markdownSuffix || wantsMarkdown(req.headers.get('accept')))) {
    const markdownUrl = req.nextUrl.clone()
    markdownUrl.pathname = '/api/markdown'
    markdownUrl.search = ''
    markdownUrl.searchParams.set('host', tenantHost)
    markdownUrl.searchParams.set(
      'path',
      // The `.md` is the REQUEST's spelling of "give me markdown", not part of
      // the page's address — `/pricing.md` and `/pricing` are one page.
      markdownSuffix
        ? // `/index.md` — and ONLY that exact path — is the home page's `.md`
          // spelling: the root has no filename to hang a suffix on, so it
          // takes the directory-index convention and maps back to `/`.
          //
          // Scoped to the whole path rather than to any trailing `/index.md`,
          // so `/blog/index.md` still addresses a page called `index` under
          // `/blog` if one exists. The one collision this DOES create is a
          // top-level screen published at `/index`, whose Markdown form is
          // shadowed by the home page's. `index` is not a reserved slug, so
          // that is a real if unlikely case; the home page is the one every
          // agent tries first, and it is the one worth spelling.
          /^\/index\.md$/i.test(req.nextUrl.pathname)
          ? '/'
          : req.nextUrl.pathname.replace(/\.md$/i, '')
        : req.nextUrl.pathname,
    )
    if (markdownSuffix) markdownUrl.searchParams.set('md', '1')
    // The query the page itself was given (a search `?q=`, a paginated list)
    // travels too: the Markdown of `/search?q=widgets` is the results for
    // widgets, not an empty results page.
    for (const [key, value] of req.nextUrl.searchParams) {
      if (key !== 'host' && key !== 'path' && key !== 'md') {
        markdownUrl.searchParams.set(key, value)
      }
    }
    /*
      ⚠️ THE PATH TRAVELS AS A HEADER, and it has to.

      A route handler behind a rewrite sees the ORIGINAL REQUEST URL — the same
      trap `/api/sitemap` documents at AGL-1501 — so the `path` set on the
      rewrite target above never reaches the handler. MEASURED before this
      line existed: `GET /home` with `Accept: text/markdown` reached the
      handler, which read no `path`, resolved the empty slug, and answered a
      Markdown 404 for a page that serves 200 as HTML. The query is still set
      as well, for the direct `/api/markdown?host=&path=` call, which has no
      rewrite in front of it and therefore no header.
    */
    const markdownHeaders = new Headers(req.headers)
    markdownHeaders.set('x-aglyn-tenant-host', tenantHost)
    markdownHeaders.set(
      'x-aglyn-markdown-path',
      markdownUrl.searchParams.get('path') ?? '/',
    )
    if (markdownSuffix) markdownHeaders.set('x-aglyn-markdown-suffix', '1')
    return NextResponse.rewrite(markdownUrl, {
      request: { headers: markdownHeaders },
    })
  }

  /**
   * THE VISITOR'S SCHEME, SPENT AS A PATH SEGMENT (AGL-2708).
   *
   * The scheme has to be decided before the first render, and this is the
   * layer that can decide it: middleware runs ahead of the cache on every
   * request, so reading the cookie and the client hint here costs nothing that
   * a cached page could have saved. Reading them in the render instead is what
   * took production down — a dynamic API under the catch-all's `revalidate`
   * throws `DYNAMIC_SERVER_USAGE` the moment the route regenerates.
   *
   * Putting the answer in the PATH is what makes the page cacheable again:
   * Next's route cache keys on the pathname, so `light` and `dark` are two
   * entries of one page rather than one entry that can serve neither honestly.
   * That is the trade `Vary` below was already written for — it splits the CDN
   * cache by the same axis, and the two headers only make sense together.
   */
  const scheme = resolveSchemeRouteSegment(
    parseThemeModeCookie(req.cookies.get(THEME_MODE_COOKIE)?.value),
    parseColorSchemeHint(req.headers.get(COLOR_SCHEME_HINT_HEADER)),
  )

  // Rewrite to the resolved tenant host as the first path segment and the
  // scheme as the second; the catch-all render lives at app
  // `[host]/[scheme]/[[...slug]]`. No `_sites` namespace is needed: the
  // matcher above already keeps `/api`, `/_next`, etc. off this rewrite, and
  // API routes are in `pages/api` (which win over the `[host]` catch-all).
  // Preserve the query string (search pages, tenantHost overrides).
  /**
   * A LIVE-SITE PREVIEW GOES TO A DIFFERENT ROUTE (AGL-3205).
   *
   * A request carrying `?aglyn_preview=…` is rewritten one segment deeper, to
   * `app/[host]/[scheme]/aglyn-preview/[[...slug]]`, which is `force-dynamic`.
   * The reader's address bar still says the post's real URL; what changes is
   * which Next route answers it, and that is the whole safety property:
   *
   *  - The catch-all is ISR-cached and Next keys that cache on the PATHNAME,
   *    not the query. A preview rendered there would be written into the
   *    entry the next anonymous visitor is served — an unpublished post,
   *    published by a cache, for an hour.
   *  - Telling them apart INSIDE the catch-all is not an option: any dynamic
   *    API (`searchParams`, `headers`, `cookies`) opts the entire tenant
   *    render out of static generation, for every page of every customer
   *    site. See the note on `revalidate` in that route.
   *
   * NOTHING IS VERIFIED HERE. The parameter only routes; the signature is
   * checked on the other side, in Node, against the host the request actually
   * resolved to and the collection and entry the path names — before anything
   * withheld is read. A forged parameter therefore buys an uncacheable render
   * of the public answer and nothing else.
   *
   * With no parameter this branch does not run and the rewrite below is
   * character-for-character what it has always been.
   */
  const previewing = Boolean(req.nextUrl.searchParams.get(ENTRY_PREVIEW_PARAM))
  /**
   * A SITE IN PREVIEW OR MAINTENANCE, ASKED FOR BY ITS TEAM, GOES THERE TOO
   * (AGL-4086).
   *
   * While a site is in maintenance or preview, or the page at this address is
   * in preview, the public is answered from the cached catch-all, whose loader
   * renders the 503 page or the built-in notice. A request that carries a team cookie is sent to
   * the same uncached route an entry preview uses, which checks the cookie in
   * Node and renders the whole site for the team, or the public answer for
   * anyone it does not believe. The team's render is never written to a cache
   * the public reads: the route is `force-dynamic` and this response says
   * `no-store` below.
   *
   * Only while the verdict says so. A public site's pages keep their
   * cache for every visitor, team members included.
   */
  const teamPreview =
    !previewing &&
    isSitePreviewRequest(verdict, req.nextUrl.pathname) &&
    carriesSitePreviewCookie(req)
  const uncached = previewing || teamPreview
  // The site's search has a route of its own, dynamic already, which verifies
  // the team itself: under the preview route `/search` would be a page lookup
  // that finds nothing.
  const teamSearch =
    teamPreview && req.nextUrl.pathname.replace(/\/+$/, '') === '/search'
  const routePrefix =
    uncached && !teamSearch ? `/${ENTRY_PREVIEW_ROUTE_SEGMENT}` : ''
  const rewrite = `/${tenantHost}/${scheme}${routePrefix}${req.nextUrl.pathname}${req.nextUrl.search}`
  middlewareDebug(
    'Tenant Host Switch=',
    'Rewriting',
    'rewrite=',
    // The token is a bearer capability and this line goes to the platform's
    // log, which outlives it and is readable by people the link was never
    // sent to. The ROUTE is what is worth logging; the signature is not.
    previewing
      ? rewrite.replace(
          new RegExp(`(${ENTRY_PREVIEW_PARAM}=)[^&]*`),
          '$1<redacted>',
        )
      : rewrite,
    'tenantHost=',
    tenantHost,
    'req.nextUrl.pathname=',
    req.nextUrl.pathname,
  )
  const baseDirectives = baseCspDirectives(
    process.env.NODE_ENV === 'production',
  )
  // The tenant sets NO `script-src`, in either header. Deliberate, and the
  // reasoning is worth keeping because the obvious fix does not work
  // (AGL-518 → AGL-523 → AGL-1228).
  //
  // There used to be a report-only `script-src 'self' 'nonce-…'
  // 'strict-dynamic'` here, described as gathering evidence before flipping to
  // enforcing. It gathered nothing. Measured on two live sites: a published
  // page carries **33 `<script>` tags and ZERO nonce attributes** while the
  // header advertised a nonce. Under `strict-dynamic` nothing but the nonce can
  // authorise a script, so all 33 violated the policy on every page load of
  // every published site — a policy structurally guaranteed to report
  // everything can never surface anything new. It was an experiment with no
  // power, costing a `randomUUID` and a header on every response, so it is
  // gone rather than left to look like evidence someone is waiting on.
  //
  // TWO independent causes, and fixing one alone changes nothing visible:
  //
  // 1. ISR. Tenant pages are cached: at revalidation they render outside any
  //    request, so there is no header to read and the payload carries
  //    `"nonce":"$undefined"`. Measured — two requests to one cached page
  //    returned BYTE-IDENTICAL HTML with a DIFFERENT nonce in each response
  //    header. A per-request nonce cannot match cached bytes. This is the one
  //    that blocks enforcing.
  // 2. Shadowing. The response CSP is mirrored onto the request, and Next
  //    resolves the nonce as `content-security-policy || …-report-only`, so an
  //    enforcing policy carrying no `script-src` short-circuits the `||`. Same
  //    defect AGL-523 fixed on the console. Sufficient on its own: the nonce
  //    would be `$undefined` here even with no caching at all.
  //
  // So someone who fixes only the shadowing will find the scripts still
  // unnonced, and should not read that as the fix having failed.
  //
  // Dropping `strict-dynamic` for a plain `script-src 'self'` is not an escape
  // either: Next emits INLINE scripts per page for RSC flight data, and
  // `'self'` alone blocks inline. Re-measured on production 2026-08-26,
  // `https://aglyn.com/pricing`: 62 `<script>` elements, EIGHT of them inline,
  // ZERO carrying a nonce — the inline set being the JSON-LD block and the
  // `self.__next_f.push([1,"…"])` flight payload, whose content IS the
  // serialized page tree.
  //
  // ## The two escapes that look available and are not (AGL-1152)
  //
  // 1. **A per-HOST nonce.** It solves the ISR mismatch — the same string on
  //    every response for one site, so cached bytes and header agree — and it
  //    is what makes the owner-widened directives beside this one shippable. It
  //    is worthless HERE and only here: a nonce defends by being unguessable,
  //    and a value baked into bytes every visitor downloads is a value the
  //    injected script can simply read off the page and wear. Per-host is the
  //    right shape for an allowlist and a contradiction in terms for a nonce.
  // 2. **Hashes computed at render.** The bytes are stable for the life of one
  //    cached render, so per-page hashes would be valid — but this function
  //    runs BEFORE the render and sets the header without ever seeing them, and
  //    the flight payload changes on every revalidation. That leaves a
  //    build-time hash pipeline, which cannot cover a payload built per page
  //    per revalidation. It is a real project, not a header change (AGL-1228).
  //
  // ## And it would revoke an advertised feature, which nothing can give back
  //
  // Measured: a `srcdoc` iframe INHERITS `script-src`. Under a policy allowing
  // only two hashes, a srcdoc child's unhashed inline script did not run. The
  // Custom HTML block's Embed mode is exactly that — its own field help says
  // "Runs the raw snippet in a sandboxed iframe (scripts allowed)" — and the
  // script is INLINE in an author's snippet, so no allowlist entry reaches it.
  // The only source expression that would is `'unsafe-inline'`, which makes the
  // directive worthless. That is a third reason on top of the two above, and it
  // is the one an owner allowlist cannot answer.
  //
  // ⛔ `style-src` is ABSENT for the same shape and must not be reached for as
  // the easier one. The same production page carried three `<style>` elements,
  // two of them emotion's runtime injection, none with a nonce, plus 13
  // elements with an inline `style=` attribute and NO external stylesheet at
  // all — every byte of CSS is inline. Emotion accepts a nonce and lands on
  // escape 1 above; hashes land on escape 2; `custom-html.tsx` emits an
  // author's `<style>` block whose content is customer data. An enforced
  // `style-src` would therefore need `'unsafe-inline'` for elements AND
  // attributes, which is a directive that forbids nothing while looking like
  // one that does.
  //
  // What DOES enforce here: the base directives below — `object-src 'none'`,
  // `base-uri 'self'`, `frame-ancestors` — the six owner-widened directives,
  // and the plugin sandbox.
  /**
   * THE SITE'S 503 PAGE GOES OUT AS A 503 (AGL-4110).
   *
   * In maintenance mode, and in preview for anyone the cache answers, the
   * loader renders the site's 503 page (or the built-in notice, or "Coming
   * soon") at every address. Sent as a 200, that told crawlers the notice WAS
   * each page, and a live site left in maintenance could be re-indexed as one
   * page saying "Temporarily unavailable". A 503 with `Retry-After` says the
   * site is briefly down and to come back.
   *
   * Set HERE because nothing else can: an App Router page has no status lever
   * (`/api/locked` is a route handler for the same reason, but a route handler
   * cannot render the site's own designed page), and this is the one layer
   * that runs ahead of the cache on every request.
   *
   * ⛔ NOT a status on the rewrite, though that reads like the fix and passes
   * against `next start`. On Vercel, `NextResponse.rewrite(url, { status: 503 })`
   * onto this dynamic ISR route drops the page and sends the platform's own
   * "503: SERVICE_UNAVAILABLE" error, so every site in maintenance or preview
   * told its visitors it was broken. Measured on Vercel with a minimal project:
   * a prerendered target keeps its body and a dynamic ISR target loses it. A
   * response with a body of its own is left alone, warm or cold, so the
   * middleware reads the page and sends it ({@link siteNoticePage}).
   *
   * The cache is split the way it already was. The team's view of a site in
   * maintenance or preview is the uncached route (`no-store` below) and never
   * answers 503; the public's answer is the cached catch-all, whose body is the
   * 503 page for as long as the site is closed. Their keys never meet, so neither
   * population can be served the other's page, and the status is decided per
   * request, never read back from a cache.
   */
  const unavailable = siteUnavailableForRequest(verdict, {
    entryPreview: previewing,
    teamPreview,
    noticeRequest: req.headers.has(SITE_NOTICE_REQUEST_HEADER),
  })
  const notice = unavailable ? await siteNoticePage(req) : null
  const response = notice
    ? new NextResponse(notice.html, {
        status: 503,
        headers: {
          ...(notice.contentType ? { 'Content-Type': notice.contentType } : {}),
          'Retry-After': String(SITE_UNAVAILABLE_RETRY_AFTER_SECONDS),
        },
      })
    : NextResponse.rewrite(new URL(rewrite, req.url))
  if (uncached) {
    /**
     * Said out loud rather than inherited (AGL-3205).
     *
     * `force-dynamic` on the preview route already means Next never writes an
     * ISR entry and Vercel sends its own private/no-store headers. This states
     * it at the edge anyway, because the thing being prevented — an
     * unpublished post held in a shared cache — is not a defect anyone would
     * notice in testing, and "the framework's default is right" is not a
     * claim a spec can hold. It also covers the layers Next has no say over:
     * a CDN in front of the deployment, and a corporate proxy.
     *
     * `private` as well as `no-store`, because the two answer different
     * caches, and `Vary` on the parameter is not the answer — a cache that
     * ignores the header would key a preview under the public URL.
     */
    response.headers.set(
      'Cache-Control',
      'private, no-store, no-cache, max-age=0, must-revalidate',
    )
    // Belt and braces for a CDN that reads only the CDN-specific header.
    response.headers.set('CDN-Cache-Control', 'no-store')
    response.headers.set('Vercel-CDN-Cache-Control', 'no-store')
  }
  /*
   * `img-src` IS NOW ENFORCED, alongside the base directives (AGL-1152).
   *
   * AGL-1726 read the evidence and refused this flip on two conditions, and
   * both are answered rather than waived:
   *
   *   - Condition 2, which actually decided it: a first-party-only policy
   *     would silently revoke hotlinking, an ADVERTISED authoring feature.
   *     The list is the site owner's now, so nothing is revoked — and the
   *     besigner warns at authoring time, so a refusal is never the first
   *     anyone hears of it.
   *   - Condition 6, which it said should stop the flip on its own: no
   *     deploy-free rollback. The directive is host data now; emptying or
   *     widening it is a Firestore write that lands within the verdict TTL.
   *
   * Condition 4 — the gtag and Meta beacons — is why `MEASUREMENT_IMAGE_ORIGINS`
   * exists, ccTLDs included.
   *
   * The reporting tail rides the ENFORCING policy on purpose: after the flip a
   * violation is an image that did NOT load, which is the most urgent thing the
   * log can carry.
   *
   * ## `connect-src` joins it (AGL-1152)
   *
   * The policy carries no `default-src`, so until now a published page could
   * open a connection to any origin at all. That is the directive an injected
   * script wants most: it is how what a visitor typed, or a shopper's card
   * details, leave the page for an address of the attacker's choosing.
   *
   * ENFORCED rather than reported for the reason `img-src` is, and with the
   * same three parts — our own measured fetches, the vendor set gated on
   * whether the site runs measurement at all, and the owner's list for
   * everything a customer's site may legitimately do that no reading of our
   * repo would reveal. What each pinned origin buys, and the production
   * request that named it, lives with `tenantConnectSrcDirective`.
   *
   * ⚠️ It reaches further than our runtime: a `srcdoc` iframe inherits the
   * document's policy, which was measured rather than assumed, so the Custom
   * HTML block's Embed mode fetches under this directive too. An owner
   * embedding a third-party widget approves its host in the Security tab; that
   * is the control, and it is why the flip does not revoke the capability.
   *
   * ## `frame-src` joins it too (AGL-1152)
   *
   * ⛔ NOT `frame-ancestors`, which has been here since AGL-518 and answers the
   * opposite question. That one says who may frame US; this one says whom WE
   * may frame, and until now nothing at this layer constrained where a frame on
   * a published page could point — an injected `<iframe>` could load a
   * pixel-perfect login form from anywhere.
   *
   * The platform's own embeds are a short, closed set — the video players the
   * Video elements can construct, the marketplace plugin sandbox, the payment
   * frames, the admin bar's edit-access probe — so what remains is what a
   * customer's site legitimately embeds, which is the owner's list. Both halves
   * live with `tenantFrameSrcDirective`.
   */
  // Computed here rather than beside `Reporting-Endpoints` below, because the
  // policy itself now carries the reporting tail and needs the answer first.
  const secureTransport = isSecureTransport(req.headers, req.nextUrl.protocol)
  response.headers.set(
    'Content-Security-Policy',
    `${baseDirectives}; ${tenantImgSrcDirective(
      process.env.NODE_ENV === 'production',
      verdict.approvedImageHosts,
      verdict.runsMeasurement,
      verdict.siteOrigins,
      // A declared video host's stills (AGL-4140), only where the site's
      // workspace shows them; `tenantImgSrcDirective` says why.
      verdict.videoEmbedPosters ? videoEmbedPosterOrigins() : [],
    )}; ${tenantMediaSrcDirective(
      process.env.NODE_ENV === 'production',
      verdict.approvedMediaHosts,
      verdict.siteOrigins,
    )}; ${tenantFontSrcDirective(
      process.env.NODE_ENV === 'production',
      verdict.approvedFontHosts,
      verdict.siteOrigins,
    )}; ${tenantFormActionDirective(
      process.env.NODE_ENV === 'production',
      verdict.approvedFormActions,
      verdict.siteOrigins,
    )}; ${tenantConnectSrcDirective(
      process.env.NODE_ENV === 'production',
      verdict.approvedConnectHosts,
      verdict.runsMeasurement,
      verdict.siteOrigins,
    )}; ${tenantFrameSrcDirective(
      process.env.NODE_ENV === 'production',
      verdict.approvedFrameHosts,
      verdict.siteOrigins,
      videoEmbedPlayerOrigins(),
    )}; ${reportingDirectives(secureTransport)}`,
  )
  // A REPORT-ONLY `img-src`, and its reporting endpoint (AGL-1703). What the
  // directive contains, and why it is not the console's, lives with
  // `tenantImgSrcDirective`. What belongs here is why a second header is safe
  // on the surface AGL-1228 removed one from.
  //
  // The AGL-1228 header was unsafe for a reason that does not generalise: it
  // advertised a per-request `nonce-…`, and tenant pages are ISR-cached, so
  // the header and the bytes could never agree. This one is the same string on
  // every response — there is nothing per-request in it to go stale — and it
  // names no `script-src` and no nonce, so it cannot re-create that mismatch.
  //
  // Nor can it shadow a nonce. Next resolves one as `content-security-policy
  // || …-report-only` (`next/dist/server/app-render/app-render.js:167`, read in
  // the installed version, not assumed). The enforcing header is set on the
  // line above, unconditionally, so the `||` short-circuits and this header is
  // never consulted.
  //
  // That short-circuit is why this goes HERE and on no other return path. The
  // `/api/locked` and SEO rewrites above set no CSP at all, so a report-only
  // header added to one of those WOULD become the string Next parses for a
  // nonce — the AGL-523 shadowing shape, rebuilt. Pair it with the enforcing
  // header or leave it off.
  //
  // It carries its own reporting tail: a report-only policy with no reporting
  // directive detects violations and tells nobody, which is what AGL-518
  // shipped for months and what reads as an all-clear. The endpoint is RELATIVE
  // on purpose — it resolves against the document, so it lands on the
  // customer's own domain and reaches `apps/tenant/app/api/csp-report`, which
  // the matcher at the top of this file keeps out of the host rewrite.
  //
  // Which directives that tail holds depends on the transport, and NOT because
  // one backs the other up — `report-to` suppresses `report-uri`, so over plain
  // http the pair delivers nothing at all (AGL-1788; the measured table lives
  // with `reportingDirectives`). Published customer sites are https, so this
  // changes nothing for them; it is `nx serve tenant` that was silent.
  /**
   * ORIGIN ISOLATION (AGL-1152). Severs the `window.opener` relationship with
   * any cross-origin page that opens this one, which is what stops a malicious
   * opener from poking at this document — the "tabnabbing" family, and the
   * precondition for cross-origin isolation later.
   *
   * ⚠️ `same-origin-allow-popups`, NOT `same-origin`, and the difference is
   * load-bearing: plain `same-origin` also severs popups this page OPENS, and
   * Firebase's `signInWithPopup` depends on the opener reference to hand the
   * credential back. Federated sign-in would break silently — a popup that
   * closes and never signs anyone in. `allow-popups` keeps that direction
   * working while still isolating this document from a hostile opener.
   */
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
  const endpoints = reportingEndpointsHeader(secureTransport)
  if (endpoints) response.headers.set('Reporting-Endpoints', endpoints)
  /*
   * The report-only header is GONE now that `img-src` enforces (AGL-1152).
   *
   * ⛔ Do NOT reinstate a report-only policy here "to keep gathering evidence".
   * Next resolves a nonce as
   * `content-security-policy || content-security-policy-report-only`, so a
   * second header is only ever safe while the enforcing one carries no
   * `script-src` — the AGL-523 shadowing shape. The enforcing policy above now
   * carries the reporting tail instead, which is where a post-flip violation
   * belongs anyway.
   */
  /**
   * THE VISITOR'S DEVICE SCHEME, ASKED FOR ON THE REQUEST.
   *
   * A published page resolves its dark scheme in JS — the MUI theme is
   * single-mode and swapped between schemes, and every node's `@scheme dark`
   * slice is merged against `palette.mode` as the tree renders — so the scheme
   * has to be decided before the first render, not by a stylesheet. An
   * explicit Light/Dark choice arrives in a cookie, which the scheme
   * resolution above reads. "Device default", which is what most visitors are
   * on, lives in `prefers-color-scheme`: a media feature, unanswerable
   * anywhere but a browser. Left there, the server render falls back to light
   * and the page turns over a component at a time as it hydrates.
   *
   * These two headers are how the request comes to carry that answer:
   *
   *  - `Accept-CH` advertises the hint, which is what makes a browser attach
   *    it to later requests to this origin at all.
   *  - NOT `Critical-CH` (AGL-3583). It would make a browser that has not sent
   *    the hint discard the response and retry the navigation with it, and
   *    that retry is every first visit to every site: a whole extra request
   *    ahead of the page, measured at 480–670ms in Lighthouse (which charges it
   *    0.8–2.4s of simulated LCP) and paid by light-scheme visitors, who gain
   *    nothing from it. Without it, a dark-scheme device's FIRST page renders
   *    light and turns dark as it hydrates; every later navigation carries the
   *    hint and renders dark from the server.
   *  - `Vary` is the correctness half of the pair: the HTML genuinely differs
   *    by the hint, so a cache that served one visitor's document to another
   *    would serve dark markup into a light browser.
   *
   * ⚠️ `Vary` SPLITS THE HTML CACHE BY SCHEME, and that is the point. It is
   * the CDN-side half of the split the scheme path segment makes above
   * (AGL-2708): the origin serves two documents per page, and this is what
   * stops a shared cache handing one of them to a browser in the other scheme.
   * Per-visitor theming and one cached document are irreconcilable, but
   * per-SCHEME theming and two cached documents are not — so the two headers
   * only make sense together, and dropping either one re-opens the outage from
   * the other end.
   *
   * Appended rather than set: `Vary` is a list, and overwriting it would cost
   * the router's own cache correctness to buy the scheme's.
   *
   * ⚠️ AND IT NEVER REACHES THE WIRE — measured 2026-09-09 against a dev
   * server and a production build (AGL-2716). A published page answers
   * `Vary: rsc, next-router-state-tree, next-router-prefetch,
   * next-router-segment-prefetch, Accept-Encoding`: Next writes that header on
   * the page pipeline, and neither this append nor a `headers()` rule in
   * `next.config.js` survives it. So the CDN cache is NOT split by scheme
   * today, and has not been. The RENDER path is unaffected — the scheme is a
   * path segment (AGL-2708), so the origin serves and caches two documents
   * either way; what is missing is the signal to caches in front of it, which
   * can hand one scheme's document to a browser in the other.
   *
   * ⚠️ CHROMIUM ONLY. Firefox and Safari implement neither the hint nor this
   * negotiation and simply ignore both headers, so their visitors keep
   * settling the scheme at hydration. The render path stays correct without
   * the hint for exactly that reason.
   */
  response.headers.set('Accept-CH', COLOR_SCHEME_HINT)
  response.headers.append('Vary', COLOR_SCHEME_HINT)
  /*
   * `Vary: Accept` — the other half of markdown negotiation (AGL-2716).
   *
   * The rewrite above means the two representations are served by two
   * different PATHS, so the origin cache is already split by them. This header
   * is about everybody else's: a shared cache keys on the URL a client asked
   * for, which is the same URL for both.
   *
   * ⚠️ MEASURED, AND IT DOES NOT REACH THE WIRE ON A PAGE. An app-router
   * document answers `Vary: rsc, next-router-state-tree,
   * next-router-prefetch, next-router-segment-prefetch, Accept-Encoding` and
   * nothing else — checked against a dev server AND a production build. Next
   * writes that header on the page pipeline and neither a middleware append
   * nor a `headers()` rule in `next.config.js` survives it. The same is true
   * of `Vary: Sec-CH-Prefers-Color-Scheme` two lines up, which has therefore
   * never split a CDN cache by scheme either — see the comment above it, whose
   * "Next appends its own … to this same header" describes what `appendHeader`
   * does inside Next rather than what happens to a value set out here.
   *
   * It is kept because it costs one header write, it is correct by
   * construction, and it starts working the day that pipeline changes. What
   * actually carries the contract today is the MARKDOWN RESPONSE, which is a
   * route handler and sets its own `Vary: Accept` — and that is the response
   * the negotiation is judged on, since it is the one a client that sent
   * `Accept: text/markdown` receives.
   */
  response.headers.append('Vary', 'Accept')
  // The deliberate, versionless platform fingerprint (AGL-2088), replacing the
  // accidental `x-aglyn-package-version` / `x-aglyn-process-version` pair that
  // shipped from `next.config` on every response of every site regardless of
  // entitlement.
  //
  // WHY THE MIDDLEWARE IS THE ONLY PLACE THIS CAN GO. A build-time
  // `headers()` rule has no request and so no host. A server component cannot
  // set response headers at all. A route handler could, but published pages
  // are not route handlers. That leaves this function, which is also the first
  // layer that knows which site it is serving.
  //
  // ISR-safe, unlike the AGL-1228 nonce that had to be removed from this same
  // response: the value is a constant, and the per-host decision comes from a
  // verdict memoized OUTSIDE the page cache. Middleware runs ahead of the
  // cache on every request, so a site that white-labels tomorrow stops sending
  // the header within the verdict TTL — it does not have to wait for cached
  // HTML to expire. (The `<meta name="generator">` tag IS baked into that
  // cached HTML and lags by the page's `revalidate`; the header is the faster
  // half of the pair, not the slower.)
  //
  // `x-powered-by` rather than a bespoke name: it is the field detectors
  // already parse, and `poweredByHeader: false` in the shared config means
  // Next emits no value of its own to collide with.
  if (verdict.attribution) {
    response.headers.set('x-powered-by', PLATFORM_GENERATOR_NAME)
  }
  const overrideParam = req.nextUrl.searchParams.get(TENANT_HOST_PARAM)
  if (overrideParam) {
    response.cookies.set(TENANT_HOST_COOKIE, overrideParam, { path: '/' })
  }
  // "Show to" signed-in or signed-out visitors (AGL-4231): the page decides
  // from a readable hint cookie before its first paint. A member who signed
  // in before the hint existed, or whose hint went missing, would see "Sign
  // in" everywhere; a hint that outlived its session would show "Account".
  // Kept in step with the session cookie here, ahead of the page cache, on
  // the response the page arrives in, so the page's script already reads the
  // corrected value. Nothing to do for a request with neither cookie.
  const hint = signedInHintCorrections(req.cookies.getAll())
  const hintOptions = {
    path: '/',
    sameSite: 'lax' as const,
    secure: req.nextUrl.protocol === 'https:',
  }
  for (const name of hint.set) {
    response.cookies.set(name, '1', { ...hintOptions, maxAge: SIGNED_IN_HINT_MAX_AGE_SECONDS })
  }
  for (const name of hint.clear) {
    response.cookies.set(name, '', { ...hintOptions, maxAge: 0 })
  }
  return response
}
