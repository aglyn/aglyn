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

import type { AnalyticsItem } from '@aglyn/aglyn/app-utils/analytics-events'
import * as CommerceModel from '../model'

/*
 * THE PRODUCT PAGE'S MODEL: what the product payload looks like and the pure
 * rules the page reads it with. Shared by the Product detail block and the
 * Product element's pieces, which hold the same state.
 */

export interface DetailVariant {
  id: string
  options?: Record<string, string>
  /** `null` while the product is listed before it has a price (AGL-3676). */
  priceUsd: number | null
  compareAtPriceUsd?: number
  /** The merchant's own price per currency (AGL-4248), major units. */
  fixedPrices?: Record<string, number>
  soldOut: boolean
  imageUrl?: string
  sku?: string
  /** The buyer may choose the day they will use it (AGL-4043). */
  asksUseDate?: true
  /** A short line on the variant's picture card (AGL-4205). */
  note?: string
}

export const PRICE_COMING_SOON_LABEL = 'Price coming soon'

export interface Detail {
  id: string
  name: string
  slug: string
  description?: string
  type?: CommerceModel.ProductType
  tags?: string[]
  mediaUrls: string[]
  /**
   * Each photo's version and pixel width, keyed by the stored value, read by
   * the server off its library document (`withProductImageFacts`).
   */
  mediaFacts?: Record<string, { version?: string; width?: number }>
  options: CommerceModel.ProductOption[]
  variants: DetailVariant[]
  /** Recurring billing (AGL-303); framing + buyer choice on the PDP. */
  subscription?: { interval: 'month' | 'year'; trialDays?: number }
  /** Buyer picks one-time or subscribe at the same price (AGL-545). */
  subscriptionOptional?: boolean
  /** The store's time zone, when a variant asks for a use day (AGL-4043). */
  useDayTimeZone?: string
  /**
   * The add-ons the page offers (AGL-4100): only groups shown on the
   * website ever arrive here.
   */
  modifierGroups?: CommerceModel.ProductModifierGroup[]
  /** The page offers "Get a free mockup" (AGL-4205). */
  mockupRequests?: true
  /** The store has paused online orders: prices show, nothing can be bought. */
  onlineOrdersPaused?: true
}

/** What the page says where a variant with no price yet would show one (AGL-3676). */
export const SAMPLE: Detail = {
  id: 'sample',
  name: 'Sample product',
  slug: '#',
  description: 'Drop this block on your product page template.',
  mediaUrls: [],
  options: [{ name: 'Size', values: ['S', 'M', 'L'] }],
  variants: [
    { id: 'a', options: { Size: 'S' }, priceUsd: 29, soldOut: false },
    { id: 'b', options: { Size: 'M' }, priceUsd: 29, soldOut: false },
    { id: 'c', options: { Size: 'L' }, priceUsd: 32, soldOut: true },
  ],
}

/**
 * The GA4 `items` entry for one line of this product.
 *
 * `item_id` is the PRODUCT id and never the variant's, matching the
 * `view_item` above and the cart's lines below: GA joins the funnel on that
 * id, and a `begin_checkout` keyed on a variant would report a product nothing
 * else on the storefront had ever mentioned.
 *
 * `price` is the resolved variant's, which arrived from the server's product
 * payload — the same figure `checkout` prices the charge from, so the reported
 * value and the amount Stripe collects come from one source.
 */
export function buyItem(
  product: Detail,
  variant: DetailVariant | undefined,
  quantity: number,
  /** What one unit costs with its add-ons (AGL-4100), when the page has some. */
  unitCents?: number,
): AnalyticsItem {
  return {
    item_id: product.id,
    item_name: product.name,
    price:
      unitCents !== undefined && typeof variant?.priceUsd === 'number'
        ? unitCents / 100
        : (variant?.priceUsd ?? undefined),
    quantity,
  }
}

/**
 * The page's add-ons for the variant picked (AGL-4100): whether every
 * required group is answered — the server's own check, run on the groups the
 * page was sent — and what the picks so far add to one unit, for the live
 * price. Display only; every sale door prices them again from the product.
 */
export function productPageAddOns(
  product: Pick<Detail, 'name' | 'modifierGroups'>,
  picks: readonly CommerceModel.ModifierSelection[],
  variantId: string | undefined,
): ProductPageAddOns {
  const groups = product.modifierGroups ?? []
  if (!groups.length) return { ready: true, extraCents: 0, quoted: [] }
  const source = { name: product.name, modifierGroups: groups }
  // Answered is answered with a quoted pick too: the free mockup carries it.
  const checked = CommerceModel.resolveLineModifiers(source, picks, variantId, { allowQuoted: true })
  // A quoted pick adds nothing: the running total leaves it out.
  const extraCents = CommerceModel.soldLineModifiers(source, picks, variantId).reduce(
    (sum, modifier) => sum + modifier.priceCents,
    0,
  )
  const quoted = CommerceModel.quotedPicks(groups, picks).map((option) => option.name)
  return checked.ok
    ? { ready: true, extraCents, quoted }
    : { ready: false, extraCents, quoted, ...(checked.error ? { error: checked.error } : {}) }
}

