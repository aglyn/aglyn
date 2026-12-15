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

import type { OrgPlan } from '../foundation/definitions/org-billing.types'
import {
  bundleAddonsParam,
  hasBundleAddons,
  normalizeBundleCoupon,
  parseBundleAddons,
  type BundleAddons,
} from './bundle-intent'
import { AI_CREDIT_BLOCKS_MAX } from './ai-credit-blocks'
import { parseBillingTerm, type BillingTerm } from './billing-term'
import { isCustomPricedPlan, SELF_SERVE_PLANS } from './plan-entitlements'

/**
 * The marketing → console onboarding deep link (AGL-1117).
 *
 * `app.aglyn.com/signup?plan=pro&interval=year`, optionally `&ai=1` for the
 * Aglyn AI add-on (AGL-2897), or `&ai=<tier>` (`&ai=boost`) for a named
 * Aglyn AI tier (AGL-3965). The bundle checkout link (AGL-3955) adds
 * `&addons=siteCare,ai:boost,extraHost:2` for any add-on the plan sells and
 * `&coupon=<code>` for a promotion code to apply at checkout.
 *
 * This is a CONTRACT with a site we do not control and cannot deploy in
 * lockstep with. So it is parsed defensively and in one place: the pricing
 * page will eventually be edited by someone who has never read this file, and
 * a typo in a CTA must degrade to ordinary signup rather than break it or —
 * far worse — silently start someone on the wrong plan.
 */
/**
 * The billing term a link asks for. `yearMonthly` (AGL-4286) is written
 * `&interval=yearMonthly`: the yearly rate, charged monthly on a 12-month
 * commitment.
 */
export type OnboardingInterval = BillingTerm

export interface OnboardingPlanIntent {
  plan: OrgPlan
  interval: OnboardingInterval
  /**
   * Whether the link ACTUALLY said an interval, as opposed to `interval`
   * being the safe default below (AGL-1535).
   *
   * Some CTAs carry a plan and deliberately no interval — the /pricing scale
   * strip quotes monthly and annual side by side and commits to neither. The
   * billing page honours that (it only lets a *stated* interval move the
   * toggle, so an annual org is not silently flipped to monthly on arrival),
   * but every hop between the CTA and that page used to re-serialize the
   * intent with `&interval=month` appended — which made the omission
   * unrecoverable one redirect after it was made. Carrying the distinction is
   * what keeps "no interval stated" a thing the last reader can still see.
   */
  intervalStated: boolean
  /**
   * Enterprise is quoted, not bought. The CTA still carries `plan=enterprise`
   * because that is what the visitor clicked, and the console has to route
   * them to contact-sales rather than to a checkout that cannot price it
   * (AGL-1110).
   */
  contactSales: boolean
  /**
   * The Aglyn AI add-on, asked for alongside the plan (AGL-2897):
   * `?plan=pro&interval=month&ai=1`. Since AGL-4144 it is credits by the
   * block: `ai=1` (or `yes`, `true`) asks for one block, `ai=3` for three,
   * written into `addons.aiAddon`; a retired tier name asks for nothing.
   *
   * Present only when the link said so, and only ever `true` — the add-on
   * rides the plan checkout as a second subscription item, so a flag that
   * was never stated must not be told apart from one that was set to false
   * by every hop that re-serializes the intent. Enterprise never carries it:
   * the add-on is quoted with the deal, not bought through a checkout.
   */
  ai?: true
  /**
   * Every add-on the `addons=` param preselects (AGL-3955), parsed by the
   * shared `parseBundleAddons`. Absent when it named none. `ai=1` stays the
   * `ai` flag above; an `ai` token here sets that flag too, so a reader that
   * wants the whole set reads both (`intentAddons`).
   * Whether the plan sells each one is the reader's question
   * (`fitBundleAddonsToPlan`), because the owner can pick another plan.
   */
  addons?: BundleAddons
  /**
   * A promotion code to apply at checkout (AGL-3955). Applied only: codes are
   * minted on the staff Coupons page. An invalid or expired one is dropped by
   * the Billing page with a notice, never an error page.
   */
  coupon?: string
  /**
   * Add-on tokens the link named that nothing understood, as written, so the
   * page can say in one line that they were left off.
   */
  droppedAddons?: string[]
}

/**
 * The plans a link may carry into checkout: every self-serve plan but Free
 * (see below). Derived since pricing v4 (AGL-4126), so a retired plan's old
 * link (`?plan=business`) carries no intent rather than quoting a plan that
 * is no longer sold.
 */
