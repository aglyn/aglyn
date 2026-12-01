/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it
 * is silently ignored and this runs on jsdom, where the route's `Response`
 * helpers are unavailable.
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

/**
 * The pageview collector (AGL-82) and its AGL-1844 expansion — UTM capture,
 * visitor approximation, retention stamps and the spoofed-host gate — driven
 * through the real route with a fake Firestore.
 *
 * The counters under test are metered-invoice inputs (`analytics/{day}.total`
 * prices page views), so the assertions are about the exact document a beacon
 * leaves behind: which fields exist, which do not, and the precise numbers.
 * The fake `set(merge)` merges maps RECURSIVELY and applies increments at the
 * leaves, because that is what Firestore does and a shallow fake would
 * fabricate both false greens and false reds on the nested `paths`/`utm`
 * maps.
 */

// STATIC import, never `require` (AGL-2413): a dynamic require of a workspace
// library adds a lazy edge to the nx graph, and `tenant:lint` then rejects
// EVERY static import of that library across the app — 20+ errors in files
// this spec never touched.
import {
  PLAN_ENTITLEMENTS,
  bandwidthCapEngaged,
  checkBandwidthAbuseCeiling,
  pageViewsFromBandwidthGb,
} from '@aglyn/aglyn/server'
import {
  registerPluginSiteBeacon,
  type PluginSiteBeaconRequest,
} from '@aglyn/aglyn/plugin-manager/plugin-site-beacons'
import { resetPluginServicesForTests } from '@aglyn/aglyn/plugin-manager/plugin-services'

/**
 * Noon on the 10th of the REAL current month. The suites that fake Date pin it
 * mid-month so the 72-hour grace never outlasts the month, and it has to be
 * THIS month: month keys computed before the clock is faked (`MONTH`, the
 * planted analytics documents) would otherwise name a different month than the
 * code under test, which is what redded these on 2026-12-01.
 */
function midThisMonth(): number {
  const now = new Date()
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 10, 12)
}

const HOST_ID = 'host-1'
const DAY = new Date().toISOString().slice(0, 10)

type Increment = { __increment: number }
const mockIsIncrement = (value: unknown): value is Increment =>
  typeof value === 'object' && value !== null && '__increment' in (value as any)

let mockStore: Record<string, Record<string, any>> = {}
/**
 * What a plugin that claims the `overlay` beacon field was handed. A stand-in
 * owner: what the overlay counters write is the Marketing plugin's own spec
 * (`overlay-beacon.spec.ts`); this file holds the collector's half — which
 * beacons reach an owner, after which gates, with what.
 */
let pluginBeacons: PluginSiteBeaconRequest[] = []
/** Makes the stand-in owner's counter throw. */
let pluginBeaconThrows = false
let mockEmitted: Array<{ hostId: string; event: string }> = []
let mockHostReads = 0
/** The owning org the ceiling resolves the plan from (AGL-2155). */
let mockOrgForHost: Record<string, any> | undefined
/**
 * The AGL-1627 lockdown verdict `getSiteLockdown` answers. `null` is "no
 * active lock", which is every pre-existing case in this file.
 */
let mockLockdown: Record<string, any> | null = null
/**
 * Verdict reads, counted inside the mock factory rather than by reassigning
 * the export: `loadRoute` uses `jest.isolateModules`, so the route binds a
 * module instance the test's own `require` does not necessarily hand back,
 * and a monkey-patch applied afterwards silently counts nothing.
 */
let mockLockdownReads = 0
/** Makes the verdict reader itself throw, to prove the gate fails open. */
let mockLockdownThrows = false
let mockStaffNotices: Array<Record<string, unknown>> = []
let mockManagerNotices: Array<Record<string, unknown>> = []

/** Recursive merge with increments applied at the leaves, like Firestore. */
const mockApplyMerge = (
  base: Record<string, any>,
  patch: Record<string, any>,
): Record<string, any> => {
  const next: Record<string, any> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (mockIsIncrement(value)) {
      next[key] = Number(next[key] ?? 0) + value.__increment
    } else if (
      typeof value === 'object' &&
      value !== null &&
      !(value instanceof Date) &&
      !Array.isArray(value)
    ) {
      next[key] = mockApplyMerge(
        typeof next[key] === 'object' && next[key] !== null ? next[key] : {},
        value,
      )
    } else {
      next[key] = value
    }
  }
  return next
}

const mockDocHandle = (path: string): any => ({
  path,
  get: async () => {
    if (path.startsWith('hosts/') && path.split('/').length === 2) {
      mockHostReads += 1
    }
    const data = mockStore[path]
    return {
      exists: data !== undefined,
      ref: mockDocHandle(path),
      data: () => data,
      get: (field: string) => data?.[field],
    }
  },
  set: async (patch: Record<string, any>, options?: { merge?: boolean }) => {
    const base = options?.merge ? (mockStore[path] ?? {}) : {}
    mockStore[path] = mockApplyMerge(base, patch)
  },
  update: async (patch: Record<string, any>) => {
    // Real update() throws on a missing doc — the route relies on that to
    // avoid resurrecting deleted overlays, so the fake must model it.
    if (mockStore[path] === undefined) {
      throw new Error(`no document at ${path}`)
    }
    const next = { ...mockStore[path] }
    for (const [dotted, value] of Object.entries(patch)) {
      const segments = dotted.split('.')
      let cursor: Record<string, any> = next
      for (const segment of segments.slice(0, -1)) {
        cursor[segment] = { ...(cursor[segment] ?? {}) }
        cursor = cursor[segment]
      }
      const leaf = segments[segments.length - 1]
      cursor[leaf] = mockIsIncrement(value)
        ? Number(cursor[leaf] ?? 0) + value.__increment
        : value
    }
    mockStore[path] = next
  },
  collection: (name: string) => mockCollectionHandle(`${path}/${name}`),
})

/**
 * Documents-by-id range query (AGL-2155). The bandwidth ceiling sums the
 * month's `analytics/{day}` docs with the SAME documentId range query
 * `report-usage` uses, so the fake has to model that query and not a
 * convenient stand-in: an `.get()` that returned every doc in the collection
 * would make a ceiling that ignored the month boundary look correct.
 */
const mockQueryHandle = (
  path: string,
  bounds: { gte?: string; lte?: string; eq?: [string, string] },
): any => ({
  where: (field: unknown, op: string, value: string) =>
    mockQueryHandle(path, {
      ...bounds,
      ...(op === '>=' ? { gte: value } : {}),
      ...(op === '<=' ? { lte: value } : {}),
      // A field equality (the cap's sites-of-the-org read, AGL-4232).
      ...(op === '==' && typeof field === 'string' ? { eq: [field, value] as [string, string] } : {}),
    }),
  select: () => mockQueryHandle(path, bounds),
  limit: () => mockQueryHandle(path, bounds),
  get: async () => {
    const prefix = `${path}/`
    const docs = Object.entries(mockStore)
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, data]) => ({ id: key.slice(prefix.length), data }))
      .filter(({ id }) => !id.includes('/'))
      .filter(({ id }) => (bounds.gte === undefined ? true : id >= bounds.gte))
      .filter(({ id }) => (bounds.lte === undefined ? true : id <= bounds.lte))
      .filter(({ data }) => (bounds.eq === undefined ? true : data?.[bounds.eq[0]] === bounds.eq[1]))
    return {
      docs: docs.map(({ id, data }) => ({
        id,
        ref: mockDocHandle(`${path}/${id}`),
        get: (field: string) => data?.[field],
        data: () => data,
      })),
    }
  },
})

