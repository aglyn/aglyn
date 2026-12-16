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
// By path: the overlay is server-only, and every `@aglyn/aglyn` barrel
// re-exports `app-utils/server` into published pages.
import {
  applyMediaAssetFacts,
  mediaAssetRefs,
} from '@aglyn/aglyn/app-utils/media-asset-facts'
import {
  recordServedPageVersion,
  reviewHostedPage,
  servedPageVersion,
} from '@aglyn/tenant-data-admin/server/hosted-page-review'
import type { HostedPagePart } from '@aglyn/tenant-data-admin/server/held-page-subject'
// By path: the contracts a repeat's rows and a form's record target are
// asked through, both server-only.
import { stampFormRecordTargets } from '@aglyn/aglyn/plugin-manager/submission-record-target'
import { readRepeatRows } from '@aglyn/aglyn/plugin-manager/repeat-rows'
import { prepareComputedVariables } from '@aglyn/aglyn/plugin-manager/computed-variables'
import applyDuePublishSchedule from './apply-publish-schedule'
import getComponents from './get-components'
import getForms from './get-forms'
import getMediaAssetFacts from './get-media-asset-facts'
import {
  getPublishedCollectionSource,
  type PublishedCollectionSource,
} from './get-collection-content'
import getPluginInstalls from './get-plugin-installs'
import getVariables, { getFunctions } from './get-variables'
import getPublishedLayoutVersion from './get-layout-version'
import getScreenVersion from './get-screen-version'
import {
  type ComposeSocialImages,
  socialImageAssetFacts,
  socialImageRefs,
} from './social-image-facts'

/**
 * Content-collection context for a compose (AGL-551): the collection the
 * route resolved (list/entry template screens). `entries` rides along when
 * the route already fetched them (list pages); blocks bound to other
 * collections — or to this one when `entries` is absent — fetch on demand.
 */
export interface ComposeCollectionContext {
  slug: string
  entries?: Aglyn.CollectionEntryRecord[]
  /**
   * The entry being rendered (AGL-582, entry-template screens / entry
   * fallback) — the Related posts block resolves against it.
   */
  entry?: Aglyn.CollectionEntryRecord | null
  /**
   * The routed collection's category taxonomy (AGL-582): entry
   * `categoryId`s resolve to display names against it during expansion.
   */
  categories?: Aglyn.CollectionCategory[]
  /** The collection's own entry fields (AGL-4292 follow-up). */
  fieldDefinitions?: Aglyn.CollectionFieldDefinition[]
  /**
   * The list page the URL asked for (AGL-1321). Fills in an entries block
   * that declares `perPage` but no `page` — design time cannot know which
   * page a visitor is on.
   */
  page?: number
  /**
   * The category segment the URL filtered on (AGL-1321); marks the current
   * pill in a Category Pills block. `entries` arrives already filtered.
   */
  categorySlug?: string
  /**
   * Whether the read behind `entries` stopped at its `.limit()` (AGL-1516).
   * Travels with the entries because the search boxes downstream have to say
   * what they actually searched, and — with the liveness gate and the route's
   * category filter both in between — `entries.length` no longer tells them.
   */
  entriesReachedBound?: boolean
  /**
   * Where `entries` begins in the collection's own order (AGL-3213).
   *
   * Zero for every listing served from the cached read. A page past that
   * read's bound carries only its own ten entries, and the block windows
   * `[(page - 1) * perPage, …)` — so without this it would slice from an
   * offset its own array never reaches and render an empty listing.
   */
  windowStart?: number
  /**
   * Whether {@link slug} is a cache KEY rather than an address (AGL-2524).
   *
   * The author page mixes collections, and the compose pipeline keys entry
   * sources by collection slug — so it hands over a synthetic one
   * (`AUTHOR_ENTRIES_SOURCE_SLUG`) with its entries already in hand. That is
   * harmless for the entries block, whose every row carries its OWN
   * `collectionSlug` and builds `entry.url` from it, and for the search box,
   * whose index is built the same way.
   *
   * It is NOT harmless for anything that builds a URL from the source's slug
   * itself. Set this and such a block resolves nothing rather than pointing
   * readers at `/{synthetic}/…`.
   */
  routeless?: boolean
}

interface CollectionBlockScan {
  slugs: Set<string>
  hasRelated: boolean
  hasCategories: boolean
  hasSearch: boolean
}

/**
 * Which collections does this tree ask for (AGL-1152)?
 *
 * Extracted so the PREFETCH below and the expansion that consumes it read the
 * tree through one function rather than two copies of the same predicate. A
 * divergence between them is not a type error — it is a slug prefetched and
 * never awaited, or (worse) a slug the prefetch missed that then pays the full
 * serial read anyway — so there is deliberately no second implementation to
 * drift.
 */
function scanCollectionBlocks(
  nodes: Record<string, any>,
  collection?: ComposeCollectionContext,
): CollectionBlockScan {
  const slugs = new Set<string>()
  let hasRelated = false
  let hasCategories = false
  let hasSearch = false
  for (const node of Object.values(nodes)) {
    if (node?.componentId === Aglyn.COLLECTION_ENTRIES_COMPONENT_ID) {
      const slug =
        String(node?.props?.collectionSlug ?? '').trim() || collection?.slug
      if (slug) slugs.add(slug)
    }
    // Category pills (AGL-1321) need only the taxonomy, but it rides on the
    // same source, so they count as a reason to resolve one.
    if (node?.componentId === Aglyn.COLLECTION_CATEGORIES_COMPONENT_ID) {
      const slug =
        String(node?.props?.collectionSlug ?? '').trim() || collection?.slug
      if (slug) {
        hasCategories = true
        slugs.add(slug)
      }
    }
    // The standalone toolbar search box (AGL-1516, Figma 494:1220) needs the
    // collection's entries to index, and rides the same source the listing
    // beside it was built from — one read, one answer.
    if (node?.componentId === Aglyn.COLLECTION_SEARCH_COMPONENT_ID) {
      const slug =
        String(node?.props?.collectionSlug ?? '').trim() || collection?.slug
      if (slug) {
        hasSearch = true
        slugs.add(slug)
      }
    }
    // Related posts (AGL-582) always resolve against the ROUTED collection
    // — they only mean something with a current entry in context.
    if (
      node?.componentId === Aglyn.COLLECTION_RELATED_COMPONENT_ID &&
      collection?.slug &&
      collection.entry
    ) {
      hasRelated = true
      slugs.add(collection.slug)
    }
  }
  return { slugs, hasRelated, hasCategories, hasSearch }
}