const PURCHASABLE_PLANS: readonly OrgPlan[] = SELF_SERVE_PLANS.filter(
  (plan) => plan !== 'free',
)

/**
 * Read a plan intent off the URL, or null when there isn't a usable one.
 *
 * Null for `free` on purpose: it is a real plan but not a purchase, so there
 * is nothing to carry into checkout and a new org already starts there.
 * Returning an intent for it would send someone to a billing page to buy
 * what they already have.
 */
export function parseOnboardingPlanIntent(
  params:
    | URLSearchParams
    | Record<string, string | string[] | undefined>
    | null
    | undefined,
): OnboardingPlanIntent | null {
  if (!params) return null
  const read = (key: string): string => {
    const raw =
      params instanceof URLSearchParams ? params.get(key) : params[key]
    // Next gives `string[]` for a repeated param. Take the first rather than
    // joining, so `?plan=pro&plan=free` cannot become the string "pro,free"
    // and fall through to null — the first is what the CTA meant.
    return String((Array.isArray(raw) ? raw[0] : raw) ?? '')
      .trim()
      .toLowerCase()
  }
  const plan = read('plan')
  if (!plan) return null
  if (isCustomPricedPlan(plan as OrgPlan)) {
    return {
      plan: plan as OrgPlan,
      interval: 'month',
      intervalStated: false,
      contactSales: true,
    }
  }
  if (!PURCHASABLE_PLANS.includes(plan as OrgPlan)) return null
  const interval = read('interval')
  const term = parseBillingTerm(interval)
  const known = term !== null
  // The add-on is opt-in by an explicit affirmative. Anything else — absent,
  // empty, `0`, `false`, a typo — is "not asked for": a checkout that adds a
  // paid item off a malformed link is the expensive direction to be wrong in.
  const ai = read('ai')
  // The bundle (AGL-3955). Read case-preserving: a coupon code is typed the
  // way Stripe stores it, and `read` lower-cases.
  const rawParam = (key: string): string => {
    const raw = params instanceof URLSearchParams ? params.get(key) : params[key]
    return String((Array.isArray(raw) ? raw[0] : raw) ?? '').trim()
  }
  const parsedAddons = parseBundleAddons(rawParam('addons'))
  const addons: BundleAddons = { ...parsedAddons.addons }
  const coupon = normalizeBundleCoupon(rawParam('coupon'))
  // `?ai=<blocks>` asks for that many credit blocks (AGL-4144), held to the
  // ceiling; `1`, `true` and `yes` ask for one. Anything else, a retired
  // tier name included, is not an affirmative.
  const aiBlocks = /^\d+$/.test(ai) ? Math.min(AI_CREDIT_BLOCKS_MAX, Number(ai)) : 0
  const aiStated = ai === 'true' || ai === 'yes' || aiBlocks > 0
  if (aiBlocks > 1) addons.aiAddon = Math.max(addons.aiAddon ?? 0, aiBlocks)
  return {
    plan: plan as OrgPlan,
    // Anything unrecognized falls to monthly, never to yearly: guessing the
    // longer commitment from a malformed link is the expensive direction to
    // be wrong in.
    interval: term ?? 'month',
    // A junk interval is not a stated one: `?interval=decade` means the link
    // is broken, and the reader should fall back to what it knows about the
    // org rather than be told "monthly" with a straight face.
    intervalStated: known,
    contactSales: false,
    ...(aiStated || addons.aiAddon ? { ai: true } : {}),
    ...(hasBundleAddons(addons) ? { addons } : {}),
    ...(coupon ? { coupon } : {}),
    ...(parsedAddons.dropped.length ? { droppedAddons: parsedAddons.dropped } : {}),
  }
}

/**
 * The whole add-on set an intent asks for: `addons=` and the `ai` flag
 * together. The flag means at least one credit block; a count in `addons`
 * says how many.
 */
export function intentAddons(intent: Pick<OnboardingPlanIntent, 'ai' | 'addons'> | null | undefined): BundleAddons {
  const addons: BundleAddons = { ...(intent?.addons ?? {}) }
  if (intent?.ai) addons.aiAddon = Math.max(1, addons.aiAddon ?? 0)
  return addons
}

/**
 * The intent as query params — the one place the wire form is written
 * (AGL-1535).
 *
 * Every hop that re-serializes an intent (the signup landing, the auth-bounce
 * `continue`, the home jump) used to build this string by hand and append
 * `&interval=` unconditionally, which turned the parser's monthly DEFAULT into
 * a statement the next reader could not tell from the real thing.
 */
