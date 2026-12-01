/**
 * @jest-environment node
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
 * AGL-3761 · a site whose starter was chosen before it existed is born with it.
 *
 * "Create site" now asks how the site starts before creating it, so the
 * starter is a choice the create already knows. `start: 'starter'` makes the
 * site with the starter in the same claim, and says it will not be offered
 * the guided start; without it the create decides exactly as before.
 *
 * AGL-4049 · a starter picked from the marketplace (`starter: { listingId }`)
 * is resolved through the core seam before anything is spent, and every
 * refusal of it happens before the claim: no site exists for a refused pick.
 * The page ceiling is the REAL plan's (`checkQuota` is not stubbed), with a
 * control that a starter of exactly Free's five pages passes.
 *
 * AGL-4049 · a `style` is the style the person chose: refused when it is not
 * one, the look its plugin answers given to a site born with the starter, the
 * default theme with the choice still recorded when no plugin answers, and
 * recorded only for a guided start. Absent, nothing changes.
 *
 * AGL-4049 phase 4 · an AI starter (`mode: 'ai'`) is no longer refused: the
 * site takes the guided path — born empty for the AI start its answers
 * filled in, the starter recorded, the install counted — where the creator
 * is offered the AI start, and is refused before anything is spent where
 * they are not.
 */

export {}

const mockClaim = jest.fn(async (_input: Record<string, unknown>) => ({
  allowed: true,
  hostId: 'host-1',
  starterChoice: { listingId: null, version: null, kind: 'trades', mode: 'base', start: 'starter' },
}))
const mockLook = jest.fn(async (_style: string): Promise<Record<string, unknown> | null> => null)
const mockStyleStarter = jest.fn(async (_style: string): Promise<Record<string, unknown> | null> => null)
const mockStyleRecords = jest.fn(async (_style: string, _site: Record<string, unknown>) => ({ products: 0, posts: 0 }))
let mockLooksRegistered = true
const mockGuidedStart = jest.fn(async () => true)
const mockFlagOn = jest.fn(async (_flag: string, _orgId: string) => true)
const mockRateLimit = jest.fn(async () => ({ allowed: true, limit: 20, remaining: 19, resetMs: Date.now() }))
const mockRegisterDeclarations = jest.fn(async () => undefined)
const mockResolve = jest.fn()
const mockInstalled = jest.fn(async () => undefined)
const mockDescribe = jest.fn(async (..._args: unknown[]): Promise<Record<string, unknown> | null> => null)
const mockAnnounceNewSite = jest.fn(async (_site: Record<string, unknown>) => undefined)
let mockSourceRegistered = true
let mockStaff = false
let mockOrg: Record<string, unknown> = { plan: 'pro', slug: 'acme' }

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      auth: () => ({
        verifyIdToken: async () => ({
          uid: 'user-1',
          email: 'a@example.com',
          email_verified: true,
          ...(mockStaff ? { staff: true } : {}),
        }),
      }),
      firestore: () => ({
        collection: () => ({
          doc: () => ({ get: async () => ({ data: () => mockOrg }) }),
        }),
      }),
    }),
  },
  isImpersonationSession: () => false,
  emailUnverifiedResponse: () => Response.json({ error: 'unverified' }, { status: 403 }),
  resolveOrgMembership: async (_uid: string, orgId: string) => ({ orgId, member: { role: 'owner' } }),
  ensureOrgForUser: async () => ({ orgId: 'org-1', member: { role: 'owner' } }),
  memberHasOrgPermission: async () => true,
  freeWorkspaceCapRefusalResponse: () => null,
  logHostActivity: async () => undefined,
  lockdownRefusal: async () => null,
  consumeRateLimit: () => mockRateLimit(),
  isServerReleaseFlagOnForOrg: (flag: string, orgId: string) => mockFlagOn(flag, orgId),
}))
jest.mock('../constants/plugins.declarations.server.generated', () => ({
  registerPluginServerDeclarations: () => mockRegisterDeclarations(),
}))
jest.mock('@aglyn/aglyn/plugin-manager/plugin-site-style-looks', () => ({
  resolveSiteStyleLooks: () =>
    mockLooksRegistered
      ? {
          look: (style: string) => mockLook(style),
          starter: (style: string) => mockStyleStarter(style),
          records: (style: string, site: Record<string, unknown>) => mockStyleRecords(style, site),
        }
      : null,
}))
const mockApplyAnswers = jest.fn(async (..._args: unknown[]) => [] as string[])
jest.mock('@aglyn/aglyn/plugin-manager/plugin-site-create-answers', () => ({
  readSiteCreateAnswers: jest.requireActual('@aglyn/aglyn/plugin-manager/plugin-site-create-answers')
    .readSiteCreateAnswers,
  applySiteCreateAnswers: (...args: unknown[]) => mockApplyAnswers(...args),
}))
jest.mock('@aglyn/aglyn/plugin-manager/plugin-site-starters', () => ({
  resolveSiteStarterSource: () =>
    mockSourceRegistered
      ? {
          search: async () => [],
          resolve: (...args: unknown[]) => mockResolve(...args),
          installed: (...args: unknown[]) => mockInstalled(...(args as [])),
          describe: (...args: unknown[]) => mockDescribe(...args),
        }
      : null,
  // The real best-effort reader (AGL-4049 lane 3).
  describeSiteStarter: jest.requireActual('@aglyn/aglyn/plugin-manager/plugin-site-starters')
    .describeSiteStarter,
}))
jest.mock('@aglyn/tenant-data-admin/server/account-acquisition', () => ({
  recordSignUpAcquisition: async () => undefined,
}))
jest.mock('../utils/server/provision-host', () => ({
  claimHostForOrg: (input: Record<string, unknown>) => mockClaim(input),
  findSubdomainConflict: async () => null,
  resumeUnfinishedCreate: async () => null,
  HostRegistrationIncompleteError: class extends Error {},
  isTransientFirestoreError: () => false,
  NEW_SITE_ENABLED_PLUGINS: ['accounts'],
}))
jest.mock('../utils/server/guided-start-offered', () => ({
  guidedStartOffered: () => mockGuidedStart(),
}))
jest.mock('../utils/report-server-error', () => ({ reportServerError: async () => 'written' }))
jest.mock('../app/api/_lib/growth-announcements', () => ({
  announceNewSite: (site: Record<string, unknown>) => mockAnnounceNewSite(site),
  announceNewWorkspace: async () => undefined,
}))

