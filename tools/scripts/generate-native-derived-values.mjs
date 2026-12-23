#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 Aglyn LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/*
 * VALUES THE NATIVE APPS NEED FROM MODULES THAT ARE NOT PURE (AGL-3669).
 *
 * The contracts generator reads only proven-pure modules. Two things the
 * native screens need live in modules that reach the plugin registries, so
 * this generator ASKS those modules, through jiti, and writes only their
 * answers:
 *
 * 1. The plan features a screen gates on.
 * The console locks a section behind a plan feature with `checkEntitlement`
 * (overlays, A/B testing, funnels, sequences). The native apps must lock the
 * same sections on the same plans, and must not hand-copy the plan table. The
 * table lives in `plan-entitlements.ts`, which reaches the plugin registries
 * and so is not a pure module the contracts generator may read; this
 * generator instead ASKS it, through jiti, and writes only its answers:
 *
 *   - `libs/native/contracts/derived-values.generated.json`: for each feature
 *     below, each plan's default, and the console's own answer for a set of
 *     workspaces (a per-org override, a dead subscription, a comp) that each
 *     platform's unit tests replay;
 *   - `libs/native/apple/Sources/AglynCore/DerivedValues.generated.swift` and
 *     `libs/native/kotlin/core/src/commonMain/kotlin/com/aglyn/core/DerivedValues.generated.kt`:
 *     the defaults as a literal table, and the goal events as a list.
 *
 * 2. The events an A/B test can count as its goal: the host and site event
 *    types the console's goal picker offers (`HOST_EVENT_TYPES` and
 *    `SITE_EVENT_TYPES`).
 *
 * 3. The release flags that gate a native area (`release_outreach` and the
 *    rest), as the console evaluates them: the value the checked-in Remote
 *    Config template publishes (`cloud/firebase-remoteconfig.template.json`,
 *    read through the console's own `parseReleaseFlagValue`), with recorded
 *    `isReleaseFlagOnForOrg` answers (overrides, plans, rollout buckets) both
 *    platforms replay.
 *
 * 4. The marketplace's take rate (`marketplaceFeePct`), which the console's
 *    publish panel states for the publisher's plan: each plan's rate, the paid
 *    plans' rate the panel compares against, and `resolveMarketplaceFeePct`'s
 *    answers for a set of workspaces (an override, an out-of-range override, a
 *    dead subscription, a comp) both platforms replay.
 *
 * 5. The plan a workspace's team proposed (AGL-4011): the bundle's words the workspace Home's card reads in one line
 *    (`describeBundle`: each add-on's label, the most each plan sells of each add-on and
 *    the add-on tokens a stored proposal may name), with `readUpgradeProposal` + `upgradeProposalSummary` answers for
 *    a set of stored proposals both platforms replay.
 *
 * 6. Choose your starter (AGL-4049): the marketplace's starter search as the
 *    console asks it and reads it (`starter-query.ts`), what a pick stands for
 *    (`site-starter-pick.ts`) and the address that reopens Create site on one
 *    (`site-create-return.ts`), as answers both platforms replay.
 *
 * Values cross, never code: the native trees still read nothing but
 * generated files. `--check` fails when any output is stale.
 */

import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const ROOT = join(import.meta.dirname, '../..')
const CHECK = process.argv.includes('--check')

/**
 * The features a native screen gates on, by the console's names: the screens' own, then the ones the nav manifest's
 * create lists ask for (NATIVE_NAV_MANIFEST.create[].items[].planFeature), then the plugins' own flags, where the native
 * screen shows the console's upgrade notice when the plan leaves them out (AGL-3966).
 */
export const NATIVE_PLAN_FEATURES = [
  'marketingOverlays', 'abTesting', 'screenAnalytics', 'outreach', 'giftCards', 'storefrontSubscriptions', 'commerceAnalytics',
  'abandonedCart', 'productReviews', 'dropshipRouting', 'contentGating', 'crm', 'commerce', 'bookings', 'eventCalendar',
  'dataStore', 'redirects', 'workflows', 'scheduledPublishing',
]

const JSON_OUT = 'libs/native/contracts/derived-values.generated.json'
const SWIFT_OUT = 'libs/native/apple/Sources/AglynCore/DerivedValues.generated.swift'
const KOTLIN_OUT = 'libs/native/kotlin/core/src/commonMain/kotlin/com/aglyn/core/DerivedValues.generated.kt'

function aliases() {
  const paths = JSON.parse(readFileSync(join(ROOT, 'tsconfig.base.json'), 'utf8')).compilerOptions.paths
  const alias = {}
  for (const [key, [target]] of Object.entries(paths)) {
    if (key.endsWith('/*')) alias[key.slice(0, -2)] = join(ROOT, target.replace(/\/\*$/, ''))
    else if (!(`${key}/*` in paths)) alias[key] = join(ROOT, target)
  }
  return alias
}

/**
 * The workspaces whose answers each platform replays.
 * AGL-1715-EXEMPT: fixture inputs for the replay cases, not a copy of the live-status set.
 */
const CASE_ORGS = [
  { plan: 'free' },
  { plan: 'starter' },
  { plan: 'pro' },
  { plan: 'pro' },
  { plan: 'enterprise' },
  { plan: 'nonsense' },
  { plan: 'pro', billingStatus: 'canceled' },
  { plan: 'pro', billingStatus: 'past_due' },
  { plan: 'pro', subscription: { status: 'unpaid' } },
  { plan: 'free', entitlements: { planComp: { plan: 'pro' } } },
  { plan: 'starter', billingStatus: 'active', entitlements: { planComp: { plan: 'pro' } } },
  { plan: 'starter', billingStatus: 'canceled', entitlements: { planComp: { plan: 'pro' } } },
  { plan: 'free', entitlements: { features: { abTesting: true, outreach: true } } },
  { plan: 'enterprise', entitlements: { features: { marketingOverlays: false } } },
]

/**
 * The workspaces whose marketplace take rate each platform replays: the plan cases, then per-org overrides (a negotiated
 * rate, an out-of-range one that falls back to the free rate, a string the resolver ignores) and a comp, which lifts caps
 * but never a price.
 */
const FEE_CASE_ORGS = [
  ...CASE_ORGS,
  { plan: 'pro', entitlements: { marketplaceFeePct: 12 } },
  { plan: 'pro', entitlements: { marketplaceFeePct: 0 } },
  { plan: 'free', entitlements: { marketplaceFeePct: 150 } },
  { plan: 'pro', entitlements: { marketplaceFeePct: -1 } },
  { plan: 'pro', entitlements: { marketplaceFeePct: '15' } },
  { plan: 'free', entitlements: { planComp: { plan: 'pro', uncapped: true } } },
]

/** The stored proposals whose summary each platform replays (`upgradeProposal` on the org document). */
const PROPOSAL_CASE_ORGS = [
  {},
  { upgradeProposal: { plan: 'pro' } },
  { upgradeProposal: { plan: 'free' } },
  { upgradeProposal: { plan: 'enterprise' } },
  { upgradeProposal: { plan: 'pro', interval: 'year' } },
  { upgradeProposal: { plan: 'pro', interval: 'month', coupon: 'BOOTH25' } },
  { upgradeProposal: { plan: 'pro', coupon: 'not a code!' } },
  { upgradeProposal: { plan: 'starter', addons: { siteCare: 1 } } },
  { upgradeProposal: { plan: 'pro', addons: { managers: 2, hosts: 1, aiAddon: 1 }, aiTier: 'boost', interval: 'year' } },
  { upgradeProposal: { plan: 'pro', addons: { aiAddon: 1 } } },
  // Aglyn AI credits by the block (AGL-4144): a count, held to 30.
  { upgradeProposal: { plan: 'starter', addons: { aiAddon: 3 } } },
  { upgradeProposal: { plan: 'pro', addons: { aiAddon: 40 } } },
  // A retired tier name is no number of blocks: left off.
  { upgradeProposal: { plan: 'pro', addons: { aiAddon: 'boost' } } },
  { upgradeProposal: { plan: 'starter', addons: { posRegisters: 3, eventCalendar: 4, datasets: 2000 } } },
  { upgradeProposal: { plan: 'pro', addons: { extraSeat: 2, extraSite: 1, members: 0, datasets: false } } },
  { upgradeProposal: { plan: 'pro', addons: { managers: 1, members: 1, siteCare: true } } },
  { billingStatus: 'active', upgradeProposal: { plan: 'pro' } },
  { billingStatus: 'canceled', upgradeProposal: { plan: 'pro', interval: 'year' } },
]

/** A number as a Kotlin Double literal (`20.0`, `12.5`). */
const kotlinDouble = (value) => (Number.isInteger(value) ? `${value}.0` : String(value))

async function build() {
  const { createJiti } = require('jiti')
  const jiti = createJiti(join(ROOT, 'package.json'), { interopDefault: true, fsCache: false, alias: aliases() })
  const m = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/plan-entitlements.ts'))
  const plans = Object.keys(m.PLAN_ENTITLEMENTS)
  const defaults = Object.fromEntries(
    plans.map((plan) => [plan, Object.fromEntries(NATIVE_PLAN_FEATURES.map((f) => [f, m.checkEntitlement({ plan }, f)]))]),
  )
  // The plan an upsell names: the cheapest one that carries the feature (the console's `planLabelGrantingFeature`).
  const grantedFrom = Object.fromEntries(
    NATIVE_PLAN_FEATURES.flatMap((f) => {
      const label = m.planLabelGrantingFeature(f)
      return label ? [[f, label]] : []
    }),
  )
  // A feature sold only as an add-on says so in its own words (the console extension's `upgradeNotice`).
  const events = await jiti.import(join(ROOT, 'libs/plugins/events-calendar/src/lib/model/upgrade-notice.ts'))
  const addOnNotices = { eventCalendar: events.eventCalendarUpgradeMessage(m.EVENT_CALENDAR_ADDON_MONTHLY_USD) }
  const cases = CASE_ORGS.flatMap((org) =>
    NATIVE_PLAN_FEATURES.map((feature) => ({ org, feature, result: m.checkEntitlement(org, feature) })),
  )
  const hostEvents = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/host-events.ts'))
  const siteEvents = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/site-interactions.ts'))
  const goalEvents = [...hostEvents.HOST_EVENT_TYPES, ...siteEvents.SITE_EVENT_TYPES]
  const flags = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/release-flags.ts'))
  const template = JSON.parse(readFileSync(join(ROOT, 'cloud/firebase-remoteconfig.template.json'), 'utf8')).parameters ?? {}
  const releaseFlags = Object.fromEntries(
    flags.RELEASE_FLAG_KEYS.map((key) => {
      const value = flags.parseReleaseFlagValue(template[key]?.defaultValue?.value, flags.getReleaseFlagDefinition(key).defaultEnabled)
      return [key, { enabled: value.enabled, rolloutPercent: value.rolloutPercent ?? 0, plans: value.plans ?? [] }]
    }),
  )
  const flagValues = [
    { enabled: true },
    { enabled: false },
    { enabled: false, rolloutPercent: 50 },
    { enabled: false, rolloutPercent: 100 },
    { enabled: true, plans: ['pro', 'enterprise'] },
  ]
  const flagCases = []
  for (const value of flagValues) {
    for (const orgId of ['org-a', 'org-b', 'org-c', 'mobile-demo-org', null]) {
      for (const plan of ['free', 'pro', null]) {
        for (const overrides of [null, { release_outreach: true }, { release_outreach: false }]) {
          flagCases.push({
            flag: 'release_outreach', value, orgId, plan, overrides,
            result: flags.isReleaseFlagOnForOrg('release_outreach', value, orgId, overrides, plan),
          })
        }
      }
    }
  }
  const marketplaceFee = {
    byPlan: Object.fromEntries(plans.map((plan) => [plan, m.PLAN_ENTITLEMENTS[plan].marketplaceFeePct])),
    // The rate the publish panel compares against: "On a paid plan it is …".
    paid: m.PLAN_ENTITLEMENTS.starter.marketplaceFeePct,
    cases: FEE_CASE_ORGS.map((org) => ({ org, result: m.resolveMarketplaceFeePct(org) })),
  }
  const bundle = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/bundle-intent.ts'))
  const proposal = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/upgrade-proposal.ts'))
  const bundleWords = {
    kinds: [...bundle.ADDON_KINDS],
    toggles: [...bundle.TOGGLE_ADDON_KIND_LIST],
    // What `parseBundleAddons` reads a stored key as, lower-cased: every spelling it accepts.
    tokens: { ...bundle.TOKEN_KINDS },
    labels: Object.fromEntries(bundle.ADDON_KINDS.map((kind) => [kind, bundle.bundleAddonLabel(kind)])),
    // The Aglyn AI tiers are retired (AGL-4144): credits are sold by the block,
    // so no tier name is read any more. Written empty, so a native reader that
    // still looks one up finds none, as the console does.
    aiTierNames: {},
    planLabels: { ...m.PLAN_LABELS },
    // The most of each add-on a plan sells; 0 where it sells none (`fitBundleAddonsToPlan`).
    planMax: Object.fromEntries(
      plans.map((plan) => [plan, Object.fromEntries(bundle.ADDON_KINDS.map((kind) => [kind, bundle.fitBundleAddonsToPlan({ [kind]: 999 }, plan).addons[kind] ?? 0]))]),
    ),
    // Each add-on's monthly price on each plan, where the plan prices it (`addonUnitUsd`): the bundle picker's labels.
    unitUsd: Object.fromEntries(
      plans.map((plan) => [plan, Object.fromEntries(bundle.ADDON_KINDS.flatMap((kind) => {
        const unit = bundle.addonUnitUsd(kind, plan)
        return unit == null ? [] : [[kind, unit]]
      }))]),
    ),
    // What one Aglyn AI credit block buys (`AI_CREDITS_PER_BLOCK`), and the plans staff can propose (`UPGRADE_PROPOSAL_PLANS`).
    creditsPerBlock: (await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/ai-credit-blocks.ts'))).AI_CREDITS_PER_BLOCK,
    proposalPlans: [...proposal.UPGRADE_PROPOSAL_PLANS],
  }
  // Create an organization's staff "Build for a client" switch (AGL-3952): the plans it comps (every self-serve plan
  // but Free), the dialog's starting plan and reason, and the override reasons with their labels.
  const overrideReasons = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/org-override-reason.ts'))
  const clientComp = {
    plans: [...proposal.UPGRADE_PROPOSAL_PLANS],
    defaultPlan: 'starter',
    defaultReason: 'trial',
    reasons: [...overrideReasons.ORG_OVERRIDE_REASON_CODES],
    reasonLabels: { ...overrideReasons.ORG_OVERRIDE_REASON_LABELS },
    noteMax: overrideReasons.ORG_OVERRIDE_NOTE_MAX,
  }
  // The styles a new site can start in (AGL-4049): Create site asks one before
  // it creates anything, on every door the native apps included.
  const styles = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/site-styles.ts'))
  // Each picture on the path an app can read: `/_static` answers URLSession and OkHttp with a challenge.
  const siteStyles = styles.SITE_STYLES.map(({ id, name, blurb, alt }) => ({ id, name, blurb, preview: styles.siteStyleAppPreview(id), alt }))
  // The logo, dark logo and favicon Create site takes (AGL-4119): the fields, the approved hint, the upload ceiling,
  // and what the console says of a file that did not make it, which the apps' tests are held to.
  const brandFiles = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/site-brand-files.ts'))
  const sizeHints = await jiti.import(join(ROOT, 'apps/console/constants/media-size-hints.ts'))
  const uploadLimits = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/media-upload-limits.ts'))
  const siteBrand = {
    slots: brandFiles.SITE_BRAND_SLOTS.map(({ slot, label, noun }) => ({ slot, label, noun })),
    hint: sizeHints.LOGO_SPACING_HINT,
    maxBytes: uploadLimits.signedUploadMaxBytes('image/png'),
    noticeCases: [[], ['logo'], ['favicon'], ['logoDark', 'logo'], ['logo', 'logoDark', 'favicon']].map((missed) => ({ missed, notice: brandFiles.siteBrandMissedNotice(missed) })),
  }
  // Choose your starter (AGL-4049): the search as the console asks and reads it, what a pick stands for, and the address
  // that reopens Create site on one. The apps ask the same route, and their tests are held to these answers.
  const starterQuery = await jiti.import(join(ROOT, 'libs/plugins/marketplace/src/lib/model/starter-query.ts'))
  const starterListing = await jiti.import(join(ROOT, 'libs/plugins/marketplace/src/lib/model/site-starter-listing.ts'))
  const starterPick = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/site-starter-pick.ts'))
  const siteCreate = await jiti.import(join(ROOT, 'libs/aglyn/src/lib/app-utils/site-create-return.ts'))
  const starterRow = (over = {}) => ({
    listingId: 'fp-starter-trades-base', displayName: 'Home services & trades', description: 'A trades site', authorName: 'Aglyn', official: true,
    priceUsd: 0, previewImageUrl: 'https://console.test/_static/starter/styles/trades.webp',
    facets: { kind: 'trades', base: 'material3', fonts: null, pages: 5, mode: 'base' }, category: 'Home services & trades', ...over,
  })
  const siteStarters = {
    path: starterQuery.STARTER_SEARCH_PATH,
    title: starterPick.CHOOSE_STARTER_COPY.starters.title,
    lede: starterPick.CHOOSE_STARTER_COPY.starters.lede,
    wordMax: starterQuery.STARTER_SEARCH_WORD_MAX,
    searchMax: starterListing.SITE_STARTER_SEARCH_MAX,
    paramCases: [
      { orgId: ' o1 ', mode: 'base' },
      { orgId: 'o1', mode: 'ai', word: '  bakery  ', limit: 12 },
      { orgId: 'o1', mode: 'base', word: 'a'.repeat(300), filter: { kind: 'trades', base: 'material3', fonts: 'inter' }, limit: 500 },
      { orgId: 'o1', mode: 'base', word: '   ', filter: { kind: ' ' }, limit: 0 },
      { orgId: 'o1', mode: 'base', include: 'fp-starter-trades-base' },
      { orgId: 'o1', mode: 'base', include: 'not a listing id' },
    ].map((input) => ({ input, params: [...starterQuery.starterQueryParams(input).entries()] })),
    summaryCases: [
      starterRow(),
      starterRow({ priceUsd: 12, owned: false, official: false, authorName: 'Northwind' }),
      starterRow({ priceUsd: 12.5, owned: true }),
      starterRow({ priceUsd: '7' }),
      starterRow({ priceUsd: -3, previewImageUrl: '', owned: 'yes', category: '  ' }),
      starterRow({ facets: { pages: 2.9, mode: 'ai' }, answers: { brief: 'never read' }, screens: [] }),
      { listingId: 'bare' },
      { listingId: '   ' },
      { displayName: 'no id' },
      'not a row',
      null,
    ].map((value) => ({ value, summary: starterQuery.readStarterSummary(value) })),
    answerCases: [
      { rows: [starterRow(), starterRow(), 'junk', { listingId: 'two' }], labels: { base: { material3: 'Material' } } },
      { rows: 'nope' },
      'nope',
      null,
    ].map((json) => ({ json, rows: starterQuery.parseStarterSearchAnswer(json).rows.map((row) => row.listingId) })),
    priceCases: [0, -1, 12, 12.5, 3.1, Number.NaN].map((usd) => ({ usd: Number.isNaN(usd) ? null : usd, label: starterQuery.starterPriceLabel(usd) })),
    pagesCases: [0, -1, 1, 2, 3.9].map((pages) => ({ pages, label: starterQuery.starterPagesLabel(pages) })),
    blockCases: [
      { pick: null, owned: null },
      { pick: starterRow(), owned: null },
      { pick: starterRow({ priceUsd: 12 }), owned: null },
      { pick: starterRow({ priceUsd: 12, owned: true }), owned: null },
      { pick: starterRow({ priceUsd: 12, owned: false }), owned: null },
      { pick: starterRow({ priceUsd: 12, owned: true }), owned: false },
      { pick: starterRow({ priceUsd: 12, owned: false }), owned: true },
    ].map(({ pick, owned }) => ({ pick, owned, block: starterPick.siteStarterPickBlock(pick, owned ?? undefined) })),
    refusalCases: [
      { status: 402, payload: { error: 'Buy it first', code: 'purchase_required', listingId: 'l1', priceUsd: 12 }, listingId: 'l1' },
      { status: 404, payload: { error: 'That starter is gone', listingId: 'l1' }, listingId: 'l1' },
      { status: 403, payload: { error: '  ', listingId: 'l1' }, listingId: 'l1' },
      { status: 409, payload: { error: 'That subdomain is taken', suggestions: [] }, listingId: 'l1' },
      { status: 402, payload: { error: 'Buy it first', listingId: 'l2' }, listingId: 'l1' },
      { status: 402, payload: null, listingId: 'l1' },
    ].map(({ status, payload, listingId }) => ({ status, payload, listingId, refused: starterPick.readSiteStarterPickRefusal(status, payload, listingId) })),
    returnCases: ['fp-starter-trades-base', ' l1 ', 'not a listing id', ''].map((listingId) => ({
      listingId, params: siteCreate.siteCreateReturnQuery(listingId) ? [...siteCreate.siteCreateReturnQuery(listingId).entries()] : null,
    })),
  }
  const proposalCases = PROPOSAL_CASE_ORGS.map((org) => {
    const standing = proposal.standingUpgradeProposal(org)
    const summary = standing ? proposal.upgradeProposalSummary(standing) : null
    return { org, plan: standing?.plan ?? null, summary, bundled: standing ? summary !== m.PLAN_LABELS[standing.plan] : false }
  })
  const json = `${JSON.stringify({ '//': 'GENERATED by tools/scripts/generate-native-derived-values.mjs', plans, defaults, grantedFrom, addOnNotices, cases, goalEvents, releaseFlags, flagCases, marketplaceFee, bundleWords, clientComp, proposalCases, siteStyles, siteBrand, siteStarters }, null, 2)}\n`
  // Swift spells an empty dictionary `[:]`; `[]` is an empty array.
  const swiftMap = (o, v = (x) => JSON.stringify(x)) =>
    Object.keys(o).length ? `[${Object.entries(o).map(([k, x]) => `"${k}": ${v(x)}`).join(', ')}]` : '[:]'
  const kotlinMap = (o, v = (x) => JSON.stringify(x)) => `mapOf(${Object.entries(o).map(([k, x]) => `"${k}" to ${v(x)}`).join(', ')})`
  const list = (a) => a.map((x) => `"${x}"`).join(', ')

  const swiftRows = plans
    .map((plan) => `    "${plan}": [${NATIVE_PLAN_FEATURES.map((f) => `"${f}": ${defaults[plan][f]}`).join(', ')}],`)
    .join('\n')
  const swift = `// GENERATED by tools/scripts/generate-native-derived-values.mjs; do not edit.
// The console's checkEntitlement answers for each plan (plan-entitlements.ts).

/// Each plan's default for the plan features native screens gate on.
public enum PlanFeatureDefaults {
  public static let byPlan: [String: [String: Bool]] = [
${swiftRows}
  ]

  /// The plan an upsell names for a feature: the cheapest one that carries it.
  public static let grantedFrom: [String: String] = [${Object.entries(grantedFrom).map(([f, label]) => `"${f}": "${label}"`).join(', ')}]

  /// What a workspace reads where a feature sold only as an add-on would be (its console extension's \`upgradeNotice\`).
  public static let addOnNotices: [String: String] = [${Object.entries(addOnNotices).map(([f, text]) => `"${f}": ${JSON.stringify(text)}`).join(', ')}]
}

/// The events an A/B test can count as its goal, in the console's picker order.
public enum ExperimentGoalEvents {
  public static let all: [String] = [${goalEvents.map((e) => `"${e}"`).join(', ')}]
}

/// The marketplace's take rate on each plan (\`marketplaceFeePct\`), and the paid plans' rate.
public enum MarketplaceFeeDefaults {
  public static let byPlan: [String: Double] = [${plans.map((plan) => `"${plan}": ${marketplaceFee.byPlan[plan]}`).join(', ')}]
  public static let paid: Double = ${marketplaceFee.paid}
}

/// A bundle's words (\`describeBundle\`, \`fitBundleAddonsToPlan\`): what the workspace Home's proposed plan reads in one line.
public enum BundleWords {
  public static let kinds: [String] = [${list(bundleWords.kinds)}]
  public static let toggles: [String] = [${list(bundleWords.toggles)}]
  public static let tokens: [String: String] = ${swiftMap(bundleWords.tokens)}
  public static let labels: [String: String] = ${swiftMap(bundleWords.labels)}
  public static let aiTierNames: [String: String] = ${swiftMap(bundleWords.aiTierNames)}
  public static let planLabels: [String: String] = ${swiftMap(bundleWords.planLabels)}
  public static let planMax: [String: [String: Int]] = ${swiftMap(bundleWords.planMax, (o) => swiftMap(o, String))}
  public static let unitUsd: [String: [String: Double]] = ${swiftMap(bundleWords.unitUsd, (o) => swiftMap(o, String))}
  public static let creditsPerBlock: Int = ${bundleWords.creditsPerBlock}
  public static let proposalPlans: [String] = [${list(bundleWords.proposalPlans)}]
}

/// Create an organization's staff "Build for a client" switch (AGL-3952): the plans it comps, where it starts, and the reasons.
public enum ClientCompWords {
  public static let plans: [String] = [${list(clientComp.plans)}]
  public static let defaultPlan = "${clientComp.defaultPlan}"
  public static let defaultReason = "${clientComp.defaultReason}"
  public static let reasons: [String] = [${list(clientComp.reasons)}]
  public static let reasonLabels: [String: String] = ${swiftMap(clientComp.reasonLabels)}
  public static let noteMax: Int = ${clientComp.noteMax}
}

/// One style a new site can start in (\`site-styles.ts\`): its id, its card's words, and its picture's path on the console's origin.
public struct SiteStyle: Equatable, Sendable {
  public let id: String
  public let name: String
  public let blurb: String
  public let preview: String
  public let alt: String
}

/// The styles a new site can start in, in the order a person is shown them; nothing is chosen for them.
public enum SiteStyles {
  public static let all: [SiteStyle] = [
${siteStyles.map((style) => `    SiteStyle(id: ${JSON.stringify(style.id)}, name: ${JSON.stringify(style.name)}, blurb: ${JSON.stringify(style.blurb)}, preview: ${JSON.stringify(style.preview)}, alt: ${JSON.stringify(style.alt)}),`).join('\n')}
  ]
}

/// One of the files Create site takes (\`site-brand-files.ts\`): the host field it fills, its label, how a sentence names it.
public struct SiteBrandSlot: Equatable, Hashable, Sendable {
  public let slot: String
  public let label: String
  public let noun: String
}

/// What Create site's logo fields say and take.
public enum SiteBrandFiles {
  public static let slots: [SiteBrandSlot] = [
${siteBrand.slots.map((entry) => `    SiteBrandSlot(slot: ${JSON.stringify(entry.slot)}, label: ${JSON.stringify(entry.label)}, noun: ${JSON.stringify(entry.noun)}),`).join('\n')}
  ]
  public static let hint = ${JSON.stringify(siteBrand.hint)}
  public static let maxBytes = ${siteBrand.maxBytes}
}

/// Where Choose your starter asks, and how much a search may ask for.
public enum SiteStarterSearch {
  public static let path = ${JSON.stringify(siteStarters.path)}
  public static let title = ${JSON.stringify(siteStarters.title)}
  public static let lede = ${JSON.stringify(siteStarters.lede)}
  public static let wordMax = ${siteStarters.wordMax}
  public static let max = ${siteStarters.searchMax}
}

/// Each release flag as the Remote Config template publishes it.
public enum ReleaseFlagDefaults {
  public static let byKey: [String: ReleaseFlagValue] = [
${Object.entries(releaseFlags).map(([key, v]) => `    "${key}": ReleaseFlagValue(enabled: ${v.enabled}, rolloutPercent: ${v.rolloutPercent}, plans: [${v.plans.map((p) => `"${p}"`).join(', ')}]),`).join('\n')}
  ]
}
`
  const kotlinRows = plans
    .map((plan) => `    "${plan}" to mapOf(${NATIVE_PLAN_FEATURES.map((f) => `"${f}" to ${defaults[plan][f]}`).join(', ')}),`)
    .join('\n')
  const kotlin = `// GENERATED by tools/scripts/generate-native-derived-values.mjs; do not edit.
// The console's checkEntitlement answers for each plan (plan-entitlements.ts).
package com.aglyn.core

/** Each plan's default for the plan features native screens gate on. */
object PlanFeatureDefaults {
  val byPlan: Map<String, Map<String, Boolean>> = mapOf(
${kotlinRows}
  )

  /** The plan an upsell names for a feature: the cheapest one that carries it. */
  val grantedFrom: Map<String, String> = mapOf(${Object.entries(grantedFrom).map(([f, label]) => `"${f}" to "${label}"`).join(', ')})

  /** What a workspace reads where a feature sold only as an add-on would be (its console extension's \`upgradeNotice\`). */
  val addOnNotices: Map<String, String> = mapOf(${Object.entries(addOnNotices).map(([f, text]) => `"${f}" to ${JSON.stringify(text).replace(/\$/g, '\\$')}`).join(', ')})
}

/** The events an A/B test can count as its goal, in the console's picker order. */
object ExperimentGoalEvents {
  val all: List<String> = listOf(${goalEvents.map((e) => `"${e}"`).join(', ')})
}

/** The marketplace's take rate on each plan (\`marketplaceFeePct\`), and the paid plans' rate. */
object MarketplaceFeeDefaults {
  val byPlan: Map<String, Double> = mapOf(${plans.map((plan) => `"${plan}" to ${kotlinDouble(marketplaceFee.byPlan[plan])}`).join(', ')})
  const val paid: Double = ${kotlinDouble(marketplaceFee.paid)}
}

/** A bundle's words (\`describeBundle\`, \`fitBundleAddonsToPlan\`): what the workspace Home's proposed plan reads in one line. */
object BundleWords {
  val kinds: List<String> = listOf(${list(bundleWords.kinds)})
  val toggles: List<String> = listOf(${list(bundleWords.toggles)})
  val tokens: Map<String, String> = ${kotlinMap(bundleWords.tokens)}
  val labels: Map<String, String> = ${kotlinMap(bundleWords.labels)}
  val aiTierNames: Map<String, String> = ${kotlinMap(bundleWords.aiTierNames)}
  val planLabels: Map<String, String> = ${kotlinMap(bundleWords.planLabels)}
  val planMax: Map<String, Map<String, Int>> = ${kotlinMap(bundleWords.planMax, (o) => kotlinMap(o, String))}
  val unitUsd: Map<String, Map<String, Double>> = ${kotlinMap(bundleWords.unitUsd, (o) => kotlinMap(o, kotlinDouble))}
  const val creditsPerBlock: Int = ${bundleWords.creditsPerBlock}
  val proposalPlans: List<String> = listOf(${list(bundleWords.proposalPlans)})
}

/** Create an organization's staff "Build for a client" switch (AGL-3952): the plans it comps, where it starts, and the reasons. */
object ClientCompWords {
  val plans: List<String> = listOf(${list(clientComp.plans)})
  const val defaultPlan = "${clientComp.defaultPlan}"
  const val defaultReason = "${clientComp.defaultReason}"
  val reasons: List<String> = listOf(${list(clientComp.reasons)})
  val reasonLabels: Map<String, String> = ${kotlinMap(clientComp.reasonLabels)}
  const val noteMax: Int = ${clientComp.noteMax}
}

/** One style a new site can start in (\`site-styles.ts\`): its id, its card's words, and its picture's path on the console's origin. */
data class SiteStyle(val id: String, val name: String, val blurb: String, val preview: String, val alt: String)

/** The styles a new site can start in, in the order a person is shown them; nothing is chosen for them. */
object SiteStyles {
  val all: List<SiteStyle> = listOf(
${siteStyles.map((style) => `    SiteStyle(${[style.id, style.name, style.blurb, style.preview, style.alt].map((value) => JSON.stringify(value).replace(/\$/g, '\\$')).join(', ')}),`).join('\n')}
  )
}

/** One of the files Create site takes (\`site-brand-files.ts\`): the host field it fills, its label, how a sentence names it. */
data class SiteBrandSlot(val slot: String, val label: String, val noun: String)

/** What Create site's logo fields say and take. */
object SiteBrandFiles {
  val slots: List<SiteBrandSlot> = listOf(
${siteBrand.slots.map((entry) => `    SiteBrandSlot(${JSON.stringify(entry.slot)}, ${JSON.stringify(entry.label)}, ${JSON.stringify(entry.noun)}),`).join('\n')}
  )
  const val HINT = ${JSON.stringify(siteBrand.hint)}
  const val MAX_BYTES = ${siteBrand.maxBytes}
}

/** Where Choose your starter asks, and how much a search may ask for. */
object SiteStarterSearch {
  const val PATH = ${JSON.stringify(siteStarters.path)}
  const val TITLE = ${JSON.stringify(siteStarters.title)}
  const val LEDE = ${JSON.stringify(siteStarters.lede)}
  const val WORD_MAX = ${siteStarters.wordMax}
  const val MAX = ${siteStarters.searchMax}
}

/** Each release flag as the Remote Config template publishes it. */
object ReleaseFlagDefaults {
  val byKey: Map<String, ReleaseFlagValue> = mapOf(
${Object.entries(releaseFlags).map(([key, v]) => `    "${key}" to ReleaseFlagValue(${v.enabled}, ${v.rolloutPercent}, listOf(${v.plans.map((p) => `"${p}"`).join(', ')})),`).join('\n')}
  )
}
`
  return { [JSON_OUT]: json, [SWIFT_OUT]: swift, [KOTLIN_OUT]: kotlin }
}

const outputs = await build()
let stale = 0
for (const [path, content] of Object.entries(outputs)) {
  const file = join(ROOT, path)
  let current
  try {
    current = readFileSync(file, 'utf8')
  } catch {
    current = null
  }
  if (current === content) {
    console.log(`ok ${path}`)
  } else if (CHECK) {
    console.error(`stale ${path}: run node tools/scripts/generate-native-derived-values.mjs`)
    stale += 1
  } else {
    writeFileSync(file, content)
    console.log(`wrote ${path}`)
  }
}
process.exit(stale ? 1 : 0)
