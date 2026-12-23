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
import buildCollectionFallbackNodes from './collection-fallback-nodes'
import composeScreenNodes, {
  composeNodesWithChrome,
} from './compose-screen-nodes'
import { resolveBuiltInPageLayoutId } from './built-in-page-layout'
import type { CollectionContent } from './get-collection-content'
import getScreen from './get-screen'
import { collectSocialImageFacts } from './social-image-facts'

type CollectionDoc = NonNullable<CollectionContent['collection']>

/**
 * Which template screen a collection route renders through (AGL-551):
 * `/{collection}` uses `listScreenId`, `/{collection}/{entry}` uses
 * `entryScreenId` — falling back to the legacy AGL-105 `templateScreenId`
 * so existing blogs keep rendering. `undefined` means no template is set
 * and the designed built-in fallback applies.
 */
export function resolveCollectionTemplateScreenId(
  collection: Pick<
    CollectionDoc,
    'listScreenId' | 'entryScreenId' | 'templateScreenId'
  >,
  kind: 'list' | 'entry',
): string | undefined {
  if (kind === 'list') return collection.listScreenId || undefined
  return collection.entryScreenId || collection.templateScreenId || undefined
}

/**
 * Page-level `{{collection.*}}` tokens for template screens (AGL-551), plus
 * the routed category (AGL-1321) so a list template can name what it is
 * showing — "Guides" rather than a heading that says "Blog" on every filtered
 * URL. Both category tokens resolve to the empty string on the unfiltered
 * listing, which is what makes them safe to bind unconditionally.
 *
 * `{{pagination.*}}` follows the same design (AGL-1386). One static list
 * screen serves the bare listing, every `/page/{n}` and every
 * `/category/{slug}`, so a hand-built pager on it renders identically on all
 * of them: "Older →" on a category that has one page, pointing at a URL that
 * dropped the filter. The URLs come from `collectionPaginationLinks`, which
 * builds them through the shared listing-URL builder (so they carry the
 * category) and resolves the EDGES TO THE EMPTY STRING — no previous page,
 * no `prevUrl`. There is no runtime conditional to hide a link with (the
 * `condition` field on nodes is editor-side field visibility, not a render
 * gate), so the empty string is what makes an unconditional binding correct
 * on every route: a link whose href does not resolve renders as an inert
 * placeholder of the same element (AGL-1268/1357).
 *
 * This SURFACES what the platform already computes — the built-in fallback
 * pager reads the same function, so the two cannot drift.
 */
export function collectionTokens(
  collection: Pick<CollectionDoc, 'displayName' | 'slug'>,
  category?: CollectionContent['category'],
  pagination?: CollectionContent['pagination'],
): Record<string, string> {
  // An unpaginated listing is page 1 of 1 — both URLs empty, which reads as
  // the honest "nowhere to page to" rather than a broken link.
  const pager = Aglyn.collectionPaginationLinks({
    collectionSlug: collection.slug,
    ...(category?.slug ? { categorySlug: category.slug } : {}),
    page: pagination?.page,
    ...(pagination?.totalPages === undefined
      ? {}
      : { totalPages: pagination.totalPages }),
    // Only a LISTING has cursors, so passing them is also what tells the
    // builder this is a listing and not an inert entry route (AGL-3219).
    ...(pagination
      ? {
          nextCursor: pagination.nextCursor ?? '',
          prevCursor: pagination.prevCursor ?? '',
        }
      : {}),
  })
  return {
    'collection.name': collection.displayName,
    'collection.slug': collection.slug,
    'collection.category': category?.name ?? '',
    'collection.categorySlug': category?.slug ?? '',
    'pagination.page': String(pager.page),
    'pagination.totalPages': String(pager.totalPages),
    'pagination.prevUrl': pager.prevUrl,
    'pagination.nextUrl': pager.nextUrl,
  }
}

export interface ComposedCollectionPage {
  /** Template screen doc with the entry/collection SEO merged in. */
  screen: Record<string, any>
  nodes: Record<string, any>
  /**
   * The current pair of each asset the head's card may name (AGL-2850): the
   * entry's cover, the template's image, the site default. Read in the
   * composition's batch, and absent when it answered for none of them.
   */
  socialImageFacts?: Aglyn.SocialImageAssetFacts
}

/**
 * Renders a collection route through its designated template screen
 * (AGL-551), the same mechanism as commerce PDP/collection templates: the
 * screen composes through the NORMAL published pipeline — theme, shared
 * layout, reusable components — with `{{entry.*}}`/`{{collection.*}}`
 * tokens substituted and Collection entries blocks expanded. Returns null
 * when no template is designated (or it fails to compose) so the caller
 * falls through to the designed built-in fallback.
 */