const { POST } = require('../app/api/hosts/create/route') as {
  POST: (request: Request) => Promise<Response>
}

const create = (extra: Record<string, unknown> = {}) =>
  POST(
    new Request('https://console.aglyn.com/api/hosts/create', {
      method: 'POST',
      headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: 'Royal Styles', subdomain: 'royal-styles', orgId: 'org-1', ...extra }),
    }),
  )

beforeEach(() => {
  jest.clearAllMocks()
  mockGuidedStart.mockResolvedValue(true)
  mockFlagOn.mockResolvedValue(true)
  mockResolve.mockResolvedValue(starterPayload(3))
  mockDescribe.mockResolvedValue(null)
  mockSourceRegistered = true
  mockLooksRegistered = true
  mockLook.mockResolvedValue(null)
  mockStyleStarter.mockResolvedValue(null)
  mockStyleRecords.mockResolvedValue({ products: 0, posts: 0 })
  mockStaff = false
  mockOrg = { plan: 'pro', slug: 'acme' }
})

/** A base starter of `pages` pages, the first its Home. */
function starterPayload(pages: number, mode: 'base' | 'ai' = 'base') {
  return {
    mode,
    facets: { kind: null, base: 'starter', fonts: null, pages, mode },
    theme: { kind: 'builtin', base: 'starter', brand: { light: {} }, fonts: null },
    screens: Array.from({ length: pages }, (_, i) => ({
      displayName: i ? `Page ${i}` : 'Home',
      slug: i ? `page-${i}` : '/',
      nodes: {},
    })),
    layout: { displayName: 'Header and footer', nodes: {} },
    ...(mode === 'ai' ? { answers: {} } : {}),
  }
}

