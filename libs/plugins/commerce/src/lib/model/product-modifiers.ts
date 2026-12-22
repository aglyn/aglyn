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

/*==========================================
 * REGISTER MODIFIERS AND QUICK KEYS (AGL-3607).
 *
 * A modifier is a choice added to an item as it is rung up — "Oat milk",
 * "Extra shot +$0.75", "No onions" — that is not a stocked variant. Groups
 * live on the product (`modifierGroups`); the register sends the chosen
 * option ids with each line and the SERVER prices them from the product
 * document, so a register never names what a modifier costs.
 *
 * A chosen modifier is folded into the line's `variantLabel` as well as kept
 * structured in `modifiers`: every receipt, email, order view and export
 * already prints the label, so the choice reaches all of them without each
 * learning a new field.
 *
 * ADD-ONS ON THE WEBSITE (AGL-4100). A group switched to "Show on the
 * website" (`online`) is offered on the product's page too, and a cart line,
 * Buy now and the order carry its picks the same way: ids from the shopper,
 * prices from the product. A choice may cost more on one variant than
 * another (`priceCentsByVariant`), which is how one page sells a canopy whose
 * walls cost more at a larger size without a variant for every combination.
 *
 * THE PRODUCT BUILDER (AGL-4205). A choice may carry a picture and a short
 * note, which a product page set to show its choices as picture cards draws
 * on the choice's card. A choice that lists what it `includes` is a combo:
 * one price for a bundle ("Weekend kit: 4 walls, 4 weights, a bag"), and the
 * card folds its contents out. Display only: a combo is priced and sold as
 * the one choice it is.
 *
 * WRITE-INS (write-ins). A group of `kind: 'text'` asks the
 * shopper to type an answer instead of picking one: the name and number
 * printed on a sign, an engraving, a cake message. It holds exactly one option, which carries what a
 * filled answer adds to the price (by variant too) and its helper note, so
 * pricing, ids and every path that carries picks stay the same; the pick
 * adds the `text`. The answer is checked and cleaned on the server like any
 * pick ({@link cleanWriteIn}) and prints on the line as "Engraving: For
 * Sam". With write-ins and required size groups, one variant sells a set
 * of pieces in any combination of sizes, with no cap on combinations.
 *
 * PRICED IN YOUR QUOTE. A choice marked `quoted` has no price the shop has
 * published yet: a wall, a window, a heavier frame. Its card says "Priced in
 * your quote", the running total leaves it out, and the pick rides the free
 * mockup request, where the shop prices it. No sale door sells it: a line
 * with a quoted pick is refused at the cart, checkout and register, so it is
 * never sold at $0. A quoted choice carries no price of its own (0, by
 * variant and by currency alike). A staff quote may name it, priced on a line
 * of its own ({@link resolveLineModifiers} with `allowQuoted`).
 *
 * ONLY WHEN (the builder's steps). A group may be offered only once a
 * choice in an EARLIER group is picked (`showWhen`): a wall print only with
 * a wall, a lining only with a jacket. A group not shown is not asked, its
 * minimum does not hold, and a pick in it is refused, so the website, the
 * register and every sale door agree on what the line can carry. Earlier
 * only, so a chain of them always ends.
 *=========================================*/

/** One choice in a modifier group. `priceCents` is added to the item, 0 for free. */
export interface ProductModifierOption {
  id: string
  name: string
  priceCents: number
  /**
   * What the choice adds on one variant, keyed by variant id (AGL-4100):
   * walls cost more on a larger canopy. A variant not listed pays
   * `priceCents`. Read through {@link modifierOptionPriceCents}.
   */
  priceCentsByVariant?: Record<string, number>
  /**
   * What the choice adds in another currency the store sells in (AGL-4248),
   * minor units keyed by ISO code. A currency not listed converts.
   */
  fixedPriceCents?: Record<string, number>
  /** A picture of the choice, from the media library, for its card (AGL-4205). */
  imageUrl?: string
  /** A short line under the choice on its card (AGL-4205): "Blocks wind on one side". */
  note?: string
  /**
   * What a combo holds (AGL-4205), one item per entry: "Full wall ×2". A
   * choice with any is shown as a combo whose contents fold out.
   */
  includes?: string[]
  /**
   * Priced in the shopper's quote, not at checkout: the shop has not
   * published a price for it. Valid only with no price at all. A pick of
   * one is never sold; it rides the free mockup request instead.
   */
  quoted?: boolean
  /**
   * A short tag on the choice's card: "Most popular", "10-year warranty".
   * Display only; checked at save with the card's other fields.
   */
  badge?: string
  /**
   * Picked when the product's page opens (AGL-4335): "Print my name on the
   * back" starts ticked, and the shopper can untick it. Choice groups only,
   * and no more of a group's choices than it allows.
   */
  startsPicked?: boolean
}

