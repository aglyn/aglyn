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
  adjustVariantInventory,
  appliedVariantInventoryDelta,
  canPurchase,
  commerceSlug,
  expandVariantMatrix,
  findVariant,
  isLowStock,
  liftLegacyProduct,
  matchesCollection,
  productInventory,
  productPriceRange,
  registersWithinCap,
  renameProductOptions,
  resolveCheckoutBillingMode,
  soldBySubscriptionOnly,
  subscriptionNotInCartMessage,
  stockTrackingApplies,
  transferVariantInventory,
  validateCollection,
  validateProduct,
  variantCombinationCount,
  variantMatrixProblem,
  type HostCollection,
  type HostProduct,
} from './commerce'

function product(overrides: Partial<HostProduct> = {}): HostProduct {
  return {
    name: 'Front Brake Pads',
    slug: 'front-brake-pads',
    type: 'physical',
    status: 'active',
    variants: [{ id: 'default', priceUsd: 25 }],
    ...overrides,
  }
}

describe('commerceSlug', () => {
  it('kebab-cases and strips diacritics/symbols', () => {
    expect(commerceSlug('Öhlins Shock — 46mm!')).toBe('ohlins-shock-46mm')
  })
  it('trims leading/trailing dashes', () => {
    expect(commerceSlug('  --Sale!--  ')).toBe('sale')
  })
})

describe('expandVariantMatrix', () => {
  it('returns a single default combo without options', () => {
    expect(expandVariantMatrix(undefined)).toEqual([{}])
    expect(expandVariantMatrix([])).toEqual([{}])
  })
  it('builds the cartesian product', () => {
    const combos = expandVariantMatrix([
      { name: 'Size', values: ['S', 'M'] },
      { name: 'Color', values: ['Red', 'Blue'] },
    ])
    expect(combos).toHaveLength(4)
    expect(combos).toContainEqual({ Size: 'M', Color: 'Blue' })
  })
  it('caps at the variant ceiling', () => {
    const many = Array.from({ length: 30 }, (_, index) => `v${index}`)
    const combos = expandVariantMatrix([
      { name: 'A', values: many },
      { name: 'B', values: many },
    ])
    expect(combos.length).toBeLessThanOrEqual(100)
  })
})

/*
 * Past the 100-variant ceiling (AGL-4100): a canopy sold by size, frame and
 * print colour makes more combinations than a product holds. The count is
 * said, never built, and the way out is named — the choices that need no
 * stock of their own are add-ons.
 */
describe('more combinations than a product holds (AGL-4100)', () => {
  const canopy = [
    { name: 'Size', values: ['10x10', '10x15', '10x20', '20x20', '20x30'] },
    { name: 'Frame', values: ['Steel', 'Aluminum', 'Heavy duty', 'Hex', 'Pop-up'] },
    { name: 'Print', values: ['None', 'One color', 'Two colors', 'Full color', 'Dye sublimation', 'Logo only'] },
  ]

  it('counts the combinations without building them', () => {
    expect(variantCombinationCount(undefined)).toBe(1)
    expect(variantCombinationCount([{ name: 'Size', values: ['S', 'M'] }, { name: '', values: ['x'] }])).toBe(2)
    expect(variantCombinationCount(canopy)).toBe(150)
  })

  it('says how many, and points to add-ons', () => {
    expect(variantMatrixProblem(canopy.slice(0, 2))).toBeNull()
    expect(variantMatrixProblem([{ name: 'Size', values: Array.from({ length: 25 }, (_, at) => `s${at}`) }, { name: 'Color', values: ['a', 'b', 'c', 'd'] }])).toBeNull()
    const problem = variantMatrixProblem(canopy)
    expect(problem).toContain('150 combinations')
    expect(problem).toContain('at most 100')
    expect(problem).toContain('Add-ons')
  })
})