const mockCollectionHandle = (path: string) => ({
  doc: (id: string) => mockDocHandle(`${path}/${id}`),
  where: (field: unknown, op: string, value: string) =>
    mockQueryHandle(path, {}).where(field, op, value),
})

jest.mock('firebase-admin/firestore', () => ({
  __esModule: true,
  FieldValue: {
    increment: (by: number) => ({ __increment: by }),
    serverTimestamp: () => 'server-timestamp',
  },
}))

jest.mock('@aglyn/tenant-data-admin', () => {
  // The barrel drags the whole admin surface in; the route needs little. The
  // rate limiter and the retention helper are required FOR REAL (both pure
  // modules) so the route runs their actual arithmetic, not a fake of it.
  const apiHttp = jest.requireActual(
    '../../../libs/tenant/data/admin/src/lib/server/api-http',
  )
  const retention = jest.requireActual(
    '../../../libs/tenant/data/admin/src/lib/server/analytics-retention',
  )
  return {
    __esModule: true,
  // The one engage write every cap writer shares (AGL-4232), for real, over
  // this suite's own store.
  engageBandwidthCap: (options: unknown) =>
    jest
      .requireActual('../../../libs/tenant/data/admin/src/lib/server/bandwidth-cap-engage')
      .engageBandwidthCap(options),
    ...apiHttp,
    ...retention,
    firebaseAdmin: {
      app: () => ({
        firestore: () => ({
          collection: (name: string) => mockCollectionHandle(name),
          // The engage writer's transaction (AGL-4232), over this store.
          runTransaction: async (body: (tx: any) => Promise<unknown>) => {
            const pending: Array<Promise<unknown>> = []
            const result = await body({
              get: (ref: any) => ref.get(),
              set: (ref: any, value: unknown, options?: unknown) => {
                pending.push(ref.set(value, options))
              },
              update: (ref: any, value: unknown) => {
                pending.push(ref.update(value))
              },
            })
            await Promise.all(pending)
            return result
          },
        }),
      }),
      // The documentId() sentinel the ceiling's month query uses. Opaque —
      // `mockQueryHandle` filters on the doc id regardless, which is the only
      // field path this route ever ranges on.
      firestore: { FieldPath: { documentId: () => '__name__' } },
    },
    // AGL-2155. Present in the mock because the route calls them; a wholesale
    // mock is a closed world and a missing export here is a TypeError inside
    // the route's try/catch — i.e. a silently skipped ceiling that every
    // assertion below would still pass.
    getOrgForHost: async (hostId: string) =>
      mockOrgForHost === undefined
        ? null
        : { orgId: 'org-1', org: mockOrgForHost, hostId },
    notifyStaff: async (payload: Record<string, unknown>) => {
      mockStaffNotices.push(payload)
    },
    notifyHostManagers: async (
      hostId: string,
      payload: Record<string, unknown>,
    ) => {
      mockManagerNotices.push({ hostId, ...payload })
    },
    // AGL-1627. Same closed-world hazard the comment above records: without
    // this export the route's `telemetryFrozen` throws a TypeError inside its
    // own try/catch, the beacon 204s having written nothing, and a test
    // asserting "frozen" would pass for entirely the wrong reason.
    getSiteLockdown: async () => {
      mockLockdownReads += 1
      if (mockLockdownThrows) throw new Error('firestore unreachable')
      return mockLockdown
    },
  }
})

jest.mock('@aglyn/tenant-runtime', () => ({
  // Every server door captures through `captureHostContact` (AGL-2605), which
  // is `upsertHostContact` plus the contactCreated announcement. The stub
  // hands the call to whichever double this spec keeps for the writer — the
  // runtime mock's own, or the data-admin mock's when the spec doubles the
  // data layer instead — so assertions on its options read the same calls.
  captureHostContact: (...args: unknown[]) => {
    const runtime = jest.requireMock('@aglyn/tenant-runtime') as {
      upsertHostContact?: (...a: unknown[]) => unknown
    }
    const dataAdmin = jest.requireMock('@aglyn/tenant-data-admin') as {
      upsertHostContact?: (...a: unknown[]) => unknown
    }
    return (runtime.upsertHostContact ?? dataAdmin.upsertHostContact)?.(...args)
  },
  __esModule: true,
  emitHostEvent: (hostId: string, event: string) => {
    mockEmitted.push({ hostId, event })
    return Promise.resolve()
  },
}))

const loadRoute = () => {
  let route: typeof import('../app/api/analytics/collect/route')
  jest.isolateModules(() => {
    route = require('../app/api/analytics/collect/route')
  })
  return route!
}

const beacon = (
  body: Record<string, unknown>,
  options?: { ip?: string; userAgent?: string; host?: string },
) =>
  new Request('https://site.example/api/analytics/collect', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'content-type': 'text/plain',
      'x-forwarded-for': options?.ip ?? '203.0.113.7',
      'user-agent': options?.userAgent ?? 'Mozilla/5.0 (Macintosh)',
      host: options?.host ?? 'site.example',
    },
  })

// Read at call time, so a describe that pins the clock (the bandwidth grace
// ones below) finds the day the handler wrote under, not the file's load day.
const dayDoc = () =>
  mockStore[`hosts/${HOST_ID}/analytics/${new Date().toISOString().slice(0, 10)}`]

beforeEach(() => {
  mockStore = {
    // The host exists — the AGL-1844 spoof gate reads this.
    [`hosts/${HOST_ID}`]: { subdomain: 'site' },
  }
  pluginBeacons = []
  pluginBeaconThrows = false
  resetPluginServicesForTests()
  registerPluginSiteBeacon(
    {
      field: 'overlay',
      async count(request) {
        if (pluginBeaconThrows) throw new Error('the owner fell over')
        pluginBeacons.push(request)
      },
    },
    { pluginId: 'stand-in-overlays' },
  )
  mockEmitted = []
  mockHostReads = 0
  mockOrgForHost = { $id: 'org-1', plan: 'free' }
  mockLockdown = null
  mockLockdownReads = 0
  mockLockdownThrows = false
  mockStaffNotices = []
  mockManagerNotices = []
})

describe('pageview counting (AGL-82 baseline)', () => {
  it('counts a pageview into the day doc with path, device and referrer', async () => {
    const route = loadRoute()
    const response = await route.POST(
      beacon({
        hostId: HOST_ID,
        path: '/pricing',
        referrer: 'https://news.example/post',
      }),
    )
    expect(response.status).toBe(204)
    expect(dayDoc()).toBeDefined()
    expect(dayDoc().total).toBe(1)
    expect(dayDoc().paths['/pricing']).toBe(1)
    expect(dayDoc().devices.desktop).toBe(1)
    expect(dayDoc().referrers['news_example']).toBe(1)
    expect(mockEmitted).toEqual([{ hostId: HOST_ID, event: 'pageView' }])
  })

  it('attributes the pageview to the screen day doc when screenId rides along', async () => {
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/', screenId: 'scr-1' }))
    const screenDoc = mockStore[`hosts/${HOST_ID}/screenAnalytics/scr-1:${DAY}`]
    expect(screenDoc).toBeDefined()
    expect(screenDoc.total).toBe(1)
    expect(screenDoc.screenId).toBe('scr-1')
    expect(screenDoc.day).toBe(DAY)
  })
})