/** A group offered only once one of these choices in an earlier group is picked. */
export interface ProductModifierGroupCondition {
  groupId: string
  optionIds: string[]
}

/**
 * A set of choices offered together ("Milk", "Add-ons"). `min` of 1 or more
 * makes it required; `max` caps how many can be picked (1 = pick one).
 */
export interface ProductModifierGroup {
  id: string
  name: string
  min: number
  max: number
  options: ProductModifierOption[]
  /**
   * `'text'` makes the group a write-in: the shopper types the answer (a
   * name, a number) into one field. Absent is a group of choices. A write-in
   * holds exactly one option, which names it and prices it.
   */
  kind?: ProductModifierGroupKind
  /** A write-in's longest answer, 1 to {@link MAX_WRITE_IN_LENGTH}; {@link DEFAULT_WRITE_IN_LENGTH} when absent. */
  maxLength?: number
  /** A write-in that takes digits only, such as a number. */
  digitsOnly?: boolean
  /**
   * Print the group's name before the choice on the order, receipt and
   * emails ("Size: M"), for choices that do not say what they are on
   * their own. A write-in always prints its name.
   */
  nameOnOrder?: boolean
  /**
   * Offered on the product's page on the website as well as at the register
   * (AGL-4100), "Show on the website". Absent reads as register only, so a
   * group made before the switch changes nothing on a live store; the
   * console makes new groups with it on.
   */
  online?: boolean
  /**
   * Offered only once one of these choices in an earlier group is picked
   * ("Only show when"). Absent: always offered.
   */
  showWhen?: ProductModifierGroupCondition
  /** A line under the group's heading on the product page: "Pick the wall for full branding". Display only. */
  note?: string
  /**
   * The picked choice's picture becomes the product's main picture on the
   * page, so the shopper sees what they built. Display only.
   */
  previewOnPick?: boolean
}

/** What a group is: choices to pick from, or a write-in the shopper types. */
export type ProductModifierGroupKind = 'text'

/** A modifier as the order line keeps it: names and price as sold. */
export interface OrderLineModifier {
  groupId: string
  optionId: string
  group: string
  name: string
  priceCents: number
  /** A write-in's answer as sold, such as the text to engrave. */
  text?: string
  /** The group's name prints before the choice on the line ("Size: M"). */
  nameOnOrder?: boolean
}

/** What the register sends for a line: the option ids it picked, nothing priced. */
export interface ModifierSelection {
  groupId: string
  optionId: string
  /** A write-in's answer, as typed; the server cleans and checks it. */
  text?: string
}

export const POS_MAX_MODIFIER_GROUPS = 10
export const POS_MAX_MODIFIER_OPTIONS = 20
/** $1,000 on one modifier: anything larger is a product, not an add-on. */
export const POS_MAX_MODIFIER_PRICE_CENTS = 100_000
/** The longest answer a write-in can take: a name or a short message fits well inside. */
export const MAX_WRITE_IN_LENGTH = 40
/** A write-in's length when the merchant sets none. */
export const DEFAULT_WRITE_IN_LENGTH = 20
/** How much of a typed answer is carried before its group checks it. */
const WRITE_IN_INPUT_BOUND = 200

/** Whether a group is a write-in the shopper types. */
export function modifierGroupIsWriteIn(group: Pick<ProductModifierGroup, 'kind'> | null | undefined): boolean {
  return group?.kind === 'text'
}

