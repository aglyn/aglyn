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

import * as Aglyn from '@aglyn/aglyn'
import { mdiMagnify, mdiViewGridOutline } from '@aglyn/shared-data-mdi'
import {
  ListQueryNotices,
  listQueryRefusals,
} from '@aglyn/shared-ui-jsx/components/list-query-notices.component'
import type { ListFilterClause } from '@aglyn/shared-ui-jsx/const/list-grid-filter'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardActionArea from '@mui/material/CardActionArea'
import CardContent from '@mui/material/CardContent'
import CardMedia from '@mui/material/CardMedia'
import Chip from '@mui/material/Chip'
import InputAdornment from '@mui/material/InputAdornment'
import MenuItem from '@mui/material/MenuItem'
import Skeleton from '@mui/material/Skeleton'
import Slider from '@mui/material/Slider'
import SvgIcon from '@mui/material/SvgIcon'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { forwardRef, useCallback, useEffect, useRef, useState } from 'react'
import { BUNDLE_ID } from '../constants/bundle-common'
import {
  STOREFRONT_CATALOG_DECLARATION,
  STOREFRONT_CATALOG_HEADERS,
  STOREFRONT_CATALOG_OPTIONS,
} from '../constants/storefront-catalog-query'
import { generatePresetId } from '../utils/generate-preset-id'
import { addToCart } from '../utils/add-to-cart'
import { useShopperCurrency, type ShopperCurrency } from './shopper-currency'
import { ProductImagePlaceholder } from './product-image-placeholder'
import {
  PRODUCT_PHOTO_FIT_ATTRIBUTE,
  productPhotoFit,
  productPhotoFitSx,
  type ProductPhotoFit,
} from './product-photo-fit'
import { PRODUCT_NAME_SX } from './product-name-lines'
import { gridImageSizes, storeImageSizing } from './store-image-sizing'

// Component ids are persisted in screen documents; never rename.
export const ID: Aglyn.ComponentId = 'product-grid'

export interface ProductGridProps {
  /** Filter source; 'all' lists the whole active catalog. */
  source?: 'all' | 'collection' | 'category' | 'tag'
  /** Collection id when source = collection (rename-safe, AGL-343). */
  collectionId?: string
  /** Legacy collection slug; used only when no collectionId is set.
   * Blank follows the /collections/{slug} URL (AGL-298). */
  collectionSlug?: string
  /** Faceted controls above the grid: tags, availability, sort. */
  showFilters?: boolean
  /** Debounced visitor search box above the grid (server-side, AGL-561). */
  showSearch?: boolean
  /** Category filter chips from the host's categories (AGL-561). */
  showCategories?: boolean
  /** Sort select: newest, name, price low→high / high→low (AGL-561). */
  showSort?: boolean
  /** Physical / digital / services filter chips (AGL-561). */
  showTypeFilter?: boolean
  /** Price range slider bounded by the catalog's prices (AGL-564). */
  showPriceFilter?: boolean
  /** Products per page; shows a Load more button while more remain. */
  pageSize?: number
  /** Category id when source = category (rename-safe, AGL-343). */
  categoryId?: string
  /** Legacy category slug; used only when no categoryId is set. */
  categorySlug?: string
  /** Tag when source = tag. */
  tag?: string
  sort?: 'name' | 'price-asc' | 'price-desc' | 'newest'
  /** Grid columns on desktop (1-6); mobile always stacks to 2/1. */
  columns?: number
  maxItems?: number
  /** Empty-state copy when nothing matches. */
  emptyText?: string
  /**
   * The empty state's headline (AGL-3676). Set, a catalog with nothing in it
   * yet opens as a full panel — the headline, `emptyText` and one action —
   * the way a designer store template opens before its first products; the
   * sort and filter controls wait for products to sort.
   */
  emptyTitle?: string
  /** The empty panel's one action: its label… */
  emptyActionLabel?: string
  /** …and where it goes, a path on the site ("/contact"). */
  emptyActionHref?: string
  /**
   * How each product is drawn (AGL-3676): `outlined`, the default, a card
   * with a short photo strip; `photo`, the photo first and tall, with the
   * name and price under it and no card around it — the way a storefront
   * leads with what it sells.
   */
  cardStyle?: 'outlined' | 'photo'
  /**
   * How each card draws its photo: `cover`, the default, fills the frame and
   * crops what does not fit; `contain` shows the whole photo inside the same
   * frame. Blank or unknown is `cover`.
   */
  photoFit?: ProductPhotoFit
  /**
   * A compact button under each card: "Add to cart" for a product that sells
   * as one priced variant in stock, "Choose options" (to its page) for one
   * with several variants, and nothing for a product with no price yet or
   * sold out. Off by default.
   */
  quickAdd?: boolean
}

interface CatalogItem {
  id: string
  name: string
  slug: string
  priceUsd: number
  maxPriceUsd: number
  compareAtPriceUsd?: number
  /** The cheapest variant's own prices per currency (AGL-4248). */
  fixedPrices?: Record<string, number>
  imageUrl?: string
  /** The photo's library version and width (`PublicCatalogItem`). */
  imageVersion?: string
  imageWidth?: number
  soldOut: boolean
  tags?: string[]
  /** Listed before it has a price (AGL-3676): no price to print yet. */
  priceComingSoon?: boolean
  /** How many variants it sells as (absent from an older payload). */
  variantCount?: number
  /** The one variant a quick add puts in the cart. */
  defaultVariantId?: string
  /** Its page asks a required add-on first (AGL-4100). */
  requiresChoices?: boolean
  /** Sold only by subscription (AGL-4280): subscribed to from its page, never carted. */
  subscriptionOnly?: boolean
}

