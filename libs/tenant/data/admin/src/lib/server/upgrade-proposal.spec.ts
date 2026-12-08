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
 * AGL-3466 — staff ask a workspace to upgrade as a separate step, and a live
 * subscription settles the ask and ends the sales-trial comp.
 */

export {}

type Doc = Record<string, unknown>

let store = new Map<string, Doc>()
const DELETE = '__delete__'

function mockMerge(existing: Doc | undefined, data: Doc, merge: boolean): Doc {
  const base: Doc = merge ? { ...(existing ?? {}) } : {}
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) {
      throw new Error(`Cannot use "undefined" as a Firestore value (${key})`)
    }
    if (value === DELETE) {
      delete base[key]
    } else if (
      merge &&
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      base[key] &&
      typeof base[key] === 'object'
    ) {
      base[key] = mockMerge(base[key] as Doc, value as Doc, true)
    } else {
      base[key] = value
    }
  }
  return base
}

const mockSnapshot = (path: string) => ({
  id: path.split('/').pop() as string,
  exists: store.has(path),
  data: () => store.get(path),
  get: (field: string) => (store.get(path) ?? {})[field],
})

let mockAutoId = 0
function mockMakeDoc(path: string): any {
  return {
    path,
    collection: (name: string) => mockMakeCollection(`${path}/${name}`),
    get: async () => mockSnapshot(path),
  }
}
function mockMakeCollection(prefix: string): any {
  return {
    doc: (id?: string) => mockMakeDoc(`${prefix}/${id ?? `auto-${(mockAutoId += 1)}`}`),
  }
}
function mockFirestore(): any {
  return {
    collection: (name: string) => mockMakeCollection(name),
    runTransaction: async <T,>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const writes: Array<() => void> = []
      const tx = {
        get: async (ref: { path: string }) => mockSnapshot(ref.path),
        set: (ref: { path: string }, data: Doc, options?: { merge?: boolean }) => {
          writes.push(() =>
            store.set(ref.path, mockMerge(store.get(ref.path), data, Boolean(options?.merge))),
          )
        },
        // `update` writes each named field whole, unlike a merged `set`.
        update: (ref: { path: string }, data: Doc) => {
          writes.push(() => store.set(ref.path, { ...(store.get(ref.path) ?? {}), ...data }))
        },
      }
      const result = await fn(tx)
      for (const write of writes) write()
      return result
    },
  }
}

const mockActivity: Array<{ actor: unknown; action: string }> = []
const mockSent: Array<Record<string, unknown>> = []

jest.mock('./firebase-admin', () => ({
  __esModule: true,
  default: { app: () => ({ firestore: () => mockFirestore() }) },
}))
jest.mock('firebase-admin/firestore', () => ({
  __esModule: true,
  FieldValue: { serverTimestamp: () => '__now__', delete: () => '__delete__' },
}))
jest.mock('./organizations', () => ({
  __esModule: true,
  logOrgActivity: async (_orgId: string, actor: unknown, action: string) => {
    mockActivity.push({ actor, action })
  },
}))
jest.mock('./email-metering', () => ({
  __esModule: true,
  meterOrgEmail: async () => undefined,
}))
jest.mock('./render-system-email', () => ({
  __esModule: true,
  systemEmailBrand: (org: Record<string, unknown> | null) => ({
    merge: { 'brand.productName': 'Aglyn' },
    options: {},
    orgName: typeof org?.['name'] === 'string' ? org['name'] : undefined,
  }),
  renderSystemEmailContent: async (
    key: string,
    merge: Record<string, string>,
    _brand: unknown,
    fallback: { subject: string; text: string },
  ) => ({ ...fallback, key, merge }),
}))
jest.mock('@aglyn/shared-util-email', () => ({
  __esModule: true,
  isEmailConfigured: () => true,
  sendEmail: async (message: Record<string, unknown>) => {
    mockSent.push(message)
    return { sent: true }
  },
}))

const {
  buildUpgradeProposal,
  proposeOrgUpgrade,
  reviseOrgUpgrade,
  settleSubscriptionStart,
  UpgradeProposalError,
  withdrawOrgUpgrade,
} = require('./upgrade-proposal') as typeof import('./upgrade-proposal')

const ORG = 'org-1'
const audits = () =>
  [...store.entries()].filter(([path]) => path.startsWith('adminAudit/')).map(([, row]) => row)
const org = () => store.get(`orgs/${ORG}`) as Doc

