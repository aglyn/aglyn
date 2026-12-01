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
 * The site each style in Create site starts (2026-12-01): the page its card's
 * picture shows, not the one default home page in another color.
 *
 *   node libs/plugins/ai/scripts/build-site-style-starters.mts [--only <kind>,<kind>]
 *
 * Each kind's stand-in home page (`site-style-previews.json`, the same page
 * `render-site-style-previews.mts` draws the card's picture from, through the
 * same `site-style-preview-run.mts`) is compiled by `compile-recorded-sites.mts`
 * with the real page check and compiler, and written as a starter: its Home
 * page, its header and footer, and the full theme its look builds.
 *
 * WHAT IT CHANGES on the way, because a picture is a page and a starter is a
 * site someone owns:
 *
 * - the business name in the example becomes the site's own name (the token
 *   every site renders as its name), wherever it is written;
 * - the example's other pages are not built, so the header links only Home,
 *   and its button scrolls to the page's last section, as the default
 *   header's button does;
 * - a store's and a blog's sections that list records list the site's own,
 *   which a new site does not have yet;
 * - the photos are written next to the starter photos, under
 *   `/_static/starter/styles/photos/`, in BOTH the tenant and the console
 *   (a published page's `img-src` admits only its own origin), never as data.
 *
 * WHAT IT WRITES: `libs/plugins/ai/src/lib/site-style-starters/<kind>.json`, a
 * `SiteStarterPayload` the AI plugin hands the create (`core.site-style-looks`),
 * and the photos. Every page and the layout pass `sanitizeSiteStarterNodes`
 * as a published starter's do; a node that would be dropped fails the run.
 * No model call, no network, deterministic.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stylePreviewRun, stylePreviewSeed } from './site-style-preview-run.mts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..')
const require = createRequire(join(ROOT, 'package.json'))
const FIXTURE = join(ROOT, 'libs/plugins/ai/scripts/site-style-previews.json')
const PREVIEW_PHOTOS = join(ROOT, 'libs/plugins/ai/scripts/style-preview-photos')
const STARTERS = join(ROOT, 'apps/tenant/public/_static/starter')
const STARTER_FILES: Readonly<Record<string, string>> = {
  hero: 'hero-team.jpg',
  about: 'about-owner.jpg',
  desk: 'gallery-desk.jpg',
  plants: 'gallery-plants.jpg',
  craft: 'gallery-craft.jpg',
}
/** Where the photos are served from, on every tenant and in the console. */
const PHOTO_PATH = '/_static/starter/styles/photos'
const PHOTO_DIRS = [
  join(ROOT, 'apps/tenant/public/_static/starter/styles/photos'),
  join(ROOT, 'apps/console/public/_static/starter/styles/photos'),
]
const OUT = join(ROOT, 'libs/plugins/ai/src/lib/site-style-starters')
/** The longest side a starter photo is stored at. */
const PHOTO_MAX = 1600
const SITE_NAME_TOKEN = '{{host.businessName}}'
type Dict = Record<string, any>

/**
 * The listings a starter may carry (`pluginId:componentId`): the shop's grid,
 * the cart a selling site's header carries,
 * and the blog's posts, each listing the site's OWN records, which the
 * starter writes beside its pages (`site-style-starters/records`).
 */
const SITE_LISTINGS: ReadonlySet<string> = new Set(['commerce:product-grid', 'commerce:cart', 'mui:collectionEntries'])
/** The blog a blog starter writes its posts in (`AI_SITE_BLOG_SLUGS[0]`). */
const STARTER_BLOG_SLUG = 'blog'

/**
 * A listing that names a record of the example's (an id, a picked product, a
 * collection other than the blog the starter writes) cannot be a new site's.
 */
function listingRefusal(what: string, node: Dict): void {
  const props = (node['props'] ?? {}) as Dict
  if (node['bindings'] || node['data']) throw new Error(`${what}: a listing is bound to data of its own`)
  if (Object.keys(props).some((key) => /Ids?$/.test(key))) throw new Error(`${what}: a listing names records`)
  if (node['componentId'] === 'product-grid' && props['source'] !== 'all') throw new Error(`${what}: the grid lists ${props['source']}, not the site's products`)
  if (node['componentId'] === 'collectionEntries' && props['collectionSlug'] !== STARTER_BLOG_SLUG) {
    throw new Error(`${what}: the posts listed are ${props['collectionSlug']}'s, not the blog's`)
  }
}