/**
 * Issue the collection reads AS SOON AS THE SCREEN NODES EXIST (AGL-1152).
 *
 * `getPublishedCollectionSource` is three SEQUENTIAL round trips —
 * `findContentCollection`, then `listLiveEntries`, then `attachEntryAuthors`
 * — and until this existed it ran after the chrome bundle had already been
 * awaited, so a page carrying a Collection entries block paid the whole thing
 * as a serial tail on the compose phase. Measured on the tenant: a page with
 * no collection block composes in ~20 ms, one with a block in ~572 ms, and the
 * tree work itself accounts for under 2 ms of that at 50 entries. The gap is
 * this read, waiting for reads it shares nothing with.
 *
 * Same shape as `screenRepeatRowsPromise` directly below, and the same caveat
 * applies: the SCREEN's own nodes are a fast path, NOT the correctness gate. A
 * collection block can arrive from a layout or a grafted reusable component,
 * neither of which exists yet at this point, so the real scan still runs
 * against the composed tree and still fetches anything this missed.
 *
 * The ROUTED collection is deliberately excluded when its entries are already
 * in hand: the expansion below answers that slug from `collection.entries`
 * without reading at all, so prefetching it would buy a read nobody awaits.
 */
function prefetchCollectionSources(
  hostId: string,
  screenNodes: Record<string, any>,
  collection?: ComposeCollectionContext,
): Record<string, Promise<PublishedCollectionSource>> {
  const prefetched: Record<
    string,
    Promise<PublishedCollectionSource>
  > = {}
  for (const slug of scanCollectionBlocks(screenNodes, collection).slugs) {
    if (slug === collection?.slug && collection.entries) continue
    const pending = getPublishedCollectionSource({
      hostId,
      collectionSlug: slug,
    })
    // Marked handled the moment it exists, for the reason `composed` is in
    // `composeScreenNodes`: a tree that turns out not to need this slug never
    // awaits it, and an unawaited rejection takes the process down rather than
    // failing this one read. The real await below still sees the rejection.
    void pending.catch(() => undefined)
    prefetched[slug] = pending
  }
  return prefetched
}

/**
 * Whether any Collection Entries block on the page shows a date-driven list
 * (AGL-4292) — the only pages whose cache window depends on the clock.
 */
function hasDateDrivenList(nodes: Record<string, any>): boolean {
  return Object.values(nodes).some(
    (node) =>
      node?.componentId === Aglyn.COLLECTION_ENTRIES_COMPONENT_ID &&
      Aglyn.normalizeCollectionEventShow(node.props?.show) !== 'all',
  )
}

/**
 * Expands Collection entries blocks (AGL-551) against their collections'
 * published entries, and Related posts blocks (AGL-582) against the routed
 * entry. Fetches lazily — screens without the blocks cost nothing — and
 * fails open on lookup errors like every other compose stage.
 */
async function expandCollectionEntryBlocks(
  hostId: string,
  nodes: Record<string, any>,
  collection?: ComposeCollectionContext,
  prefetched?: Record<string, Promise<PublishedCollectionSource>>,
  /** The site's zone (AGL-3237); UTC when a site has not named one. */
  timeZone?: string,
): Promise<Record<string, any>> {
  const { slugs, hasRelated, hasCategories, hasSearch } = scanCollectionBlocks(
    nodes,
    collection,
  )
  if (!slugs.size) return nodes
  const sources: Record<string, Aglyn.CollectionEntriesSource> = {}
  await Promise.all(
    [...slugs].map(async (slug) => {
      // The routed collection rides its already-fetched entries +
      // categories (AGL-582); other collections fetch both on demand.
      if (slug === collection?.slug && collection.entries) {
        sources[slug] = {
          slug,
          entries: collection.entries,
          categories: collection.categories,
          ...(collection.fieldDefinitions?.length
            ? { fieldDefinitions: collection.fieldDefinitions }
            : {}),
          // Only the ROUTED collection carries the URL's page (AGL-1321) — a
          // block bound to another collection must not inherit it.
          ...(collection.page ? { page: collection.page } : {}),
          // ...nor its bound (AGL-1516): this is a fact about the read the
          // route already performed, and it describes only that collection.
          ...(collection.entriesReachedBound ? { reachedBound: true } : {}),
          // ...nor where its window starts (AGL-3213), for the same reason:
          // it is a fact about the read this route performed.
          ...(collection.windowStart
            ? { windowStart: collection.windowStart }
            : {}),
        }
        return
      }
      // The prefetch when this slug was visible on the screen's own nodes;
      // a live read when it only appeared after layout/component grafting.
      const fetched = await (prefetched?.[slug] ??
        getPublishedCollectionSource({ hostId, collectionSlug: slug }))
      sources[slug] = {
        slug,
        entries: fetched.entries,
        categories:
          slug === collection?.slug && collection.categories
            ? collection.categories
            : fetched.categories,
        ...(fetched.collection?.fieldDefinitions?.length
          ? { fieldDefinitions: fetched.collection.fieldDefinitions }
          : {}),
        ...(fetched.reachedBound ? { reachedBound: true } : {}),
      }
    }),
  )
  // One instant for every date-driven block on the page (AGL-4292).
  const now = Date.now()
  const expanded = Aglyn.expandCollectionEntries(
    nodes,
    sources,
    collection?.slug,
    timeZone,
    now,
  )
  // Loaded only for a page that holds a date-driven list (AGL-4292): it
  // reaches the render cache, which nothing else in this file needs.
  if (hasDateDrivenList(nodes)) {
    const { holdUntilNextEventBoundary } = await import(
      './collection-event-window'
    )
    await holdUntilNextEventBoundary(
      nodes,
      sources,
      collection?.slug,
      now,
      timeZone,
    )
  }
  const withCategories = hasCategories
    ? Aglyn.expandCollectionCategories(
        expanded,
        sources,
        /*
          No DEFAULT collection for the pills on a routeless page (AGL-2524).

          Category pills are the one block that builds its links from the
          SOURCE's slug — `/{slug}/category/{x}` — because a category is a
          filter on one collection's own listing. On the author page that slug
          is synthetic, so an unbound pills block stamped links to a route that
          does not exist.

          Rendering nothing is the honest answer rather than a fallback. The
          page spans every collection, and there is no
          `/author/{slug}/category/{x}` for a pill to lead to; the only real
          destination would be some collection's listing, which drops the
          author the reader is looking at. A pills block that NAMES a
          collection is unaffected and still resolves that collection's own
          taxonomy — "browse the blog by category", which is a sensible thing
          to put beside an archive.
        */
        collection?.routeless ? undefined : collection?.slug,
        collection?.categorySlug,
      )
    : expanded
  const withSearch = hasSearch
    ? Aglyn.expandCollectionSearch(
        withCategories,
        sources,
        collection?.slug,
        timeZone,
      )
    : withCategories
  if (!hasRelated || !collection?.entry) return withSearch
  return Aglyn.expandCollectionRelated(
    withSearch,
    sources[collection.slug],
    collection.entry,
    timeZone,
  )
}

