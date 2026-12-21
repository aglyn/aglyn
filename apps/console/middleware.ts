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

import { NextResponse, type NextRequest } from 'next/server'
import {
  APEX_LABELS,
  CONSOLE_HOSTNAME,
  hostnameOf,
  isWorkspaceDomainHost,
  WORKSPACE_DOMAIN,
} from './constants/workspace-domain'
import {
  isConsoleRouteSegment,
  NOT_FOUND_FROM_PARAM,
  NOT_FOUND_ROUTE,
  orgScopedPathname,
} from './constants/console-routes'
import {
  notFoundRefusal,
  unknownAddressRefusal,
} from './constants/not-found-refusal'
import { readCookie } from './app/api/auth/read-cookie'
import { parseSignedOut } from './app/api/auth/session/session-tombstone'
import { enforceSanctionsGeo } from './constants/sanctions-geo'
import { nativeAppAssociationRoute } from '@aglyn/aglyn/app-utils/native-app-association'
import {
  CONNECTOR_AUTHORIZE_PATH,
  WOO_CONSENT_PATH,
  connectorDiscoveryRoute,
  connectorDomainProofRoute,
} from '@aglyn/aglyn/app-utils/connector-discovery'
import {
  isTrackingHostName,
  trackingHostPath,
  trackingHostProbeBody,
} from '@aglyn/shared-util-email/tracking-host'
// One source of truth for the frame-ancestors allowlist, shared with
// `with-aglyn.nextjs.config.js` so the two cannot drift (AGL-523).
//
// It lives at the repo root rather than in a lib because `next.config.js` —
// plain CommonJS, and not an nx project — has to `require` it too. Routing it
// through a lib would mean the config could not read it, and the two would
// drift into disagreeing CSPs, which is the exact class of bug AGL-523 was.
// eslint-disable-next-line @nx/enforce-module-boundaries
import {
  baseCspDirectives,
  imgSrcDirective,
  isSecureTransport,
  reportingDirectives,
  reportingEndpointsHeader,
  scriptSrcReportOnlyDirective,
} from '../../security-origins'

/**
 * Workspace-subdomain gate (AGL-236): on `{slug}.<workspace domain>`
 * requests, verifies the slug against the `orgSlugs` collection and bounces
 * unknown workspaces to the apex console. In-app org scoping stays
 * client-side (OrgScopeProvider); this only stops dead subdomains
 * from rendering a broken console.
 *
 * This gate spent its whole life switched off. `WORKSPACE_DOMAIN` was a local
 * `process.env.NEXT_PUBLIC_WORKSPACE_DOMAIN` with no fallback while seven
 * other copies of the same constant defaulted to `'aglyn.com'`, and the var is
 * unset in production — so the file that decided WHO MAY BE SERVED opted out
 * while the file that mints `__session` did not. It now shares one constant
 * with them (`constants/workspace-domain.ts`), which is the actual fix; the
 * missing `??` was only how it surfaced.
 *
 * NOTE: `/api/*` is outside the matcher below, so this is not a boundary on
 * its own — the Vercel domain allowlist is. This layer stops an unregistered
 * host from rendering a console; it cannot stop one from calling an API route.
 */

/**
 * The auth family, which a **custom console domain may never render**
 * (AGL-1099, AGL-1353 D6).
 *
 * The design's biggest structural bet is that the credential prompt only ever
 * happens on an origin we control: no Firebase authorized-domain entry is
 * needed for a custom domain, no OAuth helper iframe is ever framed there, and
 * nothing durable is left on an origin whose DNS the customer can re-point at
 * themselves. The client half of that is `createAuthInstance(app, 'ephemeral')`
 * sealing `setPersistence` shut (AGL-1379); this is the route half, and the
 * memo names it as owed a test here rather than assumed.
 *
 * A subset of `APEX_PATH_SEGMENTS` (`constants/console-routes.ts`) — the
 * rest (`manage`, `admin`, `signout`) are legitimate on a white-label console
 * and stay served. `signout` in
 * particular must work locally: ending a session on the host that holds it can
 * never be the wrong answer.
 */
const AUTH_PATH_SEGMENTS = new Set([
  'signin',
  'signup',
  'verify-email',
  'account-recovery',
])
/**
 * RFC 8615's reserved discovery namespace, under which this app serves
 * NOTHING (AGL-3016).
 *
 * The RFC's requirement is a 404 when the server does not have the resource,
 * and the console answered 200 to every path in it. The org-level plugin
 * catch-all at `/[orgSlug]/[...pluginSlug]` (AGL-2974) claims every unclaimed
 * org sub-path, so `.well-known` bound to `orgSlug`, the document name bound
 * to `pluginSlug`, and the page rendered its "not installed" notice — console
 * shell, 200 status.
 *
 * A 200 here is a protocol-level claim, not a cosmetic one. Sign-in lives on
 * `auth.<workspace domain>`, so the OIDC discovery document — HTML, 200 — on
 * the auth host asserts that we run an authorization server. It was read as
 * one: an agent-readiness audit of the marketing site scored it against
 * authentication checks no surface of ours claims to answer.
 *
 * The route cannot decide this itself. It already means to refuse a path
 * (`segments.length > 1` calls `notFound()`), but it is a client component, so
 * MEASURED, `/.well-known/a/b` answered 200 all the same: the status is
 * settled before the render, or not at all.
 *
 * Refusing the whole namespace is safe because nothing under it that matters
 * reaches this app. MEASURED, not assumed: an ACME challenge token under
 * `acme-challenge` is answered by Vercel's edge with a 404 carrying no
 * `x-matched-path`, so certificate issuance for a custom console domain never
 * arrives here to be broken. The cost of the blanket rule is that a well-known
 * document we ever do serve — a security contact, an app-site association —
 * must be excepted in the same breath as it is added, or it will 404.
 *
 * The native apps' two association documents are that exception (AGL-3817):
 * `apple-app-site-association` and `assetlinks.json` are rewritten to their
 * route handlers ahead of the refusal, exactly by name, so the rest of the
 * namespace still answers 404. Adding a route alone was never enough — this
 * gate answered before any route was looked up, which is why both paths
 * 404'd.
 */
