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

import type {
  SiteStyleRecordsSite,
  SiteStyleRecordsWritten,
} from '@aglyn/aglyn/plugin-manager/plugin-site-style-looks'
import { pluginResourceDraftWriter } from '@aglyn/aglyn/plugin-manager/plugin-resource-drafts'
import {
  publishContentEntries,
  writeContentCollection,
  writeContentEntryDraft,
} from '@aglyn/tenant-data-admin/server/content-entry-drafts'
import { firebaseAdmin } from '@aglyn/tenant-data-admin/server/firebase-admin'
import { aiSiteContentRefusal } from '../jobs/ai-job-site-content'
import { AI_SITE_BLOG_NAME } from '../model/ai-site-job'
import { siteStyleStarterRecords, type SiteStyleStarterPost, type SiteStyleStarterProduct } from '.'

type Firestore = FirebaseFirestore.Firestore

/**
 * THE RECORDS A STYLE'S STARTER LISTS (2026-12-01).
 *
 * A store's starter Home page has a product grid and a blog's lists the
 * blog's posts, so a site created from either is written the example's
 * records beside its pages, as the card pictured them: the same as a guided
 * start writes its first products and posts (`ai-job-site-content.ts`,
 * AGL-3676), through the same rules.
 *
 *  - PRODUCTS go through the commerce plugin's `product` draft writer:
 *    LISTED at once (`comingSoon`), so the storefront shows "Price coming
 *    soon" and no door sells one until the owner prices it; marked a SAMPLE
 *    (`sample`, AGL-4065), which Products shows as one to replace and the
 *    storefront never does. Asked first what a guided start's products are
 *    (`aiSiteContentRefusal`: the plan's commerce feature, Commerce on for the
 *    site, the role, the allowance): a site that may not have them gets none,
 *    and its grid shows its empty state. The Free plan includes no product.
 *  - POSTS go in a content collection "Blog" at `/blog` (the address the
 *    page's listing and links read), each a draft bylined with the site's
 *    name, then PUBLISHED, as the site itself is born published.
 *
 * Never throws and never refuses the create: the site already exists, and
 * what was not written is the owner's to add. Ids are fixed per record, so a
 * second call writes nothing twice.
 */

/** The address a blog starter's posts are served at: its listing's `collectionSlug`. */
export const SITE_STYLE_BLOG_SLUG = 'blog'

/** The id a style starter's Blog collection, its `index`th post, and its `index`th product are written under. */
export const SITE_STYLE_BLOG_ID = 'style-starter-blog'
export const siteStyleStarterPostId = (index: number): string => `style-starter-post-${index}`
export const siteStyleStarterProductId = (index: number): string => `style-starter-product-${index}`

/** How the records say they arrived, as the site's own create does. */
const VIA = 'system:starter'

export interface SiteStyleRecordsDeps {
  firestore?: () => Firestore
  records?: typeof siteStyleStarterRecords
  writerFor?: typeof pluginResourceDraftWriter
  productsRefusal?: typeof aiSiteContentRefusal
  writeCollection?: typeof writeContentCollection
  writeEntry?: typeof writeContentEntryDraft
  publish?: typeof publishContentEntries
}

/** Writes the records a style's starter lists on the site created from it. */
export async function writeSiteStyleStarterRecords(
  styleId: string,
  site: SiteStyleRecordsSite,
  deps: SiteStyleRecordsDeps = {},
): Promise<SiteStyleRecordsWritten> {
  const written: SiteStyleRecordsWritten = { products: 0, posts: 0 }
  const records = await (deps.records ?? siteStyleStarterRecords)(styleId).catch((error: unknown) => {
    console.error('style starter records: could not be read', { styleId, error })
    return null
  })
  if (!records) return written
  const firestore = (deps.firestore ?? (() => firebaseAdmin.app().firestore() as unknown as Firestore))()
  if (records.products?.length) {
    written.products = await writeProducts(firestore, records.products, site, deps).catch((error: unknown) => {
      console.error('style starter records: products threw', { hostId: site.hostId, error })
      return 0
    })
  }
  if (records.posts?.length) {
    written.posts = await writePosts(firestore, records.posts, site, deps).catch((error: unknown) => {
      console.error('style starter records: posts threw', { hostId: site.hostId, error })
      return 0
    })
  }
  return written
}

