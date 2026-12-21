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
 * The account page's Downloads list (AGL-4277): a digital product with several
 * files lists one link per file, each signed for its own file. The signing is
 * the real one, so "each link opens its own file" is checked with the verifier
 * the download route runs.
 */

process.env.TOKEN_SIGNING_SECRET = 'account-downloads-spec-secret'

import type { PluginApiRequest, PluginApiResponse } from '@aglyn/aglyn/server'

type Fields = Record<string, unknown>
const mockOrders: Array<{ id: string; fields: Fields }> = []
const mockProducts: Record<string, Fields> = {}

jest.mock('./membership', () => ({
  requireActiveMember: async () => ({
    memberId: 'member-1',
    member: { get: (field: string) => (field === 'email' ? 'sam@example.com' : undefined) },
  }),
}))

jest.mock('@aglyn/tenant-data-admin', () => {
  const snapshot = (doc: { id: string; fields: Fields } | null, id = doc?.id ?? 'x') => ({
    id,
    exists: Boolean(doc),
    get: (field: string) =>
      field.split('.').reduce<any>((value, key) => value?.[key], doc?.fields ?? {}),
    data: () => doc?.fields,
  })
  const listOf = (docs: Array<{ id: string; fields: Fields }>) => {
    const chain: any = {
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      get: async () => ({ docs: docs.map((doc) => snapshot(doc)) }),
    }
    return chain
  }
  const host = {
    collection: (name: string) => {
      if (name === 'orders') return listOf(mockOrders)
      if (name === 'products') {
        return {
          ...listOf([]),
          doc: (id: string) => ({
            get: async () => snapshot(mockProducts[id] ? { id, fields: mockProducts[id] } : null, id),
          }),
        }
      }
      return { ...listOf([]), doc: () => ({ set: async () => undefined }) }
    },
  }
  return {
    firebaseAdmin: {
      app: () => ({ firestore: () => ({ collection: () => ({ doc: () => host }) }) }),
    },
  }
})

import { verifyDownloadToken } from './download'
import { membershipAccountHandler } from './membership-account'

async function downloads(): Promise<any[]> {
  let body: any = null
  let status = 0
  const res = {
    status: (code: number) => {
      status = code
      return res
    },
    json: (payload: unknown) => {
      body = payload
      return res
    },
  } as unknown as PluginApiResponse
  await membershipAccountHandler(
    { method: 'GET', query: { hostId: 'host-1' }, body: {} } as unknown as PluginApiRequest,
    res,
  )
  expect(status).toBe(200)
  return body.downloads
}

const paidOrder = (id: string, lineItems: Fields[], extra: Fields = {}) => ({
  id,
  fields: { status: 'paid', customerEmail: 'sam@example.com', lineItems, ...extra },
})

beforeEach(() => {
  mockOrders.length = 0
  for (const key of Object.keys(mockProducts)) delete mockProducts[key]
})

describe('account downloads (AGL-4277)', () => {
  it('lists one link per file, named, each signed for its own file', async () => {
    mockProducts['photos'] = {
      name: 'Race day photos',
      type: 'digital',
      digitalFiles: [
        { url: 'https://files.example/one.jpg', fileName: 'one.jpg' },
        { url: 'https://files.example/two.jpg', fileName: 'two.jpg' },
      ],
    }
    mockOrders.push(
      paidOrder('order-1', [
        { productId: 'photos', name: 'Race day photos', quantity: 1, unitAmountCents: 7500, productType: 'digital' },
        { productId: 'mug', name: 'Mug', quantity: 1, unitAmountCents: 1000, productType: 'physical' },
      ]),
    )
    const [entry, ...rest] = await downloads()
    expect(rest).toEqual([])
    expect(entry).toMatchObject({ orderId: 'order-1', productId: 'photos', productName: 'Race day photos' })
    expect(entry.files.map((file: any) => file.fileName)).toEqual(['one.jpg', 'two.jpg'])
    // `url` stays the first file's link for a page loaded before `files`.
    expect(entry.url).toBe(entry.files[0].url)
    entry.files.forEach((file: any, fileIndex: number) => {
      const url = new URL(file.url, 'https://shop.example')
      expect(url.pathname).toBe('/api/commerce/download')
      expect(url.searchParams.get('orderId')).toBe('order-1')
      expect(url.searchParams.get('productId')).toBe('photos')
      expect(url.searchParams.get('file')).toBe(String(fileIndex))
      const token = String(url.searchParams.get('token'))
      const scope = (index: number) => ({ productId: 'photos', fileIndex: index })
      expect(verifyDownloadToken('host-1', 'order-1', token, scope(fileIndex))).toBe(true)
      expect(verifyDownloadToken('host-1', 'order-1', token, scope(1 - fileIndex))).toBe(false)
    })
  })

  it('gives a product with one file, or none yet, a single link', async () => {
    mockProducts['guide'] = { name: 'Guide', type: 'digital', digitalFiles: [{ url: 'https://files.example/g.pdf', fileName: 'g.pdf' }] }
    mockOrders.push(
      paidOrder('order-2', [
        { productId: 'guide', name: 'Guide', quantity: 1, unitAmountCents: 900, productType: 'digital' },
        { productId: 'gone', name: 'Deleted', quantity: 1, unitAmountCents: 900, productType: 'digital' },
      ]),
    )
    const list = await downloads()
    expect(list.map((entry) => [entry.productId, entry.files.length])).toEqual([
      ['guide', 1],
      ['gone', 1],
    ])
  })

  it('lists nothing for a refunded order', async () => {
    mockProducts['photos'] = { name: 'Photos', type: 'digital', digitalFiles: [{ url: 'https://files.example/a.jpg' }, { url: 'https://files.example/b.jpg' }] }
    mockOrders.push(
      paidOrder(
        'order-3',
        [{ productId: 'photos', name: 'Photos', quantity: 1, unitAmountCents: 7500, productType: 'digital' }],
        { status: 'refunded' },
      ),
    )
    expect(await downloads()).toEqual([])
  })
})