/** A workspace staff comped to Starter for a sales trial, owned by the client. */
function seedTrial(extra: Doc = {}): void {
  store.set(`orgs/${ORG}`, {
    name: 'Acme',
    slug: 'acme',
    ownerUid: 'client',
    entitlements: {
      planComp: { plan: 'starter', reason: 'trial', note: null, grantedBy: 'staff' },
    },
    ...extra,
  })
  store.set(`orgs/${ORG}/members/client`, { role: 'owner', email: 'client@acme.test' })
}

beforeEach(() => {
  store = new Map()
  mockActivity.length = 0
  mockSent.length = 0
})

describe('proposing an upgrade (AGL-3466)', () => {
  const propose = (plan: unknown = 'starter', note?: string) =>
    proposeOrgUpgrade({
      orgId: ORG,
      plan,
      note,
      actor: { uid: 'staff', email: 'zed@aglyn.test' },
      origin: 'https://app.aglyn.test',
    })

  it('records the proposal, audits it, and emails the owner the Billing link', async () => {
    seedTrial()
    const result = await propose('starter', '  as discussed  ')
    expect(result.emailed).toBe(true)
    expect(org()['upgradeProposal']).toMatchObject({
      plan: 'starter',
      proposedBy: 'staff',
      note: 'as discussed',
    })
    expect(audits()).toEqual([
      expect.objectContaining({
        actorUid: 'staff',
        action: 'org.upgradeProposal.propose',
        target: `orgs/${ORG}`,
      }),
    ])
    expect(mockSent).toHaveLength(1)
    expect(mockSent[0]).toMatchObject({
      to: 'client@acme.test',
      context: 'org-upgrade-proposal',
    })
    expect(String(mockSent[0]['text'])).toContain(
      'https://app.aglyn.test/acme/billing?plan=starter',
    )
  })

  it('records the bundle proposed with the plan and sends Billing with all of it chosen (AGL-3956)', async () => {
    seedTrial()
    const result = await proposeOrgUpgrade({
      orgId: ORG,
      plan: 'starter',
      addons: 'siteCare,ai,jetpack',
      interval: 'year',
      coupon: 'BOOTH25',
      actor: { uid: 'staff', email: 'zed@aglyn.test' },
      origin: 'https://app.aglyn.test',
    })
    expect(result.proposal).toMatchObject({
      plan: 'starter',
      addons: { siteCare: 1, aiAddon: 1 },
      interval: 'year',
      coupon: 'BOOTH25',
    })
    expect(org()['upgradeProposal']).toMatchObject({ addons: { siteCare: 1, aiAddon: 1 } })
    expect(String(mockSent[0]['text'])).toContain(
      'https://app.aglyn.test/acme/billing?plan=starter&interval=year&addons=ai,siteCare&coupon=BOOTH25',
    )
    expect(mockActivity.map((row) => row.action)).toEqual([
      'Proposed the Starter plan (Starter with Aglyn AI credit block and Site Care, billed yearly, code BOOTH25)',
    ])
  })

  it('keeps the credit blocks staff picked, and sends Billing with them chosen (AGL-4144)', async () => {
    seedTrial()
    const result = await proposeOrgUpgrade({
      orgId: ORG,
      plan: 'starter',
      addons: { siteCare: 1, aiAddon: 3 },
      interval: 'year',
      actor: { uid: 'staff', email: 'zed@aglyn.test' },
      origin: 'https://app.aglyn.test',
    })
    expect(result.proposal).toMatchObject({ addons: { siteCare: 1, aiAddon: 3 } })
    expect(result.proposal).not.toHaveProperty('aiTier')
    expect(org()['upgradeProposal']).toMatchObject({ addons: { siteCare: 1, aiAddon: 3 } })
    expect(String(mockSent[0]['text'])).toContain(
      'https://app.aglyn.test/acme/billing?plan=starter&interval=year&addons=ai:3,siteCare',
    )
    expect(mockActivity.map((row) => row.action)).toEqual([
      'Proposed the Starter plan (Starter with 3 × Aglyn AI credit block and Site Care, billed yearly)',
    ])
  })

  it('refuses a retired Aglyn AI tier, writing nothing (AGL-4144)', async () => {
    const actor = { uid: 'staff' }
    expect(() =>
      buildUpgradeProposal({ plan: 'pro', addons: { aiAddon: 1 }, aiTier: 'ultra', actor }),
    ).toThrow(UpgradeProposalError)
    seedTrial()
    await expect(
      proposeOrgUpgrade({
        orgId: ORG,
        plan: 'starter',
        addons: { aiAddon: 1 },
        aiTier: 'max',
        actor: { uid: 'staff', email: 'zed@aglyn.test' },
        origin: 'https://app.aglyn.test',
      }),
    ).rejects.toBeInstanceOf(UpgradeProposalError)
    expect(org()['upgradeProposal']).toBeUndefined()
    expect(audits()).toHaveLength(0)
    expect(mockSent).toHaveLength(0)
    // An `ai:<tier>` entry is no number of blocks: left off, never stored.
    expect(
      buildUpgradeProposal({ plan: 'pro', addons: 'siteCare,ai:ultra', actor }),
    ).toMatchObject({ addons: { siteCare: 1 } })
  })

  it('refuses a plan the workspace cannot buy itself, writing nothing', async () => {
    seedTrial()
    for (const plan of ['free', 'enterprise', 'platinum']) {
      await expect(propose(plan)).rejects.toBeInstanceOf(UpgradeProposalError)
    }
    expect(org()['upgradeProposal']).toBeUndefined()
    expect(audits()).toHaveLength(0)
  })

  it('refuses a proposal the live subscription already answers', async () => {
    // Since AGL-4160 a subscriber can be proposed a CHANGE; the plan and
    // cadence it is already on is still nothing to propose.
    seedTrial({ plan: 'starter' })
    store.set(`orgs/${ORG}/billing/stripe`, {
      subscription: { status: 'active', interval: 'month' },
    })
    await expect(propose()).rejects.toMatchObject({ status: 409 })
    await expect(
      proposeOrgUpgrade({
        orgId: ORG,
        plan: 'starter',
        interval: 'month',
        actor: { uid: 'staff' },
        origin: 'https://app.aglyn.test',
      }),
    ).rejects.toThrow('already subscribes to Starter, billed monthly')
    expect(mockSent).toHaveLength(0)
    expect(audits()).toHaveLength(0)
  })

  it('withdraws a standing proposal, audited, and says when there was none', async () => {
    seedTrial({ upgradeProposal: { plan: 'pro', proposedBy: 'staff', proposedAt: 1 } })
    expect(await withdrawOrgUpgrade({ orgId: ORG, actor: { uid: 'staff' } })).toBe(true)
    expect(org()['upgradeProposal']).toBeUndefined()
    expect(audits()[0]).toMatchObject({ action: 'org.upgradeProposal.withdraw' })
    expect(await withdrawOrgUpgrade({ orgId: ORG, actor: { uid: 'staff' } })).toBe(false)
    expect(audits()).toHaveLength(1)
  })
})