describe('POST /api/hosts/create with the starter chosen (AGL-3761)', () => {
  it('creates the site with the starter, and offers it no guided start', async () => {
    const response = await create({ start: 'starter' })
    expect(response.status).toBe(200)
    expect(mockClaim).toHaveBeenCalledWith(expect.objectContaining({ starter: true }))
    expect(mockGuidedStart).not.toHaveBeenCalled()
    await expect(response.json()).resolves.toMatchObject({ hostId: 'host-1', guidedStart: false })
  })

  it('decides as before without it: no starter for a creator offered the start', async () => {
    const response = await create()
    expect(mockClaim).toHaveBeenCalledWith(expect.objectContaining({ starter: false }))
    await expect(response.json()).resolves.toMatchObject({ guidedStart: true })
  })

  it('and the starter for a creator who will not be offered it', async () => {
    mockGuidedStart.mockResolvedValueOnce(false)
    const response = await create({ start: 'anything-else' })
    expect(mockClaim).toHaveBeenCalledWith(expect.objectContaining({ starter: true }))
    await expect(response.json()).resolves.toMatchObject({ guidedStart: false })
  })
})

describe('POST /api/hosts/create with the plugins’ questions answered (AGL-4061)', () => {
  it('hands the answers to the plugins once the site exists, with the new site’s plugins', async () => {
    const response = await create({ start: 'starter', style: 'trades', answers: { commerce: { choice: 'none' } } })
    expect(response.status).toBe(200)
    expect(mockApplyAnswers).toHaveBeenCalledTimes(1)
    const [answers, site, enabled] = mockApplyAnswers.mock.calls[0] as [unknown, unknown, string[]]
    expect(answers).toEqual({ commerce: { choice: 'none' } })
    expect(site).toEqual({ orgId: 'org-1', hostId: 'host-1', uid: 'user-1' })
    expect(enabled).toContain('commerce')
  })

  it('asks nothing of the plugins with no answers, as before', async () => {
    await create({ start: 'starter', style: 'trades' })
    await create({ start: 'starter', style: 'trades', answers: 'commerce' })
    expect(mockApplyAnswers).not.toHaveBeenCalled()
  })
})