/** A write-in's longest answer. */
export function writeInMaxLength(group: Pick<ProductModifierGroup, 'maxLength'>): number {
  const length = group.maxLength
  return typeof length === 'number' && Number.isInteger(length) && length >= 1 && length <= MAX_WRITE_IN_LENGTH
    ? length
    : DEFAULT_WRITE_IN_LENGTH
}

/**
 * A write-in's answer cleaned for the order: control characters and runs of
 * spaces gone, trimmed, cut at the group's length. Empty when nothing is left.
 * Without a group the answer is only bounded, so a too-long one still reaches
 * the check that names it.
 */
export function cleanWriteIn(raw: unknown, group?: Pick<ProductModifierGroup, 'maxLength'> | null): string {
  if (typeof raw !== 'string') return ''
  const limit = group ? writeInMaxLength(group) : WRITE_IN_INPUT_BOUND
  const flat = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(flat).slice(0, limit).join('').trim()
}

/** Why a write-in's answer cannot be sold, or null when it can. An empty answer is the minimum's business. */
export function writeInProblem(
  group: Pick<ProductModifierGroup, 'name' | 'maxLength' | 'digitsOnly'>,
  raw: unknown,
): string | null {
  const typed = cleanWriteIn(raw)
  if (!typed) return null
  const limit = writeInMaxLength(group)
  if (Array.from(typed).length > limit) return `${group.name} takes up to ${limit} characters.`
  if (group.digitsOnly && !/^[0-9]+$/.test(typed)) return `${group.name} takes numbers only.`
  return null
}
/** Whether a choice is priced in the shopper's quote rather than at checkout. */
export function modifierOptionIsQuoted(option: Pick<ProductModifierOption, 'quoted'> | null | undefined): boolean {
  return option?.quoted === true
}

/** What a sale door says when a line carries a quoted pick (website). */
export function quotedPickWebsiteProblem(optionName: string): string {
  return `${optionName} is priced in your quote: use Get a free mockup.`
}

/** What the register says when a line carries a quoted pick. */
export function quotedPickRegisterProblem(optionName: string): string {
  return `${optionName} is priced in a quote: make a quote for it instead.`
}

/**
 * The quoted choices among the picks, in group order: those the shop prices
 * in the quote rather than at checkout.
 */
export function quotedPicks(
  groups: readonly ProductModifierGroup[],
  picks: readonly Pick<ModifierSelection, 'groupId' | 'optionId'>[],
): ProductModifierOption[] {
  const quoted: ProductModifierOption[] = []
  for (const group of groups) {
    for (const option of group.options) {
      if (!modifierOptionIsQuoted(option)) continue
      if (picks.some((pick) => pick.groupId === group.id && pick.optionId === option.id)) quoted.push(option)
    }
  }
  return quoted
}

/** Whether a choice is a combo: it lists what it includes (AGL-4205). */
export function modifierOptionIsCombo(option: Pick<ProductModifierOption, 'includes'>): boolean {
  return (
    Array.isArray(option.includes) &&
    option.includes.length > 0 &&
    option.includes.every((item) => typeof item === 'string')
  )
}

function modifierPriceIsValid(price: unknown): boolean {
  return (
    typeof price === 'number' &&
    Number.isInteger(price) &&
    price >= 0 &&
    price <= POS_MAX_MODIFIER_PRICE_CENTS
  )
}

