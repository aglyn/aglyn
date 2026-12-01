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
 * The pictures on the guided start's style cards (AGL-3898): for each kind of
 * site in `AI_SITE_KINDS`, the top of a home page built the way a site job
 * builds one in that style.
 *
 *   node libs/plugins/ai/scripts/render-site-style-previews.mts [--only <kind>,<kind>]
 *
 * WHAT IS DRAWN. Each kind's stand-in home page (`site-style-previews.json`),
 * in that kind's own shape: a photographer's gallery, a café's menu, a
 * store's product grid, a blog's latest posts, a festival's days, an agent's
 * listings, a yoga studio's week of classes. The sections are written by hand
 * in the layout language the page step answers in, never by a model, so no AI
 * call is made. `compile-recorded-sites.mts` holds each to the page step's
 * own check and compiles it with the real compiler, in the design variants
 * the kind draws with (`ai-layout-design.ts`) and the look its look unit
 * builds (`aiSiteStyleFor` over an empty model answer); the seed is the first
 * that gives the kind its SIGNATURE hero (`aiLayoutKindSignature`, the first
 * of the two its pages open with, AGL-3985), any other design choice its
 * page is written for and the look its `look` names (the header's
 * arrangement). A kind whose shape is a grid (`opensOnGrid`) opens on it: a
 * first section with more than one picture is drawn as written rather than
 * as a designed hero. Each page's `nav` names the site's other pages, which
 * its header links and its header's button goes to, as a built site's does.
 *
 * THE PHOTOS are files in the repo, never fetched at render time: the
 * starter photos, and the previews' own (`style-preview-photos/`, one of
 * each kind's own business, each credited in the CREDITS.md beside them and
 * read by nothing else), whole or a part of one (`crop`), so the café's
 * shelves and its owner can lead two different pages. Every preview carries
 * one (AGL-3985): a band of type with no photo read as a picture that failed
 * to load. `render-layout-shots.mts` renders each page with the real
 * component bundles in headless Chrome.
 *
 * WHAT IT WRITES, per kind, into `apps/console/public/_static/starter/styles/`
 * (the console serves them to every style card, AGL-4049):
 * `<kind>.webp`, the top 1024 × 1024 of the page drawn in a 1024 × 480 window
 * (a short window keeps a cover hero short, so the section that shows the
 * kind's shape is in the picture), scaled to 800 × 800. At the width a card
 * shows it, the heading's font and the buttons still read. Each must stay
 * under 80 KB; the run fails on one that does not.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stylePreviewRun, stylePreviewSeed } from './site-style-preview-run.mts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..')
const require = createRequire(join(ROOT, 'package.json'))
const OUT = join(ROOT, 'apps/console/public/_static/starter/styles')
const FIXTURE = join(ROOT, 'libs/plugins/ai/scripts/site-style-previews.json')
/** The starter photos (`default-site.ts`), by the keys `AI_LAYOUT_STARTER_PHOTOS` names them. */
const STARTERS = join(ROOT, 'apps/tenant/public/_static/starter')
const STARTER_FILES: Readonly<Record<string, string>> = {
  hero: 'hero-team.jpg',
  about: 'about-owner.jpg',
  desk: 'gallery-desk.jpg',
  plants: 'gallery-plants.jpg',
  craft: 'gallery-craft.jpg',
}
/** The window the page is drawn in, and the part of it the picture keeps. */
const VIEWPORT = { width: 1024, height: 480 }
const CROP = { width: 1024, height: 1024 }
const SIZE = { width: 800, height: 800 }
const MAX_BYTES = 80 * 1024
type Dict = Record<string, any>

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

/**
 * The photos only the previews draw (AGL-3985), each credited in the
 * CREDITS.md beside them: render inputs, never a site's starter photo, so a
 * new site starts as it always has.
 */
const PREVIEW_PHOTOS = join(ROOT, 'libs/plugins/ai/scripts/style-preview-photos')

/** The photo a `{ photo }` or `{ file }` entry names: a starter's, or one of the previews' own, which must be credited. */
function photoFile(photo: Dict): string {
  if (typeof photo['file'] === 'string') {
    const name = photo['file'] as string
    const credits = existsSync(join(PREVIEW_PHOTOS, 'CREDITS.md')) ? readFileSync(join(PREVIEW_PHOTOS, 'CREDITS.md'), 'utf8') : ''
    if (!credits.includes(`\`${name}\``)) throw new Error(`style-preview-photos/${name} is not credited in its CREDITS.md`)
    return join(PREVIEW_PHOTOS, name)
  }
  if (!STARTER_FILES[photo['photo']]) throw new Error(`no starter photo named ${photo['photo']}`)
  return join(STARTERS, STARTER_FILES[photo['photo']] as string)
}

/**
 * A picture given whole: a starter photo or one of the previews' own
 * (`file`), whole or a part of it (`crop`: its left, top, width and height in
 * the photo's own pixels), so one photo can open two kinds' pages on
 * different subjects (the café's shelves, the owner).
 */