describe('a plan change proposed to a workspace that already subscribes (AGL-4160)', () => {
  const proposeChange = (extra: Record<string, unknown> = {}) =>
    proposeOrgUpgrade({
      orgId: ORG,
      plan: 'pro',
      interval: 'year',
      coupon: 'PRO40',
      actor: { uid: 'staff' },
      origin: 'https://app.aglyn.test',
      ...extra,
    })

  beforeEach(() => {
    seedTrial({ plan: 'starter', entitlements: undefined })
    store.set(`orgs/${ORG}/billing/stripe`, {
      subscription: { status: 'active', interval: 'month' },
    })
  })

  it('is recorded as one for a subscriber, and the email says to switch', async () => {
    const result = await proposeChange()
    expect(result.proposal).toMatchObject({
      plan: 'pro',
      interval: 'year',
      coupon: 'PRO40',
      forSubscriber: true,
    })
    expect(org()['upgradeProposal']).toMatchObject({ forSubscriber: true })
    expect(String(mockSent[0]['text'])).toContain('switch to it from Billing')
    expect(String(mockSent[0]['text'])).toContain(
      'https://app.aglyn.test/acme/billing?plan=pro&interval=year&coupon=PRO40',
    )
  })

  it('takes a change of cadence on the same plan', async () => {
    const result = await proposeChange({ plan: 'starter', interval: 'year', coupon: undefined })
    expect(result.proposal).toMatchObject({ plan: 'starter', interval: 'year', forSubscriber: true })
  })

  it('stands while the subscription is on another plan, and closes once it reaches it', async () => {
    await proposeChange()
    // A renewal, or any event, on the plan the subscriber already had.
    expect(
      await settleSubscriptionStart(ORG, { status: 'active', plan: 'starter', interval: 'month' }),
    ).toEqual({ proposalCleared: false, trialCompRemoved: false })
    expect(org()['upgradeProposal']).toMatchObject({ plan: 'pro' })
    // On Pro, but monthly: the proposed cadence is yearly.
    await settleSubscriptionStart(ORG, { status: 'active', plan: 'pro', interval: 'month' })
    expect(org()['upgradeProposal']).toMatchObject({ plan: 'pro' })
    // Pro, yearly: answered.
    mockActivity.length = 0
    expect(
      await settleSubscriptionStart(ORG, { status: 'active', plan: 'pro', interval: 'year' }),
    ).toEqual({ proposalCleared: true, trialCompRemoved: false })
    expect(org()['upgradeProposal']).toBeUndefined()
    expect(mockActivity.map((row) => row.action)).toEqual([
      'The Pro plan proposal closed — the subscription moved to it',
    ])
  })
})