/** Why a product's modifier groups cannot be saved, or null when they can. */
export function modifierGroupsProblem(groups: unknown): string | null {
  if (groups == null) return null
  if (!Array.isArray(groups)) return 'Modifiers must be a list'
  if (groups.length > POS_MAX_MODIFIER_GROUPS) {
    return `At most ${POS_MAX_MODIFIER_GROUPS} modifier groups per product`
  }
  const groupIds = new Set<string>()
  for (const group of groups as ProductModifierGroup[]) {
    if (!group?.id || groupIds.has(group.id)) return 'Modifier groups need unique ids'
    groupIds.add(group.id)
    if (!String(group.name ?? '').trim()) return 'Name every modifier group'
    const options = Array.isArray(group.options) ? group.options : []
    if (group.kind != null && group.kind !== 'text') return `“${group.name}” is a list of choices or a write-in`
    if (group.kind === 'text') {
      if (options.length !== 1) return `“${group.name}” is a write-in and holds one field`
      if (group.max !== 1 || (group.min !== 0 && group.min !== 1)) {
        return `“${group.name}” is a write-in: required or not, one answer`
      }
      if (
        group.maxLength != null &&
        (!Number.isInteger(group.maxLength) || group.maxLength < 1 || group.maxLength > MAX_WRITE_IN_LENGTH)
      ) {
        return `“${group.name}” takes 1 to ${MAX_WRITE_IN_LENGTH} characters`
      }
      if (group.digitsOnly != null && typeof group.digitsOnly !== 'boolean') {
        return `“${group.name}” takes numbers only or any text`
      }
    }
    if (group.nameOnOrder != null && typeof group.nameOnOrder !== 'boolean') {
      return `“${group.name}” prints its name on the order or not`
    }
    if (options.length === 0) return `Add a choice to “${group.name}”`
    if (options.length > POS_MAX_MODIFIER_OPTIONS) {
      return `“${group.name}” has more than ${POS_MAX_MODIFIER_OPTIONS} choices`
    }
    const optionIds = new Set<string>()
    for (const option of options) {
      if (!option?.id || optionIds.has(option.id)) return 'Modifier choices need unique ids'
      optionIds.add(option.id)
      if (!String(option.name ?? '').trim()) return `Name every choice in “${group.name}”`
      const price = option.priceCents
      if (!modifierPriceIsValid(price)) {
        return `“${option.name}” needs a price of $0 to $1,000`
      }
      if (option.startsPicked != null && typeof option.startsPicked !== 'boolean') {
        return `“${option.name}” is picked to start or not`
      }
      if (option.startsPicked === true && group.kind === 'text') {
        return `“${group.name}” is a write-in, so nothing in it can be picked to start`
      }
      if (option.quoted != null && typeof option.quoted !== 'boolean') {
        return `“${option.name}” is priced in a quote or not`
      }
      if (option.quoted === true) {
        if (modifierGroupIsWriteIn(group)) return `“${option.name}” is a write-in and cannot be priced in a quote`
        const prices = [
          price,
          ...Object.values(option.priceCentsByVariant ?? {}),
          ...Object.values(option.fixedPriceCents ?? {}),
        ]
        if (prices.some((cents) => cents !== 0)) {
          return `“${option.name}” is priced in your quote, so it takes no price: set it to $0 or turn off Priced in your quote`
        }
      }
      const byVariant = option.priceCentsByVariant
      if (byVariant != null) {
        if (typeof byVariant !== 'object' || Array.isArray(byVariant)) {
          return `“${option.name}” has prices that are not a list by option`
        }
        if (Object.values(byVariant).some((cents) => !modifierPriceIsValid(cents))) {
          return `“${option.name}” needs a price of $0 to $1,000 for each option it is priced by`
        }
      }
    }
    if (group.online != null && typeof group.online !== 'boolean') {
      return `“${group.name}” is shown on the website or not`
    }
    const conditionProblem = showWhenProblem(group, (groups as ProductModifierGroup[]).slice(0, groupIds.size - 1))
    if (conditionProblem) return conditionProblem
    const { min, max } = group
    if (!Number.isInteger(min) || min < 0) return `“${group.name}” needs a minimum of 0 or more`
    if (!Number.isInteger(max) || max < 1 || max > options.length) {
      return `“${group.name}” allows 1 to ${options.length} choices`
    }
    if (min > max) return `“${group.name}” requires more choices than it allows`
    if (options.filter((option) => option?.startsPicked === true).length > max) {
      return `“${group.name}” allows ${max} ${max === 1 ? 'choice' : 'choices'}, so pick no more than that to start`
    }
  }
  return null
}

/**
 * Why a group's "Only show when" cannot be saved, or null when it can: it
 * names an earlier group of choices and some of that group's choices.
 */
