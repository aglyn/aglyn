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
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { siteStarterRefusal, type SiteStarterPayload } from '@aglyn/aglyn/app-utils/site-starter'
import { sanitizeSiteStarterNodes, SITE_STARTER_LAYOUT_SLOT_ID } from '@aglyn/aglyn/app-utils/site-starter-nodes'
import { SITE_STYLES } from '@aglyn/aglyn/app-utils/site-styles'
import { AI_SITE_KINDS } from '../model/ai-site-kinds'
import { SITE_STYLE_STARTER_IDS, siteStyleStarter } from './index'

/**
 * The site each style starts (2026-12-01) is the page its card pictures, and
 * a site someone owns from the first second: complete, every link and photo
 * real, nothing left of the example business but its words.
 */
const root = join(__dirname, '../../../../../..')
const fixture = JSON.parse(readFileSync(join(root, 'libs/plugins/ai/scripts/site-style-previews.json'), 'utf8')) as {
  kinds: Record<string, { name: string; nav?: string[] }>
}

type Node = { componentId?: string; parentId?: string | null; nodes?: string[]; props?: Record<string, unknown>; interactions?: unknown[] }
type Nodes = Record<string, Node>

const rootOf = (nodes: Nodes) => Object.keys(nodes).find((id) => !nodes[id]?.parentId) ?? ''

describe('the site each style starts', () => {
  it('exists for every style a person can pick, and for no other', () => {
    expect([...SITE_STYLE_STARTER_IDS].sort()).toEqual(SITE_STYLES.map((style) => style.id).sort())
    expect([...SITE_STYLE_STARTER_IDS].sort()).toEqual(AI_SITE_KINDS.map((kind) => kind.id).sort())
  })

  it('answers null for a style it has no site for', async () => {
    await expect(siteStyleStarter('nope')).resolves.toBeNull()
    await expect(siteStyleStarter('constructor')).resolves.toBeNull()
  })

  it('hands every create its own copy', async () => {
    const first = await siteStyleStarter('trades')
    ;(first as SiteStarterPayload).screens.length = 0
    const second = await siteStyleStarter('trades')
    expect((second as SiteStarterPayload).screens).toHaveLength(1)
  })

  describe.each(SITE_STYLES.map((style) => style.id))('%s', (id) => {
    let starter: SiteStarterPayload
    let home: Nodes
    let layout: Nodes
    beforeAll(async () => {
      starter = (await siteStyleStarter(id)) as SiteStarterPayload
      home = (starter.screens[0] as { nodes: Nodes }).nodes
      layout = (starter.layout as { nodes: Nodes }).nodes
    })

    it('is a starter that can start a site: one published Home page, a layout with its slot, a full theme', () => {
      expect(siteStarterRefusal(starter)).toBeNull()
      expect(starter.mode).toBe('base')
      expect(starter.facets.kind).toBe(id)
      expect(starter.screens).toHaveLength(1)
      expect(starter.screens[0]).toMatchObject({ displayName: 'Home', slug: '/' })
      expect(starter.theme.kind).toBe('full')
      expect(Object.values(layout).some((node) => node.componentId === SITE_STARTER_LAYOUT_SLOT_ID)).toBe(true)
    })

    it('keeps every node under the starter rule a published starter is held to', () => {
      for (const [nodes, options] of [
        [home, {}],
        [layout, { layout: true }],
      ] as const) {
        const sanitized = sanitizeSiteStarterNodes({ rootId: rootOf(nodes), nodes }, options)
        expect(sanitized.ok).toBe(true)
        if (sanitized.ok) expect(Object.keys(sanitized.nodes).sort()).toEqual(Object.keys(nodes).sort())
      }
    })

    it('is one tree, every child listed by a parent that exists', () => {
      for (const nodes of [home, layout]) {
        for (const [nodeId, node] of Object.entries(nodes)) {
          for (const child of node.nodes ?? []) expect(nodes[child]?.parentId).toBe(nodeId)
          if (node.parentId) expect(nodes[node.parentId]?.nodes).toContain(nodeId)
        }
      }
    })

    it('links only to Home, the one page it builds, and scrolls only to sections Home has', () => {
      const text = JSON.stringify({ home, layout })
      expect(text).not.toMatch(/"screenId"/)
      expect(text).not.toContain('nav-')
      for (const slug of text.match(/"screenSlug":"[^"]*"/g) ?? []) expect(slug).toBe('"screenSlug":"/"')
      const targets = [...text.matchAll(/leaf:([^"\\]+)/g)].map((match) => match[1])
      for (const target of targets) expect(home).toHaveProperty([target])
    })

    it('draws only photos both the site and the Besigner serve', () => {
      const sources = [...JSON.stringify({ home, layout }).matchAll(/"src":"([^"]+)"/g)].map((match) => match[1])
      expect(sources.length).toBeGreaterThan(0)
      for (const src of sources) {
        expect(src).toMatch(/^\/_static\/starter\//)
        expect(existsSync(join(root, 'apps/tenant/public', src))).toBe(true)
        expect(existsSync(join(root, 'apps/console/public', src))).toBe(true)
      }
    })

    it('names the site by its own name, never the example business\'s', () => {
      const text = JSON.stringify({ home, layout })
      expect(text).not.toContain(fixture.kinds[id].name)
      expect(JSON.stringify(layout)).toContain('{{host.businessName}}')
    })
  })
})
