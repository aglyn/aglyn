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

import * as Aglyn from '@aglyn/aglyn/server'
import {
  filterEnabledPluginsByReleaseFlags,
  firebaseAdmin,
  getDomainLockdown,
  getPlatformLockdown,
  getRealmPluginInstalls,
  isServerReleaseFlagOnForOrg,
  verifyCollectionPreviewToken,
} from '@aglyn/tenant-data-admin'
import composeScreenNodes from '@aglyn/tenant-runtime/compose-screen-nodes'
import {
  composeCollectionFallbackPage,
  composeCollectionTemplatePage,
} from '@aglyn/tenant-runtime/compose-collection-page'
import getCollectionContent, {
  resolveCollectionPageCursor,
} from '@aglyn/tenant-runtime/get-collection-content'
import { resolveEntryLinkRoutes } from '@aglyn/tenant-runtime/entry-link-routes'
import getAuthorContent from '@aglyn/tenant-runtime/get-author-content'
import {
  composeAuthorFallbackPage,
  composeAuthorTemplatePage,
} from '@aglyn/tenant-runtime/compose-author-page'
import {
  collectSocialImageFacts,
  getSocialImageAssetFacts,
} from '@aglyn/tenant-runtime/social-image-facts'
import getTemplateScreenIds, {
  getTemplateScreenRouting,
} from '@aglyn/tenant-runtime/template-screens'
import getScreen from '@aglyn/tenant-runtime/get-screen'
import getVariables from '@aglyn/tenant-runtime/get-variables'
import {
  placedComponentIds,
  realmPluginsInUse,
  requiredSitePlugins,
} from '@aglyn/tenant-runtime/required-site-plugins'
import { leavingNoticeConfig } from '@aglyn/tenant-data-admin/server/leaving-notice'
// The leaf, not the barrel: two pure predicates with no imports (AGL-4086).
import {
  isHostInPreview,
  isScreenInPreview,
} from '@aglyn/aglyn/app-utils/site-preview'
// The leaf as well: the maintenance test the middleware's verdict shares, so
// the 503 status and the 503 page are one decision (AGL-4110).
import { isHostInMaintenance } from '@aglyn/aglyn/app-utils/site-unavailable'
import { cache } from 'react'
import { serverPluginLoader } from '../../../../utils/server-plugin-loader'
import getHost, { CNAME_HOST_PREFIX } from '../../../../utils/get-host'
import getOrgBilling from '../../../../utils/get-org-billing'
import {
  applyLeavingNotice,
  type LeavingNoticeFacts,
} from '../../../../utils/leaving-notice'
import { resolveNotFoundScreenId } from '../../../../utils/not-found-screen-id'
import { isHoldingPageRequest } from '../../../../utils/holding-page'
import { startRenderTimer } from '../../../../utils/render-timings'
import type { LoadResult, Props } from './types'

/**
 * The composition body — the former `getStaticProps` verbatim (AGL-398): host
 * and screen resolution, redirects, collections, protected/member gating,
 * overlays, experiments, automations and SEO. Returns the same
 * `{ props | notFound | redirect }` shapes; the page maps them to
 * `notFound()` / `redirect()` / render.
 *
 * Keyed on PRIMITIVES so `cache` can actually dedupe (AGL-1152).
 *
 * `cache()` keys on argument IDENTITY, not structure. The previous signature
 * took `slug: string[]`, and both call sites pass `slug ?? []` — a fresh array
 * literal per call — so `generateMetadata` and the page component never shared
 * a cache entry and every tenant render ran this whole function TWICE,
 * concurrently. Production timing lines showed the pair 1 ms apart, each paying
 * every Firestore round trip in full.
 *
 * That doubling is what pushed a cold render past the 10 s function limit and
 * turned the first request after a deploy into a 502. Keying on a JSON string
 * makes the two calls collide on one entry; JSON round-tripping is lossless for
 * a string array, so a segment containing `/` survives (a plain `join`/`split`
 * would not).
 */
/**
 * `blockingPlugins` for one exit path (AGL-1289), or nothing when no narrowing
 * was safe — in which case the client blocks on the whole enabled list, as it
 * always did.
 *
 * A helper because the loader has several exits that render nodes, and each
 * has to answer this for itself. An exit that runs the enrichers has to hand
 * their result over — a plugin whose contribution is on the page but which is
 * absent from `contributors` mounts late, after paint. Auth-screen pages pass
 * no enrichment because they return before `runSitePageEnrichers` and so have
 * none; only their nodes can require a plugin.
 *
 * It also answers the second, narrower question (AGL-3141): WHICH of a
 * plugin's components this page places. Both are read from the same document,
 * which is the whole reason they share a helper — a page that narrowed one
 * from the full tree and the other from a pruned one would load the right
 * plugins and register the wrong elements.
 */
const blockingPluginsFor = (
  nodes: Record<string, any> | null | undefined,
  enabledPlugins: string[] | undefined,
  enrichment?: { contributors: string[]; unattributed: boolean },
): { blockingPlugins?: string[]; placedComponents?: string[] } => {
  const blockingPlugins = requiredSitePlugins({
    nodes,
    contributors: enrichment?.contributors,
    unattributed: enrichment?.unattributed,
    enabledPlugins,
  })
  const placedComponents = placedComponentIds(nodes)
  return {
    ...(blockingPlugins ? { blockingPlugins } : {}),
    ...(placedComponents ? { placedComponents } : {}),
  }
}

/**
 * `pageData` from an enricher merged under `pageData` from a page resolver
 * (AGL-2510), two levels deep — plugin id, then that plugin's own keys.
 *
 * A shallow spread is wrong here and quietly so. Both sides are namespaced by
 * plugin, and on a product page commerce writes BOTH: the resolver puts the
 * routed product in `pageData.commerce.product`, and its enricher seeds any
 * grid on the template — a "related products" row — into
 * `pageData.commerce.grids`. Either one spread over the other takes the whole
 * `commerce` object with it, so the page loses its product or its seeds.
 *
 * The resolver wins key-by-key, because its answer IS the page.
 */
const mergePageData = (
  enriched: Record<string, unknown> | undefined,
  resolved: Record<string, unknown> | undefined,
): { pageData?: Record<string, unknown> } => {
  const base = enriched?.['pageData'] as Record<string, unknown> | undefined
  const over = resolved?.['pageData'] as Record<string, unknown> | undefined
  if (!base) return over ? { pageData: over } : {}
  if (!over) return { pageData: base }
  const merged: Record<string, unknown> = { ...base }
  for (const [pluginId, slice] of Object.entries(over)) {
    const existing = merged[pluginId]
    merged[pluginId] =
      existing && slice && typeof existing === 'object' &&
      typeof slice === 'object' &&
      !Array.isArray(existing) &&
      !Array.isArray(slice)
        ? { ...(existing as object), ...(slice as object) }
        : slice
  }
  return { pageData: merged }
}

/**
 * How a render sees a site in preview (AGL-4086): `''` is the public, which
 * gets the preview notice; {@link SITE_PREVIEW_TEAM_VIEW} is the site's team,
 * already verified by the uncached preview route, which gets the site.
 */
export const SITE_PREVIEW_TEAM_VIEW = 'preview'
export type SiteOverride = '' | typeof SITE_PREVIEW_TEAM_VIEW

const loadPageDataCached = cache(
  async (
    hostParam: string,
    slugKey: string,
    previewToken: string,
    siteOverride: SiteOverride,
  ): Promise<LoadResult> => {
    // The site and its workspace as the body read them, for the one decision
    // that applies to every exit alike — a page, a redirect — rather than to
    // each of them by hand: the leaving notice (AGL-3452).
    const facts: LeavingNoticeFacts = {}
    return applyLeavingNotice(
      await composePageResult(hostParam, slugKey, previewToken, facts, siteOverride),
      facts,
    )
  },
)

/**
 * The composition body {@link loadPageDataCached} wraps. Every value it
 * returns passes through `applyLeavingNotice` on the way out, so it records
 * the host and org it loaded in `facts` rather than each exit deciding.
 */