describe('findVariant / productPriceRange / productInventory', () => {
  const multi = product({
    options: [{ name: 'Size', values: ['S', 'M'] }],
    variants: [
      { id: 's', options: { Size: 'S' }, priceUsd: 20, inventory: 3 },
      { id: 'm', options: { Size: 'M' }, priceUsd: 30, inventory: null },
    ],
  })
  it('matches exact option selections only', () => {
    expect(findVariant(multi, { Size: 'M' })?.id).toBe('m')
    expect(findVariant(multi, { Size: 'L' })).toBeUndefined()
    expect(findVariant(multi, {})).toBeUndefined()
  })
  it('computes the price range', () => {
    expect(productPriceRange(multi)).toEqual([20, 30])
    expect(productPriceRange({ variants: [] })).toEqual([0, 0])
  })
  it('sums only tracked inventory, null when all untracked', () => {
    expect(productInventory(multi)).toBe(3)
    expect(
      productInventory({ variants: [{ id: 'x', priceUsd: 1 }] }),
    ).toBeNull()
  })
})

describe('matchesCollection', () => {
  const smart: HostCollection = {
    name: 'Under $50',
    slug: 'under-50',
    mode: 'smart',
    rules: [
      { field: 'priceUsd', op: 'lt', value: 50 },
      { field: 'tag', op: 'eq', value: 'brakes' },
    ],
  }
  it('applies AND semantics by default', () => {
    expect(matchesCollection(product({ tags: ['brakes'] }), smart)).toBe(true)
    expect(matchesCollection(product({ tags: [] }), smart)).toBe(false)
  })
  it('applies OR semantics when matchAll is false', () => {
    expect(
      matchesCollection(product({ tags: [] }), { ...smart, matchAll: false }),
    ).toBe(true)
  })
  it('never matches draft or deleted products', () => {
    expect(
      matchesCollection(product({ status: 'draft', tags: ['brakes'] }), smart),
    ).toBe(false)
    expect(
      matchesCollection(
        product({ deletedAt: 1, tags: ['brakes'] }),
        smart,
      ),
    ).toBe(false)
  })
  it('answers manual collections from productIds', () => {
    const manual: HostCollection = {
      name: 'Featured',
      slug: 'featured',
      mode: 'manual',
      productIds: ['p1'],
    }
    expect(matchesCollection(product(), manual, 'p1')).toBe(true)
    expect(matchesCollection(product(), manual, 'p2')).toBe(false)
  })
})

describe('liftLegacyProduct', () => {
  it('lifts a Commerce Starter doc into a default variant', () => {
    const lifted = liftLegacyProduct({
      name: 'Sticker pack',
      priceUsd: 5,
      inventory: 10,
    })
    expect(lifted.variants).toEqual([
      { id: 'default', priceUsd: 5, inventory: 10 },
    ])
    expect(lifted.slug).toBe('sticker-pack')
    expect(lifted.status).toBe('active')
  })
  it('passes catalog-shaped docs through unchanged', () => {
    const shaped = product()
    expect(liftLegacyProduct(shaped)).toBe(shaped)
  })
})

describe('validateProduct', () => {
  it('accepts a minimal valid product', () => {
    expect(validateProduct(product())).toBeNull()
  })
  it('rejects bad slugs, empty variants, dup ids/skus, bad prices', () => {
    expect(validateProduct(product({ slug: 'Bad Slug' }))).toMatch(/Slug/)
    expect(validateProduct(product({ variants: [] }))).toMatch(/variant/)
    expect(
      validateProduct(
        product({
          variants: [
            { id: 'a', priceUsd: 1 },
            { id: 'a', priceUsd: 2 },
          ],
        }),
      ),
    ).toMatch(/unique/)
    expect(
      validateProduct(
        product({
          variants: [
            { id: 'a', priceUsd: 1, sku: 'X' },
            { id: 'b', priceUsd: 2, sku: 'X' },
          ],
        }),
      ),
    ).toMatch(/SKU/)
    expect(
      validateProduct(product({ variants: [{ id: 'a', priceUsd: -1 }] })),
    ).toMatch(/zero or more/)
    expect(
      validateProduct(product({ variants: [{ id: 'a', priceUsd: 20000 }] })),
    ).toMatch(/capped/)
  })
  it('rejects compare-at at or below price', () => {
    expect(
      validateProduct(
        product({
          variants: [{ id: 'a', priceUsd: 10, compareAtPriceUsd: 10 }],
        }),
      ),
    ).toMatch(/Compare-at/)
  })
})

