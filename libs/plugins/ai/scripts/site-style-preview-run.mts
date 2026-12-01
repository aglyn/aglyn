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
 * One kind's stand-in home page (`site-style-previews.json`) as a guided-start
 * run `compile-recorded-sites.mts` compiles: the seed that draws the kind's
 * signature hero and look, the photos, the header and footer, the plan and the
 * page. Shared by the two things made from the same page, so they cannot
 * drift apart:
 *
 * - `render-site-style-previews.mts`, the picture on the style's card;
 * - `build-site-style-starters.mts`, the site a person gets when they pick
 *   that card (2026-12-01: a style builds the page its picture shows).
 */
type Dict = Record<string, any>

/** A section as the page tool writes it: every field present. */
export function stylePreviewSection(raw: Dict): Dict {
  return {
    band: raw['band'] ?? 'plain',
    cols: raw['cols'] ?? [],
    align: raw['align'] ?? 'start',
    blocks: (raw['blocks'] as Dict[]).map((block) => ({
      kind: block['kind'],
      col: block['col'] ?? -1,
      text: block['text'] ?? '',
      to: block['to'] ?? '',
      style: block['style'] ?? 'none',
      icon: block['icon'] ?? '',
      items: ((block['items'] ?? []) as Dict[]).map((item) => ({ title: item['title'] ?? '', text: item['text'] ?? '', to: item['to'] ?? '', icon: item['icon'] ?? '' })),
    })),
  }
}

/** A nav entry's id and path, from its title. */
export function stylePreviewNav(titles: readonly string[]): Array<{ id: string; title: string; slug: string }> {
  return titles.map((title) => {
    const key = title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    return { id: `nav-${key}`, title, slug: `/${key}` }
  })
}

/**
 * The first seed that draws `kind` with the hero (and any other design choice)
 * and the look (its header's arrangement) its page is written for. Throws when
 * none of the first 4000 does, or when the page is written for a hero its
 * style does not open on.
 */
export function stylePreviewSeed(kind: Dict, page: Dict, modules: { look: Dict; design: Dict }): number {
  const { look, design } = modules
  const signature = design.aiLayoutKindSignature(kind.id) as Dict
  if (page['hero'] && page['hero'] !== signature['heroes'][0] && !page['opensOnGrid']) {
    throw new Error(`${kind.id}'s stand-in page is written for a ${page['hero']} hero; its style opens on ${signature['heroes'][0]}`)
  }
  const wanted: Dict = { ...(page['choices'] ?? {}), hero: page['hero'] }
  const wantedLook: Dict = page['look'] ?? {}
  for (let attempt = 0; attempt < 4000; attempt += 1) {
    const candidate = look.aiSiteSeed(`style-preview:${kind.id}:${attempt}`)
    const style = look.aiSiteStyleFor({ kind, answer: look.aiReadSiteLook({}), seed: candidate })
    const choices = design.aiLayoutDesignChoices({ kind: kind.id, seed: style.seed, home: true }) as Dict
    if (Object.entries(wanted).every(([name, value]) => choices[name] === value) && Object.entries(wantedLook).every(([name, value]) => style[name] === value)) {
      return candidate
    }
  }
  throw new Error(`no seed draws ${kind.id} with ${JSON.stringify({ ...wanted, ...wantedLook })}`)
}

/**
 * The run for one kind: `photos` are what fills each picture slot, in order,
 * already resolved by the caller (a data URL for a picture, a served path for
 * a site).
 */
export function stylePreviewRun(kind: Dict, page: Dict, options: { seed: number; photos: readonly (string | Dict)[] }): Dict {
  const sections = page['sections'] as Dict[]
  // The site's other pages, which its header links (AGL-3985); the header's button goes to the last, or to the one it names.
  const nav = stylePreviewNav((page['nav'] ?? []) as string[])
  const ctaTo = nav.find((entry) => entry.title === page['ctaTo']) ?? nav[nav.length - 1]
  return {
    seed: options.seed,
    look: {},
    photos: options.photos,
    nav,
    frame: {
      header: stylePreviewSection({ blocks: page['cta'] && ctaTo ? [{ kind: 'button', text: page['cta'], to: `page:${ctaTo.id}`, style: 'primary' }] : [] }),
      footer: stylePreviewSection({ band: 'soft', cols: [2, 1], blocks: [{ kind: 'text', col: 0, text: `${page['name']}.` }, { kind: 'list', col: 1, items: [{ title: 'Home', to: 'page:Home' }] }] }),
    },
    plans: [
      {
        reuse: [],
        create: [],
        screens: [
          {
            title: 'Home',
            slug: '/',
            seoTitle: `${page['name']} | ${kind.label}`,
            seoDescription: [kind.blurb, page['facts']].filter(Boolean).join('. '),
            sections: sections.map((entry) => ({ name: entry['name'], uses: [], items: entry['items'] ?? ((entry['blocks'] as Dict[]).find((block) => block['items'])?.['items'] ?? []).length })),
          },
        ],
      },
    ],
    forms: [],
    pages: [{ sections: sections.map(stylePreviewSection) }],
    ...(page['posts'] ? { posts: page['posts'] } : {}),
  }
}