async function writeProducts(
  firestore: Firestore,
  products: readonly SiteStyleStarterProduct[],
  site: SiteStyleRecordsSite,
  deps: SiteStyleRecordsDeps,
): Promise<number> {
  const keeper = (deps.writerFor ?? pluginResourceDraftWriter)('product')
  if (!keeper) return 0
  const refused = await (deps.productsRefusal ?? aiSiteContentRefusal)('products', {
    firestore,
    org: site.org,
    now: site.now,
    job: { orgId: site.orgId, hostId: site.hostId, createdBy: site.uid, inputs: {} },
  })
  // Not on this plan, or not for this member or site: the grid shows its empty state.
  if (refused) return 0
  let count = 0
  for (const [index, product] of products.entries()) {
    const result = await keeper.writer.write({
      orgId: site.orgId,
      hostId: site.hostId,
      uid: site.uid,
      via: VIA,
      org: site.org,
      now: site.now,
      id: siteStyleStarterProductId(index),
      name: product.name,
      content: {
        name: product.name,
        description: product.description,
        seoTitle: product.name,
        seoDescription: product.seoDescription,
        priceUsd: product.priceUsd,
        mediaUrls: [product.photo],
        comingSoon: true,
        sample: true,
      },
    })
    if (result.ok === false) {
      // A 400 is the product's rules refusing what we made: that one is left
      // out. Anything else (the allowance, the role) stops the rest.
      console.error('style starter records: a product was refused', { hostId: site.hostId, index, error: result.error })
      if (result.status !== 400) break
      continue
    }
    count += 1
  }
  return count
}

async function writePosts(
  firestore: Firestore,
  posts: readonly SiteStyleStarterPost[],
  site: SiteStyleRecordsSite,
  deps: SiteStyleRecordsDeps,
): Promise<number> {
  const blog = await (deps.writeCollection ?? writeContentCollection)(firestore, {
    hostId: site.hostId,
    uid: site.uid,
    id: SITE_STYLE_BLOG_ID,
    displayName: AI_SITE_BLOG_NAME,
    slugs: [SITE_STYLE_BLOG_SLUG],
    now: site.now,
  })
  if (blog.ok === false) {
    console.error('style starter records: the blog was refused', { hostId: site.hostId, error: blog.error })
    return 0
  }
  const ids: string[] = []
  for (const [index, post] of posts.entries()) {
    const entry = await (deps.writeEntry ?? writeContentEntryDraft)(firestore, {
      hostId: site.hostId,
      collectionId: blog.id,
      uid: site.uid,
      id: siteStyleStarterPostId(index),
      content: {
        title: post.title,
        excerpt: post.excerpt,
        body: post.body,
        seoDescription: post.seoDescription,
        ...(post.cover ? { coverImage: post.cover, coverImageAlt: post.title } : {}),
        ...(site.siteName ? { authorName: site.siteName } : {}),
      },
      now: site.now,
    })
    if (entry.ok === false) {
      console.error('style starter records: a post was refused', { hostId: site.hostId, index, error: entry.error })
      continue
    }
    ids.push(entry.id)
  }
  if (!ids.length) return 0
  const published = await (deps.publish ?? publishContentEntries)(firestore, {
    hostId: site.hostId,
    collectionId: blog.id,
    uid: site.uid,
    ids,
    now: site.now,
  })
  if ('ok' in published) {
    console.error('style starter records: the posts stay drafts', { hostId: site.hostId, error: published.error })
    return 0
  }
  return published.published.length
}
