/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it is
 * silently ignored.
 *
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

/*
 * A moved site's own datasets go with it (AGL-4260): a dataset shared with
 * the moving site alone lands in the new organization under the same id with
 * every record and its sharing; one it shares with other sites, or with every
 * site, stays — named, with the site's pages that repeat over it.
 *
 * Firestore is faked with real `array-contains` filters and a store keyed by
 * full path, so a write into the wrong organization shows up as one.
 */

type Doc = Record<string, unknown>

const store = new Map<string, Doc>()
const REMOVE = Symbol('arrayRemove')
let failSetUnder: string | null = null

jest.mock('firebase-admin/firestore', () => ({
  __esModule: true,
  FieldValue: { arrayRemove: (...values: unknown[]) => ({ [REMOVE]: values }) },
}))
jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => {
      throw new Error('the spec hands in its own Firestore')
    },
  },
}))
jest.mock('@aglyn/tenant-data-admin/server/live-page-usage', () => ({
  __esModule: true,
  readUsageSources: async () => {
    throw new Error('the spec hands in its own sources')
  },
}))
jest.mock('./dataset-live-pages', () => ({
  __esModule: true,
  DATASET_SCAN_LIMIT: 2000,
  // The real closure is `dataset-live-pages.spec.ts`'s; here, a screen whose
  // published tree names a key in `repeatDataset` repeats over it.
  screenIdsRepeatingDataset: (keys: Set<string>, sources: { screens: Array<{ id: string; nodes: Doc }> }) =>
    sources.screens
      .filter((screen) =>
        Object.values(screen.nodes ?? {}).some((node) =>
          keys.has(String((node as { props?: Doc })?.props?.['repeatDataset'] ?? '')),
        ),
      )
      .map((screen) => screen.id),
}))
jest.mock('@aglyn/aglyn/app-utils/plan-entitlements', () => ({
  __esModule: true,
  checkEntitlement: (org: Doc | null) => org?.['noDataStoreForSpec'] !== true,
  checkDatasetQuota: (org: Doc | null, used: number) => {
    const limit = Number(org?.['datasetLimitForSpec'] ?? 50)
    return { allowed: used < limit, limit }
  },
}))

function snapshotOf(path: string) {
  return {
    id: path.split('/').pop() as string,
    ref: docRef(path),
    exists: store.has(path),
    get: (field: string) => store.get(path)?.[field],
    data: () => store.get(path),
  }
}

function docRef(path: string): any {
  return {
    path,
    id: path.split('/').pop(),
    collection: (name: string) => collectionRef(`${path}/${name}`),
    get: async () => snapshotOf(path),
    async set(value: Doc) {
      if (failSetUnder && path.startsWith(failSetUnder)) throw new Error('write refused')
      store.set(path, { ...value })
    },
    async update(value: Doc) {
      const previous = store.get(path)
      if (!previous) throw new Error('NOT_FOUND')
      const next: Doc = { ...previous }
      for (const [key, entry] of Object.entries(value)) {
        const removed = (entry as { [REMOVE]?: unknown[] })?.[REMOVE]
        next[key] = removed
          ? ((previous[key] as unknown[]) ?? []).filter((held) => !removed.includes(held))
          : entry
      }
      store.set(path, next)
    },
    async listCollections() {
      const names = new Set<string>()
      for (const key of store.keys()) {
        if (!key.startsWith(`${path}/`)) continue
        names.add(key.slice(path.length + 1).split('/')[0])
      }
      return [...names].map((name) => collectionRef(`${path}/${name}`))
    },
  }
}