describe('POST /api/hosts/create with a starter from the marketplace (AGL-4049)', () => {
  it('resolves the pick and creates the site from it, offering no guided start', async () => {
    const response = await create({ starter: { listingId: 'listing-1' } })
    expect(response.status).toBe(200)
    expect(mockResolve).toHaveBeenCalledWith({ listingId: 'listing-1' }, { orgId: 'org-1', uid: 'user-1' })
    expect(mockClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        starter: {
          payload: starterPayload(3),
          listing: { listingId: 'listing-1', version: 'latest', displayName: 'Starter', kind: null },
        },
      }),
    )
    expect(mockGuidedStart).not.toHaveBeenCalled()
    await expect(response.json()).resolves.toMatchObject({
      hostId: 'host-1',
      guidedStart: false,
      starter: { listingId: 'listing-1', version: null, displayName: 'Starter' },
    })
    expect(mockInstalled).toHaveBeenCalledWith(
      { listingId: 'listing-1' },
      { orgId: 'org-1', uid: 'user-1' },
      { hostId: 'host-1' },
    )
    expect(mockAnnounceNewSite).toHaveBeenCalledWith(expect.objectContaining({ start: 'marketplace-starter' }))
  })

  it('takes the pick over `start: starter` when a body carries both, and keeps a pinned version', async () => {
    const response = await create({ start: 'starter', starter: { listingId: 'listing-1', version: '2' } })
    expect(response.status).toBe(200)
    expect(mockClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        starter: expect.objectContaining({ listing: expect.objectContaining({ version: '2' }) }),
      }),
    )
    await expect(response.json()).resolves.toMatchObject({ starter: { listingId: 'listing-1', version: '2' } })
  })

  it('answers 400 for a starter that is not a pick, before anything else', async () => {
    const response = await create({ starter: { listingId: 'a/b' } })
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error: 'Unknown starter' })
    expect(mockResolve).not.toHaveBeenCalled()
    expect(mockClaim).not.toHaveBeenCalled()
  })

  it('answers 403 with the flag off, before the marketplace is read, and creates nothing', async () => {
    mockFlagOn.mockResolvedValue(false)
    const response = await create({ starter: { listingId: 'listing-1' } })
    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toEqual({
      error: 'Site starters are not available for this workspace yet',
      // Every refusal of a pick names it, so Create site clears the pick
      // rather than reading a refused name (AGL-4049 lane 3).
      listingId: 'listing-1',
    })
    expect(mockFlagOn).toHaveBeenCalledWith('release_site_starters', 'org-1')
    expect(mockRegisterDeclarations).not.toHaveBeenCalled()
    expect(mockResolve).not.toHaveBeenCalled()
    expect(mockClaim).not.toHaveBeenCalled()
    // A refused pick burns no rate-limit token.
    expect(mockRateLimit).not.toHaveBeenCalled()
  })

  it('lets staff through with the flag off', async () => {
    mockStaff = true
    mockFlagOn.mockResolvedValue(false)
    const response = await create({ starter: { listingId: 'listing-1' } })
    expect(response.status).toBe(200)
    expect(mockClaim).toHaveBeenCalled()
  })

  it('answers 503 when no plugin serves starters', async () => {
    mockSourceRegistered = false
    const response = await create({ starter: { listingId: 'listing-1' } })
    expect(response.status).toBe(503)
    await expect(response.json()).resolves.toEqual({
      error: 'Starters are unavailable right now. Try again in a moment.',
    })
    expect(mockClaim).not.toHaveBeenCalled()
  })

  it('answers an unpaid priced starter 402 with what buying it needs, and creates nothing', async () => {
    mockResolve.mockResolvedValue({ error: 'Purchase required', status: 402, priceUsd: 29 })
    const response = await create({ starter: { listingId: 'listing-1' } })
    expect(response.status).toBe(402)
    await expect(response.json()).resolves.toEqual({
      error: 'Purchase required',
      code: 'purchase_required',
      listingId: 'listing-1',
      priceUsd: 29,
    })
    expect(mockClaim).not.toHaveBeenCalled()
    expect(mockRateLimit).not.toHaveBeenCalled()
  })

  it('passes a 404 from the source on', async () => {
    mockResolve.mockResolvedValue({ error: 'That starter is no longer available', status: 404 })
    const response = await create({ starter: { listingId: 'listing-1' } })
    expect(response.status).toBe(404)
    expect(mockClaim).not.toHaveBeenCalled()
  })


  it("refuses more pages than Free's real ceiling, and passes exactly as many", async () => {
    mockOrg = { plan: 'free', slug: 'acme' }
    mockResolve.mockResolvedValue(starterPayload(6))
    const refused = await create({ starter: { listingId: 'listing-1' } })
    expect(refused.status).toBe(403)
    await expect(refused.json()).resolves.toEqual({
      error: 'This starter has 6 pages; your plan includes 5. Pick a smaller starter or upgrade in Billing.',
      listingId: 'listing-1',
    })
    expect(mockClaim).not.toHaveBeenCalled()

    mockResolve.mockResolvedValue(starterPayload(5))
    const passed = await create({ starter: { listingId: 'listing-1' } })
    expect(passed.status).toBe(200)
    expect(mockClaim).toHaveBeenCalledTimes(1)
  })

  it('reads nothing about starters for a body without one', async () => {
    await create({ start: 'starter' })
    await create()
    expect(mockFlagOn).not.toHaveBeenCalled()
    expect(mockResolve).not.toHaveBeenCalled()
    expect(mockClaim.mock.calls.map(([input]) => input['starter'])).toEqual([true, false])
  })
})

