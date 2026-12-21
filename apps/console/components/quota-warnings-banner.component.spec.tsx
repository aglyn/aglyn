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
 * AGL-1068: the banner must not ask for org-wide totals it is not allowed
 * to have.
 *
 * What is asserted is the QUERY, not the rendering. An unfiltered `count()`
 * over an org collection is denied for a scoped collaborator on the query
 * SHAPE — Firestore does not evaluate an aggregate per document — so the
 * only fix is to not send it. Asserting "the row is absent" would pass just
 * as well with the query still going out and failing, which is precisely
 * the state this issue describes: every page load denied, silently caught,
 * and the row missing anyway.
 *
 * So each case records calls to `getCountFromServer` AND `getDocs` and checks
 * which paths they addressed. Both belong here: the team-seat row switched
 * from an aggregate to a document read (AGL-1113, so site collaborators stop
 * counting as managers), and a `getDocs` over an org collection is denied to a
 * scoped collaborator exactly like the `count()` was. Recording only the
 * aggregate would have quietly dropped the members path from this file's
 * coverage the moment it changed shape.
 */

import { render, screen, waitFor } from '@testing-library/react'
import { getDoc } from 'firebase/firestore'

/** Every org/host path the banner ASKED for, by count() or getDocs(). */
const countedPaths: string[] = []
/** What a `count()` answers per path; 3 for any path not listed. */
const mockCountFor: Record<string, number> = {}
const scope = { orgWide: true, loaded: false }
const currentOrg: { org: Record<string, unknown>; orgId: string } = {
  org: { plan: 'pro' },
  orgId: 'org-1',
}

jest.mock('firebase/firestore', () => ({
  ...jest.requireActual('firebase/firestore'),
  collection: (_db: unknown, ...segments: string[]) => segments.join('/'),
  doc: (_db: unknown, ...segments: string[]) => segments.join('/'),
  getDoc: jest.fn().mockResolvedValue({ exists: () => false, data: () => ({}) }),
  getCountFromServer: jest.fn((path: string) => {
    countedPaths.push(path)
    return Promise.resolve({ data: () => ({ count: mockCountFor[path] ?? 3 }) })
  }),
  // Three org-wide members, matching the count the aggregate used to return,
  // so the seat row still reads 3 used and every quota assertion below is
  // unchanged by the AGL-1113 switch.
  getDocs: jest.fn((path: string) => {
    countedPaths.push(path)
    return Promise.resolve({
      docs: [1, 2, 3].map(() => ({
        data: () => ({ role: 'admin', allHosts: true, hostAccess: {} }),
      })),
    })
  }),
}))

/**
 * STABLE identities for the provider hooks. The banner's effects list the
 * Firestore handle and the user among their dependencies, so a mock that
 * returned a fresh `{}` on every call re-ran every effect on every render,
 * and each effect's `setQuotas` scheduled the next render — an unbounded
 * loop that re-issued the count queries hundreds of times a second, filled
 * `countedPaths` without limit, and exhausted the heap once the suite grew.
 * One object each, as the real providers hand back, and the loop is gone.
 */
const firestoreHandle = {}
const viewer = { uid: 'viewer', getIdToken: async () => 'tok' }

jest.mock('@aglyn/tenant-feature-instance', () => ({
  useFirestore: () => firestoreHandle,
  useScopeTokens: () => scope,
  // The seat count is fetched from `/api/orgs/members?counts=1` now
  // (AGL-1253) rather than read from Firestore, so the banner asks for an ID
  // token. These suites assert which FIRESTORE queries are issued and what
  // renders; the seat row is not among their assertions, and `fetch` is
  // stubbed in `beforeEach` so the new call cannot reach the network or throw
  // into the noise.
  useUser: () => ({ data: viewer }),
}))

// Small enough that the mocked count of 3 breaches every host row, so the
// rendering cases below have a banner to assert about at all.
jest.mock('@aglyn/aglyn', () => ({
  ...jest.requireActual('@aglyn/aglyn'),
  resolveOrgEntitlements: () => ({
    screensPerHost: 3,
    storagePerHostMb: 100,
    datasetsPerOrg: 5,
  }),
}))

jest.mock('@aglyn/shared-ui-jsx', () => ({
  AppLink: ({ href, children }: { href: string; children: string }) => (
    <a href={href}>{children}</a>
  ),
}))

jest.mock('../hooks/use-current-org', () => ({
  __esModule: true,
  default: () => ({ ...currentOrg, ready: true }),
}))

/**
 * The route's own answer to "which workspace is this page about" (AGL-1916),
 * and the org the scope actually resolved to — the two the banner must now
 * agree before it claims anything. Defaults are an org route whose slug the
 * resolved org matches, so every pre-existing case above is unaffected.
 */
const routeScope = {
  namesOrg: true,
  pathOrgSlug: 'acme' as string | null,
  currentOrg: { $id: 'org-1', slug: 'acme' } as { $id: string; slug?: string },
}