/**
 * The picture the builder shows for the picks: in a group set to show its
 * pick as the main picture, the picked choice's picture, the last such group
 * winning. Empty when none applies, and the variant's own picture shows.
 */
export function builderPreviewImage(
  groups: readonly CommerceModel.ProductModifierGroup[],
  picks: readonly CommerceModel.ModifierSelection[],
): string {
  let preview = ''
  for (const group of CommerceModel.shownModifierGroups(groups, picks)) {
    if (group.previewOnPick !== true) continue
    for (const option of group.options) {
      if (option.imageUrl && picks.some((pick) => pick.groupId === group.id && pick.optionId === option.id)) {
        preview = option.imageUrl
      }
    }
  }
  return preview
}

/** The address's prefixes for a build: `o.Size=10x10`, `a.<group>=<choice>.<choice>`. */
const BUILD_OPTION_PREFIX = 'o.'
const BUILD_ADD_ON_PREFIX = 'a.'

/**
 * The address with the build in it (the builder), so a link reopens the
 * same picks: each option as picked and each group's choices, by id. Other
 * parameters stay. A write-in's answer is never put in an address.
 */
export function builderSearch(
  search: string,
  selections: Readonly<Record<string, string>>,
  picks: readonly CommerceModel.ModifierSelection[],
  groups: readonly CommerceModel.ProductModifierGroup[],
): string {
  const params = new URLSearchParams(search)
  for (const key of [...params.keys()]) {
    if (key.startsWith(BUILD_OPTION_PREFIX) || key.startsWith(BUILD_ADD_ON_PREFIX)) params.delete(key)
  }
  for (const [name, value] of Object.entries(selections)) {
    if (value) params.set(`${BUILD_OPTION_PREFIX}${name}`, value)
  }
  for (const group of groups) {
    if (CommerceModel.modifierGroupIsWriteIn(group)) continue
    const ids = picks.filter((pick) => pick.groupId === group.id).map((pick) => pick.optionId)
    if (ids.length) params.set(`${BUILD_ADD_ON_PREFIX}${group.id}`, ids.join('.'))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

/**
 * The build an address names, kept to what the product offers: option
 * values it sells, choices its groups hold, no more per group than the
 * group takes, and no pick in a group its choices do not show.
 */
export function builderFromSearch(
  search: string,
  product: Pick<Detail, 'options' | 'modifierGroups'>,
): { selections: Record<string, string>; picks: CommerceModel.ModifierSelection[] } {
  const params = new URLSearchParams(search)
  const selections: Record<string, string> = {}
  for (const option of product.options ?? []) {
    const value = params.get(`${BUILD_OPTION_PREFIX}${option.name}`)
    if (value && (option.values ?? []).includes(value)) selections[option.name] = value
  }
  const groups = product.modifierGroups ?? []
  const picks: CommerceModel.ModifierSelection[] = []
  for (const group of groups) {
    if (CommerceModel.modifierGroupIsWriteIn(group)) continue
    const named = (params.get(`${BUILD_ADD_ON_PREFIX}${group.id}`) ?? '').split('.')
    const ids = group.options.map((option) => option.id).filter((id) => named.includes(id)).slice(0, group.max)
    for (const optionId of ids) picks.push({ groupId: group.id, optionId })
  }
  return { selections, picks: CommerceModel.withoutHiddenPicks(groups, picks) }
}

/**
 * A product's choices picked by name (AGL-4346), as another plugin's piece
 * saved them: option name to value, add-on group name to option names. A
 * value the product no longer has is left out, an add-on group not named is
 * cleared, and a write-in keeps what the shopper wrote.
 */
export function choicesByName(
  choices: Readonly<Record<string, string | readonly string[]>>,
  product: Pick<Detail, 'options' | 'modifierGroups'>,
  current: readonly CommerceModel.ModifierSelection[],
): { selections: Record<string, string>; picks: CommerceModel.ModifierSelection[] } {
  const selections: Record<string, string> = {}
  for (const option of product.options ?? []) {
    const value = choices[option.name]
    if (typeof value === 'string' && (option.values ?? []).includes(value)) selections[option.name] = value
  }
  const groups = product.modifierGroups ?? []
  const picks: CommerceModel.ModifierSelection[] = []
  for (const group of groups) {
    if (CommerceModel.modifierGroupIsWriteIn(group)) {
      picks.push(...current.filter((pick) => pick.groupId === group.id))
      continue
    }
    const named = choices[group.name]
    if (!Array.isArray(named)) continue
    for (const option of group.options.filter((entry) => named.includes(entry.name)).slice(0, group.max)) {
      picks.push({ groupId: group.id, optionId: option.id })
    }
  }
  return { selections, picks: CommerceModel.withoutHiddenPicks(groups, picks) }
}

/** The page's add-ons as {@link productPageAddOns} reads them. */
export interface ProductPageAddOns {
  /** Every required group answered (a quoted pick answers it). */
  ready: boolean
  /** What the priced picks add to one unit; quoted picks add nothing. */
  extraCents: number
  /** The quoted picks' names: while any is picked the line cannot be bought, only sent for a mockup. */
  quoted: string[]
  error?: string
}

/**
 * What the page says while a quoted choice is picked: the shop prices it in
 * the quote, so the free mockup is the way on. The same words checkout uses.
 */
export function productPageQuotedNote(quoted: readonly string[], mockupLabel?: string): string {
  if (!quoted.length) return ''
  const names =
    quoted.length === 1 ? quoted[0] : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`
  const verb = quoted.length === 1 ? 'is' : 'are'
  // Without a mockup to send, the note only says why the buttons are off.
  return mockupLabel === undefined
    ? `${names} ${verb} priced in your quote.`
    : `${names} ${verb} priced in your quote: use ${mockupLabel.trim() || 'Get a free mockup'}.`
}

/**
 * What the picks add to one unit in the shopper's currency (AGL-4248): each
 * add-on converted on its own, its fixed amount winning, as the cart and
 * checkout price it.
 */
export function productPageAddOnsMinor(
  product: Pick<Detail, 'name' | 'modifierGroups'>,
  picks: readonly CommerceModel.ModifierSelection[],
  variantId: string | undefined,
  amountMinor: (baseCents: number, fixedMinor?: Record<string, number>) => number,
): number {
  const groups = product.modifierGroups ?? []
  if (!groups.length) return 0
  return CommerceModel.soldLineModifiers({ modifierGroups: groups }, picks, variantId).reduce(
    (sum, modifier) => {
      const option = groups
        .find((group) => group.id === modifier.groupId)
        ?.options.find((entry) => entry.id === modifier.optionId)
      return sum + amountMinor(modifier.priceCents, option?.fixedPriceCents)
    },
    0,
  )
}

/** How one option is offered on the page. */
export interface OptionPresentation {
  name: string
  /** The values a shopper can actually get, in the option's own order. */
  values: string[]
  /**
   * `select` only when there is a real choice — two or more values that
   * variants carry; `text` for the one value every variant has ("Scent:
   * Lavender"); `hidden` for an option with no value at all.
   */
  mode: 'select' | 'text' | 'hidden'
}

/**
 * Which options are a CHOICE (AGL-3676 follow-up). A select with one entry —
 * or with entries no variant carries — is not a choice, and on a live store
 * it read as a broken control: an AI-built candle listed a "Scent" select
 * that offered nothing to pick. Decided from the variants, which are what is
 * sold: an option's values count only where a variant carries them, and only
 * when no variant names the option at all do its listed values stand in —
 * and then as a choice only when there are several variants to choose among.
 */
export function optionPresentation(
  options: readonly CommerceModel.ProductOption[],
  variants: ReadonlyArray<Pick<DetailVariant, 'options'>>,
): OptionPresentation[] {
  return options.map((option) => {
    const listed = [
      ...new Set(
        (option.values ?? []).map((value) => String(value).trim()).filter(Boolean),
      ),
    ]
    const carried = new Set(
      variants
        .map((variant) => variant.options?.[option.name])
        .filter(
          (value): value is string => typeof value === 'string' && value.trim() !== '',
        ),
    )
    const values = carried.size
      ? [
          ...listed.filter((value) => carried.has(value)),
          ...[...carried].filter((value) => !listed.includes(value)),
        ]
      : variants.length > 1 || listed.length === 1
        ? listed
        : []
    return {
      name: option.name,
      values,
      mode: values.length >= 2 ? 'select' : values.length === 1 ? 'text' : 'hidden',
    }
  })
}

/** The selections a page opens on: the first variant on sale, else the first. */
export function initialSelections(
  product: Pick<Detail, 'variants'> | undefined,
): Record<string, string> {
  const first =
    product?.variants.find((variant) => !variant.soldOut) ?? product?.variants[0]
  return { ...(first?.options ?? {}) }
}

export function slugFromLocation(): string {
  if (typeof window === 'undefined') return ''
  const match = window.location.pathname.match(/\/products\/([^/?#]+)/)
  return match ? decodeURIComponent(match[1]) : ''
}

/** What the free-mockup button says when the page has not named it. */
export const MOCKUP_LABEL_DEFAULT = 'Get a free mockup'

/**
 * A pick made in one Choices element that shows only some steps (AGL-4309):
 * its own groups take the answer it gives, every other step keeps the picks
 * made elsewhere on the page. The cards answer with the whole pick list, so
 * only this element's groups are taken from it, never the others again.
 */
export function mergeStepPicks<P extends Pick<CommerceModel.ModifierSelection, 'groupId'>>(
  current: readonly P[],
  answer: readonly P[],
  groups: readonly Pick<CommerceModel.ProductModifierGroup, 'id'>[],
): P[] {
  const own = (pick: P) => groups.some((group) => group.id === pick.groupId)
  return [...current.filter((pick) => !own(pick)), ...answer.filter(own)]
}
