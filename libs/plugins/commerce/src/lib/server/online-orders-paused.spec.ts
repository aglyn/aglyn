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
 *
 * @jest-environment node
 */

import {
  type QueryFakeFirestore,
  queryFakeFirestore,
} from '@aglyn/tenant-data-admin/server/test-firestore-queries'
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore'

/*
 * PAUSE ONLINE ORDERS: a store-wide switch on `settings/store`. The product
 * page's data still answers, carrying `onlineOrdersPaused` so the page turns
 * its buy buttons off; every online sale door — Buy now, the cart's checkout,
 * adding to the cart and booking a stay — answers 409 `orders_paused` before
 * it holds or mints anything. A store with no such field sells as it did.
 */

let fake: QueryFakeFirestore

const mockOrg: any = {
  org: { id: 'org-1', plan: 'pro', subscriptionStatus: 'active', ownerUid: 'owner-1', slug: 'acme' },
}

jest.mock('@aglyn/tenant-data-admin', () => ({
  consentGroupForSite: async (hostId: string) => ({
    hostId,
    groupId: hostId,
    name: null,
    hostIds: [hostId],
    declared: false,
  }),
  firebaseAdmin: {
    app: () => ({ firestore: () => fake }),
    firestore: { FieldPath, FieldValue, Timestamp },
  },
  getOrgForHost: async () => mockOrg,
}))

import { cartHandler } from './cart'
import { cartCheckoutHandler } from './cart-checkout'
import { cartCookieName } from './cart-cookie'
import { checkoutHandler } from './checkout'
import { productHandler } from './product'
import { reserveHandler } from './reserve'

const HOST_ID = 'host-1'
const CART_ID = 'cart-1'
const PAUSED = { error: 'Online orders are paused for this store.', code: 'orders_paused' }

const fetchMock = jest.fn(async (url: any): Promise<any> => {
  const target = String(url)
  if (target.endsWith('/v1/checkout/sessions')) {
    return { ok: true, json: async () => ({ id: 'cs_test_1', url: 'https://checkout.stripe.com/pay/cs_test_1' }) }
  }
  throw new Error(`Unexpected fetch to ${target}`)
})

function seedStore(store: Record<string, unknown>) {
  fake = queryFakeFirestore()
  fake.seed(`hosts/${HOST_ID}`, { name: 'Acme' })
  fake.seed('profiles/owner-1', { stripeAccountId: 'acct_1', stripeChargesEnabled: true })
  fake.seed(`hosts/${HOST_ID}/settings/store`, { tax: { mode: 'none' }, ...store })
  fake.seed(`hosts/${HOST_ID}/products/mug`, {
    name: 'Mug',
    slug: 'mug',
    // A service, so no shipping plan joins the sale.
    type: 'service',
    status: 'active',
    deletedAt: null,
    variants: [{ id: 'default', priceUsd: 25, inventory: null }],
  })
}

async function call(
  handler: typeof productHandler,
  request: { method?: string; query?: Record<string, string>; body?: Record<string, unknown> },
) {
  const result = { status: 0, body: undefined as any }
  const res: any = {
    status(code: number) {
      result.status = code
      return res
    },
    json(body: unknown) {
      result.body = body
    },
    send(body: unknown) {
      result.body = body
    },
    setHeader: () => undefined,
    redirect: () => undefined,
    end: () => undefined,
  }
  await handler(
    {
      method: request.method ?? 'GET',
      query: request.query ?? {},
      body: request.body ?? {},
      headers: { host: 'shop.example.com' },
      cookies: { [cartCookieName(HOST_ID)]: CART_ID },
      socket: {},
    } as never,
    res,
  )
  return result
}

beforeAll(() => {
  ;(global as any).fetch = fetchMock
  process.env.STRIPE_SECRET_KEY = 'sk_test_not_a_real_key'
})

