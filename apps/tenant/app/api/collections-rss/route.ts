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

import { hostPublicOrigin, resolveEntryCategoryName } from '@aglyn/aglyn/server'
import {
  tenantDataTag,
  withRenderCache,
} from '@aglyn/tenant-data-admin/render-cache'
import getCollectionContent from '@aglyn/tenant-runtime/get-collection-content'
import getHost from '../../../utils/get-host'
import { isHostInPreview } from '@aglyn/aglyn/app-utils/site-preview'
import {
  isHostInMaintenance,
  SITE_UNAVAILABLE_RETRY_AFTER_SECONDS,
} from '@aglyn/aglyn/app-utils/site-unavailable'

export const dynamic = 'force-dynamic'

/**
 * Feed readers poll relentlessly, and every poll re-read the collection and
 * its entries (AGL-1302). The rendered XML is a pure function of the host
 * doc and the collection's published entries, so it caches whole for 5
 * minutes under the `tenant-data:{hostId}` tag every publish busts. A slug
 * with no feed — no such collection, or nothing in it live yet (AGL-3101) —
 * is never cached, so the feed appears with the collection's first live entry.
 */
const RSS_TTL_SECONDS = 300

const escapeXml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * RSS feed for a content collection (AGL-81):
 * `/api/collections-rss?host={subdomain|custom domain}&collection={slug}`.
 *
 * Every published site also serves it at `/{collection}/rss.xml`, which the
 * middleware rewrites here with the resolved tenant host (AGL-1385) — that is
 * the form to link, because it needs no `host` at all and stays right when a
 * site changes domain.
 *
 * `host` accepts the spellings a person actually has: the platform origin
 * (`acme.aglyn.app`), a custom domain (`acme.com`), or the bare subdomain
 * (`acme`). `normalizeHostAlias` maps all three onto what Firestore can be
 * queried by; before AGL-1385 only the middleware's internal `cname--`
 * sentinel resolved, so every documented form 404'd.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  // The header wins, exactly as on `../sitemap/route.ts`: a dev rewrite can
  // drop the query, so the resolved tenant host travels both ways.
  const host = String(
    request.headers.get('x-aglyn-tenant-host') ??
      url.searchParams.get('host') ??
      '',
  )
  /*
    The HEADER first, then the query (AGL-2716). A route handler behind a
    rewrite is not guaranteed to see the rewrite target's query — the same
    reason `host` above prefers `x-aglyn-tenant-host`. Without this the feed
    answered `400 Missing host or collection` for every linkable
    `/{collection}/rss.xml`, having resolved the site perfectly well one line
    up. The query still serves a direct
    `/api/collections-rss?host=&collection=` call, which has no rewrite in
    front of it and therefore no header.
  */
  const collectionSlug =
    request.headers.get('x-aglyn-collection') ??
    url.searchParams.get('collection') ??
    ''
  if (!host || !collectionSlug) {
    return new Response('Missing host or collection', { status: 400 })
  }
  const hostRes = await getHost({ host })
  if (hostRes.error || !hostRes.host) {
    return new Response('Not found', { status: 404 })
  }
  // A site in preview (AGL-4086) publishes no feed: only its team may see it,
  // and a feed is read by machines that hold no team cookie.
  if (isHostInPreview(hostRes.host as never)) {
    return new Response('Not found', { status: 404 })
  }
  // A site in maintenance publishes no feed either (AGL-4111): every page of it
  // serves the 503 page, and the feed kept carrying its entries to every
  // reader. A 503, not preview's 404: the feed is coming back, and a reader
  // that sees 404 may drop the subscription. Never cached, so the feed
  // returns the moment maintenance mode is switched off.
  if (isHostInMaintenance(hostRes.host as never)) {
    return new Response('Temporarily unavailable', {
      status: 503,
      headers: {
        'Retry-After': String(SITE_UNAVAILABLE_RETRY_AFTER_SECONDS),
        'Cache-Control': 'no-store',
      },
    })
  }

  // The site's public origin, not the domain the request arrived on — see the
  // longer note in `../sitemap/route.ts` (AGL-1160). It matters more here: a
  // feed's `<guid>` is the identity a reader stores, so a URL that changes with
  // the requesting domain re-announces every old entry as new.
  //
  // Computed BEFORE the cache and folded into its key (AGL-1302): the
  // header fallback is the one impurity in this response, so it must never
  // leak INTO a cached body another origin could then be served.
  const base =
    hostPublicOrigin(hostRes.host) ??
    `https://${request.headers.get('host') ?? host}`

  let xml: string | null
  try {
    xml = await withRenderCache({
      key: ['tenant-rss', hostRes.host.$id, collectionSlug, base],
      revalidate: RSS_TTL_SECONDS,
      tags: [tenantDataTag(hostRes.host.$id)],
      read: () => buildRssXml(hostRes.host.$id, collectionSlug, base),
      store: (value) => value !== null,
    })
  } catch (error) {
    console.error(error)
    xml = await buildRssXml(hostRes.host.$id, collectionSlug, base)
  }
  if (xml === null) return new Response('Not found', { status: 404 })

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/rss+xml',
      // CDN-cache for 5 minutes, serve stale up to an hour while refreshing
      // (AGL-1302). See the measured note in `../sitemap/route.ts`
      // (AGL-1160): production overrode this header, so the read savings
      // come from the tagged data cache above, not from here — the header
      // states the intent for any front that honors it.
      'Cache-Control': 's-maxage=300, stale-while-revalidate=3600',
      // A feed is not a page: Google crawled `/blog/rss.xml`,
      // `/changelog/rss.xml` and `/videos/rss.xml` and parked them under
      // "Crawled - currently not indexed". `noindex` says so; readers and
      // feed discovery ignore the header, and the entries are indexed at
      // their own URLs.
      'X-Robots-Tag': 'noindex',
    },
  })
}