describe('renameProductOptions (AGL-3066)', () => {
  const sized = product({
    options: [
      { name: 'Size', values: ['S', 'M'] },
      { name: 'Color', values: ['Red', 'Blue'] },
    ],
    variants: [
      { id: 'v-s-red', options: { Size: 'S', Color: 'Red' }, priceUsd: 20, sku: 'TEE-S-R', inventory: 4 },
      { id: 'v-m-blue', options: { Size: 'M', Color: 'Blue' }, priceUsd: 24, compareAtPriceUsd: 30, weightGrams: 180 },
    ],
  })

  it('moves each selection to the new name and keeps every variant as it was', () => {
    const renamed = renameProductOptions(sized, [null, 'Colour'])
    expect(renamed.options).toEqual([
      { name: 'Size', values: ['S', 'M'] },
      { name: 'Colour', values: ['Red', 'Blue'] },
    ])
    expect(renamed.variants).toEqual([
      { id: 'v-s-red', options: { Size: 'S', Colour: 'Red' }, priceUsd: 20, sku: 'TEE-S-R', inventory: 4 },
      { id: 'v-m-blue', options: { Size: 'M', Colour: 'Blue' }, priceUsd: 24, compareAtPriceUsd: 30, weightGrams: 180 },
    ])
    // A selection keeps its place, which is the order a variant is labeled in.
    expect(Object.keys(renamed.variants[0].options ?? {})).toEqual(['Size', 'Colour'])
    expect(validateProduct({ ...sized, ...renamed })).toBeNull()
  })

  it('carries the selections through a name cleared and typed again', () => {
    const cleared = renameProductOptions(sized, ['', null])
    const typed = renameProductOptions({ ...sized, ...cleared }, ['Fit', null])
    expect(typed.variants.map((variant) => [variant.id, variant.options, variant.priceUsd])).toEqual([
      ['v-s-red', { Fit: 'S', Color: 'Red' }, 20],
      ['v-m-blue', { Fit: 'M', Color: 'Blue' }, 24],
    ])
  })

  it('moves nothing while two options share a name, and loses nothing once they differ', () => {
    const duplicate = renameProductOptions(sized, [null, 'Size'])
    expect(duplicate.options?.map((option) => option.name)).toEqual(['Size', 'Size'])
    expect(duplicate.variants).toBe(sized.variants)
    expect(validateProduct({ ...sized, ...duplicate })).toMatch(/its own name/)

    const apart = renameProductOptions({ ...sized, ...duplicate }, [null, 'Shade'])
    expect(apart.variants.map((variant) => variant.options)).toEqual([
      { Size: 'S', Shade: 'Red' },
      { Size: 'M', Shade: 'Blue' },
    ])
    expect(validateProduct({ ...sized, ...apart })).toBeNull()
  })

  it('leaves a selection no option holds as it is', () => {
    const stale = product({
      options: [{ name: 'Size', values: ['S'] }],
      variants: [{ id: 'v1', options: { Size: 'S', Material: 'Cotton' }, priceUsd: 10 }],
    })
    expect(renameProductOptions(stale, ['Fit']).variants[0].options).toEqual({ Fit: 'S', Material: 'Cotton' })
  })
})

