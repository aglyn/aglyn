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

type SeoFields = {
  image?: string | null
  imageWidth?: number | null
  imageHeight?: number | null
  imageAlt?: string | null
  description?: string | null
} | null | undefined

/**
 * The share tags of a page the platform serves rather than the site designs:
 * `/signin`, `/signup`, `/recover` and `/search`.
 *
 * They emitted a title and a noindex and nothing else, so a sign-up link sent
 * in a text message previewed with no picture and no site name, even when the
 * site had a designed sign-in page carrying its own `seo.image`. They stay
 * noindex (the caller says so); this adds what a previewer reads: the canonical
 * and `og:url` on the site's public origin, `og:title`/`og:description`, the
 * page's own card then the site default with its pixel pair and alt, and
 * `twitter:card`.
 */
export function builtInPageShareMetadata(options: {
  host: any
  /** The page's address in the routing map's form: `signin`, `search`. */
  path: string
  title: string
  /** A designed screen's SEO fields, when the site designed this page. */
  screenSeo?: SeoFields
  assetFacts?: Parameters<typeof Aglyn.resolveSocialImage>[0]['assetFacts']
  /** The caller's site-wide Open Graph fields (site name, locale). */
  siteOpenGraph?: Record<string, unknown>
  /** The caller's site-wide Twitter fields (`twitter:site`). */
  siteTwitter?: Record<string, unknown>
}): Pick<Metadata, 'description' | 'alternates' | 'openGraph' | 'twitter'> {
  const { host, path, title, screenSeo, assetFacts } = options
  const siteName: string | undefined =
    host?.seo?.title || host?.seo?.entity?.name || host?.displayName
  const siteOpenGraph = options.siteOpenGraph ?? (siteName ? { siteName } : {})
  const siteXHandle = Aglyn.xHandleFromProfiles(Aglyn.siteProfileUrls(host))
  const siteTwitter = options.siteTwitter ?? (siteXHandle ? { site: siteXHandle } : {})
  const description: string | undefined =
    screenSeo?.description || host?.seo?.description || undefined
  const origin = Aglyn.hostPublicOrigin(host)
  const canonical = origin ? `${origin}${Aglyn.screenRoutePathToUrl(path)}` : undefined
  const socialImage = Aglyn.resolveSocialImage({
    sources: [screenSeo as never, host?.seo],
    host,
    assetFacts,
  })
  return {
    ...(description ? { description } : {}),
    ...(canonical ? { alternates: { canonical } } : {}),
    openGraph: {
      ...siteOpenGraph,
      title,
      ...(description ? { description } : {}),
      type: 'website',
      ...(canonical ? { url: canonical } : {}),
      ...(socialImage ? { images: [socialImage] } : {}),
    },
    twitter: {
      ...siteTwitter,
      card: socialImage ? 'summary_large_image' : 'summary',
      ...(socialImage ? { images: [socialImage] } : {}),
    },
  }
}