describe('UTM capture (AGL-1844)', () => {
  it('counts utm source/medium/campaign into the day doc as opaque components', async () => {
    const route = loadRoute()
    await route.POST(
      beacon({
        hostId: HOST_ID,
        path: '/',
        utmSource: 'newsletter',
        utmMedium: 'email',
        utmCampaign: 'aug-launch',
      }),
    )
    await route.POST(
      beacon({ hostId: HOST_ID, path: '/other', utmSource: 'newsletter' }),
    )
    expect(dayDoc().total).toBe(2)
    expect(dayDoc().utm.source.newsletter).toBe(2)
    expect(dayDoc().utm.medium.email).toBe(1)
    expect(dayDoc().utm.campaign['aug-launch']).toBe(1)
  })

  it('writes no utm field at all when the beacon carries none', async () => {
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(dayDoc().total).toBe(1)
    expect(dayDoc().utm).toBeUndefined()
  })

  it('sanitizes utm values into Firestore-safe map keys and caps their length', async () => {
    const route = loadRoute()
    await route.POST(
      beacon({
        hostId: HOST_ID,
        path: '/',
        utmSource: 'bad.$key#[1]',
        utmCampaign: 'x'.repeat(500),
      }),
    )
    expect(dayDoc().utm.source['bad__key__1_']).toBe(1)
    const campaignKeys = Object.keys(dayDoc().utm.campaign)
    expect(campaignKeys).toHaveLength(1)
    expect(campaignKeys[0].length).toBeLessThanOrEqual(80)
  })

  it('caps distinct utm values per host/day/param — known values keep counting', async () => {
    const route = loadRoute()
    for (let index = 0; index < 50; index += 1) {
      await route.POST(
        beacon({ hostId: HOST_ID, path: '/', utmSource: `s${index}` }),
      )
    }
    // 51st DISTINCT value is dropped; the map stays bounded.
    await route.POST(
      beacon({ hostId: HOST_ID, path: '/', utmSource: 'one-too-many' }),
    )
    expect(Object.keys(dayDoc().utm.source)).toHaveLength(50)
    expect(dayDoc().utm.source['one-too-many']).toBeUndefined()
    // A value that made it in before the cap still counts…
    await route.POST(beacon({ hostId: HOST_ID, path: '/', utmSource: 's0' }))
    expect(dayDoc().utm.source.s0).toBe(2)
    // …and the pageview itself is never dropped with the label.
    expect(dayDoc().total).toBe(52)
  })
})

describe('visitor approximation (AGL-1844)', () => {
  it('increments visitors only when the client claims the first visit of its day', async () => {
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/', newVisit: true }))
    await route.POST(beacon({ hostId: HOST_ID, path: '/pricing' }))
    expect(dayDoc().total).toBe(2)
    expect(dayDoc().visitors).toBe(1)
  })

  it('treats a non-boolean newVisit claim as absent', async () => {
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/', newVisit: 'yes' }))
    expect(dayDoc().total).toBe(1)
    expect(dayDoc().visitors).toBeUndefined()
  })
})

describe('retention stamps (AGL-1844)', () => {
  const expected = Date.parse(`${DAY}T00:00:00Z`) + 400 * 24 * 60 * 60 * 1000

  it('stamps host and screen day docs with a day-anchored expiresAt 400 days out', async () => {
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/', screenId: 'scr-1' }))
    for (const path of [
      `hosts/${HOST_ID}/analytics/${DAY}`,
      `hosts/${HOST_ID}/screenAnalytics/scr-1:${DAY}`,
    ]) {
      const expiresAt = mockStore[path].expiresAt
      expect(expiresAt).toBeInstanceOf(Date)
      expect((expiresAt as Date).getTime()).toBe(expected)
    }
  })

  it('hands a plugin beacon the day and its expiry, and counts no pageview', async () => {
    const route = loadRoute()
    const response = await route.POST(beacon({ hostId: HOST_ID, overlay: 'barImpression' }))
    expect(response.status).toBe(204)
    expect(pluginBeacons).toHaveLength(1)
    const [handed] = pluginBeacons
    expect(handed.hostId).toBe(HOST_ID)
    expect(handed.day).toBe(DAY)
    // The platform's retention, so a day document the owner creates alone is
    // still swept.
    expect(handed.dayExpiresAt).toBeInstanceOf(Date)
    expect(handed.dayExpiresAt.getTime()).toBe(expected)
    expect(handed.body).toMatchObject({ overlay: 'barImpression' })
    expect(dayDoc()).toBeUndefined()
  })

  it('answers 204 when the owner’s counter fails', async () => {
    pluginBeaconThrows = true
    const route = loadRoute()
    const response = await route.POST(beacon({ hostId: HOST_ID, overlay: 'barImpression' }))
    expect(response.status).toBe(204)
    expect(dayDoc()).toBeUndefined()
  })
})

describe('spoofed-host gate (AGL-1844, AGL-510)', () => {
  it('writes nothing and fires no host event for a hostId that does not exist', async () => {
    const route = loadRoute()
    const response = await route.POST(
      beacon({ hostId: 'no-such-host', path: '/' }),
    )
    expect(response.status).toBe(204)
    expect(mockStore[`hosts/no-such-host/analytics/${DAY}`]).toBeUndefined()
    expect(mockEmitted).toEqual([])
  })

  it('hands no plugin beacon on for a spoofed hostId either', async () => {
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: 'no-such-host', overlay: 'popupImpression' }),
    )
    expect(pluginBeacons).toEqual([])
    expect(mockStore[`hosts/no-such-host/analytics/${DAY}`]).toBeUndefined()
  })

  it('rejects hostIds that are not plain document ids', async () => {
    const route = loadRoute()
    for (const hostId of ['a/b', '__reserved__', 'bad id']) {
      await route.POST(beacon({ hostId, path: '/' }))
    }
    // No day doc, no host-existence read either — malformed ids fail the
    // charset wall before anything touches Firestore.
    expect(
      Object.keys(mockStore).filter((path) => path.includes('analytics')),
    ).toHaveLength(0)
    expect(mockHostReads).toBe(0)
  })

  it('answers existence from the per-instance cache, not a read per beacon', async () => {
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    await route.POST(beacon({ hostId: HOST_ID, path: '/two' }))
    await route.POST(beacon({ hostId: HOST_ID, path: '/three' }))
    expect(mockHostReads).toBe(1)
    expect(dayDoc().total).toBe(3)
  })
})


/**
 * Dwell time (AGL-2182). `/product/analytics`'s per-screen mockup shows
 * `Avg. time 2m 04s / on this screen`, and nothing in this pipeline
 * recorded duration of any kind — the metric was not under-reported, it
 * was unmeasurable.
 *
 * The first assertion is the one that matters most: a dwell beacon must
 * not be a pageview. These counters are metered-invoice inputs, and a
 * second beacon per visit landing in `total` would double every customer's
 * page-view bill.
 */
