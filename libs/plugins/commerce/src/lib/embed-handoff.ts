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

import {
  registerEmbedHandoffAction,
  type EmbedHandoffActionDefinition,
  type EmbedHandoffContext,
  type EmbedHandoffPrepared,
} from '@aglyn/aglyn/plugin-manager/embed-handoff'
import type { DetailVariant, Detail } from './components/product-page-model'
import { findVariant } from './model/commerce'
import {
  MAX_WRITE_IN_LENGTH,
  modifierGroupIsWriteIn,
  modifierLineText,
  productModifierGroups,
  quotedPickWebsiteProblem,
  resolveLineModifiers,
  type ModifierSelection,
} from './model/product-modifiers'
import { addToCart } from './utils/add-to-cart'

/*==========================================
 * `cart.add`: AN EMBED PUTS ONE ITEM IN THE CART, ONCE THE SHOPPER TAPS.
 *
 * The embed names the product (it must be the one the block allows), the
 * variant by id or by its option values, and the product's website choices
 * and write-ins BY NAME, as the shop wrote them in the console: the embed
 * never needs an id. This turns names into ids against the product the
 * server answers, prices it from that answer for the sheet, and adds it
 * through the same path as the product page's own button, where the server
 * checks and prices the line again. Nothing the embed sends is a price.
 *
 *   { action: 'cart.add', payload: {
 *       productId: 'abc123',
 *       options: { Size: 'M' },            // or variantId: '…'
 *       quantity: 1,
 *       choices: { Fit: 'Youth' },         // a group's choice by name; an array for several
 *       writeIns: { Name: 'RIVERA', Number: '27', 'Kit #': '1042' } } }
 *=========================================*/

export const CART_ADD_ACTION = 'cart.add'

const MAX_QUANTITY = 99
const MAX_GROUPS = 20
const MAX_NAME = 80

export interface CartAddValue {
  productId: string
  variantId?: string
  options: Record<string, string>
  quantity: number
  choices: Record<string, string[]>
  writeIns: Record<string, string>
}

const str = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null

function readNamedStrings(
  raw: unknown,
  maxValue: number,
): Record<string, string> | null {
  if (raw === undefined) return {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > MAX_GROUPS) return null
  const out: Record<string, string> = {}
  for (const [key, value] of entries) {
    const name = str(key, MAX_NAME)
    const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : str(value, maxValue)
    if (!name || !text) return null
    out[name] = text
  }
  return out
}

/** Reads a `cart.add` payload. Pure: the product's own rules are checked in `prepare`. */
export function readCartAdd(
  payload: Record<string, unknown>,
  allowedProductId: string,
): { ok: true; value: CartAddValue } | { ok: false; error: 'not-allowed' | 'invalid' } {
  const productId = str(payload['productId'], 128)
  if (!productId) return { ok: false, error: 'invalid' }
  if (productId !== allowedProductId) return { ok: false, error: 'not-allowed' }
  const variantId = payload['variantId'] === undefined ? undefined : str(payload['variantId'], 128)
  if (variantId === null) return { ok: false, error: 'invalid' }
  const quantityRaw = payload['quantity'] ?? 1
  const quantity = typeof quantityRaw === 'number' ? quantityRaw : NaN
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return { ok: false, error: 'invalid' }
  const options = readNamedStrings(payload['options'], MAX_NAME)
  // Write-ins are cleaned and capped by the server against each group; this
  // only keeps a payload from carrying more than any group could take.
  const writeIns = readNamedStrings(payload['writeIns'], MAX_WRITE_IN_LENGTH * 4)
  const choicesRaw = payload['choices']
  let choices: Record<string, string[]> | null = {}
  if (choicesRaw !== undefined) {
    if (!choicesRaw || typeof choicesRaw !== 'object' || Array.isArray(choicesRaw)) choices = null
    else {
      const entries = Object.entries(choicesRaw as Record<string, unknown>)
      if (entries.length > MAX_GROUPS) choices = null
      for (const [key, value] of entries) {
        if (!choices) break
        const name = str(key, MAX_NAME)
        const list = (Array.isArray(value) ? value : [value]).map((entry) => str(entry, MAX_NAME))
        if (!name || !list.length || list.length > 20 || list.some((entry) => !entry)) choices = null
        else choices[name] = list as string[]
      }
    }
  }
  if (!options || !writeIns || !choices) return { ok: false, error: 'invalid' }
  return {
    ok: true,
    value: { productId, ...(variantId ? { variantId } : {}), options, quantity, choices, writeIns },
  }
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Turns the names a payload carries into the product's ids, or says, in the
 * shopper's words, what does not match. Exported for its spec.
 */
export function resolveCartAdd(
  value: CartAddValue,
  product: Detail,
): { ok: true; variant: DetailVariant; selection: ModifierSelection[] } | { ok: false; message: string } {
  let variant: DetailVariant | undefined
  if (value.variantId) variant = product.variants.find((entry) => entry.id === value.variantId)
  else if (Object.keys(value.options).length) {
    // Option names and values as the shop typed them, matched without case.
    const selections: Record<string, string> = {}
    for (const [name, picked] of Object.entries(value.options)) {
      const option = product.options.find((entry) => same(entry.name, name))
      const known = option?.values?.find((entry) => same(entry, picked))
      if (!option || !known) return { ok: false, message: `${product.name} doesn’t come in ${name} ${picked}.` }
      selections[option.name] = known
    }
    variant = findVariant({ variants: product.variants as never }, selections) as DetailVariant | undefined
  } else if (product.variants.length === 1) variant = product.variants[0]
  if (!variant) return { ok: false, message: `Choose which ${product.name} you want on its product page.` }
  if (variant.soldOut) return { ok: false, message: `${product.name} is sold out in that choice.` }
  if (variant.priceUsd === null) return { ok: false, message: `${product.name} isn’t for sale yet.` }
  if (variant.asksUseDate) return { ok: false, message: `Choose the day for ${product.name} on its product page.` }

  // The product route sends only the groups shown on the website, without
  // their `online` flag, so they are read as delivered — as the product page
  // reads them — never filtered again here.
  const groups = productModifierGroups(product)
  const selection: ModifierSelection[] = []
  for (const [name, picks] of Object.entries(value.choices)) {
    const group = groups.find((entry) => same(entry.name, name) && !modifierGroupIsWriteIn(entry))
    if (!group) return { ok: false, message: `${product.name} has no choice called ${name}.` }
    for (const pick of picks) {
      const option = group.options.find((entry) => same(entry.name, pick))
      if (!option) return { ok: false, message: `${name} has no choice called ${pick}.` }
      selection.push({ groupId: group.id, optionId: option.id })
    }
  }
  for (const [name, text] of Object.entries(value.writeIns)) {
    const group = groups.find((entry) => same(entry.name, name) && modifierGroupIsWriteIn(entry))
    const option = group?.options[0]
    if (!group || !option) return { ok: false, message: `${product.name} has no write-in called ${name}.` }
    selection.push({ groupId: group.id, optionId: option.id, text })
  }
  return { ok: true, variant, selection }
}

const usd = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100)