const WELL_KNOWN_PREFIX = '/.well-known'

/**
 * The admin bar's connect page (AGL-3046): the one console page a published
 * site opens in a popup and expects an answer from. It keeps its opener, so
 * it is the one page the COOP header in `applyCsp` does not isolate.
 */
const EDIT_ACCESS_PATH = '/edit-access'

/** The first segment of the connector consent page (AGL-4225). */
const CONNECTOR_SEGMENT = CONNECTOR_AUTHORIZE_PATH.split('/')[1]
/** The only pages under `oauth`: each a consent page, unframeable. */
const OAUTH_CONSENT_PAGES: ReadonlySet<string> = new Set([CONNECTOR_AUTHORIZE_PATH, WOO_CONSENT_PATH])

/**
 * A 404 with a page in it (AGL-3261).
 *
 * The `.well-known` and auth-origin gates below refuse before Next.js routing,
 * so `app/not-found.tsx` is unreachable from them and the refusal has to carry
 * its own body — see `constants/not-found-refusal.ts`. The workspace gate
 * refuses through `refuseUnknownAddress` instead, whose body sends a person on
 * (AGL-3290).
 *
 * Re-wrapped as a `NextResponse` for the same reason the geo refusal above is:
 * the module stays framework-free, and returning its bare `Response` would
 * widen this function's inferred return type and break every caller that reads
 * `.cookies` off it.
 */
function refuseNotFound(): NextResponse {
  const refusal = notFoundRefusal()
  return new NextResponse(refusal.body, refusal)
}

/** What a click-tracking host answers (AGL-3306) — see the branch in `middleware`. */
function answerTrackingHost(request: NextRequest, host: string): NextResponse {
  const route = trackingHostPath(request.nextUrl.pathname)
  if (route.kind === 'link') {
    return NextResponse.rewrite(new URL(route.rewrite, request.url))
  }
  if (route.kind === 'probe') {
    return NextResponse.json(trackingHostProbeBody(host), {
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
    })
  }
  return refuseNotFound()
}

/**
 * Does the request carry a console session worth trying (AGL-3290)?
 *
 * Presence only — nothing is verified, because nothing is granted on it. It
 * picks which of two doors an unknown address forwards through, and both
 * converge: a signed-in browser sent through `/signin` is passed straight on
 * by it, and a signed-out one sent straight to `/_missing` is sent to sign in
 * by the console. A sign-out tombstone reads as no session, which is what it
 * records.
 */
function hasSessionCookie(request: NextRequest): boolean {
  // `__session` is minted by `app/api/auth/session/route.ts`.
  const value = readCookie(request, '__session')
  return Boolean(value) && parseSignedOut(value) === null
}

/**
 * The refusal for an address that names no workspace (AGL-3290): a 404 whose
 * body sends the browser on to the console's own not-found page — through
 * sign-in first when the request carried no session.
 *
 * The typed address goes along as `from` so the page can show it, with the
 * router's `_rsc` key taken off: a client navigation that lands here falls
 * back to a full load, and the key means nothing to the page that follows.
 */
function refuseUnknownAddress(request: NextRequest): NextResponse {
  const typed = request.nextUrl.clone()
  typed.searchParams.delete('_rsc')
  const missing = `${NOT_FOUND_ROUTE}?${new URLSearchParams({
    [NOT_FOUND_FROM_PARAM]: `${typed.pathname}${typed.search}`,
  })}`
  const signedIn = hasSessionCookie(request)
  const refusal = unknownAddressRefusal({
    forwardTo: signedIn
      ? missing
      : `/signin?continue=${encodeURIComponent(missing)}`,
    signedIn,
  })
  return new NextResponse(refusal.body, refusal)
}

/** The first path segment, or `''` for the root. */
function firstSegment(request: NextRequest): string {
  return request.nextUrl.pathname.split('/').filter(Boolean)[0] ?? ''
}

const CACHE_TTL_MS = 60_000
/**
 * A NEGATIVE verdict is trusted for far less than a positive one (AGL-3017).
 *
 * Both used to sit at 60s, which was harmless while an unknown slug only
 * decided a redirect. It is not harmless now that one answers 404: an org
 * created seconds after something probed its slug would be unreachable at its
 * own address for the rest of the window. Five seconds still absorbs a
 * scanner walking a path list, which is the only thing the cache is load
 * bearing for.
 */