describe('dwell time (AGL-2182)', () => {
  const screenDoc = () =>
    mockStore[`hosts/${HOST_ID}/screenAnalytics/screen-1:${DAY}`]

  it('records the dwell WITHOUT counting a pageview', async () => {
    const route = loadRoute()
    const response = await route.POST(
      beacon({ hostId: HOST_ID, screenId: 'screen-1', dwellMs: 124_000 }),
    )
    expect(response.status).toBe(204)
    expect(screenDoc().dwellMs).toBe(124_000)
    expect(screenDoc().dwellSamples).toBe(1)
    // The host-wide day doc must not exist at all — no total, no path, no
    // device, and no `pageView` automation fired.
    expect(dayDoc()).toBeUndefined()
    expect(screenDoc().total).toBeUndefined()
    expect(mockEmitted).toEqual([])
  })

  it('sums across visits so the average has a divisor', async () => {
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: HOST_ID, screenId: 'screen-1', dwellMs: 10_000 }),
    )
    await route.POST(
      beacon({ hostId: HOST_ID, screenId: 'screen-1', dwellMs: 20_000 }),
    )
    expect(screenDoc().dwellMs).toBe(30_000)
    expect(screenDoc().dwellSamples).toBe(2)
  })

  it('clamps a tab left open overnight rather than dropping it', async () => {
    // One 9-hour reading would drag a screen's average past every real
    // one. Clamped, not discarded: a long visit IS a visit, and dropping
    // it biases the mean downward on exactly the screens people read.
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: HOST_ID, screenId: 'screen-1', dwellMs: 9 * 3_600_000 }),
    )
    expect(screenDoc().dwellMs).toBe(30 * 60_000)
    expect(screenDoc().dwellSamples).toBe(1)
  })

  it('ignores a sub-second reading', async () => {
    // A bounce or a prefetch. Counting it as a sample would drag the
    // average down with a number that says nothing about reading.
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: HOST_ID, screenId: 'screen-1', dwellMs: 300 }),
    )
    expect(screenDoc()).toBeUndefined()
  })

  it('writes nothing for a dwell with no screen to attribute it to', async () => {
    // The host-wide day doc has no time dimension and the console reads
    // this per screen, so there is nowhere for it to go.
    const route = loadRoute()
    const response = await route.POST(
      beacon({ hostId: HOST_ID, dwellMs: 60_000 }),
    )
    expect(response.status).toBe(204)
    expect(dayDoc()).toBeUndefined()
    expect(
      Object.keys(mockStore).filter((path) => path.includes('screenAnalytics')),
    ).toHaveLength(0)
  })

  it('still refuses a spoofed host', async () => {
    // The AGL-1844 gate runs before the branch, not inside the pageview
    // path — a new branch must not open a new door.
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: 'no-such-host', screenId: 'screen-1', dwellMs: 60_000 }),
    )
    expect(
      Object.keys(mockStore).filter((path) => path.includes('screenAnalytics')),
    ).toHaveLength(0)
  })

  it('leaves an ordinary pageview beacon untouched', async () => {
    // The control. A branch that swallowed beacons with no `dwellMs`
    // would pass every case above and stop counting page views entirely.
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/', screenId: 'screen-1' }))
    expect(dayDoc().total).toBe(1)
    expect(screenDoc().total).toBe(1)
    expect(screenDoc().dwellSamples).toBeUndefined()
  })
})

/**
 * The bandwidth abuse ceiling, evaluated where the counter is WRITTEN
 * (AGL-2155).
 *
 * This is the half of the fix that has to happen off the render path. The
 * other half — the loader actually refusing — is forced through the real
 * loader in `loader-bandwidth-ceiling.spec.ts`; between them the two ends of
 * the mechanism are proved separately, so neither can pass on the other's
 * behalf.
 *
 * ⚠️ Free's ceiling is the FLOOR (100,000), not 3× its 2 GB band (~6,212).
 * Business's is 3× its 45 GB band (139,769) — Starter's 20 GB and Pro's 30 GB
 * are under the floor too, so Business is the paid plan of the pair. 105,000
 * views therefore sits
 * between them, which is what makes the plan pair below a real forced branch
 * rather than two runs of the same arithmetic.
 */