const composePageResult = async (
    hostParam: string,
    slugKey: string,
    previewToken: string,
    facts: LeavingNoticeFacts,
    siteOverride: SiteOverride = '',
  ): Promise<LoadResult> => {
    // The site's team, verified by the preview route before it asked (AGL-4086).
    const teamView = siteOverride === SITE_PREVIEW_TEAM_VIEW
    const slug = JSON.parse(slugKey) as string[]
    const context = { params: { host: hostParam, slug } }

  // AGL-1152: one structured timing line per render, reported in `finally` so
  // every exit path (404, redirect, maintenance, throw) is measured, not just
  // the happy one.
  const timer = startRenderTimer()

  try {
    const { params } = context
    // Root of the optional catch-all: the App Router page passes `slug ?? []`,
    // so the home page arrives as an EMPTY ARRAY (not undefined). An empty
    // array is truthy, so the old `slug || ['/']` guard left `path` as `''`
    // and the `'/'` routing-map entry never matched — every home page 404'd.
    // Collapse an empty (or missing) slug to the root path explicitly.
    const slugSegments = (params.slug ?? []) as string[]
    const path = slugSegments.length
      ? slugSegments.join('/')
      : Aglyn.SCREEN_ROOT_PATH
    const host = (params.host || 'tenant') as string

    /*==========================================
     *
     * MARK - GET HOST
     *
     *=========================================*/

    const hostRes = await getHost({ host })
    timer.mark('getHost')
    facts.host = hostRes.host

    if (hostRes.error || !hostRes.host) {
      return {
        notFound: true,
        revalidate: 60, // never=false, always=1, since=SECONDS
      }
    }

    /*==========================================
     *
     * MARK - CANONICAL ORIGIN
     *
     *=========================================*/

    // One site, one address (AGL-1272). A host with a live custom domain was
    // serving byte-identical HTML at BOTH that domain and `{sub}.aglyn.app`,
    // so search engines indexed two copies and split the ranking signal
    // between them — with no say in which one they'd elect canonical.
    //
    // Hooked HERE, immediately after `getHost`, for two reasons. It is the
    // first point where the answer is knowable, and it is knowable at zero
    // cost: `hostRes.host` is already in hand, so the whole decision is field
    // reads on a document this render had to load anyway. No round trip is
    // added to the cold-start budget (AGL-1152) — the redirecting render in
    // fact does strictly LESS work than before, returning before org billing,
    // the plugin loader and screen composition. Middleware is the other
    // obvious home and is where an origin redirect normally belongs, but the
    // edge runtime cannot reach Firestore (it is why the `cname--` sentinel
    // exists at all), so putting it there would mean a per-request lookup on
    // the single hottest path in the product to answer a question that is
    // free right here.
    //
    // Three independent guards, each of which is an outage if it is wrong:
    //
    //  1. THE LOOP GUARD. A request that arrived ON the custom domain reaches
    //     this loader as `cname--{hostname}` (the middleware sentinel), and
    //     must render. Without this the custom domain redirects to itself and
    //     the site is gone — not degraded, gone, and gone in exactly the case
    //     where the customer has the most to lose. Testing the REQUESTED host
    //     rather than comparing hostnames is what makes it airtight: the
    //     sentinel is assigned by the one branch of middleware that handles
    //     custom domains, so it cannot disagree with itself.
    //
    //  2. THE LIVENESS GUARD. `liveCustomDomain` refuses a domain that is
    //     merely claimed — see its own reasoning. "Has a cname" is NOT the
    //     same question as "that cname serves".
    //
    //  3. THE DEPLOYMENT GUARD. Only the production deployment redirects.
    //     Preview and branch deployments, `*.vercel.app` and local dev all
    //     resolve their tenant host from `?tenantHost=`/`AGLYN_TENANT_DEMO`,
    //     which yields a BARE subdomain — indistinguishable here from a real
    //     `{sub}.aglyn.app` request, because both deliberately share one ISR
    //     entry. Rather than split that cache to tell them apart, refuse to
    //     redirect anywhere but production: a preview that bounced reviewers
    //     onto the customer's live site would be useless, and a dev machine
    //     that did it would be baffling.
    const canonicalDomain = Aglyn.liveCustomDomain(hostRes.host)
    if (
      canonicalDomain &&
      !host.startsWith(CNAME_HOST_PREFIX) &&
      // The team's view of a site in preview (AGL-4086) stays on the address
      // it was asked on. It is uncached and `noindex`, so it splits no
      // ranking, and the custom domain it would be sent to holds none of the
      // `.aglyn.app` cookies that recognized the team here: redirecting would
      // hand a team member the public notice for their own site.
      !teamView &&
      // Any PRODUCTION deployment, not Vercel's alone (AGL-2180). Gated on
      // `VERCEL_ENV === 'production'`, this never fired on a self-host
      // container, so every site was served at BOTH its platform subdomain and
      // its connected custom domain — the split-ranking outcome our own docs
      // warn about, on the deployment shape that had no way to avoid it.
      //
      // Production specifically, not `isDeployedRuntime`: the comment above
      // explains why a preview must not redirect, and the broader predicate
      // would have started bouncing reviewers onto customers' live sites.
      Aglyn.isProductionDeployment()
    ) {
      // Path preserved segment by segment, re-encoded: `params` arrives
      // URL-decoded, and a decoded segment goes straight into a `Location`
      // header. Encoding keeps a slug carrying `/`, `?` or a control
      // character from rewriting the destination it is supposed to be part of.
      const destinationPath = slugSegments.length
        ? `/${slugSegments.map(encodeURIComponent).join('/')}`
        : '/'
      return {
        redirect: {
          destination: `https://${canonicalDomain}${destinationPath}`,
          // 307, NOT 301/308 — and the difference is the customer's site.
          //
          // 301/308 is the stronger consolidation signal, and it is also
          // cacheable by default (RFC 9110 §15.4.2/§15.4.9): a browser that
          // sees one may never ask us again. We have no way to take that
          // back. Custom domains are disconnected routinely (AGL-742) and
          // domains lapse, so a permanent redirect would pin returning
          // visitors to a name the customer no longer controls — possibly one
          // somebody else now owns — with the platform origin that still
          // works sitting right there, unreachable.
          //
          // 307 is not cacheable unless a response says so (§15.4.8), so the
          // moment `cname` is cleared the redirect stops: the ISR entry
          // rebuilds within `revalidate` and every visitor re-asks. Nothing
          // in this codebase can invalidate an already-cached redirect —
          // checked — so "revocable" has to come from the status code itself.
          //
          // The SEO cost is smaller than it looks. Google follows and
          // consolidates a consistently-served temporary redirect; and the
          // signal that actually elects a canonical here is the
          // self-referential `<link rel="canonical">` the destination emits
          // (`hostPublicOrigin`, same field, same answer). The redirect
          // removes the duplicate from circulation; the tag names the winner.
          statusCode: 307,
        },
        revalidate: 30,
      }
    }

    /*==========================================
     *
     * MARK - FIND SCREEN ID FROM SLUG
     *
     *=========================================*/

    const hostId = hostRes.host.$id
    const pathsByScreenId = hostRes.host.screens || {}

    // Template screens are not pages (AGL-1267, and commerce's PDP/catalog
    // templates since AGL-1270). Started HERE, unawaited, and collected at the
    // routing decision below: by then this render has already awaited org
    // billing, the plugin loader and the redirect resolver, so the round trip
    // overlaps work the page pays for anyway rather than adding one to the
    // critical path (AGL-1152). Widening it to the store templates added a
    // second Firestore RPC but no second round trip — the two reads are issued
    // concurrently inside. `getTemplateScreenIds` never rejects, so a floating
    // promise here cannot become an unhandled rejection.
    const templateScreenIdsPromise = getTemplateScreenIds({ hostId })

    // Lockdown (AGL-1501, superset of the AGL-202 org-suspension branch):
    // platform, org and host scopes resolved through the one shared
    // resolver, with the sanitized notice carried in props so the fallback
    // UI can say WHY. Defence in depth — the middleware's request-level
    // verdict (which runs before the ISR cache) is the primary gate; this
    // branch is what keeps a freshly-REGENERATED page honest, and it still
    // covers any path that reaches the loader without the middleware. The
    // org doc is loaded once here and reused by the branding/overlay
    // branches below, as before.
    const orgRes = await getOrgBilling({ hostId, scope: 'render' })
    timer.mark('getOrgBilling')
    facts.org = orgRes.org
    /*
     * The zone this site's dates read in (AGL-3237).
     *
     * Resolved ONCE, here, because this is the only place holding both the
     * org and the host — and because every render of this page, server and
     * client, has to format an instant into the same string. A composed date
     * that two sides disagree about is the React #418 crash AGL-1926 fixed.
     *
     * The HOST is passed second and wins (AGL-3252): a site may name its own
     * zone, and falls back to its workspace's when it does not.
     */
    const siteTimeZone = Aglyn.resolveSiteTimeZone(
      orgRes.org as never,
      hostRes.host as never,
    )

    // BOTH SCOPE READS AT ONCE. They were sequential `await`s inside the
    // object literal, so a cold 15s window paid two Firestore round trips
    // back to back for reads that share no input. Each is independently
    // TTL-cached and pending-deduped, so this changes nothing about what is
    // read or when it expires — only that the two misses overlap.
    const [platformLock, domainLock] = await Promise.all([
      getPlatformLockdown(),
      // DOMAIN scope (AGL-1513). Mirrored here for the same reason every
      // other scope is: this branch is what keeps a freshly REGENERATED
      // page honest, and a lock the loader cannot see is one an ISR
      // revalidation quietly serves straight past.
      host.startsWith(CNAME_HOST_PREFIX)
        ? getDomainLockdown(host.slice(CNAME_HOST_PREFIX.length))
        : Promise.resolve(null),
    ])
    const lockdownState = Aglyn.resolveLockdown(
      {
        platform: platformLock,
        org: Aglyn.normalizeOrgLockdown(orgRes.org as any),
        host: Aglyn.normalizeHostLockdown(hostRes.host as any),
        domain: domainLock,
      },
      Date.now(),
    )
    timer.mark('lockdownScopes')
    // READ-ONLY (AGL-1511) renders the page normally. A read-only lock is a
    // WRITE freeze; replacing the page with the maintenance fallback here
    // would undo the middleware's decision one layer down and take the site
    // off the air anyway — the exact outcome the mode exists to avoid. The
    // site's write endpoints refuse on their own path.
    if (lockdownState && !Aglyn.isReadOnlyLockdown(lockdownState)) {
      const notice = Aglyn.lockdownNotice(lockdownState)
      return {
        props: JSON.parse(
          JSON.stringify({
            data: { host: hostRes.host },
            nodes: null,
            maintenanceFallback: true,
            lockdown: {
              reason: lockdownState.reason,
              title: notice.title,
              message: notice.body,
              ...(notice.contact ? { contact: notice.contact } : {}),
              ...(typeof lockdownState.untilMs === 'number'
                ? { untilMs: lockdownState.untilMs }
                : {}),
            },
          }),
        ),
        revalidate: 30,
      }
    }

    // TWO bandwidth controls sit here, cap first, and they are different
    // instruments rather than two goes at one. The CAP (AGL-1967/2070/2155) is
    // the plan rule: a free org past the band it was sold stops being served.
    // The CEILING (AGL-2155) is the abuse backstop at 10x that band, which
    // still has to exist for the metered plans the cap deliberately never
    // touches, and which reacts in minutes where the cap's daily sweep takes
    // up to a day. An org over 10x is necessarily over 1x, so ordering the cap
    // first is what makes a free site's visitor read "over its plan's
    // bandwidth" — true, and actionable by the owner — rather than an abuse
    // notice about traffic that is merely popular.
    //
    // Both are placed after lockdown and before maintenance: a staff takedown
    // outranks a billing containment, and a contained site must not be able to
    // look like it is merely under maintenance.

    // THE FREE PLAN'S BANDWIDTH CAP (AGL-1967/2070/2155), and it is defence
    // in depth exactly as the lockdown branch above is: the middleware's
    // request-level verdict is the gate that matters, because it runs before
    // the ISR cache and a capped site's remaining traffic is served FROM that
    // cache. This branch is what keeps a freshly-regenerated page honest and
    // covers any path that reaches the loader without the middleware.
    //
    // ZERO ADDED READS. `orgRes.org` is already in hand — loaded once above
    // for the lockdown branch and reused by branding, entitlements and the
    // overlay branches below — so the cap is a pure predicate over a document
    // this render was always going to fetch. That is the whole reason the
    // verdict is denormalized onto the org doc rather than derived from the
    // page-view counters, which would be a Firestore read on the hot path of
    // every public page on the platform, paid by paying customers too.
    //
    // Short revalidate, matching the lockdown branch: an org that upgrades
    // must get its site back in seconds, not at the end of a 60s window.
    if (Aglyn.bandwidthCapEngaged(orgRes.org)) {
      const notice = Aglyn.bandwidthCapNotice()
      return {
        props: JSON.parse(
          JSON.stringify({
            data: { host: hostRes.host },
            nodes: null,
            maintenanceFallback: true,
            // Carried in the `lockdown` prop because that is the shape the
            // fallback UI already renders (title/message, noindex, no JSON-LD)
            // — the RENDERING channel, reused. The WORDS are the cap's own and
            // deliberately not `lockdownNotice`'s: nobody took this site down
            // and support cannot lift it, so "contact support" would send a
            // customer to a door that does not open. `reason` names the cap so
            // the two are distinguishable in the payload.
            lockdown: {
              reason: Aglyn.BANDWIDTH_CAP_CODE,
              title: notice.title,
              message: notice.body,
            },
          }),
        ),
        revalidate: 30,
      }
    }

    // Bandwidth abuse ceiling (AGL-2155) — the backstop above the cap.
    //
    // COSTS THIS PATH ZERO EXTRA READS, and that is the whole reason the flag
    // has the shape it does. `hostRes.host` is already in hand (the redirect,
    // screen-directory and lockdown branches above all read it), so the
    // containment is a field test on a document this render already paid for.
    // The alternative — reading a page-view counter before every render — is
    // the objection that kept this hole open, and it is answered by
    // evaluating the ceiling where the counter is WRITTEN
    // (`/api/analytics/collect`) and reading only the verdict here.
    //
    // Only `degraded` trips serve this — a metered plan's overage bills, so
    // its ceiling flags and escalates without changing what a visitor gets.
    // Month-scoped, so this clears itself on the 1st with no write and no
    // staff action.
    if (
      Aglyn.bandwidthCeilingDegradesHost(
        hostRes.host as any,
        Aglyn.bandwidthCeilingMonthKey(),
        orgRes.org as any,
      )
    ) {
      const notice = Aglyn.bandwidthCeilingNotice()
      return {
        props: JSON.parse(
          JSON.stringify({
            data: { host: hostRes.host },
            nodes: null,
            maintenanceFallback: true,
            // Reuses the notice slot the lockdown branch renders through
            // (`catch-all-client`), with its own reason code so a contained
            // site is distinguishable from a takedown by anything reading
            // props. Deliberately NOT a `LockdownReasonCode`: lockdown is a
            // staff action, this is arithmetic on a counter.
            lockdown: {
              reason: Aglyn.BANDWIDTH_CEILING_CODE,
              title: notice.title,
              message: notice.body,
            },
          }),
        ),
        // Shorter than the lockdown branch's 30s would gain nothing: the
        // containment lasts until the month ends or the owner upgrades, and
        // an upgrade already revalidates. 60s bounds how long a cleared flag
        // keeps serving the notice.
        revalidate: 60,
      }
    }

    // Maintenance mode (AGL-131): every path renders the assigned 503
    // screen (noindex) or a built-in notice; short revalidate so flipping
    // the toggle recovers quickly.
    //
    // This branch and the two lockdown/bandwidth ones above render nodes and
    // deliberately do NOT run the enrichers, unlike every other exit that
    // ships a page (AGL-2510). A 503, a takedown notice and a bandwidth
    // containment notice are the states in which the site is answering with
    // less on purpose: an announcement bar, an experiment or a pageview
    // automation on a page that exists to say "not right now" is behavior the
    // owner did not ask for, and the containment notice would pay Firestore
    // reads to produce it in exactly the month the reads are the problem.
    /**
     * The site's 503 answer: the assigned 503 page when one composes, else the
     * built-in notice. Shared by maintenance and by preview, which differ only
     * in what the built-in notice says (`sitePreview` words it "Coming soon").
     */
    const serveUnavailable = async (
      flags: { sitePreview?: true } = {},
    ): Promise<LoadResult> => {
      const unavailableId = (hostRes.host as any)?.errorScreens?.unavailable
      if (unavailableId) {
        const unavailable = await getScreen({
          hostId,
          screenId: unavailableId,
        })
        if (unavailable.screen) {
          const unavailableNodes = await composeScreenNodes({
            timeZone: siteTimeZone,
            host: hostRes.host as any,
            hostId,
            screenId: unavailableId,
            screen: unavailable.screen,
          })
          if (unavailableNodes) {
            return {
              props: JSON.parse(
                JSON.stringify({
                  data: {
                    host: hostRes.host,
                    screen: { data: unavailable.screen },
                  },
                  nodes: unavailableNodes,
                  maintenanceFallback: true,
                  ...flags,
                }),
              ),
              revalidate: 30,
            }
          }
        }
      }
      return {
        props: JSON.parse(
          JSON.stringify({
            data: { host: hostRes.host },
            nodes: null,
            maintenanceFallback: true,
            ...flags,
          }),
        ),
        revalidate: 30,
      }
    }

    // Sent as a 503 by the middleware, which reads this same predicate off the
    // verdict (AGL-4110): the page cannot set its own status. The site's team
    // sees the site, as it does in preview: the uncached preview route verified
    // them and asked with `teamView`.
    if (isHostInMaintenance(hostRes.host as never) && !teamView) {
      return serveUnavailable()
    }

    // Preview (AGL-4086): the public gets the 503 page, or the built-in notice
    // worded "Coming soon", at every address — the maintenance answer, cached
    // 30 s like it, `noindex` like it, and sent as a 503 like it (AGL-4110).
    // Below maintenance on purpose: the public of a site in both gets the
    // maintenance answer. The team's own view never reaches here; the uncached
    // preview route verified it and asked with `teamView`.
    if (isHostInPreview(hostRes.host as never) && !teamView) {
      return serveUnavailable({ sitePreview: true })
    }

    // Everything between the lockdown scopes and here: the lockdown branches,
    // the maintenance/notice fallbacks and the bandwidth-ceiling test.
    //
    // ⚠️ IT USED TO BE INSIDE `ensureAll` (2026-08-26). The mark below was the
    // FIRST one after `getOrgBilling`, so it spanned 203 lines and reported
    // all of them under the name of the single call at the bottom. Production
    // then read `ensureAll: 160–200 ms` on every WARM render — which sent the
    // last profiling pass hunting a plugin-loading cost that does not exist:
    // `createPluginLoader` is module scope and `ensure` memoises per
    // (ids, surfaces), so a warm `ensureAll` returns a settled promise. The
    // tell was in the data and easy to miss — the one `cold: true` sample
    // reported 39 ms against warm samples at ~180 ms, i.e. exactly backwards
    // for anything that loads modules once.
    //
    // A phase name has to name the work, or it sends the next person to the
    // wrong file.
    timer.mark('lockdownBranches')

    // Plugin site-page hooks (AGL-417/418) register through the tenant
    // server manifest; ensure they're loaded before any hook runs.
    await serverPluginLoader.ensureAll(['tenantApi'])
    // Was suspect #1 for the cold-start cost; MEASURED AND CLEARED (AGL-1152).
    // Production timing lines put this at 0–45 ms on the very first render of a
    // fresh instance, against a 2–5 s total. It is not the cold-start cost, so
    // do not remove it on that theory — the API dispatcher needs it. Now that
    // this mark brackets ONLY the call, that claim is finally falsifiable.
    timer.mark('ensureAll')

    // Redirect rules (AGL-155) fire before any route resolution, so a
    // rule can move even a published screen (plugins-redirects' resolver;
    // ISR-cached with a 30s revalidate, hit counts sampled).
    const redirectRule = await Aglyn.resolveSiteRedirect({
      hostId,
      host: hostRes.host,
      org: orgRes.org,
      path,
      slugSegments: [...(slug ?? [])],
    })
    timer.mark('resolveSiteRedirect')
    if (redirectRule) {
      return {
        redirect: {
          destination: redirectRule.destination,
          statusCode: redirectRule.statusCode,
        },
        revalidate: 30,
      }
    }

    // Membership routes (AGL-109): fixed sign-in/up surfaces per site,
    // plus /recover for password recovery (AGL-552).
    if (path === 'signin' || path === 'signup' || path === 'recover') {
      // Per-site user accounts (AGL-2486). Until this, the three addresses
      // below were served by EVERY published site — no plugin check, no
      // entitlement, no flag — so a marketing site whose real sign-in lives
      // somewhere else still answered `/signin` with a working member form.
      // `aglyn.com/signin` was the example that found it, against a console
      // that signs in at `app.aglyn.com`. A sign-in-shaped page on a brand's
      // own domain that is not that brand's sign-in is credential confusion,
      // and it was indexable.
      //
      // The gate is the ordinary per-site switchboard (AGL-1014/416/422) —
      // deliberately not a switch of its own, because a second switching
      // model for one capability is how the two drift apart. `accounts` is
      // simply the first id the catalog marks `defaultOffPerSite`, so an
      // absent host field means OFF here and ON everywhere else.
      //
      // It is computed BEFORE the designation lookup below on purpose: a
      // gate placed after it would 404 the built-in form while still serving
      // a host's designed sign-in screen at the same address, which is the
      // half-closed door this issue is about.
      const authEnabledPlugins = await filterEnabledPluginsByReleaseFlags(
        // Per-site enablement (AGL-1014): org set minus this host's
        // deny-list, minus the default-off ids it has not opted into.
        Aglyn.resolveHostEnabledPlugins(
          orgRes.org as never,
          hostRes.host as never,
        ),
        { orgId: (orgRes.org as { $id?: string })?.$id ?? null },
      )
      if (!authEnabledPlugins.includes(Aglyn.ACCOUNTS_PLUGIN_ID)) {
        // A REAL 404, not a soft one (AGL-2342): `page.tsx` maps this to
        // `notFound()`, the `[host]/not-found` boundary answers with a 404
        // status, and the site's own designed 404 renders there. Returning
        // `props` with a `noindex` directive instead would tell a crawler
        // this address is a real page and merely ask it not to look — and
        // `noindex` is a request, not a status.
        return {
          notFound: true,
          revalidate: 60, // never=false, always=1, since=SECONDS
        }
      }
      // Designable auth screens (AGL-553): a host can designate a
      // besigner-built screen per auth route (host doc `authScreens`, set
      // from Setup like `errorScreens`); it renders through the normal
      // composition pipeline (theme + shared layout + nodes). Fallback =
      // the built-in forms below.
      const authScreens = (hostRes.host as any)?.authScreens ?? {}
      const designatedScreenId =
        path === 'signin'
          ? authScreens.signinScreenId
          : path === 'signup'
            ? authScreens.signupScreenId
            : authScreens.recoveryScreenId
      if (designatedScreenId) {
        const designated = await getScreen({
          hostId,
          screenId: designatedScreenId,
        })
        if (designated.screen) {
          // The page's card, then the site default, read in the
          // composition's own batch (AGL-2850), as a published screen's are.
          const authCard = collectSocialImageFacts([
            (designated.screen as any).seo?.image,
            (hostRes.host as any)?.seo?.image,
          ])
          const designatedNodes = await composeScreenNodes({
            timeZone: siteTimeZone,
            host: hostRes.host as any,
            hostId,
            screenId: designatedScreenId,
            screen: designated.screen,
            socialImages: authCard.socialImages,
          })
          if (designatedNodes) {
            // A designed auth screen carries the site's own chrome, so it
            // needs the enrichers for the same reason a collection page does
            // (AGL-2509/AGL-2510): its nav is the shared layout's nav, and a
            // menu built from primitives opens through `clientAutomations`.
            //
            // Unlike a collection route this one names its screen, because it
            // IS one — a real published screen with no substituted tokens, so
            // an experiment variant of it composes correctly.
            const authEnriched = await Aglyn.runSitePageEnrichers({
              hostId,
              host: hostRes.host,
              org: orgRes.org,
              path,
              slugSegments: [...(slug ?? [])],
              screenId: designatedScreenId,
              screen: designated.screen,
              nodes: designatedNodes,
            })
            // The member auth blocks live in the commerce plugin, so the
            // client needs the real enabled-plugin set (same gate as the
            // published-screen path below). Resolved once at the top of this
            // branch, because the capability check and the client's plugin
            // list must be the SAME set — computing it twice is how they
            // come to disagree.
            return {
              props: JSON.parse(
                JSON.stringify({
                  data: {
                    host: hostRes.host,
                    screen: { data: designated.screen },
                  },
                  nodes: designatedNodes,
                  membershipPage: path,
                  enabledPlugins: authEnabledPlugins,
                  ...authEnriched.props,
                  ...blockingPluginsFor(
                    designatedNodes,
                    authEnabledPlugins,
                    authEnriched,
                  ),
                  showBranding: !Aglyn.resolveOrgEntitlements(orgRes.org)
                    .features.removeBranding,
                  ...authCard.collected(),
                }),
              ),
              revalidate: 60,
            }
          }
        }
      }
      // The built-in form shares the site default card; nothing composes
      // here, so its asset is read on its own (as a protected screen's is).
      const builtInAuthFacts = await getSocialImageAssetFacts({
        hostId,
        images: [(hostRes.host as any)?.seo?.image],
      })
      return {
        props: JSON.parse(
          JSON.stringify({
            data: { host: hostRes.host },
            nodes: null,
            membershipPage: path,
            ...(builtInAuthFacts ? { socialImageFacts: builtInAuthFacts } : {}),
          }),
        ),
        revalidate: 60,
      }
    }
    const routedScreenEntry = Object.entries(pathsByScreenId).find(
      ([, slug]) => {
        return slug === path
      },
    )

    // A template screen is NOT a page of this site (AGL-1267 for a content
    // collection's list/entry screens; AGL-1270 for commerce's `pdpScreenId`
    // and `collectionScreenId`, which live on `settings/store`). Publishing one
    // is how the compose pipeline picks it up, but publishing also writes its
    // id into the host's routing map, so the template became reachable at its
    // own slug and rendered its `{{entry.*}}` / `{{product.*}}` tokens raw —
    // there is no routed subject to substitute.
    //
    // Dropped from the routing map rather than 404'd outright, so the request
    // continues down the normal non-screen chain (plugin resolvers → content
    // collections → custom 404 → 404). That is what preserves the legitimate
    // cases: a LIST template published at its own collection's root (`/blog`
    // for the `blog` collection) is picked up two branches down by
    // `composeCollectionTemplatePage`, which renders the same screen WITH the
    // entries and `{{collection.*}}` tokens it needs; and a store template
    // published at a real catalog route falls through to the commerce resolver
    // one branch down, which renders it WITH the product or collection. The
    // entry template has no such branch and correctly 404s.
    const templateScreenIds = await templateScreenIdsPromise
    timer.mark('collectionTemplateScreens')
    const screenEntry =
      routedScreenEntry && templateScreenIds.has(routedScreenEntry[0])
        ? undefined
        : routedScreenEntry

    if (!Array.isArray(screenEntry)) {
      // A site that routes no page at all answers its root with the holding
      // page (AGL-3594), never the 404: it is a site on its way, born for the
      // guided AI start and waiting on its home page or the starter. Every
      // other unmatched path is still the 404 below.
      if (isHoldingPageRequest(path, pathsByScreenId)) {
        return {
          props: JSON.parse(
            JSON.stringify({ data: { host: hostRes.host }, nodes: null, holdingPage: true }),
          ),
          revalidate: 60,
        }
      }
      // Plugin page resolvers (AGL-418): commerce composes PDP/PLP
      // template pages for /products/* and /collections/* — first
      // non-undefined answer is the page.
      const resolved = await Aglyn.resolveSitePage({
        hostId,
        host: hostRes.host,
        org: orgRes.org,
        path,
        slugSegments: [...(slug ?? [])],
      })
      if (resolved) {
        /**
         * A resolver's answer IS the page (AGL-2510) — and a page composed
         * from a plugin's template still renders the site's shared layout,
         * so it was rendering the site's nav with none of its behavior, the
         * same way collection routes did. Every store's product and catalog
         * page had a dead mega menu.
         *
         * Three other page-level props were missing for the same reason, and
         * one of them is not cosmetic: without `showBranding` a free plan's
         * product pages dropped the "Made with" badge that every other page
         * of the same site carries.
         *
         * The resolver still wins key by key — this fills in around it, and
         * `mergePageData` keeps both sides of the one key they can both
         * write. A resolver that answers with a redirect or a 404 carries no
         * nodes and is passed straight through.
         */
        const resolvedProps = (resolved as { props?: Record<string, unknown> })
          .props
        const resolvedNodes = resolvedProps?.['nodes'] as
          | Record<string, unknown>
          | undefined
        if (!resolvedProps || !resolvedNodes) return resolved as never

        // No `screenId`/`screen`, for the reason the collection branch gives
        // below: a PDP/PLP page is a TEMPLATE composed against a routed
        // product, and an experiment variant of it would re-compose with no
        // product to substitute.
        const [resolverEnriched, resolverEnabledPlugins] = await Promise.all([
          Aglyn.runSitePageEnrichers({
            hostId,
            host: hostRes.host,
            org: orgRes.org,
            path,
            slugSegments: [...(slug ?? [])],
            nodes: resolvedNodes,
          }),
          filterEnabledPluginsByReleaseFlags(
            Aglyn.resolveHostEnabledPlugins(
              orgRes.org as never,
              hostRes.host as never,
            ),
            { orgId: (orgRes.org as { $id?: string })?.$id ?? null },
          ),
        ])
        timer.mark('resolveSitePageEnrichers')
        return {
          ...(resolved as Record<string, unknown>),
          props: JSON.parse(
            JSON.stringify({
              enabledPlugins: resolverEnabledPlugins,
              showBranding: !Aglyn.resolveOrgEntitlements(orgRes.org).features
                .removeBranding,
              branding: Aglyn.resolveBrandingProfile(orgRes.org),
              ...resolverEnriched.props,
              ...resolvedProps,
              ...mergePageData(resolverEnriched.props, resolvedProps),
              ...blockingPluginsFor(
                resolvedNodes,
                resolverEnabledPlugins,
                resolverEnriched,
              ),
            }),
          ),
        } as never
      }

      // Content collections fallback (AGL-81): /{collection},
      // /{collection}/{entry}, the paginated list /{collection}/page/{n}
      // (AGL-620) and the category-filtered list
      // /{collection}/category/{slug}[/page/{n}] (AGL-1321). The shapes live
      // in one pure parser so the loader and its tests cannot disagree about
      // what the route table is.
      //
      // Category is a PATH SEGMENT, not `?category=`, and the reason is this
      // very function: it is ISR-cached per URL PATH, and a query string is
      // not part of that key — `/blog?category=product` and
      // `/blog?category=guides` would share one cache entry and serve
      // whichever category happened to render first to everybody. Reading
      // `searchParams` at all would opt the entire tenant catch-all out of
      // static rendering, which is the opposite of AGL-1152's whole point.
      const segments = path.split('/').filter(Boolean)
      const route = Aglyn.parseCollectionRoute(segments)
      if (route) {
        const entrySlug = route.entrySlug
        const isList = !entrySlug
        const page = route.page
        /**
         * The live-site preview grant, checked HERE (AGL-3205).
         *
         * This is the last point before a withheld entry could be read, and
         * the first point at which the question is answerable: `hostId` is the
         * host this request actually RESOLVED to, so a token minted for one
         * site cannot be presented to another, whatever its payload says. The
         * route's own `collectionSlug`/`entrySlug` are passed as the scope, so
         * a token for one post cannot be carried to the URL of another.
         *
         * A list route never asks: `entrySlug` is undefined there, and a
         * preview of one post must not reach `/blog`, the feed, or any page
         * carrying a Collection entries block — all of which read the SHARED
         * cached source.
         *
         * Everything about a failed check is the public path: no grant, the
         * entry stays withheld, and the render is the one this route has
         * always produced.
         */
        const previewGranted =
          Boolean(previewToken) &&
          Boolean(entrySlug) &&
          verifyCollectionPreviewToken(previewToken, {
            hostId,
            collectionSlug: route.collectionSlug,
            entrySlug: entrySlug as string,
          })
        const content = await getCollectionContent({
          hostId,
          collectionSlug: route.collectionSlug,
          entrySlug,
          timeZone: siteTimeZone,
          ...(previewGranted ? { previewUnpublishedEntry: true } : {}),
          ...(isList
            ? {
                page,
                perPage: Aglyn.COLLECTION_LIST_PAGE_SIZE,
                ...(route.categorySlug
                  ? { categorySlug: route.categorySlug }
                  : {}),
                // The cursor is a PATH segment, so it arrives through the
                // parsed route like every other shape and this page keeps its
                // static render (AGL-3219; see the searchParams note above).
                ...(route.after ? { after: route.after } : {}),
                ...(route.before ? { before: route.before } : {}),
              }
            : {}),
        })
        /*
         * `/{collection}/page/{n}` is a RETIRED address on a collection too
         * big to count, and it 301s onto the cursor for the same ten entries
         * (AGL-3219).
         *
         * It is retired rather than merely redundant: past the bound the
         * number no longer names a fixed set of entries, because publishing
         * at the head moves every position under it. The redirect resolves
         * the position ONCE — from the head already in hand where it reaches,
         * and from a keys-only offset read where it does not — and lands the
         * reader on an address that cannot drift afterwards. Inbound links
         * and whatever standing the old URL earned come with them.
         */
        if (
          isList &&
          page > 1 &&
          !route.after &&
          !route.before &&
          content.collection &&
          content.pagination &&
          content.pagination.totalPages === undefined
        ) {
          // The cursor is the LAST entry of the page before this one, which
          // the shared head already holds for any page inside it.
          const previousPageEnd =
            (page - 1) * Aglyn.COLLECTION_LIST_PAGE_SIZE - 1
          const fromHead = content.entries[previousPageEnd]?.$id ?? ''
          const cursor =
            fromHead ||
            (await resolveCollectionPageCursor({
              hostId,
              collectionSlug: route.collectionSlug,
              page,
              perPage: Aglyn.COLLECTION_LIST_PAGE_SIZE,
            }))
          // No cursor means the position is past the end of the collection,
          // which is the 404 a too-far page has always been — not a redirect
          // to an address holding nothing.
          if (cursor) {
            return {
              redirect: {
                destination: Aglyn.collectionListUrl({
                  collectionSlug: route.collectionSlug,
                  ...(route.categorySlug
                    ? { categorySlug: route.categorySlug }
                    : {}),
                  after: cursor,
                }),
                statusCode: 301,
              },
            } as never
          }
        }

        // A paged list beyond the last page 404s. Page 1 always renders, but
        // only for a collection with something live in it: one with nothing
        // live comes back with no collection and falls through to the 404
        // below, at every listing address (AGL-3101).
        //
        // A CURSOR address is always in range: its read either found entries
        // or the collection ended, and there is no number to be beyond.
        const pageInRange =
          !content.pagination ||
          Boolean(route.after) ||
          Boolean(route.before) ||
          content.pagination.totalPages === undefined ||
          page <= content.pagination.totalPages
        if (content.collection && (isList ? pageInRange : content.entry)) {
          // Collection pages are first-class designed pages (AGL-551): both
          // routes carry the same plugin switchboard + branding flag as
          // published screens so shared-layout chrome renders faithfully.
          const collectionEnabledPlugins =
            await filterEnabledPluginsByReleaseFlags(
              // Per-site enablement (AGL-1014): org set minus this host's deny-list.
              Aglyn.resolveHostEnabledPlugins(
                orgRes.org as never,
                hostRes.host as never,
              ),
              {
                orgId: (orgRes.org as { $id?: string })?.$id ?? null,
              },
            )
          const collectionShowBranding = !Aglyn.resolveOrgEntitlements(
            orgRes.org,
          ).features.removeBranding

          /**
           * Plugin enrichers for a collection route (AGL-2509).
           *
           * A collection page renders the site's shared layout, so it renders
           * the site's NAV — and a nav menu built from primitives opens on
           * hover through `clientAutomations`, which is an enricher's output.
           * Without this call the chrome is byte-identical to a screen page's
           * and inert: `/pricing` shipped the hover automations bound to the
           * layout's menu leaves, `/blog/{entry}` and `/changelog` shipped
           * none, and the mega menus were dead on every post. The same gap
           * withheld a path-targeted announcement bar or popup from blog
           * posts, and commerce's server-side grid seeds from any template
           * that contains a product grid.
           *
           * `screenId`/`screen` are deliberately absent. The only enricher
           * that reads them composes an experiment variant with
           * `composeScreenNodes` and no collection context, so a variant of a
           * template screen would render `{{entry.*}}` tokens raw against an
           * empty entries block — a worse page than the one it is testing.
           * Screen/section experiments on collection templates are their own
           * piece of work; every other enricher keys off nodes and path.
           */
          const enrichCollectionPage = (
            collectionNodes: Record<string, unknown>,
          ) =>
            Aglyn.runSitePageEnrichers({
              hostId,
              host: hostRes.host,
              org: orgRes.org,
              path,
              slugSegments: [...(slug ?? [])],
              nodes: collectionNodes,
            })

          /*
            What the PROPS carry, once compose has had the full set
            (AGL-3213).

            `content.entries` is the whole narrowed listing — up to
            `COLLECTION_SOURCE_MAX` of them — and compose needs it that way,
            because a Collection entries block windows for itself off its own
            props (`expandCollectionEntries`). Past that point nothing wants
            the remainder: the composed nodes already hold the page's ten, and
            everything downstream of here reads `entries` as THE PAGE.

            Two readers had been doing exactly that against the full set. The
            `ItemList` JSON-LD numbers its items from `pagination.page`, so
            `/changelog/page/7` claimed a hundred items at positions 61–160;
            and the legacy fallback renderer (`collection-fallback.tsx`, the
            `nodes: null` path) maps `entries` with no window of its own and
            re-rendered the entire list at every `/page/{n}`. Both read
            correctly the moment `entries` means what its siblings
            `pagination.page` and `pagination.perPage` say it means.

            Built as a copy rather than by mutating `content`, because the
            compose calls above hold a reference to the same object.
          */
          const collectionProps = {
            ...content,
            entries: Aglyn.collectionEntriesPageWindow(
              content.entries,
              content.pagination,
            ),
          }

          // Template screens (AGL-105/551): the collection's designated
          // list/entry screens render through the NORMAL published pipeline
          // — theme, shared layout, {{entry.*}}/{{collection.*}} tokens,
          // Collection entries blocks — mirroring commerce PDP templates.
          const templated = await composeCollectionTemplatePage({
            timeZone: siteTimeZone,
            hostId,
            // The site default is the card's last source, so its document is
            // read in the page's batch with the entry's and the template's
            // (AGL-2850).
            host: hostRes.host,
            content,
          })
          if (templated) {
            const templatedEnriched = await enrichCollectionPage(
              templated.nodes,
            )
            return {
              props: JSON.parse(
                JSON.stringify({
                  data: {
                    host: hostRes.host,
                    screen: { data: templated.screen },
                  },
                  nodes: templated.nodes,
                  // Entry JSON-LD + metadata read this (the client renders
                  // the composed nodes because they are present).
                  content: collectionProps,
                  ...(templated.socialImageFacts
                    ? { socialImageFacts: templated.socialImageFacts }
                    : {}),
                  enabledPlugins: collectionEnabledPlugins,
                  ...templatedEnriched.props,
                  ...blockingPluginsFor(
                    templated.nodes,
                    collectionEnabledPlugins,
                    templatedEnriched,
                  ),
                  showBranding: collectionShowBranding,
                }),
              ),
              revalidate: 60,
            }
          }

          // No template designated: the designed built-in still composes
          // through the site theme + the host's default shared layout
          // (AGL-551). Only if that fails does the legacy plain article
          // render (nodes: null).
          const fallback = await composeCollectionFallbackPage({
            timeZone: siteTimeZone,
            hostId,
            host: hostRes.host,
            content,
          })
          // The legacy plain article (`fallback` null) ships no nodes and no
          // plugin switchboard, so no site runtime mounts to read an
          // enricher's slice — enriching it would be bytes nothing consumes.
          const fallbackEnriched = fallback
            ? await enrichCollectionPage(fallback.nodes)
            : null
          return {
            props: JSON.parse(
              JSON.stringify({
                data: { host: hostRes.host },
                nodes: fallback?.nodes ?? null,
                content: collectionProps,
                ...(fallback?.socialImageFacts
                  ? { socialImageFacts: fallback.socialImageFacts }
                  : {}),
                ...(fallback && fallbackEnriched
                  ? {
                      enabledPlugins: collectionEnabledPlugins,
                      ...fallbackEnriched.props,
                      ...blockingPluginsFor(
                        fallback.nodes,
                        collectionEnabledPlugins,
                        fallbackEnriched,
                      ),
                      showBranding: collectionShowBranding,
                    }
                  : {}),
              }),
            ),
            revalidate: 60,
          }
        }
      }

      /**
       * The author page (AGL-2518): `/author/{slug}` and
       * `/author/{slug}/page/{n}`.
       *
       * ONE page per person, site-wide, listing what they wrote across every
       * content collection. AGL-2517 put this archive under each collection,
       * which gave one author as many partial pages as the site has
       * collections — none of them the address a byline should link to.
       *
       * Resolved AFTER the collection route on purpose. `/author/anything`
       * also parses as `{collectionSlug: 'author', entrySlug: 'anything'}`,
       * so a customer who already publishes a content collection slugged
       * `author` keeps it: their collection resolves first and returns above,
       * and this branch is only reached when it did not. The cost is one
       * collection lookup on an author page, which is a small indexed query
       * against a page that is ISR-cached per URL anyway — cheap next to
       * silently taking an existing site's section away.
       */
      const authorRoute = Aglyn.parseContentAuthorRoute(segments)
      if (authorRoute) {
        const authorContent = await getAuthorContent({
          hostId,
          authorSlug: authorRoute.authorSlug,
          page: authorRoute.page,
          perPage: Aglyn.COLLECTION_LIST_PAGE_SIZE,
        })
        // A page beyond the last 404s; page 1 always renders, even for an
        // author with nothing published — a person's page is about the
        // person, and an empty archive is a true statement about them.
        const authorPageInRange = authorRoute.page <= authorContent.totalPages
        if (authorContent.known && authorPageInRange) {
          const authorEnabledPlugins = await filterEnabledPluginsByReleaseFlags(
            Aglyn.resolveHostEnabledPlugins(
              orgRes.org as never,
              hostRes.host as never,
            ),
            { orgId: (orgRes.org as { $id?: string })?.$id ?? null },
          )
          const composedAuthor =
            (await composeAuthorTemplatePage({
            timeZone: siteTimeZone,
              hostId,
              host: hostRes.host,
              content: authorContent,
            })) ??
            (await composeAuthorFallbackPage({
            timeZone: siteTimeZone,
              hostId,
              host: hostRes.host,
              content: authorContent,
            }))
          if (composedAuthor) {
            /*
              The site's chrome has to be ENRICHED, not merely rendered
              (AGL-2509). A nav built from primitives opens on hover through
              `clientAutomations`, which is an enricher's output — so a page
              that composes the layout and skips this ships markup that is
              byte-identical to a working page's and completely inert. That is
              the defect the collection routes shipped for months, and it is
              re-derivable on every new route that composes a layout, which is
              why it is called out here rather than assumed.
            */
            const authorEnriched = await Aglyn.runSitePageEnrichers({
              hostId,
              host: hostRes.host,
              org: orgRes.org,
              path,
              slugSegments: [...(slug ?? [])],
              nodes: composedAuthor.nodes,
            })
            return {
              props: JSON.parse(
                JSON.stringify({
                  data: {
                    host: hostRes.host,
                    ...(composedAuthor.screen
                      ? { screen: { data: composedAuthor.screen } }
                      : {}),
                  },
                  nodes: composedAuthor.nodes,
                  // The head and the JSON-LD read this.
                  author: {
                    slug: authorContent.slug,
                    name: authorContent.name,
                    record: authorContent.author,
                    page: authorContent.page,
                    totalPages: authorContent.totalPages,
                    totalEntries: authorContent.totalEntries,
                  },
                  enabledPlugins: authorEnabledPlugins,
                  ...authorEnriched.props,
                  ...(composedAuthor.socialImageFacts
                    ? { socialImageFacts: composedAuthor.socialImageFacts }
                    : {}),
                  ...blockingPluginsFor(
                    composedAuthor.nodes,
                    authorEnabledPlugins,
                    authorEnriched,
                  ),
                  showBranding: !Aglyn.resolveOrgEntitlements(orgRes.org)
                    .features.removeBranding,
                }),
              ),
              revalidate: 60,
            }
          }
        }
      }
      /**
       * A path that matched nothing is a 404 — always (AGL-2342).
       *
       * This branch USED to return the host's designated not-found screen as
       * ordinary `props`, which meant a `200 OK` carrying `noindex`. That was
       * the AGL-87 trade — "SSG can't emit a real 404 status for dynamic
       * content" — and it is no longer one we are willing to make: a soft-404
       * tells every crawler that a mistyped URL is a real page, and `noindex`
       * is a request, not a status.
       *
       * The designed screen did not go away; it moved. `loadNotFoundScreen`
       * below composes it, `/api/screen/not-found` serves it, and the
       * `[host]/not-found` boundary renders it — which is the one place in the
       * App Router where a real `404` status and a designed body coexist.
       */
      return {
        notFound: true,
        revalidate: 60, // never=false, always=1, since=SECONDS
      }
    }

    /*==========================================
     *
     * MARK - GET SCREEN
     *
     *=========================================*/

    const screenId = screenEntry[0]
    // One page in preview on a public site (AGL-4086): to the public it is
    // what it was before it was published, a 404. Short revalidate, like the
    // site-wide answer, so making it public shows within seconds of the drop.
    if (isScreenInPreview(hostRes.host as never, screenId) && !teamView) {
      return { notFound: true, revalidate: 30 }
    }
    const screenRes = await getScreen({ hostId, screenId })
    timer.mark('getScreen')

    if (screenRes.error || !screenRes.screen) {
      return {
        notFound: true,
        revalidate: 60, // never=false, always=1, since=SECONDS
      }
    }

    /*==========================================
     *
     * MARK - GET SCREEN VERSION
     *
     *=========================================*/

    // Password protection (AGL-87): never embed a protected screen's nodes
    // in the static HTML — the client unlocks via /api/protection/unlock.
    const protection = (screenRes.screen as any)?.protection
    if (protection?.passwordHash) {
      // The nodes stay withheld, but the head still shares this page's card.
      // No composition runs for its assets' documents to join, so this page
      // reads them on its own: one projected read, fail-open (AGL-2850).
      const socialImageFacts = await getSocialImageAssetFacts({
        hostId,
        images: [screenRes.screen.seo?.image, hostRes.host.seo?.image],
      })
      return {
        props: JSON.parse(
          JSON.stringify({
            data: {
              host: hostRes.host,
              screen: { data: { ...screenRes.screen, protection: null } },
            },
            nodes: null,
            protectedScreen: true,
            showBranding:
              !Aglyn.resolveOrgEntitlements(orgRes.org).features
                .removeBranding,
            ...(socialImageFacts ? { socialImageFacts } : {}),
          }),
        ),
        revalidate: 60,
      }
    }

    // Members-only screens (AGL-109): like protected screens, the nodes
    // never ship in static HTML — the client fetches them with its member
    // session via /api/membership/content.
    if (
      (screenRes.screen as any)?.visibility ===
      Aglyn.HostScreenVisibility.AUTHENTICATED
    ) {
      // Assigned 401 screen (AGL-131): pre-composed so a signed-out
      // visitor sees the designed page instead of the built-in prompt.
      const unauthorizedId = (hostRes.host as any)?.errorScreens?.unauthorized
      let unauthorizedNodes: Record<string, any> | null = null
      if (unauthorizedId) {
        const unauthorized = await getScreen({
          hostId,
          screenId: unauthorizedId,
        })
        if (unauthorized.screen) {
          unauthorizedNodes = await composeScreenNodes({
            timeZone: siteTimeZone,
            host: hostRes.host as any,
            hostId,
            screenId: unauthorizedId,
            screen: unauthorized.screen,
          })
        }
      }
      // Does this site actually HAVE the member pages to send them to
      // (AGL-2486)? The built-in denial prompt links to `/signin` and
      // `/signup`, and with user accounts off those addresses now 404 — so
      // an ungated prompt would walk a visitor from one dead end to another.
      // A capability that is off but still linked is the same bug wearing a
      // different hat, which is why this reads the SAME resolved set the
      // route gate does rather than a cheaper local guess.
      const memberAuthRoutes = (
        await filterEnabledPluginsByReleaseFlags(
          Aglyn.resolveHostEnabledPlugins(
            orgRes.org as never,
            hostRes.host as never,
          ),
          { orgId: (orgRes.org as { $id?: string })?.$id ?? null },
        )
      ).includes(Aglyn.ACCOUNTS_PLUGIN_ID)
      return {
        props: JSON.parse(
          JSON.stringify({
            data: {
              host: hostRes.host,
              screen: { data: { ...screenRes.screen, protection: null } },
            },
            nodes: null,
            memberScreen: true,
            memberAuthRoutes,
            unauthorizedNodes,
          }),
        ),
        revalidate: 60,
      }
    }

    /**
     * The two plugin lookups, STARTED here and collected after composition
     * (AGL-1225).
     *
     * Both were awaited at the very end of the loader, one after the other,
     * and neither ever looked at anything composition produces:
     * `getRealmPluginInstalls` takes `hostId` and nothing else, and the
     * release gate takes the org and host documents. Every input has been in
     * hand since `getOrgBilling`, so the awaits were pure tail latency —
     * measured at 539 ms and 0–611 ms respectively on a cache-MISS render of
     * `/product/besigner`, against a 2210 ms total.
     *
     * Issued here rather than at the top of the loader on purpose. Every exit
     * above this line — 404, redirect, maintenance, the auth screens, a
     * protected or members-only screen — returns without either value, and
     * starting these earlier would spend Firestore reads on paths that throw
     * them away. This is the first point where the render is committed to
     * producing a full page, so it is the earliest launch that costs nothing
     * extra (AGL-1302 is exactly the read-amplification lesson).
     *
     * `composeScreenNodes` + `runSitePageEnrichers` measured ~1158 ms between
     * here and the collection point, so the slower of the two lookups hides
     * inside that window completely.
     */
    const realmPluginsPromise = getRealmPluginInstalls({ hostId }).catch(
      (error) => {
        console.error('realm plugin lookup failed:', error)
        return []
      },
    )
    const enabledPluginsPromise = filterEnabledPluginsByReleaseFlags(
      // Per-site enablement (AGL-1014): org set minus this host's deny-list.
      Aglyn.resolveHostEnabledPlugins(
        orgRes.org as never,
        hostRes.host as never,
      ),
      {
        orgId: (orgRes.org as { $id?: string })?.$id ?? null,
      },
    )
    // The release gate keeps its original failure semantics — a throw still
    // reaches the outer catch and 404s — but it is no longer awaited on the
    // next line, so a rejection would sit unhandled across several macrotasks
    // of composition and could surface as an `unhandledRejection` before the
    // `await` below ever sees it. This marks it handled without consuming it.
    enabledPluginsPromise.catch(() => undefined)
    // Whether a YouTube film with no poster shows YouTube's own still
    // (AGL-4140), per org. The org document and the template it reads are the
    // ones the release gate above just cached, so this costs no second read;
    // a read that fails shows no still, which is the shipped page.
    const videoEmbedPostersPromise = Promise.resolve()
      .then(() =>
        isServerReleaseFlagOnForOrg(
          'release_video_embed_posters',
          (orgRes.org as { $id?: string })?.$id ?? null,
        ),
      )
      .catch(() => false)

    // The card the head shares: the screen's image, then the site default.
    // Their documents join the composition's one facts batch (AGL-2850), so
    // describing the card as its assets are now costs no read of its own.
    const card = collectSocialImageFacts([
      screenRes.screen.seo?.image,
      hostRes.host.seo?.image,
    ])
    const denormalized = await composeScreenNodes({
            timeZone: siteTimeZone,
      host: hostRes.host as any,
      hostId,
      screenId,
      screen: screenRes.screen,
      socialImages: card.socialImages,
    })
    timer.mark('composeScreenNodes')
    if (!denormalized) {
      return {
        notFound: true,
        revalidate: 60, // never=false, always=1, since=SECONDS
      }
    }

    // Free-tier branding (AGL-69/247): plan-less orgs resolve as free and
    // show the badge; only plans with removeBranding drop it.
    const showBranding = !Aglyn.resolveOrgEntitlements(orgRes.org)
      .features.removeBranding

    // White-label brand (White-Label Phase 1): the org's agency brand when
    // the `whiteLabel` entitlement is present, else the Aglyn defaults. The
    // client reads this to render the agency brand where it currently shows
    // Aglyn; resolved through the one shared resolver so it can't drift.
    const branding = Aglyn.resolveBrandingProfile(orgRes.org)

    // Multilingual (AGL-471): locale variants are a Business+ entitlement.
    // Strip them at serve time — the console gate alone doesn't stop
    // variants written directly to Firestore from serving (hreflang
    // alternates and the client locale switcher both read this payload).
    if (
      (screenRes.screen as any)?.localeVariants &&
      !Aglyn.checkEntitlement(orgRes.org, 'multilingual')
    ) {
      screenRes.screen = {
        ...(screenRes.screen as any),
        localeVariants: null,
      }
    }

    // Plugin page enrichers (AGL-418): marketing contributes overlays
    // (announcement bar/popup), site-event automations, and experiments —
    // all entitlement-gated inside the plugin, shapes unchanged.
    const enriched = await Aglyn.runSitePageEnrichers({
      hostId,
      host: hostRes.host,
      org: orgRes.org,
      path,
      slugSegments: [...(slug ?? [])],
      screenId,
      screen: screenRes.screen,
      // Composed nodes (AGL-659): commerce walks them to seed each product
      // grid's first page into `pageData`, so /products server-renders its
      // catalog instead of a skeleton.
      nodes: denormalized,
    })
    timer.mark('runSitePageEnrichers')

    // Trusted-realm marketplace plugins (AGL-420): the workspace's install
    // pins joined server-side with the staff-only trust grants; the client
    // loads them post-hydration. Fail-open to none — a lookup error can't
    // take the page down. Issued before composition (AGL-1225); by here it
    // has almost always already resolved, so this phase now reads ~0.
    //
    // Only the installs THIS page uses reach the client (AGL-3116), read from
    // the full composed document: the realm host and each bundle load where
    // an element or a site feature uses them, never because a workspace
    // installed them.
    const realmPlugins = realmPluginsInUse(await realmPluginsPromise, denormalized)
    timer.mark('getRealmPluginInstalls')

    // Plugin release gate (AGL-422): flagged-off plugins vanish from the
    // published site too — the platform kill switch. Subject = the org, so
    // rollout verdicts match the console's. Site visitors get no staff
    // bypass; fail-open inside falls back to registry defaults.
    const enabledPlugins = await enabledPluginsPromise
    timer.mark('filterEnabledPluginsByReleaseFlags')
    const videoEmbedPosters = await videoEmbedPostersPromise

    const props = {
      data: JSON.parse(
        JSON.stringify({
          host: hostRes.host,
          // Version nodes ride in `nodes` (composed inside
          // composeScreenNodes since AGL-87); nothing reads a version prop.
          screen: {
            data: screenRes.screen,
          },
        }),
      ),
      nodes: denormalized,
      // Plugin switchboard (AGL-416/417/422): which site plugins the
      // client loads before rendering the canvas — org-enabled minus
      // release-flagged-off.
      enabledPlugins,
      ...(realmPlugins.length ? { realmPlugins } : {}),
      showBranding,
      branding,
      // Sent only when on, so a page whose workspace shows no still carries
      // no new byte (AGL-4140).
      ...(videoEmbedPosters ? { videoEmbedPosters: true } : {}),
      ...enriched.props,
      ...card.collected(),
      // The full composed document, before the AGL-1285 prune in `page.tsx`:
      // a component inside a withheld panel still belongs to this page.
      ...blockingPluginsFor(denormalized, enabledPlugins, enriched),
    }

    return {
      props: props,
      revalidate: 60, // never=false, always=1, since=SECONDS
    }
  } catch (e) {
    console.error(e)
    return {
      // props: {},
      notFound: true,
      revalidate: 60,
    }
  } finally {
    timer.report({ host: hostParam, path: (slug ?? []).join('/') || '/' })
  }
  }