jest.mock('../hooks/use-org-scope', () => ({
  useOrgSlug: () => 'acme',
  useOrgScope: () => routeScope,
}))
jest.mock('../hooks/use-secondary-nav', () => ({
  useUrlNamesOrg: () => routeScope.namesOrg,
}))
/** The site the page is on; `null` on an org page. */
let mockHostId: string | null = 'host-1'
jest.mock('../components/host-id-provider', () => ({
  useHostId: () => mockHostId,
}))
jest.mock('next/navigation', () => ({ useParams: () => ({}) }))

import QuotaWarningsBanner from './quota-warnings-banner.component'

const orgPaths = () => countedPaths.filter((p) => p.startsWith('orgs/'))

/**
 * Sites whose billable pages the banner asked `/api/hosts/usage` for
 * (AGL-4332). The pages row no longer counts `hosts/{hostId}/screens` from the
 * client; it reads the server's `countBillableScreens`.
 */
const usageFetches: string[] = []
/**
 * What `/api/hosts/usage` answers for a site's billable pages. Unset falls
 * back to the raw count the case gave `mockCountFor`, so a case that only
 * names one number reads the same through either; `null` is a refusal.
 */
const mockBillableFor: Record<string, number | null> = {}

/** The usage route's answer, or undefined for any other URL. */
function answerUsage(url: string): Response | undefined {
  if (!url.startsWith('/api/hosts/usage')) return undefined
  const hostId = new URL(url, 'http://x').searchParams.get('hostId') ?? ''
  usageFetches.push(hostId)
  const billable =
    hostId in mockBillableFor
      ? mockBillableFor[hostId]
      : (mockCountFor[`hosts/${hostId}/screens`] ?? 3)
  return {
    ok: billable != null,
    status: billable != null ? 200 : 500,
    json: async () => (billable != null ? { screens: billable } : { error: 'x' }),
  } as unknown as Response
}

/** Seat-count fetches made by the banner (AGL-1253). */
const seatFetches: string[] = []
/** Storage band fetches (AGL-3479), kept apart from the seat count's. */
const storageFetches: string[] = []
/** What `/api/media/storage` answers; `null` is a refusal. */
let mockStorageBody: Record<string, unknown> | null = null