function showWhenProblem(group: ProductModifierGroup, earlier: readonly ProductModifierGroup[]): string | null {
  const condition = group.showWhen
  if (condition == null) return null
  const parent =
    typeof condition === 'object' && typeof condition.groupId === 'string'
      ? earlier.find((entry) => entry?.id === condition.groupId)
      : undefined
  if (!parent || modifierGroupIsWriteIn(parent)) {
    return `“${group.name}” can only depend on a group of choices above it`
  }
  const ids = Array.isArray(condition.optionIds) ? condition.optionIds : []
  if (
    !ids.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !(parent.options ?? []).some((option) => option?.id === id))
  ) {
    return `Choose which “${parent.name}” choices show “${group.name}”`
  }
  return null
}

/**
 * Whether a group is offered with these picks: always, or once a choice it
 * depends on is picked in a group that is itself offered. A group that
 * depends on one not in `groups` (a register-only group, on the website) is
 * never offered there.
 */
export function modifierGroupShown(
  group: Pick<ProductModifierGroup, 'showWhen'>,
  groups: readonly ProductModifierGroup[],
  picks: readonly Pick<ModifierSelection, 'groupId' | 'optionId'>[],
  depth = 0,
): boolean {
  const condition = group.showWhen
  if (!condition) return true
  if (depth > POS_MAX_MODIFIER_GROUPS) return false
  const parent = groups.find((entry) => entry.id === condition.groupId)
  if (!parent || !modifierGroupShown(parent, groups, picks, depth + 1)) return false
  return picks.some((pick) => pick.groupId === parent.id && condition.optionIds.includes(pick.optionId))
}

/** The groups offered with these picks, in order. */
export function shownModifierGroups(
  groups: readonly ProductModifierGroup[],
  picks: readonly Pick<ModifierSelection, 'groupId' | 'optionId'>[],
): ProductModifierGroup[] {
  return groups.filter((group) => modifierGroupShown(group, groups, picks))
}

/**
 * The picks with those in groups no longer offered taken out: un-picking
 * the wall takes the wall print with it. Earlier groups first, so a chain
 * clears in one pass.
 */
export function withoutHiddenPicks<P extends Pick<ModifierSelection, 'groupId' | 'optionId'>>(
  groups: readonly ProductModifierGroup[],
  picks: readonly P[],
): P[] {
  let kept = [...picks]
  for (const group of groups) {
    if (!modifierGroupShown(group, groups, kept)) kept = kept.filter((pick) => pick.groupId !== group.id)
  }
  return kept
}

/**
 * The picks a product's page opens with (AGL-4335): each choice marked
 * "Picked to start", up to its group's limit, leaving out any in a group
 * that those picks do not offer.
 */
export function startingModifierPicks(groups: readonly ProductModifierGroup[] | null | undefined): ModifierSelection[] {
  if (!groups?.length) return []
  const picks: ModifierSelection[] = []
  for (const group of groups) {
    if (modifierGroupIsWriteIn(group)) continue
    const starting = (group.options ?? []).filter((option) => option.startsPicked === true).slice(0, Math.max(1, group.max))
    for (const option of starting) picks.push({ groupId: group.id, optionId: option.id })
  }
  return withoutHiddenPicks(groups, picks)
}

/** The words that say what a hidden group goes with: "Wall print goes with Full wall or Half wall." */
function shownOnlyWithProblem(group: ProductModifierGroup, groups: readonly ProductModifierGroup[], productName?: string): string {
  const parent = groups.find((entry) => entry.id === group.showWhen?.groupId)
  const names = (parent?.options ?? [])
    .filter((option) => group.showWhen?.optionIds.includes(option.id))
    .map((option) => option.name)
  const choices = names.length ? names.join(' or ') : 'another choice'
  return `${group.name}${productName ? ` on ${productName}` : ''} goes with ${choices}.`
}

/** How a variant is named in a choice's price list, in the editor and in an import file. */
export function variantPriceLabel(variant: { options?: Record<string, string> }): string {
  const values = Object.values(variant.options ?? {}).filter(Boolean)
  return values.length ? values.join(' / ') : 'Default'
}

