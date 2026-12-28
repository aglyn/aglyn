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
 * The platform team's request that a workspace move to a paid plan
 * (AGL-3466), read in one place.
 *
 * A workspace staff build for a client is handed over first and sold second:
 * the client joins, looks around on whatever the workspace already has, and
 * only then is asked to upgrade. Staff record that ask as
 * `orgs/{orgId}.upgradeProposal`; this module decides whether it still
 * stands, what it may name, and where the button under it goes.
 */

import { parseBillingTerm, subscriptionBillingTerm } from './billing-term'
import type {
  AglynOrgBilling,
  OrgPlan,
  OrgUpgradeProposal,
} from '../foundation/definitions/org-billing.types'
import {
  describeBundle,
  fitBundleAddonsToPlan,
  hasBundleAddons,
  normalizeBundleCoupon,
  parseBundleAddons,
  type BundleAddons,
} from './bundle-intent'
import {
  onboardingDestination,
  type OnboardingPlanIntent,
} from './onboarding-deep-link'
import { readBuildFee } from './build-fee'
import { isLiveSubscriptionStatus } from './org-billing-doc'
import { PLAN_LABELS, SELF_SERVE_PLANS } from './plan-entitlements'

/** The longest staff note a proposal carries. */
export const UPGRADE_PROPOSAL_NOTE_MAX = 500

/**
 * The plans staff may propose: every tier a customer can buy themselves,
 * less Free, which is not a purchase. Enterprise is quoted per deal, so it
 * is never proposed through a checkout link.
 */
export const UPGRADE_PROPOSAL_PLANS: readonly OrgPlan[] = SELF_SERVE_PLANS.filter(
  (plan) => plan !== 'free',
)

export function isUpgradeProposalPlan(plan: unknown): plan is OrgPlan {
  return (
    typeof plan === 'string' &&
    (UPGRADE_PROPOSAL_PLANS as readonly string[]).includes(plan)
  )
}

/** A staff note as it is stored: trimmed, bounded, and absent when blank. */
export function normalizeUpgradeProposalNote(note: unknown): string | undefined {
  if (typeof note !== 'string') return undefined
  const trimmed = note.trim().slice(0, UPGRADE_PROPOSAL_NOTE_MAX)
  return trimmed || undefined
}

/**
 * The stored proposal, narrowed, or null when there is none worth showing.
 *
 * A proposal naming a plan this build cannot sell reads as none: a card whose
 * button opens a checkout for an unknown tier is worse than no card.
 */
export function readUpgradeProposal(
  org: Partial<AglynOrgBilling> | null | undefined,
): OrgUpgradeProposal | null {
  const raw = org?.upgradeProposal as Partial<OrgUpgradeProposal> | null | undefined
  if (!raw || typeof raw !== 'object' || !isUpgradeProposalPlan(raw.plan)) {
    return null
  }
  const note = normalizeUpgradeProposalNote(raw.note)
  const bundle = normalizeUpgradeProposalBundle(raw.plan, raw)
  // A build fee rides only a proposal that starts a subscription (AGL-4244):
  // a subscriber's first invoice is behind it.
  const buildFee = raw.forSubscriber === true ? null : readBuildFee(raw.buildFee)
  return {
    plan: raw.plan,
    proposedBy: typeof raw.proposedBy === 'string' ? raw.proposedBy : '',
    proposedAt: Number.isFinite(raw.proposedAt) ? Number(raw.proposedAt) : 0,
    ...(note ? { note } : {}),
    ...bundle,
    ...(raw.forSubscriber === true ? { forSubscriber: true } : {}),
    ...(buildFee ? { buildFee } : {}),
    ...(Number.isFinite(raw.revisedAt) && Number(raw.revisedAt) > 0
      ? { revisedAt: Number(raw.revisedAt) }
      : {}),
    ...(typeof raw.revisedBy === 'string' && raw.revisedBy ? { revisedBy: raw.revisedBy } : {}),
  }
}

/**
 * Whether a subscription on `current.plan`, billed `current.interval`, is
 * what the proposal asks for (AGL-4160): the same plan, and the proposed
 * cadence when one was proposed. A cadence that is not known does not answer
 * a proposal that names one.
 */
export function upgradeProposalAnsweredBy(
  proposal: Pick<OrgUpgradeProposal, 'plan' | 'interval'>,
  current: { plan?: unknown; interval?: unknown },
): boolean {
  if (proposal.plan !== current.plan) return false
  return !proposal.interval || proposal.interval === current.interval
}

/**
 * The bundle half of a proposal (AGL-3956) as it is stored: add-ons through
 * the shared parser and fitted to the plan, an interval only when one was
 * chosen, and a coupon only when it reads as a code. Aglyn AI is a number of
 * credit blocks like any quantity add-on (AGL-4144); a retired tier name is
 * dropped by the parser, never stored. Whatever cannot be honored is left out
 * rather than stored, so Billing is never asked to preselect something the
 * checkout would refuse.
 */
export function normalizeUpgradeProposalBundle(
  plan: OrgPlan,
  input:
    | { addons?: unknown; interval?: unknown; coupon?: unknown }
    | null
    | undefined,
): Pick<OrgUpgradeProposal, 'addons' | 'interval' | 'coupon'> {
  const parsed = parseBundleAddons(input?.addons)
  const addons: BundleAddons = fitBundleAddonsToPlan(parsed.addons, plan).addons
  const interval = parseBillingTerm(input?.interval) ?? undefined
  const coupon = normalizeBundleCoupon(input?.coupon)
  return {
    ...(hasBundleAddons(addons) ? { addons } : {}),
    ...(interval ? { interval } : {}),
    ...(coupon ? { coupon } : {}),
  }
}