describe('inventory (AGL-281)', () => {
  const tracked = product({
    variants: [
      { id: 'a', priceUsd: 10, inventory: 2 },
      { id: 'b', priceUsd: 12, inventory: 0 },
      { id: 'c', priceUsd: 14 },
    ],
  })

  it('allows untracked, denies exhausted, backorder overrides', () => {
    expect(canPurchase(tracked, 'a', 2)).toBe(true)
    expect(canPurchase(tracked, 'a', 3)).toBe(false)
    expect(canPurchase(tracked, 'b')).toBe(false)
    expect(canPurchase(tracked, 'c')).toBe(true)
    expect(canPurchase({ ...tracked, oversellPolicy: 'backorder' }, 'b')).toBe(
      true,
    )
    expect(canPurchase(tracked, 'missing')).toBe(false)
    // No variantId = default (first) variant.
    expect(canPurchase(tracked, undefined)).toBe(true)
  })

  it('adjustVariantInventory floors at zero and skips untracked', () => {
    const sold = adjustVariantInventory(tracked, 'a', -3)
    expect(sold.find((v: any) => v.id === 'a').inventory).toBe(0)
    const restocked = adjustVariantInventory(tracked, 'b', 5)
    expect(restocked.find((v: any) => v.id === 'b').inventory).toBe(5)
    const untouched = adjustVariantInventory(tracked, 'c', -1)
    expect(untouched.find((v: any) => v.id === 'c').inventory).toBeUndefined()
  })

  /**
   * WHAT THE FLOOR ABSORBED (AGL-2149). The clamp above is not a rounding
   * detail: on a backorder product it swallows the overshoot silently, and a
   * reversal that read the requested `-3` back would invent three units nobody
   * has. This is the number a reversal must read instead.
   */
  it('appliedVariantInventoryDelta reports what the floor let through', () => {
    // Requested -3 against 2 in stock: only 2 could leave.
    expect(appliedVariantInventoryDelta(tracked, 'a', -3)).toBe(-2)
    // The whole decrement absorbed — 0 in stock, nothing to give up.
    expect(appliedVariantInventoryDelta(tracked, 'b', -3)).toBe(0)
    // Nothing clamped: the applied delta IS the requested one.
    expect(appliedVariantInventoryDelta(tracked, 'a', -2)).toBe(-2)
    expect(appliedVariantInventoryDelta(tracked, 'b', 5)).toBe(5)
    // Untracked and unknown variants move nothing.
    expect(appliedVariantInventoryDelta(tracked, 'c', -1)).toBe(0)
    expect(appliedVariantInventoryDelta(tracked, 'missing', -1)).toBe(0)
  })

  it('appliedVariantInventoryDelta reads the location bucket the clamp applies to', () => {
    const multiLocation = product({
      variants: [
        {
          id: 'a',
          priceUsd: 10,
          inventory: 5,
          inventoryByLocation: { main: 3, store: 2 },
        },
      ],
    })
    expect(appliedVariantInventoryDelta(multiLocation, 'a', -2, 'main')).toBe(-2)
    // The bucket holds 3, not the flat 5, so a -4 against `main` moves 3.
    expect(appliedVariantInventoryDelta(multiLocation, 'a', -4, 'main')).toBe(-3)
    // …and it agrees with what the writer actually produces.
    const adjusted = adjustVariantInventory(multiLocation, 'a', -4, 'main')
    expect(adjusted[0].inventoryByLocation).toEqual({ main: 0, store: 2 })
  })

  it('adjusts per-location buckets and re-sums the flat total (AGL-286)', () => {
    const multiLocation = product({
      variants: [
        {
          id: 'a',
          priceUsd: 10,
          inventory: 5,
          inventoryByLocation: { main: 3, store: 2 },
        },
      ],
    })
    const adjusted = adjustVariantInventory(multiLocation, 'a', -2, 'main')
    expect(adjusted[0].inventoryByLocation).toEqual({ main: 1, store: 2 })
    expect(adjusted[0].inventory).toBe(3)
  })

  it('transfers between locations without changing the total', () => {
    const multiLocation = product({
      variants: [
        {
          id: 'a',
          priceUsd: 10,
          inventory: 5,
          inventoryByLocation: { main: 3, store: 2 },
        },
      ],
    })
    const moved = transferVariantInventory(multiLocation, 'a', 'main', 'store', 99)
    expect(moved[0].inventoryByLocation).toEqual({ main: 0, store: 5 })
    // Untracked variants and empty sources are no-ops.
    const untouched = transferVariantInventory(
      product(),
      'default',
      'x',
      'y',
      1,
    )
    expect(untouched[0].inventoryByLocation).toBeUndefined()
  })

  it('isLowStock compares tracked totals to the threshold', () => {
    expect(isLowStock({ ...tracked, lowStockThreshold: 2 })).toBe(true)
    expect(isLowStock({ ...tracked, lowStockThreshold: 1 })).toBe(false)
    expect(isLowStock(tracked)).toBe(false)
    // Fully untracked products never alert.
    expect(
      isLowStock({
        variants: [{ id: 'x', priceUsd: 1 }],
        lowStockThreshold: 5,
      }),
    ).toBe(false)
  })
})

