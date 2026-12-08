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
 * AGL-3466 — `/api/admin/org-upgrade-proposal`: only staff ask a workspace
 * to upgrade, and a refused proposal is a 4xx that says why. What the
 * proposal writes, audits and mails is pinned against the library in
 * `libs/tenant/data/admin/src/lib/server/upgrade-proposal.spec.ts`.
 */

const mockVerifyIdToken = jest.fn()
const mockPropose = jest.fn()
const mockWithdraw = jest.fn()
const mockRevise = jest.fn()

jest.mock('@aglyn/tenant-data-admin', () => {
  class UpgradeProposalError extends Error {
    readonly status: number
    constructor(message: string, status = 400) {
      super(message)
      this.status = status
    }
  }
  return {
    __esModule: true,
    UpgradeProposalError,
    emailUnverifiedResponse: () => Response.json({ error: 'verify' }, { status: 403 }),
    isImpersonationSession: () => false,
    proposeOrgUpgrade: (...args: unknown[]) => mockPropose(...args),
    withdrawOrgUpgrade: (...args: unknown[]) => mockWithdraw(...args),
    reviseOrgUpgrade: (...args: unknown[]) => mockRevise(...args),
    firebaseAdmin: {
      app: () => ({
        auth: () => ({ verifyIdToken: (...args: unknown[]) => mockVerifyIdToken(...args) }),
      }),
    },
  }
})
jest.mock('@aglyn/aglyn/server', () => ({
  __esModule: true,
  pluginRequestFromWeb: async (request: Request) => ({
    method: request.method,
    query: {},
    body: await request.json().catch(() => ({})),
    headers: Object.fromEntries(request.headers.entries()),
  }),
}))

import { UpgradeProposalError } from '@aglyn/tenant-data-admin'
import { POST } from '../app/api/admin/org-upgrade-proposal/route'

const post = (body: Record<string, unknown>) =>
  POST(
    new Request('https://app.aglyn.com/api/admin/org-upgrade-proposal', {
      method: 'POST',
      headers: {
        authorization: 'Bearer tok',
        'content-type': 'application/json',
        origin: 'https://app.aglyn.com',
      },
      body: JSON.stringify({ orgId: 'org-1', ...body }),
    }),
  )

beforeEach(() => {
  jest.clearAllMocks()
  mockVerifyIdToken.mockResolvedValue({
    uid: 'staff-1',
    email: 'zed@aglyn.test',
    email_verified: true,
    staff: true,
  })
  mockPropose.mockResolvedValue({ proposal: { plan: 'starter' }, emailed: true })
  mockWithdraw.mockResolvedValue(true)
  mockRevise.mockResolvedValue({ proposal: { plan: 'pro', revisedAt: 2 }, emailed: false })
})