/**
 * The proposal the workspace should be shown: the stored one, while no
 * subscription is live — or, for one proposed to a workspace that already
 * subscribes (AGL-4160), while the subscription is not yet on the proposed
 * plan and cadence.
 *
 * `billingStatus` is the org document's mirror of the subscription status,
 * readable by every member, so this answers from the document the console
 * already holds. A live subscription means the workspace has bought a plan,
 * which settles the question a proposal made before it asked;
 * `writeOrgBilling`'s caller clears the field then, and this hides it in the
 * meantime. A proposal made to a subscriber asks a different question, a
 * change of plan, which only the change answers.
 */
export function standingUpgradeProposal(
  org: Partial<AglynOrgBilling> | null | undefined,
): OrgUpgradeProposal | null {
  const proposal = readUpgradeProposal(org)
  if (!isLiveSubscriptionStatus(org?.billingStatus)) return proposal
  if (!proposal?.forSubscriber) return null
  const current = {
    plan: org?.plan,
    // The TERM, not Stripe's interval: `month` and `yearMonthly` both recur
    // monthly, and a proposal for one is not answered by the other (AGL-4286).
    interval: org?.subscription ? subscriptionBillingTerm(org.subscription) : undefined,
  }
  return upgradeProposalAnsweredBy(proposal, current) ? null : proposal
}

type ProposalBundle = Pick<OrgUpgradeProposal, 'plan'> &
  Partial<Pick<OrgUpgradeProposal, 'addons' | 'interval' | 'coupon'>>

/**
 * The intent a proposal carries into Billing: the plan, and the add-ons,
 * cadence and coupon staff proposed with it (AGL-3956) — the same fields the
 * bundle checkout link carries (AGL-3955), so the proposal card and the link
 * land on the same preselected page.
 */
export function upgradeProposalIntent(proposal: ProposalBundle): OnboardingPlanIntent {
  const addons = fitBundleAddonsToPlan(proposal.addons, proposal.plan).addons
  const coupon = normalizeBundleCoupon(proposal.coupon)
  const interval = parseBillingTerm(proposal.interval)
  return {
    plan: proposal.plan,
    interval: interval ?? 'month',
    // A proposal with no cadence names a plan, not a cadence, so the page
    // keeps whatever its toggle says rather than being told "monthly".
    intervalStated: interval !== null,
    contactSales: false,
    ...(addons.aiAddon ? { ai: true as const } : {}),
    ...(hasBundleAddons(addons) ? { addons } : {}),
    ...(coupon ? { coupon } : {}),
  }
}

/**
 * The bundle Billing prices (AGL-4154): the link's, else the standing
 * proposal's.
 *
 * A link says what the visitor came to buy, so it wins. Without one, an owner
 * who opened Billing from the menu still meets the plan, cadence, add-ons and
 * code staff proposed, and the code is tried on the first quote as the link
 * would try it, so a coupon on a hand-off never has to be typed.
 *
 * A proposal staff CHANGED after it was sent (AGL-4278) turns that around.
 * The email that proposed it is already in the owner's inbox with the old
 * plan and add-ons written into its button, and a changed proposal is newer
 * than every such link, so it is priced instead. A staff bundle link
 * (`bundle=`) is its own record with its own fee and keeps winning, as it
 * does on the server (`resolveDueBuildFee`).
 */
export function billingPlanIntent(
  linkIntent: OnboardingPlanIntent | null,
  proposal: (ProposalBundle & Pick<OrgUpgradeProposal, 'revisedAt'>) | null | undefined,
  options: { staffBundleLink?: boolean } = {},
): OnboardingPlanIntent | null {
  if (linkIntent && (options.staffBundleLink || !proposal?.revisedAt)) return linkIntent
  return proposal ? upgradeProposalIntent(proposal) : null
}

/** Where the proposal's button goes: Billing, with the bundle preselected. */
export function upgradeProposalDestination(
  orgSlug: string,
  proposal: ProposalBundle,
): string {
  return onboardingDestination(orgSlug, upgradeProposalIntent(proposal))
}

/**
 * Whether the bundle Billing is pricing is the proposal's own (AGL-4343), so
 * the proposal's button would lead back to what is already on screen. Compared
 * as the links they write, so key order and unstated defaults do not matter.
 */
export function upgradeProposalIsPriced(
  intent: OnboardingPlanIntent | null | undefined,
  proposal: ProposalBundle | null | undefined,
): boolean {
  if (!intent || !proposal) return false
  return onboardingDestination('org', intent) === upgradeProposalDestination('org', proposal)
}

/** "Starter with Site Care, billed yearly, code BOOTH25". */
export function upgradeProposalSummary(
  proposal: ProposalBundle,
  options: { brand?: string } = {},
): string {
  return describeBundle(
    {
      plan: proposal.plan,
      addons: proposal.addons ?? null,
      interval: proposal.interval ?? null,
      coupon: proposal.coupon ?? null,
    },
    options,
  )
}

/** "Acme's Aglyn team proposed the Starter plan". */
export function upgradeProposalHeadline(
  proposal: Pick<OrgUpgradeProposal, 'plan'>,
  options: { orgName?: string | null; productName: string },
): string {
  const workspace = options.orgName?.trim()
  const team = workspace
    ? `${workspace}'s ${options.productName} team`
    : `Your ${options.productName} team`
  return `${team} proposed the ${PLAN_LABELS[proposal.plan]} plan`
}