/**
 * Shared post-version composition (AGL-551, extracted from
 * `composeScreenNodes`): layout chrome, reusable components, repeatables,
 * collection entries, bindings, function definitions, plugin installs,
 * named tokens, denormalize, and last the current facts of each placed image
 * and film, and of the social card the page is shared as. The screen path and
 * the collection-fallback
 * path (which has no screen doc) build identical trees through this one
 * pipeline.
 */
/**
 * The function bindings that apply to a composed tree (AGL-3393).
 *
 * First-party declarations are compiled in and cost nothing. A marketplace
 * plugin's live in its pinned version's manifest, which rides on the host's
 * realm installs — a read (render-cached, and the same one the page loader
 * issues for the bundles), so it is made only when it could change the
 * answer: the host has a function to hand out and the tree places an element
 * in a marketplace namespace. First-party declarations are listed first, so
 * no manifest can rebind a first-party element.
 *
 * A failed lookup binds first-party elements only. A marketplace element then
 * renders without its definition, which is its unconfigured placeholder —
 * the same fail-open the bundle lookup takes.
 */
async function functionBindingsFor(
  nodes: Record<string, { componentId?: unknown } | null | undefined>,
  hostId: string,
  functions: Record<string, unknown>,
): Promise<Aglyn.FunctionBindings> {
  const firstParty = Aglyn.FIRST_PARTY_FUNCTION_BINDINGS
  if (!Object.keys(functions).length) return firstParty
  const placesMarketplaceElement = Object.values(nodes).some((node) =>
    Aglyn.isNamespacedComponentId(node?.componentId),
  )
  if (!placesMarketplaceElement) return firstParty
  // The dev loop's plugins have no install, so their manifests are read from
  // disk (AGL-3394). A production build never reaches the module.
  const dev =
    process.env.NODE_ENV === 'production'
      ? []
      : await (await import('./dev-plugin-manifests')).devPluginManifests()
  try {
    const { getRealmPluginInstalls } = await import('./realm-installs-seam')
    const installs = await getRealmPluginInstalls({ hostId })
    return Aglyn.mergeFunctionBindings(firstParty, ...installs, ...dev)
  } catch (error) {
    console.error('function bindings: realm install lookup failed:', error)
    return Aglyn.mergeFunctionBindings(firstParty, ...dev)
  }
}