describe('bandwidth abuse ceiling (AGL-2155)', () => {
  // The one-time grace is 72 hours (BANDWIDTH_CAP_GRACE_MS), so in a month's
  // last three days it outlasts the month and the notice says the month ends
  // first. Pinned to mid-month so these read the grace wording every day of
  // the year; only Date is faked, so every timer and promise runs as before.
  beforeAll(() => {
    jest.useFakeTimers({
      now: midThisMonth(),
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'queueMicrotask',
        'hrtime',
        'performance',
      ],
    })
  })
  afterAll(() => {
    jest.useRealTimers()
  })
  const MONTH = new Date().toISOString().slice(0, 7)
  const flag = () => mockStore[`hosts/${HOST_ID}`]?.['bandwidthCeiling']

  /**
   * Plant a month's traffic as the day docs `report-usage` meters.
   *
   * Deliberately on a day that is NOT today, so the planted total and the
   * beacon's own increment stay separable and no assertion here becomes
   * date-fragile on the 1st.
   */
  const PLANTED_DAY = DAY.endsWith('-01') ? '02' : '01'
  const plantMonthViews = (total: number) => {
    mockStore[`hosts/${HOST_ID}/analytics/${MONTH}-${PLANTED_DAY}`] = { total }
  }

  /**
   * Distinct source addresses: this route's per-IP limiter is 120/60s and is
   * the REAL one here, so a loop from one address would stop being a test of
   * the sampling cadence and start being a test of the rate limiter.
   */
  const spread = (i: number) => ({ ip: `203.0.113.${(i % 200) + 10}` })

  it('CONTROL: traffic short of the CEILING raises no ceiling flag', async () => {
    plantMonthViews(9_000) // past free's 5 GB band, nowhere near the ceiling
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(flag()).toBeUndefined()
    expect(mockStaffNotices).toHaveLength(0)
    // The ONE notice here is the plan cap, not the ceiling (AGL-2413): 9,000
    // views IS past free's ~8,738-view band, and since the cap moved to this
    // beacon that is now a refusal rather than a number in a cron's report.
    // Asserted by TYPE rather than by count so this stays a statement about
    // which mechanism fired.
    expect(mockManagerNotices.map((n) => n['type'])).toEqual([
      'system.bandwidthCapEngaged',
    ])
    // …and the pageview itself was still counted. A "containment" that
    // quietly stopped counting would pass every assertion above.
    expect(dayDoc().total).toBe(1)
  })

  it('a surge past the CEILING during the one-time grace still pauses, and the owner is told (AGL-4232)', async () => {
    // A legacy site with NO `orgId` field: the org's site query misses it, and
    // the beacon seeds its own site, so it still gets its grace.
    mockStore[`hosts/${HOST_ID}`] = { subdomain: 'site', displayName: 'Acme' }
    mockOrgForHost = { $id: 'org-1', plan: 'free', name: 'Acme Co' }
    plantMonthViews(105_000)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    // The grace was granted, to this very site…
    expect(mockStore['orgs/org-1']?.['bandwidthCap']?.graceUntil).toBeGreaterThan(Date.now())
    expect(mockStore[`hosts/${HOST_ID}`]?.['bandwidthGraceUsedAt']).toBeGreaterThan(0)
    // …and the ceiling, the cost bound, still degraded the site,
    expect(flag()).toMatchObject({ degraded: true })
    // with the owner told both: the grace and its deadline, then that the
    // site is paused by unusual traffic, by notification and email.
    expect(mockManagerNotices.map((n) => n['type'])).toEqual([
      'system.bandwidthCapEngaged',
      'system.bandwidthCeilingTripped',
    ])
    expect(String(mockManagerNotices[0]['title'])).toMatch(/^Upgrade or \{site\} pauses on /)
    expect(String(mockManagerNotices[0]['body'])).toContain(
      'An unusually large surge of traffic can still pause it before then.',
    )
    expect(mockManagerNotices[1]['title']).toBe('{site} paused — unusual traffic volume')
  })

  it('a FREE host past the ceiling is flagged, degraded and escalated', async () => {
    mockStore[`hosts/${HOST_ID}`] = { subdomain: 'site', displayName: 'Acme' }
    mockOrgForHost = { $id: 'org-1', plan: 'free', name: 'Acme Co' }
    plantMonthViews(105_000)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(flag()).toMatchObject({
      month: MONTH,
      ceiling: 100_000,
      degraded: true,
    })
    expect(flag().used).toBeGreaterThanOrEqual(105_000)
    expect(flag().trippedAtMs).toBeGreaterThan(0)
    // Staff AND the site's managers — the incident and the customer.
    expect(mockStaffNotices).toHaveLength(1)
    expect(mockStaffNotices[0]['type']).toBe('system.bandwidthCeilingTripped')
    // Staff read the site by name, not only by id (AGL-3432).
    expect(mockStaffNotices[0]['title']).toBe(`Bandwidth ceiling tripped — Acme (${HOST_ID})`)
    expect(mockStaffNotices[0]['body']).toMatch(
      new RegExp(`^The site Acme \\(${HOST_ID}\\) on workspace Acme Co served 105,`),
    )
    // BOTH manager notices, because 105,000 views crosses both limits and the
    // two say different things: the cap explains a paused site and points at
    // Billing, the ceiling asks whether this is the customer's traffic at all.
    // The cap is first — the band is crossed first, and it is evaluated first.
    expect(mockManagerNotices.map((n) => n['type'])).toEqual([
      'system.bandwidthCapEngaged',
      'system.bandwidthCeilingTripped',
    ])
    // Each body names the site (`{site}`, filled by `notifyHostManagers`)
    // and says nothing is charged (AGL-3432). The ceiling is called a safety
    // ceiling, never what the free plan allows: Free includes a few thousand
    // views, and 100,000 is the abuse floor.
    const [cap, ceilingNotice] = mockManagerNotices
    expect(cap['title']).toContain('{site}')
    expect(cap['body']).toMatch(/^\{site\} has used the [\d,]+ page views its plan includes this month/)
    expect(cap['body']).toContain('Nothing is charged')
    expect(ceilingNotice['title']).toContain('{site}')
    expect(ceilingNotice['body']).toMatch(/^\{site\} served [\d,]+ page views this month/)
    expect(ceilingNotice['body']).toContain('the 100,000-view safety ceiling for the month')
    expect(ceilingNotice['body']).not.toMatch(/free plan allows/i)
    expect(ceilingNotice['body']).toContain('Nothing is charged.')
    expect(ceilingNotice['body']).toContain('Upgrading brings it straight back.')
    // The month boundary is a UTC instant, named as the date it falls on.
    const rollover = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1),
    ).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })
    expect(cap['body']).toContain(`until ${rollover}.`)
    expect(ceilingNotice['body']).toContain(`until ${rollover}.`)
  })

  it('THE NEGATIVE CONTROL: a PAID host at the SAME count is not flagged at all', async () => {
    // Same traffic, same route, same month — only the plan differs.
    // A 45 GB band (Business's, as an override since that plan was removed,
    // AGL-4245) makes the ceiling 139,769 — 45 GB of views times three — so 105,000
    // is still ordinary growth and nothing happens.
    mockOrgForHost = { $id: 'org-1', plan: 'pro', entitlements: { bandwidthGb: 45 } }
    plantMonthViews(105_000)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(flag()).toBeUndefined()
    expect(mockStaffNotices).toHaveLength(0)
  })

  it('a PAID host past its OWN ceiling is flagged but NOT degraded', async () => {
    // The distinction the whole design turns on: the ceiling detects on every
    // plan, but only an UNCOMPENSATED overage changes what a visitor sees.
    // A metered plan's traffic bills, so taking the site down would trade a
    // bill the customer agreed to for an outage they did not.
    mockOrgForHost = { $id: 'org-1', plan: 'pro', entitlements: { bandwidthGb: 45 } }
    plantMonthViews(1_000_000)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(flag()).toMatchObject({ ceiling: 139_769, degraded: false })
    expect(mockStaffNotices).toHaveLength(1) // still an incident
    // The managers are told the site still serves and the overage bills
    // (AGL-3432), on the plan that meters it.
    const notice = mockManagerNotices.find((n) => n['type'] === 'system.bandwidthCeilingTripped')
    expect(notice?.['title']).toBe('Unusual traffic on {site}')
    expect(notice?.['body']).toMatch(/^\{site\} served [\d,]+ page views this month/)
    expect(notice?.['body']).toContain('billed as overage')
  })

  it('a CONTRACTED host past its ceiling is not told its traffic bills as overage', async () => {
    // Enterprise is neither degraded nor metered: its traffic is paid for by
    // agreement, so the overage sentence would claim a charge that is not
    // made (AGL-3432).
    mockOrgForHost = { $id: 'org-1', plan: 'enterprise' }
    const { ceiling } = checkBandwidthAbuseCeiling(mockOrgForHost as never, 0)
    plantMonthViews(ceiling + 1_000)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(flag()).toMatchObject({ degraded: false })
    const notice = mockManagerNotices.find((n) => n['type'] === 'system.bandwidthCeilingTripped')
    expect(notice?.['body']).toContain('It is still serving normally.')
    expect(notice?.['body']).not.toContain('overage')
    // Nor are staff told the traffic bills.
    expect(mockStaffNotices[0]['body']).toContain('nothing meters this traffic')
    expect(mockStaffNotices[0]['body']).not.toContain('traffic bills')
  })

  it('an org with NO plan resolves as free and is contained', async () => {
    // `resolvePlan` defaults to free, and the unknown-org case is the one
    // that must not fail open — an unindexed host serving a million views is
    // exactly the shape nobody is billing for.
    mockOrgForHost = undefined // getOrgForHost returns null
    plantMonthViews(105_000)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(flag()).toMatchObject({ ceiling: 100_000, degraded: true })
  })

  it('LAST month’s traffic does not trip THIS month', async () => {
    // The month key is the self-clearing mechanism; a range query that ignored
    // it would contain every successful site forever.
    const lastMonth = new Date()
    lastMonth.setUTCDate(1)
    lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1)
    mockStore[
      `hosts/${HOST_ID}/analytics/${lastMonth.toISOString().slice(0, 7)}-15`
    ] = { total: 5_000_000 }
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(flag()).toBeUndefined()
  })

  it('is SAMPLED: 199 further beacons re-run neither the query nor the notice', async () => {
    // The cost discipline this endpoint is built on. Proven by leaving the
    // count BELOW the ceiling for the first (sampled) beacon and then raising
    // it: if every beacon evaluated, the flag would appear on beacon 2.
    const route = loadRoute()
    plantMonthViews(9_000)
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(flag()).toBeUndefined()
    plantMonthViews(105_000)
    for (let i = 0; i < 50; i++) {
      await route.POST(beacon({ hostId: HOST_ID, path: '/' }, spread(i)))
    }
    expect(flag()).toBeUndefined()
  })

  it('an already-tripped host does not re-notify on every later sample', async () => {
    const route = loadRoute()
    plantMonthViews(105_000)
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(mockStaffNotices).toHaveLength(1)
    for (let i = 0; i < 400; i++) {
      await route.POST(beacon({ hostId: HOST_ID, path: '/' }, spread(i)))
    }
    expect(mockStaffNotices).toHaveLength(1)
  })
})

