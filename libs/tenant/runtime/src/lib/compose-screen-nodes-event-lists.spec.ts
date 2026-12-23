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
 * A date-driven Collection Entries block on a composed page (AGL-4292): the
 * block repeats only the next upcoming event, and the page's cache window is
 * held to the moment that event ends — the one page, and only a page that
 * holds such a list.
 */

const mockCapRenderWindow = jest.fn()
const mockGetPublishedLayoutVersion = jest.fn()
const mockGetComponents = jest.fn()
const mockGetVariables = jest.fn()
const mockGetFunctions = jest.fn()
const mockReadRepeatRows = jest.fn()
const mockGetPluginInstalls = jest.fn()
const mockGetForms = jest.fn()
const mockGetPublishedCollectionSource = jest.fn()

jest.mock('./get-layout-version', () => ({
  __esModule: true,
  default: (...a: unknown[]) => mockGetPublishedLayoutVersion(...a),
}))
jest.mock('./get-components', () => ({
  __esModule: true,
  default: (...a: unknown[]) => mockGetComponents(...a),
}))
jest.mock('./get-forms', () => ({
  __esModule: true,
  default: (...a: unknown[]) => mockGetForms(...a),
}))
jest.mock('@aglyn/aglyn/plugin-manager/repeat-rows', () => ({
  __esModule: true,
  readRepeatRows: (...a: unknown[]) => mockReadRepeatRows(...a),
}))
jest.mock('./get-plugin-installs', () => ({
  __esModule: true,
  default: (...a: unknown[]) => mockGetPluginInstalls(...a),
}))
jest.mock('./get-variables', () => ({
  __esModule: true,
  default: (...a: unknown[]) => mockGetVariables(...a),
  getFunctions: (...a: unknown[]) => mockGetFunctions(...a),
}))
jest.mock('./get-collection-content', () => ({
  __esModule: true,
  getPublishedCollectionSource: (...a: unknown[]) =>
    mockGetPublishedCollectionSource(...a),
}))
jest.mock('./apply-publish-schedule', () => ({
  __esModule: true,
  default: jest.fn(),
}))
jest.mock('./get-screen-version', () => ({
  __esModule: true,
  default: jest.fn(),
}))

jest.mock('@aglyn/tenant-data-admin/render-cache', () => ({
  __esModule: true,
  capRenderWindow: (...a: unknown[]) => mockCapRenderWindow(...a),
}))

import { composeNodesWithChrome } from './compose-screen-nodes'

const ROOT = '_@_'
const DAY = 24 * 60 * 60 * 1000

/** An all-day event `days` from now, in UTC. */
const eventIn = (slug: string, days: number) => ({
  $id: slug,
  title: slug,
  slug,
  event: {
    startDate: new Date(Date.now() + days * DAY).toISOString().slice(0, 10),
    timeZone: 'UTC',
  },
})

const page = (show?: string) => ({
  [ROOT]: { $id: ROOT, componentId: 'div', nodes: ['list'] },
  list: {
    $id: 'list',
    componentId: 'collectionEntries',
    pluginId: 'mui',
    parentId: ROOT,
    props: { collectionSlug: 'races', ...(show ? { show } : {}) },
    nodes: ['card'],
  },
  card: {
    $id: 'card',
    componentId: 'text',
    pluginId: 'mui',
    parentId: 'list',
    props: { children: '{{entry.title}}' },
  },
})

beforeEach(() => {
  jest.clearAllMocks()
  mockGetPublishedLayoutVersion.mockResolvedValue({ version: null })
  mockGetComponents.mockResolvedValue({ components: [] })
  mockGetForms.mockResolvedValue({ forms: [] })
  mockReadRepeatRows.mockResolvedValue({ datasets: [] })
  mockGetPluginInstalls.mockResolvedValue({ installs: [] })
  mockGetVariables.mockResolvedValue({ variables: [] })
  mockGetFunctions.mockResolvedValue({ functions: [] })
  mockGetPublishedCollectionSource.mockResolvedValue({
    collection: { slug: 'races' },
    entries: [eventIn('later', 40), eventIn('past', -10), eventIn('soon', 3)],
    categories: [],
    reachedBound: false,
  })
})