/**
 * Server data loader for the catch-all tenant render (AGL-398). Thin, uncached
 * wrapper that normalises the slug into a primitive cache key — see
 * `loadPageDataCached` for why the key cannot be the array itself.
 */
export const loadPageData = (
  hostParam: string,
  slug: string[],
  /**
   * The raw, UNVERIFIED preview token off the request URL (AGL-3205), passed
   * only by the preview route — every public caller omits it and gets `''`.
   *
   * It is threaded in rather than read from `headers()` here because reading a
   * dynamic API inside this loader would opt the ISR-cached catch-all above it
   * out of static rendering entirely, which is the AGL-1152 regression the
   * whole file is written around. It is verified far below, inside the
   * collection branch and against the RESOLVED host, so nothing withheld is
   * loaded on the strength of an unchecked string.
   *
   * It is part of the `cache()` key, which is what it must be: two renders in
   * one request that disagree about the grant are two different pages.
   */
  previewToken = '',
  /**
   * {@link SITE_PREVIEW_TEAM_VIEW} when the uncached preview route has
   * verified the request as the site's team (AGL-4086). Every public caller
   * omits it. Part of the `cache()` key for the reason the token is.
   */
  siteOverride: SiteOverride = '',
): Promise<LoadResult> =>
  loadPageDataCached(hostParam, JSON.stringify(slug), previewToken, siteOverride)