describe('POST /api/hosts/create names and records a pick from its listing (AGL-4049 lane 3)', () => {
  const DESCRIBED = {
    listingId: 'listing-1',
    displayName: 'Corner bistro',
    description: '',
    authorName: 'Pub',
    official: false,
    priceUsd: 0,
    previewImageUrl: null,
    facets: { kind: 'restaurant', base: 'starter', fonts: null, pages: 3, mode: 'base' },
  }

  it('records the listing’s kind and files the theme under its name, as the source describes it for the viewer', async () => {
    mockDescribe.mockResolvedValue(DESCRIBED)
    const response = await create({ starter: { listingId: 'listing-1' } })
    expect(response.status).toBe(200)
    expect(mockDescribe).toHaveBeenCalledWith({ listingId: 'listing-1' }, { orgId: 'org-1', uid: 'user-1' })
    // Red before the fix: the entry was "Starter theme" and the kind the
    // stored pages' own (null here).
    expect(mockClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        starter: expect.objectContaining({
          listing: { listingId: 'listing-1', version: 'latest', displayName: 'Corner bistro', kind: 'restaurant' },
        }),
      }),
    )
    await expect(response.json()).resolves.toMatchObject({
      starter: { listingId: 'listing-1', version: null, displayName: 'Corner bistro' },
    })
  })

  it('falls back to the stored pages’ kind and "Starter" when the source cannot describe it, or fails to', async () => {
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    mockResolve.mockResolvedValue({ ...starterPayload(3), facets: { ...starterPayload(3).facets, kind: 'yoga' } })
    mockDescribe.mockRejectedValue(new Error('down'))
    const response = await create({ starter: { listingId: 'listing-1' } })
    expect(response.status).toBe(200)
    expect(mockClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        starter: expect.objectContaining({
          listing: { listingId: 'listing-1', version: 'latest', displayName: 'Starter', kind: 'yoga' },
        }),
      }),
    )
    quiet.mockRestore()
  })

  it('describes nothing for a pick the source refused', async () => {
    mockResolve.mockResolvedValue({ error: 'Purchase required', status: 402, priceUsd: 29 })
    await create({ starter: { listingId: 'listing-1' } })
    expect(mockDescribe).not.toHaveBeenCalled()
  })
})