describe('a live subscription settles the proposal and the trial comp (AGL-3466)', () => {
  it('clears both, with an audit row and activity naming why', async () => {
    seedTrial({ upgradeProposal: { plan: 'starter', proposedBy: 'staff', proposedAt: 1 } })
    const outcome = await settleSubscriptionStart(ORG, {
      status: 'active',
      subscriptionId: 'sub_1',
    })
    expect(outcome).toEqual({ proposalCleared: true, trialCompRemoved: true })
    expect(org()['upgradeProposal']).toBeUndefined()
    // The comp was the only override, so the map goes with it.
    expect(org()['entitlements']).toBeUndefined()
    expect(audits()).toEqual([
      expect.objectContaining({
        actorUid: 'system',
        action: 'org.subscriptionStarted.settle',
        reason: expect.objectContaining({ code: 'subscription_live' }),
      }),
    ])
    expect(mockActivity.map((row) => row.action)).toEqual([
      'The Starter plan proposal closed — the subscription is live',
      'The Starter sales-trial comp ended — the subscription is live',
    ])
    expect(mockActivity.every((row) => (row.actor as { uid: unknown }).uid === null)).toBe(true)
  })

  it('keeps the other overrides when it removes the trial comp', async () => {
    seedTrial()
    store.set(`orgs/${ORG}`, {
      ...org(),
      entitlements: { ...(org()['entitlements'] as Doc), hostLimit: 9 },
    })
    await settleSubscriptionStart(ORG, { status: 'active' })
    expect(org()['entitlements']).toEqual({ hostLimit: 9 })
  })

  it('leaves a comp granted for any other reason alone', async () => {
    seedTrial({
      upgradeProposal: { plan: 'pro', proposedBy: 'staff', proposedAt: 1 },
      entitlements: { planComp: { plan: 'pro', reason: 'partner' } },
    })
    const outcome = await settleSubscriptionStart(ORG, { status: 'active' })
    expect(outcome).toEqual({ proposalCleared: true, trialCompRemoved: false })
    expect(org()['entitlements']).toEqual({ planComp: { plan: 'pro', reason: 'partner' } })
  })

  it('is idempotent: a redelivery writes nothing', async () => {
    seedTrial({ upgradeProposal: { plan: 'starter', proposedBy: 'staff', proposedAt: 1 } })
    await settleSubscriptionStart(ORG, { status: 'active' })
    const after = new Map(store)
    const again = await settleSubscriptionStart(ORG, { status: 'active' })
    expect(again).toEqual({ proposalCleared: false, trialCompRemoved: false })
    expect(store).toEqual(after)
  })

  it('does nothing for an org that is gone', async () => {
    expect(await settleSubscriptionStart('missing', { status: 'active' })).toEqual({
      proposalCleared: false,
      trialCompRemoved: false,
    })
  })
})