describe('validateCollection', () => {
  it('accepts manual and rule-complete smart collections', () => {
    expect(
      validateCollection({
        name: 'Featured',
        slug: 'featured',
        mode: 'manual',
      }),
    ).toBeNull()
    expect(
      validateCollection({
        name: 'Cheap',
        slug: 'cheap',
        mode: 'smart',
        rules: [{ field: 'priceUsd', op: 'lt', value: 10 }],
      }),
    ).toBeNull()
  })
  it('rejects smart collections without rules', () => {
    expect(
      validateCollection({ name: 'X', slug: 'x', mode: 'smart', rules: [] }),
    ).toMatch(/rule/)
  })
})

describe('registersWithinCap (AGL-482)', () => {
  const reg = (id: string, sec: number) => ({
    $id: id,
    createdAt: { toMillis: () => sec * 1000 },
  })

  it('keeps the oldest N registers by creation order', () => {
    const registers = [reg('c', 3), reg('a', 1), reg('b', 2)]
    expect([...registersWithinCap(registers, 2)]).toEqual(['a', 'b'])
    expect([...registersWithinCap(registers, 1)]).toEqual(['a'])
  })

  it('returns all when cap covers the count (and for Infinity)', () => {
    const registers = [reg('a', 1), reg('b', 2)]
    expect(registersWithinCap(registers, 2).size).toBe(2)
    expect(registersWithinCap(registers, 5).size).toBe(2)
    expect(registersWithinCap(registers, Infinity).size).toBe(2)
  })

  it('excludes everything when the cap is 0', () => {
    expect(registersWithinCap([reg('a', 1)], 0).size).toBe(0)
  })

  it('breaks ties by id so the ranking is stable', () => {
    const registers = [reg('b', 1), reg('a', 1)]
    expect([...registersWithinCap(registers, 1)]).toEqual(['a'])
  })

  it('treats a missing createdAt as oldest (0)', () => {
    const registers = [reg('new', 5), { $id: 'legacy' } as any]
    expect([...registersWithinCap(registers, 1)]).toEqual(['legacy'])
  })
})

describe('soldBySubscriptionOnly (AGL-4280)', () => {
  const monthly = { interval: 'month' as const }

  it('is true only for recurring billing with no one-time choice', () => {
    expect(soldBySubscriptionOnly({ subscription: monthly } as any)).toBe(true)
    expect(soldBySubscriptionOnly({ subscription: monthly, subscriptionOptional: true } as any)).toBe(false)
    expect(soldBySubscriptionOnly({})).toBe(false)
    expect(soldBySubscriptionOnly(null)).toBe(false)
  })

  it('names the product in a plain refusal', () => {
    expect(subscriptionNotInCartMessage('Monthly program')).toBe(
      '"Monthly program" is a subscription. Subscribe from its page.',
    )
    expect(subscriptionNotInCartMessage('')).toBe('"This product" is a subscription. Subscribe from its page.')
  })
})

describe('resolveCheckoutBillingMode (AGL-545)', () => {
  const monthly = { interval: 'month' as const }

  it('is always payment without a subscription, whatever is requested', () => {
    expect(resolveCheckoutBillingMode({}, undefined)).toBe('payment')
    expect(resolveCheckoutBillingMode({}, 'subscribe')).toBe('payment')
    expect(resolveCheckoutBillingMode({}, 'once')).toBe('payment')
  })

  it('ignores the request on subscription-only products', () => {
    const only = { subscription: monthly }
    expect(resolveCheckoutBillingMode(only, undefined)).toBe('subscription')
    expect(resolveCheckoutBillingMode(only, 'subscribe')).toBe('subscription')
    // A forged 'once' cannot buy a subscription product one-time.
    expect(resolveCheckoutBillingMode(only, 'once')).toBe('subscription')
  })

  it('honors the buyer choice on subscriptionOptional products', () => {
    const optional = { subscription: monthly, subscriptionOptional: true }
    expect(resolveCheckoutBillingMode(optional, 'subscribe')).toBe(
      'subscription',
    )
    expect(resolveCheckoutBillingMode(optional, 'once')).toBe('payment')
  })

  it('defaults optional products to one-time (matching the PDP)', () => {
    const optional = { subscription: monthly, subscriptionOptional: true }
    expect(resolveCheckoutBillingMode(optional, undefined)).toBe('payment')
    expect(resolveCheckoutBillingMode(optional, null)).toBe('payment')
    expect(resolveCheckoutBillingMode(optional, 'garbage')).toBe('payment')
  })

  it('treats subscriptionOptional without subscription as one-time', () => {
    expect(
      resolveCheckoutBillingMode({ subscriptionOptional: true }, 'subscribe'),
    ).toBe('payment')
  })
})