/**
 * THE FREE PLAN'S BANDWIDTH CAP, ENGAGED AT THE BEACON (AGL-2413).
 *
 * ## What was broken
 *
 * `orgs/{id}.bandwidthCap` — the marker the whole cap reads — had exactly one
 * writer: the daily `api/billing/usage-alerts` sweep. That sweep opens its
 * per-org loop with `if (!orgData['plan']) continue`, a guard written for
 * *alerting* that the cap block inherited ~650 lines further down the same
 * body. `createOrganization` writes no `plan` field, and nothing else does
 * except the Stripe webhook and a staff override. So for every org that had
 * never held a subscription — the entire organic free tier — the cap had
 * never engaged once, and bandwidth was again the one billable dimension with
 * no runtime refusal.
 *
 * ## What these prove
 *
 * That the refusal now happens where the counter is written, on the org shape
 * `createOrganization` ACTUALLY produces: **no `plan` key at all**. The
 * console-side suite (`bandwidth-cap-engages.spec.ts`) only ever fixtures
 * `plan: 'free'` — the *downgrade* shape, which a never-subscribed org never
 * has — which is precisely why it could be green throughout.
 *
 * Both halves are driven end to end: the real `bandwidthCapShouldEngage`
 * writes the marker through the route, and the real `bandwidthCapEngaged`
 * then reads that same marker back and answers true. Neither is stubbed, so
 * neither can be made to agree with a mock instead of with the other.
 */
describe('the free-plan bandwidth cap engages at the beacon (AGL-2413)', () => {
  // The one-time grace is 72 hours (BANDWIDTH_CAP_GRACE_MS), so in a month's
  // last three days it outlasts the month and the notice says the month ends
  // first. Pinned to mid-month so these read the grace wording every day of
  // the year; only Date is faked, so every timer and promise runs as before.
  beforeAll(() => {
    jest.useFakeTimers({
      now: midThisMonth(),
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'queueMicrotask',
        'hrtime',
        'performance',
      ],
    })
  })
  afterAll(() => {
    jest.useRealTimers()
  })
  const MONTH = new Date().toISOString().slice(0, 7)
  const PLANTED_DAY = DAY.endsWith('-01') ? '02' : '01'

  // The shipped constants, never a transcribed number: a band edited in
  // `PLAN_ENTITLEMENTS` must move these fixtures with it or the suite is
  // asserting against a price that no longer exists.
  const FREE_BAND_VIEWS = pageViewsFromBandwidthGb(
    PLAN_ENTITLEMENTS.free.bandwidthGb,
  )
  const OVER = Math.ceil(FREE_BAND_VIEWS) + 1_000
  const UNDER = Math.floor(FREE_BAND_VIEWS) - 1_000

  /**
   * The org document `createOrganization` actually writes — name, slug,
   * ownerUid, hosts, timestamps. **No `plan`.** Every field here is load
   * bearing: the merge assertion below proves the cap write leaves them alone.
   */
  const neverSubscribedOrg = () => ({
    $id: 'org-1',
    name: 'Acme',
    slug: 'acme',
    ownerUid: 'uid-1',
    hosts: {},
    createdAt: 'created',
    updatedAt: 'updated',
  })

  const plantMonthViews = (total: number) => {
    mockStore[`hosts/${HOST_ID}/analytics/${MONTH}-${PLANTED_DAY}`] = { total }
  }
  const marker = () => mockStore['orgs/org-1']?.['bandwidthCap']
  const capNotices = () =>
    mockManagerNotices.filter((n) => n['type'] === 'system.bandwidthCapEngaged')

  beforeEach(() => {
    mockOrgForHost = neverSubscribedOrg()
    mockStore['orgs/org-1'] = neverSubscribedOrg()
  })

  it('THE WHOLE POINT: an org with NO plan field is capped past the band', async () => {
    plantMonthViews(OVER)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(marker()).toMatchObject({
      month: MONTH,
      includedPageViews: Math.round(FREE_BAND_VIEWS),
    })
    expect(marker().pageViews).toBe(OVER + 1) // planted + this very beacon
    expect(marker().engagedAt).toBeGreaterThan(0)
    // The owner is told, because the sweep that would have emailed them is
    // exactly the thing that never ran for this org.
    expect(capNotices()).toHaveLength(1)
    expect(capNotices()[0]['hostId']).toBe(HOST_ID)
  })

  it('…and the REAL reader agrees, on that same plan-less doc', async () => {
    // Writer and reader closed into one loop. `bandwidthCapEngaged` is the
    // function the middleware, the loader and /api/locked all call; if it
    // answered false on the marker this route just wrote, the site would
    // still be serving and every assertion above would still be green.
    plantMonthViews(OVER)
    // A site that had its one-time grace in an earlier month (AGL-4232), so
    // the cap refuses at once.
    mockStore[`hosts/${HOST_ID}`] = {
      ...(mockStore[`hosts/${HOST_ID}`] ?? {}),
      bandwidthGraceUsedAt: Date.now() - 40 * 86_400_000,
    }
    expect(bandwidthCapEngaged(mockStore['orgs/org-1'])).toBe(false)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(bandwidthCapEngaged(mockStore['orgs/org-1'])).toBe(true)
  })

  it('the FIRST time a site goes over, it gets the one-time grace (AGL-4232)', async () => {
    // A site the org holds, never given the grace before.
    mockStore[`hosts/${HOST_ID}`] = { ...(mockStore[`hosts/${HOST_ID}`] ?? {}), orgId: 'org-1' }
    plantMonthViews(OVER)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    const stamped = marker()
    expect(stamped.graceUntil).toBe(stamped.engagedAt + 72 * 60 * 60 * 1000)
    expect(mockStore[`hosts/${HOST_ID}`]?.['bandwidthGraceUsedAt']).toBe(stamped.engagedAt)
    // Still serving: the reader every serving path calls says so.
    expect(bandwidthCapEngaged(mockStore['orgs/org-1'])).toBe(false)
    expect(capNotices()).toHaveLength(1)
    expect(String(capNotices()[0]['title'])).toMatch(/^Upgrade or \{site\} pauses on /)
  })

  it('NEGATIVE CONTROL: inside the band, nothing is written', async () => {
    plantMonthViews(UNDER)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(marker()).toBeUndefined()
    expect(capNotices()).toHaveLength(0)
    expect(bandwidthCapEngaged(mockStore['orgs/org-1'])).toBe(false)
    // The band is what decides, not the absence of a plan.
    expect(dayDoc().total).toBe(1)
  })

  it('NEGATIVE CONTROL: a PAYING org at identical traffic is never capped', async () => {
    // The promise that is older than this cap: a metered plan BILLS bandwidth
    // past its band and is not cut off. Same traffic, same route, one field
    // different.
    mockOrgForHost = {
      ...neverSubscribedOrg(),
      plan: 'starter',
      subscription: { status: 'active' },
    }
    plantMonthViews(OVER * 100)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(marker()).toBeUndefined()
    expect(capNotices()).toHaveLength(0)
  })

  it('NEGATIVE CONTROL: enterprise has no finite band and is never capped', async () => {
    // Enterprise also answers false to `planMetersInfraOverage`, so the finite
    // -band guard is the only thing standing between it and a refusal.
    mockOrgForHost = { ...neverSubscribedOrg(), plan: 'enterprise' }
    plantMonthViews(OVER * 1_000)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(marker()).toBeUndefined()
  })

  it('the write MERGES: plan, slug, owner and hosts all survive', async () => {
    // The partial-write hazard, asserted rather than assumed. A non-merging
    // `set` here would delete the org document down to one field — and the
    // console suite's own Firestore double drops the options argument, so it
    // could not have caught this.
    plantMonthViews(OVER)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(mockStore['orgs/org-1']).toMatchObject(neverSubscribedOrg())
    expect(marker().month).toBe(MONTH)
  })

  it('engages ONCE: a marker already stamped this month is not rewritten', async () => {
    // The cross-instance guard — the sweep may have engaged it, or another
    // instance. Re-stamping would replace the moment the site was paused with
    // the moment it was last sampled, and re-notify the owner for it.
    mockOrgForHost = {
      ...neverSubscribedOrg(),
      bandwidthCap: { month: MONTH, engagedAt: 111, pageViews: 1 },
    }
    mockStore['orgs/org-1'] = { ...mockOrgForHost }
    plantMonthViews(OVER)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(marker()).toEqual({ month: MONTH, engagedAt: 111, pageViews: 1 })
    expect(capNotices()).toHaveLength(0)
  })

  it('re-engages over LAST month’s marker', async () => {
    // Nothing ever clears the marker; a new month simply stops matching. A
    // guard that compared on presence rather than on month would cap a site
    // for exactly one month, ever.
    mockOrgForHost = {
      ...neverSubscribedOrg(),
      bandwidthCap: { month: '2020-01', engagedAt: 111 },
    }
    mockStore['orgs/org-1'] = { ...mockOrgForHost }
    plantMonthViews(OVER)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(marker().month).toBe(MONTH)
    expect(marker().engagedAt).toBeGreaterThan(111)
  })

  it('does not re-notify on every later sample', async () => {
    // Per-instance memo. Without it a capped site still receiving beacons from
    // cached pages re-runs the month query and re-mails its owner every 200
    // views — and the doc-level guard above cannot help, because the org doc
    // this instance reads is only as fresh as the read that fetched it.
    const route = loadRoute()
    plantMonthViews(OVER)
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(capNotices()).toHaveLength(1)
    for (let i = 0; i < 400; i++) {
      await route.POST(
        beacon({ hostId: HOST_ID, path: '/' }, { ip: `203.0.113.${(i % 200) + 10}` }),
      )
    }
    expect(capNotices()).toHaveLength(1)
  })

  it('FAILS OPEN on an org it cannot read', async () => {
    // The deliberate asymmetry `bandwidth-cap.ts` argues for: an unreadable
    // org doc is an outage, and taking a customer's website down over one is
    // not a cap, it is the incident. The abuse ceiling still contains it.
    mockOrgForHost = undefined // getOrgForHost returns null
    plantMonthViews(OVER * 100)
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(mockStore['orgs/org-1']?.['bandwidthCap']).toBeUndefined()
    expect(capNotices()).toHaveLength(0)
  })

  it('LAST month’s traffic does not engage THIS month', async () => {
    const lastMonth = new Date()
    lastMonth.setUTCDate(1)
    lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1)
    mockStore[
      `hosts/${HOST_ID}/analytics/${lastMonth.toISOString().slice(0, 7)}-15`
    ] = { total: OVER * 100 }
    await loadRoute().POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(marker()).toBeUndefined()
  })

  it('the cap and the CEILING are independent evaluations', async () => {
    // The bug this whole change closes was one mechanism silently gating
    // another, so the two must not share a memo either.
    //
    // Driven as the real sequence that exposes it, on ONE route instance: a
    // PAYING site trips its own abuse ceiling (which sets the ceiling's
    // in-process memo and writes no cap, because a metered plan is never
    // capped), its subscription then lapses mid-month, and a later SAMPLED
    // beacon has to engage the cap on what is now a free org. A single shared
    // memo makes that second evaluation never happen — and every other
    // assertion in this file still passes, which is exactly how the original
    // defect survived.
    const route = loadRoute()
    mockOrgForHost = {
      ...neverSubscribedOrg(),
      plan: 'starter',
      subscription: { status: 'active' },
    }
    plantMonthViews(1_000_000)
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(mockStore[`hosts/${HOST_ID}`]['bandwidthCeiling']).toMatchObject({
      month: MONTH,
      degraded: false,
    })
    expect(marker()).toBeUndefined() // paid: contained, never capped

    // The subscription dies. `resolveEffectivePlan` answers free from here on.
    mockOrgForHost = {
      ...neverSubscribedOrg(),
      plan: 'starter',
      subscription: { status: 'canceled' },
    }
    // Beacon 201 is the next sample (first, then every 200th).
    for (let i = 0; i < 200; i++) {
      await route.POST(
        beacon(
          { hostId: HOST_ID, path: '/' },
          { ip: `203.0.113.${(i % 200) + 10}` },
        ),
      )
    }
    expect(marker()).toMatchObject({ month: MONTH })
  })
})

