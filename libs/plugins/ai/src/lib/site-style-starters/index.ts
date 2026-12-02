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

import type { SiteStarterPayload } from '@aglyn/aglyn/app-utils/site-starter'

/**
 * The site each style in Create site starts (2026-12-01): the home page the
 * style's card pictures, its header and footer, and the full theme its look
 * builds, as a starter carries them.
 *
 * GENERATED, never edited by hand: each `<kind>.json` is written by
 * `libs/plugins/ai/scripts/build-site-style-starters.mts` from the same
 * stand-in page (`scripts/site-style-previews.json`) the card's picture is
 * drawn from, so the two cannot drift. Change the page there and run both
 * that script and `render-site-style-previews.mts`.
 *
 * Each is loaded on the create that asks for it, and only on the server.
 */
const STARTERS: Readonly<Record<string, () => Promise<unknown>>> = {
  beauty: () => import('./beauty.json'),
  blog: () => import('./blog.json'),
  business: () => import('./business.json'),
  'coming-soon': () => import('./coming-soon.json'),
  education: () => import('./education.json'),
  events: () => import('./events.json'),
  fitness: () => import('./fitness.json'),
  landing: () => import('./landing.json'),
  music: () => import('./music.json'),
  nonprofit: () => import('./nonprofit.json'),
  personal: () => import('./personal.json'),
  photography: () => import('./photography.json'),
  portfolio: () => import('./portfolio.json'),
  professional: () => import('./professional.json'),
  realestate: () => import('./realestate.json'),
  restaurant: () => import('./restaurant.json'),
  store: () => import('./store.json'),
  studio: () => import('./studio.json'),
  trades: () => import('./trades.json'),
  wellness: () => import('./wellness.json'),
  yoga: () => import('./yoga.json'),
}

/** The styles that start a site of their own. */
export const SITE_STYLE_STARTER_IDS: readonly string[] = Object.keys(STARTERS)

const loaded = new Map<string, Promise<SiteStarterPayload | null>>()

/** The site a style starts, or `null` for a style with none. */
export function siteStyleStarter(styleId: string): Promise<SiteStarterPayload | null> {
  const load = Object.prototype.hasOwnProperty.call(STARTERS, styleId) ? STARTERS[styleId] : undefined
  if (!load) return Promise.resolve(null)
  let starter = loaded.get(styleId)
  if (!starter) {
    starter = load().then((module) => ((module as { default?: unknown }).default ?? module) as SiteStarterPayload)
    // A load that failed is tried again on the next create, not remembered.
    starter.catch(() => loaded.delete(styleId))
    loaded.set(styleId, starter)
  }
  // A copy, so a create that adjusts what it writes never changes the next
  // one's. The payload is JSON as read, so a JSON round trip copies it whole.
  return starter.then((payload) => (payload ? (JSON.parse(JSON.stringify(payload)) as SiteStarterPayload) : null))
}

/** A product a store's starter lists, as its card shows it, for the owner to replace. */
export interface SiteStyleStarterProduct {
  name: string
  description: string
  seoDescription: string
  priceUsd: number
  /** A served path, under `/_static/starter/`. */
  photo: string
}

/** A post a blog's starter publishes, as the site's own first words. */
export interface SiteStyleStarterPost {
  title: string
  excerpt: string
  /** Markdown-lite, as a guided start's posts are written. */
  body: string
  seoDescription: string
  /** A served path, under `/_static/starter/`, or none. */
  cover: string | null
}

/**
 * The records a style's listings list (2026-12-01): a store's products and a
 * blog's posts, which its Home page's product grid and posts show. GENERATED
 * beside the starter, into `records/<kind>.json`, by the same script.
 */
export interface SiteStyleStarterRecords {
  products?: SiteStyleStarterProduct[]
  posts?: SiteStyleStarterPost[]
}

const RECORDS: Readonly<Record<string, () => Promise<unknown>>> = {
  blog: () => import('./records/blog.json'),
  store: () => import('./records/store.json'),
}

/** The styles whose starter lists records of its own. */
export const SITE_STYLE_RECORDS_IDS: readonly string[] = Object.keys(RECORDS)

/** The records a style's starter writes, or `null` for a style that lists none. */
export async function siteStyleStarterRecords(styleId: string): Promise<SiteStyleStarterRecords | null> {
  const load = Object.prototype.hasOwnProperty.call(RECORDS, styleId) ? RECORDS[styleId] : undefined
  if (!load) return null
  const loaded = (await load()) as { default?: unknown }
  return JSON.parse(JSON.stringify(loaded.default ?? loaded)) as SiteStyleStarterRecords
}
