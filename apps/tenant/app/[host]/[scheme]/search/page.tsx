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
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { filterEnabledPluginsByReleaseFlags } from '@aglyn/tenant-data-admin'
import { composeSearchPage } from '@aglyn/tenant-runtime/compose-search-page'
import { leavingNoticeConfig } from '@aglyn/tenant-data-admin/server/leaving-notice'
import { placedComponentIds } from '@aglyn/tenant-runtime/required-site-plugins'
import searchContent, {
  filterSearchResults,
  SEARCH_FACET_ALL,
  searchResultFacets,
} from '@aglyn/tenant-runtime/site-search'
import { hostSeoTitleParts } from '../../../../utils/not-found-title'
import getOrgBilling from '../../../../utils/get-org-billing'
import { serverPluginLoader } from '../../../../utils/server-plugin-loader'
import CatchAllClient from '../[[...slug]]/catch-all-client'
import PageBodyBoundary from '../[[...slug]]/page-body-boundary'
import { getHostCached } from '../../host-data'
import { sitePreviewViewer } from '../../../../utils/site-preview-viewer'
import { isHostInPreview } from '@aglyn/aglyn/app-utils/site-preview'
import { isHostInMaintenance } from '@aglyn/aglyn/app-utils/site-unavailable'
import SearchResults from './search-results.component'
import { getSocialImageAssetFacts } from '@aglyn/tenant-runtime/social-image-facts'
import { builtInPageShareMetadata } from '../../../../utils/built-in-page-share'

// Reads ?q= per request, so it can never be statically cached.
export const dynamic = 'force-dynamic'

type SearchPageProps = {
  params: Promise<{ host: string }>
  searchParams: Promise<{ q?: string | string[]; in?: string | string[] }>
}

export async function generateMetadata({
  params,
}: SearchPageProps): Promise<Metadata> {
  const { host } = await params
  const hostRes = await getHostCached(host)
  // The built-in search page through the same rule as every other head
  // (AGL-1341). "Search" is a name we generate rather than an authored title,
  // so it keeps the site title after it — but through the HOST's separator,
  // not the hard-coded en dash this used to carry, and without the old
  // `?? 'Search'` site-title fallback that could render "Search – Search".
  const title = Aglyn.resolveSeoTitle({
    name: 'Search',
    // The same reader every other head uses, so the site's title pattern
    // reaches this page too (AGL-3197).
    ...hostSeoTitleParts(hostRes.host as never),
    fallback: 'Search',
  })
  // The site default card, described as its asset is now (AGL-2850): this
  // page composes nothing for the read to join, so it reads on its own.
  const assetFacts = hostRes.host
    ? await getSocialImageAssetFacts({
        hostId: String(hostRes.host.$id),
        images: [(hostRes.host as any).seo?.image],
      })
    : undefined
  return {
    title,
    robots: { index: false, follow: true },
    // Noindex, but a shared search link still previews as the site.
    ...(hostRes.host
      ? builtInPageShareMetadata({
          host: hostRes.host,
          path: 'search',
          title,
          assetFacts,
        })
      : {}),
  }
}

/**
 * Tenant site search results (AGL-88), migrated from a Pages Router
 * `getServerSideProps` page to an async Server Component. A real route beats
 * the catch-all, and reading `searchParams` keeps it per-request. Reserved
 * path: a screen slugged "search" is shadowed — documented reserved word.
 *
 * Brought to frame 599:1218 in AGL-1525: the `SEARCH / Results for “…”`
 * heading and the per-collection count tabs the Collection Entries
 * suggestion panel now sends readers to. Cross-collection by construction —
 * `searchContent` already walks every content collection the host owns, so
 * the Blog / Changelog / Newsroom split the frame draws comes out of the
 * results themselves rather than out of a list of collection names this file
 * would otherwise have to hard-code and keep in step.
 *
 * The FACETS are computed over the unfiltered results and the FILTER is
 * applied after, in that order and never the other way round: counted after
 * filtering, every tab but the active one would read `· 0`.
 */
