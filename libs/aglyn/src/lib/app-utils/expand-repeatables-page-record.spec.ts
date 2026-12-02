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
 * A page rendered for ONE record (AGL-3475): a record template's routed record
 * fills the page's `{{item.*}}` tokens exactly as a repeat fills each copy's,
 * and a repeat inside that page keeps its own rows.
 *
 * The order is the whole contract, so these run the three steps the way the
 * composition does: the record into each repeat's filter, the expansion, then
 * the record into whatever the expansion left.
 */

import {
  type PageRecordScope,
  expandRepeatables,
  parseRepeatReadKey,
  repeatKeys,
  repeatReadKey,
  repeatReadKeys,
  substituteNodesRecordTokens,
  substituteRepeatFilterRecordTokens,
} from './expand-repeatables'

const compose = (nodes: any, rows: any, scope: PageRecordScope | null) =>
  substituteNodesRecordTokens(
    expandRepeatables(substituteRepeatFilterRecordTokens<any>(nodes, scope), rows),
    scope,
  ) as any

const page = () =>
  ({
    root: { $id: 'root', componentId: 'div', nodes: ['title', 'author', 'related'] },
    title: {
      $id: 'title',
      componentId: 'muiTypography',
      parentId: 'root',
      props: { children: '{{item.name}} in {{item.city}}', component: 'h1' },
    },
    author: {
      $id: 'author',
      componentId: 'muiTypography',
      parentId: 'root',
      props: { children: 'Crew lead: {{item.lead.name}}' },
    },
    related: {
      $id: 'related',
      componentId: 'muiStack',
      parentId: 'root',
      props: {
        repeatDataset: 'services',
        repeatFilter: 'category == {{item.category}}',
      },
      nodes: ['card'],
    },
    card: {
      $id: 'card',
      componentId: 'muiTypography',
      parentId: 'related',
      props: { children: '{{item.name}}' },
    },
  }) as any

const services = {
  records: [
    { $id: 's1', name: 'Roofing', category: 'exterior' },
    { $id: 's2', name: 'Siding', category: 'exterior' },
    { $id: 's3', name: 'Kitchens', category: 'interior' },
  ],
}

const scope: PageRecordScope = {
  record: { $id: 's1', name: 'Roofing', city: 'Austin', category: 'exterior', lead: 'p1' },
  model: { references: { lead: 'people' } },
  datasetsByKey: { people: { records: [{ $id: 'p1', name: 'Marisol' }] } },
}

describe('a page rendered for one record', () => {
  it('fills the page’s own tokens, one reference hop included', () => {
    const nodes = compose(page(), { services }, scope)
    expect(nodes.title.props.children).toBe('Roofing in Austin')
    expect(nodes.author.props.children).toBe('Crew lead: Marisol')
  })

  it('leaves a repeat inside the page its own rows', () => {
    const nodes = compose(page(), { services }, scope)
    const copies = (nodes.related.nodes as string[]).map((id) => nodes[id].props.children)
    expect(copies).toEqual(['Roofing', 'Siding'])
  })

  it('lets a repeat’s filter name the routed record', () => {
    const nodes = compose(page(), { services }, {
      ...scope,
      record: { ...scope.record, category: 'interior' },
    })
    const copies = (nodes.related.nodes as string[]).map((id) => nodes[id].props.children)
    expect(copies).toEqual(['Kitchens'])
  })

  it('prints nothing for a field the record lacks, as a repeat does (AGL-3616)', () => {
    const nodes = page()
    nodes.title.props.children = '{{item.missing}}'
    expect(compose(nodes, { services }, scope).title.props.children).toBe('')
  })

  it('is the expansion unchanged when there is no record', () => {
    const nodes = page()
    expect(substituteNodesRecordTokens(nodes, null)).toBe(nodes)
    expect(substituteRepeatFilterRecordTokens(nodes, undefined)).toBe(nodes)
  })

  it('never touches anything but a repeat’s filter before the expansion', () => {
    const nodes = page()
    const filtered = substituteRepeatFilterRecordTokens(nodes, scope) as any
    expect(filtered.related.props.repeatFilter).toBe('category == exterior')
    expect(filtered.card).toBe(nodes.card)
    expect(filtered.title).toBe(nodes.title)
    expect(nodes.related.props.repeatFilter).toBe('category == {{item.category}}')
  })
})

describe('a repeat’s filter in the key its rows are read under', () => {
  it('carries the routed record’s filter, so the reader filters before its window', () => {
    const filtered = substituteRepeatFilterRecordTokens(page(), scope) as any
    const [key] = repeatReadKeys(filtered)
    expect(parseRepeatReadKey(key)).toEqual({
      key: 'services',
      where: { fieldId: 'category', op: '==', value: 'exterior' },
    })
    // The plain keys — what invalidation and the read gate ask — are unchanged.
    expect(repeatKeys(filtered)).toEqual(['services'])
  })

  it('gives two filters over one dataset two keys, and no filter the plain key', () => {
    const node = (repeatFilter?: string) => ({
      props: { repeatDataset: ' services ', ...(repeatFilter ? { repeatFilter } : {}) },
    })
    expect(repeatReadKey(node('category == exterior'))).not.toBe(
      repeatReadKey(node('category == interior')),
    )
    expect(repeatReadKey(node())).toBe('services')
    expect(repeatReadKey(node('not a filter'))).toBe('services')
    expect(parseRepeatReadKey('services')).toEqual({ key: 'services' })
  })

  it('keeps the plain key while a filter still holds a token (the canvas)', () => {
    expect(repeatReadKeys(page())).toEqual(['services'])
  })

  it('keeps the plain key for a connection repeat', () => {
    expect(
      repeatReadKey({ props: { repeatConnection: 'shop/c1', repeatFilter: 'a == b' } }),
    ).toBe('connection:shop/c1')
  })

  it('expands from the filtered answer, else from the plain one', () => {
    const filtered = substituteRepeatFilterRecordTokens(page(), scope) as any
    const [key] = repeatReadKeys(filtered)
    // Rows the plain window never held: only the filtered answer has them.
    const late = { records: [{ $id: 's900', name: 'Gutters', category: 'exterior' }] }
    const fromFiltered = expandRepeatables(filtered, { [key]: late, services }) as any
    expect(
      (fromFiltered.related.nodes as string[]).map((id) => fromFiltered[id].props.children),
    ).toEqual(['Gutters'])
    const fromPlain = expandRepeatables(filtered, { services }) as any
    expect(
      (fromPlain.related.nodes as string[]).map((id) => fromPlain[id].props.children),
    ).toEqual(['Roofing', 'Siding'])
  })
})