function readAliases(): Record<string, string> {
  const base = JSON.parse(readFileSync(join(ROOT, 'tsconfig.base.json'), 'utf8'))
  const alias: Record<string, string> = {}
  for (const [key, targets] of Object.entries(base.compilerOptions.paths as Record<string, string[]>)) {
    const target = targets[0].replace(/^\.\//, '')
    if (key.endsWith('/*')) alias[key.slice(0, -1)] = join(ROOT, target.replace(/\/?\*$/, '')) + '/'
    else alias[key] = join(ROOT, target)
  }
  return alias
}

function photoFile(photo: Dict): string {
  if (typeof photo['file'] === 'string') {
    const name = photo['file'] as string
    const credits = readFileSync(join(PREVIEW_PHOTOS, 'CREDITS.md'), 'utf8')
    if (!credits.includes(`\`${name}\``)) throw new Error(`style-preview-photos/${name} is not credited in its CREDITS.md`)
    return join(PREVIEW_PHOTOS, name)
  }
  if (!STARTER_FILES[photo['photo']]) throw new Error(`no starter photo named ${photo['photo']}`)
  return join(STARTERS, STARTER_FILES[photo['photo']] as string)
}

/**
 * A `{ file }` or `{ photo, crop }` picture written as a served JPEG, named by
 * its source and crop so the same part of the same photo is one file. A bare
 * starter key (`'hero'`) is the starter photo as it is served already.
 */
async function servedPhoto(photo: string | Dict): Promise<string | Dict> {
  if (typeof photo === 'string') return photo
  // A whole starter photo is served already.
  if (photo['photo'] && !photo['crop'] && STARTER_FILES[photo['photo']]) return { src: `/_static/starter/${STARTER_FILES[photo['photo']]}`, alt: photo['alt'] }
  const sharp = require('sharp')
  const file = photoFile(photo)
  const meta = await sharp(file).metadata()
  const crop = (photo['crop'] as number[] | undefined) ?? null
  const [left, top, width, height] = crop ?? [0, 0, meta.width as number, meta.height as number]
  const scale = Math.min(1, PHOTO_MAX / Math.max(width, height))
  const size = { width: Math.round(width * scale), height: Math.round(height * scale) }
  const stem = String(photo['file'] ?? photo['photo']).replace(/\.[a-z]+$/i, '')
  const name = `${stem}${crop ? `-${crop.join('-')}` : ''}.jpg`
  const jpeg: Buffer = await sharp(file).extract({ left, top, width, height }).resize(size.width, size.height).jpeg({ quality: 80, mozjpeg: true }).toBuffer()
  for (const dir of PHOTO_DIRS) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, name), jpeg)
  }
  return { src: `${PHOTO_PATH}/${name}`, ...size, alt: photo['alt'] }
}

/** Every string in a node's props and children text with `from` written as `to`. */
function renamed(value: unknown, from: string, to: string): unknown {
  if (typeof value === 'string') return value.split(from).join(to)
  if (Array.isArray(value)) return value.map((entry) => renamed(entry, from, to))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Dict).map(([key, entry]) => [key, renamed(entry, from, to)]))
  }
  return value
}

/** The ids of a node and every node under it. */
function subtree(nodes: Dict, id: string, into: Set<string> = new Set()): Set<string> {
  if (into.has(id) || !nodes[id]) return into
  into.add(id)
  for (const child of (nodes[id]['nodes'] ?? []) as string[]) subtree(nodes, child, into)
  return into
}

/**
 * Nodes with links to the example's other pages taken out, since only Home is
 * built (the header, the footer and the Home page alike): a menu or text link
 * to one goes, and a button to one scrolls to the Home page's last section
 * instead (`target`), as the default header's button scrolls to its contact
 * form. A button already IN that section would scroll to itself and lead
 * nowhere, so it goes too: a published site has no button that does nothing.
 */
