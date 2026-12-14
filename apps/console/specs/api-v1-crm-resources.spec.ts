/**
 * @jest-environment node
 *
 * Pragma must stay in the FIRST block comment — behind the license header it is
 * silently ignored, and this suite needs `Request`/`Response`.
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
 * AGL-2606 — the CRM resources of `/v1`: companies, pipelines, deals, tasks
 * and activities.
 *
 * ## What each block has to prove, and what would make it lie
 *
 * - **The stamp.** A record the console cannot open is worse than no record,
 *   and the console opens a CRM row by `visibleTo`. So every create is read
 *   back from the store and its `visibleTo` compared with the tokens the
 *   REAL `crmScopeTokens` computes for the site the write named — never with
 *   a literal the handler could have copied.
 * - **The grammar.** A `400` that named the wrong field is a `400` an
 *   integrator cannot act on, so each refusal pins `fields`.
 * - **The clause count.** The double records every `where()`; a list that
 *   combined two equalities would be a composite index nobody shipped, and a
 *   green that ignored the count would pass here and `500` in production.
 * - **The key.** A replay must return the ORIGINAL body and write nothing
 *   the second time; a refusal must give the key back.
 */

let mockScopes: string[] = ['crm:read', 'crm:write']
let mockOrg: Record<string, unknown> = {}
let mockUidSeq = 0
/** The person a connected app acts for (AGL-4235); null models an API key. */
let mockUid: string | null = null

jest.mock('@aglyn/tenant-data-admin', () => {
  // Spread the REAL http helpers — a closed world, and a fake envelope would
  // test a fake contract.
  const apiHttp = jest.requireActual(
    '../../../libs/tenant/data/admin/src/lib/server/api-http',
  )
  const double = jest.requireActual('./api-v1-crm-double')
  return {
    __esModule: true,
    ...apiHttp,
    // The REAL records-band measurement and activity ceiling (AGL-2611),
    // over the same double the creates write to.
    ...jest.requireActual(
      '../../../libs/tenant/data/admin/src/lib/server/crm-records',
    ),
    // The REAL customer floor a win applies to the deal's contact (AGL-2641),
    // over the same double, so the facet it writes is the one read back.
    ...jest.requireActual(
      '../../../libs/plugins/crm/src/lib/server/contact-lifecycle-floor',
    ),
    verifyApiKey: async () => ({
      orgId: 'org-1',
      keyId: 'key-1',
      scopes: mockScopes,
      ...(mockUid ? { uid: mockUid } : {}),
    }),
    getOrgDoc: async () => mockOrg,
    lockdownRefusal: async () => null,
    consumeRateLimit: async () => ({
      allowed: true,
      limit: 120,
      remaining: 119,
      resetMs: Date.now() + 60_000,
      degraded: false,
    }),
    firebaseAdmin: {
      app: () => ({ firestore: () => double.mockFirestore }),
      firestore: { FieldValue: double.mockFieldValue },
    },
  }
})

jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  // The REAL lock verdict a named site is admitted by (AGL-4235): the
  // site's own lock decides by the method, as at the site router.
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/lockdown'),
  // The REAL model throughout: the claim, the plan table, the scope tokens,
  // the consent groups, the CRM constants and the normalizers. Every stamp
  // assertion below compares against what these compute, so a stub here
  // would make the suite a statement about the stub.
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/api-idempotency'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/plan-entitlements'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/contacts'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/scope-tokens'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/marketing-consent'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/consent-groups'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/crm'),
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/crm-email-templates'),
  // The REAL custom-field reader (AGL-2661): a company body judged against
  // the company definitions and a deal body against the deal ones is the
  // contract, and a stub would pass any map.
  ...jest.requireActual('../../../libs/aglyn/src/lib/app-utils/contact-custom-fields'),
  ...jest.requireActual(
    '../../../libs/aglyn/src/lib/foundation/definitions/contact.types',
  ),
  createResourceUid: () => `id_${++mockUidSeq}`,
}))

// The data plugin's dataset model, as the dataset handlers read it
// (AGL-3080: the model is the data plugin's own).
jest.mock('../../../libs/plugins/data/src/lib/model/dataset-models', () => ({
  ...jest.requireActual('../../../libs/plugins/data/src/lib/model/dataset-models'),
  effectiveDatasetModel: () => ({ fields: [] }),
  coerceDocumentValues: (_m: unknown, v: Record<string, unknown>) => v,
  validateDocument: () => ({}),
}))

