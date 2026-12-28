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

import { parseOnboardingPlanIntent } from './onboarding-deep-link'
import {
  billingPlanIntent,
  isUpgradeProposalPlan,
  normalizeUpgradeProposalNote,
  readUpgradeProposal,
  standingUpgradeProposal,
  UPGRADE_PROPOSAL_NOTE_MAX,
  UPGRADE_PROPOSAL_PLANS,
  normalizeUpgradeProposalBundle,
  upgradeProposalDestination,
  upgradeProposalHeadline,
  upgradeProposalIntent,
  upgradeProposalIsPriced,
  upgradeProposalSummary,
} from './upgrade-proposal'

const proposal = { plan: 'starter', proposedBy: 'staff-1', proposedAt: 1_700_000_000_000 }

describe('upgrade proposals (AGL-3466)', () => {
  it('proposes only plans a customer can buy themselves', () => {
    expect(UPGRADE_PROPOSAL_PLANS).not.toContain('free')
    expect(UPGRADE_PROPOSAL_PLANS).not.toContain('enterprise')
    expect(UPGRADE_PROPOSAL_PLANS).toContain('starter')
    expect(isUpgradeProposalPlan('pro')).toBe(true)
    // The plans pricing v4 retired (AGL-4126) are not bought any more, so
    // staff cannot propose them either.
    expect(UPGRADE_PROPOSAL_PLANS).toEqual(['starter', 'pro'])
    for (const retired of ['business', 'scale', 'advanced', 'agency']) {
      expect(isUpgradeProposalPlan(retired)).toBe(false)
    }
    expect(isUpgradeProposalPlan('free')).toBe(false)
    expect(isUpgradeProposalPlan('enterprise')).toBe(false)
    expect(isUpgradeProposalPlan('platinum')).toBe(false)
  })

  it('stores a note trimmed and bounded, and none when blank', () => {
    expect(normalizeUpgradeProposalNote('  as discussed  ')).toBe('as discussed')
    expect(normalizeUpgradeProposalNote('   ')).toBeUndefined()
    expect(normalizeUpgradeProposalNote(42)).toBeUndefined()
    expect(
      normalizeUpgradeProposalNote('x'.repeat(UPGRADE_PROPOSAL_NOTE_MAX + 10)),
    ).toHaveLength(UPGRADE_PROPOSAL_NOTE_MAX)
  })

  it('reads a stored proposal, and none for an unsellable plan', () => {
    expect(readUpgradeProposal({ upgradeProposal: proposal as never })).toEqual(proposal)
    expect(
      readUpgradeProposal({ upgradeProposal: { ...proposal, plan: 'enterprise' } as never }),
    ).toBeNull()
    expect(readUpgradeProposal({})).toBeNull()
    expect(readUpgradeProposal(null)).toBeNull()
  })

  it('stands while no subscription is live, comped or not', () => {
    const comped = {
      upgradeProposal: proposal as never,
      entitlements: { planComp: { plan: 'starter', reason: 'trial' } } as never,
    }
    expect(standingUpgradeProposal(comped)?.plan).toBe('starter')
    expect(
      standingUpgradeProposal({ ...comped, billingStatus: 'canceled' })?.plan,
    ).toBe('starter')
  })

  it('stops standing the moment a subscription is live', () => {
    for (const status of ['active', 'trialing', 'past_due']) {
      expect(
        standingUpgradeProposal({ upgradeProposal: proposal as never, billingStatus: status }),
      ).toBeNull()
    }
  })

  it('keeps a change proposed to a subscriber standing until the subscription is on it (AGL-4160)', () => {
    const change = { plan: 'pro', interval: 'year', proposedBy: 'staff-1', proposedAt: 1, forSubscriber: true }
    const live = (plan: string, interval: string) =>
      standingUpgradeProposal({
        upgradeProposal: change as never,
        billingStatus: 'active',
        plan: plan as never,
        subscription: { status: 'active', interval } as never,
      })
    expect(live('starter', 'month')?.plan).toBe('pro')
    // The plan, but not yet the proposed cadence.
    expect(live('pro', 'month')?.plan).toBe('pro')
    expect(live('pro', 'year')).toBeNull()
    // And the flag survives the read.
    expect(readUpgradeProposal({ upgradeProposal: change as never })?.forSubscriber).toBe(true)
  })

  it('sends the button to Billing with the plan preselected and no interval claimed', () => {
    expect(upgradeProposalDestination('acme', proposal as never)).toBe(
      '/acme/billing?plan=starter',
    )
  })

  it('knows when the bundle on screen is the proposal (AGL-4343)', () => {
    const offer = { ...proposal, addons: { siteCare: 1 }, interval: 'year' } as never
    expect(upgradeProposalIsPriced(upgradeProposalIntent(offer), offer)).toBe(true)
    expect(upgradeProposalIsPriced(upgradeProposalIntent(proposal as never), offer)).toBe(false)
    expect(upgradeProposalIsPriced(null, offer)).toBe(false)
    expect(upgradeProposalIsPriced(upgradeProposalIntent(offer), null)).toBe(false)
  })

  it('names the workspace and the plan in the headline', () => {
    expect(
      upgradeProposalHeadline(proposal as never, { orgName: 'Acme', productName: 'Aglyn' }),
    ).toBe("Acme's Aglyn team proposed the Starter plan")
    expect(
      upgradeProposalHeadline(proposal as never, { orgName: ' ', productName: 'Aglyn' }),
    ).toBe('Your Aglyn team proposed the Starter plan')
  })

  describe('the bundle proposed with the plan (AGL-3956)', () => {
    const bundled = {
      ...proposal,
      addons: { siteCare: 1, hosts: 2 },
      interval: 'year',
      coupon: 'BOOTH25',
    }

    it('reads the add-ons, cadence and coupon back, fitted to the plan', () => {
      expect(readUpgradeProposal({ upgradeProposal: bundled } as never)).toEqual(bundled)
      expect(
        readUpgradeProposal({
          upgradeProposal: { ...proposal, addons: { siteCare: 1, unknown: 3 }, interval: 'decade', coupon: 'no way' },
        } as never),
      ).toEqual({ ...proposal, addons: { siteCare: 1 } })
    })

    it('stores only what the plan sells', () => {
      expect(normalizeUpgradeProposalBundle('starter', { addons: 'siteCare,ai', interval: 'month' })).toEqual({
        addons: { siteCare: 1, aiAddon: 1 },
        interval: 'month',
      })
      expect(normalizeUpgradeProposalBundle('starter', {})).toEqual({})
    })

    it('sends the button to Billing with the whole bundle preselected, the same link the QR carries', () => {
      expect(upgradeProposalDestination('acme', bundled as never)).toBe(
        '/acme/billing?plan=starter&interval=year&addons=extraHost:2,siteCare&coupon=BOOTH25',
      )
    })

    it('prices on Billing without its link, the code included (AGL-4154)', () => {
      expect(billingPlanIntent(null, bundled as never)).toMatchObject({
        plan: 'starter',
        interval: 'year',
        intervalStated: true,
        addons: { siteCare: 1, hosts: 2 },
        coupon: 'BOOTH25',
      })
    })

    it('gives way to a link, which says what the visitor came to buy', () => {
      const link = parseOnboardingPlanIntent(new URLSearchParams('plan=pro&interval=month'))
      expect(billingPlanIntent(link, bundled as never)).toBe(link)
      expect(billingPlanIntent(link, bundled as never)?.coupon).toBeUndefined()
    })

    it('a proposal staff changed after it was sent is priced over an old link (AGL-4278)', () => {
      // The first email's button: Pro yearly, no add-ons.
      const oldLink = parseOnboardingPlanIntent(new URLSearchParams('plan=pro&interval=year'))
      const changed = {
        plan: 'pro',
        interval: 'year',
        addons: { siteCare: 1 },
        proposedBy: 'staff-1',
        proposedAt: 1_700_000_000_000,
        revisedAt: 1_700_000_100_000,
        revisedBy: 'staff-2',
      }
      expect(readUpgradeProposal({ upgradeProposal: changed } as never)).toEqual(changed)
      expect(billingPlanIntent(oldLink, changed as never)).toMatchObject({
        plan: 'pro',
        interval: 'year',
        intervalStated: true,
        addons: { siteCare: 1 },
      })
      // A staff bundle link is its own record and still says what is bought.
      expect(billingPlanIntent(oldLink, changed as never, { staffBundleLink: true })).toBe(oldLink)
      // A proposal that was never changed gives way to a link, as before.
      const { revisedAt: _at, revisedBy: _by, ...sent } = changed
      expect(billingPlanIntent(oldLink, sent as never)).toBe(oldLink)
    })

    it('prices nothing with neither a link nor a proposal', () => {
      expect(billingPlanIntent(null, null)).toBeNull()
    })

    it('summarizes it in one line', () => {
      expect(upgradeProposalSummary(bundled as never)).toBe(
        'Starter with 2 × Extra site and Site Care, billed yearly, code BOOTH25',
      )
    })

    it('stores Aglyn AI credits as a number of blocks, held to 30 (AGL-4144)', () => {
      const stored = normalizeUpgradeProposalBundle('starter', { addons: 'siteCare,ai:3' })
      expect(stored).toEqual({ addons: { siteCare: 1, aiAddon: 3 } })
      const blocks = { ...proposal, ...stored }
      expect(readUpgradeProposal({ upgradeProposal: blocks } as never)).toEqual(blocks)
      expect(upgradeProposalDestination('acme', blocks as never)).toBe(
        '/acme/billing?plan=starter&addons=ai:3,siteCare',
      )
      expect(upgradeProposalSummary(blocks as never, { brand: 'Aglyn' })).toBe(
        'Starter with 3 × Aglyn AI credit block and Site Care',
      )
      expect(normalizeUpgradeProposalBundle('starter', { addons: { aiAddon: 45 } })).toEqual({
        addons: { aiAddon: 30 },
      })
    })

    it('stores no retired Aglyn AI tier, as an entry or as a field (AGL-4144)', () => {
      // An `ai:<tier>` entry is no number of blocks: left off.
      expect(normalizeUpgradeProposalBundle('starter', { addons: 'siteCare,ai:studio' })).toEqual({
        addons: { siteCare: 1 },
      })
      // A tier field beside the add-on is not read, and never stored.
      expect(
        normalizeUpgradeProposalBundle('starter', { addons: { aiAddon: 1 }, aiTier: 'studio' } as never),
      ).toEqual({ addons: { aiAddon: 1 } })
      // A proposal stored with one before AGL-4144 reads without it.
      expect(
        readUpgradeProposal({
          upgradeProposal: { ...proposal, addons: { aiAddon: 1 }, aiTier: 'studio' },
        } as never),
      ).toEqual({ ...proposal, addons: { aiAddon: 1 } })
    })
  })
})