/** The product's groups, or none when they are missing or malformed. */
export function productModifierGroups(product: {
  modifierGroups?: unknown
}): ProductModifierGroup[] {
  const groups = product?.modifierGroups
  if (!Array.isArray(groups) || modifierGroupsProblem(groups)) return []
  return groups as ProductModifierGroup[]
}

/** Whether a group must be answered before the item can be added. */
export function modifierGroupRequired(group: ProductModifierGroup): boolean {
  return group.min > 0
}

/**
 * The groups the product's page on the website offers (AGL-4100): those
 * switched to "Show on the website". A register-only group is never sent to
 * a shopper, never asked of one and never priced on an online order.
 */
export function websiteModifierGroups(product: { modifierGroups?: unknown }): ProductModifierGroup[] {
  // A group waiting on one the website does not offer is never offered there either.
  const shown: ProductModifierGroup[] = []
  for (const group of productModifierGroups(product)) {
    if (group.online !== true) continue
    if (group.showWhen && !shown.some((entry) => entry.id === group.showWhen?.groupId)) continue
    shown.push(group)
  }
  return shown
}

/** Whether the website must ask a shopper a choice before the item goes in a cart. */
export function websiteModifiersRequired(product: { modifierGroups?: unknown }): boolean {
  return websiteModifierGroups(product).some(modifierGroupRequired)
}

/**
 * What one choice adds to one unit of the picked variant (AGL-4100): its
 * price on that variant where it has one, else its own price.
 */
export function modifierOptionPriceCents(
  option: Pick<ProductModifierOption, 'priceCents' | 'priceCentsByVariant'>,
  variantId?: string | null,
): number {
  if ((option as Pick<ProductModifierOption, 'quoted'>).quoted === true) return 0
  const byVariant = variantId ? option.priceCentsByVariant?.[variantId] : undefined
  return typeof byVariant === 'number' && Number.isFinite(byVariant) ? byVariant : option.priceCents
}

/** A line's chosen modifiers, priced. */
export interface ResolvedLineModifiers {
  ok: boolean
  /** The chosen modifiers, in group order; empty when not `ok`. */
  modifiers: OrderLineModifier[]
  /** What they add to one unit, in cents. */
  extraCents: number
  /** What to fix, when not `ok`. */
  error?: string
}

/** How {@link resolveLineModifiers} treats a quoted pick. */
export interface ResolveLineModifiersOptions {
  /**
   * Keep quoted picks (a staff quote, the product page's own check): they
   * add nothing and are priced elsewhere. Absent: a quoted pick is refused,
   * so no sale door sells it at $0.
   */
  allowQuoted?: boolean
  /** What a refused quoted pick says; the register's words when absent. */
  quotedProblem?: (optionName: string) => string
}

/** The picks a request names, as ids only, bounded; nothing for a value that is not a list. */
export function modifierSelectionFrom(raw: unknown): ModifierSelection[] {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, POS_MAX_MODIFIER_GROUPS * POS_MAX_MODIFIER_OPTIONS)
    .map((entry: any): ModifierSelection => {
      const pick: ModifierSelection = {
        groupId: String(entry?.groupId ?? ''),
        optionId: String(entry?.optionId ?? ''),
      }
      // A write-in's answer, bounded here and checked against its group when priced.
      const text = cleanWriteIn(entry?.text)
      if (text) pick.text = text
      return pick
    })
}

/** A pick as the order keeps it: a choice, or a write-in with its answer. */
function soldModifier(
  group: ProductModifierGroup,
  option: ProductModifierOption,
  variantId: string | null | undefined,
  text: string | undefined,
): OrderLineModifier {
  return {
    groupId: group.id,
    optionId: option.id,
    group: group.name,
    name: option.name,
    priceCents: modifierOptionPriceCents(option, variantId),
    ...(text ? { text } : {}),
    ...(group.nameOnOrder === true ? { nameOnOrder: true } : {}),
  }
}

/**
 * Prices a line's chosen modifiers from the PRODUCT, in group order, and
 * checks every group's minimum and maximum. Unknown ids, a repeated choice
 * and a group answered past its maximum are refused with what to fix.
 *
 * `variantId` is the variant the line sells (AGL-4100): a choice priced by
 * variant adds its price on that one. Without it every choice adds its own
 * `priceCents`, as it always did.
 */