function children(path: string): string[] {
  return [...store.keys()].filter(
    (key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'),
  )
}

function collectionRef(path: string): any {
  const query = (rows: () => string[]): any => ({
    where: (field: string, op: string, value: unknown) =>
      query(() =>
        rows().filter((key) => {
          const held = store.get(key)?.[field]
          return op === 'array-contains' ? Array.isArray(held) && held.includes(value) : held === value
        }),
      ),
    count: () => ({ get: async () => ({ data: () => ({ count: rows().length }) }) }),
    async get() {
      const docs = rows().map(snapshotOf)
      return { docs, size: docs.length }
    },
  })
  return { id: path.split('/').pop(), doc: (id: string) => docRef(`${path}/${id}`), ...query(() => children(path)) }
}

const firestore = {
  collection: (name: string) => collectionRef(name),
  batch() {
    const writes: Array<() => Promise<void>> = []
    return {
      set: (ref: any, value: Doc) => writes.push(() => ref.set(value)),
      commit: async () => {
        for (const write of writes) await write()
      },
    }
  },
  async recursiveDelete(ref: { path: string }) {
    for (const key of [...store.keys()]) {
      if (key === ref.path || key.startsWith(`${ref.path}/`)) store.delete(key)
    }
  },
}

import {
  copySiteDatasets,
  finishSiteDatasetsMove,
  previewSiteDatasetsMove,
  undoSiteDatasetsCopy,
} from './dataset-site-move'

const screens = [
  { id: 's-home', versionId: 'v1', nodes: { a: { props: { repeatDataset: 'portfolio' } } } },
  { id: 's-about', versionId: 'v1', nodes: { a: { props: { repeatDataset: 'team' } } } },
  { id: 's-leads', versionId: 'v1', nodes: { a: { props: { repeatDataset: 'Leads' } } } },
]
const deps = {
  firestore: () => firestore as never,
  readSources: async () => ({ screens, layouts: [], components: [] }) as never,
}
const REQUEST = { orgId: 'from', hostId: 'h1', toOrgId: 'to' }
const PORTFOLIO = 'orgs/from/datasets/portfolio'
const TEAM = 'orgs/from/datasets/team'
const EVERY = 'orgs/from/datasets/leads'
const UNUSED = 'orgs/from/datasets/unused'

beforeEach(() => {
  store.clear()
  failSetUnder = null
  store.set('hosts/h1', { orgId: 'from', screens: { 's-home': 'index', 's-about': 'about', 's-leads': 'leads' } })
  store.set('hosts/h1/recordPages/s-project', { datasetId: 'team', base: 'people' })
  store.set('orgs/to', { name: 'New Co' })
  store.set(PORTFOLIO, { displayName: 'Portfolio projects', nameLower: 'portfolio projects', visibleTo: ['host:h1'], fields: ['title'] })
  for (let index = 0; index < 53; index += 1) {
    store.set(`${PORTFOLIO}/records/r${index}`, { values: { title: `Project ${index}` }, order: index })
  }
  store.set(TEAM, { displayName: 'Team', visibleTo: ['host:h1', 'host:h2'] })
  store.set(`${TEAM}/records/t1`, { values: { name: 'Ana' } })
  store.set(EVERY, { displayName: 'Leads', visibleTo: ['org'] })
  store.set(UNUSED, { displayName: 'Unused everywhere', visibleTo: ['org'] })
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => jest.restoreAllMocks())

describe('previewing a site move (AGL-4260)', () => {
  it('lists the site-only dataset as moving with its records, and what stays with the pages it empties', async () => {
    const before = new Map(store)
    const preview = await previewSiteDatasetsMove(REQUEST, deps)
    expect(preview.moving).toEqual([{ id: 'portfolio', name: 'Portfolio projects', items: 53 }])
    expect(preview.staying).toEqual([
      { id: 'leads', name: 'Leads', sharedWith: 'all', pages: ['/leads'] },
      { id: 'team', name: 'Team', sharedWith: 'sites', pages: ['/about', '/people/…'] },
    ])
    expect(preview.refusals).toEqual([])
    // An all-sites dataset no page here uses is left out.
    expect(preview.staying.map((one) => one.id)).not.toContain('unused')
    expect(new Map(store)).toEqual(before)
  })

  it('refuses an id the destination already holds, and says a name it already holds', async () => {
    store.set('orgs/to/datasets/portfolio', { displayName: 'Something else' })
    store.set('orgs/to/datasets/other', { displayName: 'Portfolio projects', nameLower: 'portfolio projects' })
    const preview = await previewSiteDatasetsMove(REQUEST, deps)
    expect(preview.refusals).toEqual([expect.stringMatching(/already has a dataset with the id of "Portfolio projects"/)])
    expect(preview.notes.join(' ')).toMatch(/already has a dataset named "Portfolio projects"/)
  })

  it('says when a moving dataset links into one that stays, and when the destination plan has no room', async () => {
    store.set(PORTFOLIO, {
      ...store.get(PORTFOLIO),
      model: { fields: { owner: { type: 'reference', reference: { datasetId: 'team' } } } },
    })
    store.set('orgs/to', { name: 'New Co', datasetLimitForSpec: 0, noDataStoreForSpec: true })
    const notes = (await previewSiteDatasetsMove(REQUEST, deps)).notes.join(' ')
    expect(notes).toMatch(/links its records to dataset team, which stays/)
    expect(notes).toMatch(/plan does not include datasets/)
    expect(notes).toMatch(/over its limit/)
  })
})

describe('moving a site’s datasets (AGL-4260)', () => {
  it('copies the site-only dataset under the same id with every record, then removes the original after the flip', async () => {
    expect(await copySiteDatasets(REQUEST, deps)).toBe(1)
    expect(store.get('orgs/to/datasets/portfolio')).toEqual(store.get(PORTFOLIO))
    expect(children('orgs/to/datasets/portfolio/records')).toHaveLength(53)
    // Nothing removed until the flip has landed.
    expect(store.has(PORTFOLIO)).toBe(true)

    // A record written between the copy and the finish is kept.
    store.set(`${PORTFOLIO}/records/late`, { values: { title: 'Late' } })
    await finishSiteDatasetsMove(REQUEST, deps)

    expect(store.has(PORTFOLIO)).toBe(false)
    expect(children(`${PORTFOLIO}/records`)).toHaveLength(0)
    expect(children('orgs/to/datasets/portfolio/records')).toHaveLength(54)
    expect(store.get('orgs/to/datasets/portfolio')?.['visibleTo']).toEqual(['host:h1'])
  })

  it('leaves a shared dataset where it is, records intact, without the moved site', async () => {
    await copySiteDatasets(REQUEST, deps)
    await finishSiteDatasetsMove(REQUEST, deps)
    expect(store.get(TEAM)?.['visibleTo']).toEqual(['host:h2'])
    expect(store.has(`${TEAM}/records/t1`)).toBe(true)
    expect(store.has('orgs/to/datasets/team')).toBe(false)
    expect(store.get(EVERY)).toEqual({ displayName: 'Leads', visibleTo: ['org'] })
  })

  it('refuses to copy over a dataset the destination already holds, writing nothing', async () => {
    store.set('orgs/to/datasets/portfolio', { displayName: 'Theirs' })
    await expect(copySiteDatasets(REQUEST, deps)).rejects.toThrow(/already holds dataset portfolio/)
    expect(store.get('orgs/to/datasets/portfolio')).toEqual({ displayName: 'Theirs' })
    expect(store.has(PORTFOLIO)).toBe(true)
  })

  it('removes its partial copy when a write fails, and the original is untouched', async () => {
    failSetUnder = 'orgs/to/datasets/portfolio/records/r40'
    await expect(copySiteDatasets(REQUEST, deps)).rejects.toThrow('write refused')
    expect([...store.keys()].some((key) => key.startsWith('orgs/to/datasets/'))).toBe(false)
    expect(children(`${PORTFOLIO}/records`)).toHaveLength(53)
  })

  it('undoes the copy when the flip does not land', async () => {
    await copySiteDatasets(REQUEST, deps)
    await undoSiteDatasetsCopy(REQUEST, deps)
    expect([...store.keys()].some((key) => key.startsWith('orgs/to/datasets/'))).toBe(false)
    expect(children(`${PORTFOLIO}/records`)).toHaveLength(53)
  })
})