export async function composeNodesWithChrome(options: {
  hostId: string
  /**
   * The zone this site's dates read in (AGL-3237) — `resolveSiteTimeZone` of
   * the org and the host, resolved ONCE by the caller that holds both.
   *
   * A string rather than the two documents, because the value has to be
   * identical on the server render and the client re-render, and the surest
   * way to guarantee that is for only one place to decide it. Absent is UTC,
   * which is what every site rendered before this existed.
   */
  timeZone?: string
  /**
   * The layout binding, or a PROMISE of it.
   *
   * The unresolved form exists for the same reason `screenNodes` accepts one
   * (AGL-1428): the binding may live on the version document (key-present
   * wins over the screen's), and awaiting the version before this call would
   * put every host-scoped read back behind it. Only the layout-chain walk
   * consumes the binding, so it alone waits; the rest of the chrome bundle
   * still starts immediately.
   */
  layoutId?:
    | string
    | null
    | Promise<string | null | undefined>
  /**
   * The screen's values for the properties of the layouts it renders inside
   * (AGL-2893), keyed by layout id — or a PROMISE of them, for the reason
   * `layoutId` accepts one: they live on the version document beside the
   * binding. Absent, every layout renders its properties' defaults.
   */
  layoutPropValues?:
    | Aglyn.AglynScreenVersion['layoutPropValues']
    | null
    | Promise<Aglyn.AglynScreenVersion['layoutPropValues'] | null | undefined>
  /**
   * The screen's per-page restyling of its layouts' elements (AGL-3286),
   * keyed by layout id then layout node id — or a PROMISE of it, for the same
   * reason as `layoutPropValues`, beside which it is stored. Absent, every
   * layout renders with its own styling.
   */
  layoutStyleOverrides?:
    | Aglyn.AglynScreenVersion['layoutStyleOverrides']
    | null
    | Promise<
        Aglyn.AglynScreenVersion['layoutStyleOverrides'] | null | undefined
      >
  /**
   * The screen's own nodes, or a PROMISE of them (AGL-1428).
   *
   * Accepting the unresolved form is what lets `composeScreenNodes` hand the
   * version read over before it has finished, so the host-scoped reads below
   * — none of which look at these nodes — overlap it instead of queueing
   * behind it. Passing a resolved value behaves exactly as before, which is
   * what every other caller does.
   */
  screenNodes: Record<string, any> | Promise<Record<string, any>>
  /** Entry-template tokens (AGL-105) substituted before denormalize. */
  tokens?: Record<string, string>
  /**
   * The one record this page renders (AGL-3475) — a record template's routed
   * record. Its `{{item.*}}` tokens are put into the page after the repeats
   * expand, and into each repeat's filter before, exactly as a repeat puts
   * its rows into its copies.
   */
  record?: Aglyn.PageRecordScope | null
  /** Routed content collection (AGL-551) for Collection entries blocks. */
  collection?: ComposeCollectionContext
  /**
   * The host document, for `host.*` tokens (AGL-1022).
   *
   * Passed in rather than read here: every caller already holds it, and
   * `composeScreenNodes` was the largest single render phase before AGL-1225
   * cut it to one round trip — adding a read back would spend that win on
   * data we already have in hand.
   */
  host?: Aglyn.HostTokenSource | null
  /**
   * The social card the head shares this page as (AGL-2850). The documents of
   * the assets it names are read in the same batch as the images and films
   * the tree places.
   */
  socialImages?: ComposeSocialImages
}): Promise<Record<string, any>> {
  const { hostId, layoutId } = options

  /**
   * The layout chain, innermost first (AGL-703).
   *
   * A layout may itself render inside another layout, so this walks the
   * `layoutId` pointers rather than reading one. Fetching is sequential
   * because each step's parent is only known once the previous layout
   * document is in hand — but the walk is short by construction
   * (MAX_LAYOUT_CHAIN_DEPTH) and every layout is already a cached read.
   *
   * `seen` stops a cycle from looping forever. Stored data can hold one
   * even though both the console and `canNestLayout` refuse to create it:
   * the API, a script, or a restored backup can all write a layout
   * document directly, and a render must degrade rather than hang.
   */
  const walkLayoutChain = async () => {
    const chain: Aglyn.LayoutChainEntry[] = []
    const seen = new Set<string>()
    const boundLayoutId = await layoutId
    let currentLayoutId = boundLayoutId ? String(boundLayoutId) : undefined
    while (
      currentLayoutId &&
      !seen.has(currentLayoutId) &&
      chain.length < Aglyn.MAX_LAYOUT_CHAIN_DEPTH
    ) {
      seen.add(currentLayoutId)
      const layoutRes = await getPublishedLayoutVersion({
        hostId,
        layoutId: currentLayoutId,
      })
      // The version's declared properties travel with its nodes (AGL-2893):
      // they are applied to this layout alone, with the screen's values for
      // this layout, before the screen is grafted into its slot.
      chain.push({
        layoutId: currentLayoutId,
        nodes: layoutRes?.version?.nodes as any,
        props: (layoutRes?.version as Aglyn.AglynLayoutVersion | undefined)
          ?.props,
      })
      const parentId = (layoutRes?.layout as any)?.layoutId
      currentLayoutId = parentId ? String(parentId) : undefined
    }
    return chain
  }

  /**
   * ONE round-trip stage instead of three (AGL-1225).
   *
   * This used to be `await layout walk` → `await getComponents` → `await
   * Promise.all([five reads])`: three sequential waits, where only the first
   * has any reason to be sequential. Every one of the other six reads takes
   * `hostId` and nothing else — none of them consumes the layout chain — so
   * they were waiting on a walk whose result they never look at.
   *
   * The walk stays internally sequential because it genuinely is: each step's
   * parent id is only known once the previous layout document is in hand. It
   * just no longer gates anything else. The critical path becomes the walk
   * alone rather than walk + components + bulk.
   *
   * Measured budget that motivated this (production, `/product/besigner`):
   * `composeScreenNodes` was the largest single phase at 1577 ms cold and
   * consistently ~1.4-1.6 s warm too, so this is not cold-start cost. The
   * existing `AGL-1152:render` timing line reports `composeScreenNodes` as a
   * phase, so the effect of this shows up there directly — no new
   * instrumentation, and a regression would be visible in the same place.
   */
  /**
   * Does the SCREEN itself repeat (AGL-1440)?
   *
   * Asked as soon as the nodes are in hand — which since AGL-1428 is after
   * the fan-out has been ISSUED rather than before — so the overwhelmingly
   * common case still keeps the AGL-1225 shape: a page that repeats almost
   * always says so on its own document, and its rows read goes out
   * alongside the remaining chrome reads instead of after them.
   *
   * It is deliberately NOT the correctness gate — a repeatable can arrive from
   * a layout or a grafted reusable component, neither of which exists yet. The
   * gate is re-asked against the composed tree after grafting, which is the
   * exact input `expandRepeatables` reads.
   */
  /*
   * ISSUE THE HOST-SCOPED READS FIRST, THEN AWAIT THE NODES (AGL-1428).
   *
   * Every read in this bundle is keyed by `hostId` (and `layoutId`) alone —
   * none of them reads `screenNodes` — so starting them before the nodes are
   * in hand lets `composeScreenNodes`' version read overlap them rather than
   * run ahead of them. `Promise.all` is created BEFORE the `await` below on
   * purpose: that is the line that makes the two independent, and moving the
   * await above it silently gives the whole saving back.
   *
   * The repeat rows are the one read that genuinely depends on the nodes, so
   * they cannot join the bundle. It does not have to wait for the bundle either —
   * it is issued the moment the nodes resolve and awaited after, so it still
   * overlaps whatever is left of the chrome reads instead of costing the
   * extra serial round trip that dropping it from the batch would imply.
   */
  const chromeBundle = Promise.all([
    walkLayoutChain(),
    getComponents({ hostId }),
    // Host variable + function bindings (AGL-91/93): {{name}} and
    // {{fn:name(args)}} in string props resolve to values; unknown tokens
    // and failed runs stay literal. Whatever computes a variable's value
    // starts its reads here too.
    Promise.all([
      getVariables({ hostId }),
      getFunctions({ hostId }),
      prepareComputedVariables(hostId),
      getPluginInstalls({ hostId }),
    ]),
  ])
  const screenNodes = await options.screenNodes
  // Read keys (`repeatReadKeys`): a repeat's filter rides its key, so its
  // rows are filtered before the window rather than after it — with the
  // page's record already in the filter, as the expansion below sees it.
  const screenRepeatKeys = Aglyn.repeatReadKeys(
    Aglyn.substituteRepeatFilterRecordTokens(screenNodes, options.record),
  )
  const screenRepeatRowsPromise = screenRepeatKeys.length
    ? readRepeatRows({ hostId, keys: screenRepeatKeys })
    : undefined
  // Does the SCREEN itself place a form entity? Gated and re-asked exactly
  // like the repeat rows read beside it (AGL-1440): most pages carry no form, and
  // the ones that do usually say so on their own document, so the read goes
  // out here alongside the chrome reads instead of as a serial tail. It is not
  // the correctness gate — a placed form can arrive from a layout or a grafted
  // component — so the composed tree is asked again below.
  const screenFormsPromise = Aglyn.placesFormEntity(screenNodes)
    ? getForms({ hostId })
    : undefined
  // Issued HERE, beside the repeat rows read and before the chrome bundle is
  // awaited, so the collection read overlaps it instead of trailing it.
  const prefetchedSources = prefetchCollectionSources(
    hostId,
    screenNodes,
    options.collection,
  )
  const [layoutChain, componentsRes, bulk] = await chromeBundle
  const [rawVariables, functions, computeVariables, pluginInstalls] = bulk
  const screenRepeatRows = await screenRepeatRowsPromise
  // Settled by now: it is read off the same version document the layout
  // binding the walk above waited on came from.
  const layoutPropValues = await options.layoutPropValues
  const layoutStyleOverrides = await options.layoutStyleOverrides

  const composedNodes = Aglyn.composeLayoutChainWithProps(
    layoutChain as any,
    screenNodes as any,
    layoutPropValues,
    layoutStyleOverrides,
  )
  const graftedComponents = Aglyn.composeReusableComponentNodes(
    composedNodes as any,
    componentsRes.definitions as any,
  )
  /*
   * PLACED FORMS RESOLVE AGAINST THEIR ENTITY (`docs/specs/reusable-forms.md`).
   *
   * A form node bound to `hosts/{hostId}/forms/{formId}` renders that entity's
   * published design, so a form is edited once and every page placing it
   * follows. Without this the entity's tree was written on every publish and
   * read by nothing: the fields had to be redrawn per page, and the two copies
   * diverged the moment either was touched.
   *
   * The gate is the COMPONENT-grafted tree, not the screen's own nodes, for
   * the reason the repeatables gate below states: a form placed inside a
   * layout or a shared component does not exist in `screenNodes`, and a page
   * that renders one would silently keep its stale inline copy.
   *
   * The second graft re-runs the component expansion deliberately. Instances
   * already expanded are skipped by their own prefix, so the repeat costs a
   * scan, and passing BOTH placement kinds is what expands a reusable
   * component nested inside a form's design — which the first pass could not
   * have seen, because that subtree was not in the tree yet.
   */
  const forms =
    (await screenFormsPromise)?.forms ??
    (Aglyn.placesFormEntity(graftedComponents as any)
      ? (await getForms({ hostId })).forms
      : undefined)
  const grafted = forms
    ? Aglyn.composeReusableComponentNodes(
        graftedComponents as any,
        componentsRes.definitions as any,
        [Aglyn.placedFormPlacement(forms as any)],
      )
    : graftedComponents
  // Computed variables (AGL-129): the plugin that computes a variable's
  // value fills it in once per compose; a failure keeps its stored fallback.
  const variables = computeVariables({ variables: rawVariables, functions })
  // Repeatables (AGL-103) expand after grafting (so they work inside
  // reusable components) and before bindings (so {{name}} tokens inside
  // cloned items still resolve).
  //
  // Only the rows this tree repeats over are read (AGL-1440), and the tree
  // asked is the composed one — after grafting — because that is the map the
  // expansion reads: a repeatable living in a layout or a reusable component
  // is invisible in `screenNodes`, and reading only the screen's keys would
  // silently render an empty list where the author put rows. The
  // screen's own keys were issued beside the chrome reads above; a key only a
  // layout or a component adds is read here, for that key alone.
  //
  // The rows come from the plugin that keeps them, through the repeat-rows
  // contract; this composition names no collection. A declared source whose
  // reader is missing THROWS rather than answering "no rows", so a broken boot
  // keeps the last good render instead of emptying every list. A repeat its
  // rows answer nothing for renders zero copies, never its raw template
  // (AGL-3496).
  //
  // A record template's routed record (AGL-3475): its values reach each
  // repeat's filter before the rows are asked for and the expansion runs, and
  // every token the expansion left — the page's own `{{item.*}}`, never a
  // copy's — right after it.
  const filtered = Aglyn.substituteRepeatFilterRecordTokens(
    grafted as Record<string, any>,
    options.record,
  )
  const composedRepeatKeys = Aglyn.repeatReadKeys(filtered)
  const unreadRepeatKeys = composedRepeatKeys.filter(
    (key) => !screenRepeatKeys.includes(key),
  )
  const repeatRows = unreadRepeatKeys.length
    ? {
        ...screenRepeatRows,
        ...(await readRepeatRows({ hostId, keys: unreadRepeatKeys })),
      }
    : screenRepeatRows
  const repeated = Aglyn.substituteNodesRecordTokens(
    Aglyn.expandRepeatables(filtered, repeatRows),
    options.record,
  )
  // Collection entries blocks (AGL-551) expand alongside repeatables:
  // per-entry {{entry.*}} tokens substitute inside the clones here, while
  // page-level tokens wait for resolveNamedTokens below.
  const withEntries = await expandCollectionEntryBlocks(
    hostId,
    repeated,
    options.collection,
    prefetchedSources,
    options.timeZone,
  )
  // Entry Meta blocks (AGL-1385): fill in the routed entry's date/category/
  // tags. Needs no source fetch — the routed entry and its taxonomy are
  // already in hand — so it sits outside `expandCollectionEntryBlocks`, which
  // returns early when no block asks for a collection read. AFTER it, so the
  // per-entry clones it just produced already carry their own resolved values
  // and are skipped.
  const withEntryMeta = Aglyn.expandCollectionEntryMeta(
    withEntries as any,
    options.collection?.entry,
    options.collection?.categories,
    options.timeZone,
  )
  // Entry Author cards (AGL-2486): the same fill, one block over. Its values
  // come off the author RECORD the routed entry resolved to, which the
  // collection read has already attached, so this costs nothing either.
  const withEntryAuthor = Aglyn.expandCollectionEntryAuthor(
    withEntryMeta as any,
    options.collection?.entry,
  )
  // "The next event" anywhere on the page (AGL-4292): a header button, a
  // footer link or a heading naming `{{next.<collection>.<field>}}` reads that
  // collection's next upcoming entry, and the page is held only until it
  // ends. Loaded only for a tree that names one.
  const withNextEvent = Aglyn.nextEventTokenSlugs(withEntryAuthor).size
    ? await (
        await import('./collection-event-window')
      ).resolveNextEventTokensInNodes(
        hostId,
        withEntryAuthor as Record<string, any>,
        Date.now(),
        options.timeZone,
      )
    : withEntryAuthor
  const bound = Aglyn.resolveNodesBindings(
    withNextEvent as any,
    variables,
    functions,
  )
  // Host variables (AGL-1022): `{{host.*}}` resolves from the INSTALLING
  // site, late — at render, never at install — so a rebrand propagates to
  // every artifact that names the host instead of hard-coding it. Same
  // registry the email path uses, so a token means one thing in both.
  //
  // What the site's own values hide goes first (AGL-4119): a header's logo
  // where it has none, its name where it does. Hidden in the tree rather than
  // by style, so a visitor is sent neither the markup nor the image.
  const withHostTokens = Aglyn.resolveNodesHostTokens(
    Aglyn.pruneHostHiddenNodes(bound as any, options.host),
    options.host,
  )
  // Function-running elements run client-side: embed their definitions
  // (AGL-93), and beside each the site variables that function reads and no
  // others (AGL-3202). Which elements those are is declared by their plugins
  // (AGL-3393), never named here.
  const withFunctions = Aglyn.attachFunctionDefinitions(
    withHostTokens,
    functions,
    variables,
    await functionBindingsFor(withHostTokens, hostId, functions),
  )
  // Marketplace plugins (AGL-45): stamp each marketplacePlugin node with its
  // pinned install (version/sha256/capabilities) + kill-switch state.
  const nodes = Aglyn.attachPluginInstalls(withFunctions, pluginInstalls)
  // Entry-template tokens (AGL-105): {{entry.*}} from the rendered entry.
  const finalNodes = Aglyn.resolveNamedTokens(nodes as any, options.tokens)
  // The document's one `main` landmark (AGL-2486). LAST, so it reads the tree
  // the page actually ships — a slot grafted from a layout chain, an element
  // an author chose — rather than the screen as stored.
  const withLandmark = Aglyn.stampDocumentLandmark(finalNodes as any)
  // Each form the record target writes for, stamped with what that target
  // trusts at submit time (AGL-2773) — a signed binding, today. Read off THIS
  // tree, the one the page ships, so a form grafted from a layout, a component
  // or a form entity is stamped as it renders; and after every stage that
  // rewrites props, so nothing changes what the stamp covers. A declared
  // target that is missing THROWS here rather than shipping forms that
  // silently write nowhere.
  const withFormBindings = await stampFormRecordTargets(
    withLandmark as Record<string, unknown>,
    hostId,
  )
  const denormalized = Aglyn.canvas.processNodesToDenormalized(
    withFormBindings as any,
  )
  /*
   * WHAT EACH PLACED IMAGE AND FILM IS NOW (AGL-2807, AGL-2833).
   *
   * An image's pixel pair and a film's length, shape and poster come from the
   * asset's DAM document as it is now, not as it was when it was picked. LAST,
   * on the tree the page ships, because an asset can arrive from any stage
   * above: a layout, a component, a form, a repeated row, a collection entry,
   * a binding.
   *
   * ONE read for all of them, issued once the tree is final rather than beside
   * the chrome reads. A read issued there could only cover the screen's own
   * placements, and nearly every layout places an image the screen does not
   * (a logo, a footer mark), so it would buy a second read on almost every
   * page. The late read costs its own round trip after the chrome reads, paid
   * each time a page is composed, which for a published page is its ISR
   * regeneration. A tree with no library asset, on a page whose social card
   * names none, issues none.
   *
   * THE SOCIAL CARD'S ASSETS JOIN THE SAME READ (AGL-2850), ahead of the
   * placements. A placement the cap leaves out keeps its pick-time pair, which
   * for an image is a reservation the decoded picture corrects. Nothing
   * corrects a card's pair, because a crawler lays the card out from it before
   * fetching the image, and a card names at most three documents.
   */
  const socialImages = options.socialImages
  const cardRefs = socialImages ? socialImageRefs(socialImages.images) : []
  const refs = mediaAssetRefs(denormalized)
  if (!refs.length && !cardRefs.length) return denormalized
  const facts = await getMediaAssetFacts({
    hostId,
    refs: [...cardRefs, ...refs],
  })
  if (socialImages) {
    const cardFacts = socialImageAssetFacts(socialImages.images, facts)
    if (cardFacts) socialImages.onFacts(cardFacts)
  }
  return applyMediaAssetFacts(denormalized, facts)
}