beforeEach(() => {
  fetchMock.mockClear()
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('the product page’s data', () => {
  it('still answers while paused, and says so', async () => {
    seedStore({ onlineOrdersPaused: true })
    const result = await call(productHandler, { query: { hostId: HOST_ID, slug: 'mug' } })
    expect(result.status).toBe(200)
    expect(result.body.product).toMatchObject({ id: 'mug', onlineOrdersPaused: true })
    expect(result.body.product.variants[0].priceUsd).toBe(25)
  })

  it('carries no flag for a store that never paused', async () => {
    seedStore({})
    const result = await call(productHandler, { query: { hostId: HOST_ID, slug: 'mug' } })
    expect(result.status).toBe(200)
    expect(result.body.product.onlineOrdersPaused).toBeUndefined()
  })
})

describe('adding to the cart', () => {
  it('is refused while paused, and stores nothing', async () => {
    seedStore({ onlineOrdersPaused: true })
    const result = await call(cartHandler, {
      method: 'POST',
      body: { hostId: HOST_ID, action: 'add', productId: 'mug', quantity: 1 },
    })
    expect(result.status).toBe(409)
    expect(result.body).toEqual(PAUSED)
    expect(fake.read(`hosts/${HOST_ID}/carts/${CART_ID}`)).toBeUndefined()
  })

  it('still lets a held line be lowered or removed while paused', async () => {
    seedStore({ onlineOrdersPaused: true })
    fake.seed(`hosts/${HOST_ID}/carts/${CART_ID}`, { lines: [{ productId: 'mug', quantity: 3 }] })
    const lowered = await call(cartHandler, {
      method: 'POST',
      body: { hostId: HOST_ID, action: 'set', productId: 'mug', quantity: 1 },
    })
    expect(lowered.status).toBe(200)
    const removed = await call(cartHandler, {
      method: 'POST',
      body: { hostId: HOST_ID, action: 'remove', productId: 'mug' },
    })
    expect(removed.status).toBe(200)
    expect(fake.read(`hosts/${HOST_ID}/carts/${CART_ID}`)?.['lines']).toEqual([])
  })

  it('works when the switch is off', async () => {
    seedStore({ onlineOrdersPaused: false })
    const result = await call(cartHandler, {
      method: 'POST',
      body: { hostId: HOST_ID, action: 'add', productId: 'mug', quantity: 1 },
    })
    expect(result.status).toBe(200)
  })
})

describe('Buy now', () => {
  it('is refused while paused, before any payment is started', async () => {
    seedStore({ onlineOrdersPaused: true })
    const result = await call(checkoutHandler, {
      method: 'POST',
      body: { hostId: HOST_ID, productId: 'mug', quantity: 1 },
    })
    expect(result.status).toBe(409)
    expect(result.body).toEqual(PAUSED)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sells when the store never paused', async () => {
    seedStore({})
    const result = await call(checkoutHandler, {
      method: 'POST',
      body: { hostId: HOST_ID, productId: 'mug', quantity: 1 },
    })
    expect(result.status).toBe(200)
  })
})

describe('the cart’s checkout', () => {
  it('is refused while paused, before any payment is started', async () => {
    seedStore({ onlineOrdersPaused: true })
    fake.seed(`hosts/${HOST_ID}/carts/${CART_ID}`, { lines: [{ productId: 'mug', quantity: 1 }] })
    const result = await call(cartCheckoutHandler, { method: 'POST', body: { hostId: HOST_ID } })
    expect(result.status).toBe(409)
    expect(result.body).toEqual(PAUSED)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('checks out when the switch is off', async () => {
    seedStore({ onlineOrdersPaused: false })
    fake.seed(`hosts/${HOST_ID}/carts/${CART_ID}`, { lines: [{ productId: 'mug', quantity: 1 }] })
    const result = await call(cartCheckoutHandler, { method: 'POST', body: { hostId: HOST_ID } })
    expect(result.status).toBe(200)
  })
})

describe('booking a stay', () => {
  it('is refused while paused, before anything is claimed', async () => {
    seedStore({ onlineOrdersPaused: true })
    const day = Date.UTC(2030, 0, 10)
    const result = await call(reserveHandler, {
      method: 'POST',
      body: {
        hostId: HOST_ID,
        resourceId: 'cabin-1',
        checkInDayMs: day,
        checkOutDayMs: day + 2 * 24 * 60 * 60 * 1000,
        guestName: 'Pat',
        guestEmail: 'pat@example.com',
      },
    })
    expect(result.status).toBe(409)
    expect(result.body).toEqual(PAUSED)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