export function onboardingPlanQuery(intent: OnboardingPlanIntent): string {
  // `ai=1` stays the spelling when one credit block is the only add-on, so
  // the published pricing CTAs and every hop between them read unchanged;
  // `ai=3` for three (AGL-4144). Any other add-on writes the whole set as
  // `addons=` (AGL-3955), Aglyn AI with it.
  const addons = intentAddons(intent)
  const others = Object.keys(addons).some(
    (kind) => kind !== 'aiAddon' && (addons[kind as keyof BundleAddons] ?? 0) > 0,
  )
  const coupon = normalizeBundleCoupon(intent.coupon)
  return (
    `plan=${encodeURIComponent(intent.plan)}` +
    (intent.intervalStated ? `&interval=${intent.interval}` : '') +
    (others
      ? // Fixed tokens, letters, digits, `:` and `,` only, so the link stays
        // readable when it is read aloud or typed off a QR's caption.
        `&addons=${bundleAddonsParam(addons)}`
      : addons.aiAddon
        ? `&ai=${addons.aiAddon}`
        : '') +
    (coupon ? `&coupon=${encodeURIComponent(coupon)}` : '')
  )
}

/**
 * The signup URL a marketing CTA should carry — the WRITER half of the
 * contract above (AGL-1989).
 *
 * The contract had a parser and a re-serializer but nothing that produced a
 * link in the first place, so every published CTA was hand-typed. That is how
 * `/pricing` came to have six CTAs carrying `interval=` and three carrying
 * none: the "Need more scale?" strip quotes Scale, Advanced and Agency at both
 * cadences and its CHOOSE links say only `?plan=scale`, so a visitor who had
 * just picked Annual arrived pre-selected for a MONTHLY plan and silently lost
 * the annual discount they were shown. Nothing could have caught it, because
 * the string that should have been published existed nowhere a check could
 * read it.
 *
 * `interval: null` is a real and different thing from `'month'`: it means the
 * CTA does not commit to a cadence, which the billing page honours by leaving
 * an annual org on annual (`intervalStated`). Callers with a cadence to state
 * must state it.
 *
 * The marketing site is authored content, not code, so this does not publish
 * anything — it is what the authoring input quotes, so the person clicking the
 * link into the besigner pastes a string this contract's own parser agrees
 * with rather than one they typed.
 */
export function onboardingSignupHref(
  signupUrl: string,
  plan: OrgPlan,
  interval: OnboardingInterval | null,
  options: { ai?: boolean; aiBlocks?: number } = {},
): string {
  const contactSales = isCustomPricedPlan(plan)
  // A custom-priced plan is quoted, not bought, so `parseOnboardingPlanIntent`
  // reports `intervalStated: false` for it HOWEVER the link is written. Writing
  // `?plan=enterprise&interval=year` anyway puts a claim on the wire that no
  // reader honours — and before AGL-1864 fixed the reader, that exact link
  // flipped an annual org to monthly on arrival. Drop it at the source, which
  // is the last place it can be dropped before it is published.
  const stated = interval != null && contactSales === false
  return `${signupUrl}?${onboardingPlanQuery({
    plan,
    interval: stated ? interval : 'month',
    intervalStated: stated,
    contactSales,
    // The add-on CTA (AGL-2897). Dropped for a custom-priced plan for the
    // same reason the interval is: the parser refuses it there, so writing
    // it would publish a claim no reader honors.
    ...((options.ai || (options.aiBlocks ?? 0) > 0) && !contactSales ? { ai: true } : {}),
    ...((options.aiBlocks ?? 0) > 1 && !contactSales
      ? { addons: { aiAddon: Math.min(AI_CREDIT_BLOCKS_MAX, Math.floor(options.aiBlocks ?? 0)) } }
      : {}),
  })}`
}

/**
 * Where a freshly provisioned workspace should land, given the plan the
 * visitor picked on the marketing site.
 *
 * Deliberately returns a path rather than pushing: signup owns the
 * navigation, and a pure function is the half worth testing.
 */
export function onboardingDestination(
  orgSlug: string,
  intent: OnboardingPlanIntent | null,
): string {
  if (!orgSlug) return '/'
  if (!intent) return `/${orgSlug}`
  // Enterprise is a conversation, not a checkout (AGL-1110).
  if (intent.contactSales) return `/${orgSlug}/support?topic=enterprise`
  return `/${orgSlug}/billing?${onboardingPlanQuery(intent)}`
}