/**
 * The rendered feed, or null when the slug names no content collection — or
 * one with nothing live in it, which `getCollectionContent` answers the same
 * way (AGL-3101), so an unpublished collection 404s here instead of serving an
 * empty channel. Pure function of published data + `base`, which is what
 * makes it safe to cache whole.
 */
async function buildRssXml(
  hostId: string,
  collectionSlug: string,
  base: string,
): Promise<string | null> {
  const content = await getCollectionContent({ hostId, collectionSlug })
  if (!content.collection) return null

  const categories = content.collection.categories
  const items = content.entries
    .map(
      (entry) =>
        '  <item>\n' +
        `    <title>${escapeXml(entry.title)}</title>\n` +
        `    <link>${base}/${collectionSlug}/${entry.slug}</link>\n` +
        `    <guid>${base}/${collectionSlug}/${entry.slug}</guid>\n` +
        (entry.publishedAt
          ? `    <pubDate>${new Date(entry.publishedAt.seconds * 1000).toUTCString()}</pubDate>\n`
          : '') +
        (entry.excerpt
          ? `    <description>${escapeXml(entry.excerpt)}</description>\n`
          : '') +
        // Entry model v2 (AGL-582): category + tags ride along as RSS
        // <category> elements. The category name resolves against the
        // collection's taxonomy (categoryId first, legacy fallback).
        [resolveEntryCategoryName(entry, categories), ...(entry.tags ?? [])]
          .filter((value): value is string => Boolean(value))
          .map((value) => `    <category>${escapeXml(value)}</category>\n`)
          .join('') +
        '  </item>',
    )
    .join('\n')

  // The feed's own address (AGL-2391). Its absence is a W3C Feed Validator
  // ERROR, not a nicety, and it became load-bearing the moment collection
  // pages started announcing this feed with `<link rel="alternate">`: a
  // reader handed the feed by autodiscovery has only the page's word for
  // where the feed lives, and `atom:link rel="self"` is how the feed
  // confirms it. Without it, a feed fetched through one alias re-identifies
  // itself as a new subscription when fetched through another.
  //
  // `base` is the site's PUBLIC origin, the same value `<guid>` is built
  // from, so the self link cannot disagree with the identities the reader
  // has already stored.
  const selfUrl = `${base}/${collectionSlug}/rss.xml`
  // Newest publish time, for readers that poll conditionally. Derived from
  // the entries actually in the feed rather than "now", so an unchanged feed
  // keeps reporting an unchanged date — a `lastBuildDate` of `now` is worse
  // than none, because it tells every reader the feed changed on every poll.
  const newestSeconds = content.entries.reduce(
    (newest, entry) => Math.max(newest, entry.publishedAt?.seconds ?? 0),
    0,
  )

  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>\n' +
    `  <title>${escapeXml(content.collection.displayName)}</title>\n` +
    `  <link>${base}/${collectionSlug}</link>\n` +
    `  <atom:link href="${escapeXml(selfUrl)}" rel="self" type="application/rss+xml"/>\n` +
    `  <description>${escapeXml(content.collection.displayName)}</description>\n` +
    (newestSeconds
      ? `  <lastBuildDate>${new Date(newestSeconds * 1000).toUTCString()}</lastBuildDate>\n`
      : '') +
    items +
    '\n</channel></rss>\n'

  return xml
}