/**
 * What the caller knows about the page it is composing, for the page review
 * to NAME it when it holds or flags it (AGL-3374). Never read to decide
 * whether the page serves.
 */
export interface ComposePageContext {
  /**
   * A template composed against a routed listing or entry: the route pattern
   * it serves (`/videos`, `/videos/:slug`), the collection it renders, the
   * address being shown, and what a visitor gets when it has no clean
   * version (`built-in-design` for a content collection, whose routes fall
   * back to it; `not-found` for a store template, which has none).
   */
  template?: {
    role: 'list' | 'entry'
    route: string
    collectionName?: string | null
    entryPath?: string | null
    fallback?: 'built-in-design' | 'not-found'
  } | null
  /** An experiment variant's version of the page. */
  variant?: { experimentId: string; variantId: string; name?: string | null } | null
}

/**
 * The page's own nodes and those of every layout and reusable component
 * composed into it, for the page review to say WHICH one carries flagged
 * content (AGL-3374). Read only when a review row is filed: the layout
 * versions and the component definitions are the cached reads the compose
 * already made.
 */
async function composedPageParts(options: {
  hostId: string
  screenId: string
  screenNodes: Record<string, any>
  layoutId: string | null | undefined
}): Promise<HostedPagePart[]> {
  const parts: HostedPagePart[] = [
    { type: 'screen', id: options.screenId, nodes: options.screenNodes },
  ]
  const seen = new Set<string>()
  let layoutId = options.layoutId ? String(options.layoutId) : undefined
  while (layoutId && !seen.has(layoutId) && seen.size < Aglyn.MAX_LAYOUT_CHAIN_DEPTH) {
    seen.add(layoutId)
    const layoutRes = await getPublishedLayoutVersion({ hostId: options.hostId, layoutId })
    const layout = layoutRes?.layout as { displayName?: unknown; layoutId?: unknown } | undefined
    parts.push({
      type: 'layout',
      id: layoutId,
      name: typeof layout?.displayName === 'string' ? layout.displayName : null,
      nodes: layoutRes?.version?.nodes ?? {},
    })
    layoutId = layout?.layoutId ? String(layout.layoutId) : undefined
  }
  // Only the components this page actually renders, followed through
  // components that nest others, so an unused one is never blamed.
  const { definitions } = await getComponents({ hostId: options.hostId })
  const used = new Set<string>()
  let frontier = parts.map((part) => part.nodes as Record<string, any>)
  while (frontier.length) {
    const next: Record<string, any>[] = []
    for (const [id, definition] of Object.entries(definitions)) {
      if (used.has(id)) continue
      if (frontier.some((nodes) => Aglyn.nodesReferenceComponent(nodes, id))) {
        used.add(id)
        next.push(definition.nodes as Record<string, any>)
        parts.push({ type: 'component', id, nodes: definition.nodes })
      }
    }
    frontier = next
  }
  return parts
}