function withoutUnbuiltPages(given: Dict, unbuilt: ReadonlySet<string>, target: { id: string; name: string }, scroll: (id: string, name: string) => unknown): Dict {
  const nodes: Dict = { ...given }
  const inTarget = subtree(nodes, target.id)
  const drop = new Set<string>()
  for (const [id, node] of Object.entries(nodes)) {
    const screenId = (node as Dict)['props']?.['screenId']
    if (typeof screenId !== 'string' || !unbuilt.has(screenId)) continue
    if ((node as Dict)['componentId'] === 'muiButton' && (node as Dict)['props']?.['variant'] !== 'text' && !inTarget.has(id)) {
      const props = { ...(node as Dict)['props'] }
      delete props['screenId']
      nodes[id] = { ...(node as Dict), props, interactions: [scroll(target.id, target.name)] }
    } else {
      subtree(nodes, id, drop)
    }
  }
  for (const id of drop) delete nodes[id]
  for (const [id, node] of Object.entries(nodes)) {
    const children = (node as Dict)['nodes']
    if (Array.isArray(children) && children.some((child: string) => drop.has(child))) {
      nodes[id] = { ...(node as Dict), nodes: children.filter((child: string) => !drop.has(child)) }
    }
  }
  return nodes
}

/**
 * The nodes under ids of their own, in the order the tree shows them
 * (`<prefix>1`, `<prefix>2`…), the root's kept: the compiler mints random
 * ids, and a generated file must come out the same on every run. Every place
 * an id is written (a parent's list, an interaction's selector) follows it.
 */
function stableIds(nodes: Dict, prefix: string, also: ReadonlyMap<string, string> = new Map()): { nodes: Dict; ids: Map<string, string> } {
  const rootId = Object.keys(nodes).find((id) => !nodes[id]?.['parentId']) ?? ''
  const order: string[] = []
  const walk = (id: string) => {
    if (!nodes[id] || order.includes(id)) return
    order.push(id)
    for (const child of (nodes[id]['nodes'] ?? []) as string[]) walk(child)
  }
  walk(rootId)
  const stray = Object.keys(nodes).filter((id) => !order.includes(id))
  if (stray.length) throw new Error(`nodes outside the tree: ${stray.join(', ')}`)
  const ids = new Map(order.filter((id) => id !== rootId).map((id, index) => [id, `${prefix}${index + 1}`]))
  // `also`: ids of another tree this one points at (the header's button scrolls to a Home section).
  const next = new Map([...also, ...ids])
  // Longest first, so an id that holds another is replaced whole.
  const keys = [...next.keys()].sort((a, b) => b.length - a.length)
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const text = JSON.stringify(Object.fromEntries(order.map((id) => [id, nodes[id]])))
  const renamed = keys.length ? text.replace(new RegExp(keys.map(escape).join('|'), 'g'), (id) => next.get(id) ?? id) : text
  return { nodes: JSON.parse(renamed), ids }
}

/**
 * The products and posts a store's or a blog's starter writes (`SiteStyleStarterRecords`):
 * the example's, as its card shows them, with the words a product's page and
 * a post's page need, each post with a cover of its own.
 */