jest.mock('firebase-admin/firestore', () => {
  const double = jest.requireActual('./api-v1-crm-double')
  return {
    __esModule: true,
    FieldPath: { documentId: () => '__name__' },
    Timestamp: double.MockTimestamp,
    FieldValue: double.mockFieldValue,
  }
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { consentGroupForHost } from '@aglyn/aglyn/app-utils/consent-groups'
import {
  CRM_ACTIVITIES_PER_RECORD_CEILING,
  crmReadTokens,
  crmScopeTokens,
  DEFAULT_DEAL_STAGES,
} from '@aglyn/aglyn/app-utils/crm'
import { DELETE, GET, PATCH, POST } from '../app/api/v1/[[...route]]/route'
import { registerPluginServerDeclarations } from '../constants/plugins.declarations.server.generated'
import {
  childPaths,
  issued,
  lastFilters,
  mockClock,
  mockDocs,
  resetMockFirestore,
  seedSites,
} from './api-v1-crm-double'

const readSource = (...parts: string[]) =>
  readFileSync(join(__dirname, '..', '..', '..', ...parts), 'utf8')

const ORG = 'orgs/org-1'
const COMPANIES = `${ORG}/companies`
const PIPELINES = `${ORG}/pipelines`
const DEALS = `${ORG}/deals`
const TASKS = `${ORG}/crmTasks`
const ACTIVITIES = `${ORG}/crmActivities`
const TEMPLATES = `${ORG}/crmEmailTemplates`

const handlers = { GET, POST, PATCH, DELETE }

function call(
  method: keyof typeof handlers,
  path: string,
  body?: unknown,
  idempotencyKey?: string,
) {
  const [pathname, search] = path.split('?')
  const segments = pathname.split('/').filter(Boolean)
  const request = new Request(
    `https://app.aglyn.com/api/v1/${pathname}${search ? `?${search}` : ''}`,
    {
      method,
      headers: {
        authorization: 'Bearer aglyn_sk_test',
        'content-type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  )
  return handlers[method](request, { params: Promise.resolve({ route: segments }) })
}

async function json(response: Response) {
  return (await response.json()) as Record<string, any>
}

/** The tokens the REAL model stamps for a record created from `hostId`. */
const tokensFor = (hostId: string) =>
  crmScopeTokens(mockOrg, consentGroupForHost(mockOrg, hostId))

// The console's boot, which registers the CRM's `/v1` resources (AGL-3080).
beforeAll(() => registerPluginServerDeclarations())

beforeEach(() => {
  resetMockFirestore()
  seedSites(['host-1', 'host-2'])
  mockUidSeq = 0
  mockUid = null
  mockScopes = ['crm:read', 'crm:write']
  mockOrg = {
    plan: 'pro',
    subscription: { status: 'active' },
    hosts: { 'host-1': true, 'host-2': true },
  }
  mockDocs.set(`${ORG}/members/u-owner`, { role: 'admin' })
  mockDocs.set(`${ORG}/contacts/c-1`, { email: 'avery@example.com' })
})

// ── The premise ─────────────────────────────────────────────────────────────

describe('the premise (AGL-899)', () => {
  it('ships crm:read and crm:write with the endpoints that enforce them', () => {
    // A scope no endpoint enforces is a broken permission; an endpoint whose
    // scope cannot be minted is closed to every customer. Both halves, from
    // source, so neither can drift alone.
    const scopes = readSource('libs/tenant/data/admin/src/lib/server/api-keys.ts')
    expect(scopes).toContain("'crm:read'")
    expect(scopes).toContain("'crm:write'")
    for (const resource of ['companies', 'pipelines', 'deals', 'tasks', 'activities', 'email-templates']) {
      const source = readSource(`libs/plugins/crm/src/lib/server/api-v1/crm-${resource}.ts`)
      expect(source).toContain("requireScope(ctx, 'crm:read')")
      if (resource !== 'pipelines') {
        expect(source).toContain("requireScope(ctx, 'crm:write')")
      }
    }
    expect(
      readSource('apps/console/components/org-api-keys-card.component.tsx'),
    ).toMatch(/scope: 'crm:write'/)
  })

  it('advertises the CRM resources at the root', async () => {
    const root = await json(await call('GET', ''))
    expect(root.resources).toEqual(
      expect.arrayContaining(['companies', 'pipelines', 'deals', 'tasks', 'activities', 'email-templates']),
    )
  })

  it('advertises each top-level resource once, the data plugin’s datasets among them', async () => {
    // RED CHECK: put the literal `'datasets'` back beside the platform's own
    // and the root lists it twice once the data plugin registers it — and a
    // build without the data plugin would advertise a path that 404s.
    const root = await json(await call('GET', ''))
    expect(root.resources.slice(0, 2)).toEqual(['sites', 'media'])
    expect(root.resources).toContain('datasets')
    expect(new Set(root.resources).size).toBe(root.resources.length)
  })

  it('is refused by scope before method — a read key cannot write', async () => {
    mockScopes = ['crm:read']
    const denied = await call('POST', 'companies', { name: 'Acme' })
    expect(denied.status).toBe(403)
    expect((await json(denied)).error).toMatchObject({
      type: 'insufficient_scope',
      code: 'crm:write',
    })
    mockScopes = ['contacts:read']
    expect((await call('GET', 'deals')).status).toBe(403)
    expect((await call('GET', 'pipelines')).status).toBe(403)
  })
})

// ── The CRM suite gate ──────────────────────────────────────────────────────

describe('the CRM suite entitlement (AGL-2611)', () => {
  /** Every plan-gated resource, by a path that resolves on each. */
  const SUITE_PATHS = ['companies', 'pipelines', 'deals', 'tasks', 'activities', 'email-templates']

  it('refuses every CRM resource, on any verb, for an org without the suite', async () => {
    // API access without the suite is reachable only through a staff
    // override — Business carries both — so that is the org this asks
    // about. `plan_required` with the `crm` code, before scope and method
    // alike, so a key minted while the suite was held stops answering the
    // day it is withdrawn.
    mockOrg = { ...mockOrg, entitlements: { features: { crm: false } } }
    for (const path of SUITE_PATHS) {
      const read = await call('GET', path)
      expect(`${path}: ${read.status}`).toBe(`${path}: 403`)
      expect((await json(read)).error).toMatchObject({ type: 'plan_required', code: 'crm' })
    }
    const write = await call('POST', 'companies', { name: 'Acme', consentSiteId: 'host-1' })
    expect(write.status).toBe(403)
    expect((await json(write)).error.code).toBe('crm')
    expect(childPaths(COMPANIES)).toEqual([])
  })

  // The CRM is paid-only (AGL-2851): contacts are refused with the rest,
  // reads included, before the scope is asked.
  it('refuses contacts too, a read included', async () => {
    mockOrg = { ...mockOrg, entitlements: { features: { crm: false } } }
    mockScopes = ['contacts:read']
    const read = await call('GET', 'contacts')
    expect(read.status).toBe(403)
    expect((await json(read)).error).toMatchObject({ type: 'plan_required', code: 'crm' })
  })

  it('CONTROL: the plan as sold answers, and a per-org grant on a lesser plan answers too', async () => {
    expect((await call('GET', 'companies')).status).toBe(200)
    // Starter carries the suite; the API had to be granted, and a REQUEST
    // band with it — `refuseIfApiQuotaExhausted` walls a zero band with a
    // null rate before any resource runs, which is the API's own gate and
    // not this one.
    mockOrg = {
      plan: 'starter',
      subscription: { status: 'active' },
      hosts: { 'host-1': true },
      entitlements: { apiRequestsPerMonth: 1_000, features: { apiAccess: true } },
    }
    expect((await call('GET', 'companies')).status).toBe(200)
  })
})

// ── The records band ────────────────────────────────────────────────────────

describe('the records band on company and deal creates (AGL-2611)', () => {
  /**
   * A Free org granted the suite and the API by staff, banded at its stock
   * hundred by a smaller override so the case stays readable. Free is the
   * one plan with no overage rate, so it is the one plan that REFUSES; every
   * paid plan meters the same create onto the invoice instead.
   */
  const bandedFree = (contactsPerHost: number) => ({
    plan: 'free',
    hosts: { 'host-1': true },
    entitlements: {
      contactsPerHost,
      // The API's own request band, granted beside the flag: a zero band
      // with no rate is walled before any resource runs.
      apiRequestsPerMonth: 1_000,
      features: { crm: true, apiAccess: true },
    },
  })

  it('refuses a company when contacts, companies and deals together fill the band', async () => {
    // One contact is seeded by the suite's beforeEach. One company and one
    // deal make three: the band is full, and the NEXT record of either
    // kind is refused with the key given back.
    mockOrg = bandedFree(3)
    mockDocs.set(`${COMPANIES}/co-seed`, { name: 'Seed', visibleTo: ['org'] })
    mockDocs.set(`${DEALS}/d-seed`, { title: 'Seed', visibleTo: ['org'] })

    const company = await call(
      'POST',
      'companies',
      { name: 'Acme', consentSiteId: 'host-1' },
      'key-company',
    )
    expect(company.status).toBe(403)
    expect((await json(company)).error).toMatchObject({
      type: 'plan_required',
      code: 'crm_records_quota',
    })
    expect(childPaths(COMPANIES)).toEqual([`${COMPANIES}/co-seed`])

    const deal = await call(
      'POST',
      'deals',
      { title: 'Beans', contactId: 'c-1', consentSiteId: 'host-1' },
      'key-deal',
    )
    expect(deal.status).toBe(403)
    expect((await json(deal)).error.code).toBe('crm_records_quota')
    expect(childPaths(DEALS)).toEqual([`${DEALS}/d-seed`])

    // The key is released: the same key, once the band is raised, lands.
    mockOrg = bandedFree(10)
    const retry = await call(
      'POST',
      'companies',
      { name: 'Acme', consentSiteId: 'host-1' },
      'key-company',
    )
    expect(retry.status).toBe(201)
  })

  it('lands the last record inside the band, of either kind', async () => {
    mockOrg = bandedFree(3)
    mockDocs.set(`${DEALS}/d-seed`, { title: 'Seed', visibleTo: ['org'] })
    // Two records held; the third — a company — fits.
    const company = await call('POST', 'companies', { name: 'Acme', consentSiteId: 'host-1' })
    expect(company.status).toBe(201)
    // …and now the band is full, so a deal does not.
    const deal = await call('POST', 'deals', {
      title: 'Beans',
      contactId: 'c-1',
      consentSiteId: 'host-1',
    })
    expect(deal.status).toBe(403)
  })

  it('CONTROL: a metered plan lands the same create past its band', async () => {
    mockOrg = {
      plan: 'starter',
      subscription: { status: 'active' },
      hosts: { 'host-1': true },
      entitlements: {
        contactsPerHost: 1,
        apiRequestsPerMonth: 1_000,
        features: { apiAccess: true },
      },
    }
    const company = await call('POST', 'companies', { name: 'Acme', consentSiteId: 'host-1' })
    expect(company.status).toBe(201)
  })
})

// ── Companies ───────────────────────────────────────────────────────────────

describe('POST /v1/companies', () => {
  it('stamps the record for the site it names, exactly as that site would, when the org keeps its sites apart', async () => {
    mockOrg = { ...mockOrg, crm: { defaultRecordScope: 'host' } }
    const response = await call('POST', 'companies', {
      name: 'Acme',
      domain: 'https://www.Acme.com/about',
      phone: '(512) 555-0123',
      website: 'acme.com',
      ownerUid: 'u-owner',
      consentSiteId: 'host-1',
    })
    expect(response.status).toBe(201)
    const view = await json(response)
    expect(view).toMatchObject({
      object: 'company',
      name: 'Acme',
      domain: 'acme.com',
      phone: '+15125550123',
      website: 'https://acme.com/',
      ownerUid: 'u-owner',
      siteId: 'host-1',
    })
    const stored = mockDocs.get(`${COMPANIES}/${view.id}`)!
    expect(stored.visibleTo).toEqual(tokensFor('host-1'))
    expect(stored.visibleTo).toEqual(['host:host-1'])
    expect(stored).toMatchObject({
      hostId: 'host-1',
      createdByUid: 'api',
      nameLower: 'acme',
    })
    // Both stamps in one instant, so an `updatedAfter` sweep started before
    // the create still picks the fresh record up.
    expect(view.created).toBe(view.updated)
    expect(view.created).toBe(new Date(mockClock.nowMs).toISOString())
  })

  it('widens to the org when the org has chosen an org-wide default scope', async () => {
    mockOrg = { ...mockOrg, defaultResourceScope: 'org' }
    const view = await json(
      await call('POST', 'companies', { name: 'Acme', consentSiteId: 'host-2' }),
    )
    expect(mockDocs.get(`${COMPANIES}/${view.id}`)!.visibleTo).toEqual(['org'])
  })

  it('requires the site when the org keeps its sites apart, and refuses one the org does not own', async () => {
    // Kept apart, the site decides who may see the record, so it is required.
    mockOrg = { ...mockOrg, crm: { defaultRecordScope: 'host' } }
    const missing = await call('POST', 'companies', { name: 'Acme' })
    expect(missing.status).toBe(400)
    expect((await json(missing)).error.fields).toHaveProperty('consentSiteId')
    const foreign = await call('POST', 'companies', {
      name: 'Acme',
      consentSiteId: 'somebody-else',
    })
    expect((await json(foreign)).error.fields).toEqual({
      consentSiteId: 'No such site in this organization',
    })
    expect(childPaths(COMPANIES)).toEqual([])
  })

  it('names every field that does not survive its normalizer', async () => {
    const response = await call('POST', 'companies', {
      name: '',
      domain: 'not a domain',
      phone: '555',
      website: 'ftp://acme.com',
      ownerUid: 'u-stranger',
      hostId: 'host-1',
      consentSiteId: 'host-1',
    })
    expect(response.status).toBe(400)
    const { fields } = (await json(response)).error
    expect(Object.keys(fields).sort()).toEqual(
      ['domain', 'hostId', 'name', 'phone', 'website'].sort(),
    )
    expect(fields.hostId).toMatch(/Not writable/)
    // The membership read is spent only once the grammar passes.
    const owner = await call('POST', 'companies', {
      name: 'Acme',
      ownerUid: 'u-stranger',
      consentSiteId: 'host-1',
    })
    expect((await json(owner)).error.fields).toEqual({
      ownerUid: 'Must be a member of this organization',
    })
  })

  it('refuses a second company on one domain, and gives the key back', async () => {
    const first = await json(
      await call('POST', 'companies', {
        name: 'Acme',
        domain: 'acme.com',
        consentSiteId: 'host-1',
      }),
    )
    const dup = await call(
      'POST',
      'companies',
      { name: 'ACME Inc', domain: 'ACME.com', consentSiteId: 'host-1' },
      'key-dup',
    )
    expect(dup.status).toBe(409)
    const { error } = await json(dup)
    expect(error).toMatchObject({ code: 'company_exists' })
    expect(error.message).toContain(first.id)
    // The conflict clears when the duplicate goes; the same key then creates.
    mockDocs.delete(`${COMPANIES}/${first.id}`)
    const retry = await call(
      'POST',
      'companies',
      { name: 'ACME Inc', domain: 'ACME.com', consentSiteId: 'host-1' },
      'key-dup',
    )
    expect(retry.status).toBe(201)
  })

  it('replays a settled key with the original body and writes nothing twice', async () => {
    const body = { name: 'Acme', consentSiteId: 'host-1' }
    const first = await call('POST', 'companies', body, 'key-1')
    expect(first.status).toBe(201)
    const second = await call('POST', 'companies', body, 'key-1')
    expect(second.status).toBe(200)
    expect(await json(second)).toEqual(await json(first))
    expect(childPaths(COMPANIES)).toHaveLength(1)
  })
})

describe('PATCH and DELETE /v1/companies/{id}', () => {
  it('clears a field on null, leaves an omitted one alone, refuses {}', async () => {
    const created = await json(
      await call('POST', 'companies', {
        name: 'Acme',
        notes: 'Old',
        industry: 'Food & Beverage',
        consentSiteId: 'host-1',
      }),
    )
    const patched = await json(
      await call('PATCH', `companies/${created.id}`, { notes: null, name: 'Acme Ltd' }),
    )
    expect(patched).toMatchObject({ name: 'Acme Ltd', notes: null, industry: 'Food & Beverage' })
    const stored = mockDocs.get(`${COMPANIES}/${created.id}`)!
    expect(stored).not.toHaveProperty('notes')
    expect(stored.nameLower).toBe('acme ltd')
    // An update that names no field changes nothing, so it is a 400, never a
    // 200 that reads as a write that landed.
    const empty = await call('PATCH', `companies/${created.id}`, {})
    expect(empty.status).toBe(400)
    expect((await json(empty)).error.fields).toEqual({ body: 'Must name at least one field to change' })
    expect(mockDocs.get(`${COMPANIES}/${created.id}`)).toEqual(stored)
    // The site is set at creation and cannot move.
    const moved = await call('PATCH', `companies/${created.id}`, { consentSiteId: 'host-2' })
    expect((await json(moved)).error.fields.consentSiteId).toMatch(/Not writable/)
    expect((await call('PATCH', 'companies/nope', { name: 'X' })).status).toBe(404)
  })

  it('deletes the company alone and replays the receipt on the same key', async () => {
    const company = await json(
      await call('POST', 'companies', { name: 'Acme', consentSiteId: 'host-1' }),
    )
    const deal = await json(
      await call('POST', 'deals', {
        title: 'Beans',
        companyId: company.id,
        consentSiteId: 'host-1',
      }),
    )
    const first = await call('DELETE', `companies/${company.id}`, undefined, 'del-1')
    expect(first.status).toBe(200)
    const receipt = await json(first)
    expect(receipt).toEqual({ id: company.id, object: 'company', deleted: true })
    // No cascade: the deal keeps its history.
    expect(mockDocs.get(`${DEALS}/${deal.id}`)!.companyId).toBe(company.id)
    const replay = await call('DELETE', `companies/${company.id}`, undefined, 'del-1')
    expect(replay.status).toBe(200)
    expect(await json(replay)).toEqual(receipt)
    // A wrong id is still a 404, even with a key.
    expect((await call('DELETE', 'companies/never', undefined, 'del-2')).status).toBe(404)
  })

  it('clears the parent of the companies under a deleted one, and nothing else (AGL-3514)', async () => {
    const parent = await json(await call('POST', 'companies', { name: 'Acme', consentSiteId: 'host-1' }))
    const child = await json(
      await call('POST', 'companies', {
        name: 'Acme West',
        parentCompanyId: parent.id,
        industry: 'Retail',
        consentSiteId: 'host-1',
      }),
    )
    expect(child.parentCompanyId).toBe(parent.id)
    expect((await call('DELETE', `companies/${parent.id}`, undefined, 'del-parent')).status).toBe(200)
    const stored = mockDocs.get(`${COMPANIES}/${child.id}`)!
    expect(stored).not.toHaveProperty('parentCompanyId')
    expect(stored.industry).toBe('Retail')
  })
})

describe('Salesforce’s Account fields on /v1/companies (AGL-3514)', () => {
  it('stores each picklist as its list spells it, with the key the list filters by, and the account fields', async () => {
    const response = await call('POST', 'companies', {
      name: 'Acme',
      type: 'customer',
      industry: 'food & BEVERAGE',
      rating: 'hot',
      ownership: 'Private',
      accountSource: 'trade show',
      annualRevenueCents: 125_000_000,
      currency: 'EUR',
      numberOfEmployees: 250,
      fax: '(512) 555-0124',
      accountNumber: 'ACME-001',
      site: 'Headquarters',
      tickerSymbol: 'ACME',
      sicCode: '5812',
      shippingAddress: { line1: '1 Dock Rd', country: 'us' },
      consentSiteId: 'host-1',
    })
    expect(response.status).toBe(201)
    const view = await json(response)
    expect(view).toMatchObject({
      type: 'Customer',
      industry: 'Food & Beverage',
      rating: 'Hot',
      ownership: 'Private',
      accountSource: 'Trade show',
      annualRevenueCents: 125_000_000,
      currency: 'eur',
      numberOfEmployees: 250,
      fax: '+15125550124',
      accountNumber: 'ACME-001',
      site: 'Headquarters',
      tickerSymbol: 'ACME',
      sicCode: '5812',
      shippingAddress: { line1: '1 Dock Rd', country: 'US' },
      parentCompanyId: null,
    })
    expect(mockDocs.get(`${COMPANIES}/${view.id}`)).toMatchObject({
      typeKey: 'customer',
      industryKey: 'food & beverage',
      ratingKey: 'hot',
      accountSourceKey: 'trade show',
    })
  })

  it('refuses a value outside a list, naming what it allows, and keeps the value a company already holds', async () => {
    const refused = await call('POST', 'companies', {
      name: 'Acme',
      industry: 'Artisanal roofing',
      consentSiteId: 'host-1',
    })
    expect(refused.status).toBe(400)
    expect((await json(refused)).error.fields.industry).toMatch(/^Industry must be one of: Agriculture, /)
    const headcount = await call('POST', 'companies', {
      name: 'Acme',
      numberOfEmployees: -3,
      consentSiteId: 'host-1',
    })
    expect((await json(headcount)).error.fields.numberOfEmployees).toMatch(/whole number/)
    expect(childPaths(COMPANIES)).toEqual([])
    // A company whose industry was typed while the field was free text keeps it.
    mockDocs.set(`${COMPANIES}/legacy`, {
      name: 'Legacy',
      industry: 'Artisanal roofing',
      hostId: 'host-1',
      visibleTo: ['host:host-1'],
    })
    const kept = await call('PATCH', 'companies/legacy', { industry: 'artisanal roofing', rating: 'Warm' })
    expect(kept.status).toBe(200)
    expect(await json(kept)).toMatchObject({ industry: 'Artisanal roofing', rating: 'Warm' })
    const changed = await call('PATCH', 'companies/legacy', { industry: 'Woodworking' })
    expect(changed.status).toBe(400)
  })

  it('refuses a parent that is the company itself, one below it, or none at all', async () => {
    const top = await json(await call('POST', 'companies', { name: 'Top', consentSiteId: 'host-1' }))
    const middle = await json(
      await call('POST', 'companies', { name: 'Middle', parentCompanyId: top.id, consentSiteId: 'host-1' }),
    )
    const self = await call('PATCH', `companies/${top.id}`, { parentCompanyId: top.id })
    expect((await json(self)).error.fields.parentCompanyId).toMatch(/its own parent/)
    const cycle = await call('PATCH', `companies/${top.id}`, { parentCompanyId: middle.id })
    expect((await json(cycle)).error.fields.parentCompanyId).toMatch(/sits under this one/)
    const missing = await call('POST', 'companies', {
      name: 'Orphan',
      parentCompanyId: 'never',
      consentSiteId: 'host-1',
    })
    expect((await json(missing)).error.fields.parentCompanyId).toMatch(/no such parent/)
    const cleared = await call('PATCH', `companies/${middle.id}`, { parentCompanyId: null })
    expect(await json(cleared)).toMatchObject({ parentCompanyId: null })
  })
})

describe('GET /v1/companies filters', () => {
  beforeEach(() => {
    mockDocs.set(`${COMPANIES}/a`, {
      name: 'Acme',
      domain: 'acme.com',
      ownerUid: 'u-owner',
      hostId: 'host-1',
    })
    mockDocs.set(`${COMPANIES}/b`, {
      name: 'Bolt',
      domain: 'bolt.io',
      ownerUid: 'u-owner',
      hostId: 'host-1',
    })
    mockDocs.set(`${COMPANIES}/c`, { name: 'Cog', domain: 'cog.dev', hostId: 'host-2' })
  })

  it('normalizes ?domain= as the write does and sends it as the one clause', async () => {
    const page = await json(await call('GET', 'companies?domain=https://WWW.acme.com/x'))
    expect(page.data.map((row: any) => row.id)).toEqual(['a'])
    expect(lastFilters()).toEqual([{ field: 'domain', op: '==', value: 'acme.com' }])
    const bad = await call('GET', 'companies?domain=nope')
    expect(bad.status).toBe(400)
    expect((await json(bad)).error.fields).toHaveProperty('domain')
  })

  it('sends one equality to Firestore and checks the rest on the page', async () => {
    const page = await json(
      await call('GET', 'companies?ownerUid=u-owner&domain=bolt.io'),
    )
    expect(page.data.map((row: any) => row.id)).toEqual(['b'])
    expect(lastFilters()).toHaveLength(1)
    expect(lastFilters()[0].field).toBe('domain')
    const owner = await json(await call('GET', 'companies?ownerUid=u-owner'))
    expect(owner.data.map((row: any) => row.id)).toEqual(['a', 'b'])
    expect(lastFilters()).toEqual([{ field: 'ownerUid', op: '==', value: 'u-owner' }])
  })

  it('ignores an unknown param and treats an empty one as absent', async () => {
    const page = await json(await call('GET', 'companies?colour=red&ownerUid='))
    expect(page.data).toHaveLength(3)
    expect(lastFilters()).toEqual([])
  })
})

describe('?updatedAfter= — the sync filter', () => {
  it('orders by updated, sends the range alone, and moves the equality to the page', async () => {
    const stamp = (ms: number) => {
      mockClock.nowMs = ms
      return ms
    }
    stamp(1_760_000_003_000)
    const c = await json(await call('POST', 'companies', { name: 'C', consentSiteId: 'host-1' }))
    stamp(1_760_000_001_000)
    const a = await json(
      await call('POST', 'companies', { name: 'A', ownerUid: 'u-owner', consentSiteId: 'host-1' }),
    )
    stamp(1_760_000_002_000)
    const b = await json(await call('POST', 'companies', { name: 'B', consentSiteId: 'host-1' }))

    const since = await json(
      await call('GET', 'companies?updatedAfter=2025-10-09T07:33:20Z'),
    )
    // `>` 1_760_000_000_000: every row, oldest update first — not by id.
    expect(since.data.map((row: any) => row.id)).toEqual([a.id, b.id, c.id])
    expect(lastFilters()).toEqual([
      { field: 'updatedAt', op: '>', value: expect.anything() },
    ])

    const combined = await json(
      await call('GET', 'companies?updatedAfter=2025-10-09T07:33:20Z&ownerUid=u-owner'),
    )
    expect(combined.data.map((row: any) => row.id)).toEqual([a.id])
    expect(lastFilters()).toHaveLength(1)
    expect(lastFilters()[0].field).toBe('updatedAt')

    const bad = await call('GET', 'companies?updatedAfter=yesterday')
    expect(bad.status).toBe(400)
    expect((await json(bad)).error.fields).toHaveProperty('updatedAfter')
  })

  it('pages in updated order with a cursor that yields every row exactly once', async () => {
    for (const [index, name] of ['x', 'y', 'z'].entries()) {
      mockClock.nowMs = 1_760_000_001_000 + index * 1000
      await call('POST', 'companies', { name, consentSiteId: 'host-1' })
    }
    // The three creates above each measured the records band — three
    // aggregates apiece (AGL-2611) — and those are not the reads this case
    // is about. Counted from here: the pages, and nothing else.
    issued.length = 0
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const page: Record<string, any> = await json(
        await call(
          'GET',
          `companies?updatedAfter=2025-10-09T07:33:20Z&limit=1${
            cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
          }`,
        ),
      )
      seen.push(...page.data.map((row: any) => row.name))
      cursor = page.next_cursor
    } while (cursor)
    expect(seen).toEqual(['x', 'y', 'z'])
    expect(issued.length).toBe(3)
  })
})

// ── Pipelines and deals ─────────────────────────────────────────────────────

describe('/v1/pipelines', () => {
  it('is read-only, and seeds the default pipeline from the first deal', async () => {
    expect((await json(await call('GET', 'pipelines'))).data).toEqual([])
    const forbidden = await call('POST', 'pipelines', { name: 'Other' })
    expect(forbidden.status).toBe(405)
    expect(forbidden.headers.get('Allow')).toBe('GET')

    const deal = await json(
      await call('POST', 'deals', { title: 'Beans', consentSiteId: 'host-1' }),
    )
    const pipelines = await json(await call('GET', 'pipelines'))
    expect(pipelines.data).toHaveLength(1)
    const [pipeline] = pipelines.data
    expect(pipeline).toMatchObject({ object: 'pipeline', name: 'Sales', isDefault: true })
    expect(pipeline.stages.map((stage: any) => stage.id)).toEqual(
      DEFAULT_DEAL_STAGES.map((stage) => stage.id),
    )
    expect(mockDocs.get(`${PIPELINES}/${pipeline.id}`)!.visibleTo).toEqual(
      tokensFor('host-1'),
    )
    // The deal landed at the top of the pipeline it seeded.
    expect(deal).toMatchObject({
      pipelineId: pipeline.id,
      stageId: 'prospecting',
      status: 'open',
      currency: 'usd',
      closedAt: null,
    })
    // The pipeline visible from the site is queried, not the org's whole set:
    // what the site READS, the org's rows and its own, so an org-wide default
    // pipeline is found rather than seeded a second time.
    const seededBy = issued.find((filters) =>
      filters.some((filter) => filter.field === 'visibleTo'),
    )
    expect(seededBy).toEqual([
      {
        field: 'visibleTo',
        op: 'array-contains-any',
        value: crmReadTokens(consentGroupForHost(mockOrg, 'host-1')),
      },
    ])
    // A second deal reuses it rather than seeding another.
    await call('POST', 'deals', { title: 'More beans', consentSiteId: 'host-1' })
    expect(childPaths(PIPELINES)).toHaveLength(1)
    expect((await call('GET', 'pipelines/nope')).status).toBe(404)
  })
})

describe('/v1/deals', () => {
  it('validates the amount, the currency and the references, naming each', async () => {
    const response = await call('POST', 'deals', {
      title: 'Beans',
      amountCents: 12.5,
      currency: 'dollars',
      contactId: 'c-missing',
      companyId: 'co-missing',
      ownerUid: 'u-stranger',
      expectedCloseAt: '2026-12-31',
      consentSiteId: 'host-1',
    })
    expect(response.status).toBe(400)
    expect(Object.keys((await json(response)).error.fields).sort()).toEqual([
      'amountCents',
      'currency',
      'expectedCloseAt',
    ])
    const refs = await call('POST', 'deals', {
      title: 'Beans',
      contactId: 'c-missing',
      companyId: 'co-missing',
      ownerUid: 'u-stranger',
      consentSiteId: 'host-1',
    })
    expect(Object.keys((await json(refs)).error.fields).sort()).toEqual([
      'companyId',
      'contactId',
      'ownerUid',
    ])
    const negative = await call('POST', 'deals', {
      title: 'Beans',
      amountCents: -1,
      consentSiteId: 'host-1',
    })
    expect((await json(negative)).error.fields).toHaveProperty('amountCents')
    expect(childPaths(DEALS)).toEqual([])
  })

  it('lowercases the currency and stores the amount as sent', async () => {
    const deal = await json(
      await call('POST', 'deals', {
        title: 'Beans',
        amountCents: 250000,
        currency: 'USD',
        contactId: 'c-1',
        ownerUid: 'u-owner',
        expectedCloseAt: '2026-12-31T00:00:00Z',
        consentSiteId: 'host-1',
      }),
    )
    expect(deal).toMatchObject({
      amountCents: 250000,
      currency: 'usd',
      contactId: 'c-1',
      ownerUid: 'u-owner',
      expectedCloseAt: '2026-12-31T00:00:00.000Z',
    })
    expect(mockDocs.get(`${DEALS}/${deal.id}`)).toMatchObject({
      visibleTo: tokensFor('host-1'),
      hostId: 'host-1',
      createdByUid: 'api',
      titleLower: 'beans',
    })
  })

  /*
   * Salesforce's Opportunity fields (AGL-3516): the two picklists judged
   * against the org's lists, a fixed forecast category, a probability
   * override a stage move clears, and a campaign that must be the org's.
   */
  it('writes the Opportunity fields, judged, and a stage move re-stamps the forecast', async () => {
    mockDocs.set(`${ORG}/emailCampaigns/spring`, { name: 'Spring launch', visibleTo: ['org'] })
    const created = await call('POST', 'deals', {
      title: 'Beans',
      consentSiteId: 'host-1',
      type: 'new business',
      leadSource: 'trade show',
      nextStep: 'Send the quote',
      probability: 35,
      campaignId: 'spring',
    })
    expect(created.status).toBe(201)
    const deal = await json(created)
    expect(deal).toMatchObject({
      stageId: 'prospecting',
      type: 'New Business',
      leadSource: 'Trade show',
      nextStep: 'Send the quote',
      probability: 35,
      // The stage's, stamped at creation.
      forecastCategory: 'pipeline',
      campaignId: 'spring',
    })
    expect(mockDocs.get(`${DEALS}/${deal.id}`)).toMatchObject({
      typeKey: 'new business',
      leadSourceKey: 'trade show',
    })

    // A value outside the org's lists is refused, naming what they allow.
    const refused = await json(await call('PATCH', `deals/${deal.id}`, { type: 'Upsell' }))
    expect(refused.error.fields).toEqual({
      type: 'Type must be one of: Existing Business, New Business.',
    })
    const unknownCampaign = await json(await call('PATCH', `deals/${deal.id}`, { campaignId: 'gone' }))
    expect(unknownCampaign.error.fields).toEqual({ campaignId: 'No such campaign in this organization' })
    const badCategory = await json(await call('PATCH', `deals/${deal.id}`, { forecastCategory: 'upside' }))
    expect(badCategory.error.fields.forecastCategory).toMatch(/omitted, pipeline, bestCase, commit, closed/)
    const badProbability = await json(await call('PATCH', `deals/${deal.id}`, { probability: 101 }))
    expect(badProbability.error.fields).toHaveProperty('probability')

    // A move stamps the new stage's category and clears the override…
    const moved = await json(await call('PATCH', `deals/${deal.id}`, { stageId: 'proposal-price-quote' }))
    expect(moved).toMatchObject({ forecastCategory: 'bestCase', probability: null })
    // …unless the same body sets them.
    const pinned = await json(
      await call('PATCH', `deals/${deal.id}`, {
        stageId: 'negotiation-review',
        probability: 95,
        forecastCategory: 'commit',
      }),
    )
    expect(pinned).toMatchObject({ forecastCategory: 'commit', probability: 95 })
    const won = await json(await call('PATCH', `deals/${deal.id}`, { status: 'won' }))
    expect(won).toMatchObject({ forecastCategory: 'closed', probability: null })

    // Clearing the type clears its key with it.
    await call('PATCH', `deals/${deal.id}`, { type: null })
    expect(mockDocs.get(`${DEALS}/${deal.id}`)).toMatchObject({ typeKey: null })
    expect(mockDocs.get(`${DEALS}/${deal.id}`)).not.toHaveProperty('type')
  })

  it('moves by stage or by status, never by a pair that disagrees', async () => {
    const deal = await json(
      await call('POST', 'deals', { title: 'Beans', consentSiteId: 'host-1' }),
    )
    const mismatch = await call('PATCH', `deals/${deal.id}`, {
      stageId: 'won',
      status: 'open',
    })
    expect((await json(mismatch)).error.fields).toEqual({
      status: 'Must match the stage, which is won',
    })
    const unknown = await call('PATCH', `deals/${deal.id}`, { stageId: 'nope' })
    expect((await json(unknown)).error.fields).toHaveProperty('stageId')

    mockClock.nowMs = 1_760_000_050_000
    const won = await json(await call('PATCH', `deals/${deal.id}`, { status: 'won' }))
    expect(won).toMatchObject({ stageId: 'won', status: 'won' })
    expect(won.closedAt).toBe(new Date(1_760_000_050_000).toISOString())
    expect(won.stageChangedAt).toBe(won.closedAt)

    const reopened = await json(
      await call('PATCH', `deals/${deal.id}`, { status: 'open' }),
    )
    expect(reopened).toMatchObject({ stageId: 'prospecting', status: 'open', closedAt: null })

    const byStage = await json(
      await call('PATCH', `deals/${deal.id}`, { stageId: 'negotiation-review' }),
    )
    expect(byStage).toMatchObject({ stageId: 'negotiation-review', status: 'open' })

    const moved = await call('PATCH', `deals/${deal.id}`, { pipelineId: 'other' })
    expect((await json(moved)).error.fields.pipelineId).toMatch(/Not writable/)
  })

  /*
   * A won deal makes its contact a customer (AGL-2641): the facet of the
   * deal's site is floored on the transition into `won` — by PATCH, and by
   * a POST that creates the deal won — and a later stage is never lowered.
   */
  it('floors the contact at customer when a deal is won, and never demotes', async () => {
    const stageOf = () =>
      (mockDocs.get(`${ORG}/contacts/c-1`) as any)?.facets?.['host-1']?.lifecycleStage
    mockDocs.set(`${ORG}/contacts/c-1`, {
      email: 'avery@example.com',
      facets: { 'host-1': { sources: {}, interactions: [], lifecycleStage: 'opportunity' } },
    })
    const deal = await json(
      await call('POST', 'deals', { title: 'Beans', contactId: 'c-1', consentSiteId: 'host-1' }),
    )
    // Open stages and a loss say nothing about a purchase.
    await call('PATCH', `deals/${deal.id}`, { stageId: 'negotiation-review' })
    await call('PATCH', `deals/${deal.id}`, { status: 'lost' })
    expect(stageOf()).toBe('opportunity')

    const won = await json(await call('PATCH', `deals/${deal.id}`, { status: 'won' }))
    expect(won.status).toBe('won')
    expect(stageOf()).toBe('customer')

    // An evangelist who closes another deal stays an evangelist.
    mockDocs.set(`${ORG}/contacts/c-1`, {
      email: 'avery@example.com',
      facets: { 'host-1': { sources: {}, interactions: [], lifecycleStage: 'evangelist' } },
    })
    await call('PATCH', `deals/${deal.id}`, { status: 'open' })
    await call('PATCH', `deals/${deal.id}`, { stageId: 'won' })
    expect(stageOf()).toBe('evangelist')

    // A deal created won is a won deal.
    mockDocs.set(`${ORG}/contacts/c-1`, { email: 'avery@example.com' })
    const born = await json(
      await call('POST', 'deals', {
        title: 'Cake',
        contactId: 'c-1',
        status: 'won',
        consentSiteId: 'host-1',
      }),
    )
    expect(born.status).toBe('won')
    expect(stageOf()).toBe('customer')
  })

  /*
   * Opportunity Contact Roles (AGL-3521): the whole list replaced as sent,
   * each role judged against the org's list, and the Primary in step with
   * `contactId` whichever of the two a body names.
   */
  it('reads and writes contact roles, keeping the Primary and contactId as one', async () => {
    mockDocs.set(`${ORG}/contacts/c-2`, { email: 'blake@example.com' })
    mockDocs.set(`${ORG}/contacts/c-3`, { email: 'casey@example.com' })
    const created = await json(
      await call('POST', 'deals', {
        title: 'Committee',
        consentSiteId: 'host-1',
        contactRoles: [
          { contactId: 'c-1', role: 'decision maker', primary: true },
          { contactId: 'c-2', role: 'Evaluator' },
        ],
      }),
    )
    expect(created).toMatchObject({
      contactId: 'c-1',
      contactRoles: [
        { contactId: 'c-1', role: 'Decision Maker', primary: true },
        { contactId: 'c-2', role: 'Evaluator', primary: false },
      ],
    })
    expect(mockDocs.get(`${DEALS}/${created.id}`)).toMatchObject({
      contactRoleContactIds: ['c-1', 'c-2'],
      contactRoleKeys: ['decision maker', 'evaluator'],
    })

    // `contactId` alone makes that contact Primary, added with no role.
    const moved = await json(await call('PATCH', `deals/${created.id}`, { contactId: 'c-3' }))
    expect(moved).toMatchObject({
      contactId: 'c-3',
      contactRoles: [
        { contactId: 'c-3', role: null, primary: true },
        { contactId: 'c-1', role: 'Decision Maker', primary: false },
        { contactId: 'c-2', role: 'Evaluator', primary: false },
      ],
    })
    // A list without a Primary clears `contactId`.
    const none = await json(
      await call('PATCH', `deals/${created.id}`, {
        contactRoles: [{ contactId: 'c-2', role: 'Evaluator', primary: false }],
      }),
    )
    expect(none).toMatchObject({ contactId: null, contactRoles: [{ contactId: 'c-2', primary: false }] })
    expect(mockDocs.get(`${DEALS}/${created.id}`)).not.toHaveProperty('contactId')
    expect(mockDocs.get(`${DEALS}/${created.id}`)).toMatchObject({ contactRoleContactIds: ['c-2'] })

    // Refusals: a role off the list, two Primaries, a contact twice, a
    // contact that does not exist, and a contactId that disagrees.
    const role = await json(
      await call('PATCH', `deals/${created.id}`, { contactRoles: [{ contactId: 'c-1', role: 'Coach' }] }),
    )
    expect(role.error.fields.contactRoles).toMatch(/^Contact role must be one of: Business User/)
    const two = await json(
      await call('PATCH', `deals/${created.id}`, {
        contactRoles: [
          { contactId: 'c-1', primary: true },
          { contactId: 'c-2', primary: true },
        ],
      }),
    )
    expect(two.error.fields.contactRoles).toBe('At most one contact may be Primary')
    const twice = await json(
      await call('PATCH', `deals/${created.id}`, {
        contactRoles: [{ contactId: 'c-1' }, { contactId: 'c-1' }],
      }),
    )
    expect(twice.error.fields.contactRoles).toMatch(/twice/)
    const ghost = await json(
      await call('PATCH', `deals/${created.id}`, { contactRoles: [{ contactId: 'c-ghost' }] }),
    )
    expect(ghost.error.fields.contactRoles).toBe('No such contact in this organization: c-ghost')
    const disagree = await json(
      await call('PATCH', `deals/${created.id}`, {
        contactId: 'c-1',
        contactRoles: [{ contactId: 'c-2', primary: true }],
      }),
    )
    expect(disagree.error.fields.contactId).toBe('Must name the Primary in contactRoles, or be left out')

    // A deal written before roles reads as its one contact, Primary.
    mockDocs.set(`${DEALS}/d-legacy`, { title: 'Old', pipelineId: 'p', stageId: 's', status: 'open', contactId: 'c-1' })
    const legacy = await json(await call('GET', 'deals/d-legacy'))
    expect(legacy.contactRoles).toEqual([{ contactId: 'c-1', role: null, primary: true }])
  })

  it('validates a status filter and sends the most selective id as the clause', async () => {
    const bad = await call('GET', 'deals?status=closed')
    expect(bad.status).toBe(400)
    expect((await json(bad)).error.fields.status).toBe('Must be one of: open, won, lost')
    await call('POST', 'deals', { title: 'A', contactId: 'c-1', consentSiteId: 'host-1' })
    await call('POST', 'deals', { title: 'B', consentSiteId: 'host-1' })
    const page = await json(await call('GET', 'deals?status=open&contactId=c-1'))
    expect(page.data.map((row: any) => row.title)).toEqual(['A'])
    expect(lastFilters()).toEqual([{ field: 'contactId', op: '==', value: 'c-1' }])
  })
})

// ── Tasks and activities ────────────────────────────────────────────────────

describe('/v1/tasks', () => {
  it('defaults kind, priority and status, and stamps completion both ways', async () => {
    const task = await json(
      await call('POST', 'tasks', {
        title: 'Call back',
        dueAt: '2026-09-10T15:00:00Z',
        assigneeUid: 'u-owner',
        contactId: 'c-1',
        consentSiteId: 'host-1',
      }),
    )
    expect(task).toMatchObject({
      object: 'task',
      kind: 'todo',
      priority: 'normal',
      status: 'open',
      dueAt: '2026-09-10T15:00:00.000Z',
      completedAt: null,
      assigneeUid: 'u-owner',
      contactId: 'c-1',
      siteId: 'host-1',
    })
    expect(mockDocs.get(`${TASKS}/${task.id}`)!.visibleTo).toEqual(tokensFor('host-1'))
    // The contact it names carries the due time as its next activity (AGL-2661).
    expect(mockDocs.get(`${ORG}/contacts/c-1`)!.nextTaskAtMs).toBe(Date.parse('2026-09-10T15:00:00Z'))

    mockClock.nowMs = 1_760_000_060_000
    const done = await json(await call('PATCH', `tasks/${task.id}`, { status: 'done' }))
    expect(done.completedAt).toBe(new Date(1_760_000_060_000).toISOString())
    // ...and nothing once the only open task is done, the time again once reopened.
    expect(mockDocs.get(`${ORG}/contacts/c-1`)!.nextTaskAtMs).toBeNull()
    const reopened = await json(await call('PATCH', `tasks/${task.id}`, { status: 'open' }))
    expect(reopened.completedAt).toBeNull()
    expect(mockDocs.get(`${ORG}/contacts/c-1`)!.nextTaskAtMs).toBe(Date.parse('2026-09-10T15:00:00Z'))
    expect((await call('DELETE', `tasks/${task.id}`, undefined, 'task-del')).status).toBe(200)
    expect(mockDocs.get(`${ORG}/contacts/c-1`)!.nextTaskAtMs).toBeNull()

    const bad = await call('POST', 'tasks', {
      title: 'X',
      dueAt: 'tomorrow',
      kind: 'fax',
      assigneeUid: 'u-stranger',
      dealId: 'd-missing',
      consentSiteId: 'host-1',
    })
    expect(Object.keys((await json(bad)).error.fields).sort()).toEqual(['dueAt', 'kind'])
  })

  it('gives a task a reminder at its due time unless told otherwise, and carries it as the task changes (AGL-2659)', async () => {
    const task = await json(
      await call('POST', 'tasks', {
        title: 'Call back',
        dueAt: '2026-09-10T15:00:00Z',
        consentSiteId: 'host-1',
      }),
    )
    expect(task).toMatchObject({ remindAt: '2026-09-10T15:00:00.000Z', reminderSentAt: null })
    // An explicit none, and an explicit time of its own.
    const none = await json(
      await call('POST', 'tasks', {
        title: 'No alarm',
        dueAt: '2026-09-10T15:00:00Z',
        remindAt: null,
        consentSiteId: 'host-1',
      }),
    )
    expect(none.remindAt).toBeNull()
    const early = await json(
      await call('POST', 'tasks', {
        title: 'Early',
        dueAt: '2026-09-10T15:00:00Z',
        remindAt: '2026-09-10T14:00:00Z',
        consentSiteId: 'host-1',
      }),
    )
    expect(early.remindAt).toBe('2026-09-10T14:00:00.000Z')

    // A moved due date carries a reminder that sat on it, and takes the
    // runner's mark off — it is a reminder not yet sent.
    mockDocs.get(`${TASKS}/${task.id}`)!.reminderSentAtMs = 1_760_000_000_000
    const moved = await json(
      await call('PATCH', `tasks/${task.id}`, { dueAt: '2026-09-12T09:30:00Z' }),
    )
    expect(moved).toMatchObject({
      dueAt: '2026-09-12T09:30:00.000Z',
      remindAt: '2026-09-12T09:30:00.000Z',
      reminderSentAt: null,
    })
    // …but leaves one set to a time of its own where it was.
    const still = await json(
      await call('PATCH', `tasks/${early.id}`, { dueAt: '2026-09-12T09:30:00Z' }),
    )
    expect(still.remindAt).toBe('2026-09-10T14:00:00.000Z')
    // A PATCH that says nothing about it changes nothing about it.
    const retitled = await json(await call('PATCH', `tasks/${early.id}`, { title: 'Earlier' }))
    expect(retitled.remindAt).toBe('2026-09-10T14:00:00.000Z')
    // Completing clears a reminder still owed.
    const done = await json(await call('PATCH', `tasks/${task.id}`, { status: 'done' }))
    expect(done).toMatchObject({ status: 'done', remindAt: null })

    const bad = await call('POST', 'tasks', { title: 'X', remindAt: 'soon', consentSiteId: 'host-1' })
    expect(Object.keys((await json(bad)).error.fields)).toEqual(['remindAt'])
  })

  it('filters on one clause, the assignee before the status', async () => {
    await call('POST', 'tasks', { title: 'A', assigneeUid: 'u-owner', consentSiteId: 'host-1' })
    await call('POST', 'tasks', {
      title: 'B',
      assigneeUid: 'u-owner',
      status: 'done',
      consentSiteId: 'host-1',
    })
    const page = await json(await call('GET', 'tasks?status=open&assigneeUid=u-owner'))
    expect(page.data.map((row: any) => row.title)).toEqual(['A'])
    expect(lastFilters()).toEqual([{ field: 'assigneeUid', op: '==', value: 'u-owner' }])
    expect((await call('GET', 'tasks?status=pending')).status).toBe(400)
  })
})

describe('/v1/tasks picklists (AGL-3517)', () => {
  it('takes a label or a meaning for kind, priority and status, storing both and answering the label', async () => {
    mockDocs.set(`${ORG}/crmPicklists/taskStatus`, {
      values: [{ id: 'on-hold', label: 'On hold', active: true, meaning: 'open' }],
      defaultValueId: null,
    })
    const task = await json(
      await call('POST', 'tasks', {
        title: 'Walk the site',
        kind: 'Meeting',
        priority: 'high',
        status: 'on hold',
        consentSiteId: 'host-1',
      }),
    )
    expect(task).toMatchObject({
      kind: 'meeting',
      typeLabel: 'Meeting',
      priority: 'high',
      priorityLabel: 'High',
      status: 'open',
      statusLabel: 'On hold',
    })
    expect(mockDocs.get(`${TASKS}/${task.id}`)).toMatchObject({ statusLabel: 'On hold', typeLabel: 'Meeting' })

    // A label of the other meaning moves the status, and completion with it.
    const done = await json(await call('PATCH', `tasks/${task.id}`, { status: 'Completed' }))
    expect(done).toMatchObject({ status: 'done', statusLabel: 'Completed' })
    expect(done.completedAt).not.toBeNull()

    const bad = await call('POST', 'tasks', { title: 'X', status: 'Paused', consentSiteId: 'host-1' })
    expect(bad.status).toBe(400)
    expect((await json(bad)).error.fields.status).toBe(
      'Status must be one of: On hold, Not Started, In Progress, Waiting on someone else, Deferred, Completed.',
    )
  })

  it('answers a task written before the picklists with the first label of each meaning', async () => {
    mockDocs.set(`${TASKS}/legacy`, {
      title: 'Old',
      kind: 'call',
      priority: 'low',
      status: 'done',
      visibleTo: tokensFor('host-1'),
      hostId: 'host-1',
    })
    expect(await json(await call('GET', 'tasks/legacy'))).toMatchObject({
      typeLabel: 'Call',
      priorityLabel: 'Low',
      statusLabel: 'Completed',
    })
  })
})

describe('/v1/activities', () => {
  describe('the company an activity rolls up to (AGL-4123)', () => {
    const logged = async (links: Record<string, string>, consentSiteId = 'host-1') =>
      json(
        await call('POST', 'activities', {
          kind: 'note',
          body: 'Spoke',
          consentSiteId,
          ...links,
        }),
      )

    beforeEach(() => {
      mockDocs.set(`${ORG}/contacts/c-1`, {
        email: 'avery@example.com',
        capturedByHostIds: ['host-1'],
        facets: { 'host-1': { companyId: 'co-contact' } },
      })
      mockDocs.set(`${COMPANIES}/co-named`, { name: 'Named', visibleTo: ['org'] })
      mockDocs.set(`${DEALS}/d-1`, { title: 'Deal', companyId: 'co-deal', visibleTo: ['org'] })
      mockDocs.set(`${DEALS}/d-2`, { title: 'No company', visibleTo: ['org'] })
    })

    it('takes the contact’s company through the logging site’s holder', async () => {
      const activity = await logged({ contactId: 'c-1' })
      expect(activity).toMatchObject({ contactId: 'c-1', companyId: 'co-contact' })
      expect(mockDocs.get(`${ACTIVITIES}/${activity.id}`)!.companyId).toBe('co-contact')
    })

    it('takes the deal’s company over the contact’s', async () => {
      expect(await logged({ contactId: 'c-1', dealId: 'd-1' })).toMatchObject({
        contactId: 'c-1',
        dealId: 'd-1',
        companyId: 'co-deal',
      })
    })

    it('falls through a deal with no company to the contact’s', async () => {
      expect(await logged({ contactId: 'c-1', dealId: 'd-2' })).toMatchObject({
        companyId: 'co-contact',
      })
    })

    it('keeps a company the caller named', async () => {
      expect(await logged({ contactId: 'c-1', companyId: 'co-named' })).toMatchObject({
        companyId: 'co-named',
      })
    })

    it('stamps no company when nothing names one', async () => {
      expect(await logged({ dealId: 'd-2' })).toMatchObject({ companyId: null })
    })
  })

  it('records which way a call or an email went, and refuses one the kind does not take (AGL-3517)', async () => {
    const call1 = await json(
      await call('POST', 'activities', {
        kind: 'call',
        body: 'Team sync about the account',
        contactId: 'c-1',
        direction: 'internal',
        consentSiteId: 'host-1',
      }),
    )
    expect(call1).toMatchObject({ kind: 'call', direction: 'internal' })
    expect(mockDocs.get(`${ACTIVITIES}/${call1.id}`)!.direction).toBe('internal')
    const email = await call('POST', 'activities', {
      kind: 'email',
      body: 'Forwarded',
      contactId: 'c-1',
      direction: 'internal',
      consentSiteId: 'host-1',
    })
    expect((await json(email)).error.fields).toEqual({ direction: 'Must be one of: outbound, inbound' })
    const note = await call('POST', 'activities', {
      body: 'A note',
      contactId: 'c-1',
      direction: 'inbound',
      consentSiteId: 'host-1',
    })
    expect((await json(note)).error.fields).toEqual({ direction: 'Only a call or an email takes a direction' })
  })

  it('refuses the record’s 5,001st activity and lands its 5,000th (AGL-2611)', async () => {
    // The per-record ceiling, counted on the contact the activity names.
    for (let index = 0; index < CRM_ACTIVITIES_PER_RECORD_CEILING - 1; index += 1) {
      mockDocs.set(`${ACTIVITIES}/prior-${index}`, { contactId: 'c-1', body: 'x' })
    }
    // Another record's log does not count against this one.
    mockDocs.set(`${ACTIVITIES}/other`, { contactId: 'c-other', body: 'x' })
    const last = await call('POST', 'activities', {
      body: 'Five thousandth',
      contactId: 'c-1',
      consentSiteId: 'host-1',
    })
    expect(last.status).toBe(201)
    const next = await call('POST', 'activities', {
      body: 'One too many',
      contactId: 'c-1',
      consentSiteId: 'host-1',
    })
    expect(next.status).toBe(409)
    expect((await json(next)).error).toMatchObject({ code: 'activity_log_full' })
    expect(childPaths(ACTIVITIES)).toHaveLength(CRM_ACTIVITIES_PER_RECORD_CEILING + 1)
  })

  it('takes a recording and a transcript only on a call or a meeting', async () => {
    const note = await call('POST', 'activities', {
      kind: 'note',
      body: 'Prefers mornings',
      contactId: 'c-1',
      mediaIds: ['m-1'],
      consentSiteId: 'host-1',
    })
    expect(note.status).toBe(400)
    expect((await json(note)).error.fields.mediaIds).toMatch(/call or a meeting/)

    const call1 = await json(
      await call('POST', 'activities', {
        kind: 'call',
        body: 'Discovery call',
        contactId: 'c-1',
        mediaIds: ['m-1'],
        transcript: 'Thanks for the time.',
        consentSiteId: 'host-1',
      }),
    )
    expect(call1).toMatchObject({ mediaIds: ['m-1'], transcript: 'Thanks for the time.' })
  })

  it('names everyone else on a call, each a contact, never its own contactId (AGL-4258)', async () => {
    mockDocs.set(`${ORG}/contacts/c-2`, { email: 'blake@example.com' })
    const note = await call('POST', 'activities', {
      kind: 'note',
      body: 'Prefers mornings',
      contactId: 'c-1',
      participantIds: ['c-2'],
      consentSiteId: 'host-1',
    })
    expect((await json(note)).error.fields.participantIds).toMatch(/call or a meeting/)

    const stranger = await call('POST', 'activities', {
      kind: 'call',
      body: 'Three-way call',
      contactId: 'c-1',
      participantIds: ['c-nobody'],
      consentSiteId: 'host-1',
    })
    expect((await json(stranger)).error.fields.participantIds).toMatch(/No such contact/)

    const logged = await json(
      await call('POST', 'activities', {
        kind: 'call',
        body: 'Three-way call',
        contactId: 'c-1',
        participantIds: ['c-2', 'c-1', 'c-2'],
        consentSiteId: 'host-1',
      }),
    )
    expect(logged).toMatchObject({ contactId: 'c-1', participantIds: ['c-2'] })

    const cleared = await json(
      await call('PATCH', `activities/${logged.id}`, { participantIds: null }),
    )
    expect(cleared).toMatchObject({ participantIds: [] })
    expect(mockDocs.get(`${ACTIVITIES}/${logged.id}`)).not.toHaveProperty('participantIds')
    const added = await json(
      await call('PATCH', `activities/${logged.id}`, { participantIds: ['c-2'] }),
    )
    expect(added).toMatchObject({ participantIds: ['c-2'], body: 'Three-way call' })
  })

  it('must hang off something, defaults at and byUid, and is write-once', async () => {
    const orphan = await call('POST', 'activities', { body: 'Called', consentSiteId: 'host-1' })
    expect(orphan.status).toBe(400)
    expect((await json(orphan)).error.fields.contactId).toMatch(/logged against something/)

    const stranger = await call('POST', 'activities', {
      body: 'Called',
      contactId: 'c-1',
      byUid: 'u-stranger',
      consentSiteId: 'host-1',
    })
    expect((await json(stranger)).error.fields).toEqual({
      byUid: 'Must be a member of this organization',
    })

    const activity = await json(
      await call('POST', 'activities', {
        kind: 'call',
        body: 'Called about the order',
        contactId: 'c-1',
        durationMinutes: 12,
        consentSiteId: 'host-1',
      }),
    )
    expect(activity).toMatchObject({
      object: 'activity',
      kind: 'call',
      body: 'Called about the order',
      byUid: 'api',
      at: new Date(mockClock.nowMs).toISOString(),
      durationMinutes: 12,
      contactId: 'c-1',
    })
    expect(mockDocs.get(`${ACTIVITIES}/${activity.id}`)!.visibleTo).toEqual(
      tokensFor('host-1'),
    )

    // What was logged stays as it was logged: a PATCH takes only what
    // arrives after the call — its recording and its transcript.
    const edit = await call('PATCH', `activities/${activity.id}`, { body: 'Edited' })
    expect(edit.status).toBe(400)
    expect((await json(edit)).error.fields).toHaveProperty('body')
    expect(mockDocs.get(`${ACTIVITIES}/${activity.id}`)!.body).toBe('Called about the order')

    const attached = await call('PATCH', `activities/${activity.id}`, {
      mediaIds: ['m-1', 'm-1', ' m-2 '],
      transcript: '  Hello.\r\nHi.  ',
    })
    expect(attached.status).toBe(200)
    expect(await json(attached)).toMatchObject({
      body: 'Called about the order',
      mediaIds: ['m-1', 'm-2'],
      transcript: 'Hello.\nHi.',
    })
    const removed = await json(
      await call('PATCH', `activities/${activity.id}`, { mediaIds: null, transcript: null }),
    )
    expect(removed).toMatchObject({ mediaIds: [], transcript: null })

    const first = await call('DELETE', `activities/${activity.id}`, undefined, 'act-del')
    expect(first.status).toBe(200)
    const replay = await call('DELETE', `activities/${activity.id}`, undefined, 'act-del')
    expect(await json(replay)).toEqual(await json(first))
    expect(childPaths(ACTIVITIES)).toEqual([])
  })

  it('validates ?kind= and filters by deal on one clause', async () => {
    expect((await call('GET', 'activities?kind=fax')).status).toBe(400)
    const deal = await json(
      await call('POST', 'deals', { title: 'Beans', consentSiteId: 'host-1' }),
    )
    await call('POST', 'activities', {
      body: 'Note',
      dealId: deal.id,
      consentSiteId: 'host-1',
    })
    await call('POST', 'activities', {
      kind: 'call',
      body: 'Call',
      contactId: 'c-1',
      consentSiteId: 'host-1',
    })
    const page = await json(await call('GET', `activities?dealId=${deal.id}&kind=note`))
    expect(page.data.map((row: any) => row.body)).toEqual(['Note'])
    expect(lastFilters()).toEqual([{ field: 'dealId', op: '==', value: deal.id }])
  })
})

// ── Usage ───────────────────────────────────────────────────────────────────

/**
 * `/v1/email-templates` (AGL-2658): the stamp, the owner-and-visibility
 * pair kept together on both verbs, a snippet's subject dropped, the
 * merge fields stored as written, and the one-clause list.
 */
describe('/v1/email-templates', () => {
  it('stamps a shared template for its site, stores merge fields as written, and normalizes paragraphs', async () => {
    const template = await json(
      await call('POST', 'email-templates', {
        name: '  Follow-up ',
        subject: 'Following up, {{contact.firstName}}',
        body: 'Hi {{contact.firstName}},\r\n\r\nStill keen on {{deal.name}}?',
        consentSiteId: 'host-1',
      }),
    )
    expect(template).toMatchObject({
      object: 'email_template',
      name: 'Follow-up',
      kind: 'template',
      visibility: 'shared',
      ownerUid: null,
      subject: 'Following up, {{contact.firstName}}',
      body: 'Hi {{contact.firstName}},\n\nStill keen on {{deal.name}}?',
      siteId: 'host-1',
    })
    const stored = mockDocs.get(`${TEMPLATES}/${template.id}`)!
    expect(stored.visibleTo).toEqual(tokensFor('host-1'))
    expect(stored.createdByUid).toBe('api')
    expect(stored.createdAtMs).toBe(mockClock.nowMs)
    expect(stored.updatedAtMs).toBe(mockClock.nowMs)
    expect('ownerUid' in stored).toBe(false)
  })

  it('keeps the owner and the visibility together, and a snippet keeps no subject', async () => {
    const orphan = await call('POST', 'email-templates', {
      name: 'Mine',
      body: 'x',
      visibility: 'personal',
      consentSiteId: 'host-1',
    })
    expect(orphan.status).toBe(400)
    expect(Object.keys((await json(orphan)).error.fields)).toEqual(['ownerUid'])
    const claimed = await call('POST', 'email-templates', {
      name: 'Shared',
      body: 'x',
      ownerUid: 'u-owner',
      consentSiteId: 'host-1',
    })
    expect(Object.keys((await json(claimed)).error.fields)).toEqual(['ownerUid'])
    const stranger = await call('POST', 'email-templates', {
      name: 'Mine',
      body: 'x',
      visibility: 'personal',
      ownerUid: 'u-stranger',
      consentSiteId: 'host-1',
    })
    expect((await json(stranger)).error.fields.ownerUid).toContain('member')
    expect(childPaths(TEMPLATES)).toEqual([])

    const snippet = await json(
      await call('POST', 'email-templates', {
        name: 'Signature',
        kind: 'snippet',
        subject: 'ignored',
        body: '-- Rep',
        visibility: 'personal',
        ownerUid: 'u-owner',
        consentSiteId: 'host-1',
      }),
    )
    expect(snippet).toMatchObject({ kind: 'snippet', subject: '', visibility: 'personal', ownerUid: 'u-owner' })

    const bad = await call('POST', 'email-templates', {
      name: '',
      kind: 'letter',
      visibility: 'secret',
      body: '   ',
      consentSiteId: 'host-1',
    })
    expect(Object.keys((await json(bad)).error.fields).sort()).toEqual(['body', 'kind', 'name', 'visibility'])
  })

  it('flips ownership on PATCH — personal names an owner, shared drops it — and never empties the body', async () => {
    const created = await json(
      await call('POST', 'email-templates', { name: 'T', subject: 'S', body: 'B', consentSiteId: 'host-1' }),
    )
    const path = `email-templates/${created.id}`
    expect((await json(await call('PATCH', path, { visibility: 'personal' }))).error.fields.ownerUid).toBeTruthy()
    const personal = await json(await call('PATCH', path, { visibility: 'personal', ownerUid: 'u-owner' }))
    expect(personal).toMatchObject({ visibility: 'personal', ownerUid: 'u-owner' })
    const shared = await json(await call('PATCH', path, { visibility: 'shared' }))
    expect(shared).toMatchObject({ visibility: 'shared', ownerUid: null })
    expect('ownerUid' in mockDocs.get(`${TEMPLATES}/${created.id}`)!).toBe(false)

    const cleared = await json(await call('PATCH', path, { subject: null }))
    expect(cleared.subject).toBe('')
    const emptied = await call('PATCH', path, { body: '  ' })
    expect((await json(emptied)).error.fields.body).toBe('Must not be empty')
    const asSnippet = await json(await call('PATCH', path, { kind: 'snippet', subject: 'back' }))
    expect(asSnippet).toMatchObject({ kind: 'snippet', subject: '' })
    expect((await call('PATCH', path, { siteId: 'host-2' })).status).toBe(400)
    expect((await call('GET', 'email-templates/missing')).status).toBe(404)
  })

  it('validates the list filters and sends the owner as the one clause', async () => {
    await call('POST', 'email-templates', { name: 'A', body: 'x', consentSiteId: 'host-1' })
    await call('POST', 'email-templates', {
      name: 'B',
      kind: 'snippet',
      body: 'y',
      visibility: 'personal',
      ownerUid: 'u-owner',
      consentSiteId: 'host-1',
    })
    const page = await json(await call('GET', 'email-templates?kind=template&ownerUid=u-owner'))
    expect(page.data).toEqual([])
    expect(lastFilters()).toEqual([{ field: 'ownerUid', op: '==', value: 'u-owner' }])
    const snippets = await json(await call('GET', 'email-templates?kind=snippet'))
    expect(snippets.data.map((row: any) => row.name)).toEqual(['B'])
    expect((await call('GET', 'email-templates?kind=letter')).status).toBe(400)
    expect((await call('GET', 'email-templates?visibility=secret')).status).toBe(400)
  })

  it('deletes the template alone and replays the receipt on the same key', async () => {
    const created = await json(
      await call('POST', 'email-templates', { name: 'T', body: 'B', consentSiteId: 'host-1' }),
    )
    const first = await call('DELETE', `email-templates/${created.id}`, undefined, 'del-1')
    expect(await json(first)).toEqual({ id: created.id, object: 'email_template', deleted: true })
    expect(childPaths(TEMPLATES)).toEqual([])
    const replay = await call('DELETE', `email-templates/${created.id}`, undefined, 'del-1')
    expect(replay.status).toBe(200)
    expect(await json(replay)).toEqual({ id: created.id, object: 'email_template', deleted: true })
  })
})

describe('GET /v1/usage', () => {
  it('publishes the CRM collection sizes as unlimited, unmetered bands', async () => {
    mockScopes = []
    for (const name of ['a', 'b']) {
      mockDocs.set(`${COMPANIES}/${name}`, { name })
    }
    mockDocs.set(`${DEALS}/d`, { title: 'd' })
    const usage = await json(await call('GET', 'usage'))
    expect(usage.crm).toEqual({
      companies: { used: 2, included: null, remaining: null, metered: false },
      deals: { used: 1, included: null, remaining: null, metered: false },
      tasks: { used: 0, included: null, remaining: null, metered: false },
      activities: { used: 0, included: null, remaining: null, metered: false },
      // A site's leads, summed across the org's sites (AGL-2627).
      leads: { used: 0, included: null, remaining: null, metered: false },
    })
  })
})

// ── Line items and archived pipelines (AGL-2620) ────────────────────────────

describe('line items on a deal (AGL-2620)', () => {
  it('stores the lines and derives the amount, refusing a typed amount beside or over them', async () => {
    const both = await call('POST', 'deals', {
      title: 'Beans',
      consentSiteId: 'host-1',
      amountCents: 100,
      lineItems: [{ name: 'Bag', quantity: 2, unitAmountCents: 1_250 }],
    })
    expect(both.status).toBe(400)
    expect((await json(both)).error.fields.amountCents).toMatch(/Derived from lineItems/)

    const deal = await json(
      await call('POST', 'deals', {
        title: 'Beans',
        consentSiteId: 'host-1',
        currency: 'USD',
        lineItems: [
          { productId: 'p-1', name: '  Bag ', quantity: 2, unitAmountCents: 1_250 },
          { name: 'Delivery', quantity: 1, unitAmountCents: 500, currency: 'usd' },
        ],
      }),
    )
    expect(deal.amountCents).toBe(3_000)
    expect(deal.lineItems).toEqual([
      { productId: 'p-1', name: 'Bag', quantity: 2, unitAmountCents: 1_250, currency: 'usd' },
      { productId: null, name: 'Delivery', quantity: 1, unitAmountCents: 500, currency: 'usd' },
    ])
    expect(mockDocs.get(`${DEALS}/${deal.id}`)).toMatchObject({ amountCents: 3_000 })

    // Over stored lines: neither a typed amount nor a currency the lines are not in.
    const typed = await call('PATCH', `deals/${deal.id}`, { amountCents: 1 })
    expect((await json(typed)).error.fields.amountCents).toMatch(/sum of its line items/)
    const eur = await call('PATCH', `deals/${deal.id}`, { currency: 'eur' })
    expect((await json(eur)).error.fields.currency).toMatch(/line item/)
    // A line in another currency names itself.
    const mixed = await call('PATCH', `deals/${deal.id}`, {
      lineItems: [{ name: 'Bag', quantity: 1, unitAmountCents: 1, currency: 'eur' }],
    })
    expect((await json(mixed)).error.fields.lineItems).toMatch(/Line 1 is in EUR/)
    // Resending the lines in the new currency moves the deal with them.
    const moved = await json(
      await call('PATCH', `deals/${deal.id}`, {
        currency: 'eur',
        lineItems: [{ name: 'Bag', quantity: 3, unitAmountCents: 1_000 }],
      }),
    )
    expect(moved).toMatchObject({ currency: 'eur', amountCents: 3_000 })
    expect(moved.lineItems[0].currency).toBe('eur')
    // Clearing the lines keeps the last sum and hands the amount back.
    const cleared = await json(await call('PATCH', `deals/${deal.id}`, { lineItems: [] }))
    expect(cleared).toMatchObject({ lineItems: [], amountCents: 3_000 })
    const retyped = await json(await call('PATCH', `deals/${deal.id}`, { amountCents: 1 }))
    expect(retyped.amountCents).toBe(1)
    // The grammar names the line.
    const bad = await call('POST', 'deals', {
      title: 'B',
      consentSiteId: 'host-1',
      lineItems: [{ name: '', quantity: 1, unitAmountCents: 1 }],
    })
    expect((await json(bad)).error.fields.lineItems).toMatch(/^Line 1 needs a name/)
  })
})

describe('an archived pipeline (AGL-2620)', () => {
  it('is never the default, takes no new deal, and still resolves the stage of a deal it holds', async () => {
    const stamp = { visibleTo: tokensFor('host-1'), hostId: 'host-1' }
    mockDocs.set(`${PIPELINES}/old`, {
      name: 'Sales 2025',
      stages: [...DEFAULT_DEAL_STAGES],
      isDefault: true,
      archivedAt: 1_700_000_000_000,
      ...stamp,
    })
    mockDocs.set(`${PIPELINES}/sales`, {
      name: 'Sales',
      stages: [...DEFAULT_DEAL_STAGES],
      isDefault: false,
      archivedAt: null,
      ...stamp,
    })
    const deal = await json(await call('POST', 'deals', { title: 'Beans', consentSiteId: 'host-1' }))
    expect(deal.pipelineId).toBe('sales')
    const refused = await call('POST', 'deals', { title: 'Beans', consentSiteId: 'host-1', pipelineId: 'old' })
    expect(refused.status).toBe(400)
    expect((await json(refused)).error.fields.pipelineId).toMatch(/archived/)

    expect(await json(await call('GET', 'pipelines/old'))).toMatchObject({
      archived: true,
      archivedAt: new Date(1_700_000_000_000).toISOString(),
    })
    expect(await json(await call('GET', 'pipelines/sales'))).toMatchObject({ archived: false, archivedAt: null })

    // A deal closed in the archived pipeline can still be moved: its stages resolve.
    mockDocs.set(`${DEALS}/d-old`, { title: 'Old', pipelineId: 'old', stageId: 'won', status: 'won', ...stamp })
    const reopened = await json(await call('PATCH', 'deals/d-old', { status: 'open' }))
    expect(reopened).toMatchObject({ stageId: 'prospecting', status: 'open' })
  })
})

// ── Custom fields on companies and deals (AGL-2661) ─────────────────────────

describe('custom fields on companies and deals (AGL-2661)', () => {
  const FIELDS = `${ORG}/contactFields`
  /** Three definitions sharing one key — one per object — so a body can only pass against its own. */
  const seedFields = () => {
    mockDocs.set(`${FIELDS}/f-contact`, {
      key: 'region',
      label: 'Region',
      type: 'text',
      order: 0,
      visibleTo: ['org'],
      hostId: 'host-1',
    })
    mockDocs.set(`${FIELDS}/f-company`, {
      key: 'region',
      label: 'Region',
      type: 'select',
      options: ['west', 'east'],
      order: 0,
      object: 'company',
      visibleTo: ['org'],
      hostId: 'host-1',
    })
    mockDocs.set(`${FIELDS}/f-deal`, {
      key: 'region',
      label: 'Region',
      type: 'number',
      order: 0,
      object: 'deal',
      visibleTo: ['org'],
      hostId: 'host-1',
    })
    mockDocs.set(`${FIELDS}/f-retired`, {
      key: 'old',
      label: 'Old',
      type: 'text',
      order: 1,
      object: 'company',
      retiredAt: 1,
      visibleTo: ['org'],
      hostId: 'host-1',
    })
  }

  it('stores a company map judged against the company definitions, and publishes it', async () => {
    seedFields()
    const created = await json(
      await call('POST', 'companies', {
        name: 'Acme',
        consentSiteId: 'host-1',
        custom: { region: 'west' },
      }),
    )
    expect(created.custom).toEqual({ region: 'west' })
    expect(mockDocs.get(`${COMPANIES}/${created.id}`)!.custom).toEqual({ region: 'west' })
    // A company without a map publishes `{}`, never `null`, and a read-only
    // `nextTaskAt` that is `null` until a task names it.
    const bare = await json(await call('POST', 'companies', { name: 'Bare', consentSiteId: 'host-1' }))
    expect(bare.custom).toEqual({})
    expect(bare.nextTaskAt).toBeNull()
    expect(mockDocs.get(`${COMPANIES}/${bare.id}`)).not.toHaveProperty('custom')
  })

  it('refuses a choice outside the list, an unknown key and a retired field, naming each', async () => {
    seedFields()
    // `north` is a fine TEXT value for the contact `region` — and refused
    // here, because the company `region` is a choice list.
    const refused = await call('POST', 'companies', {
      name: 'Acme',
      consentSiteId: 'host-1',
      custom: { region: 'north', tier: 'gold', old: 'x' },
    })
    expect(refused.status).toBe(400)
    expect((await json(refused)).error.fields).toEqual({
      'custom.region': 'Must be one of: west, east',
      'custom.tier': 'No such company field',
      'custom.old': 'Retired company field — restore it to write it',
    })
    const shape = await call('POST', 'companies', {
      name: 'Acme',
      consentSiteId: 'host-1',
      custom: ['west'],
    })
    expect((await json(shape)).error.fields.custom).toMatch(/object/)
  })

  it('merges a PATCH key by key and clears with null', async () => {
    seedFields()
    mockDocs.set(`${FIELDS}/f-company-2`, {
      key: 'seats',
      label: 'Seats',
      type: 'number',
      order: 2,
      object: 'company',
      visibleTo: ['org'],
      hostId: 'host-1',
    })
    const created = await json(
      await call('POST', 'companies', {
        name: 'Acme',
        consentSiteId: 'host-1',
        custom: { region: 'west', seats: 4 },
      }),
    )
    const patched = await json(
      await call('PATCH', `companies/${created.id}`, { custom: { region: null } }),
    )
    // `seats` survives a PATCH that did not mention it; `region` is an
    // explicit null, not a missing key.
    expect(patched.custom).toEqual({ region: null, seats: 4 })
    const stored = mockDocs.get(`${COMPANIES}/${created.id}`)!
    expect(stored.custom).toEqual({ region: null, seats: 4 })
    const again = await json(
      await call('PATCH', `companies/${created.id}`, { custom: { seats: '6' } }),
    )
    expect(again.custom).toEqual({ region: null, seats: 6 })
  })

  it('coerces a deal map by the DEAL definitions, and publishes it with nextTaskAt', async () => {
    seedFields()
    const created = await json(
      await call('POST', 'deals', {
        title: 'Roast',
        consentSiteId: 'host-1',
        custom: { region: '4' },
      }),
    )
    expect(created.custom).toEqual({ region: 4 })
    expect(created.nextTaskAt).toBeNull()
    expect(mockDocs.get(`${DEALS}/${created.id}`)!.custom).toEqual({ region: 4 })
    const refused = await call('PATCH', `deals/${created.id}`, { custom: { region: 'west' } })
    expect(refused.status).toBe(400)
    expect((await json(refused)).error.fields).toEqual({ 'custom.region': 'Must be a number' })
    const patched = await json(
      await call('PATCH', `deals/${created.id}`, { custom: { region: null } }),
    )
    expect(patched.custom).toEqual({ region: null })
  })
})

/*
 * Every CRM create names its site through `consentSiteId` in the body, never
 * in the site path, so the site router never sees it. `readCrmSite` admits
 * the site the way the router does (AGL-4235): the person's membership first,
 * then the site's own lock. A create that names no site has no site to admit.
 */
describe('the site a CRM create names is admitted as the site router admits one (AGL-4235)', () => {
  const MEMBER = 'u-member'
  const creates = [
    ['companies', COMPANIES, { name: 'Acme' }],
    ['deals', DEALS, { title: 'Beans' }],
    ['tasks', TASKS, { title: 'Call back', dueAt: '2026-09-10T15:00:00Z' }],
    ['activities', ACTIVITIES, { kind: 'note', body: 'Spoke', contactId: 'c-1' }],
    ['email-templates', TEMPLATES, { name: 'Follow-up', subject: 'Hi', body: 'Hello' }],
  ] as const
  const seat = (fields: Record<string, unknown> = {}) =>
    seedSites(['host-1'], { memberRoles: { [MEMBER]: 'editor' }, ...fields })

  it('answers a connected app whose person is not on the site No such site, and writes nothing', async () => {
    mockUid = MEMBER
    seat({ memberRoles: { 'someone-else': 'admin' } })
    for (const [resource, collection, body] of creates) {
      const response = await call('POST', resource, { ...body, consentSiteId: 'host-1' })
      expect(`${resource}: ${response.status}`).toBe(`${resource}: 404`)
      expect((await json(response)).error.message).toBe('No such site')
      expect(childPaths(collection)).toEqual([])
    }
  })

  it('lets a member’s app create on the site', async () => {
    mockUid = MEMBER
    seat()
    for (const [resource, collection, body] of creates) {
      const response = await call('POST', resource, { ...body, consentSiteId: 'host-1' })
      expect(`${resource}: ${response.status}`).toBe(`${resource}: 201`)
      expect(childPaths(collection)).toHaveLength(1)
    }
  })

  it('does not ask an API key about membership: it is the workspace’s own credential', async () => {
    seat({ memberRoles: {} })
    const response = await call('POST', 'companies', { name: 'Acme', consentSiteId: 'host-1' })
    expect(response.status).toBe(201)
  })

  it('keeps a site of another workspace answering exactly as before', async () => {
    mockUid = MEMBER
    const foreign = await call('POST', 'companies', { name: 'Acme', consentSiteId: 'somebody-else' })
    expect(foreign.status).toBe(400)
    expect((await json(foreign)).error.fields).toEqual({ consentSiteId: 'No such site in this organization' })
  })

  it('refuses a create on a site under a read-only or a full lock, with the lock status and the rate-limit headers', async () => {
    for (const uid of [MEMBER, null]) {
      for (const mode of ['read-only', undefined]) {
        mockUid = uid
        seat({
          suspendedAt: Date.now() - 1000,
          suspendedReasonCode: 'manual',
          ...(mode ? { suspendedMode: mode } : {}),
        })
        for (const [resource, collection, body] of creates) {
          const response = await call('POST', resource, { ...body, consentSiteId: 'host-1' })
          expect(`${uid} ${mode} ${resource}: ${response.status}`).toBe(`${uid} ${mode} ${resource}: 423`)
          expect(await json(response)).toMatchObject({ error: 'locked', scope: 'host' })
          expect(response.headers.get('X-RateLimit-Limit')).toBe('120')
          expect(response.headers.get('X-RateLimit-Remaining')).toBe('119')
          expect(childPaths(collection)).toEqual([])
        }
      }
    }
    // A read names no site, so a lock on one leaves the org-wide list alone.
    expect((await call('GET', 'companies')).status).toBe(200)
  })

  it('leaves a create that names no site untouched, whatever its sites hold', async () => {
    mockUid = MEMBER
    seat({ memberRoles: {}, suspendedAt: Date.now() - 1000, suspendedReasonCode: 'manual' })
    const response = await call('POST', 'companies', { name: 'Acme' })
    expect(response.status).toBe(201)
    expect(mockDocs.get(`${COMPANIES}/${(await json(response)).id}`)!.hostId).toBeNull()
  })
})