const UNKNOWN_CACHE_TTL_MS = 5_000
type SlugVerdict = { known: boolean; movedTo: string | null; at: number }
const slugCache = new Map<string, SlugVerdict>()

type ConsoleDomainVerdict = {
  known: boolean
  servable: boolean
  orgSlug: string | null
  at: number
}
const consoleDomainCache = new Map<string, ConsoleDomainVerdict>()

/** No claim on this host — localhost, a preview, a self-hosted install. */
const UNKNOWN_CONSOLE_DOMAIN = {
  known: false,
  servable: false,
  orgSlug: null,
}

/**
 * Ask our own Admin-SDK route whether a workspace slug exists.
 *
 * The previous implementation read Firestore's REST API directly with the
 * public web key. On this project that returns `403 PERMISSION_DENIED` for
 * every slug — App Check is enforced, and an edge request carries no App
 * Check token. Since only 200 and 404 were treated as authoritative, a 403
 * fell through to `{ known: true }`, so ARMING THIS GATE WOULD HAVE MADE
 * THINGS WORSE: every rogue subdomain would have been judged a real workspace
 * and had its path rewritten into `/{slug}/…`.
 *
 * `/api/*` is excluded from the matcher, so calling our own origin here
 * cannot recurse.
 *
 * The call goes to THIS request's own origin, not to a hardcoded apex. An
 * earlier draft used `https://app.<domain>` for "robustness" and it was
 * strictly worse: a preview deployment would have asked production for a
 * verdict, and a build whose verdict route did not exist upstream yet failed
 * open silently — which is how this was caught. The request has already
 * reached this deployment, so its origin resolves here by construction.
 */
async function resolveOrgSlug(
  slug: string,
  origin: string,
): Promise<Omit<SlugVerdict, 'at'>> {
  const cached = slugCache.get(slug)
  const ttl = cached?.known ? CACHE_TTL_MS : UNKNOWN_CACHE_TTL_MS
  if (cached && Date.now() - cached.at < ttl) return cached
  try {
    const response = await fetch(
      `${origin}/api/orgs/slug-verdict?slug=${encodeURIComponent(slug)}`,
      { headers: { accept: 'application/json' } },
    )
    if (!response.ok) return { known: true, movedTo: null }
    const payload = await response.json().catch(() => null)
    if (payload == null || typeof payload.known !== 'boolean') {
      return { known: true, movedTo: null }
    }
    // A degraded verdict is the route telling us it could not reach Firestore.
    // Honour it for this request but never cache it, or one blip pins every
    // slug open for the full TTL.
    if (payload.degraded) return { known: true, movedTo: null }
    const verdict = {
      known: payload.known as boolean,
      movedTo: (payload.movedTo as string | null) ?? null,
      at: Date.now(),
    }
    slugCache.set(slug, verdict)
    return verdict
  } catch {
    return { known: true, movedTo: null }
  }
}

/**
 * Ask our own Admin-SDK route whether this hostname is a live custom console
 * domain, and for which org (AGL-1099c).
 *
 * Same shape, same origin discipline and same failure posture as
 * `resolveOrgSlug` above, for the same reasons — an edge Firestore read returns
 * `403` for everything under App Check, and a hardcoded apex would make a
 * preview deployment ask production.
 *
 * The one difference that matters: an unresolvable host here fails open as
 * `known: false`, which means *pass the request through untouched*, not *serve
 * it as somebody's console*. There is no org to pin it to, so failing open
 * cannot accidentally scope a request into an org — it can only leave the host
 * exactly as unhandled as it is today.
 */
async function resolveConsoleDomainHost(
  host: string,
  origin: string,
): Promise<Omit<ConsoleDomainVerdict, 'at'>> {
  const cached = consoleDomainCache.get(host)
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached
  try {
    const response = await fetch(
      `${origin}/api/orgs/console-domain-verdict?host=${encodeURIComponent(host)}`,
      { headers: { accept: 'application/json' } },
    )
    if (!response.ok) return UNKNOWN_CONSOLE_DOMAIN
    const payload = await response.json().catch(() => null)
    if (payload == null || typeof payload.known !== 'boolean') {
      return UNKNOWN_CONSOLE_DOMAIN
    }
    // Honoured for this request, never cached — one Firestore blip must not
    // pin a host's verdict for the full TTL in either direction.
    if (payload.degraded) return UNKNOWN_CONSOLE_DOMAIN
    const verdict = {
      known: payload.known as boolean,
      servable: payload.servable === true,
      orgSlug: (payload.orgSlug as string | null) ?? null,
      at: Date.now(),
    }
    consoleDomainCache.set(host, verdict)
    return verdict
  } catch {
    return UNKNOWN_CONSOLE_DOMAIN
  }
}

/**
 * The org-scoped path rewrite, shared by both host gates.
 *
 * Routes are canonically `/[orgSlug]/…`, but on a host that already names the
 * org the path must not repeat it (AGL-627): `acme.aglyn.com/hosts/x`, never
 * `acme.aglyn.com/acme/hosts/x`. Account, staff and auth routes live at the
 * apex path on every host and must not be rewritten, and an already-prefixed
 * path passes through so canonical links keep working.
 *
 * Returns `null` when the path needs no rewrite.
 */
