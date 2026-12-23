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

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import {
  CARD_COLOURS,
  CARD_HEIGHT,
  CARD_WIDTH,
  applyCard,
  cardAlt,
  cardContent,
  cardPath,
  cardUrl,
  cardTree,
  describeOwnImage,
  readPageMeta,
  needsCard,
} from './share-card'

/**
 * Draw a share card for every built page that would otherwise share the
 * site-wide picture, and point the page at it. See `share-card.ts`.
 *
 * satori lays the card out and turns its text into outlines, so the result
 * does not depend on which fonts the build machine has; sharp encodes it as
 * a JPEG, the format every link previewer takes (iMessage drops WebP).
 */
export async function writeShareCards(opts: {
  outDir: string
  siteUrl: string
  siteTitle: string
}): Promise<{ written: number; kept: number }> {
  const { outDir, siteTitle } = opts
  const origin = opts.siteUrl.replace(/\/+$/, '')
  const require = createRequire(__filename)
  const satori = callable<typeof import('satori').default>(await import('satori'))
  const sharp = callable<typeof import('sharp').default>(await import('sharp'))

  const font = (weight: 500 | 600 | 700, subset: 'latin' | 'latin-ext') =>
    readFile(
      require.resolve(`@fontsource/raleway/files/raleway-${subset}-${weight}-normal.woff`),
    ).then((data) => ({ name: 'Raleway', data, weight, style: 'normal' as const }))
  const fonts = await Promise.all(
    ([500, 600, 700] as const).flatMap((w) => [font(w, 'latin'), font(w, 'latin-ext')]),
  )
  const logo = await readFile(join(__dirname, 'aglyn-documentation-logo-full-dark.svg'))
  const logoDataUri = `data:image/svg+xml;base64,${logo.toString('base64')}`

  const pages = await htmlFiles(outDir)
  let written = 0
  let kept = 0
  const missing: string[] = []

  const one = async (file: string) => {
    const html = await readFile(file, 'utf8')
    const meta = readPageMeta(html, siteTitle)
    const pathname = meta.url
      ? new URL(meta.url).pathname
      : `/${relative(outDir, file).split(sep).join('/')}`
          .replace(/\.html$/, '')
          .replace(/(^|\/)index$/, '')
    if (meta.image === null) {
      // No previewer shows a picture for a page that names none.
      missing.push(pathname)
      return
    }
    const target = cardPath(pathname)
    const drawCard = async () => {
      const svg = await satori(cardTree(cardContent(meta, pathname), logoDataUri) as never, {
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        fonts,
      })
      const jpeg = await sharp(Buffer.from(svg))
        .flatten({ background: CARD_COLOURS.ground })
        .jpeg({ quality: 86, mozjpeg: true })
        .toBuffer()
      await mkdir(dirname(join(outDir, target)), { recursive: true })
      await writeFile(join(outDir, target), jpeg)
    }
    if (!needsCard(meta.image, cardUrl(origin, pathname))) {
      kept += 1
      // A picture of our own, served from this build: say its size too.
      if (meta.image.startsWith(`${origin}/`)) {
        const local = join(outDir, decodeURIComponent(new URL(meta.image).pathname))
        const info = await sharp(local)
          .metadata()
          .catch(() => null)
        if (!info?.width || !info.height || !info.format) {
          missing.push(`${pathname} (its image ${meta.image} is not in the build)`)
          return
        }
        // The rendered head names this page's card address for a moment
        // while its scripts load, before the page's own picture takes over.
        // Serve the same picture there, so that moment never shares bare.
        await mkdir(dirname(join(outDir, target)), { recursive: true })
        await sharp(local)
          .flatten({ background: CARD_COLOURS.ground })
          .jpeg({ quality: 86, mozjpeg: true })
          .toFile(join(outDir, target))
        const type = `image/${info.format}`
        await writeFile(
          file,
          describeOwnImage(html, { width: info.width, height: info.height, type }, cardAlt(meta, siteTitle)),
        )
      } else {
        // A picture served from elsewhere: the card address gets a drawn card.
        await drawCard()
      }
      return
    }
    await drawCard()
    await writeFile(file, applyCard(html, `${origin}/${target}`, cardAlt(meta, siteTitle)))
    written += 1
  }

  // A small pool: sharp is multi-threaded already, and 300 pages at once
  // would hold every page's HTML and image in memory together.
  const queue = [...pages]
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let file = queue.shift(); file; file = queue.shift()) await one(file)
    }),
  )
  if (missing.length > 0) {
    // Every page shares with a picture. A page without one fails the build
    // here, so it cannot reach a reader's messages bare.
    throw new Error(
      `share cards: ${missing.length} page(s) would share with no picture:\n  ${missing.sort().join('\n  ')}`,
    )
  }
  return { written, kept }
}

/**
 * The function a package exports, however the loader wrapped it. Docusaurus
 * loads this file through jiti, which hands a CommonJS package (sharp) back
 * as `{ default: { default: fn } }` rather than `{ default: fn }`.
 */
function callable<T>(mod: unknown): T {
  let value = mod as { default?: unknown }
  for (let depth = 0; depth < 3 && typeof value !== 'function'; depth += 1) {
    value = value.default as { default?: unknown }
  }
  if (typeof value !== 'function') throw new TypeError('share cards: a renderer did not load')
  return value as T
}

async function htmlFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return entry.name === 'assets' ? [] : htmlFiles(path)
      return entry.name.endsWith('.html') ? [path] : []
    }),
  )
  return nested.flat()
}
