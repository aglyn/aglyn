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
jest.mock('@aglyn/tenant-data-admin/server/firebase-admin', () => ({ firebaseAdmin: { app: () => ({ firestore: () => ({}) }) } }))

import type { PluginDraftRequest, PluginDraftWrite } from '@aglyn/aglyn/plugin-manager/plugin-resource-drafts'
import {
  SITE_STYLE_BLOG_ID,
  SITE_STYLE_BLOG_SLUG,
  siteStyleStarterPostId,
  siteStyleStarterProductId,
  writeSiteStyleStarterRecords,
  type SiteStyleRecordsDeps,
} from './records.server'
import type { SiteStyleStarterRecords } from './index'

/**
 * A store's and a blog's starter write the records their Home page lists
 * (2026-12-01), through the rules a guided start's first products and posts
 * go through, and never refuse the create.
 */
const SITE = { orgId: 'org-1', hostId: 'host-1', uid: 'user-1', siteName: 'Wren Shop', org: { plan: 'pro' }, now: new Date('2026-12-01T12:00:00Z') }

const RECORDS: SiteStyleStarterRecords = {
  products: [
    { name: 'Wax seal kit', description: 'A brass seal.', seoDescription: 'A brass seal.', priceUsd: 34, photo: '/_static/starter/gallery-craft.jpg' },
    { name: 'Hanging planter', description: 'A planter.', seoDescription: 'A planter.', priceUsd: 42, photo: '/_static/starter/gallery-plants.jpg' },
  ],
  posts: [
    { title: 'One', excerpt: 'First.', body: 'Body one.', seoDescription: 'First.', cover: '/_static/starter/gallery-desk.jpg' },
    { title: 'Two', excerpt: 'Second.', body: 'Body two.', seoDescription: 'Second.', cover: null },
  ],
}

function harness(records: SiteStyleStarterRecords | null, writes: PluginDraftWrite[] = []) {
  const write = jest.fn(async (request: PluginDraftRequest): Promise<PluginDraftWrite> =>
    writes.shift() ?? { ok: true, replayed: false, id: request.id, name: request.name, url: null } as unknown as PluginDraftWrite)
  const writeCollection = jest.fn(async (_db: unknown, request: { id: string }) => ({ ok: true as const, id: request.id, slug: SITE_STYLE_BLOG_SLUG, displayName: 'Blog', replayed: false }))
  const writeEntry = jest.fn(async (_db: unknown, request: { id: string; content: Record<string, unknown> }) => ({
    ok: true as const,
    replayed: false,
    id: request.id,
    slug: String(request.content['title']).toLowerCase(),
    title: String(request.content['title']),
  }))
  const publish = jest.fn(async (_db: unknown, request: { ids: readonly string[] }) => ({ published: [...request.ids], kept: [] }))
  const productsRefusal = jest.fn(async () => null as string | null)
  const deps: SiteStyleRecordsDeps = {
    firestore: () => ({}) as never,
    records: async () => records,
    writerFor: () => ({ pluginId: 'commerce', writer: { write } as never }),
    productsRefusal: productsRefusal as never,
    writeCollection: writeCollection as never,
    writeEntry: writeEntry as never,
    publish: publish as never,
  }
  return { deps, write, writeCollection, writeEntry, publish, productsRefusal }
}