export async function composeCollectionTemplatePage(options: {
  hostId: string
  /**
   * The zone this site's dates read in (AGL-3237); UTC when a site has not
   * named one. Resolved once by the caller that holds the org and the host.
   */
  timeZone?: string
  content: CollectionContent
  /**
   * The site, whose default card the head falls back to after the entry's
   * cover and the template's image (AGL-2850). Its document is read in this
   * page's batch with theirs.
   */
  host?: Aglyn.AglynHost | null
}): Promise<ComposedCollectionPage | null> {
  const { hostId, content } = options
  const collection = content.collection
  if (!collection) return null
  const kind = content.entry ? 'entry' : 'list'
  const screenId = resolveCollectionTemplateScreenId(collection, kind)
  if (!screenId) return null

  // The one read that WANTS a template document (AGL-1400): this is the
  // composition it exists for, with `{{entry.*}}` substituted against the
  // routed entry. Every path-resolving caller leaves the flag off and gets the
  // 404 a template deserves at an address of its own.
  const templateRes = await getScreen({ hostId, screenId, allowTemplate: true })
  if (!templateRes.screen) return null

  const entry = content.entry
  const tokens = entry
    ? {
        ...collectionTokens(collection),
        // Category names resolve against the collection's taxonomy
        // (AGL-582): `categoryId` lookup first, legacy string fallback.
        ...Aglyn.collectionEntryTokens(
          entry,
          collection.slug,
          collection.categories,
          options.timeZone,
          collection.fieldDefinitions,
        ),
      }
    : collectionTokens(collection, content.category, content.pagination)
  // The head's card on this page, in its order: the entry's share image and
  // cover, the
  // template's own image, then the site default (AGL-2850).
  const card = collectSocialImageFacts([
    // The entry's own share picture first (AGL-4292), then its cover. Only
    // when it has one, so every other source keeps its place.
    ...(entry?.shareImage ? [entry.shareImage] : []),
    entry?.coverImage,
    (templateRes.screen as any).seo?.image,
    options.host?.seo?.image,
  ])
  const nodes = await composeScreenNodes({
    // The site's zone (AGL-3237). This is the TEMPLATE path, which
    // composes through `composeScreenNodes` rather than
    // `composeNodesWithChrome` — and that difference is why the first two
    // passes at this fix reached every page except the one the bug was
    // reported on.
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
    hostId,
    screenId,
    screen: templateRes.screen,
    socialImages: card.socialImages,
    // The site the template renders for, so its host variables — and its
    // layout's — fill in as they do on every other page (AGL-2883).
    host: options.host,
    tokens,
    // What this template is, for naming it if the page review holds it
    // (AGL-3374): its route pattern, its collection and the entry shown.
    // Without it the route falls back to the built-in design.
    page: {
      template: {
        role: kind,
        route: kind === 'entry' ? `/${collection.slug}/:slug` : `/${collection.slug}`,
        collectionName: collection.displayName || collection.slug,
        entryPath: entry ? `/${collection.slug}/${entry.slug}` : null,
        fallback: 'built-in-design',
      },
    },
    // List pages hand their already-fetched entries to the Collection
    // entries block; entry pages carry the routed entry (AGL-582, Related
    // posts) and let blocks fetch entry lists on demand (e.g. a "More
    // posts" section on the article template). The category taxonomy
    // rides along so `{{entry.category}}` resolves inside the blocks.
    collection: entry
      ? { slug: collection.slug, entry, categories: collection.categories }
      : {
          slug: collection.slug,
          ...(collection.fieldDefinitions?.length
            ? { fieldDefinitions: collection.fieldDefinitions }
            : {}),
          // Already filtered to the routed category (AGL-1321) — the block
          // repeats what the ROUTE resolved, so a designer-pinned
          // `filterCategory` on the block narrows it further rather than
          // fighting it.
          entries: content.entries,
          categories: collection.categories,
          ...(content.pagination?.page
            ? { page: content.pagination.page }
            : {}),
          ...(content.category ? { categorySlug: content.category.slug } : {}),
          // The read's own bound (AGL-1516), which has to travel WITH the
          // filtered entries above: once `content.entries` has been narrowed
          // to a category, nothing downstream can tell a complete read from a
          // truncated one by counting it.
          ...(content.entriesReachedBound
            ? { entriesReachedBound: true }
            : {}),
          // Where those entries start (AGL-3213): a listing page past the
          // cached read's bound holds its own window, not the collection
          // from the top, and the block has to window from the same origin.
          ...(content.pagination?.windowStart
            ? { windowStart: content.pagination.windowStart }
            : {}),
        },
  })
  if (!nodes) return null

  const screenSeo = (templateRes.screen as any).seo ?? {}
  const seo = entry
    ? // Entry metadata drives the head (AGL-117 merge; AGL-582 overrides).
      {
        ...screenSeo,
        title: entry.seoTitle || entry.title,
        description: entry.seoDescription || entry.excerpt || undefined,
        // The image and its companions move as ONE group (AGL-2417). The
        // spread above carries the SCREEN's `imageWidth`/`imageHeight`/
        // `imageAlt`, so an entry that supplies its own cover was describing
        // it with the screen default's size and — once alts existed — with
        // the screen default's DESCRIPTION: a sentence about a picture this
        // card does not show, delivered to the reader least able to check.
        // When the entry wins, its own companions win with it.
        // The entry's own share picture outranks its cover (AGL-4292), its
        // alt with it.
        ...(entry.shareImage
          ? {
              image: entry.shareImage,
              imageWidth: undefined,
              imageHeight: undefined,
              imageAlt: entry.shareImageAlt || undefined,
            }
          : entry.coverImage
            ? {
                image: entry.coverImage,
                imageWidth: undefined,
                imageHeight: undefined,
                imageAlt: entry.coverImageAlt || undefined,
              }
            : { image: screenSeo.image || undefined }),
      }
    : // A LIST passes its screen's own SEO through UNTOUCHED (AGL-1345).
      //
      // This used to default `title` to `collection.displayName`, which reads
      // like a harmless fallback and is not: it made an authored title
      // indistinguishable from a generated one by the time the head was built.
      // The title rule (AGL-1341) turns on exactly that distinction — an
      // authored title renders VERBATIM, a name joins the site title — so a
      // consumer reading this could only choose between dropping the site
      // title off every untitled list ("Changelog") or ignoring the author's
      // title on every titled one ("Changelog – Acme" over the sentence they
      // wrote). The collection name is still the fallback; it just belongs to
      // the title resolver, as the page's `name`, alongside every other
      // surface's fallback rather than baked into stored SEO here.
      screenSeo
  return {
    screen: { ...(templateRes.screen as any), seo },
    nodes,
    ...card.collected(),
  }
}