// Still exported from here: this is the module the API route and the specs
// name it by. It lives in `utils/not-found-screen-id.ts` (AGL-2648) so the
// not-found boundary's metadata can ask it without importing the loader.
export { resolveNotFoundScreenId }

/**
 * The host's designed 404 body, composed (AGL-2342).
 *
 * Returns `null` — deliberately, and for every failure — when the host has no
 * usable 404 screen. `null` is what makes the platform fallback the floor
 * rather than a blank page: the caller renders `SiteStatusScreen` on `null`,
 * so a missing host, an unresolvable screen id, a soft-deleted screen and a
 * compose that yields nothing all land in the same safe place.
 *
 * Paid for ONLY on a 404. It is not called from `loadPageData`'s happy path
 * and not from the layout — both of which run on every request — but from
 * `/api/screen/not-found`, which the not-found boundary calls when it mounts.
 * A site that never 404s never composes this screen.
 */
export async function loadNotFoundScreen(
  hostParam: string,
): Promise<Props | null> {
  try {
    const hostRes = await getHost({ host: hostParam })
    if (hostRes.error || !hostRes.host) return null
    const hostId = hostRes.host.$id as Aglyn.HostUid

    /*
     * THE SAME LOCKDOWN BRANCH `loadPageData` APPLIES, BECAUSE THIS PATH DOES
     * NOT GO THROUGH IT (AGL-2495).
     *
     * Found by the AGL-1621 drill's coverage sweep. `/api/screen/not-found`
     * delegates every gate to this loader — that is the security decision its
     * sibling `/api/screen/nodes` documents — but the delegation was only
     * true of `loadPageData`. This function is a second entry point, and it
     * read the host, composed the screen and returned the node tree without
     * ever resolving a verdict. The tenant middleware excludes `/api` from
     * its matcher, so under a full org or host takedown every page 503'd
     * while this route kept handing out the site's own designed 404 — header,
     * footer, nav and all — to anyone who asked for a missing URL.
     *
     * `null` is the right refusal here rather than a 423: the route's
     * contract is already "null means fall back to the platform status
     * screen", which is exactly what a visitor to a locked site should see.
     * Read-only locks render normally, matching the branch above — a
     * read-only lock is a write freeze and the site is still serving.
     */
    // Read once and used twice: the lockdown verdict below and the
    // entitlement gates every enricher applies (AGL-2511). `getOrgBilling`
    // is cached per host, so this is one read either way.
    const orgRes = await getOrgBilling({ hostId, scope: 'render' })
    /*
     * The zone this site's dates read in (AGL-3237).
     *
     * Resolved ONCE, here, because this is the only place holding both the
     * org and the host — and because every render of this page, server and
     * client, has to format an instant into the same string. A composed date
     * that two sides disagree about is the React #418 crash AGL-1926 fixed.
     *
     * The HOST is passed second and wins (AGL-3252): a site may name its own
     * zone, and falls back to its workspace's when it does not.
     */
    const siteTimeZone = Aglyn.resolveSiteTimeZone(
      orgRes.org as never,
      hostRes.host as never,
    )
    const lockdownState = Aglyn.resolveLockdown(
      {
        platform: await getPlatformLockdown(),
        org: Aglyn.normalizeOrgLockdown(orgRes.org as any),
        host: Aglyn.normalizeHostLockdown(hostRes.host as any),
        domain: hostParam.startsWith(CNAME_HOST_PREFIX)
          ? await getDomainLockdown(hostParam.slice(CNAME_HOST_PREFIX.length))
          : null,
      },
      Date.now(),
    )
    if (lockdownState && !Aglyn.isReadOnlyLockdown(lockdownState)) return null

    const screenId = resolveNotFoundScreenId(hostRes.host)
    if (!screenId) return null
    const screenRes = await getScreen({
      hostId,
      screenId: screenId as Aglyn.ScreenUid,
    })
    if (!screenRes.screen) return null
    const nodes = await composeScreenNodes({
            timeZone: siteTimeZone,
      host: hostRes.host as any,
      hostId,
      screenId: screenId as Aglyn.ScreenUid,
      screen: screenRes.screen,
    })
    /*
     * A DESIGNED 404 THAT CONTRIBUTES NOTHING IS NOT A DESIGNED 404
     * (AGL-1871).
     *
     * `composeScreenNodes` answers with the LAYOUT chrome whether or not the
     * screen put anything in the slot, so `nodes` is truthy for a screen that
     * is routed, published and empty. Measured on `aglyn.com` 2026-08-23: this
     * function returned 297 nodes for the published *"Not found (404)"* screen,
     * every one of them `layout__`-namespaced, with the `layoutSlot` holding an
     * empty child list. The boundary took that for a designed page, declined
     * `SiteStatusScreen`, and every unmatched URL on the site rendered the
     * site's header and footer around a blank middle — no heading, no sentence,
     * no way back.
     *
     * `null` is the answer that puts the floor back under it. The fallback is
     * not a worse outcome than an empty designed screen; it is the only
     * outcome that is a page at all.
     */
    if (!Aglyn.hasScreenAuthoredNodes(nodes)) return null
    // The designed 404 carries the site's own header and footer, so its links
    // resolve through the same corrected map every other page uses (AGL-1998)
    // — a nav pointing at the blog must not send a visitor who already hit one
    // 404 to a second one. Paid for only on a 404, like the rest of this, and
    // so are the entries its links name (AGL-3118) — none, on almost every
    // site, and read beside the enrichers below rather than ahead of them.
    const routing = await getTemplateScreenRouting({ hostId })
    const entryRefs = Aglyn.collectEntryLinkRefs({ nodes: [nodes] })
    // Never rejects, so nothing below can leave it unhandled.
    const entryRoutesPromise = entryRefs.length
      ? resolveEntryLinkRoutes({
          hostId,
          refs: entryRefs,
          collectionSlugs: routing.collectionListings,
        })
      : undefined

    /**
     * The designed 404 behaves like the page it stands in for (AGL-2511).
     *
     * It renders the site's own header, nav and footer, so without the
     * enrichers it was the last surface left showing a nav that does not
     * open — the AGL-2509/2510 defect, on the one page a visitor reaches by
     * getting lost.
     *
     * `pathUnknown` is what makes it correct rather than convenient. This
     * body is fetched by HOST and cached per host precisely so a scan of ten
     * thousand dead URLs costs one compose a minute; the request path is not
     * part of that key and must not become part of it. So the enrichers are
     * told the path is not knowable and contribute only what does not depend
     * on one — the node interactions the nav is built from, and overlays that
     * target every page.
     *
     * `ensureAll` because this function is also reached from
     * `/api/screen/not-found`, which is not the plugin dispatcher: with no
     * plugin loaded the enricher registry is empty and answers `{}` without
     * an error to notice.
     */
    await serverPluginLoader.ensureAll(['tenantApi'])
    const [notFoundEnriched, notFoundEnabledPlugins] = await Promise.all([
      Aglyn.runSitePageEnrichers({
        hostId,
        host: hostRes.host,
        org: orgRes.org,
        // Placeholder — `pathUnknown` is the field that carries meaning.
        path: Aglyn.SCREEN_ROOT_PATH,
        slugSegments: [],
        pathUnknown: true,
        // A designed 404 is a real published screen with no substituted
        // tokens, so naming it is safe: an experiment variant of it composes
        // into the same page.
        screenId: screenId as string,
        screen: screenRes.screen,
        nodes,
      }),
      filterEnabledPluginsByReleaseFlags(
        Aglyn.resolveHostEnabledPlugins(
          orgRes.org as never,
          hostRes.host as never,
        ),
        { orgId: (orgRes.org as { $id?: string })?.$id ?? null },
      ),
    ])
    const entryRoutes = await entryRoutesPromise

    // The designed 404 is a page of the site like any other, and the one a
    // link to a made-up address always lands on — so its links go through
    // the leaving notice too (AGL-3452). Path-independent, as this cached
    // body must be.
    const leavingNotice = leavingNoticeConfig({
      hostId,
      site: hostRes.host,
      org: orgRes.org,
      content: { nodes, enriched: notFoundEnriched.props },
    })

    return JSON.parse(
      JSON.stringify({
        data: { host: hostRes.host, screen: { data: screenRes.screen } },
        nodes,
        notFoundFallback: true,
        ...(leavingNotice ? { leavingNotice } : {}),
        enabledPlugins: notFoundEnabledPlugins,
        ...notFoundEnriched.props,
        ...blockingPluginsFor(
          nodes,
          notFoundEnabledPlugins,
          notFoundEnriched,
        ),
        screenRoutes: Aglyn.linkableScreenRoutes(
          (hostRes.host as { screens?: Record<string, string> }).screens,
          {
            routedElsewhere: routing.listRoutes,
            unrouted: routing.templateScreenIds,
            collectionListings: routing.collectionListings,
            entryRoutes,
          },
        ),
      }),
    ) as Props
  } catch (error) {
    console.error(error)
    return null
  }
}