export function resolveLineModifiers(
  product: { name?: string; modifierGroups?: unknown },
  raw: unknown,
  variantId?: string | null,
  options: ResolveLineModifiersOptions = {},
): ResolvedLineModifiers {
  const refuse = (error: string): ResolvedLineModifiers => ({
    ok: false,
    modifiers: [],
    extraCents: 0,
    error,
  })
  const groups = productModifierGroups(product)
  const picks = modifierSelectionFrom(raw)
  const seen = new Set<string>()
  for (const pick of picks) {
    const key = `${pick.groupId}:${pick.optionId}`
    if (seen.has(key)) return refuse(`A choice on ${product.name} was picked twice.`)
    seen.add(key)
    const group = groups.find((entry) => entry.id === pick.groupId)
    if (!group || !group.options.some((option) => option.id === pick.optionId)) {
      return refuse(`A choice on ${product.name} is no longer offered. Remove it and add it again.`)
    }
  }
  for (const group of groups) {
    // Only when: a pick in a group not offered with these picks is refused.
    if (!modifierGroupShown(group, groups, picks) && picks.some((pick) => pick.groupId === group.id)) {
      return refuse(shownOnlyWithProblem(group, groups, product.name))
    }
  }
  if (!options.allowQuoted) {
    // Priced in the quote, not here: never sold at $0.
    const quoted = quotedPicks(groups, picks)[0]
    if (quoted) return refuse((options.quotedProblem ?? quotedPickRegisterProblem)(quoted.name))
  }
  const modifiers: OrderLineModifier[] = []
  for (const group of groups) {
    // A group not offered is not asked: its minimum does not hold.
    if (!modifierGroupShown(group, groups, picks)) continue
    if (modifierGroupIsWriteIn(group)) {
      // A write-in (write-ins): its answer is checked, cleaned and kept.
      const option = group.options[0]
      const pick = picks.find((entry) => entry.groupId === group.id && entry.optionId === option.id)
      const problem = writeInProblem(group, pick?.text)
      if (problem) return refuse(`${problem} (${product.name})`)
      const text = cleanWriteIn(pick?.text, group)
      if (!text) {
        if (group.min > 0) return refuse(`Fill in ${group.name.toLowerCase()} for ${product.name}.`)
        continue
      }
      modifiers.push(soldModifier(group, option, variantId, text))
      continue
    }
    const chosen = group.options.filter((option) =>
      picks.some((pick) => pick.groupId === group.id && pick.optionId === option.id),
    )
    if (chosen.length < group.min) {
      return refuse(`Choose ${group.name.toLowerCase()} for ${product.name}.`)
    }
    if (chosen.length > group.max) {
      return refuse(`Choose at most ${group.max} for ${group.name.toLowerCase()} on ${product.name}.`)
    }
    for (const option of chosen) modifiers.push(soldModifier(group, option, variantId, undefined))
  }
  return {
    ok: true,
    modifiers,
    extraCents: modifiers.reduce((sum, modifier) => sum + modifier.priceCents, 0),
  }
}

/**
 * {@link resolveLineModifiers} for a sale made online (AGL-4100): only the
 * groups shown on the website are offered, asked or priced. A register-only
 * group, required or not, is not the shopper's to answer.
 */
export function resolveWebsiteLineModifiers(
  product: { name?: string; modifierGroups?: unknown },
  raw: unknown,
  variantId?: string | null,
): ResolvedLineModifiers {
  return resolveLineModifiers(
    { name: product.name, modifierGroups: websiteModifierGroups(product) },
    raw,
    variantId,
    { quotedProblem: quotedPickWebsiteProblem },
  )
}

/**
 * The modifiers a PAID line names, for its order record (AGL-4100): every
 * pick the product still offers, in group order, priced as it is now, with no
 * minimum or maximum asked. The money was taken when the sale was priced;
 * a choice the merchant removed since is left off the record, never a reason
 * to lose the order.
 */