/**
 * The designed built-in rendering (AGL-551): when a collection has no
 * template screen, its routes still compose through the site's theme and
 * the host's default shared layout (the home screen's layout) instead of
 * the old unthemed article. Fail-open — any error returns null and the
 * caller keeps the legacy plain rendering.
 */
export async function composeCollectionFallbackPage(options: {
  hostId: string
  /**
   * The zone this site's dates read in (AGL-3237); UTC when a site has not
   * named one. Resolved once by the caller that holds the org and the host.
   */
  timeZone?: string
  host: Aglyn.AglynHost
  content: CollectionContent
}): Promise<Omit<ComposedCollectionPage, 'screen'> | null> {
  const { hostId, host, content } = options
  const collection = content.collection
  if (!collection) return null
  try {
    // The layout for a page the platform composed rather than the author
    // (AGL-2513). Still the home screen's layout by default — the rule this
    // branch has always followed — but the host can now name a different one,
    // and site search reads the same setting so the two built-in pages of a
    // site cannot end up in different chrome.
    const layoutId = await resolveBuiltInPageLayoutId({ hostId, host })
    const screenNodes = buildCollectionFallbackNodes({
      ...(options.timeZone ? { timeZone: options.timeZone } : {}),
      collection,
      entries: content.entries,
      entry: content.entry,
      pagination: content.pagination,
      category: content.category,
      // The cover resolves through `resolveMediaSrc` (AGL-1407), and an
      // org-scoped reference has to name the site asking or a site-restricted
      // asset will not serve.
      hostId,
    })
    // The head's card on a page with no template: the entry's cover, then the
    // site default (AGL-2850).
    const card = collectSocialImageFacts([
      ...(content.entry?.shareImage ? [content.entry.shareImage] : []),
      content.entry?.coverImage,
      host?.seo?.image,
    ])
    const nodes = await composeNodesWithChrome({
      ...(options.timeZone ? { timeZone: options.timeZone } : {}),
      hostId,
      layoutId,
      screenNodes,
      socialImages: card.socialImages,
      // The layout's host variables fill in from this site (AGL-2883).
      host,
      // Entry routes resolve with an EMPTY entries list (the loader only
      // fetched the one entry), so hand the routed entry over and let the
      // Related posts block fetch the list on demand (AGL-582); list
      // routes keep their already-fetched entries. Categories ride along
      // for `categoryId` → name resolution.
      collection: content.entry
        ? {
            slug: collection.slug,
            entry: content.entry,
            categories: collection.categories,
          }
        : {
            slug: collection.slug,
            entries: content.entries,
            categories: collection.categories,
            ...(collection.fieldDefinitions?.length
              ? { fieldDefinitions: collection.fieldDefinitions }
              : {}),
            ...(content.pagination?.page
              ? { page: content.pagination.page }
              : {}),
            ...(content.category
              ? { categorySlug: content.category.slug }
              : {}),
            // Same fact, same reason as the template path above (AGL-1516).
            ...(content.entriesReachedBound
              ? { entriesReachedBound: true }
              : {}),
            // Same window, same reason as the template path above (AGL-3213).
            ...(content.pagination?.windowStart
              ? { windowStart: content.pagination.windowStart }
              : {}),
          },
    })
    return nodes ? { nodes, ...card.collected() } : null
  } catch (error) {
    console.error(error)
    return null
  }
}

export default composeCollectionTemplatePage