function orgScopedPath(request: NextRequest, slug: string): URL | null {
  // The rule itself is `orgScopedPathname`, which the client reads too
  // (AGL-3314): what the switcher parses has to be what this produced.
  const pathname = orgScopedPathname(request.nextUrl.pathname, slug)
  if (pathname === null) return null
  const rewritten = request.nextUrl.clone()
  rewritten.pathname = pathname
  return rewritten
}

export async function middleware(request: NextRequest) {
  // Sanctions / OFAC geo-block (AGL-1492), FIRST — before the nonce, before
  // any host verdict, before any Firestore-backed lookup.
  //
  // The order is the point twice over. An embargoed request must not be able
  // to spend our Firestore quota on a verdict lookup, and — more importantly —
  // "we do not serve this region" has to be answered by the layer that decides
  // WHETHER to serve, not by one of the layers that decides WHAT to serve. Put
  // below the host gates it would be reachable only on hosts those gates pass.
  //
  // This covers every console page including `/signup` and `/signin`, which is
  // the surface ToS §3.6 is actually about. It does NOT cover `/api/*` — those
  // sit outside the matcher below, exactly as the workspace-host gate does, so
  // the two routes that provide the service on their own (`/api/auth/session`
  // mints the session; `/api/orgs/create` provisions the org) carry the same
  // check directly. Same reasoning as `rejectUnknownWorkspaceHost`.
  //
  // Re-wrapped as a `NextResponse` rather than returned as the plain `Response`
  // the policy module builds. `sanctions-geo.ts` stays framework-free so the
  // route handlers can share it, but returning a bare `Response` from here
  // widens this function's inferred return type to `NextResponse | Response`,
  // and every existing caller that reads `.cookies` off it stops type-checking.
  // The conversion is lossless — body, status and headers all carry.
  const refused = enforceSanctionsGeo(request.headers, 'page')
  if (refused) return new NextResponse(refused.body, refused)

  // A CLICK-TRACKING HOST (AGL-3306) serves links and nothing else.
  //
  // `links.<a sending domain>`, attached to this deployment by the domain
  // driver (or pointed at it by an operator's own DNS and proxy), answers a
  // link id by rewriting to the short-link redirector, answers its
  // verification probe, and 404s every other path — no console page, no API
  // route. It is decided here, by host, so it holds on any deployment rather
  // than only on one vendor's edge config; the matcher below admits `/api` and
  // `/__` on a `links.` host for exactly this branch.
  //
  // After the geo refusal, which decides whether to serve at all; ahead of
  // everything that decides WHAT, none of which applies to a host that is not
  // a console. The console's own hostname and the workspace domain's hosts
  // are never tracking hosts — `links.<workspace domain>` is campaign mail's,
  // served by the mail provider.
  const requestHost = hostnameOf(request.headers.get('host'))
  if (
    isTrackingHostName(requestHost) &&
    requestHost !== CONSOLE_HOSTNAME &&
    !isWorkspaceDomainHost(requestHost)
  ) {
    return answerTrackingHost(request, requestHost)
  }

  // The reserved discovery namespace, SECOND — after the geo refusal, which
  // decides whether to serve at all, and before everything that decides what.
  //
  // Ahead of the nonce and both host gates on purpose: a path that names
  // nothing must not spend a Firestore-backed verdict lookup to be told so,
  // the same reasoning the sanctions check states for itself. `pathname` is
  // already normalized by the time middleware sees it, so a prefix test is the
  // whole rule — and it is anchored at the root, leaving `/acme/.well-known/x`
  // to the org routes, where a segment spelled like this one is just a segment.
  const { pathname } = request.nextUrl
  // The two documents served here, by exact path (AGL-3817). A rewrite, not a
  // pass-through: the org catch-all would otherwise claim `.well-known` as a
  // workspace slug. Ahead of the CSP and session code below, so the verifier
  // gets the route's own headers and no cookie.
  const associationRoute = nativeAppAssociationRoute(pathname)
  if (associationRoute) {
    return NextResponse.rewrite(new URL(associationRoute, request.url))
  }
  // Connector sign-in's three discovery documents (AGL-4225), the same way:
  // by exact path, so every other name in the namespace still 404s. NOT on
  // the auth origin, which is not the issuer: there the namespace stays
  // refused here, and `/oauth/*` below. The connector's API routes on that
  // host (`/api/oauth/*`, `/api/mcp`) sit outside this middleware's matcher
  // and refuse it themselves, through `refuseOnAuthOrigin`.
  const onAuthOrigin = hostnameOf(request.headers.get('host')) === `auth.${WORKSPACE_DOMAIN}`
  const discoveryRoute = onAuthOrigin ? null : connectorDiscoveryRoute(pathname)
  if (discoveryRoute) {
    return NextResponse.rewrite(new URL(discoveryRoute, request.url))
  }
  // The domain proof a plugin directory fetches before it lists the
  // connector (AGL-4225): one more exact path, held to the same hosts as the
  // documents above. Its handler answers 404 until a token is configured.
  const domainProofRoute = onAuthOrigin ? null : connectorDomainProofRoute(pathname)
  if (domainProofRoute) {
    return NextResponse.rewrite(new URL(domainProofRoute, request.url))
  }
  if (
    pathname === WELL_KNOWN_PREFIX ||
    pathname.startsWith(`${WELL_KNOWN_PREFIX}/`)
  ) {
    return refuseNotFound()
  }

  // THE AUTH ORIGIN IS SINGLE-PURPOSE, AND ONLY ITS OWN FAMILY IS SERVED
  // THERE (AGL-3090).
  //
  // `auth.<workspace domain>` exists to keep the OAuth handshake same-site
  // (AGL-462, AGL-1919): it reverse-proxies the Firebase helpers under `/__/*`
  // and it renders the credential prompt. It is not a console. Everything else
  // that answered on it was the workspace router replying for a host that has
  // no workspace, and it replied 200 — so `/oauth/authorize`, `/authorize` and
  // `/connect/authorize` all rendered the console shell, and an
  // agent-readiness audit read them as an authorization server we do not run.
  //
  // The gate above closed `/.well-known/*` and the audit's next scan simply
  // moved to the next candidate on its list. A path-at-a-time defense cannot
  // win that: the list belongs to the scanner. What is defensible is the host
  // answering only for what it actually serves.
  //
  // `APEX_PATH_SEGMENTS` is the allowance, reused rather than restated so the
  // auth family cannot drift from the router's idea of it: the root, the
  // credential prompt and its siblings, and the `auth/handoff` legs. `/__/*`
  // sits outside the matcher below, so the Firebase helper never reaches here
  // and cannot be refused by this.
  //
  // This is the CHEAP half of the pair. `app.<workspace domain>` reaches the
  // same refusal further down (AGL-3017), but it has to ASK first, because
  // there a first segment can legitimately name a workspace. Here it cannot:
  // the auth origin holds no workspace, so no verdict is worth spending.
  //
  // `oauth` is the one console segment the auth origin never serves
  // (AGL-4225). The consent page belongs to the issuer, which is the console
  // origin, and answering it here would put back the endpoint AGL-3090
  // closed on the host a scanner reads as our sign-in.
  if (onAuthOrigin) {
    const first = firstSegment(request)
    if (!isConsoleRouteSegment(first) || first === CONNECTOR_SEGMENT) {
      return refuseNotFound()
    }
  }
  // Under `oauth`, exactly the consent pages exist: the connector's
  // (AGL-4225) and a WooCommerce store app's (AGL-4265). Every other path
  // below it is refused here: the static segment does not stop
  // `[orgSlug]/[...pluginSlug]` claiming `/oauth/token` and answering 200,
  // which is the soft-404 that once read as an authorization server.
  if (firstSegment(request) === CONNECTOR_SEGMENT && !OAUTH_CONSENT_PAGES.has(pathname)) {
    return refuseNotFound()
  }

  // CSP script-src: ENFORCING for everyone (AGL-518, AGL-523).
  //
  // The rule everything here follows, found by measurement and documented
  // nowhere: **the response `Content-Security-Policy` is copied onto the
  // request the renderer reads.** Next resolves the nonce with
  // `content-security-policy || …-report-only`, so an enforcing policy that
  // carries no `script-src` short-circuits the `||` and shadows the nonce
  // policy entirely — which is why every script rendered `nonce="$undefined"`
  // while a perfectly good nonce sat in the report-only header.
  //
  // The consequence that decided the shape below: "script-src report-only" and
  // "the nonce works" cannot both be true. Leaving `script-src` out of the
  // enforcing header is what breaks the nonce. So there is exactly ONE policy
  // header, and it carries script-src.
  const nonce = crypto.randomUUID().replace(/-/g, '')
  const isProduction = process.env.NODE_ENV === 'production'
  const baseDirectives = baseCspDirectives(isProduction)
  // Not `strict-dynamic`, and this is MEASURED, not assumed — the same
  // signed-in flow was run under both policies and counted:
  //
  //   script-src 'self' https: blob: 'nonce-…'  →   1 violation
  //   'strict-dynamic'                          →  70 violations
  //
  // `strict-dynamic` makes `'self'`, `https:` and `blob:` inert, and nonce
  // propagation does not reach Next's chunk loads — so `'self'` going inert
  // takes the whole bundle with it. Do not re-adopt it without fixing that
  // first.
  //
  // The single remaining violation in production is `script-src / eval`, and it
  // is benign: `Function("return function*() {}")` inside a try/catch — the
  // feature probe in `is-generator-function`. Blocked, it is caught and returns
  // false, so no `'unsafe-eval'` is needed there (AGL-1238 tracks dropping the
  // dependency).
  //
  // Development is the exception, and it is not optional: React's dev build
  // uses `eval()` for debugging features like reconstructing a callstack from
  // another environment, and without it every dev page load logs "eval() is not
  // supported in this environment". React never evals in production, so the
  // escape hatch is gated on the SAME `NODE_ENV` check the base directives use
  // above — `'unsafe-eval'` in a production policy would hand an injected
  // string back its ability to become code.
  //
  // This still blocks the real XSS vector — an injected inline `<script>` has
  // no nonce and does not run — plus `http:` and `data:` sources.
  const scriptSrc = `script-src 'self' https: blob: 'nonce-${nonce}'${
    isProduction ? '' : " 'unsafe-eval'"
  }`
  // CSP img-src: REPORT-ONLY, on purpose (AGL-1685). The reasoning for the
  // directive's contents lives with it in `security-origins.js`; what belongs
  // here is why it goes in a SECOND header rather than into the one above.
  //
  // The rule this file opens with says there must be exactly ONE
  // `Content-Security-Policy`, and that is still true — this is not a second
  // one. The hazard that rule exists for is the nonce: Next resolves it with
  // `content-security-policy || …-report-only`
  // (`next/dist/server/app-render/app-render.js:167`, read in the installed
  // version, not assumed), so a report-only header can only ever shadow the
  // nonce when the ENFORCING header is missing or carries no `script-src`.
  // Ours always carries it, three lines up, so the `||` short-circuits before
  // the header below is ever consulted. Deleting `script-src` from the
  // enforcing policy is what would make this dangerous — not adding this.
  //
  // Putting `img-src` into the enforcing header instead is the thing not to do
  // until the reports say it is safe. Eight product surfaces let a user, a
  // publisher or an enterprise IdP put an arbitrary host into an `<img>` — they
  // are listed against `imgSrcDirective` — so enforcing today breaks features,
  // and breaks them the quiet way: an avatar or a customer's own logo that
  // stops rendering for one org and throws nothing.
  const imgSrc = imgSrcDirective(isProduction)
  // CSP script-src: a REPORT-ONLY twin of the enforcing directive above, minus
  // the bare `https:` (AGL-1785). Why the directive contains what it does lives
  // with `scriptSrcReportOnlyDirective`; what belongs here is why the same
  // `nonce` goes into both headers.
  //
  // It MUST be the same one. The enforcing policy is what Next reads the nonce
  // from — the `||` short-circuits on it — so every inline script on the page
  // carries `nonce-${nonce}`. A second `randomUUID()` here would match none of
  // them and this header would report every inline script Next emits on every
  // page load, which is precisely the AGL-1228 failure the tenant paid for.
  //
  // Reusing it is safe rather than merely convenient, and the enforcing header
  // is the proof: an inline script can be authorised by nothing but a nonce, so
  // if the header and the rendered bytes could ever disagree here, the console
  // would already be serving no JavaScript at all. It does not, so they cannot.
  const scriptSrcReportOnly = scriptSrcReportOnlyDirective(nonce, isProduction)
  // The reporting tail. Both directives over https, `report-uri` alone over
  // plain http — and the reason is NOT the fallback this comment used to claim
  // (AGL-1788). `report-to` does not back `report-uri` up, it switches it off,
  // so on a transport where the Reporting API cannot run the pair delivers
  // nothing to anyone. The measured table lives with `reportingDirectives`.
  const secureTransport = isSecureTransport(
    request.headers,
    request.nextUrl.protocol,
  )
  const reportDirectives = reportingDirectives(secureTransport)
  // `x-nonce` is for our own inline scripts to read via `headers()`; Next's own
  // scripts are nonced from the CSP header, not from this.
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  const consentPage = OAUTH_CONSENT_PAGES.has(pathname)
  const pageDirectives = consentPage
    ? baseDirectives.replace(/frame-ancestors [^;]*/, "frame-ancestors 'none'")
    : baseDirectives
  const applyCsp = (res: NextResponse) => {
    // Resolves the `report-to` group named in the policies below. Without this
    // header `report-to` names a group the browser has never heard of, and
    // because its mere presence suppresses `report-uri` the result is not "the
    // modern channel is ignored" but "nothing is delivered at all" — measured
    // in both Chrome and Safari (AGL-1788). Set only when `report-to` is, so
    // the two can never drift apart.
    const endpoints = reportingEndpointsHeader(secureTransport)
    if (endpoints) res.headers.set('Reporting-Endpoints', endpoints)
    /**
     * ORIGIN ISOLATION (AGL-1152). Severs `window.opener` for any cross-origin
     * page that opens the console — the tabnabbing family, and the
     * precondition for cross-origin isolation later.
     *
     * ⚠️ `same-origin-allow-popups`, NOT `same-origin`. Plain `same-origin`
     * also severs popups the console OPENS, and Firebase's `signInWithPopup`
     * hands its credential back through exactly that reference: federated
     * sign-in would break as a popup that closes and signs nobody in. The
     * commerce console's `window.open('')` + `document.write` receipt and POS
     * windows are same-origin `about:blank` and unaffected either way.
     *
     * ⚠️ EXCEPT `/edit-access`, which answers `unsafe-none` (AGL-3046). A
     * published site opens that page in a popup so it can hand the edit
     * token back through `window.opener`, and ANY isolating value severs
     * that: a popup whose response carries one is moved to a new browsing
     * context group with its opener nulled, so the page reported "Connected"
     * to a site that never heard, and a custom domain — where the popup is
     * the only way in — could not show the admin bar at all. What the page
     * gives up is small by construction: it holds no credential on screen,
     * it posts the token only to an origin the server lists for that host,
     * and it never closes itself (the site closes it on delivery), so a page
     * that opens it for someone else's host learns nothing from
     * `popup.closed`.
     */
    res.headers.set(
      'Cross-Origin-Opener-Policy',
      pathname === EDIT_ACCESS_PATH ? 'unsafe-none' : 'same-origin-allow-popups',
    )
    // ONE policy carrying script-src and the base directives together, so it is
    // self-consistent by construction: the nonce Next stamps on scripts is read
    // from this exact string. Splitting them is what shadowed the nonce — see
    // the note above `nonce`.
    //
    // Reporting stays on now that it enforces: a violation here is a script
    // that DID NOT run, which is the most urgent thing the log can carry.
    res.headers.set(
      'Content-Security-Policy',
      `${scriptSrc}; ${pageDirectives}; ${reportDirectives}`,
    )
    // The consent page may not be framed by ANYONE (AGL-4225), first-party
    // hosts included: `frame-ancestors` above admits the marketing site and
    // the other first-party origins, and a page that can frame the Allow
    // button can trick a click on it. `X-Frame-Options` for a browser that
    // predates `frame-ancestors`.
    if (consentPage) res.headers.set('X-Frame-Options', 'DENY')
    // The candidate `img-src`, measured before it is enforced (AGL-1685).
    // It carries its own `report-uri`/`report-to`: a report-only policy with no
    // reporting directive is the exact mistake AGL-518 shipped for months —
    // it detects violations and tells nobody, which reads as an all-clear.
    // Reports arrive at the same collector with `disposition: "report"` and
    // `effectiveDirective: "img-src"`, so they are separable from the enforcing
    // script-src stream in the log without a second endpoint.
    //
    // `script-src` joins it rather than getting a header of its own: a third
    // CSP header is not a thing, and both directives want the same reporting
    // endpoint. They stay separable in the log by `effectiveDirective`, which
    // is what `csp-report.ts` already keys on.
    res.headers.set(
      'Content-Security-Policy-Report-Only',
      `${imgSrc}; ${scriptSrcReportOnly}; ${reportDirectives}`,
    )
    return res
  }
  const pass = () =>
    applyCsp(NextResponse.next({ request: { headers: requestHeaders } }))
  const rewriteTo = (url: URL) =>
    applyCsp(
      NextResponse.rewrite(url, { request: { headers: requestHeaders } }),
    )

  const hostname = hostnameOf(request.headers.get('host'))
  if (!hostname) return pass()
  // Anything off the workspace domain may be a custom console domain — and may
  // equally be localhost, a preview deployment or a self-hosted install. Only a
  // Firestore claim can tell them apart, so ask (AGL-1099c).
  if (!isWorkspaceDomainHost(hostname)) {
    return await serveConsoleDomain(request, hostname, {
      pass,
      rewriteTo,
    })
  }
  if (hostname === WORKSPACE_DOMAIN) return pass()
  const slug = hostname.slice(0, -(WORKSPACE_DOMAIN.length + 1))
  if (slug.includes('.') || APEX_LABELS.has(slug)) {
    /*
      NO URL ON THE CONSOLE IS EVER WRONG, AND THAT IS A DEFECT (AGL-3017).

      This is the only branch where the org lives in the PATH: on
      `{slug}.<domain>` and on a custom console domain it comes from the HOST
      and the path is rewritten below, so a first segment there is `hosts` or
      `settings` and must not be read as a workspace.

      `[orgSlug]` binds to anything, so every unmatched URL rendered the
      console shell with a 200 — a typo, a dead bookmark and a scanner walking
      `/oauth/authorize` all answered the same way. Answering 200 at an address
      that names nothing is how an agent-readiness audit came to believe we run
      an authorization server: it asked, and the console said yes. AGL-3016
      closed `/.well-known/*` and AGL-3090 closed the auth origin; the list of
      paths belongs to whoever is probing, so only the slug itself can settle
      it.

      The verdict is the same cached lookup the subdomain gate above already
      makes, and it FAILS OPEN by construction — an unreachable route, a
      malformed payload or a `degraded` answer all return `known: true`, so a
      Firestore blip serves the console rather than 404ing it. A moved slug is
      passed through untouched for the app to redirect, exactly as before.

      The refusal is for a PERSON (AGL-3290). This is where a typo or an old
      bookmark lands, so its body forwards rather than just saying no — see
      `refuseUnknownAddress` above. The status is untouched: still a 404,
      still settled here, still no render.
    */
    const first = firstSegment(request)
    if (!isConsoleRouteSegment(first)) {
      const verdict = await resolveOrgSlug(first, new URL(request.url).origin)
      if (!verdict.known && !verdict.movedTo) {
        return refuseUnknownAddress(request)
      }
    }
    return pass()
  }
  const verdict = await resolveOrgSlug(slug, new URL(request.url).origin)
  if (verdict.movedTo) {
    const moved = request.nextUrl.clone()
    moved.hostname = `${verdict.movedTo}.${WORKSPACE_DOMAIN}`
    return NextResponse.redirect(moved, 308)
  }
  if (verdict.known) {
    const rewritten = orgScopedPath(request, slug)
    return rewritten ? rewriteTo(rewritten) : pass()
  }
  // The console's own host, which is `app.` only on Aglyn's layout (AGL-3295).
  const apex = request.nextUrl.clone()
  apex.hostname = CONSOLE_HOSTNAME
  apex.pathname = '/'
  apex.search = `?unknown-workspace=${encodeURIComponent(slug)}`
  return NextResponse.redirect(apex)
}