/**
 * What a card's quick add offers for one product. A product whose page asks
 * a required add-on (AGL-4100) sends the shopper there to choose it, even
 * with one variant: the cart refuses the line without the choice. A product
 * sold only by subscription (AGL-4280) sends the shopper to its page to
 * subscribe: the cart bills once and refuses it.
 */
export function quickAddAction(
  item: Pick<
    CatalogItem,
    'priceComingSoon' | 'soldOut' | 'variantCount' | 'defaultVariantId' | 'requiresChoices' | 'subscriptionOnly'
  >,
): 'add' | 'options' | 'subscribe' | null {
  if (item.priceComingSoon || item.soldOut) return null
  if (item.subscriptionOnly) return 'subscribe'
  if (item.requiresChoices) return 'options'
  if (item.defaultVariantId) return 'add'
  if ((item.variantCount ?? 0) > 1) return 'options'
  return null
}

/**
 * The chip and tag a browsing grid opens on, from the page's address:
 * `?category=<slug>` and `?tag=<tag>`. Read after hydration only — the
 * server renders the unfiltered first page and has no address to read.
 */
export function browseParamsFromSearch(search: string): { categorySlug: string; tag: string } {
  const params = new URLSearchParams(search)
  return {
    categorySlug: (params.get('category') ?? '').trim(),
    tag: (params.get('tag') ?? '').trim(),
  }
}

/** What a card says where a product listed before it has a price would show one (AGL-3676). */
const PRICE_COMING_SOON_LABEL = 'Price coming soon'

interface CatalogCategory {
  id: string
  name: string
  slug: string
}

/** Price facet from the catalog handler, in cents (AGL-564). */
interface CatalogPriceBounds {
  minCents: number
  maxCents: number
}

/**
 * A control the catalog query could not apply, and why (AGL-3321): the
 * plan's refusal as the handler returns it, named here by
 * `listQueryRefusals` in the words of this grid's controls.
 */
interface CatalogRefusal {
  clause: ListFilterClause | 'search'
  reason: string
}

/**
 * This grid's first page, resolved server-side by the commerce site-page
 * enricher (AGL-659). Same shape the catalog endpoint returns, because both
 * go through `queryPublicCatalog`.
 */
interface CatalogSeed {
  items?: CatalogItem[]
  categories?: CatalogCategory[]
  priceBounds?: CatalogPriceBounds
  nextCursor?: string
  refused?: CatalogRefusal[]
  notices?: string[]
}

const SAMPLE_ITEMS: CatalogItem[] = [
  { id: 's1', name: 'Sample product', slug: '#', priceUsd: 29, maxPriceUsd: 29, soldOut: false },
  { id: 's2', name: 'Another product', slug: '#', priceUsd: 49, maxPriceUsd: 59, compareAtPriceUsd: 79, soldOut: false },
  { id: 's3', name: 'Third product', slug: '#', priceUsd: 12, maxPriceUsd: 12, soldOut: true },
]

/** Inert chips shown on the besigner canvas when categories are on. */
const SAMPLE_CATEGORIES: CatalogCategory[] = [
  { id: 'sc1', name: 'Apparel', slug: 'apparel' },
  { id: 'sc2', name: 'Accessories', slug: 'accessories' },
]

/** Inert slider bounds on the canvas, matching the sample cards. */
const SAMPLE_PRICE_BOUNDS: CatalogPriceBounds = {
  minCents: 1200,
  maxCents: 4900,
}

const TYPE_OPTIONS = [
  { value: 'physical', label: 'Physical' },
  { value: 'digital', label: 'Digital' },
  { value: 'service', label: 'Services' },
] as const

const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest' },
  { value: 'name', label: 'Name' },
  { value: 'price-asc', label: 'Price: low to high' },
  { value: 'price-desc', label: 'Price: high to low' },
] as const

