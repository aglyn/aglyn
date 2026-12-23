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

/*
  Collection listing addresses. Their own module because every published page's
  link resolver (`screen-route`) needs them and nothing else of the entries
  module, which is the whole expansion.
*/

/**
 * Reserved list sub-paths (AGL-620 `page`, AGL-1321 `category`). Both are
 * only reserved as the HEAD of a longer path, so an entry legitimately
 * slugged `page` or `category` keeps serving at `/{collection}/{entry}`.
 */
export const COLLECTION_PAGE_ROUTE_SEGMENT = 'page'
export const COLLECTION_CATEGORY_ROUTE_SEGMENT = 'category'
/**
 * `/{collection}/after/{cursor}` — the older page (AGL-3219).
 *
 * ## Why a PATH segment and not `?after=`
 *
 * The tenant catch-all is statically rendered and ISR-cached with the URL
 * PATH as its key (`revalidate = 3600`, AGL-1152). A query string is not part
 * of that key, so every cursor address would share ONE cache entry and serve
 * whichever of them rendered first to everybody — the same reason a routed
 * category is `/{collection}/category/{slug}` rather than `?category=`. And
 * reading `searchParams` at all opts the whole catch-all out of static
 * rendering, which is the opposite of what that page is for.
 *
 * A path segment is cached per address, crawlable, and costs nothing.
 */
export const COLLECTION_AFTER_ROUTE_SEGMENT = 'after'
/** `/{collection}/before/{cursor}` — the newer page (AGL-3219). */
export const COLLECTION_BEFORE_ROUTE_SEGMENT = 'before'

/**
 * URL form of a category id or display name (AGL-1321): lowercase, runs of
 * non-alphanumerics collapsed to a single `-`, no leading/trailing dash.
 *
 * Deliberately lossy and idempotent, so the same category addresses the same
 * URL whether the author typed the taxonomy id, the display name, or the URL
 * segment itself. `Open source` → `open-source` → `open-source`.
 */
export function collectionCategorySlug(value: string | undefined): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/**
 * The canonical URL of a collection listing (AGL-1321). ONE builder, because
 * the pills, the pager, the `<link rel="canonical">`, the JSON-LD and the
 * sitemap must all agree on the shape or the filter quietly becomes a
 * duplicate-content generator.
 *
 * The unfiltered page-1 listing is the bare `/{collection}` — there is no
 * `/{collection}/category/all` and no `?category=all`, so "All" cannot become
 * a second address for the page that already exists.
 */
export function collectionListUrl(options: {
  collectionSlug: string
  categorySlug?: string | null
  page?: number | null
  /** Continue after this entry's document id — the older direction. */
  after?: string | null
  /** Continue before this entry's document id — the newer direction. */
  before?: string | null
}): string {
  const scoped = options.categorySlug
    ? `/${options.collectionSlug}/${COLLECTION_CATEGORY_ROUTE_SEGMENT}/` +
      collectionCategorySlug(options.categorySlug)
    : `/${options.collectionSlug}`

  /*
   * A cursor address (AGL-3219) wins over a page number when both are given,
   * because it is the one that survives a publish at the head of the list.
   */
  const cursor = (options.before || options.after || '').trim()
  if (cursor) {
    const segment = options.before
      ? COLLECTION_BEFORE_ROUTE_SEGMENT
      : COLLECTION_AFTER_ROUTE_SEGMENT
    return `${scoped}/${segment}/${encodeURIComponent(cursor)}`
  }

  /*
   * `/{collection}/page/{n}` is still MINTED for a collection that fits
   * inside one read, where it is exactly as stable as it ever was: every one
   * of those pages is sliced out of a single cached snapshot, so no publish
   * can move one page's entries relative to another's. It is past the bound —
   * where the head and the tail were two different reads of a moving list —
   * that a number stopped being an address, and there the pager mints
   * cursors instead.
   */
  const page = Number(options.page)
  return Number.isFinite(page) && page > 1
    ? `${scoped}/${COLLECTION_PAGE_ROUTE_SEGMENT}/${Math.floor(page)}`
    : scoped
}
