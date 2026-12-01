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

/**
 * AGL-939 surfaces /api/admin/org-usage on the org detail page, so its
 * authorization contract gets pinned: no token → 401, a verified NON-staff
 * token → 403, and a staff token → the monthly rollups. The 403 is the
 * load-bearing case — the detail page hands this endpoint to a browser
 * session, and the staff claim on the decoded token is the only gate.
 */

const mockVerifyIdToken = jest.fn()
const mockUsageGet = jest.fn()

jest.mock('@aglyn/tenant-data-admin', () => ({
  __esModule: true,
  firebaseAdmin: {
    app: () => ({
      auth: () => ({
        verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args),
      }),
      firestore: () => ({
        collection: () => ({
          doc: () => ({
            collection: () => ({
              orderBy: () => ({
                limit: () => ({ get: () => mockUsageGet() }),
              }),
            }),
          }),
        }),
      }),
    }),
  },
  isImpersonationSession: () => false,
  emailUnverifiedResponse: () =>
    Response.json(
      { error: 'Verify your email to continue', reason: 'email-unverified' },
      { status: 403 },
    ),
}))

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  // The cost model is the REAL one (AGL-1134), deliberately. Stubbing it
  // would let this file assert a number the guardrail does not actually
  // compute, which is the whole thing being guarded against — the preview
  // and the apply route reaching different answers.
  orgCogsInputFrom: jest.requireActual('@aglyn/aglyn/server').orgCogsInputFrom,
  orgMonthlyCogsUsd: jest.requireActual('@aglyn/aglyn/server')
    .orgMonthlyCogsUsd,
  pluginRequestFromWeb: async (request: Request) => {
    const url = new URL(request.url)
    return {
      method: request.method,
      query: Object.fromEntries(url.searchParams.entries()),
      headers: {
        authorization: request.headers.get('authorization') ?? undefined,
      },
    }
  },
}))

import { GET } from '../app/api/admin/org-usage/route'

const get = (opts: { token?: string; orgId?: string; view?: string } = {}) =>
  GET(
    new Request(
      `https://app.aglyn.com/api/admin/org-usage?orgId=${opts.orgId ?? 'org-1'}${opts.view ? `&view=${opts.view}` : ''}`,
      {
        headers: opts.token ? { authorization: `Bearer ${opts.token}` } : {},
      },
    ),
  )