async function cropped(photo: Dict): Promise<Dict> {
  const sharp = require('sharp')
  const file = photoFile(photo)
  const meta = await sharp(file).metadata()
  const [left, top, width, height] = (photo['crop'] as number[] | undefined) ?? [0, 0, meta.width as number, meta.height as number]
  const scale = Math.min(1, 1200 / width)
  const out = { width: Math.round(width * scale), height: Math.round(height * scale) }
  const jpeg: Buffer = await sharp(file).extract({ left, top, width, height }).resize(out.width, out.height).jpeg({ quality: 82 }).toBuffer()
  return { src: `data:image/jpeg;base64,${jpeg.toString('base64')}`, ...out, alt: photo['alt'] }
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
    fsCache: join(tmpdir(), 'aglyn-ai-style-previews-jiti'),
    sourceMaps: false,
  })
  const load = (file: string): Promise<Dict> => jiti.import(join(ROOT, file)) as Promise<Dict>
  const kinds = await load('libs/plugins/ai/src/lib/model/ai-site-kinds.ts')
  const look = await load('libs/plugins/ai/src/lib/model/ai-site-look.ts')
  const design = await load('libs/plugins/ai/src/lib/layout-language/ai-layout-design.ts')
  const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { kinds: Record<string, Dict> }

  const work = join(tmpdir(), `aglyn-ai-style-previews-${process.pid}`)
  const compiled = join(work, 'compiled')
  mkdirSync(compiled, { recursive: true })
  mkdirSync(OUT, { recursive: true })
  const keys: string[] = []
  for (const kind of kinds.AI_SITE_KINDS as Dict[]) {
    if (only && !only.has(kind.id)) continue
    const page = fixture.kinds[kind.id]
    if (!page) throw new Error(`site-style-previews.json has no page for ${kind.id}`)
    const seed = stylePreviewSeed(kind, page, { look, design })
    const photos = await Promise.all(((page['photos'] ?? []) as (string | Dict)[]).map((photo) => (typeof photo === 'string' ? photo : cropped(photo))))
    // A preview with no photo reads as one that failed to load (AGL-3985).
    if (!photos.length || photos[0] === 'none') throw new Error(`${kind.id}'s stand-in page opens on no photo`)
    const run = stylePreviewRun(kind, page, { seed, photos })
    const runFile = join(work, `${kind.id}.json`)
    writeFileSync(runFile, JSON.stringify(run))
    const args = [join(ROOT, 'libs/plugins/ai/scripts/compile-recorded-sites.mts'), '--out', compiled, '--kind', kind.id, '--name', page['name']]
    if (page['products']) {
      const recordsFile = join(work, `${kind.id}-records.json`)
      // A product's photo is a served path, or a credited photo given as a page's are (cropped here).
      const products = await Promise.all(
        (page['products'] as Dict[]).map(async (product) => ({
          ...product,
          imageUrl: typeof product['imageUrl'] === 'string' ? product['imageUrl'] : (await cropped(product['imageUrl'] as Dict))['src'],
        })),
      )
      writeFileSync(recordsFile, JSON.stringify({ products }))
      args.push('--records', recordsFile)
    }
    execFileSync(process.execPath, [...args, runFile], { stdio: 'inherit', cwd: ROOT })
    // A page the check refused is written nowhere: its reason is in the log above.
    if (!existsSync(join(compiled, `${kind.id}-home.json`))) throw new Error(`the page check refused ${kind.id}'s stand-in page`)
    keys.push(kind.id)
  }
  execFileSync(
    process.execPath,
    [join(ROOT, 'libs/plugins/ai/scripts/render-layout-shots.mts'), '--out', work, '--page-only', '--viewport', `${VIEWPORT.width}x${VIEWPORT.height}`, ...keys.map((key) => join(compiled, `${key}-home.json`))],
    { stdio: 'inherit', cwd: ROOT },
  )

  const sharp = require('sharp')
  for (const key of keys) {
    const shot = join(work, `${key}-home-page-desktop-light.png`)
    // The page was shot at twice its size.
    const meta = await sharp(shot).metadata()
    const scale = (meta.width ?? VIEWPORT.width * 2) / VIEWPORT.width
    const target = join(OUT, `${key}.webp`)
    await sharp(shot)
      .extract({ left: 0, top: 0, width: Math.round(CROP.width * scale), height: Math.min(meta.height ?? 0, Math.round(CROP.height * scale)) })
      .resize(SIZE.width, SIZE.height, { fit: 'cover', position: 'top' })
      .webp({ quality: 66, effort: 6, smartSubsample: true })
      .toFile(target)
    const bytes = statSync(target).size
    console.log(`PREVIEW   ${key}.webp ${(bytes / 1024).toFixed(1)} KB`)
    if (bytes > MAX_BYTES) throw new Error(`${key}.webp is ${bytes} bytes, over ${MAX_BYTES}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
