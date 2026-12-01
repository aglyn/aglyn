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

import { videoEmbedOf } from '@aglyn/aglyn/plugin-manager/video-embed-provider'
import * as Aglyn from '@aglyn/aglyn/server'

/** Namespaces the synthetic fallback node ids (never persisted). */
const FALLBACK_ID_PREFIX = 'cfb__'

const id = (suffix: string) => `${FALLBACK_ID_PREFIX}${suffix}`

type NodesMap = Record<string, Aglyn.AglynNodeSchema>

interface FallbackCollection {
  slug: string
  displayName: string
  /** Category taxonomy (AGL-582) for `categoryId` → name resolution. */
  categories?: Aglyn.CollectionCategory[]
}

interface FallbackEntry {
  title?: string
  slug?: string
  excerpt?: string
  /** Per-entry byline (AGL-686); falls back to the site as author. */
  authorName?: string
  body?: string
  coverImage?: string
  /** The featured video (AGL-2956); plays in the cover's place. */
  coverVideo?: string
  /** Its length in seconds (AGL-3584); the Video's `durationSeconds`. */
  coverVideoDuration?: number
  /** Meta description override (AGL-582); falls back to `excerpt`. */
  seoDescription?: string
  /** Stable taxonomy reference (AGL-582); wins over `category`. */
  categoryId?: string
  /** Legacy free-typed category (AGL-582); read-only fallback. */
  category?: string
  tags?: string[]
  publishedAt?: { seconds: number } | null
}

// The one shared formatter (AGL-1926). This composes server-side, so the
// inline `toLocaleDateString()` it replaces was not itself a hydration
// mismatch — but it was a THIRD spelling of "the entry's published date",
// free to drift from the byline and the related-post card that quote the
// same instant. Pinned locale and zone, so all three agree by construction.
const formatDate = (value?: { seconds: number } | null, timeZone?: string) =>
  Aglyn.formatCollectionEntryDate(value, undefined, undefined, timeZone)

/**
 * What may be interpolated into the cover block's CSS `url("…")` (AGL-1407).
 *
 * The gate this replaces was `/^https?:\/\//i`, which answered the safety
 * question correctly and the coverage question wrongly: it admitted only the
 * OLDEST of the stored generations. A `media:` reference failed it and the
 * cover block was never emitted — a SILENT drop, no error, no placeholder,
 * just a page missing its picture — and so did the AGL-175 relative CDN path
 * that the first pass at media references wrote. Resolving before testing is
 * what closes that, and the test then has to accept a site-relative path,
 * which is what {@link Aglyn.resolveMediaSrc} returns for a reference.
 *
 * Still a scheme allowlist rather than "anything non-empty": this value lands
 * inside a stylesheet rather than in an `<img src>`, so `data:` and friends
 * have no business here even though {@link cssUrlValue} already makes
 * quote-breaking impossible. A bare relative `cover.png` stays rejected
 * exactly as before — there is no page for it to resolve against at compose
 * time.
 *
 * `http:` was dropped for AGL-1725. AGL-1701 found two paths accepting it;
 * markdown-lite is AGL-1713 and this was the second, separate one. It is the
 * only scheme change here, and it is not a host restriction: an author
 * hotlinking their own https cover keeps working, because on a published
 * site the author IS the site owner and the audience is their own visitors.
 * `http:` alone has no defensible use — the request is mixed passive content
 * that current browsers already block or auto-upgrade, so the author gains
 * nothing from it, while the plaintext fetch discloses which article a
 * visitor is reading to every observer on the network path.
 *
 * The consequence of the drop is the SILENT DROP this whole comment is about,
 * for `http:` covers only: no cover node is emitted. That is the correct
 * trade here and the browser was very likely refusing the image anyway, but
 * it is the reason the change is one scheme and not a host list.
 */
const RENDERABLE_COVER_URL = /^(?:https:\/\/|\/)/i