/**
 * The custom-console-domain gate (AGL-1099c).
 *
 * Three outcomes, and the reasoning for each is in
 * `resolveConsoleDomain`/`resolveConsoleDomainHost` above:
 *
 * 1. **No claim** → pass. localhost, previews and self-hosted installs must
 *    keep working, and a lookup outage lands here too.
 * 2. **Claimed, live and entitled** → rewrite into `/{orgSlug}/…`. The path is
 *    the pin: one host serves exactly one org, and the org cannot be changed by
 *    anything in the request, because it came from a document keyed on the
 *    host. The auth family is refused first — see `AUTH_PATH_SEGMENTS`.
 * 3. **Claimed but not servable** — the org lost `whiteLabel`, the claim was
 *    suspended, or it was never activated → send the visitor to a console that
 *    works, rather than leaving them on a dead hostname that reads as an
 *    outage.
 *
 * Outcome 3 is a **307, not a 308**, and that is a deliberate departure from
 * AGL-1353 D7's wording. Suspension is reversible by design — re-upgrade and
 * re-activate — while a 308 is cacheable by default and effectively
 * irreversible in a browser. Committing every visitor's browser to a permanent
 * redirect off a customer's own domain, because a card declined for a day, is
 * not a state we could get back out of. (AGL-1430 makes the same argument
 * about `www`↔apex redirects, from the same property.)
 */