describe('POST /api/hosts/create with a style (AGL-4049)', () => {
  const LOOK = { kind: 'builtin', base: 'bootstrap', brand: { light: { primary: '#B3261E' } }, fonts: 'oswald' }

  it('answers 400 for a style that is not one, and for "Pick for me" on the starter, creating nothing', async () => {
    for (const body of [{ style: 'nope' }, { style: '' }, { start: 'starter', style: 'auto' }]) {
      const response = await create(body)
      expect(response.status).toBe(400)
      await expect(response.json()).resolves.toEqual({ error: 'Unknown style' })
    }
    expect(mockClaim).not.toHaveBeenCalled()
    expect(mockRateLimit).not.toHaveBeenCalled()
  })

  it('gives a site born with the starter the look its plugin answers for the style', async () => {
    mockLook.mockResolvedValue(LOOK)
    const response = await create({ start: 'starter', style: 'trades' })
    expect(response.status).toBe(200)
    expect(mockRegisterDeclarations).toHaveBeenCalled()
    expect(mockLook).toHaveBeenCalledWith('trades')
    expect(mockClaim).toHaveBeenCalledWith(
      expect.objectContaining({ starter: true, style: { id: 'trades', theme: LOOK }, start: 'starter' }),
    )
    // The site's record, for the client to report on host_created.
    await expect(response.json()).resolves.toMatchObject({
      starterChoice: { listingId: null, version: null, kind: 'trades', mode: 'base', start: 'starter' },
    })
    // Staff hear which style it was.
    expect(mockAnnounceNewSite).toHaveBeenCalledWith(expect.objectContaining({ style: 'Home services & trades' }))
  })

  it('gives a site born with the starter the site its style pictures (2026-12-01)', async () => {
    const SITE = { mode: 'base', facets: { kind: 'trades' }, theme: { kind: 'full', theme: {} }, screens: [{ slug: '/' }], layout: null }
    mockLook.mockResolvedValue(LOOK)
    mockStyleStarter.mockResolvedValue(SITE)
    const response = await create({ start: 'starter', style: 'trades' })
    expect(response.status).toBe(200)
    expect(mockStyleStarter).toHaveBeenCalledWith('trades')
    expect(mockClaim).toHaveBeenCalledWith(
      expect.objectContaining({ starter: true, style: { id: 'trades', theme: LOOK, starter: SITE }, start: 'starter' }),
    )
    // Still recorded as the style, never as a listing.
    await expect(response.json()).resolves.toMatchObject({
      starterChoice: { listingId: null, kind: 'trades', mode: 'base', start: 'starter' },
    })
  })

  it('writes the records a style site lists, for the site just created (2026-12-01)', async () => {
    mockStyleStarter.mockResolvedValue({ mode: 'base', facets: { kind: 'store' }, theme: null, screens: [{ slug: '/' }], layout: null })
    const response = await create({ start: 'starter', style: 'store' })
    expect(response.status).toBe(200)
    expect(mockStyleRecords).toHaveBeenCalledWith(
      'store',
      expect.objectContaining({ orgId: 'org-1', hostId: 'host-1', uid: 'user-1', siteName: 'Royal Styles', now: expect.any(Date) }),
    )
  })

  it('still creates the site when its records cannot be written', async () => {
    mockStyleStarter.mockResolvedValue({ mode: 'base', facets: { kind: 'blog' }, theme: null, screens: [{ slug: '/' }], layout: null })
    mockStyleRecords.mockRejectedValue(new Error('firestore down'))
    const response = await create({ start: 'starter', style: 'blog' })
    expect(response.status).toBe(200)
  })

  it('writes no records for a site without its style site, or for a guided start', async () => {
    await create({ start: 'starter', style: 'store' })
    await create({ style: 'auto' })
    expect(mockStyleRecords).not.toHaveBeenCalled()
  })

  it('creates the site in the style\'s look when its own site cannot be read', async () => {
    mockLook.mockResolvedValue(LOOK)
    mockStyleStarter.mockRejectedValue(new Error('chunk failed'))
    const response = await create({ start: 'starter', style: 'trades' })
    expect(response.status).toBe(200)
    expect(mockClaim).toHaveBeenCalledWith(expect.objectContaining({ style: { id: 'trades', theme: LOOK } }))
  })

  it('asks no style site for a guided start, which builds its own pages', async () => {
    await create({ style: 'auto' })
    expect(mockStyleStarter).not.toHaveBeenCalled()
  })

  it('keeps the default theme and records the style when no plugin has looks', async () => {
    mockLooksRegistered = false
    const response = await create({ start: 'starter', style: 'yoga' })
    expect(response.status).toBe(200)
    expect(mockClaim).toHaveBeenCalledWith(expect.objectContaining({ starter: true, style: { id: 'yoga', theme: null } }))
  })

  it('records a guided start\'s style, "Pick for me" included, and asks no look for it', async () => {
    const response = await create({ style: 'auto' })
    expect(response.status).toBe(200)
    expect(mockLook).not.toHaveBeenCalled()
    expect(mockClaim).toHaveBeenCalledWith(
      expect.objectContaining({ starter: false, style: { id: 'auto', theme: null }, start: 'ai' }),
    )
    expect(mockAnnounceNewSite).toHaveBeenCalledWith(expect.objectContaining({ style: 'Pick for me' }))
  })

  it('records a site brought in from somewhere else as such', async () => {
    await create({ start: 'import' })
    expect(mockClaim).toHaveBeenCalledWith(expect.objectContaining({ start: 'import' }))
  })

  it('changes nothing without one: no look read, no style passed', async () => {
    await create({ start: 'starter' })
    expect(mockLook).not.toHaveBeenCalled()
    expect(mockClaim.mock.calls[0][0]).not.toHaveProperty('style')
    expect(mockClaim).toHaveBeenCalledWith(expect.objectContaining({ starter: true, start: 'starter' }))
  })
})