beforeEach(() => {
  countedPaths.length = 0
  usageFetches.length = 0
  for (const key of Object.keys(mockBillableFor)) delete mockBillableFor[key]
  seatFetches.length = 0
  storageFetches.length = 0
  mockStorageBody = null
  scope.orgWide = true
  scope.loaded = false
  currentOrg.org = { plan: 'pro' }
  routeScope.namesOrg = true
  routeScope.pathOrgSlug = 'acme'
  routeScope.currentOrg = { $id: 'org-1', slug: 'acme' }
  sessionStorage.clear()
  // The seat count is a server call now. Stubbed rather than left undefined
  // so a scope-gating regression shows up as an unexpected ENTRY here, not as
  // an unhandled rejection buried in the output.
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const usage = answerUsage(url)
    if (usage) return usage
    // The storage band is the site library's route, not an org total, and
    // is asked on its own terms (AGL-3479) — recorded apart so the seat
    // assertions below keep meaning "the seat count".
    if (url.startsWith('/api/media/storage')) {
      storageFetches.push(url)
      return {
        ok: mockStorageBody != null,
        status: mockStorageBody != null ? 200 : 403,
        json: async () => mockStorageBody ?? {},
      } as unknown as Response
    }
    seatFetches.push(url)
    return new Response(JSON.stringify({ managerSeats: 1, memberCount: 1 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }) as unknown as typeof fetch
})

describe('QuotaWarningsBanner org-wide counts (AGL-1068)', () => {
  it('asks for no org total while the viewer scope is still loading', async () => {
    render(<QuotaWarningsBanner />)
    // The host-scoped screens count is fine and proves the effect ran at
    // all — without it an empty `orgPaths()` would pass vacuously.
    await waitFor(() => expect(usageFetches).toContain('host-1'))
    expect(orgPaths()).toEqual([])
  })

  it('asks for no org total for a scoped collaborator', async () => {
    scope.loaded = true
    scope.orgWide = false
    render(<QuotaWarningsBanner />)
    await waitFor(() => expect(usageFetches).toContain('host-1'))
    expect(orgPaths()).toEqual([])
  })

  it('asks for both once an org-wide viewer has resolved', async () => {
    scope.loaded = true
    scope.orgWide = true
    render(<QuotaWarningsBanner />)
    await waitFor(() => expect(orgPaths()).toContain('orgs/org-1/datasets'))
    // Seats come from the SERVER now (AGL-1253), not from a Firestore list.
    // The client list was denied for readers this component had already
    // decided were org-wide, because the client and the rules disagree about
    // what org-wide means for a legacy member doc.
    await waitFor(() =>
      expect(seatFetches.join('\n')).toContain(
        '/api/orgs/members?orgId=org-1&counts=1',
      ),
    )
  })

  it('never lists the org roster from the client (AGL-1253)', async () => {
    // The regression guard. `orgs/{orgId}/members` is a LIST, evaluated
    // against the query, so the rule's own-document clause can never satisfy
    // it — asking at all is the bug, whatever the viewer's scope looks like
    // from here.
    scope.loaded = true
    scope.orgWide = true
    render(<QuotaWarningsBanner />)
    await waitFor(() => expect(orgPaths()).toContain('orgs/org-1/datasets'))
    expect(orgPaths()).not.toContain('orgs/org-1/members')
  })

  it('asks for no seat count while the viewer scope is still loading', async () => {
    // The AGL-1068 gate must still hold for the server call, or a scoped
    // collaborator gets a 403 per mount instead of a denied read.
    render(<QuotaWarningsBanner />)
    await waitFor(() => expect(usageFetches).toContain('host-1'))
    expect(seatFetches).toEqual([])
  })

  it('never addresses the removed host datasets path (AGL-1050)', async () => {
    scope.loaded = true
    scope.orgWide = true
    render(<QuotaWarningsBanner />)
    await waitFor(() => expect(usageFetches).toContain('host-1'))
    expect(countedPaths).not.toContain('hosts/host-1/datasets')
  })
})

/**
 * AGL-1072: the actions, not the queries. Billing is gone from a site
 * collaborator's console and AGL-1032 redirects them off the URL, so a link
 * to it here is a round trip back to where they started.
 *
 * Every case asserts the WARNING is still rendered alongside the missing
 * link — "no link to billing" passes trivially on a banner that never
 * appeared, which would be the other bug (a collaborator hitting a screens
 * limit with nothing on screen to explain it).
 */
const billingLinks = () =>
  screen
    .queryAllByRole('link')
    .filter((link) => link.getAttribute('href')?.includes('billing'))

/**
 * The datasets row measures the limit a create is refused at (AGL-2773).
 *
 * `checkDatasetQuota` is what the create routes enforce: the datasets a plan
 * includes PLUS the ones the org bought, clamped to the plan's maximum.
 * Measured against the included amount alone, an org that bought extra
 * datasets is told it has reached a limit it has not, and an org with none
 * bought is warned against a number it cannot create up to.
 *
 * The rows beside it read this file's stubbed entitlements; this row reads the
 * real plan table through `checkDatasetQuota`, which is the point.
 */
/**
 * The pages row counts BILLABLE pages (AGL-4332).
 *
 * A Starter site showed "15/25 pages" in the Pages header and, on the same
 * screen, "You've reached your pages limit — upgrade to keep adding": the
 * banner counted every document under `hosts/{hostId}/screens` (33, with
 * soft-deleted, email, template and error screens) instead of the rule the
 * create gate enforces. It now reads `/api/hosts/usage`, which answers with
 * that rule.
 */
describe('QuotaWarningsBanner pages row (AGL-4332)', () => {
  beforeEach(() => {
    scope.loaded = true
    scope.orgWide = true
    // No org capacity breach, so the pages row is the only thing that could
    // put a banner up.
    mockCountFor['orgs/org-1/datasets'] = 0
  })
  afterEach(() => {
    for (const key of Object.keys(mockCountFor)) delete mockCountFor[key]
  })

  it('shows no banner when the raw screens are over the limit but the billable pages are under it', async () => {
    // Raw documents far past the mocked limit of 3; billable pages under it.
    mockCountFor['hosts/host-1/screens'] = 33
    mockBillableFor['host-1'] = 2
    const { container } = render(<QuotaWarningsBanner />)
    await waitFor(() => expect(usageFetches).toContain('host-1'))
    await waitFor(() => expect(seatFetches.length).toBeGreaterThan(0))
    expect(screen.queryByText(/pages limit/)).toBeNull()
    expect(container.innerHTML).toBe('')
    // And the raw count is never asked for at all.
    expect(countedPaths).not.toContain('hosts/host-1/screens')
  })

  it('warns once the billable pages reach the limit', async () => {
    mockBillableFor['host-1'] = 3
    render(<QuotaWarningsBanner />)
    await screen.findByText(/reached your pages limit/)
  })

  it('has no pages row when the usage route refuses, rather than a guessed number', async () => {
    mockCountFor['hosts/host-1/screens'] = 33
    mockBillableFor['host-1'] = null
    const { container } = render(<QuotaWarningsBanner />)
    await waitFor(() => expect(usageFetches).toContain('host-1'))
    await waitFor(() => expect(seatFetches.length).toBeGreaterThan(0))
    expect(screen.queryByText(/pages limit/)).toBeNull()
    expect(container.innerHTML).toBe('')
  })
})

describe('QuotaWarningsBanner datasets row (AGL-2773)', () => {
  beforeEach(() => {
    scope.loaded = true
    scope.orgWide = true
    mockCountFor['hosts/host-1/screens'] = 0
  })
  afterEach(() => {
    for (const key of Object.keys(mockCountFor)) delete mockCountFor[key]
  })

  it('does not warn an org using datasets it bought', async () => {
    // Starter includes 3 and sells up to 10, so five bought make the limit 8.
    currentOrg.org = { plan: 'starter', seatAddons: { datasets: 5 } }
    mockCountFor['orgs/org-1/datasets'] = 5
    // A breached screens row lands in the same update as the datasets row, so
    // a rendered banner proves the datasets row was measured, not skipped.
    mockCountFor['hosts/host-1/screens'] = 3
    render(<QuotaWarningsBanner />)
    const banner = await screen.findByText(/pages limit/)
    expect(banner.textContent).not.toMatch(/datasets/)
  })

  it('warns an org that has used every dataset it can create', async () => {
    currentOrg.org = { plan: 'starter' }
    mockCountFor['orgs/org-1/datasets'] = 3
    render(<QuotaWarningsBanner />)
    expect(await screen.findByText(/datasets/)).toBeTruthy()
  })
})

describe('QuotaWarningsBanner actions for a scoped viewer (AGL-1072)', () => {
  it('offers Upgrade to an org-wide viewer', async () => {
    scope.loaded = true
    scope.orgWide = true
    render(<QuotaWarningsBanner />)
    await screen.findByText(/reached your pages limit/)
    expect(billingLinks()).toHaveLength(1)
    expect(billingLinks()[0].textContent).toBe('Upgrade')
  })

  it('warns a site collaborator without linking to Billing', async () => {
    scope.loaded = true
    scope.orgWide = false
    render(<QuotaWarningsBanner />)
    await screen.findByText(/ask a workspace admin to upgrade/)
    expect(billingLinks()).toEqual([])
  })

  it('offers no Upgrade while the viewer scope is still loading', async () => {
    // Withheld, but NOT reworded: the button costs an owner one render,
    // whereas the collaborator wording would spend that render telling the
    // owner to go ask an admin — themselves.
    render(<QuotaWarningsBanner />)
    await screen.findByText(/reached your pages limit/)
    expect(billingLinks()).toEqual([])
  })

  it('sends a site collaborator to an admin when payment is past due', async () => {
    scope.loaded = true
    scope.orgWide = false
    currentOrg.org = { plan: 'pro', subscription: { status: 'past_due' } }
    render(<QuotaWarningsBanner />)
    await screen.findByText(/A workspace admin needs to update the payment/)
    expect(billingLinks()).toEqual([])
  })

  it('sends an org-wide viewer to the Update payment method button when payment is past due', async () => {
    // The sentence asks for a new payment method, so the button is named for
    // it and lands on the Billing button that does it (AGL-3442).
    scope.loaded = true
    scope.orgWide = true
    currentOrg.org = { plan: 'pro', subscription: { status: 'past_due' } }
    render(<QuotaWarningsBanner />)
    await screen.findByText(/Update your payment method/)
    expect(billingLinks()).toHaveLength(1)
    expect(billingLinks()[0].textContent).toBe('Update payment method')
    expect(billingLinks()[0].getAttribute('href')).toBe(
      '/acme/billing#update-payment-method',
    )
  })

  it('keeps Fix billing, to Billing itself, once the plan has lapsed', async () => {
    // Control for the case above: the anchor is the past-due answer only.
    scope.loaded = true
    scope.orgWide = true
    currentOrg.org = { plan: 'pro', subscription: { status: 'unpaid' } }
    render(<QuotaWarningsBanner />)
    await screen.findByText(/your plan has stopped/)
    expect(billingLinks()[0].textContent).toBe('Fix billing')
    expect(billingLinks()[0].getAttribute('href')).toBe('/acme/billing')
  })
})

/**
 * AGL-1916: the banner must be silent where the URL names no workspace.
 *
 * Every case here sets up a FULLY RESOLVED, breaching org — the same fixture
 * the suites above use to render a banner — and changes only the route. That
 * is the whole point: `plan` is truthy, the seat and screen quotas are over
 * their limits, and the banner must still say nothing, because the org that
 * answered is one the picker never asked about. A case that also blanked the
 * org would pass with the gate deleted.
 *
 * The paired positive lives in `renders on an org route ...` below, and it is
 * the load-bearing half: silencing a real breach trades a false positive for a
 * false negative, and a quota warning nobody sees is money nobody collects.
 */
describe('QuotaWarningsBanner off an org-scoped route (AGL-1916)', () => {
  /** The picker: `/` on the apex, no path slug, no subdomain. */
  const onThePicker = () => {
    routeScope.namesOrg = false
    routeScope.pathOrgSlug = null
    // The fallback the scope hands out anyway — a remembered selection or the
    // user's first org. Present on purpose: this is the reported bug's exact
    // state, an org fully resolved on a page that named none.
    routeScope.currentOrg = { $id: 'org-1', slug: 'acme' }
    scope.loaded = true
    scope.orgWide = true
  }

  it('renders no quota banner on the workspace picker', async () => {
    onThePicker()
    const { container } = render(<QuotaWarningsBanner />)
    // Give the effects the same window the positive cases need to render.
    await waitFor(() => expect(seatFetches).toEqual([]))
    expect(container.innerHTML).toBe('')
    expect(screen.queryByText(/reached your/)).toBeNull()
  })

  it('asks for no seat count or quota totals on the picker', async () => {
    // The banner's cost, not just its wording. Gating only the render would
    // leave `/api/orgs/members?counts=1` firing for the fallback org on every
    // mount of a page that has no org — and, for a viewer whose scope the
    // rules disagree with, a 403 per mount.
    onThePicker()
    render(<QuotaWarningsBanner />)
    await waitFor(() => expect(seatFetches).toEqual([]))
    expect(countedPaths).toEqual([])
  })

  it('renders no SUSPENSION banner on the picker', async () => {
    // Suspension outranks plan and dismissal by design (AGL-202). It does not
    // outrank knowing which workspace it is about.
    onThePicker()
    currentOrg.org = { plan: 'pro', suspendedAt: 1 }
    const { container } = render(<QuotaWarningsBanner />)
    await waitFor(() => expect(seatFetches).toEqual([]))
    expect(screen.queryByText(/This account is suspended/)).toBeNull()
    expect(container.innerHTML).toBe('')
  })

  it('renders no DUNNING banner on the picker', async () => {
    onThePicker()
    currentOrg.org = { plan: 'pro', billingStatus: 'past_due' }
    const { container } = render(<QuotaWarningsBanner />)
    await waitFor(() => expect(seatFetches).toEqual([]))
    expect(screen.queryByText(/last payment failed/)).toBeNull()
    expect(container.innerHTML).toBe('')
  })

  it('stays silent when the resolved org contradicts the URL slug', async () => {
    // The URL names a workspace, so `useUrlNamesOrg()` alone would let this
    // through — but the scope fell through to a DIFFERENT org (a shared link
    // to a workspace this user is not in). Same ambient answer, now wearing a
    // URL that appears to justify it.
    routeScope.namesOrg = true
    routeScope.pathOrgSlug = 'other-org'
    routeScope.currentOrg = { $id: 'org-1', slug: 'acme' }
    scope.loaded = true
    scope.orgWide = true
    const { container } = render(<QuotaWarningsBanner />)
    await waitFor(() => expect(seatFetches).toEqual([]))
    expect(container.innerHTML).toBe('')
  })

  it('still warns when the membership row carries no slug at all', async () => {
    // The deliberate NON-suppression. `slug` is optional on the membership
    // doc, and a legacy row without one must not silence a real breach —
    // only a slug that actively DISAGREES suppresses. If this ever flips to
    // "silent", the gate has become a revenue bug.
    routeScope.namesOrg = true
    routeScope.pathOrgSlug = 'acme'
    routeScope.currentOrg = { $id: 'org-1' }
    scope.loaded = true
    scope.orgWide = true
    render(<QuotaWarningsBanner />)
    await screen.findByText(/reached your pages limit/)
  })

  it('renders on an org route with a breached quota (the paired positive)', async () => {
    // Unchanged defaults: URL names the workspace, resolved org agrees. The
    // gate must not have silenced the case the banner exists for.
    scope.loaded = true
    scope.orgWide = true
    render(<QuotaWarningsBanner />)
    await screen.findByText(/reached your pages limit/)
    expect(usageFetches).toContain('host-1')
    await waitFor(() =>
      expect(seatFetches.join('\n')).toContain('/api/orgs/members?orgId=org-1'),
    )
  })
})

/**
 * Storage is the WORKSPACE's band (AGL-3479).
 *
 * Since AGL-2075 every site's media library and the organization's share one
 * band, and the upload gate measures the pool against it. The banner read
 * this site's own counter against the per-site figure instead: a workspace
 * whose other libraries had filled the band read as having room, a single
 * busy site read as over a band it shares, and a paid workspace past the band
 * was told to "upgrade to keep adding" when its uploads were being accepted
 * and billed.
 *
 * The row now reads `/api/media/storage` through this site's library — the
 * pooled bytes and the pooled band, from the resolver the gate calls — and
 * says what the band does on this plan: stops, or bills.
 */
describe('QuotaWarningsBanner storage row (AGL-3479)', () => {
  const MB = 1024 * 1024
  /** The route's answer for a pool of `usedMb` against a `bandMb` band. */
  const answerStorage = (usedMb: number, bandMb: number, hardBand: boolean) => {
    mockStorageBody = {
      allowanceMb: bandMb,
      unlimited: false,
      usedBytes: usedMb * MB,
      scopeBytes: 1 * MB,
      hardBand,
    }
  }
  const bannerText = () => screen.getByRole('alert').textContent ?? ''

  beforeEach(() => {
    scope.loaded = true
    scope.orgWide = true
    // Every other row under its limit, so the only breach is storage.
    mockCountFor['hosts/host-1/screens'] = 0
    mockCountFor['orgs/org-1/datasets'] = 0
  })
  afterEach(() => {
    for (const key of Object.keys(mockCountFor)) delete mockCountFor[key]
    mockHostId = 'host-1'
  })

  it('reads the pooled band through the site library, never the site’s counter', async () => {
    answerStorage(250, 300, true)
    render(<QuotaWarningsBanner />)
    await screen.findByText(/above 80% of your workspace's storage/)
    expect(storageFetches).toEqual(['/api/media/storage?hostId=host-1'])
    // The per-site counter is not read at all any more.
    expect(
      jest.mocked(getDoc).mock.calls.map(([path]) => String(path)),
    ).not.toContain('hosts/host-1/counters/media')
    expect(bannerText()).toMatch(/every site and the organization library share it/)
  })

  it('says nothing about storage while the pool has room', async () => {
    // Half the pooled band. A breached pages row lands in the same banner, so
    // a rendered banner proves the storage row was weighed and stayed quiet.
    answerStorage(150, 300, true)
    mockCountFor['hosts/host-1/screens'] = 3
    render(<QuotaWarningsBanner />)
    await screen.findByText(/reached your pages limit/)
    await waitFor(() => expect(storageFetches).toHaveLength(1))
    expect(bannerText()).not.toMatch(/storage/)
  })

  it('past the band on a plan that bills: billed unless a cap is set, with a Usage link — never "stop"', async () => {
    answerStorage(310, 300, false)
    render(<QuotaWarningsBanner />)
    await screen.findByText(
      /extra storage is billed at your plan’s rate unless you set a storage cap under Billing → Usage/,
    )
    expect(bannerText()).not.toMatch(/stop|upgrade to keep adding/i)
    expect(billingLinks().map((link) => link.textContent)).toEqual([
      'Usage',
      'Upgrade',
    ])
  })

  it('approaching the band on a plan that bills says what passing it costs', async () => {
    answerStorage(260, 300, false)
    render(<QuotaWarningsBanner />)
    await screen.findByText(/above 80% of your workspace's storage/)
    expect(bannerText()).toMatch(/past it extra storage is billed/)
    expect(bannerText()).not.toMatch(/stop/i)
  })

  it('at the band on a hard band: uploads stop, and nothing about a bill', async () => {
    answerStorage(300, 300, true)
    render(<QuotaWarningsBanner />)
    await screen.findByText(
      /used all of your workspace's storage — new uploads stop until you free up space or upgrade/,
    )
    expect(bannerText()).not.toMatch(/bill/i)
    expect(billingLinks().map((link) => link.textContent)).toEqual(['Upgrade'])
  })

  it('tells a site collaborator it is the workspace’s storage, with no Billing links', async () => {
    scope.orgWide = false
    answerStorage(300, 300, true)
    const { unmount } = render(<QuotaWarningsBanner />)
    await screen.findByText(
      /This workspace has used all of its storage — new uploads stop until space is freed or a workspace admin upgrades/,
    )
    expect(bannerText()).not.toMatch(/This site/)
    expect(billingLinks()).toEqual([])
    unmount()
    answerStorage(310, 300, false)
    render(<QuotaWarningsBanner />)
    await screen.findByText(
      /This workspace has used its included storage — extra storage is billed to the workspace/,
    )
  })

  it('has no storage row for an unlimited band, or when the route refuses', async () => {
    mockStorageBody = {
      allowanceMb: null,
      unlimited: true,
      usedBytes: 0,
      scopeBytes: 0,
      hardBand: false,
    }
    mockCountFor['hosts/host-1/screens'] = 3
    const { unmount } = render(<QuotaWarningsBanner />)
    await screen.findByText(/reached your pages limit/)
    await waitFor(() => expect(storageFetches).toHaveLength(1))
    expect(bannerText()).not.toMatch(/storage/)
    unmount()
    mockStorageBody = null
    render(<QuotaWarningsBanner />)
    await screen.findByText(/reached your pages limit/)
    await waitFor(() => expect(storageFetches).toHaveLength(2))
    expect(bannerText()).not.toMatch(/storage/)
  })

  it('reads the same band through the organization library on an org page', async () => {
    mockHostId = null
    answerStorage(250, 300, true)
    render(<QuotaWarningsBanner />)
    await screen.findByText(/above 80% of your workspace's storage/)
    expect(storageFetches).toEqual(['/api/media/storage?orgId=org-1'])
  })

  it('asks for no storage band off an org route', async () => {
    routeScope.namesOrg = false
    routeScope.pathOrgSlug = null
    answerStorage(300, 300, true)
    const { container } = render(<QuotaWarningsBanner />)
    await waitFor(() => expect(seatFetches).toEqual([]))
    expect(storageFetches).toEqual([])
    expect(container.innerHTML).toBe('')
  })
})

/**
 * An abandoned bank confirmation used to be invisible (the SCA gap).
 *
 * Subscribing opens the first invoice with `payment_behavior:
 * default_incomplete`, so an issuer that demands authentication leaves the
 * subscription `incomplete` until the customer completes it. If they close the
 * tab, or the bank refuses, the subscription STAYS there.
 *
 * Entitlements were already right — `incomplete` is in
 * `DEAD_SUBSCRIPTION_STATUSES`, so the workspace resolves to Free. That was
 * exactly the defect: correct entitlements and nothing on screen saying why,
 * for a customer who believes they subscribed.
 *
 * These cases assert the STATE is surfaced and that it does not borrow either
 * neighbouring sentence, both of which are false here.
 */
describe('a subscription whose first payment never completed', () => {
  it('says so, rather than showing nothing', async () => {
    scope.loaded = true
    scope.orgWide = true
    currentOrg.org = { plan: 'pro', billingStatus: 'incomplete' }
    render(<QuotaWarningsBanner />)
    await screen.findByText(/never completed/i)
    // And gives them the way back.
    expect(billingLinks()[0].textContent).toBe('Finish payment')
  })

  it('tells a site collaborator to find an admin, and offers no button', async () => {
    // The same asymmetry the other dunning states keep: an action a scoped
    // viewer cannot take must not be offered to them.
    scope.loaded = true
    scope.orgWide = false
    currentOrg.org = { plan: 'pro', billingStatus: 'incomplete' }
    render(<QuotaWarningsBanner />)
    await screen.findByText(/A workspace admin needs to finish it/)
    expect(billingLinks()).toEqual([])
  })

  it('does NOT borrow the past_due sentence', async () => {
    // `past_due` promises access continues while Stripe retries. Nothing is
    // retrying an incomplete first payment, and there is no access to
    // continue — the plan never started.
    scope.loaded = true
    currentOrg.org = { plan: 'pro', billingStatus: 'incomplete' }
    render(<QuotaWarningsBanner />)
    await screen.findByText(/never completed/i)
    const said = screen.getByRole('alert').textContent ?? ''
    expect(said).not.toMatch(/while Stripe retries/i)
    expect(said).not.toMatch(/last payment failed/i)
  })

  it('does NOT borrow the unpaid sentence', async () => {
    // `unpaid` says the plan "has stopped". It never began.
    scope.loaded = true
    currentOrg.org = { plan: 'pro', billingStatus: 'incomplete' }
    render(<QuotaWarningsBanner />)
    await screen.findByText(/never completed/i)
    expect(screen.getByRole('alert').textContent ?? '').not.toMatch(
      /has stopped/i,
    )
  })

  it('stays quiet once Stripe has expired it', async () => {
    // Nothing left to complete: the subscription is gone and the plan grid is
    // the honest next step, not a banner nagging about something
    // unrecoverable.
    scope.loaded = true
    currentOrg.org = { plan: 'free', billingStatus: 'incomplete_expired' }
    render(<QuotaWarningsBanner />)
    expect(screen.queryByText(/never completed/i)).toBeNull()
  })

  it('CONTROL — past_due still gets its own, different sentence', async () => {
    // Without this, a banner that showed the incomplete copy for everything
    // would pass every assertion above.
    scope.loaded = true
    currentOrg.org = { plan: 'pro', billingStatus: 'past_due' }
    render(<QuotaWarningsBanner />)
    await screen.findByText(/while Stripe retries/i)
    const said = screen.getByRole('alert').textContent ?? ''
    expect(said).toMatch(/while Stripe retries/i)
    expect(said).not.toMatch(/never completed/i)
  })
})

/**
 * The AI credits row (AGL-2898).
 *
 * Read from `/api/ai/billing/credits` — the meter's own route, answering
 * in credits — never from Firestore, which denies `assistUsage` to every
 * client. Its sentence is its own because what happens at the band differs
 * by plan: sold past at a rate unless a stop is set, or a wall until next
 * month. The predicate is the one the reservation refuses on.
 */
describe('QuotaWarningsBanner AI credits row (AGL-2898)', () => {
  const assistFetches = () => seatFetches.filter((url) => url.includes('/api/ai/billing/credits'))

  /**
   * Answer the credits route with a standing; the seat route as before.
   *
   * A plain object, not `new Response(...)`: this suite runs under jsdom,
   * where `Response` is not a constructor, and a stub that throws is a
   * fetch that never answered — which the seats effect swallows and the
   * credits effect would too, leaving these cases unfalsifiable.
   */
  /**
   * `stopsAtBand` is the route's verdict on what happens at the band — the
   * reservation's own predicate, `assistBandRefuses`, over the workspace —
   * and is left off the wire when not given, as an older route would.
   */
  function answerCredits(
    credits: { used: number; limit: number } | null,
    stopsAtBand?: boolean,
  ) {
    answerCreditsBody({
      credits: credits && { ...credits, remaining: Math.max(0, credits.limit - credits.used) },
      ...(stopsAtBand === undefined ? {} : { stopsAtBand }),
    })
  }

  /** Answer the credits route with a body exactly as JSON carries it. */
  function answerCreditsBody(credits: Record<string, unknown>) {
    const wire = JSON.parse(JSON.stringify(credits))
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const usage = answerUsage(url)
      if (usage) return usage
      seatFetches.push(url)
      const body = url.includes('/api/ai/billing/credits')
        ? wire
        : { managerSeats: 1, memberCount: 1 }
      return { ok: true, status: 200, json: async () => body } as unknown as Response
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    // Every host row under its limit, so the only breach is the AI row.
    mockCountFor['hosts/host-1/screens'] = 1
    mockCountFor['orgs/org-1/datasets'] = 1
    scope.loaded = true
    scope.orgWide = true
  })

  afterEach(() => {
    delete mockCountFor['hosts/host-1/screens']
    delete mockCountFor['orgs/org-1/datasets']
  })

  it('asks the credits route for an org-wide viewer, and renders the 80% warning', async () => {
    answerCredits({ used: 2_300, limit: 2_750 })
    render(<QuotaWarningsBanner />)
    await screen.findByText(/above 80% of your included AI assist credits/)
    expect(assistFetches().join('\n')).toContain('/api/ai/billing/credits?orgId=org-1')
  })

  it('at the band on a plan that sells past it: billed at the rate unless a stop is set, with a Usage link', async () => {
    // FORCED RED by rendering the generic "upgrade to keep adding" for this
    // row: the sentence would tell a Business org it was stuck.
    answerCredits({ used: 2_800, limit: 2_750 }, false)
    render(<QuotaWarningsBanner />)
    await screen.findByText(/extra credits are billed at your plan’s rate unless you set a stop under Billing → Usage/)
    const links = billingLinks()
    expect(links.map((link) => link.textContent)).toEqual(['Usage', 'Upgrade'])
    expect(links[0].getAttribute('href')).toBe('/acme/billing/usage')
  })

  it('at the band on Starter WITH the AI add-on: billed past it, not "nothing is billed" (AGL-3014)', async () => {
    // Starter lists no rate on `PLAN_PRICING`; the add-on's comes from the
    // resolver `assistBandRefuses` asks, which the credits route answers
    // with. A banner that read the table would tell this workspace nothing is
    // billed while its invoice bills $3.00 per 1,000 past the add-on's 4,000
    // credits.
    currentOrg.org = { plan: 'starter', seatAddons: { aiAddon: 1 } }
    answerCredits({ used: 4_100, limit: 4_000 }, false)
    const { unmount } = render(<QuotaWarningsBanner />)
    await screen.findByText(/extra credits are billed at your plan’s rate unless you set a stop under Billing → Usage/)
    expect(screen.queryByText(/nothing is billed/)).toBeNull()
    unmount()
    // The control: the same workspace with its switch on is the wall.
    currentOrg.org = { plan: 'starter', seatAddons: { aiAddon: 1 }, assistOverage: { hardCap: true } }
    answerCredits({ used: 4_100, limit: 4_000 }, true)
    render(<QuotaWarningsBanner />)
    await screen.findByText(/AI assist stops until next month or an upgrade, and nothing is billed/)
  })

  it('at the band with the org’s own switch on: AI stops, nothing billed', async () => {
    currentOrg.org = { plan: 'pro', assistOverage: { hardCap: true } }
    answerCredits({ used: 2_800, limit: 2_750 }, true)
    render(<QuotaWarningsBanner />)
    await screen.findByText(/AI assist stops until next month or an upgrade, and nothing is billed/)
  })

  it('at the band on a plan with no rate: the same wall wording', async () => {
    currentOrg.org = { plan: 'enterprise' }
    answerCredits({ used: 90_000, limit: 87_000 }, true)
    render(<QuotaWarningsBanner />)
    await screen.findByText(/AI assist stops until next month or an upgrade/)
    expect(screen.queryByText(/billed at your plan/)).toBeNull()
  })

  it('a route that does not say what happens at the band reads as the wall', async () => {
    // Promising a charge the plan may not bill is the worse sentence, so an
    // answer without the verdict never says "billed".
    answerCredits({ used: 2_800, limit: 2_750 })
    render(<QuotaWarningsBanner />)
    await screen.findByText(/AI assist stops until next month or an upgrade/)
    expect(screen.queryByText(/billed at your plan/)).toBeNull()
  })

  it('renders no AI row for a plan with no band, and none under 80%', async () => {
    answerCredits(null)
    const { unmount } = render(<QuotaWarningsBanner />)
    await waitFor(() => expect(assistFetches()).toHaveLength(1))
    expect(screen.queryByText(/AI assist/)).toBeNull()
    unmount()
    answerCredits({ used: 1_000, limit: 2_750 })
    render(<QuotaWarningsBanner />)
    await waitFor(() => expect(assistFetches()).toHaveLength(2))
    expect(screen.queryByText(/AI assist/)).toBeNull()
  })

  it('an uncapped staff comp: no band on the wire is no row, however much it draws (AGL-3049)', async () => {
    currentOrg.org = {
      plan: 'enterprise',
      enterprise: true,
      entitlements: {
        planComp: { plan: 'enterprise', uncapped: true, reason: 'other', note: 'Internal', grantedBy: 'staff-1' },
      },
    }
    // The route's answer for that workspace: credits drawn, `limit: null`.
    answerCreditsBody({
      credits: { used: 900_000, limit: null, remaining: null },
      unlimited: true,
    })
    render(<QuotaWarningsBanner />)
    await waitFor(() => expect(assistFetches()).toHaveLength(1))
    expect(screen.queryByText(/AI assist/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sits beside the other rows rather than replacing them', async () => {
    mockCountFor['hosts/host-1/screens'] = 3
    answerCredits({ used: 2_800, limit: 2_750 })
    render(<QuotaWarningsBanner />)
    await screen.findByText(/reached your pages limit/)
    await screen.findByText(/used your included AI assist credits/)
  })

  it('asks for no credits for a scoped collaborator, or while the scope loads', async () => {
    answerCredits({ used: 2_800, limit: 2_750 })
    scope.orgWide = false
    const { unmount } = render(<QuotaWarningsBanner />)
    await waitFor(() => expect(usageFetches).toContain('host-1'))
    expect(assistFetches()).toEqual([])
    unmount()
    scope.orgWide = true
    scope.loaded = false
    render(<QuotaWarningsBanner />)
    await waitFor(() => expect(usageFetches.length).toBeGreaterThan(1))
    expect(assistFetches()).toEqual([])
  })
})