function collectionSlugFromLocation(): string {
  if (typeof window === 'undefined') return ''
  const match = window.location.pathname.match(/\/collections\/([^/?#]+)/)
  return match ? decodeURIComponent(match[1]) : ''
}

/**
 * A catalog price as the product page prints it (`$3.50`, never `$3.5`), in
 * the shopper's currency (AGL-4248): the card's fixed price there when the
 * merchant set one.
 */
function priceLabel(item: CatalogItem, shopper: ShopperCurrency): string {
  if (item.priceComingSoon) return PRICE_COMING_SOON_LABEL
  const price = shopper.formatVariant({ priceUsd: item.priceUsd, fixedPrices: item.fixedPrices })
  return item.priceUsd === item.maxPriceUsd ? price : `From ${price}`
}

/**
 * Product grid / PLP block (AGL-291): active catalog items from the
 * public listing API, filterable by collection/category/tag, designable
 * in besigner with sample cards (no SiteContext = inert canvas, same
 * convention as the mui Product block). Cards navigate to
 * `/products/{slug}` (PDP routes, AGL-292). Catalog UX (AGL-561):
 * optional debounced search, category chips, type chips, a sort
 * select, and Load more paging — all resolved server-side by the
 * catalog handler so large catalogs stay cheap.
 *
 * Nothing is narrowed here (AGL-3321): every control is a parameter of the
 * catalog query, and the rows shown are the rows it returned. A control the
 * query could not combine with another comes back in `refused` and is said
 * above the grid, rather than applied to the cards that happen to be loaded.
 */
const ProductGrid = forwardRef<HTMLDivElement, ProductGridProps>(
  (props, ref) => {
    const {
      source,
      collectionId,
      collectionSlug: collectionSlugProp,
      categoryId,
      categorySlug,
      tag,
      sort: sortProp,
      columns,
      maxItems,
      emptyText,
      emptyTitle,
      emptyActionLabel,
      emptyActionHref,
      showFilters,
      showSearch,
      showCategories,
      showSort,
      showTypeFilter,
      showPriceFilter,
      pageSize,
      cardStyle,
      photoFit,
      quickAdd,
      ...rest
    } = props
    const photoCards = cardStyle === 'photo'
    const photoFitSx = productPhotoFitSx(productPhotoFit(photoFit))
    // Node styles ride the renderer-merged sx; recompose (stack.ts pattern).
    const nodeSx = Array.isArray(props['sx']) ? props['sx'] : [props['sx']]
    const site = Aglyn.useSite()
    const siteFetch = Aglyn.useSiteFetch()
    const { hostId } = site
    const shopper = useShopperCurrency()
    // The price filter stays in the store currency (the catalog filters on
    // stored prices), and says so where the store sells in more than one.
    const sliderMoney = (value: number) =>
      shopper.currencies.length > 1 ? `${shopper.base} ${value}` : `$${value}`
    // Quick add (AGL-3676 follow-up): which card is adding, which just did.
    const [quickAdding, setQuickAdding] = useState('')
    const [quickAdded, setQuickAdded] = useState('')
    // Server-rendered first page (AGL-659). The site-page enricher ran this
    // grid's own query on the server and keyed the result by node id — two
    // grids on a page have different queries, so an unkeyed seed would put
    // the wrong products in one of them. Absent in the besigner and preview,
    // where there is no pageData at all and the effect below still fetches.
    const nodeId = Aglyn.useNodeId()
    const seed = (
      site.pageData as
        | { commerce?: { grids?: Record<string, CatalogSeed> } }
        | undefined
    )?.commerce?.grids?.[nodeId]

    const [items, setItems] = useState<CatalogItem[] | null>(
      seed?.items ?? null,
    )
    const [sort, setSort] = useState(sortProp)
    // The In stock chip, asked of the catalog (`inStock=1`), never matched
    // over the cards on screen (AGL-3321).
    const [inStockOnly, setInStockOnly] = useState(false)
    const [activeTag, setActiveTag] = useState('')
    // Catalog UX state (AGL-561): the search box debounces into
    // `query`; a chip pick overrides any pinned category ('*' = All);
    // paging appends via the handler's `nextCursor` (AGL-3321).
    const [searchInput, setSearchInput] = useState('')
    const [query, setQuery] = useState('')
    const [activeCategoryId, setActiveCategoryId] = useState('')
    const [activeType, setActiveType] = useState('')
    const [categories, setCategories] = useState<CatalogCategory[]>(
      seed?.categories ?? [],
    )
    // Price filter (AGL-564): the slider drags into `priceInput` (whole
    // dollars) and debounces into `priceFilter`, which drives the query;
    // null = untouched (no price params sent). Bounds come from the
    // handler's price facets.
    const [priceBounds, setPriceBounds] = useState<CatalogPriceBounds | null>(
      seed?.priceBounds ?? null,
    )
    const [priceInput, setPriceInput] = useState<number[] | null>(null)
    const [priceFilter, setPriceFilter] = useState<number[] | null>(null)
    const [nextCursor, setNextCursor] = useState<string | null>(
      seed?.nextCursor ?? null,
    )
    // What the query could not apply, said above the grid (AGL-3321).
    const [refused, setRefused] = useState<CatalogRefusal[]>(seed?.refused ?? [])
    const [notices, setNotices] = useState<string[]>(seed?.notices ?? [])
    const [loadingMore, setLoadingMore] = useState(false)
    const fetchSeq = useRef(0)
    const collectionSlug =
      source === 'collection'
        ? collectionSlugProp || collectionSlugFromLocation()
        : collectionSlugProp
    const pageLimit =
      pageSize && Number(pageSize) > 0 ? Math.floor(Number(pageSize)) : 0
    const pinnedCategoryId = source === 'category' ? categoryId ?? '' : ''

    // A browsing grid opens on the address's `?category=` / `?tag=`: a shop
    // page linked as /shop?category=candles shows that chip picked. Read in
    // an effect, so the server and the first client render agree.
    const [urlCategorySlug, setUrlCategorySlug] = useState('')
    useEffect(() => {
      if (!hostId || typeof window === 'undefined') return
      const asked = browseParamsFromSearch(window.location.search)
      if (showCategories && asked.categorySlug) setUrlCategorySlug(asked.categorySlug)
      if (showFilters && asked.tag) setActiveTag(asked.tag)
      // Once, on arrival: later chip picks are the visitor's.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hostId])
    useEffect(() => {
      if (!urlCategorySlug || !categories.length) return
      const match = categories.find((category) => category.slug === urlCategorySlug)
      if (match) setActiveCategoryId(match.id)
      setUrlCategorySlug('')
    }, [urlCategorySlug, categories])

    // Debounce keystrokes so large catalogs aren't fetched per letter.
    useEffect(() => {
      const timer = setTimeout(() => setQuery(searchInput.trim()), 300)
      return () => clearTimeout(timer)
    }, [searchInput])

    // Debounce slider drags the same way (AGL-564): one fetch per
    // settled range, not one per pixel of thumb movement.
    useEffect(() => {
      const timer = setTimeout(() => setPriceFilter(priceInput), 300)
      return () => clearTimeout(timer)
    }, [priceInput])

    const loadPage = useCallback(
      async (after?: string): Promise<void> => {
        if (!hostId) return
        const seq = ++fetchSeq.current
        const params = new URLSearchParams({ hostId })
        // Ids first (rename-safe, AGL-343); slugs remain as the legacy path.
        if (source === 'collection') {
          if (collectionId) params.set('collectionId', collectionId)
          else if (collectionSlug) params.set('collection', collectionSlug)
        }
        const effectiveCategoryId =
          activeCategoryId === '*' ? '' : activeCategoryId || pinnedCategoryId
        if (effectiveCategoryId) {
          params.set('categoryId', effectiveCategoryId)
        } else if (!activeCategoryId && source === 'category' && categorySlug) {
          params.set('category', categorySlug)
        }
        // A tag chip overrides a pinned tag, as a category chip does.
        const effectiveTag = activeTag || (source === 'tag' ? tag ?? '' : '')
        if (effectiveTag) params.set('tag', effectiveTag)
        if (query) params.set('q', query)
        if (activeType) params.set('type', activeType)
        if (inStockOnly) params.set('inStock', '1')
        // Slider dollars → API cents (AGL-564).
        if (priceFilter) {
          params.set('minPriceCents', String(priceFilter[0] * 100))
          params.set('maxPriceCents', String(priceFilter[1] * 100))
        }
        if (sort) params.set('sort', sort)
        const limit = pageLimit || maxItems
        if (limit) params.set('limit', String(limit))
        if (after) params.set('after', after)
        if ((showCategories || showPriceFilter) && !after) {
          params.set('facets', '1')
        }
        try {
          const response = await fetch(
            `/api/commerce/catalog?${params.toString()}`,
          )
          const payload = await response.json()
          if (seq !== fetchSeq.current) return
          const pageItems: CatalogItem[] = payload?.items ?? []
          setItems((prev) =>
            after && prev ? [...prev, ...pageItems] : pageItems,
          )
          setNextCursor(
            typeof payload?.nextCursor === 'string' ? payload.nextCursor : null,
          )
          if (!after) {
            setRefused(Array.isArray(payload?.refused) ? payload.refused : [])
            setNotices(Array.isArray(payload?.notices) ? payload.notices : [])
          }
          if (Array.isArray(payload?.categories)) {
            setCategories(payload.categories)
          }
          const bounds = payload?.priceBounds
          if (
            typeof bounds?.minCents === 'number' &&
            typeof bounds?.maxCents === 'number'
          ) {
            setPriceBounds(bounds)
          }
        } catch {
          if (seq !== fetchSeq.current) return
          if (!after) setItems([])
          setNextCursor(null)
        }
      },
      [
        hostId,
        source,
        collectionId,
        collectionSlug,
        categorySlug,
        tag,
        sort,
        maxItems,
        query,
        activeCategoryId,
        activeTag,
        activeType,
        inStockOnly,
        priceFilter,
        pageLimit,
        pinnedCategoryId,
        showCategories,
        showPriceFilter,
      ],
    )

    // A seeded grid already holds exactly what `loadPage(0)` would return,
    // so the first pass skips the fetch (AGL-659) — every later run, after
    // a filter or sort change, goes to the API as before.
    const seededRef = useRef(Boolean(seed))
    useEffect(() => {
      if (!hostId) return
      if (seededRef.current) {
        seededRef.current = false
        return
      }
      void loadPage()
      // Invalidate any in-flight request on dep change or unmount.
      return () => {
        fetchSeq.current++
      }
    }, [hostId, loadPage])

    const desktopColumns = Math.min(6, Math.max(1, columns ?? 3))
    const gridSx = {
      display: 'grid',
      gap: 2,
      gridTemplateColumns: {
        // Photo cards pair up on a phone, as a shop's catalog does; an
        // outlined card with its photo strip takes the row.
        xs: photoCards ? 'repeat(2, minmax(0, 1fr))' : 'repeat(1, minmax(0, 1fr))',
        sm: 'repeat(2, minmax(0, 1fr))',
        md: `repeat(${desktopColumns}, minmax(0, 1fr))`,
      },
    }
    // The rows the query returned, as returned (AGL-3321).
    const visible = hostId ? items : SAMPLE_ITEMS
    // Tag chips: the tags on the cards showing, as CHOICES — picking one asks
    // the catalog for that tag, never narrows these cards. The picked one
    // stays offered whatever the page it brought back carries.
    const facetTags = showFilters
      ? [
          ...new Set([
            ...(activeTag ? [activeTag] : []),
            ...(items ?? []).flatMap((item) => item.tags ?? []),
          ]),
        ].slice(0, 12)
      : []

    if (hostId && items === null) {
      return (
        // MERGE, never replace (AGL-1450). The skeleton branch replaced the
        // node's sx outright, so an authored grid flashed unstyled for as
        // long as the first fetch took and then snapped into place.
        <Box ref={ref} {...rest} sx={[gridSx, ...nodeSx]}>
          {Array.from({ length: desktopColumns }, (_item, index) => (
            <Card key={index} variant="outlined">
              <Skeleton variant="rectangular" height={160} />
              <CardContent>
                <Skeleton width="70%" />
                <Skeleton width="30%" />
              </CardContent>
            </Card>
          ))}
        </Box>
      )
    }

    // Catalog controls (AGL-561): search on top, category/type chips
    // under it with the sort select right-aligned — the layout every
    // mainstream commerce PLP uses. Server-side; sample data inert.
    const chipCategories = categories.length
      ? categories
      : !hostId && showCategories
        ? SAMPLE_CATEGORIES
        : []
    const selectedCategoryId =
      activeCategoryId === '*' ? '' : activeCategoryId || pinnedCategoryId
    const hasCatalogControls = Boolean(
      showSearch || showCategories || showSort || showTypeFilter ||
        showPriceFilter,
    )
    // Price slider bounds (AGL-564), widened to whole dollars so both
    // ends stay reachable; sample bounds keep the canvas designable.
    const sliderBounds = hostId ? priceBounds : SAMPLE_PRICE_BOUNDS
    const sliderMin = sliderBounds ? Math.floor(sliderBounds.minCents / 100) : 0
    const sliderMax = sliderBounds ? Math.ceil(sliderBounds.maxCents / 100) : 0
    const showSlider = Boolean(showPriceFilter && sliderMin < sliderMax)
    const controls = hasCatalogControls ? (
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, mb: 2 }}>
        {showSearch ? (
          <TextField
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search products…"
            size="small"
            fullWidth
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SvgIcon fontSize="small" color="disabled">
                      <path d={mdiMagnify.path} />
                    </SvgIcon>
                  </InputAdornment>
                ),
              },
              htmlInput: { 'aria-label': 'Search products', type: 'search' },
            }}
          />
        ) : null}
        {showCategories || showTypeFilter || showSort ? (
          <Box
            sx={{
              display: 'flex',
              gap: 1,
              flexWrap: 'wrap',
              alignItems: 'center',
            }}
          >
            {showCategories && chipCategories.length ? (
              <>
                <Chip
                  label="All"
                  size="small"
                  variant={selectedCategoryId ? 'outlined' : 'filled'}
                  color={selectedCategoryId ? 'default' : 'primary'}
                  onClick={() => {
                    // One array clause per query (AGL-3321): a chip asked
                    // for while searching would be refused, so picking one
                    // clears the search — and a tag chip — rather than
                    // leaving a chip that does nothing.
                    setSearchInput('')
                    setQuery('')
                    setActiveTag('')
                    setActiveCategoryId('*')
                  }}
                />
                {chipCategories.map((category) => (
                  <Chip
                    key={category.id}
                    label={category.name}
                    size="small"
                    variant={
                      selectedCategoryId === category.id ? 'filled' : 'outlined'
                    }
                    color={
                      selectedCategoryId === category.id
                        ? 'secondary'
                        : 'default'
                    }
                    onClick={() => {
                      setSearchInput('')
                      setQuery('')
                      setActiveTag('')
                      setActiveCategoryId((prev) =>
                        (prev || pinnedCategoryId) === category.id
                          ? '*'
                          : category.id,
                      )
                    }}
                  />
                ))}
              </>
            ) : null}
            {showTypeFilter
              ? TYPE_OPTIONS.map((option) => (
                  <Chip
                    key={option.value}
                    label={option.label}
                    size="small"
                    variant={activeType === option.value ? 'filled' : 'outlined'}
                    color={
                      activeType === option.value ? 'secondary' : 'default'
                    }
                    onClick={() =>
                      setActiveType((prev) =>
                        prev === option.value ? '' : option.value,
                      )
                    }
                  />
                ))
              : null}
            {showSort ? (
              <>
                <Box sx={{ flex: 1 }} />
                <TextField
                  select
                  size="small"
                  value={
                    SORT_OPTIONS.some((option) => option.value === sort)
                      ? sort
                      : 'name'
                  }
                  onChange={(event) =>
                    setSort(event.target.value as ProductGridProps['sort'])
                  }
                  sx={{ minWidth: 180 }}
                  slotProps={{
                    htmlInput: { 'aria-label': 'Sort products' },
                  }}
                >
                  {SORT_OPTIONS.map((option) => (
                    <MenuItem key={option.value} value={option.value}>
                      {option.label}
                    </MenuItem>
                  ))}
                </TextField>
              </>
            ) : null}
          </Box>
        ) : null}
        {showSlider ? (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1.5,
              maxWidth: 360,
              px: 1,
            }}
          >
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ whiteSpace: 'nowrap' }}
            >
              {sliderMoney(sliderMin)}
            </Typography>
            <Slider
              size="small"
              value={priceInput ?? [sliderMin, sliderMax]}
              min={sliderMin}
              max={sliderMax}
              step={1}
              disableSwap
              disabled={!hostId}
              onChange={(_event, value) =>
                setPriceInput(Array.isArray(value) ? value : [value, value])
              }
              valueLabelDisplay="auto"
              valueLabelFormat={(value) => sliderMoney(value)}
              getAriaLabel={(index) =>
                index === 0 ? 'Minimum price' : 'Maximum price'
              }
            />
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ whiteSpace: 'nowrap' }}
            >
              {sliderMoney(sliderMax)}
            </Typography>
          </Box>
        ) : null}
      </Box>
    ) : null

    const filtering = Boolean(
      query ||
        activeType ||
        selectedCategoryId ||
        activeTag ||
        inStockOnly ||
        priceFilter,
    )
    const emptyCopy = emptyText || 'No products here yet — check back soon.'
    // A store with nothing listed yet (AGL-3676): a headline, a line and one
    // way to hear more — never sample products, never a sort over nothing.
    const emptyPanel = emptyTitle ? (
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 1.5,
          px: 3,
          py: { xs: 6, md: 10 },
          textAlign: 'center',
          borderRadius: 2,
          bgcolor: 'action.hover',
        }}
      >
        <Typography variant="h5" component="h3">
          {emptyTitle}
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ maxWidth: 480 }}>
          {emptyCopy}
        </Typography>
        {emptyActionLabel && emptyActionHref ? (
          <Button variant="outlined" href={emptyActionHref} sx={{ mt: 1 }}>
            {emptyActionLabel}
          </Button>
        ) : null}
      </Box>
    ) : null
    // An empty catalog with nothing asked of it shows its empty state alone:
    // controls are for narrowing products, and there are none to narrow.
    if (visible && visible.length === 0 && (!hasCatalogControls || !filtering)) {
      return emptyPanel ? (
        <Box ref={ref} {...rest} sx={nodeSx}>
          {emptyPanel}
        </Box>
      ) : (
        <Box ref={ref} {...rest} sx={[{ p: 3, textAlign: 'center' }, ...nodeSx]}>
          <Typography variant="body2" color="text.secondary">
            {emptyCopy}
          </Typography>
        </Box>
      )
    }
    // With controls visible the empty state renders inline, so a
    // no-result search still leaves the box available to clear.
    const emptyState = (
      <Box sx={{ p: 3, textAlign: 'center' }}>
        <Typography variant="body2" color="text.secondary">
          {filtering ? 'No products match — try clearing a filter.' : emptyCopy}
        </Typography>
      </Box>
    )
    const loadMore =
      hostId && pageLimit && nextCursor != null ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 3 }}>
          <Button
            variant="outlined"
            disabled={loadingMore}
            onClick={async () => {
              if (nextCursor == null || loadingMore) return
              setLoadingMore(true)
              await loadPage(nextCursor)
              setLoadingMore(false)
            }}
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </Button>
        </Box>
      ) : null

    const grid = (
      <Box sx={gridSx}>
        {(visible ?? []).map((item) => {
          // AGL-1726: resolved BEFORE the guard, so a stored value that is
          // truthy but resolves to nothing renders the placeholder rather
          // than an `<img>` with no `src`.
          // The versioned URL when the server read the photo's version: the
          // browser keeps it for a year instead of asking every minute.
          const imageUrl = Aglyn.siteRelativeMediaSrc(item.imageUrl, {
            hostId,
            version: item.imageVersion,
          })
          return (
          <Card
            key={item.id}
            variant={photoCards ? 'elevation' : 'outlined'}
            elevation={0}
            sx={photoCards ? { bgcolor: 'transparent', overflow: 'visible', minWidth: 0 } : { minWidth: 0 }}
          >
            <CardActionArea
              href={hostId ? `/products/${item.slug}` : undefined}
              disabled={!hostId}
              sx={photoCards ? { borderRadius: 2 } : undefined}
            >
              {imageUrl ? (
                <CardMedia
                  component="img"
                  image={imageUrl}
                  alt={item.name}
                  // The resized copy, not the upload (see store-image-sizing).
                  {...storeImageSizing(
                    imageUrl,
                    gridImageSizes(desktopColumns, photoCards ? 2 : 1),
                    item.imageWidth,
                  )}
                  sx={
                    photoCards
                      ? {
                          width: '100%',
                          aspectRatio: '4 / 5',
                          ...photoFitSx,
                          borderRadius: 2,
                          // A storefront's photo answers the pointer (AGL-3676).
                          transition: 'opacity 200ms ease',
                          '.MuiCardActionArea-root:hover &': { opacity: 0.88 },
                        }
                      : { height: 160, ...photoFitSx }
                  }
                  // Deferred (AGL-2486), and this is the worst offender of
                  // the set: a grid renders one image PER PRODUCT, all of
                  // them previously unhinted, so a storefront section below
                  // the fold opened N eager default-priority fetches that
                  // outranked everything above it.
                  {...Aglyn.DEFERRED_IMAGE_ATTRIBUTES}
                />
              ) : (
                // Never a blank tile (AGL-3676 follow-up).
                <ProductImagePlaceholder
                  name={item.name}
                  sx={
                    photoCards
                      ? { aspectRatio: '4 / 5', borderRadius: 2 }
                      : { height: 160 }
                  }
                />
              )}
              <CardContent sx={photoCards ? { px: 0.5, pt: 1.5, pb: 1 } : undefined}>
                <Typography variant={photoCards ? 'subtitle1' : 'subtitle2'} sx={PRODUCT_NAME_SX}>
                  {item.name}
                </Typography>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <Typography variant="body2" color="text.secondary">
                    {priceLabel(item, shopper)}
                  </Typography>
                  {item.compareAtPriceUsd ? (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ textDecoration: 'line-through' }}
                    >
                      {shopper.formatVariant({ priceUsd: item.compareAtPriceUsd })}
                    </Typography>
                  ) : null}
                  {item.soldOut ? (
                    <Chip label="Sold out" size="small" variant="outlined" />
                  ) : null}
                </Box>
              </CardContent>
            </CardActionArea>
            {quickAdd ? (
              <QuickAddButton
                item={item}
                inert={!hostId}
                busy={quickAdding === item.id}
                added={quickAdded === item.id}
                photoCards={photoCards}
                onAdd={async () => {
                  if (!hostId || !item.defaultVariantId || quickAdding) return
                  setQuickAdding(item.id)
                  const ok = await addToCart({
                    hostId,
                    siteFetch,
                    productId: item.id,
                    variantId: item.defaultVariantId,
                    quantity: 1,
                    item: {
                      item_id: item.id,
                      item_name: item.name,
                      price: item.priceUsd,
                      quantity: 1,
                    },
                  })
                  setQuickAdding('')
                  if (ok) setQuickAdded(item.id)
                }}
              />
            ) : null}
          </Card>
          )
        })}
      </Box>
    )

    const body = visible && visible.length === 0 ? emptyState : grid
    const unapplied =
      hostId && (refused.length || notices.length) ? (
        <Box sx={{ mb: 2 }}>
          <ListQueryNotices
            refused={listQueryRefusals(refused, {
              fields: STOREFRONT_CATALOG_DECLARATION.fields,
              headers: STOREFRONT_CATALOG_HEADERS,
              options: {
                ...STOREFRONT_CATALOG_OPTIONS,
                category: categories.map((category) => ({
                  value: category.id,
                  label: category.name,
                })),
              },
            })}
            notices={notices}
          />
        </Box>
      ) : null
    if (!showFilters) {
      return (
        <Box ref={ref} {...rest}>
          {controls}
          {unapplied}
          {body}
          {loadMore}
        </Box>
      )
    }
    return (
      <Box ref={ref} {...rest}>
        {controls}
        <Box
          sx={{
            display: 'flex',
            gap: 1,
            flexWrap: 'wrap',
            alignItems: 'center',
            mb: 2,
          }}
        >
          <Chip
            label="In stock"
            size="small"
            variant={inStockOnly ? 'filled' : 'outlined'}
            color={inStockOnly ? 'primary' : 'default'}
            onClick={() => setInStockOnly((prev) => !prev)}
          />
          {facetTags.map((facetTag) => (
            <Chip
              key={facetTag}
              label={facetTag}
              size="small"
              variant={activeTag === facetTag ? 'filled' : 'outlined'}
              color={activeTag === facetTag ? 'primary' : 'default'}
              onClick={() => {
                // The same one-array-clause rule as the category chips.
                setSearchInput('')
                setQuery('')
                setActiveCategoryId((prev) => (prev && prev !== '*' ? '' : prev))
                setActiveTag((prev) => (prev === facetTag ? '' : facetTag))
              }}
            />
          ))}
          <Box sx={{ flex: 1 }} />
          <Chip
            label={
              sort === 'price-asc'
                ? 'Price ↑'
                : sort === 'price-desc'
                  ? 'Price ↓'
                  : 'A–Z'
            }
            size="small"
            variant="outlined"
            onClick={() =>
              setSort((prev) =>
                prev === 'price-asc'
                  ? 'price-desc'
                  : prev === 'price-desc'
                    ? 'name'
                    : 'price-asc',
              )
            }
          />
        </Box>
        {unapplied}
        {body}
        {loadMore}
      </Box>
    )
  },
)
/**
 * A card's quick add: outside the card's link, so a click never follows it.
 * Sample cards on the canvas show the button inert.
 */