describe('writeSiteStyleStarterRecords', () => {
  it('lists a store\'s products as samples priced "coming soon" by no door, each with its photo', async () => {
    const h = harness({ products: RECORDS.products })
    await expect(writeSiteStyleStarterRecords('store', SITE, h.deps)).resolves.toEqual({ products: 2, posts: 0 })
    expect(h.productsRefusal).toHaveBeenCalledWith('products', expect.objectContaining({ org: SITE.org, job: expect.objectContaining({ orgId: 'org-1', hostId: 'host-1', createdBy: 'user-1' }) }))
    expect(h.write).toHaveBeenNthCalledWith(1, expect.objectContaining({
      orgId: 'org-1',
      hostId: 'host-1',
      uid: 'user-1',
      via: 'system:starter',
      id: siteStyleStarterProductId(0),
      name: 'Wax seal kit',
      content: expect.objectContaining({ priceUsd: 34, mediaUrls: ['/_static/starter/gallery-craft.jpg'], comingSoon: true, sample: true }),
    }))
    expect(h.writeCollection).not.toHaveBeenCalled()
  })

  it('writes no product where the site may not have them, and the grid shows its empty state', async () => {
    const h = harness({ products: RECORDS.products })
    h.productsRefusal.mockResolvedValue('This feature is not included in your plan — see Billing')
    await expect(writeSiteStyleStarterRecords('store', SITE, h.deps)).resolves.toEqual({ products: 0, posts: 0 })
    expect(h.write).not.toHaveBeenCalled()
  })

  it('leaves out a product its rules refuse, and stops at the allowance', async () => {
    const refused = harness({ products: [...(RECORDS.products ?? []), ...(RECORDS.products ?? [])] }, [
      { ok: false, status: 400, error: 'Bad price' } as PluginDraftWrite,
    ])
    await expect(writeSiteStyleStarterRecords('store', SITE, refused.deps)).resolves.toMatchObject({ products: 3 })
    const full = harness({ products: [...(RECORDS.products ?? []), ...(RECORDS.products ?? [])] }, [
      { ok: true, replayed: false, id: 'a', name: 'a' } as unknown as PluginDraftWrite,
      { ok: false, status: 403, error: 'Your plan includes 1 product' } as PluginDraftWrite,
    ])
    await expect(writeSiteStyleStarterRecords('store', SITE, full.deps)).resolves.toMatchObject({ products: 1 })
    expect(full.write).toHaveBeenCalledTimes(2)
  })

  it('writes a blog\'s posts in a Blog at /blog, bylined with the site\'s name, and publishes them', async () => {
    const h = harness({ posts: RECORDS.posts })
    await expect(writeSiteStyleStarterRecords('blog', SITE, h.deps)).resolves.toEqual({ products: 0, posts: 2 })
    expect(h.writeCollection).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: SITE_STYLE_BLOG_ID, displayName: 'Blog', slugs: ['blog'], uid: 'user-1' }))
    expect(h.writeEntry).toHaveBeenNthCalledWith(1, expect.anything(), expect.objectContaining({
      collectionId: SITE_STYLE_BLOG_ID,
      id: siteStyleStarterPostId(0),
      content: expect.objectContaining({ title: 'One', body: 'Body one.', authorName: 'Wren Shop', coverImage: '/_static/starter/gallery-desk.jpg' }),
    }))
    expect(h.writeEntry.mock.calls[1]?.[1].content).not.toHaveProperty('coverImage')
    expect(h.publish).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ collectionId: SITE_STYLE_BLOG_ID, ids: [siteStyleStarterPostId(0), siteStyleStarterPostId(1)] }))
    expect(h.write).not.toHaveBeenCalled()
  })

  it('writes no post where the blog is refused', async () => {
    const h = harness({ posts: RECORDS.posts })
    h.writeCollection.mockResolvedValue({ ok: false, status: 409, error: 'Another collection already serves /blog' } as never)
    await expect(writeSiteStyleStarterRecords('blog', SITE, h.deps)).resolves.toEqual({ products: 0, posts: 0 })
    expect(h.writeEntry).not.toHaveBeenCalled()
  })

  it('writes nothing for a style that lists no records, and never throws', async () => {
    const none = harness(null)
    await expect(writeSiteStyleStarterRecords('trades', SITE, none.deps)).resolves.toEqual({ products: 0, posts: 0 })
    const broken = harness(RECORDS)
    broken.write.mockRejectedValue(new Error('down'))
    broken.publish.mockRejectedValue(new Error('down'))
    await expect(writeSiteStyleStarterRecords('store', SITE, broken.deps)).resolves.toEqual({ products: 0, posts: 0 })
  })
})