/**
 * Full published-render composition for one screen (extracted for AGL-87 so
 * the SSG path and the password-unlock API build identical trees): applies
 * a due publish schedule, loads the version, composes the shared layout
 * chrome, grafts reusable components, and denormalizes.
 */
export async function composeScreenNodes(options: {
  hostId: string
  screenId: string
  screen: Aglyn.AglynScreen
  /** Entry-template tokens (AGL-105) substituted before denormalize. */
  tokens?: Record<string, string>
  /** The one record a record template renders (AGL-3475). */
  record?: Aglyn.PageRecordScope | null
  /** Routed content collection (AGL-551) for Collection entries blocks. */
  collection?: ComposeCollectionContext
  /**
   * Compose a specific version instead of the published one (AGL-253):
   * experiment variants point at versions; schedules don't apply.
   */
  versionId?: string
  /** The host document, for `host.*` tokens (AGL-1022). */
  host?: Aglyn.HostTokenSource | null
  /**
   * The zone this site's dates read in (AGL-3237) — `resolveSiteTimeZone` of
   * the org and the host, resolved ONCE by the caller that holds both.
   *
   * A string rather than the two documents, because the value has to be
   * identical on the server render and the client re-render, and the surest
   * way to guarantee that is for only one place to decide it. Absent is UTC,
   * which is what every site rendered before this existed.
   */
  timeZone?: string
  /** The social card the head shares this page as (AGL-2850). */
  socialImages?: ComposeSocialImages
  /**
   * Internal: `false` when this compose IS the fallback to a held page's
   * last clean version, so a fallback that holds too serves nothing rather
   * than falling back again.
   */
  pageReviewFallback?: boolean
  /** What this page is, for naming it if the page review holds it (AGL-3374). */
  page?: ComposePageContext
}): Promise<Record<string, any> | null> {
  const { hostId, screenId, screen } = options

  const effectiveVersionId = options.versionId
    ? null
    : await applyDuePublishSchedule({
        hostId,
        collectionName: 'screens',
        docId: screenId,
        parent: screen,
      })
  const versionId = (options.versionId ??
    effectiveVersionId ??
    screen.versionId) as string

  /*
   * OVERLAP THE VERSION READ WITH THE CHROME BUNDLE (AGL-1428).
   *
   * `composeNodesWithChrome`'s reads are keyed by `hostId`/`layoutId`, both
   * of which are in hand here, so the version read no longer has to finish
   * before they start. Handing the promise over instead of the resolved
   * value is the whole change: it is `composeNodesWithChrome` that decides
   * when it actually needs the nodes.
   *
   * The `versionId`-less screen still exits BEFORE anything is issued, so a
   * screen that has never been published costs no reads. What remains is the
   * narrow case of a `versionId` that points at a missing or unreadable
   * version document — a data-integrity fault rather than a routing outcome
   * — and that one now pays for a chrome bundle it discards. That is the
   * deliberate trade: one wasted bundle on a broken screen, against the
   * version read hiding under the chrome reads on every render that works.
   */
  if (!versionId) return null

  const versionPromise = getScreenVersion({ hostId, screenId, versionId })

  /*
   * NEITHER DERIVED PROMISE MAY REJECT ON ITS OWN.
   *
   * `composed` is discarded on every failure path below, and a rejected
   * promise nobody awaited is an unhandled rejection — which in Node takes
   * the whole render process down instead of letting this 404. So the nodes
   * handed to the compose absorb the failure (an empty tree it will never be
   * asked for), and `composed` gets a rejection handler attached the moment
   * it exists rather than at the point we decide to drop it. The real error
   * still propagates, from the `await versionPromise` below, exactly where it
   * did when this function awaited the version directly.
   */
  const composed = composeNodesWithChrome({
    ...(options.timeZone ? { timeZone: options.timeZone } : {}),
    hostId,
    // Version-first (key-present wins, null = explicitly no layout), screen
    // fallback — resolved as a promise so only the layout-chain walk waits on
    // the version read; the rest of the chrome bundle keeps the AGL-1428
    // overlap. A failed version read falls back to the screen binding; the
    // whole compose is discarded on that path anyway.
    layoutId: versionPromise.then(
      (res) =>
        res.version && 'layoutId' in res.version
          ? ((res.version as Aglyn.AglynScreenVersion).layoutId as
              | string
              | null)
          : (screen.layoutId as string | undefined),
      () => screen.layoutId as string | undefined,
    ),
    // The screen's values for its layouts' properties (AGL-2893), beside the
    // binding on the same document; a failed read renders the defaults.
    layoutPropValues: versionPromise.then(
      (res) =>
        (res.version as Aglyn.AglynScreenVersion | undefined)?.layoutPropValues,
      () => undefined,
    ),
    // …and its per-page restyling of their elements (AGL-3286), from the same
    // document; a failed read renders the layouts' own styling.
    layoutStyleOverrides: versionPromise.then(
      (res) =>
        (res.version as Aglyn.AglynScreenVersion | undefined)
          ?.layoutStyleOverrides,
      () => undefined,
    ),
    screenNodes: versionPromise.then(
      (res) => (res.version?.nodes ?? {}) as any,
      () => ({}) as any,
    ),
    tokens: options.tokens,
    ...(options.record ? { record: options.record } : {}),
    collection: options.collection,
    host: options.host,
    socialImages: options.socialImages,
  })
  void composed.catch(() => undefined)

  const versionRes = await versionPromise
  if (versionRes.error || !versionRes.version) return null

  /*
   * THE PAGE PHISHING REVIEW (AGL-3356).
   *
   * Every way a page goes live — a toolbar publish, a versions-panel
   * publish, a scheduled publish, a component or form promoted under it, an
   * experiment variant, an edit to the live version in place — meets here,
   * with the page exactly as a visitor will receive it. So this is where a
   * page that links to a brand's lookalike, asks for a password or a card
   * in a field of its own, or (for a new workspace) dresses a brand's
   * sign-in or sends its call to action off the site beside a document or
   * account lure is held rather than served. See `hosted-page-review.ts`.
   *
   * A held version serves the last version this page served clean, screened
   * again, or nothing — and so does a flagged page whose review could not
   * finish, which is held rather than served.
   */
  const nodes = await composed
  const version = versionRes.version as Aglyn.AglynScreenVersion
  const review = await reviewHostedPage({
    hostId,
    screenId,
    versionId,
    nodes,
    // Named by what it is, not only its id (AGL-3374).
    page: {
      screen: {
        displayName: (screen as { displayName?: unknown }).displayName,
        name: (screen as { name?: unknown }).name,
        kind: (screen as { kind?: unknown }).kind,
      },
      template: options.page?.template ?? null,
      variant: options.page?.variant ?? null,
      parts: () =>
        composedPageParts({
          hostId,
          screenId,
          screenNodes: (version?.nodes ?? {}) as Record<string, any>,
          layoutId:
            version && 'layoutId' in version
              ? (version.layoutId as string | null)
              : (screen.layoutId as string | undefined),
        }),
    },
  })
  if (review.outcome === 'serve') {
    // Only the PUBLISHED version is the page's last clean one; a variant or
    // a pinned version is not what the page serves.
    if (nodes && !options.versionId) {
      await recordServedPageVersion(hostId, screenId, versionId)
    }
    return nodes
  }
  if (options.pageReviewFallback === false) return null
  const previous = await servedPageVersion(hostId, screenId)
  if (!previous || previous === versionId) return null
  return composeScreenNodes({
    ...options,
    versionId: previous,
    pageReviewFallback: false,
  })
}

export default composeScreenNodes
