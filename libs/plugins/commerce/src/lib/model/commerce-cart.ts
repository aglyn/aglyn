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

/**
 * Cart v1 (AGL-293): a server-backed cart doc at
 * `hosts/{hostId}/carts/{cartId}`, keyed by an httpOnly cookie. Lines
 * store only ids + quantity — display data and prices resolve from the
 * product docs at read/checkout time, so a stale cart can never charge
 * a stale price. Pure helpers; the cart API owns I/O.
 */

import { lineExtensionKey, type CartLineExtension } from './line-extensions'
import { modifierSelectionKey, type ModifierSelection } from './product-modifiers'

export interface CartLine {
  productId: string
  /** Absent = the product's default variant. */
  variantId?: string
  quantity: number
  /**
   * The day the shopper chose to use a check-in item (AGL-4043),
   * `YYYY-MM-DD` on the store's calendar. Absent: the day they buy. Two
   * different days of one pass are two lines.
   */
  useDayKey?: string
  /**
   * The add-ons the shopper chose on the product's page (AGL-4100), ids
   * only, in the product's group order: priced from the product on every
   * read and at checkout, never stored with a price. Absent: none. The same
   * product with different choices is a different line.
   */
  modifiers?: ModifierSelection[]
  /**
   * Records other plugins keep about this line (AGL-4289): a shopper's
   * design, say. References only; what they show is answered by the owning
   * plugin on every read. The same product with a different design is a
   * different line.
   */
  extensions?: CartLineExtension[]
}

/** `hosts/{hostId}/carts/{cartId}` doc. */
export interface HostCart {
  lines: CartLine[]
  /** Storefront customer once signed in (AGL-294 merge). */
  customerId?: string
  updatedAtMs?: number
  createdAtMs?: number
}

export const CART_MAX_LINES = 50
/**
 * The most of one line a shopper can buy online (AGL-4205): 9,999, the same
 * ceiling a quote line has (`QUOTE_MAX_QUANTITY`). It was 99, which stopped a
 * print shop's 100-, 250- and 500-piece apparel orders at the product page.
 */
export const CART_MAX_QUANTITY = 9_999

/**
 * One cart line's identity: product, variant, use day and add-ons
 * (AGL-4100). A line with no add-ons keeps the key it always had, so a cart
 * stored before add-ons were sold online reads, merges and removes as it did.
 */
export function cartLineKey(
  line: Pick<CartLine, 'productId' | 'variantId' | 'useDayKey' | 'modifiers' | 'extensions'>,
): string {
  const base = `${line.productId}:${line.variantId ?? ''}:${line.useDayKey ?? ''}`
  const choices = modifierSelectionKey(line.modifiers)
  const keyed = choices ? `${base}:${choices}` : base
  // A line with no extensions keeps the key it always had (AGL-4289).
  const extensions = lineExtensionKey(line.extensions)
  return extensions ? `${keyed}#${extensions}` : keyed
}

const lineKey = cartLineKey

/**
 * A line quantity, coerced to a whole finite number (AGL-2285).
 *
 * `Math.round(line.quantity)` was the whole sanitiser, and `Math.round(NaN)` is
 * `NaN` — which then walked past the guard below, because `NaN <= 0` is
 * `false`. A cart line with `quantity: NaN` (a legal Firestore double) was
 * stored, and from there `cartCount` reported `NaN` in the mini-cart badge and
 * `cart-checkout.ts` computed `itemsCents`, the platform fee and the Stripe
 * `line_items[n][quantity]` as `NaN` too — so Stripe 400s and the shopper
 * cannot check out AT ALL until they find the poisoned line and remove it.
 *
 * Answering 0 is what makes the existing `<= 0` guard do its job: an
 * unusable quantity removes the line (or refuses to add one) rather than
 * writing a value nothing downstream can compare against. The same lesson as
 * AGL-2229 one collection over — `Math.max`/`Math.min`/`Math.round` propagate
 * `NaN`, they do not discard it.
 */
function wholeQuantity(value: unknown): number {
  const quantity = Math.round(Number(value ?? 0))
  return Number.isFinite(quantity) ? quantity : 0
}

/**
 * Adds/merges a line (quantities accumulate), clamped to per-line and
 * line-count caps. Quantity ≤ 0 removes the line.
 */
export function upsertCartLine(
  cart: Pick<HostCart, 'lines'>,
  line: CartLine,
  mode: 'add' | 'set' = 'add',
): CartLine[] {
  const quantity = wholeQuantity(line.quantity)
  const key = lineKey(line)
  const existing = cart.lines.find((item) => lineKey(item) === key)
  if (!existing) {
    if (quantity <= 0) return cart.lines
    if (cart.lines.length >= CART_MAX_LINES) return cart.lines
    return [
      ...cart.lines,
      { ...line, quantity: Math.min(CART_MAX_QUANTITY, quantity) },
    ]
  }
  // The STORED side is coerced too (AGL-2285): a line written before this
  // guard, or by any other writer, can still hold a non-finite quantity, and
  // adding to it would carry that forward forever.
  const nextQuantity =
    mode === 'add' ? wholeQuantity(existing.quantity) + quantity : quantity
  if (nextQuantity <= 0) {
    return cart.lines.filter((item) => lineKey(item) !== key)
  }
  return cart.lines.map((item) =>
    lineKey(item) === key
      ? { ...item, quantity: Math.min(CART_MAX_QUANTITY, nextQuantity) }
      : item,
  )
}

export function removeCartLine(
  cart: Pick<HostCart, 'lines'>,
  line: Pick<CartLine, 'productId' | 'variantId' | 'useDayKey' | 'modifiers' | 'extensions'>,
): CartLine[] {
  const key = lineKey(line)
  return cart.lines.filter((item) => lineKey(item) !== key)
}

/** Total units across lines (the mini-cart badge). */
export function cartCount(cart: Pick<HostCart, 'lines'> | undefined): number {
  // Coerced per line (AGL-2285) so one stored `NaN` cannot make the badge read
  // `NaN` for a cart that otherwise has real items in it.
  return (cart?.lines ?? []).reduce(
    (sum, line) => sum + wholeQuantity(line?.quantity),
    0,
  )
}

/**
 * Merges a guest cart into a customer cart on sign-in (AGL-294):
 * quantities accumulate per line, capped as usual.
 */
export function mergeCarts(
  customerCart: Pick<HostCart, 'lines'>,
  guestCart: Pick<HostCart, 'lines'>,
): CartLine[] {
  let lines = [...customerCart.lines]
  for (const line of guestCart.lines) {
    lines = upsertCartLine({ lines }, line, 'add')
  }
  return lines
}