function QuickAddButton({
  item,
  inert,
  busy,
  added,
  photoCards,
  onAdd,
}: {
  item: CatalogItem
  inert: boolean
  busy: boolean
  added: boolean
  photoCards: boolean
  onAdd: () => void
}) {
  const action = inert ? 'add' : quickAddAction(item)
  if (!action) return null
  const sx = photoCards ? { mt: 0.5, mx: 0.5, mb: 1 } : { mx: 2, mb: 2 }
  if (action === 'options' || action === 'subscribe') {
    return (
      <Box sx={sx}>
        <Button
          size="small"
          variant="outlined"
          fullWidth
          href={`/products/${item.slug}`}
          onClick={(event) => event.stopPropagation()}
        >
          {action === 'subscribe' ? 'Subscribe' : 'Choose options'}
        </Button>
      </Box>
    )
  }
  return (
    <Box sx={sx}>
      <Button
        size="small"
        variant="outlined"
        fullWidth
        disabled={inert || busy}
        aria-label={`Add ${item.name} to cart`}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          onAdd()
        }}
      >
        {added ? 'Added ✓' : busy ? 'Adding…' : 'Add to cart'}
      </Button>
    </Box>
  )
}

ProductGrid.displayName = 'AglynProductGrid'

export const schema: Aglyn.ComponentSchema<ProductGridProps> = {
  $id: ID,
  pluginId: BUNDLE_ID,
  displayName: 'Product grid',
  description:
    'Your catalog as a grid, with optional search, category chips, sort and paging.',
  category: Aglyn.ComponentCategory.COMMERCE,
  icon: { path: mdiViewGridOutline.path, sx: { color: '#2e7d32' } },
  flags: { selfClosing: Aglyn.FEATURE_FLAG.ENABLED },
  attributes: [
    {
      name: 'source',
      label: 'Show',
      description: 'Which products to list.',
      component: Aglyn.FieldComponentType.SELECT,
      options: [
        { label: 'All products', value: 'all' },
        { label: 'A collection', value: 'collection' },
        { label: 'A category', value: 'category' },
        { label: 'A tag', value: 'tag' },
      ],
    },
    {
      name: 'collectionId',
      label: 'Collection',
      description:
        'Pick the collection — stored by id, so renaming it never breaks ' +
        'this grid. Leave empty on collection template pages to follow ' +
        'the /collections/{slug} URL.',
      component: Aglyn.FieldComponentType.COLLECTION_SELECT,
    },
    {
      name: 'collectionSlug',
      label: 'Collection slug (legacy)',
      description: 'Used only when no collection is picked above.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      name: 'categoryId',
      label: 'Category',
      description:
        'Pick the category — stored by id, rename-safe.',
      component: Aglyn.FieldComponentType.CATEGORY_SELECT,
    },
    {
      name: 'categorySlug',
      label: 'Category slug (legacy)',
      description: 'Used only when no category is picked above.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      name: 'tag',
      label: 'Tag',
      description: 'Products tagged with this value.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      name: 'sort',
      label: 'Sort',
      description: 'Listing order.',
      component: Aglyn.FieldComponentType.SELECT,
      options: [
        { label: 'Name', value: 'name' },
        { label: 'Price (low → high)', value: 'price-asc' },
        { label: 'Price (high → low)', value: 'price-desc' },
        { label: 'Newest', value: 'newest' },
      ],
    },
    {
      name: 'columns',
      label: 'Columns',
      description: 'Desktop columns (1-6).',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
      type: 'number',
    },
    {
      name: 'maxItems',
      label: 'Max items',
      description: 'Cap the number of cards.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
      type: 'number',
    },
    {
      name: 'emptyText',
      label: 'Empty text',
      description: 'Copy when nothing matches.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      name: 'emptyTitle',
      label: 'Empty headline',
      description:
        'Headline while the store lists nothing yet; set, the empty state ' +
        'is a full panel with the empty text and one button.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      name: 'emptyActionLabel',
      label: 'Empty button label',
      description: 'The empty panel’s button, e.g. “Get in touch”.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      name: 'emptyActionHref',
      label: 'Empty button link',
      description: 'Where the empty panel’s button goes, e.g. /contact.',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
    },
    {
      name: 'showFilters',
      label: 'Show filters',
      description: 'Tag chips, in-stock toggle, and price sort above the grid.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      name: 'showSearch',
      label: 'Search box',
      description:
        'Visitor search box above the grid — matches words at the start of ' +
        'product names across the whole catalog (server-side).',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      name: 'showCategories',
      label: 'Category chips',
      description:
        'Filter chips built from your product categories, with an All chip.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      name: 'showSort',
      label: 'Sort select',
      description:
        'Visitor sort: newest, name, price low→high, price high→low.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      name: 'showTypeFilter',
      label: 'Type filter',
      description: 'Physical / digital / services chips.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      name: 'showPriceFilter',
      label: 'Price filter',
      description:
        'Price range slider between your lowest and highest product prices.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
    {
      name: 'pageSize',
      label: 'Page size',
      description:
        'Products per page with a Load more button; blank loads once ' +
        '(capped by Max items).',
      component: Aglyn.FieldComponentType.TEXT_FIELD,
      type: 'number',
    },
    {
      name: 'cardStyle',
      label: 'Card style',
      description: 'Outlined cards, or tall photos with the name and price under them.',
      component: Aglyn.FieldComponentType.SELECT,
      options: [
        { label: 'Outlined', value: 'outlined' },
        { label: 'Photo', value: 'photo' },
      ],
    },
    PRODUCT_PHOTO_FIT_ATTRIBUTE,
    {
      // Off by default, so no existing grid changes shape on deploy.
      name: 'quickAdd',
      label: 'Quick add to cart',
      description:
        'An Add to cart button on each card for a product with one variant; ' +
        '"Choose options" for one with several.',
      component: Aglyn.FieldComponentType.CHECKBOX,
    },
  ],
}

export const presets: Aglyn.PresetSchema[] = [
  {
    $id: generatePresetId(ID),
    type: Aglyn.NodeType.PRESET,
    displayName: 'Product grid',
    pluginId: BUNDLE_ID,
    description: 'Responsive grid of catalog products',
    category: Aglyn.ComponentCategory.COMMERCE,
    icon: { path: mdiViewGridOutline.path, sx: { color: '#2e7d32' } },
    data: {
      $id: null,
      componentId: ID,
      pluginId: BUNDLE_ID,
      props: { source: 'all', sort: 'name', columns: 3 },
    },
  },
  {
    // Full shop page (AGL-561): the grid with every catalog control on
    // — search, category chips, sort, and Load more paging.
    $id: generatePresetId(ID, 'shop'),
    type: Aglyn.NodeType.PRESET,
    displayName: 'Shop catalog',
    pluginId: BUNDLE_ID,
    description: 'Product grid with search, category chips, sort, and paging',
    category: Aglyn.ComponentCategory.COMMERCE,
    icon: { path: mdiViewGridOutline.path, sx: { color: '#2e7d32' } },
    data: {
      $id: null,
      componentId: ID,
      pluginId: BUNDLE_ID,
      props: {
        source: 'all',
        sort: 'newest',
        columns: 3,
        showSearch: true,
        showCategories: true,
        showSort: true,
        pageSize: 12,
      },
    },
  },
]

export default ProductGrid