async function prepareCartAdd(raw: unknown, context: EmbedHandoffContext): Promise<EmbedHandoffPrepared> {
  const value = raw as CartAddValue
  const response = await fetch(
    `/api/commerce/product?hostId=${encodeURIComponent(context.hostId)}&productId=${encodeURIComponent(value.productId)}`,
  ).catch(() => null)
  const payload = response?.ok ? ((await response.json().catch(() => null)) as { product?: Detail } | null) : null
  const product = payload?.product
  if (!product) return { ok: false, error: 'failed', message: 'This item isn’t available right now.' }
  if (product.onlineOrdersPaused) {
    return { ok: false, error: 'failed', message: 'This shop isn’t taking online orders right now.' }
  }
  if (product.subscription && !product.subscriptionOptional) {
    return { ok: false, error: 'invalid', message: `${product.name} is sold as a subscription: subscribe on its product page.` }
  }
  const resolved = resolveCartAdd(value, product)
  if ('message' in resolved) return { ok: false, error: 'invalid', message: resolved.message }
  const { variant, selection } = resolved
  const priced = resolveLineModifiers(product, selection, variant.id, { quotedProblem: quotedPickWebsiteProblem })
  if (!priced.ok) return { ok: false, error: 'invalid', message: priced.error ?? 'These choices don’t fit this item.' }

  const unitCents = Math.round((variant.priceUsd ?? 0) * 100) + priced.extraCents
  const variantLabel = Object.values(variant.options ?? {}).join(' / ')
  const lines = [
    ...(variantLabel ? [variantLabel] : []),
    ...priced.modifiers.map((modifier) => modifierLineText(modifier)),
    ...(value.quantity > 1 ? [`Quantity: ${value.quantity}`] : []),
  ]
  return {
    ok: true,
    summary: {
      title: product.name,
      lines,
      priceLabel: usd(unitCents * value.quantity),
      confirmLabel: 'Add to cart',
    },
    commit: async () => {
      let refused = ''
      const added = await addToCart({
        hostId: context.hostId,
        siteFetch: context.siteFetch,
        productId: product.id,
        variantId: variant.id,
        quantity: value.quantity,
        modifiers: selection,
        item: { item_id: product.id, item_name: product.name, price: unitCents / 100, quantity: value.quantity },
        onRefused: (message) => {
          refused = message
        },
      })
      return added
        ? { ok: true, done: { cart: true } }
        : { ok: false, message: refused || 'It couldn’t be added to your cart. Try again.' }
    },
  }
}

export const CART_ADD_HANDOFF: EmbedHandoffActionDefinition = {
  pluginId: 'commerce',
  action: CART_ADD_ACTION,
  allowKind: 'products',
  read: readCartAdd,
  prepare: prepareCartAdd,
}

/** Called from the site entry, so the action is there wherever the commerce site code loads. */
export function registerCommerceEmbedHandoff(): void {
  registerEmbedHandoffAction(CART_ADD_HANDOFF)
}