describe('asking a workspace to upgrade (AGL-3466)', () => {
  it('staff propose a plan, with the console origin for the email link', async () => {
    const response = await post({ action: 'propose', plan: 'starter', note: 'as agreed' })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, emailed: true })
    expect(mockPropose).toHaveBeenCalledWith({
      orgId: 'org-1',
      plan: 'starter',
      note: 'as agreed',
      actor: { uid: 'staff-1', email: 'zed@aglyn.test' },
      origin: 'https://app.aglyn.com',
    })
  })

  it('the bundle rides along, Aglyn AI credit blocks counted (AGL-4144)', async () => {
    await post({
      action: 'propose',
      plan: 'starter',
      addons: { siteCare: 1, aiAddon: 3 },
      interval: 'year',
    })
    expect(mockPropose).toHaveBeenCalledWith(
      expect.objectContaining({ addons: { siteCare: 1, aiAddon: 3 }, interval: 'year' }),
    )
  })

  it('a posted retired AI tier is handed to the proposal, which is what refuses it (AGL-4144)', async () => {
    // The route does not filter it out: dropping it here would store a
    // proposal the staff member believes names a tier. `proposeOrgUpgrade`
    // refuses it (its own spec pins that).
    await post({ action: 'propose', plan: 'starter', addons: { aiAddon: 1 }, aiTier: 'plus' })
    expect(mockPropose).toHaveBeenCalledWith(expect.objectContaining({ aiTier: 'plus' }))
  })

  it('staff withdraw it', async () => {
    const response = await post({ action: 'withdraw' })
    expect(await response.json()).toEqual({ ok: true, withdrawn: true })
  })

  it('staff change a standing proposal in place, and no email is sent (AGL-4278)', async () => {
    const response = await post({
      action: 'revise',
      plan: 'pro',
      interval: 'year',
      addons: { siteCare: 1 },
      note: 'as agreed',
      buildFee: { amountCents: 50000, label: 'Online store build' },
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      proposal: { plan: 'pro', revisedAt: 2 },
      emailed: false,
    })
    // No origin: there is no link to build, because nothing is mailed.
    expect(mockRevise).toHaveBeenCalledWith({
      orgId: 'org-1',
      plan: 'pro',
      interval: 'year',
      addons: { siteCare: 1 },
      note: 'as agreed',
      buildFee: { amountCents: 50000, label: 'Online store build' },
      actor: { uid: 'staff-1', email: 'zed@aglyn.test' },
    })
    expect(mockPropose).not.toHaveBeenCalled()
  })

  it('a change emails the current owner only when staff ask, and then carries the origin', async () => {
    mockRevise.mockResolvedValue({ proposal: { plan: 'pro', revisedAt: 2 }, emailed: true })
    const response = await post({ action: 'revise', plan: 'pro', notify: true })
    expect(await response.json()).toMatchObject({ ok: true, emailed: true })
    expect(mockRevise).toHaveBeenCalledWith(
      expect.objectContaining({ notify: true, origin: 'https://app.aglyn.com' }),
    )
    // Anything but `true` is not a request to email.
    await post({ action: 'revise', plan: 'pro', notify: 'yes' })
    expect(mockRevise.mock.calls[1][0]).not.toHaveProperty('notify')
    expect(mockRevise.mock.calls[1][0]).not.toHaveProperty('origin')
  })

  it('a change refused because the workspace now pays answers 409 with the reason', async () => {
    mockRevise.mockRejectedValue(
      new UpgradeProposalError('This workspace has a live subscription, so its proposal can no longer be changed.', 409),
    )
    const response = await post({ action: 'revise', plan: 'pro' })
    expect(response.status).toBe(409)
    expect((await response.json()).error).toContain('live subscription')
  })

  it('a change is staff only, like the proposal it changes', async () => {
    mockVerifyIdToken.mockResolvedValue({ uid: 'owner', email_verified: true })
    expect((await post({ action: 'revise', plan: 'pro' })).status).toBe(403)
    expect(mockRevise).not.toHaveBeenCalled()
  })

  it('nobody else can, owner included', async () => {
    mockVerifyIdToken.mockResolvedValue({ uid: 'owner', email_verified: true })
    expect((await post({ action: 'propose', plan: 'starter' })).status).toBe(403)
    expect((await post({ action: 'withdraw' })).status).toBe(403)
    expect(mockPropose).not.toHaveBeenCalled()
    expect(mockWithdraw).not.toHaveBeenCalled()
  })

  it('a refused proposal answers with its own status and reason', async () => {
    mockPropose.mockRejectedValue(
      new UpgradeProposalError('This workspace already has a live subscription', 409),
    )
    const response = await post({ action: 'propose', plan: 'starter' })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({
      error: 'This workspace already has a live subscription',
    })
  })

  it('refuses an unknown action and a missing org', async () => {
    expect((await post({ action: 'grant' })).status).toBe(400)
    expect((await post({ action: 'propose', orgId: '' })).status).toBe(400)
  })
})