/**
 * A URL made safe to sit inside `url("…")`, WITHOUT re-encoding it.
 *
 * This replaces `encodeURI`, which was the wrong tool and quietly broke the
 * commonest stored form: `encodeURI` escapes `%`, so every raw firebasestorage
 * download URL — whose object path is `orgs%2F…%2Fmedia%2F…` — came out
 * double-encoded as `%252F` and 404'd. The block rendered, the image did not,
 * which is why it survived: the page looks composed and the picture is just
 * missing.
 *
 * Only the characters that could END the CSS string are escaped, and they are
 * escaped percent-wise rather than with a backslash so the result is still a
 * valid URL if anything downstream reads it as one. `encodeURI` was never
 * needed for anything else here — a stored URL is already URL-encoded.
 */
const cssUrlValue = (url: string) =>
  url.replace(/["\\\n\r]/g, (char) => encodeURIComponent(char))

/**
 * Container width for the built-in entry article: the PROSE case of the
 * Container standard (AGL-1298), not an arbitrary narrow default. A
 * collection entry is an article body, and `xl` — the section default — runs
 * a paragraph past 180 characters a line. Stock breakpoint, no bespoke
 * number.
 */
const ENTRY_MAX_WIDTH = 'md'

/**
 * Container width for the built-in listing: the section default. A listing is
 * a card grid rather than a reading column, so the entry's prose width is the
 * wrong measure for it, and the authored list screens render at this same
 * `xl` (AGL-2567). Still a stock breakpoint, so the AGL-1298 rule holds.
 */
const LIST_MAX_WIDTH = 'xl'

/**
 * Vertical rhythm between the built-in listing's sections, in MUI theme
 * spacing units: `theme.spacing(6)` resolves to 48px, the same rhythm the
 * authored list screens carry, so a generated listing and an authored one
 * read as one product (AGL-2567).
 *
 * A theme token rather than a pixel string: a hand-written length here
 * answers to no theme, and a length missing its unit is a valid-looking
 * value the browser drops.
 *
 * @see https://mui.com/material-ui/customization/spacing/
 */
const LIST_SECTION_GAP = 6

/** The page shell's width and the rhythm of the stack that holds sections. */
interface ShellLayout {
  /** Stock Container breakpoint (AGL-1298); never a bespoke pixel cap. */
  maxWidth: typeof ENTRY_MAX_WIDTH | typeof LIST_MAX_WIDTH
  /** Props for the content stack the page's sections slot into. */
  stackProps: Record<string, unknown>
}

/** The entry article's shell: reading column, sections close together. */
const entryShell = (): ShellLayout => ({
  maxWidth: ENTRY_MAX_WIDTH,
  stackProps: { spacing: 2 },
})

/**
 * The listing's shell: full section width, sections on the 48px rhythm.
 *
 * The gap is declared on the stack's `sx` rather than left to the Stack's own
 * `spacing`, which is the shape the authored list screens carry: one
 * `row-gap` on the flex container, so every section is spaced by the same
 * declaration instead of by margins that a section's own styling can collapse
 * or override.
 */
const listShell = (): ShellLayout => ({
  maxWidth: LIST_MAX_WIDTH,
  stackProps: {
    sx: {
      display: 'flex',
      flexDirection: 'column',
      gap: LIST_SECTION_GAP,
    },
  },
})

/** Root → centered container → content stack; children slot underneath. */
function shell(childIds: string[], layout: ShellLayout): NodesMap {
  return {
    [Aglyn.NODE_ROOT_ID]: {
      $id: Aglyn.NODE_ROOT_ID,
      componentId: 'div',
      nodes: [id('container')],
    },
    [id('container')]: {
      $id: id('container'),
      componentId: 'muiContainer',
      pluginId: 'mui',
      parentId: Aglyn.NODE_ROOT_ID,
      props: {
        maxWidth: layout.maxWidth,
        sx: { paddingTop: 6, paddingBottom: 6 },
      },
      nodes: [id('stack')],
    },
    [id('stack')]: {
      $id: id('stack'),
      componentId: 'muiStack',
      pluginId: 'mui',
      parentId: id('container'),
      props: layout.stackProps,
      nodes: childIds,
    },
  }
}

const typography = (
  suffix: string,
  props: Record<string, unknown>,
): AglynNodeEntry => [
  id(suffix),
  {
    $id: id(suffix),
    componentId: 'muiTypography',
    pluginId: 'mui',
    parentId: id('stack'),
    props,
  },
]

type AglynNodeEntry = [string, Aglyn.AglynNodeSchema]

/**
 * The Video node's props for an entry's featured video, or `undefined` when
 * the entry has none this page can play (AGL-2956).
 *
 * An entry of a video collection is an article whose film sits where a post's
 * cover would, and on the built-in page nobody is there to bind one. So the
 * props carry what a designer would bind by hand: the source, the cover as
 * the poster, and the three facts the page's `VideoObject` is built from —
 * the title, the SEO description falling back to the excerpt as
 * `{{entry.seoDescription}}` does, and the ISO publish instant
 * `{{entry.publishedAt}}` resolves to. An instant rather than a calendar day:
 * the builder publishes `uploadDate` as a date-time with a zone, and it keeps
 * an instant as given where it would publish a bare day at noon UTC. The
 * film's length rides along when the entry names one (AGL-3584), as
 * `{{entry.coverVideoDuration}}` would bind it, and becomes the block's
 * `duration`.
 *
 * `undefined` rather than a Video node in two cases, because the element's
 * answer to each is a labeled placeholder, which a published article must
 * never show:
 *
 * - a source nothing resolves, such as an empty field or a malformed `media:`
 *   reference;
 * - a hosted player's link (one a plugin declares, core
 *   `video-embed-provider.ts`) with no poster. Its player loads only when a
 *   visitor presses the poster, so without one there is nothing to press.
 *
 * The page then renders as a cover article, exactly as it does for an entry
 * with no video.
 *
 * The poster is the stored reference, not a resolved URL, so the element and
 * the structured data each resolve it against the site rendering the page. It
 * is passed only when the cover's own scheme rule would render it, so this
 * page never shows a still as a poster that it refuses as a cover.
 *
 * The film leads the page, above the title, and takes the whole width of the
 * reading column, whose stock
 * `md` container bounds it; the column is the width limit rather than a pixel
 * cap (AGL-1298).
 */
function featuredVideoProps(
  entry: FallbackEntry,
  options: { hostId?: string; posterRenders: boolean },
): Record<string, unknown> | undefined {
  const src = (entry.coverVideo ?? '').trim()
  if (!src || !Aglyn.resolveMediaSrc(src, { hostId: options.hostId })) {
    return undefined
  }
  const poster = options.posterRenders ? entry.coverImage : undefined
  if (videoEmbedOf(src) && !poster) return undefined
  const description = entry.seoDescription || entry.excerpt || ''
  const uploadDate = Aglyn.collectionEntryPublishedAtIso(entry.publishedAt)
  const durationSeconds = Aglyn.collectionEntryVideoDurationSeconds(
    entry.coverVideoDuration,
  )
  return {
    src,
    ...(poster ? { poster } : {}),
    title: entry.title ?? '',
    ...(description ? { description } : {}),
    ...(uploadDate ? { uploadDate } : {}),
    // The length the entry names (AGL-3584), which `{{entry.coverVideoDuration}}`
    // resolves to, so the page's `VideoObject` carries `duration`.
    ...(durationSeconds ? { durationSeconds } : {}),
    width: '100%',
    // This page exists to show this one film, so a Wistia player loads with
    // the page (where the visitor's consent allows it) instead of waiting
    // behind its poster, and search engines can find the player itself.
    // A library film already renders a `<video>`; the option changes nothing
    // for it.
    loadPlayer: true,
  }
}

/**
 * Built-in entry article as canvas nodes (AGL-551): when a collection has
 * no entry-template screen, `/{collection}/{entry}` renders these through
 * the normal compose pipeline — site theme, shared layout chrome, and the
 * markdown-rendering Entry body block — instead of the old unthemed HTML.
 */
export function buildCollectionEntryFallbackNodes(
  collection: FallbackCollection,
  entry: FallbackEntry,
  /**
   * The site being composed, so an org-scoped reference is host-qualified the
   * way every other render surface qualifies one (AGL-1043/AGL-1407). Optional
   * because a bare org reference still resolves without it; passing it is what
   * lets an asset restricted to this site resolve at all.
   */
  hostId?: string,
  /** The site's zone (AGL-3237); UTC when a site has not named one. */
  timeZone?: string,
): NodesMap {
  // The cover, through the ONE shared resolver (AGL-1407). A `media:`
  // reference becomes the site-relative CDN path; a raw storage URL, an
  // AGL-175 CDN path and an author's own hotlinked URL all pass through
  // untouched, which is the documented precedence in `media-ref.ts`.
  const coverImage = Aglyn.resolveMediaSrc(entry.coverImage, { hostId })
  const coverRenders = Boolean(
    coverImage && RENDERABLE_COVER_URL.test(coverImage),
  )
  // A featured video takes the cover's place, with the cover as its poster
  // (AGL-2956); see `featuredVideoProps` for when an entry has one to play.
  const video = featuredVideoProps(entry, {
    hostId,
    posterRenders: coverRenders,
  })
  const entries: AglynNodeEntry[] = []
  if (video) {
    // A video entry is a watch page: the player comes first, above the
    // title, so it is the first thing on a phone's screen. Google indexes a
    // video only where it is the page's main content, and calls one below a
    // title, summary and byline "supplementary" (aglyn.com, Search Console
    // 2026-12-01: 13 videos refused as "Video isn't on a watch page").
    entries.push([
      id('video'),
      {
        $id: id('video'),
        componentId: Aglyn.VIDEO_COMPONENT_ID,
        pluginId: 'mui',
        parentId: id('stack'),
        props: video,
      },
    ])
  }
  entries.push(
    typography('title', {
      variant: 'h3',
      component: 'h1',
      children: entry.title ?? '',
    }),
  )
  const date = formatDate(entry.publishedAt, timeZone)
  const tags = (entry.tags ?? []).filter(Boolean)
  // Category name resolves against the collection's taxonomy (AGL-582):
  // `categoryId` lookup first, legacy free-typed string fallback.
  const categoryName =
    Aglyn.resolveEntryCategoryName(entry, collection.categories) ?? ''
  if (date || categoryName || tags.length) {
    // Entry meta block (AGL-582): "date · category" line + tag chips.
    entries.push([
      id('meta'),
      {
        $id: id('meta'),
        componentId: Aglyn.COLLECTION_ENTRY_META_COMPONENT_ID,
        pluginId: 'mui',
        parentId: id('stack'),
        props: {
          date,
          category: categoryName,
          tags: tags.join(', '),
        },
      },
    ])
  }
  if (!video && coverRenders) {
    // Rendered as a background image on a plain stack, NOT through the
    // first-party `image` component — that component crashes tenant SSR
    // (AGL-579); the background-image approach is proven safe.
    entries.push([
      id('cover'),
      {
        $id: id('cover'),
        componentId: 'muiStack',
        pluginId: 'mui',
        parentId: id('stack'),
        props: {
          role: 'img',
          'aria-label': entry.title ?? '',
          sx: {
            backgroundImage: `url("${cssUrlValue(coverImage)}")`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            borderRadius: 1,
            minHeight: 320,
          },
        },
      },
    ])
  }
  entries.push([
    id('body'),
    {
      $id: id('body'),
      componentId: Aglyn.COLLECTION_ENTRY_BODY_COMPONENT_ID,
      pluginId: 'mui',
      parentId: id('stack'),
      props: { markdown: entry.body ?? '' },
    },
  ])
  // Related posts after the body, share bar at the end (AGL-582); the
  // compose pipeline stamps the related entries server-side.
  entries.push([
    id('related'),
    {
      $id: id('related'),
      componentId: Aglyn.COLLECTION_RELATED_COMPONENT_ID,
      pluginId: 'mui',
      parentId: id('stack'),
      props: { heading: 'Related articles', limit: 3, sx: { paddingTop: 2 } },
    },
  ])
  entries.push([
    id('share'),
    {
      $id: id('share'),
      componentId: Aglyn.COLLECTION_SHARE_COMPONENT_ID,
      pluginId: 'mui',
      parentId: id('stack'),
      props: {},
    },
  ])
  entries.push([
    id('back'),
    {
      $id: id('back'),
      componentId: 'muiScreenLink',
      pluginId: 'mui',
      parentId: id('stack'),
      props: {
        href: `/${collection.slug}`,
        children: `← ${collection.displayName}`,
        sx: { alignSelf: 'flex-start' },
      },
    },
  ])
  return {
    ...shell(
      entries.map(([entryId]) => entryId),
      entryShell(),
    ),
    ...Object.fromEntries(entries),
  }
}

/** Pagination state for the built-in list (AGL-620). */
export interface FallbackListPagination {
  page: number
  perPage: number
  /** @deprecated AGL-3219 — absent past one read's bound. */
  totalPages?: number
  /** The older page's cursor, or `''`/absent when there is none (AGL-3219). */
  nextCursor?: string
  /** The newer page's cursor. */
  prevCursor?: string
}

/** The routed category for a filtered listing (AGL-1321). */
export interface FallbackListCategory {
  slug: string
  name: string
}

/**
 * Prev/next nav over the cursor addresses (AGL-620, AGL-3219).
 *
 * The label says "Page 4 of 9" only where nine is a number that can be known
 * — a collection small enough to be read in one go. Past that it says "Page
 * 4" and stops, because the alternative is a total derived from a count the
 * listing's own reads could disagree with, which is how page 10 of a
 * seventeen-page changelog came to call itself the last one.
 */
function paginationNodes(
  collection: FallbackCollection,
  pagination: FallbackListPagination,
  category?: FallbackListCategory,
): { childId: string; nodes: NodesMap } {
  // Page 1 lives at the bare listing; deeper pages at .../page/{n}. Built
  // through the shared pager computation so this fallback and the
  // `{{pagination.*}}` tokens an authored template binds (AGL-1386) can never
  // disagree — and so the pager stays inside the category it is paging
  // (AGL-1321): a "next" that dropped the filter would silently return the
  // reader to the unfiltered list. An edge is the empty string, which is
  // exactly the "no link here" this fallback already meant.
  const { page, totalPages, prevUrl, nextUrl } = Aglyn.collectionPaginationLinks(
    {
      collectionSlug: collection.slug,
      ...(category ? { categorySlug: category.slug } : {}),
      page: pagination.page,
      ...(pagination.totalPages === undefined
        ? {}
        : { totalPages: pagination.totalPages }),
      nextCursor: pagination.nextCursor ?? '',
      prevCursor: pagination.prevCursor ?? '',
    },
  )
  const children: string[] = []
  const nodes: NodesMap = {}
  if (prevUrl) {
    nodes[id('prev')] = {
      $id: id('prev'),
      componentId: 'muiScreenLink',
      pluginId: 'mui',
      parentId: id('pager'),
      props: { href: prevUrl, children: '← Newer' },
    }
    children.push(id('prev'))
  }
  nodes[id('pageinfo')] = {
    $id: id('pageinfo'),
    componentId: 'muiTypography',
    pluginId: 'mui',
    parentId: id('pager'),
    props: {
      variant: 'body2',
      children: totalPages > 1 ? `Page ${page} of ${totalPages}` : `Page ${page}`,
      sx: { color: 'text.secondary' },
    },
  }
  children.push(id('pageinfo'))
  if (nextUrl) {
    nodes[id('next')] = {
      $id: id('next'),
      componentId: 'muiScreenLink',
      pluginId: 'mui',
      parentId: id('pager'),
      props: { href: nextUrl, children: 'Older →' },
    }
    children.push(id('next'))
  }
  nodes[id('pager')] = {
    $id: id('pager'),
    componentId: 'muiStack',
    pluginId: 'mui',
    parentId: id('stack'),
    props: {
      direction: 'row',
      spacing: 3,
      sx: { alignItems: 'center', justifyContent: 'center' },
    },
    nodes: children,
  }
  return { childId: id('pager'), nodes }
}

/**
 * How wide a card's cover renders, per band, as a share of the page
 * (AGL-3676): one column on a phone, two from `sm`, three from `md` — the
 * grid below. Handed to the Image element as its `renderedWidths`, so its
 * `sizes` asks for a third of the screen on a desktop, not all of it.
 */
export const COLLECTION_LIST_COVER_WIDTHS: Aglyn.RenderedWidths = {
  xs: 100,
  sm: 50,
  md: 33.3,
}

/**
 * The cover's shape on every card (AGL-3676): one ratio for the whole grid,
 * so a row of posts lines up whatever each photo's own shape, and a post with
 * no cover keeps the same tile, tinted, rather than collapsing its card.
 */
export const COLLECTION_LIST_COVER_RATIO = '3 / 2'

/**
 * Built-in entry list as canvas nodes (AGL-551): a heading plus a
 * Collection entries block whose template the compose pipeline expands over
 * the published entries — the same block designers drop onto their own
 * list-template screens. With `pagination` (AGL-620) the block renders one
 * page and prev/next nav links to `/{slug}/page/{n}`.
 *
 * Each entry is a card (AGL-3676, Zach 2026-10-08: "the /blog index should
 * show cover images"): its cover on top, at one ratio across the grid,
 * lazy-loaded, sized to its column and linking the post, then the date, the
 * title, the excerpt and Read more. The cover is the entry's own — a guided
 * start's posts carry the photo the job picked — and its alt text is the
 * post's title. An entry with no cover keeps the tile, tinted: the Image
 * element renders its box with no `<img>` when the source is empty.
 */
export function buildCollectionListFallbackNodes(
  collection: FallbackCollection,
  hasEntries: boolean,
  pagination?: FallbackListPagination,
  category?: FallbackListCategory,
): NodesMap {
  const [titleId, title] = typography('title', {
    variant: 'h3',
    component: 'h1',
    // A filtered listing says which slice it is (AGL-1321) — a page of
    // Guides whose only heading reads "Blog" tells the reader nothing about
    // why the other posts vanished.
    children: category
      ? `${collection.displayName} · ${category.name}`
      : collection.displayName,
  })
  // Category pills (AGL-1321): stamped by `expandCollectionCategories` during
  // compose, from the same taxonomy this node's collection carries. Present
  // in the EMPTY case too — a filtered listing with no entries whose pills
  // vanished would be a dead end with no way back to "All".
  const pills = collection.categories?.length
    ? {
        $id: id('pills'),
        componentId: Aglyn.COLLECTION_CATEGORIES_COMPONENT_ID,
        pluginId: 'mui',
        parentId: id('stack'),
        props: { allLabel: 'All' },
      }
    : null
  const lead = pills ? [titleId, id('pills')] : [titleId]
  if (!hasEntries) {
    const [emptyId, empty] = typography('empty', {
      variant: 'body1',
      children: category
        ? `Nothing published in ${category.name} yet.`
        : 'Nothing published yet.',
      sx: { color: 'text.secondary' },
    })
    return {
      ...shell([...lead, emptyId], listShell()),
      [titleId]: title,
      ...(pills ? { [id('pills')]: pills } : {}),
      [emptyId]: empty,
    }
  }
  const item = (suffix: string, props: Record<string, unknown>) => ({
    $id: id(suffix),
    componentId: 'muiTypography' as const,
    pluginId: 'mui',
    parentId: id('item'),
    props,
  })
  /*
   * A pager exists when there is somewhere to go (AGL-3219): an older page,
   * proved by the cursor probe, or a newer one, proved by being past the
   * first. `totalPages > 1` used to stand in for that and could not, once the
   * total stopped being knowable.
   */
  const pager =
    pagination &&
    (Boolean(pagination.nextCursor) ||
      pagination.page > 1 ||
      (pagination.totalPages ?? 0) > 1)
      ? paginationNodes(collection, pagination, category)
      : null
  return {
    ...shell(
      pager
        ? [...lead, id('entries'), pager.childId]
        : [...lead, id('entries')],
      listShell(),
    ),
    [titleId]: title,
    ...(pills ? { [id('pills')]: pills } : {}),
    [id('entries')]: {
      $id: id('entries'),
      componentId: Aglyn.COLLECTION_ENTRIES_COMPONENT_ID,
      pluginId: 'mui',
      parentId: id('stack'),
      props: {
        // The grid's own gap; a Stack's spacing would add margins between
        // the cells on top of it.
        spacing: 0,
        sx: {
          display: 'grid',
          gridTemplateColumns: {
            xs: '1fr',
            sm: 'repeat(2, minmax(0, 1fr))',
            md: 'repeat(3, minmax(0, 1fr))',
          },
          columnGap: 4,
          rowGap: 6,
        },
        ...(pagination
          ? { perPage: pagination.perPage, page: pagination.page }
          : {}),
      },
      nodes: [id('item')],
    },
    ...(pager ? pager.nodes : {}),
    [id('item')]: {
      $id: id('item'),
      componentId: 'muiStack',
      pluginId: 'mui',
      parentId: id('entries'),
      props: { spacing: 1, sx: { minWidth: 0 } },
      nodes: [
        id('item-cover'),
        id('item-date'),
        id('item-title'),
        id('item-excerpt'),
        id('item-link'),
      ],
    },
    [id('item-cover')]: {
      $id: id('item-cover'),
      // The Image element (`media-asset-facts.ts` IMAGE_COMPONENT_ID): its
      // srcset, `sizes` and intrinsic pair, and a bare box for no source.
      componentId: 'image',
      pluginId: 'mui',
      parentId: id('item'),
      props: {
        src: '{{entry.coverImage}}',
        alt: '{{entry.title}}',
        href: '{{entry.url}}',
        objectFit: 'cover',
        width: '100%',
        loading: 'lazy',
        renderedWidths: COLLECTION_LIST_COVER_WIDTHS,
        sx: {
          display: 'block',
          aspectRatio: COLLECTION_LIST_COVER_RATIO,
          borderRadius: 2,
          backgroundColor: 'action.hover',
          marginBottom: 1,
        },
      },
    },
    [id('item-title')]: item('item-title', {
      variant: 'h5',
      component: 'h2',
      children: '{{entry.title}}',
    }),
    [id('item-date')]: item('item-date', {
      variant: 'caption',
      children: '{{entry.date}}',
      sx: { color: 'text.secondary' },
    }),
    [id('item-excerpt')]: item('item-excerpt', {
      variant: 'body1',
      children: '{{entry.excerpt}}',
    }),
    [id('item-link')]: {
      $id: id('item-link'),
      componentId: 'muiScreenLink',
      pluginId: 'mui',
      parentId: id('item'),
      props: {
        href: '{{entry.url}}',
        children: 'Read more',
        size: 'small',
        sx: { alignSelf: 'flex-start' },
      },
    },
  }
}

/** Entry vs list fallback selection for the routed content (AGL-551). */
export function buildCollectionFallbackNodes(content: {
  collection: FallbackCollection
  entries: FallbackEntry[]
  entry: FallbackEntry | null
  pagination?: FallbackListPagination | null
  category?: FallbackListCategory | null
  /** The composing site, for host-qualifying a media reference (AGL-1407). */
  hostId?: string
  /** The site's zone (AGL-3237); UTC when a site has not named one. */
  timeZone?: string
}): NodesMap {
  return content.entry
    ? buildCollectionEntryFallbackNodes(
        content.collection,
        content.entry,
        content.hostId,
        content.timeZone,
      )
    : buildCollectionListFallbackNodes(
        content.collection,
        content.entries.length > 0,
        content.pagination ?? undefined,
        content.category ?? undefined,
      )
}

export default buildCollectionFallbackNodes