/**
 * Stock tracking is inert on a DIGITAL or SERVICE subscription-only product:
 * nothing decrements it on the initial charge (AGL-1732) or on any renewal,
 * so the console must stop offering the number rather than maintain a false
 * one (AGL-1744). A PHYSICAL subscription's cycles decrement since AGL-1750 —
 * each paid invoice mints an order and takes the box off the shelf — so
 * `type` became an input where AGL-1744 deliberately kept it out.
 *
 * Each case is asserted individually — a single `toBe(false)` on the
 * subscription-only shape would pass against a predicate that returned
 * `!product.subscription`, which is the wrong answer for "Both".
 */
describe('stockTrackingApplies (AGL-1744, AGL-1750)', () => {
  const monthly = { interval: 'month' } as const

  it('applies to a plain one-time product', () => {
    expect(stockTrackingApplies(product())).toBe(true)
    expect(stockTrackingApplies(product({ type: 'digital' }))).toBe(true)
  })

  it('does NOT apply to a digital or service subscription-only product', () => {
    expect(
      stockTrackingApplies(product({ type: 'digital', subscription: monthly })),
    ).toBe(false)
    expect(
      stockTrackingApplies(
        product({ type: 'service', subscription: { interval: 'year' } }),
      ),
    ).toBe(false)
    // Explicitly false is still subscription-only, not "Both".
    expect(
      stockTrackingApplies(
        product({
          type: 'digital',
          subscription: monthly,
          subscriptionOptional: false,
        }),
      ),
    ).toBe(false)
  })

  /**
   * The half that must keep working. A "Both" product genuinely sells
   * one-time — the cart only ever builds `mode: 'payment'`, and buy-now with
   * `billing: 'once'` records a plain order that decrements — so withdrawing
   * tracking here would delete a control that works.
   */
  it('DOES apply to a subscriptionOptional ("Both") product', () => {
    // Digital, so it is the "Both" half granting tracking here, never the
    // AGL-1750 physical rule.
    expect(
      stockTrackingApplies(
        product({
          type: 'digital',
          subscription: monthly,
          subscriptionOptional: true,
        }),
      ),
    ).toBe(true)
  })

  /**
   * AGL-1750: each paid cycle of a physical subscription mints an order and
   * decrements the variant, so the number the merchant sets is kept true —
   * the exact condition AGL-1744 said would relax this predicate.
   */
  it('DOES apply to a physical subscription-only product', () => {
    expect(
      stockTrackingApplies(
        product({ type: 'physical', subscription: monthly }),
      ),
    ).toBe(true)
    expect(
      stockTrackingApplies(
        product({ type: 'physical', subscription: { interval: 'year' } }),
      ),
    ).toBe(true)
  })

  /**
   * The predicate must not have moved the gate every other purchase path
   * shares. Pinned here because AGL-1744's whole risk was altering it as a
   * side effect.
   */
  it('leaves canPurchase untouched for one-time products', () => {
    const oneTime = product({
      variants: [
        { id: 'a', priceUsd: 10, inventory: 2 },
        { id: 'b', priceUsd: 12, inventory: 0 },
      ],
    })
    expect(canPurchase(oneTime, 'a', 2)).toBe(true)
    expect(canPurchase(oneTime, 'a', 3)).toBe(false)
    expect(canPurchase(oneTime, 'b')).toBe(false)
  })
})