export function soldLineModifiers(
  product: { modifierGroups?: unknown },
  raw: unknown,
  variantId?: string | null,
): OrderLineModifier[] {
  const groups = productModifierGroups(product)
  const picks = withoutHiddenPicks(groups, modifierSelectionFrom(raw))
  const modifiers: OrderLineModifier[] = []
  for (const group of groups) {
    const writeIn = modifierGroupIsWriteIn(group)
    for (const option of group.options) {
      const pick = picks.find((entry) => entry.groupId === group.id && entry.optionId === option.id)
      if (!pick) continue
      const text = writeIn ? cleanWriteIn(pick.text, group) : undefined
      if (writeIn && !text) continue
      modifiers.push(soldModifier(group, option, variantId, text))
    }
  }
  return modifiers
}

/**
 * What a shopper is told about a cart line whose add-ons no longer answer
 * the product (AGL-4100): the resolver's reason, and how to put it right.
 */
export function cartLineModifierProblem(error: string | undefined): string {
  const reason = String(error ?? '').trim() || 'The choices on this item have changed.'
  return /Remove it and add it again/.test(reason)
    ? reason
    : `${reason} Remove it and add it again from its page.`
}

/** The picks a priced line keeps: ids only, in the product's group order. */
export function modifierSelectionOf(
  modifiers: readonly (Pick<OrderLineModifier, 'groupId' | 'optionId'> & { text?: string })[],
): ModifierSelection[] {
  return modifiers.map((modifier) => ({
    groupId: modifier.groupId,
    optionId: modifier.optionId,
    ...(modifier.text ? { text: modifier.text } : {}),
  }))
}

/**
 * The picks as one metadata value (AGL-4100), for a payment processor that
 * holds strings only: `[["group","option"],…]`. Empty for no picks.
 */
export function encodeModifierSelection(selection: readonly ModifierSelection[] | undefined): string {
  if (!selection?.length) return ''
  // A write-in's answer rides as a third entry: `[["group","option","For Sam"],…]`.
  return JSON.stringify(
    selection.map((pick) => (pick.text ? [pick.groupId, pick.optionId, pick.text] : [pick.groupId, pick.optionId])),
  )
}

/** {@link encodeModifierSelection} read back; nothing for a value it did not write. */
export function decodeModifierSelection(value: unknown): ModifierSelection[] {
  if (typeof value !== 'string' || !value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (pair): pair is [string, string, unknown?] =>
          Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string',
      )
      .slice(0, POS_MAX_MODIFIER_GROUPS * POS_MAX_MODIFIER_OPTIONS)
      .map(([groupId, optionId, typed]) => {
        const text = cleanWriteIn(typed)
        return text ? { groupId, optionId, text } : { groupId, optionId }
      })
  } catch {
    return []
  }
}

/** A modifier as {@link modifierLineText} reads it. */
export type PrintedModifier = Pick<OrderLineModifier, 'name'> &
  Partial<Pick<OrderLineModifier, 'group' | 'text' | 'nameOnOrder'>>

/**
 * How one modifier prints on a line: its name (`Oat milk`), its group and
 * name when the group asks for it (`Size: M`), or a write-in's name
 * and answer (`Engraving: For Sam`).
 */
export function modifierLineText(modifier: PrintedModifier): string {
  if (modifier.text) return `${modifier.group || modifier.name}: ${modifier.text}`
  if (modifier.nameOnOrder && modifier.group) return `${modifier.group}: ${modifier.name}`
  return modifier.name
}

/** The label a line prints: the variant, then each modifier (`Large / Oat milk, Extra shot`). */
export function lineLabelWithModifiers(variantLabel: string | undefined, modifiers: readonly PrintedModifier[]): string {
  const added = modifiers.map(modifierLineText).join(', ')
  return [variantLabel, added].filter(Boolean).join(' / ')
}

/** Two lines merge only when they are the same item with the same choices. */
export function modifierSelectionKey(selection: readonly ModifierSelection[] | undefined): string {
  return [...(selection ?? [])]
    .map((pick) => (pick.text ? `${pick.groupId}:${pick.optionId}=${pick.text}` : `${pick.groupId}:${pick.optionId}`))
    .sort()
    .join('|')
}