async function serveConsoleDomain(
  request: NextRequest,
  hostname: string,
  respond: {
    pass: () => NextResponse
    rewriteTo: (url: URL) => NextResponse
  },
): Promise<NextResponse> {
  const verdict = await resolveConsoleDomainHost(
    hostname,
    new URL(request.url).origin,
  )
  if (!verdict.known) return respond.pass()

  const fallback = request.nextUrl.clone()
  fallback.hostname = verdict.orgSlug
    ? `${verdict.orgSlug}.${WORKSPACE_DOMAIN}`
    : CONSOLE_HOSTNAME

  if (!verdict.servable || !verdict.orgSlug) {
    fallback.pathname = '/'
    fallback.search = '?console-domain=inactive'
    return NextResponse.redirect(fallback, 307)
  }

  // Sign-in never happens on the custom domain — the credential prompt stays
  // on an origin we control. What changes with AGL-1902 is where the visitor
  // goes instead.
  //
  // `signin` now STARTS THE HANDOFF, here on the custom domain, because that
  // is the only place the verifier cookie can be set: it is host-only, and a
  // cookie set on `app.aglyn.com` cannot reach `console.acme-agency.com`. The
  // start route bounces on to the auth host itself.
  //
  // The rest of the family still goes to the auth host unchanged. `signup`
  // must not create accounts from a white-label address, and `verify-email` /
  // `account-recovery` redeem one-shot codes from emailed links whose origin
  // is ours — none of the three is a session handoff.
  const first = request.nextUrl.pathname.split('/').filter(Boolean)[0] ?? ''
  if (first === 'signin') {
    const start = request.nextUrl.clone()
    start.pathname = '/auth/handoff/start'
    const wanted = request.nextUrl.searchParams.get('continue')
    start.search = wanted ? `?continue=${encodeURIComponent(wanted)}` : ''
    return NextResponse.redirect(start, 307)
  }
  if (AUTH_PATH_SEGMENTS.has(first)) {
    const authHost = request.nextUrl.clone()
    authHost.hostname = CONSOLE_HOSTNAME
    return NextResponse.redirect(authHost, 307)
  }

  const rewritten = orgScopedPath(request, verdict.orgSlug)
  return rewritten ? respond.rewriteTo(rewritten) : respond.pass()
}