describe('/api/admin/org-usage authorization (AGL-939)', () => {
  beforeEach(() => jest.clearAllMocks())

  it('401s an unauthenticated caller', async () => {
    const response = await get()
    expect(response.status).toBe(401)
  })

  it('403s a verified NON-staff token — the claim is the gate', async () => {
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'user-1',
      email_verified: true,
      // no `staff` claim
    })
    const response = await get({ token: 'tok' })
    expect(response.status).toBe(403)
    expect(mockUsageGet).not.toHaveBeenCalled()
  })

  it('serves the monthly rollups to a staff token', async () => {
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'staff-1',
      email_verified: true,
      staff: true,
    })
    // Shaped like a real `QueryDocumentSnapshot`: both `get(field)` and
    // `data()`. The double carried only `get` until AGL-1134, which reads the
    // whole document through `orgCogsInputFrom` rather than naming fields at
    // the call site — a double thinner than the thing it stands in for hides
    // exactly that kind of change.
    const fields = {
      month: '2026-08',
      storageGb: 1.5,
      pageViews: 100,
      formSubmissions: 3,
      costUsd: 2.5,
      dataStorageMb: 2048,
      apiRequests: 50_000,
      contactsCount: 400,
      // Aglyn Assist provider spend (AGL-2280). A real figure, not zero: the
      // projection has to carry the VALUE, and a row seeded at 0 would pass
      // against a projection that hardcoded one.
      assistCostUsd: 18.75,
      // The credit view of that spend and the billed overage (AGL-2930) —
      // distinct from each other and from the dollar figure above.
      assistCredits: 18_750,
      assistOverageUsd: 6.25,
      // The recorded-not-priced half (AGL-2321). Every value distinct from
      // every other, and none of them 0, 1 or `true` twice in a row — a
      // projection that transposed two fields, or hardcoded one, has to be
      // unable to pass. `contactsOverageBilled` is deliberately the opposite
      // flag to `formSubmissionsBilled`: a projection reading one for both
      // would otherwise go unnoticed.
      emailSends: 4321,
      emailSendsOverage: 321,
      workflowRuns: 87,
      actionRuns: 219,
      billableCostUsd: 3.0625,
      apiOverageUsd: 6.5,
      formSubmissionsBilled: false,
      formSubmissionsOverageWithheldUsd: 4.25,
      contactsOverageBilled: true,
      contactsOverageUsd: 7.75,
      contactsOverageWithheldUsd: 0,
      orgLibraryStorageGb: 1.875,
      orgLibraryBilled: true,
      orgLibraryBilledFrom: '2026-07',
      siteSizeMb: 512.4,
      siteSizeTruncated: true,
    }
    mockUsageGet.mockResolvedValueOnce({
      docs: [
        {
          id: '2026-08',
          get: (key: string) => fields[key as keyof typeof fields],
          data: () => fields,
        },
      ],
    })
    const response = await get({ token: 'tok' })
    expect(response.status).toBe(200)
    const payload = await response.json()
    expect(payload.months).toEqual([
      {
        month: '2026-08',
        storageGb: 1.5,
        pageViews: 100,
        formSubmissions: 3,
        costUsd: 2.5,
        // The three meters the projection used to drop (AGL-1134). The rollup
        // records them and the cost model prices them, so serving rows
        // without them made a client price this org lower than the server did.
        dataStorageMb: 2048,
        apiRequests: 50_000,
        contactsCount: 400,
        // The CRM's records band and its parts, which this rollup predates:
        // NULL, not zero, so a client pricing the row falls back to
        // `contactsCount` as the sweep did, rather than reading no records.
        crmRecordsCount: null,
        companiesCount: null,
        dealsCount: null,
        // AGL-2280 — the same argument one meter along, and this one is
        // dollars rather than fractions of a cent, so a dropped projection
        // here is the difference between a discount refused and approved.
        assistCostUsd: 18.75,
        // AGL-2930 — the two AI columns on the staff usage table.
        assistCredits: 18_750,
        assistOverageUsd: 6.25,
        // Priced since 2026-09-07 (`perRun`), so served beside the other
        // priced meters as well as on the table's meter line below.
        workflowRuns: 87,
        actionRuns: 219,
        // Phone's two meters (AGL-4251), unrecorded on this rollup, read as
        // the cost model reads them.
        phoneMinutes: 0,
        phoneTexts: 0,
        // AGL-2321 — the history a rate gets derived from. Asserted as a
        // whole object rather than field by field, so a projection that ADDS
        // a field without a reader, or silently drops one, both fail here.
        recorded: {
          emailSends: 4321,
          emailSendsOverage: 321,
          // The workflows plugin's runs, counted by their host counter and
          // served under the band's id.
          counted: { phoneMinutes: 0, workflowRuns: 87 },
          actionRuns: 219,
          billableCostUsd: 3.0625,
          apiOverageUsd: 6.5,
          // The forms plugin's metered band waits behind a release flag, so
          // its verdict pair is served under the band's id.
          meteredVerdicts: {
            formSubmissions: { billed: false, withheldUsd: 4.25 },
            phoneTexts: { billed: null, withheldUsd: 0 },
          },
          contactsOverageBilled: true,
          contactsOverageUsd: 7.75,
          contactsOverageWithheldUsd: 0,
          orgLibraryStorageGb: 1.875,
          orgLibraryBilled: true,
          orgLibraryBilledFrom: '2026-07',
          siteSizeMb: 512.4,
          siteSizeTruncated: true,
        },
      deltas: null,
      },
    ])
  })

  /**
   * NULL IS NOT ZERO (AGL-2321). A rollup written before a meter existed
   * recorded nothing; serving `0` and `false` for it would make the staff
   * table state, as measurement, that the org sent no email and was not
   * billed for its library. The flags and the two sizes carry null through;
   * the counters and dollar figures keep their `?? 0` because a missing
   * counter and a zero counter mean the same thing to a rate derivation.
   */
  it('does not turn an unrecorded field into a measured zero', async () => {
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'staff-1',
      email_verified: true,
      staff: true,
    })
    const fields = { month: '2026-01', storageGb: 1, pageViews: 2 }
    mockUsageGet.mockResolvedValueOnce({
      docs: [
        {
          id: '2026-01',
          get: (key: string) => fields[key as keyof typeof fields],
          data: () => fields,
        },
      ],
    })
    const payload = await (await get({ token: 'tok' })).json()
    // The credit columns (AGL-2930) carry null through for the same reason:
    // a rollup written before the credit meter drew nothing it can be
    // measured by, and `0` would state that the org used no AI.
    expect(payload.months[0].assistCredits).toBeNull()
    expect(payload.months[0].assistOverageUsd).toBeNull()
    expect(payload.months[0].recorded).toEqual({
      emailSends: 0,
      emailSendsOverage: 0,
      counted: { phoneMinutes: 0, workflowRuns: 0 },
      actionRuns: 0,
      billableCostUsd: 0,
      apiOverageUsd: 0,
      meteredVerdicts: {
        formSubmissions: { billed: null, withheldUsd: 0 },
        phoneTexts: { billed: null, withheldUsd: 0 },
      },
      contactsOverageBilled: null,
      contactsOverageUsd: 0,
      contactsOverageWithheldUsd: 0,
      orgLibraryStorageGb: null,
      orgLibraryBilled: null,
      orgLibraryBilledFrom: null,
      siteSizeMb: null,
      siteSizeTruncated: null,
    })
  })

  it('serves the newest rollup priced by the shared cost model (AGL-1134)', async () => {
    // The number the staff org page rates a coupon against. It has to be the
    // same one `/api/admin/org-discount` computes before it refuses, or the
    // badge and the button disagree — so this pins the value, not just its
    // presence.
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'staff-1',
      email_verified: true,
      staff: true,
    })
    const fields = {
      month: '2026-07',
      storageGb: 10,
      pageViews: 200_000,
      formSubmissions: 1_000,
      dataStorageMb: 10_240,
      apiRequests: 1_000_000,
      contactsCount: 5_000,
      costUsd: 0.9,
    }
    mockUsageGet.mockResolvedValueOnce({
      docs: [
        {
          id: '2026-07',
          get: (key: string) => fields[key as keyof typeof fields],
          data: () => fields,
        },
      ],
    })
    const payload = await (await get({ token: 'tok' })).json()
    // Hand-computed, NOT snapshotted — a snapshot would happily record a
    // wrong number. All USD/month:
    //   storage           10 GB      × $0.026        = $0.26
    //   page views        200,000    × $0.00039902751  = $79.805502
    //   form submissions  1,000      × $0.000061538462 = $0.061538
    //   dataset storage   10,240 MB  = 10 GB × $0.18   = $1.80   ← MB, per-GB rate
    //   API requests      1,000,000  × $0.00012        = $120.00   (AGL-4226)
    //   contacts          5,000      × $0.0002         = $1.00
    //                                                   ----------
    //                                                   $202.927040
    expect(payload.latest.month).toBe('2026-07')
    expect(payload.latest.measuredCogsUsd).toBeCloseTo(202.92704, 5)
    // The MEASURED half only — the per-site floor belongs to the caller, and
    // `checkDiscountMargin` applies it itself. Returning a floored figure
    // here would charge the floor twice.
    expect(payload.latest.measuredCogsUsd).not.toBeCloseTo(199.92704 + 2, 5)
  })

  it('reports no rollup as null rather than a zero cost', async () => {
    // A brand-new org. `measuredCogsUsd: 0` would read as "this org is free
    // to serve", which is the direction that approves a discount; `null` is
    // "not measured", which the guardrail answers with its floor.
    mockVerifyIdToken.mockResolvedValueOnce({
      uid: 'staff-1',
      email_verified: true,
      staff: true,
    })
    mockUsageGet.mockResolvedValueOnce({ docs: [] })
    const payload = await (await get({ token: 'tok' })).json()
    expect(payload.latest).toBeNull()
    expect(payload.months).toEqual([])
  })

  /**
   * The staff apps draw no table, so `?view=prepared` sends each row with the cells the table prints: views and
   * the change from the older month, storage, the metered bands, the cost and its change, and the recorded lines
   * (AGL-3667). A month that recorded nothing beyond the core meters says so, as the table does.
   */
  it('sends each rollup with what the table prints for ?view=prepared', async () => {
    mockVerifyIdToken.mockResolvedValueOnce({ uid: 'staff-1', email_verified: true, staff: true })
    const newer = { month: '2026-08', storageGb: 1.5, pageViews: 150, costUsd: 3, emailSends: 4321, emailSendsOverage: 321 }
    const older = { month: '2026-07', storageGb: 1, pageViews: 100, costUsd: 2 }
    mockUsageGet.mockResolvedValueOnce({
      docs: [newer, older].map((fields) => ({
        id: fields.month,
        get: (key: string) => (fields as Record<string, unknown>)[key],
        data: () => fields,
      })),
    })
    const payload = await (await get({ token: 'tok', view: 'prepared' })).json()
    expect(payload.months[0].view).toMatchObject({
      month: '2026-08',
      views: '150 +50%',
      storage: '1.50 GB',
      cost: '$3.00 +50%',
    })
    expect(payload.months[0].view.recorded.meters).toMatch(/^Emails 4,321 \(321 over band\)/)
    expect(payload.months[1].view).toMatchObject({ views: '100', cost: '$2.00' })
    expect(payload.latest).not.toBeNull()
  })

  it('leaves the rows as they were without the view', async () => {
    mockVerifyIdToken.mockResolvedValueOnce({ uid: 'staff-1', email_verified: true, staff: true })
    const fields = { month: '2026-08', storageGb: 1, pageViews: 2 }
    mockUsageGet.mockResolvedValueOnce({ docs: [{ id: '2026-08', get: (key: string) => (fields as Record<string, unknown>)[key], data: () => fields }] })
    const payload = await (await get({ token: 'tok' })).json()
    expect(payload.months[0].view).toBeUndefined()
  })
})