export default async function SearchPage({
  params,
  searchParams,
}: SearchPageProps) {
  const { host } = await params
  const sp = await searchParams
  const query = String(sp?.q ?? '').slice(0, 100)
  const facetKey = String(sp?.in ?? SEARCH_FACET_ALL).slice(0, 100)
  const hostRes = await getHostCached(host)
  if (hostRes.error || !hostRes.host) notFound()
  // A site in preview (AGL-4086) or maintenance (AGL-4111) answers its search
  // to its team alone: the results are the site's own words, entry titles and
  // excerpts, which the public may not see right now. This page is dynamic
  // already, so asking who is here costs it no cache.
  if (
    (isHostInMaintenance(hostRes.host as never) ||
      isHostInPreview(hostRes.host as never)) &&
    !(await sitePreviewViewer(String(hostRes.host.$id))).admitted
  ) {
    notFound()
  }
  // The org is read for entitlements further down and is render-cached, so
  // asking for it here costs nothing and lets the result dates carry the
  // site's zone (AGL-3237) rather than the server's. The host is passed with
  // it because a site may override its workspace's zone (AGL-3252).
  const searchOrg = query ? await getOrgBilling({ hostId: hostRes.host.$id }) : null
  // The plugins on for this site, decided as its pages decide them: a store's
  // products are searched only where the store is on.
  const searchPlugins = searchOrg
    ? await filterEnabledPluginsByReleaseFlags(
        Aglyn.resolveHostEnabledPlugins(
          searchOrg.org as never,
          hostRes.host as never,
        ),
        { orgId: (searchOrg.org as { $id?: string })?.$id ?? null },
      )
    : []
  const results = query
    ? await searchContent({
        host: hostRes.host,
        query,
        timeZone: Aglyn.resolveSiteTimeZone(
          searchOrg?.org as never,
          hostRes.host as never,
        ),
        enabledPlugins: searchPlugins,
      })
    : []
  const facets = searchResultFacets(results)
  const filtered = filterSearchResults(results, facetKey)
  // A `?in=` the results cannot honour falls back to the tab that IS showing —
  // `filterSearchResults` already showed everything, so highlighting the stale
  // tab would caption the wrong list.
  const activeFacet = facets.some((facet) => facet.key === facetKey)
    ? facetKey
    : SEARCH_FACET_ALL

  /**
   * The site's own chrome around the results (AGL-2513).
   *
   * This page used to render a bare `Container`: no header, no nav, no
   * footer, on the one page a visitor reaches when they cannot find
   * something. It composes through the shared layout now — the host chooses
   * which one — which also puts search on the same render path as every
   * other page, plugin runtimes and all.
   *
   * `composeSearchPage` answers `null` for every failure, and the built-in
   * React body below is what renders then. A search page that 500s because a
   * layout was deleted would be a worse outcome than the chrome-less one this
   * replaces.
   */
  const hostId = hostRes.host.$id as string
  await serverPluginLoader.ensureAll(['tenantApi'])
  const [composed, orgRes] = await Promise.all([
    composeSearchPage({
      hostId,
      host: hostRes.host,
      results: {
        query,
        results: filtered,
        facets,
        activeFacet,
        allFacetKey: SEARCH_FACET_ALL,
      },
    }),
    getOrgBilling({ hostId }),
  ])

  if (!composed) {
    return (
      <SearchResults
        query={query}
        results={filtered}
        facets={facets}
        activeFacet={activeFacet}
      />
    )
  }

  const enabledPlugins = await filterEnabledPluginsByReleaseFlags(
    Aglyn.resolveHostEnabledPlugins(
      orgRes.org as never,
      hostRes.host as never,
    ),
    { orgId: (orgRes.org as { $id?: string })?.$id ?? null },
  )
  // The site's chrome is around the results here too, and its links go
  // through the leaving notice like every other page's (AGL-3452).
  const leavingNotice = leavingNoticeConfig({
    hostId,
    site: hostRes.host,
    org: orgRes.org,
    content: composed.nodes,
  })
  return (
    <PageBodyBoundary>
      <CatchAllClient
        data={{ host: hostRes.host as never }}
        leavingNotice={leavingNotice ?? undefined}
        nodes={composed.nodes as never}
        // The elements this page places, so the site plugins register those
        // and fetch nothing for the rest (AGL-3141). Nothing prunes this
        // route's document, so what is handed to the canvas IS the full one.
        placedComponents={placedComponentIds(composed.nodes) ?? undefined}
        enabledPlugins={enabledPlugins}
        showBranding={
          !Aglyn.resolveOrgEntitlements(orgRes.org).features.removeBranding
        }
        branding={Aglyn.resolveBrandingProfile(orgRes.org) as never}
      />
    </PageBodyBoundary>
  )
}