describe('POST /api/hosts/create with an AI starter (AGL-4049 phase 4)', () => {
  it('takes the guided path: born empty for the start, the starter recorded, the install counted', async () => {
    mockResolve.mockResolvedValue(starterPayload(1, 'ai'))
    mockDescribe.mockResolvedValue({
      listingId: 'listing-ai',
      displayName: 'Restaurant & café with AI',
      description: '',
      authorName: 'Aglyn',
      official: true,
      priceUsd: 0,
      previewImageUrl: null,
      facets: { kind: 'restaurant', base: 'starter', fonts: null, pages: 1, mode: 'ai' },
    })
    mockClaim.mockResolvedValueOnce({
      allowed: true,
      hostId: 'host-1',
      starterChoice: { listingId: 'listing-ai', version: 'latest', kind: 'yoga', mode: 'ai', start: 'ai' },
    })
    const response = await create({ starter: { listingId: 'listing-ai' }, style: 'yoga' })
    // Red before: 409, "which is coming soon".
    expect(response.status).toBe(200)
    expect(mockResolve).toHaveBeenCalledWith({ listingId: 'listing-ai' }, { orgId: 'org-1', uid: 'user-1' })
    // Asked once: whether this creator is offered the AI start at all.
    expect(mockGuidedStart).toHaveBeenCalledTimes(1)
    expect(mockClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        starter: false,
        start: 'ai',
        aiStarter: { listingId: 'listing-ai', version: 'latest', displayName: 'Restaurant & café with AI', kind: 'restaurant' },
        // The style the questions took, recorded; its look is the start's to build.
        style: { id: 'yoga', theme: null },
      }),
    )
    expect(mockLook).not.toHaveBeenCalled()
    await expect(response.json()).resolves.toMatchObject({
      hostId: 'host-1',
      guidedStart: true,
      starterChoice: { listingId: 'listing-ai', mode: 'ai', start: 'ai' },
      starter: { listingId: 'listing-ai', version: null, displayName: 'Restaurant & café with AI' },
    })
    expect(mockInstalled).toHaveBeenCalledWith(
      { listingId: 'listing-ai' },
      { orgId: 'org-1', uid: 'user-1' },
      { hostId: 'host-1' },
    )
    expect(mockAnnounceNewSite).toHaveBeenCalledWith(expect.objectContaining({ start: 'guided-ai' }))
  })

  it('refuses it before anything is spent where the creator is not offered the AI start', async () => {
    mockResolve.mockResolvedValue(starterPayload(1, 'ai'))
    mockGuidedStart.mockResolvedValue(false)
    const response = await create({ starter: { listingId: 'listing-ai' } })
    expect(response.status).toBe(409)
    await expect(response.json()).resolves.toEqual({
      error: 'This starter needs the AI start, which is not available to you in this workspace',
      listingId: 'listing-ai',
    })
    expect(mockClaim).not.toHaveBeenCalled()
    expect(mockRateLimit).not.toHaveBeenCalled()
    expect(mockInstalled).not.toHaveBeenCalled()
  })

  it('holds it to the start’s own page band, never the starter pages’ ceiling', async () => {
    mockOrg = { plan: 'free', slug: 'acme' }
    mockResolve.mockResolvedValue(starterPayload(6, 'ai'))
    const response = await create({ starter: { listingId: 'listing-ai' } })
    expect(response.status).toBe(200)
    expect(mockClaim).toHaveBeenCalledWith(expect.objectContaining({ starter: false, start: 'ai' }))
  })

  it('takes the guided path for an AI starter even beside `start: starter`', async () => {
    mockResolve.mockResolvedValue(starterPayload(1, 'ai'))
    const response = await create({ start: 'starter', starter: { listingId: 'listing-ai', version: '3' } })
    expect(response.status).toBe(200)
    expect(mockClaim).toHaveBeenCalledWith(
      expect.objectContaining({
        starter: false,
        start: 'ai',
        aiStarter: { listingId: 'listing-ai', version: '3', displayName: 'Starter', kind: null },
      }),
    )
    await expect(response.json()).resolves.toMatchObject({ guidedStart: true })
  })

  it('a 402 for an unpaid AI starter is answered as for any starter, before anything is spent', async () => {
    mockResolve.mockResolvedValue({ error: 'Purchase required', status: 402, priceUsd: 12 })
    const response = await create({ starter: { listingId: 'listing-ai' } })
    expect(response.status).toBe(402)
    expect(mockGuidedStart).not.toHaveBeenCalled()
    expect(mockClaim).not.toHaveBeenCalled()
  })
})