describe('lockdown freezes the beacon (AGL-1627)', () => {
  it('CONTROL — with no lockdown the pageview still counts', async () => {
    const route = loadRoute()
    const response = await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(response.status).toBe(204)
    expect(dayDoc().total).toBe(1)
    expect(mockEmitted).toEqual([{ hostId: HOST_ID, event: 'pageView' }])
  })

  it('a FULL lockdown writes nothing, fires no host event, and still 204s', async () => {
    mockLockdown = { scope: 'host', reason: 'security' } // no mode = full
    const route = loadRoute()
    const response = await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    // Silent: nothing renders this response, so a 423 would buy the visitor's
    // browser a retry and tell nobody anything.
    expect(response.status).toBe(204)
    expect(dayDoc()).toBeUndefined()
    expect(mockEmitted).toEqual([])
  })

  it('a full lockdown freezes plugin beacons too, not just pageviews', async () => {
    mockLockdown = { scope: 'org', reason: 'security' }
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: HOST_ID, path: '/', overlay: 'popupImpression' }),
    )
    expect(pluginBeacons).toEqual([])
    expect(dayDoc()).toBeUndefined()
  })

  it('an explicit `full` mode freezes, exactly like the absent-mode default', async () => {
    mockLockdown = { scope: 'platform', mode: 'full', reason: 'maintenance' }
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    expect(dayDoc()).toBeUndefined()
  })

  /*
   * THE AGL-1627 DECISION, asserted in both directions.
   *
   * A read-only lock splits this route in half: the COUNTERS keep counting,
   * because they are the meter the bandwidth band and the abuse ceiling are
   * computed from and the site is deliberately still serving; the HOST EVENT
   * does not fire, because the runners behind it write customer records,
   * mutate contacts, send email and call webhooks — visitor-triggered
   * content writes, which is what read-only freezes everywhere else.
   *
   * Both halves are pinned so that changing either is a deliberate act with
   * a red test attached rather than a drift nobody notices.
   */
  it('a READ-ONLY lockdown keeps counting — the meter must not stop while the site serves', async () => {
    mockLockdown = { scope: 'org', mode: 'read-only', reason: 'maintenance' }
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    // Freezing this would let a read-only lock serve traffic that is
    // unmetered, unbilled and outside the abuse ceiling — and `billing` and
    // `security` are two of the four reasons a lock gets armed.
    expect(dayDoc().total).toBe(1)
  })

  it('a READ-ONLY lockdown does NOT fire the pageView host event', async () => {
    mockLockdown = { scope: 'org', mode: 'read-only', reason: 'maintenance' }
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    // `emitHostEvent` is not telemetry: its runners create records, merge
    // values onto contacts, add people to campaigns, send email and call
    // outbound webhooks. Every sibling visitor write refuses under read-only
    // through `visitorWriteRefusal` before emitting its own event; this one
    // evaded that only because it rides inside a route named "analytics".
    expect(mockEmitted).toEqual([])
  })

  it('a READ-ONLY lockdown still hands plugin beacons on', async () => {
    mockLockdown = { scope: 'host', mode: 'read-only', reason: 'billing' }
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: HOST_ID, path: '/', overlay: 'popupImpression' }),
    )
    // Same reasoning as the pageview counter, and worth its own assertion:
    // the freeze verdict is consulted once for the whole route, so a wrong
    // verdict would silence this branch too.
    expect(pluginBeacons.map((handed) => handed.body['overlay'])).toEqual(['popupImpression'])
  })

  it('memoizes the verdict per host rather than reading it per beacon', async () => {
    const route = loadRoute()
    for (let i = 0; i < 25; i++) {
      await route.POST(
        beacon({ hostId: HOST_ID, path: '/' }, { ip: `198.51.100.${i + 1}` }),
      )
    }
    expect(dayDoc().total).toBe(25)
    // One verdict for the whole burst — the memo, not 25 verdict reads on the
    // platform's highest-volume endpoint. This is the assertion that keeps
    // the gate from costing three Firestore reads per page view.
    expect(mockLockdownReads).toBe(1)
  })

  it('fails OPEN: a throwing verdict read does not silence the beacon', async () => {
    mockLockdownThrows = true
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, path: '/' }))
    // An outage is not a lockdown. The real `getSiteLockdown` swallows its
    // own errors and answers null; this pins that the gate survives even a
    // reader that does not, rather than silently dropping every beacon on
    // the platform because one read timed out.
    expect(mockLockdownReads).toBe(1)
    expect(dayDoc()?.total).toBe(1)
  })
})