const titles = (nodes: Record<string, any>) =>
  (nodes['list'].nodes as string[]).map((id) => nodes[id].props.children)

describe('date-driven Collection Entries on a composed page (AGL-4292)', () => {
  it('shows the next upcoming event and holds the page until it ends', async () => {
    const nodes = await composeNodesWithChrome({
      hostId: 'h1',
      screenNodes: page('next') as never,
    })
    expect(titles(nodes as never)).toEqual(['soon'])
    expect(mockCapRenderWindow).toHaveBeenCalledTimes(1)
    const seconds = mockCapRenderWindow.mock.calls[0][0] as number
    // "soon" runs all day, three days out: it ends at the start of day four.
    expect(seconds).toBeGreaterThan(3 * 86400)
    expect(seconds).toBeLessThanOrEqual(4 * 86400 + 60)
  })

  it('lists upcoming soonest first and past most recent first', async () => {
    const upcoming = await composeNodesWithChrome({
      hostId: 'h1',
      screenNodes: page('upcoming') as never,
    })
    expect(titles(upcoming as never)).toEqual(['soon', 'later'])
    const past = await composeNodesWithChrome({
      hostId: 'h1',
      screenNodes: page('past') as never,
    })
    expect(titles(past as never)).toEqual(['past'])
  })

  it('leaves an ordinary list, and its cache window, as they were', async () => {
    const nodes = await composeNodesWithChrome({
      hostId: 'h1',
      screenNodes: page() as never,
    })
    expect(titles(nodes as never)).toEqual(['later', 'past', 'soon'])
    expect(mockCapRenderWindow).not.toHaveBeenCalled()
  })
})

describe('"the next event" on any button or link (AGL-4292)', () => {
  const header = () => ({
    [ROOT]: { $id: ROOT, componentId: 'div', nodes: ['cta'] },
    cta: {
      $id: 'cta',
      componentId: 'button',
      pluginId: 'mui',
      parentId: ROOT,
      props: {
        children: 'Next race: {{next.races.title}}',
        href: '{{next.races.url}}',
      },
    },
  })

  afterEach(() => jest.restoreAllMocks())

  it('binds to the next upcoming event and holds the page until it ends', async () => {
    const nodes: any = await composeNodesWithChrome({
      hostId: 'h1',
      screenNodes: header() as never,
    })
    expect(nodes.cta.props).toMatchObject({
      children: 'Next race: soon',
      href: '/races/soon',
    })
    expect(mockCapRenderWindow).toHaveBeenCalledTimes(1)
    expect(mockCapRenderWindow.mock.calls[0][0]).toBeLessThanOrEqual(4 * 86400 + 60)
  })

  it('moves to the following event on its own once that one has passed', async () => {
    const real = Date.now()
    jest.spyOn(Date, 'now').mockReturnValue(real + 5 * DAY)
    const nodes: any = await composeNodesWithChrome({
      hostId: 'h1',
      screenNodes: header() as never,
    })
    expect(nodes.cta.props).toMatchObject({
      children: 'Next race: later',
      href: '/races/later',
    })
  })

  it('renders nothing, never the token, when no event is ahead', async () => {
    mockGetPublishedCollectionSource.mockResolvedValue({
      collection: { slug: 'races' },
      entries: [eventIn('past', -10)],
      categories: [],
      reachedBound: false,
    })
    const nodes: any = await composeNodesWithChrome({
      hostId: 'h1',
      screenNodes: header() as never,
    })
    expect(nodes.cta.props).toMatchObject({ children: 'Next race: ', href: '' })
    expect(mockCapRenderWindow).not.toHaveBeenCalled()
  })
})