async function starterRecords(products: Dict[] | null, entries: Dict[] | null, page: Dict): Promise<Dict | null> {
  const posts = (page['posts'] ?? null) as Dict[] | null
  if (!products?.length && !posts?.length) return null
  return {
    ...(products?.length
      ? {
          products: products.map((product) => ({
            name: product['name'],
            description: product['description'],
            seoDescription: product['seoDescription'],
            priceUsd: product['priceUsd'],
            photo: product['imageUrl'],
          })),
        }
      : {}),
    ...(posts?.length
      ? {
          posts: await Promise.all(
            posts.map(async (post, index) => ({
              title: post['title'],
              excerpt: post['excerpt'],
              body: post['body'],
              seoDescription: post['seoDescription'],
              // Its own credited photo where the example names one, else the cover the page drew it with.
              cover: post['cover'] ? (await servedPhoto(post['cover'] as Dict))['src'] : (entries?.[index]?.['coverImage'] ?? null),
            })),
          ),
        }
      : {}),
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  const onlyAt = argv.indexOf('--only')
  const only = onlyAt === -1 ? null : new Set(String(argv[onlyAt + 1] ?? '').split(',').filter(Boolean))
  const { createJiti } = require('jiti')
  const jiti = createJiti(join(ROOT, 'package.json'), {
    alias: readAliases(),
    jsx: true,
    interopDefault: true,
    moduleCache: true,
    fsCache: join(tmpdir(), 'aglyn-ai-style-starters-jiti'),
    sourceMaps: false,
  })
  const load = (file: string): Promise<Dict> => jiti.import(join(ROOT, file)) as Promise<Dict>
  const kinds = await load('libs/plugins/ai/src/lib/model/ai-site-kinds.ts')
  const look = await load('libs/plugins/ai/src/lib/model/ai-site-look.ts')
  const design = await load('libs/plugins/ai/src/lib/layout-language/ai-layout-design.ts')
  const presets = (await load('libs/plugins/themes/src/lib/presets/index.ts')).THEME_PRESETS as Dict[]
  const defaults = await load('libs/aglyn/src/lib/app-utils/default-site.ts')
  const starterNodes = await load('libs/aglyn/src/lib/app-utils/site-starter-nodes.ts')
  const links = await load('libs/aglyn/src/lib/app-utils/site-starter-links.ts')
  const siteStarter = await load('libs/aglyn/src/lib/app-utils/site-starter.ts')
  const interactions = await load('libs/plugins/ai/src/lib/runtime/ai-page-links.ts')
  const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { kinds: Record<string, Dict> }

  const work = join(tmpdir(), `aglyn-ai-style-starters-${process.pid}`)
  const compiled = join(work, 'compiled')
  mkdirSync(compiled, { recursive: true })
  mkdirSync(OUT, { recursive: true })

  /**
   * A page's or layout's nodes through the starter rule, every node kept. The
   * rule is a marketplace listing's, which may carry no plugin element and
   * nothing bound to the site's data; a listing of the site's OWN records
   * (`SITE_LISTINGS`: the shop's grid, the blog's posts with the card each
   * post is shown in) is the platform's, and is kept whole, as compiled, once
   * it is shown to name no record of the example's.
   */
  const whole = (what: string, nodes: Dict, options: Dict): Dict => {
    const rootId = Object.keys(nodes).find((id) => !nodes[id]?.['parentId']) ?? ''
    const listingIds = Object.keys(nodes).filter((id) => SITE_LISTINGS.has(`${nodes[id]['pluginId']}:${nodes[id]['componentId']}`))
    for (const id of listingIds) listingRefusal(`${what} ${id}`, nodes[id])
    const listed = new Set<string>()
    for (const id of listingIds) subtree(nodes, id, listed)
    const rest = Object.fromEntries(
      Object.entries(nodes)
        .filter(([id]) => !listed.has(id))
        .map(([id, node]) => [id, { ...(node as Dict), nodes: (((node as Dict)['nodes'] ?? []) as string[]).filter((child) => !listed.has(child)) }]),
    )
    const sanitized = starterNodes.sanitizeSiteStarterNodes({ rootId, nodes: rest }, options)
    if (sanitized.ok === false) throw new Error(`${what}: ${sanitized.error}`)
    const dropped = Object.keys(rest).filter((id) => !(id in sanitized.nodes))
    if (dropped.length) throw new Error(`${what}: the starter rule dropped ${dropped.join(', ')}`)
    const kept: Dict = { ...sanitized.nodes }
    // Each listing goes back where it was, among its siblings in their order.
    for (const [id, node] of Object.entries(kept)) {
      const children = (nodes[id]?.['nodes'] ?? []) as string[]
      if (children.some((child) => listed.has(child))) kept[id] = { ...(node as Dict), nodes: children }
    }
    for (const id of listed) kept[id] = nodes[id]
    return kept
  }

  for (const kind of kinds.AI_SITE_KINDS as Dict[]) {
    if (only && !only.has(kind.id)) continue
    const page = fixture.kinds[kind.id]
    if (!page) throw new Error(`site-style-previews.json has no page for ${kind.id}`)
    const seed = stylePreviewSeed(kind, page, { look, design })
    const photos = await Promise.all(((page['photos'] ?? []) as (string | Dict)[]).map(servedPhoto))
    // The example's records are the example's: a new site lists its own.
    const run = stylePreviewRun(kind, page, { seed, photos })
    const runFile = join(work, `${kind.id}.json`)
    writeFileSync(runFile, JSON.stringify(run))
    const args = [join(ROOT, 'libs/plugins/ai/scripts/compile-recorded-sites.mts'), '--out', compiled, '--kind', kind.id, '--name', page['name']]
    // A product's photo is a served path, or a credited photo written next to the page's.
    const products = page['products']
      ? await Promise.all(
          (page['products'] as Dict[]).map(async (product) => ({
            ...product,
            imageUrl: typeof product['imageUrl'] === 'string' ? product['imageUrl'] : (await servedPhoto(product['imageUrl'] as Dict))['src'],
          })),
        )
      : null
    if (products) {
      const recordsFile = join(work, `${kind.id}-records.json`)
      writeFileSync(recordsFile, JSON.stringify({ products }))
      args.push('--records', recordsFile)
    }
    execFileSync(process.execPath, [...args, runFile], { stdio: 'inherit', cwd: ROOT })
    const outFile = join(compiled, `${kind.id}-home.json`)
    if (!existsSync(outFile)) throw new Error(`the page check refused ${kind.id}'s stand-in page`)
    const site = JSON.parse(readFileSync(outFile, 'utf8')) as Dict
    const name = String(page['name'])
    const pageNodes = renamed(site['page']['nodes'] ?? site['page'], name, SITE_NAME_TOKEN) as Dict
    // The page's sections in the order it shows them: the root's children.
    const rootId = Object.keys(pageNodes).find((id) => !pageNodes[id]?.['parentId']) ?? ''
    const sectionIds = ((pageNodes[rootId]?.['nodes'] ?? []) as string[]).filter((id) => pageNodes[id]?.['componentId'] === 'section')
    const last = sectionIds[sectionIds.length - 1]
    if (!last) throw new Error(`${kind.id}: the compiled Home page has no section`)
    const lastName = (page['sections'] as Dict[])[(page['sections'] as Dict[]).length - 1]?.['name'] ?? 'the last section'
    const unbuilt = new Set(((page['nav'] ?? []) as string[]).map((title) => `nav-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`))
    let layout = renamed(site['nodes'] ?? {}, name, SITE_NAME_TOKEN) as Dict
    layout = withoutUnbuiltPages(layout, unbuilt, { id: last, name: lastName }, interactions.aiPageScrollInteraction)
    const homeScreenId = Object.values(layout).map((node) => (node as Dict)['props']?.['screenId']).find((id) => typeof id === 'string') ?? 'Home'
    const pageOut = whole(`${kind.id} Home`, withoutUnbuiltPages(pageNodes, unbuilt, { id: last, name: lastName }, interactions.aiPageScrollInteraction), {})
    const layoutOut = links.starterLinksBySlug(whole(`${kind.id} layout`, layout, { layout: true }), { [homeScreenId]: '/' })
    if (!Object.values(layoutOut).some((node) => (node as Dict)?.['componentId'] === starterNodes.SITE_STARTER_LAYOUT_SLOT_ID)) {
      throw new Error(`${kind.id}: the layout has no content slot after the starter rule`)
    }
    const style = site['style'] as Dict
    const preset = presets.find((entry) => entry.id === `theme-presets.${style['base']}`)
    const theme = look.aiSiteTheme(style, preset?.theme ?? defaults.DEFAULT_SITE_THEME)
    const home = stableIds(pageOut, `${kind.id}-home-`)
    const payload = {
      mode: 'base',
      facets: { kind: kind.id, base: style['base'] ?? null, fonts: style['fonts'] || null, pages: 1, mode: 'base' },
      theme: { kind: 'full', theme },
      screens: [
        {
          displayName: 'Home',
          slug: '/',
          seo: { title: 'Home', description: defaults.defaultHomeDescription('') },
          nodes: home.nodes,
        },
      ],
      layout: { displayName: 'Site header and footer', nodes: stableIds(layoutOut, `${kind.id}-layout-`, home.ids).nodes },
    }
    const refusal = siteStarter.siteStarterRefusal(payload)
    if (refusal) throw new Error(`${kind.id}: ${refusal}`)
    writeFileSync(join(OUT, `${kind.id}.json`), `${JSON.stringify(payload)}\n`)
    // The records its listings list, which the create writes beside its pages.
    const records = await starterRecords(products, (site['records']?.['posts']?.['entries'] ?? null) as Dict[] | null, page)
    const recordsFile = join(OUT, 'records', `${kind.id}.json`)
    if (records) {
      mkdirSync(dirname(recordsFile), { recursive: true })
      writeFileSync(recordsFile, `${JSON.stringify(records, null, 2)}\n`)
    }
    console.log(`STARTER   ${kind.id}.json  ${Object.keys(pageOut).length} page nodes, ${Object.keys(layoutOut).length} layout nodes`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