/**
 * FORM VIEWS AND STARTS — the denominators a completion rate is taken over.
 *
 * A form document counted what ARRIVED and nothing about what was offered, so
 * completion, abandonment and conversion were each a percentage over a
 * population nobody had counted. These are the counters that end that, in the
 * same shape and on the same beacon as the overlay counters one branch above.
 */
describe('form view and start counters', () => {
  const FORM_PATH = `hosts/${HOST_ID}/forms/form-1`
  const month = new Date().toISOString().slice(0, 7)
  const form = () => mockStore[FORM_PATH]

  beforeEach(() => {
    mockStore[FORM_PATH] = { displayName: 'Contact' }
  })

  it('counts a view onto the form, lifetime and by month', async () => {
    const route = loadRoute()
    const response = await route.POST(
      beacon({ hostId: HOST_ID, formId: 'form-1', form: 'view' }),
    )
    expect(response.status).toBe(204)
    expect(form().stats.views).toBe(1)
    expect(form().stats.periods[month].views).toBe(1)
  })

  it('counts a start under its own key, never as a second view', async () => {
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, formId: 'form-1', form: 'view' }))
    await route.POST(
      beacon({ hostId: HOST_ID, formId: 'form-1', form: 'start' }),
    )
    expect(form().stats.views).toBe(1)
    expect(form().stats.starts).toBe(1)
  })

  it('is NOT a pageview', async () => {
    // Folding it into the pageview branch would double the site's traffic
    // count on every page that places a form — and that count is the meter
    // `/api/billing/report-usage` invoices from.
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, formId: 'form-1', form: 'view' }))
    expect(dayDoc()).toBeUndefined()
    expect(mockEmitted).toEqual([])
  })

  it('does not resurrect a deleted form as a stats-only document', async () => {
    // The `overlays` rule: a beacon from a page cached before the form was
    // deleted must find nothing to update rather than minting a stray
    // document that exists only to hold counters.
    const route = loadRoute()
    const response = await route.POST(
      beacon({ hostId: HOST_ID, formId: 'gone', form: 'view' }),
    )
    expect(response.status).toBe(204)
    expect(mockStore[`hosts/${HOST_ID}/forms/gone`]).toBeUndefined()
  })

  it('ignores an event name it does not know', async () => {
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: HOST_ID, formId: 'form-1', form: 'submit' }),
    )
    expect(form().stats).toBeUndefined()
  })

  it('writes nothing for a spoofed host', async () => {
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: 'no-such-host', formId: 'form-1', form: 'view' }),
    )
    expect(mockStore['hosts/no-such-host/forms/form-1']).toBeUndefined()
  })

  it('freezes under a FULL lockdown, like every other counter here', async () => {
    mockLockdown = { mode: 'full', reason: 'security' }
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, formId: 'form-1', form: 'view' }))
    expect(form().stats).toBeUndefined()
  })
})

/**
 * Video playback counting (AGL-2746).
 *
 * The billing invariant is what most of this suite is about, and it is not a
 * nicety: `analytics/{day}.total` is the ONLY field `/api/billing/report-usage`
 * reads out of a day doc, it rolls into `orgs/{orgId}/usage/{month}.pageViews`,
 * and from there into the Stripe meter, the free plan's bandwidth band and the
 * abuse ceiling. A play is not a page view. A player firing five quartile
 * beacons over one film must not put five page views on a customer's invoice,
 * and the mechanism that guarantees it is a single `return noContent()` — one
 * line, easily lost in a refactor, and undetectable in production until an
 * invoice is disputed.
 */
describe('video playback counting (AGL-2746)', () => {
  it('counts a play under the same media map the CDN writes serves into', async () => {
    const route = loadRoute()
    const response = await route.POST(
      beacon({ hostId: HOST_ID, mediaId: 'film1', video: 'play' }),
    )
    expect(response.status).toBe(204)
    expect(dayDoc().media.film1.plays).toBe(1)
  })

  it('accumulates the quartiles and the completion separately', async () => {
    const route = loadRoute()
    for (const event of ['play', 'progress25', 'progress50', 'progress75', 'complete']) {
      await route.POST(beacon({ hostId: HOST_ID, mediaId: 'film1', video: event }))
    }
    expect(dayDoc().media.film1).toEqual({
      plays: 1,
      progress25: 1,
      progress50: 1,
      progress75: 1,
      completes: 1,
    })
  })

  it('⛔ never touches `total` — five beacons, zero page views', async () => {
    const route = loadRoute()
    for (const event of ['play', 'progress25', 'progress50', 'progress75', 'complete']) {
      await route.POST(beacon({ hostId: HOST_ID, mediaId: 'film1', video: event }))
    }
    // Absent, not zero. `total` is written with an increment, so the field
    // existing at all would mean the pageview branch ran.
    expect(dayDoc().total).toBeUndefined()
    expect(dayDoc().paths).toBeUndefined()
    expect(dayDoc().devices).toBeUndefined()
  })

  it('stamps the retention expiry on a day doc created by playback alone', async () => {
    const route = loadRoute()
    await route.POST(beacon({ hostId: HOST_ID, mediaId: 'film1', video: 'play' }))
    expect(dayDoc().expiresAt).toBeInstanceOf(Date)
  })

  it('drops an event outside the closed vocabulary', async () => {
    const route = loadRoute()
    const response = await route.POST(
      beacon({ hostId: HOST_ID, mediaId: 'film1', video: 'started' }),
    )
    // 204 either way: nothing renders this response, and an unauthenticated
    // collector that told a caller which event names it accepts would be
    // documenting its own write surface.
    expect(response.status).toBe(204)
    expect(dayDoc()).toBeUndefined()
  })

  it('refuses a mediaId that could not be a Firestore map key', async () => {
    const route = loadRoute()
    for (const mediaId of ['a.b', 'a/b', '$x', '', 'x'.repeat(65)]) {
      await route.POST(beacon({ hostId: HOST_ID, mediaId, video: 'play' }))
    }
    expect(dayDoc()).toBeUndefined()
  })

  it('drops playback counters for a spoofed hostId', async () => {
    const route = loadRoute()
    await route.POST(
      beacon({ hostId: 'not-a-host', mediaId: 'film1', video: 'play' }),
    )
    expect(mockStore[`hosts/not-a-host/analytics/${DAY}`]).toBeUndefined()
  })
})