describe('a website build fee on the proposal (AGL-4244)', () => {
  const proposeWithFee = (buildFee: unknown) =>
    proposeOrgUpgrade({
      orgId: ORG,
      plan: 'starter',
      addons: 'siteCare',
      interval: 'month',
      buildFee,
      actor: { uid: 'staff', email: 'zed@aglyn.test' },
      origin: 'https://app.aglyn.test',
    })

  it('is stored with the proposal, named in its activity line, and given its own line in the email', async () => {
    seedTrial()
    const result = await proposeWithFee({ amountCents: 35000, label: 'E-commerce website build' })
    expect(result.proposal.buildFee).toEqual({ amountCents: 35000, label: 'E-commerce website build' })
    expect(org()['upgradeProposal']).toMatchObject({
      buildFee: { amountCents: 35000, label: 'E-commerce website build' },
    })
    expect(audits()[0]).toMatchObject({
      after: { upgradeProposal: { buildFee: { amountCents: 35000 } } },
    })
    expect(mockActivity.map((row) => JSON.stringify(row)).join(' ')).toContain(
      'with E-commerce website build, $350 one time',
    )
    const text = String(mockSent[0]['text'])
    expect(text).toContain('E-commerce website build, $350 one time, charged with your first payment.')
    expect(text).toContain('Sales tax is added from your billing address')
  })

  it('refuses a fee outside $1 to $50,000, writing nothing', async () => {
    seedTrial()
    for (const amountCents of [50, 5_000_001, 350.25]) {
      await expect(proposeWithFee({ amountCents })).rejects.toBeInstanceOf(UpgradeProposalError)
    }
    expect(org()['upgradeProposal']).toBeUndefined()
    expect(audits()).toHaveLength(0)
    expect(mockSent).toHaveLength(0)
  })

  it('refuses a fee for a workspace that already pays: bill the build with Charge for work', async () => {
    seedTrial({ plan: 'starter', entitlements: undefined })
    store.set(`orgs/${ORG}/billing/stripe`, { subscription: { status: 'active', interval: 'month' } })
    await expect(
      proposeOrgUpgrade({
        orgId: ORG,
        plan: 'pro',
        interval: 'year',
        buildFee: { amountCents: 35000 },
        actor: { uid: 'staff' },
        origin: 'https://app.aglyn.test',
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: 'This workspace already pays; bill the build with Charge for work.',
    })
    expect(org()['upgradeProposal']).toBeUndefined()
    expect(audits()).toHaveLength(0)
    expect(mockSent).toHaveLength(0)
  })

  it('goes with the proposal when it is withdrawn', async () => {
    seedTrial({
      upgradeProposal: {
        plan: 'starter',
        proposedBy: 'staff',
        proposedAt: 1,
        buildFee: { amountCents: 35000, label: 'Website build' },
      },
    })
    expect(await withdrawOrgUpgrade({ orgId: ORG, actor: { uid: 'staff' } })).toBe(true)
    expect(org()['upgradeProposal']).toBeUndefined()
    expect(audits()[0]).toMatchObject({
      before: { upgradeProposal: { buildFee: { amountCents: 35000 } } },
      after: { upgradeProposal: null },
    })
  })

  it('is checked by the builder the hand-off uses, before anything is read', () => {
    expect(
      buildUpgradeProposal({ plan: 'starter', buildFee: { amountCents: 10000 }, actor: { uid: 'staff' }, now: 5 }),
    ).toMatchObject({ buildFee: { amountCents: 10000, label: 'Website build' } })
    expect(() =>
      buildUpgradeProposal({ plan: 'starter', buildFee: { amountCents: 1 }, actor: { uid: 'staff' } }),
    ).toThrow('between $1 and $50,000')
  })
})

describe('changing a standing proposal in place, with no email (AGL-4278)', () => {
  const STANDING = {
    plan: 'pro',
    interval: 'year',
    note: 'No need to pay yet.',
    coupon: 'BOOTH25',
    buildFee: { amountCents: 50000, label: 'Online store build', invoiceId: 'in_1' },
    proposedBy: 'staff',
    proposedAt: 1_700_000_000_000,
  }
  const revise = (extra: Record<string, unknown> = {}) =>
    reviseOrgUpgrade({
      orgId: ORG,
      plan: 'pro',
      interval: 'year',
      addons: { siteCare: 1 },
      note: 'No need to pay yet.',
      buildFee: { amountCents: 50000, label: 'Online store build' },
      actor: { uid: 'staff-2', email: 'zed@aglyn.test' },
      now: 1_700_000_100_000,
      ...extra,
    })

  it('replaces the proposal, audits it, and emails nobody', async () => {
    seedTrial({ upgradeProposal: STANDING })
    const { proposal, emailed } = await revise()
    expect(emailed).toBe(false)
    expect(mockSent).toHaveLength(0)
    expect(proposal).toEqual({
      plan: 'pro',
      interval: 'year',
      addons: { siteCare: 1 },
      note: 'No need to pay yet.',
      // The fee was left as it was, so the invoice that carried it stays on it.
      buildFee: { amountCents: 50000, label: 'Online store build', invoiceId: 'in_1' },
      // Who proposed it and when are kept; the change is stamped beside them.
      proposedBy: 'staff',
      proposedAt: 1_700_000_000_000,
      revisedAt: 1_700_000_100_000,
      revisedBy: 'staff-2',
    })
    // Stored whole: the coupon the change left out is gone, not merged back.
    expect(org()['upgradeProposal']).toEqual(proposal)
    expect(audits()).toHaveLength(1)
    expect(audits()[0]).toMatchObject({
      action: 'org.upgradeProposal.revise',
      actorUid: 'staff-2',
      before: { upgradeProposal: STANDING },
      after: { upgradeProposal: proposal },
    })
    expect(mockActivity.map((row) => row.action)).toEqual([
      'Changed the proposal to the Pro plan (Pro with Site Care, billed yearly), ' +
        'with Online store build, $500 one time',
    ])
  })

  it('drops the note, the add-ons and the fee when the change leaves them out', async () => {
    seedTrial({ upgradeProposal: { ...STANDING, addons: { siteCare: 1 } } })
    const { proposal } = await revise({ addons: {}, note: '', buildFee: null })
    expect(proposal.note).toBeUndefined()
    expect(proposal.addons).toBeUndefined()
    expect(proposal.buildFee).toBeUndefined()
    expect(org()['upgradeProposal']).toEqual(proposal)
  })

  it('a fee that changed starts clean, with no invoice carried over', async () => {
    seedTrial({ upgradeProposal: STANDING })
    const { proposal } = await revise({ buildFee: { amountCents: 25000, label: 'Online store build' } })
    expect(proposal.buildFee).toEqual({ amountCents: 25000, label: 'Online store build' })
  })

  it('works the same after the invited owner has taken the workspace over, before they pay', async () => {
    // Accepting moves `ownerUid` to the client and leaves the proposal alone.
    seedTrial({ ownerUid: 'client', upgradeProposal: STANDING, billingStatus: 'none' })
    const { proposal, emailed } = await revise()
    expect(emailed).toBe(false)
    expect(mockSent).toHaveLength(0)
    expect(org()['upgradeProposal']).toEqual(proposal)
    expect(proposal.addons).toEqual({ siteCare: 1 })
  })

  it('emails the current owner only when staff ask for it', async () => {
    seedTrial({ upgradeProposal: STANDING })
    const { emailed } = await revise({ notify: true, origin: 'https://app.aglyn.test' })
    expect(emailed).toBe(true)
    expect(mockSent).toHaveLength(1)
    expect(mockSent[0]['to']).toBe('client@acme.test')
    expect(String(mockSent[0]['text'])).toContain(
      'https://app.aglyn.test/acme/billing?plan=pro&interval=year&addons=siteCare',
    )
  })

  it('refuses once a subscription is live, with a plain reason, writing nothing', async () => {
    seedTrial({ upgradeProposal: { ...STANDING, forSubscriber: true }, plan: 'starter' })
    store.set(`orgs/${ORG}/billing/stripe`, { subscription: { status: 'active', interval: 'month' } })
    const before = org()['upgradeProposal']
    await expect(revise({ notify: true, origin: 'https://app.aglyn.test' })).rejects.toThrow(
      'has a live subscription, so its proposal can no longer be changed',
    )
    await expect(revise()).rejects.toMatchObject({ status: 409 })
    expect(org()['upgradeProposal']).toEqual(before)
    expect(audits()).toHaveLength(0)
    expect(mockSent).toHaveLength(0)
  })

  it('refuses when no proposal stands, writing nothing', async () => {
    seedTrial()
    await expect(revise()).rejects.toThrow('no proposal to change')
    expect(org()['upgradeProposal']).toBeUndefined()
    expect(audits()).toHaveLength(0)
    expect(mockSent).toHaveLength(0)
  })

  it('refuses what a new proposal is refused for', async () => {
    seedTrial({ upgradeProposal: STANDING })
    await expect(revise({ plan: 'enterprise' })).rejects.toBeInstanceOf(UpgradeProposalError)
    await expect(revise({ buildFee: { amountCents: 50, label: '' } })).rejects.toThrow(
      'between $1 and $50,000',
    )
    expect(org()['upgradeProposal']).toEqual(STANDING)
  })
})