describe('a page record answering hideIf / hideUnless (AGL-4263)', () => {
  const projectPage = () =>
    ({
      root: { $id: 'root', componentId: 'div', nodes: ['title', 'watch', 'live', 'tools', 'brand'] },
      title: {
        $id: 'title',
        componentId: 'muiTypography',
        parentId: 'root',
        props: { children: '{{item.name}}' },
      },
      watch: {
        $id: 'watch',
        componentId: 'muiBox',
        parentId: 'root',
        props: { component: 'section', hideUnless: '{{item.video}}' },
        nodes: ['heading', 'embed'],
      },
      heading: {
        $id: 'heading',
        componentId: 'muiTypography',
        parentId: 'watch',
        props: { children: 'Watch' },
      },
      embed: {
        $id: 'embed',
        componentId: 'videoEmbed',
        parentId: 'watch',
        props: { src: '{{item.video}}' },
      },
      live: {
        $id: 'live',
        componentId: 'muiButton',
        parentId: 'root',
        props: {
          href: '{{item.liveUrl}}',
          hideUnless: '{{item.liveUrl}}',
          children: 'Visit the live site',
        },
      },
      tools: {
        $id: 'tools',
        componentId: 'muiTypography',
        parentId: 'root',
        props: { children: 'Built with {{item.tools}}', hideIf: '{{item.private}}' },
      },
      brand: {
        $id: 'brand',
        componentId: 'muiTypography',
        parentId: 'root',
        props: { children: 'Brand', hideUnless: '{{host.showBrand}}' },
      },
    }) as any

  const record = (fields: Record<string, unknown>): PageRecordScope => ({
    record: { $id: 'p1', name: 'Project', ...fields },
  })

  it('prunes a hideUnless subtree whose field is empty', () => {
    const nodes = compose(projectPage(), {}, record({ video: '', tools: 'Aglyn' }))
    expect(nodes.watch).toBeUndefined()
    expect(nodes.heading).toBeUndefined()
    expect(nodes.embed).toBeUndefined()
    expect(nodes.live).toBeUndefined()
    expect(nodes.root.nodes).toEqual(['title', 'tools', 'brand'])
  })

  it('draws a hideUnless subtree whose field is filled, and drops the spent directive', () => {
    const video = 'https://www.youtube.com/watch?v=abc'
    const nodes = compose(
      projectPage(),
      {},
      record({ video, liveUrl: 'https://example.com' }),
    )
    expect(nodes.root.nodes).toEqual(['title', 'watch', 'live', 'tools', 'brand'])
    expect(nodes.watch.nodes).toEqual(['heading', 'embed'])
    expect(nodes.embed.props.src).toBe(video)
    expect('hideUnless' in nodes.watch.props).toBe(false)
    expect('hideUnless' in nodes.live.props).toBe(false)
    expect(nodes.live.props.href).toBe('https://example.com')
    expect('hideIf' in nodes.tools.props).toBe(false)
  })

  it('prunes a hideIf node whose field is truthy', () => {
    const nodes = compose(projectPage(), {}, record({ video: 'v', private: true }))
    expect(nodes.tools).toBeUndefined()
    expect(nodes.root.nodes).not.toContain('tools')
    expect(nodes.watch).toBeDefined()
  })

  it('leaves a host-token directive untouched', () => {
    const nodes = compose(projectPage(), {}, record({}))
    expect(nodes.brand.props.hideUnless).toBe('{{host.showBrand}}')
    expect(nodes.root.nodes).toContain('brand')
  })

  it('leaves a repeat’s copies to the repeat’s own rule', () => {
    const nodes = {
      root: { $id: 'root', componentId: 'div', nodes: ['list'] },
      list: {
        $id: 'list',
        componentId: 'muiStack',
        parentId: 'root',
        props: { repeatDataset: 'reviews' },
        nodes: ['reply'],
      },
      reply: {
        $id: 'reply',
        componentId: 'muiTypography',
        parentId: 'list',
        props: { children: '{{item.reply}}', hideUnless: '{{item.reply}}' },
      },
    } as any
    const reviews = {
      records: [
        { $id: 'r1', reply: 'Thanks!' },
        { $id: 'r2', reply: '' },
      ],
    }
    // The page's record has no reply; each copy answers from its own row.
    const composed = compose(nodes, { reviews }, record({}))
    const copies = (composed.list.nodes as string[]).map((id) => composed[id].props)
    expect(copies).toEqual([{ children: 'Thanks!' }])
  })
})