export const config = {
  // Pages and data routes only — assets, API routes, and the Firebase
  // auth-helper namespace (/__/*, AGL-462) are never workspace-scoped and
  // must reach the next.config rewrite untouched on every host.
  //
  // `sw.js` is excluded for a sharper reason than "it is an asset" (AGL-1053):
  // this middleware can answer with a redirect, and a redirect served in place
  // of the script fails registration with a content-type error rather than
  // anything that names the cause. A service worker must also be fetched from
  // the scope it claims, so it cannot simply be moved under `/_static`.
  //
  // `manifest.webmanifest` is excluded for exactly the `sw.js` reason
  // (AGL-2153). The manifest moved out of `/_static` — where this matcher
  // already excluded it — and became `app/manifest.ts` so it could carry a
  // configurable brand instead of a hard-coded "Aglyn Console". That move put
  // it back inside the matcher, and a browser fetches the manifest BEFORE the
  // user signs in: an auth redirect answered in its place makes the console
  // uninstallable from the sign-in page. Excluding it restores exactly the
  // reachability the static file had, and nothing more — it is a literal
  // path, not a prefix, so it widens the public surface by one document that
  // contains a product name and a list of icon URLs.
  //
  // The two host-conditioned entries admit `/api` and `/__` on a
  // click-tracking host (AGL-3306) and nowhere else, so that host 404s them
  // instead of reaching a console route. The label is spelled literally
  // because Next reads this object statically; `middleware.spec.ts` holds it
  // to `SENDING_TRACKING_SUBDOMAIN`.
  matcher: [
    '/((?!api|__|_next/static|_next/image|favicon.ico|_static|sw.js|manifest.webmanifest).*)',
    { source: '/api/:path*', has: [{ type: 'host', value: 'links\\..+' }] },
    { source: '/__/:path*', has: [{ type: 'host', value: 'links\\..+' }] },
  ],
}
