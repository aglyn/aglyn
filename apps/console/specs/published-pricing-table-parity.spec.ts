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
 * AGL-2469: the code still charges and enforces what `aglyn.com/pricing`
 * publishes.
 *
 * ## Why this file holds a hand-written table when `billing-plan-feature-rows`
 * ## explicitly refuses to
 *
 * That guard derives its expectation from `PLAN_ENTITLEMENTS` because it is
 * checking an INTERNAL list against the source both halves share — a copy
 * there would decay with the thing it watches, which is exactly how
 * `FEATURE_ROWS` rotted to 19 of 34 (AGL-2079).
 *
 * This guard is the opposite shape. The other side of the comparison is
 * **outside the repo**: the marketing pricing table is besigner-published
 * content, served from Firestore, and no build step can read it. So the
 * numbers below are a TRANSCRIPTION of what the public page serves — first
 * fetched **2026-08-19**, re-transcribed row by row from the republish of
 * **2026-09-07** (screen `v0clP6xQl-`, version `zj-21jtrPG`), with the
 * CRM rows taken from version `uMk4E9o739` of **2026-09-11** and the AI rows
 * — the generative door, the credits band, the credits overage rate and the
 * add-on card — from the AGL-2900 republish of **2026-09-14**, and Starter's
 * two AI cells re-transcribed from the AGL-3203 republish of **2026-09-21**
 * (version `ZZkN4U426l`), and the page-view and form rates and bandwidth
 * bands from the AGL-1879 / AGL-3444 republishes of **2026-10-01** (versions
 * `ZqxHI66ATZ`, then `4goVJMQCh9`), and those three with the API bands and
 * the API overage rates from the republish of **2026-10-02** (version
 * `-jejSg7GLa`), and every allowance and metered rate AGL-3469 and AGL-3476
 * moved from the second republish that day (version `qE5PwfZM-K`), and the
 * Site Care card and the Managed sentence from the AGL-3954 republish of
 * **2026-10-19** (version `4OlwBbptBB`), and the generative door ticking on
 * every paid plan and the "AI credits included / mo" row from the AGL-3965
 * republish later that day (version `U6Vbrc6Jr5`, 14:39Z), and the Aglyn AI
 * card's one credit block (AGL-4144) — and their whole job is to be a fixed point that does NOT move when the constants do.
 * Deriving them from `PLAN_ENTITLEMENTS` would make the file assert `x === x`
 * and prove nothing at all.
 *
 * Read the failure accordingly. A red here does not mean the constant is
 * wrong — it means the constant and the published price list have diverged,
 * and someone has to decide which one moves:
 *
 * - the published table is the promise a customer read before paying, so the
 *   default is that the CODE is the thing that drifted;
 * - if the price list genuinely changed, republish the page first and then
 *   update the transcription here, in the same commit as the constant, with
 *   the new fetch date on the row.
 *
 * ⚠️ Pricing is FROZEN for the Sept 1 launch. Until then a divergence is a
 * bug in the code, never a license to edit this fixture.
 *
 * ## Pricing v4 (2026-11-03, AGL-4126) — pinned to the v4 frames
 *
 * The Figma Pricing frames were redrawn for v4 and re-extracted
 * (`tools/marketing/pricing-copy/copy-*.json`), and `tables.json` — what the
 * page is republished from — was regenerated against them with the
 * reconciliation clean. The page now publishes THREE columns of figures, Free,
 * Starter and Pro, and a fourth, Custom (the code's `enterprise`), that
 * publishes none. A price RISE publishes on the page before billing moves
 * (`docs/PRICING_SURFACES.md`), so the Pro column is pinned to the figures
 * those frames carry — $69 / $49, every Business feature, unlimited counts
 * and add-on ceilings, 1,500 API requests at $0.50. Each moved cell says so.
 * Business, Scale, Advanced and Agency are retired:
 * never sold again, their rows kept in `PLAN_ENTITLEMENTS` for the
 * workspaces still on them, and no column on the page, so no figure of
 * theirs is pinned here any more.
 *
 * ## What is deliberately NOT pinned here
 *
 * Enterprise cells. Every one of them reads "Talk to us" / "Custom" on the
 * page, which is a statement that no number is published — pinning
 * `UNLIMITED` against it would be inventing a published claim in order to
 * check it. Enterprise capacity is contractual (`isCustomPricedPlan`).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  METERED_BILLED_RATES_USD,
  METERED_MARKUP,
  METERED_UNIT_RATES_USD,
} from '../utils/usage-metering'
import {
  AI_CREDIT_BLOCK_MONTHLY_USD,
  AI_CREDIT_BLOCK_YEARLY_USD,
  AI_CREDIT_BLOCKS_MAX,
  AI_CREDITS_PER_BLOCK,
  PLAN_ENTITLEMENTS,
  PLAN_PRICING,
  planSellsAiCredits,
  pooledStorageMb,
  RELEASE_FLAGS,
  SELF_SERVE_PLANS,
  SITE_CARE_ADDON_MONTHLY_USD,
  UNLIMITED,
} from '@aglyn/aglyn'
import {
  EMAIL_SENDS_MONTHLY_CAP_BY_PLAN,
  INCLUDED_EMAIL_SENDS_BY_PLAN,
} from '@aglyn/aglyn/app-utils/plan-entitlements'
import type { OrgPlan } from '@aglyn/aglyn'

/**
 * The three columns the public table publishes numbers for, left to right
 * (pricing v4, AGL-4126). Custom (`enterprise`) is the fourth column on the
 * page but publishes no figures.
 */
const PUBLISHED_COLUMNS: OrgPlan[] = ['free', 'starter', 'pro']

type Row = readonly [number, number, number]
type TickRow = readonly [boolean, boolean, boolean]

/** `—` on the page: the row is absent, which for a quota is zero. */
const NONE = 0

function quotaColumn(key: string): number[] {
  return PUBLISHED_COLUMNS.map(
    (plan) =>
      (PLAN_ENTITLEMENTS[plan] as unknown as Record<string, number>)[key],
  )
}

function flagColumn(flag: string): boolean[] {
  return PUBLISHED_COLUMNS.map(
    (plan) =>
      (PLAN_ENTITLEMENTS[plan].features as Record<string, boolean>)[flag],
  )
}

/**
 * `—` on a CRM row. A plan without `features.crm` opens no part of the CRM
 * (2026-09-11, AGL-2851), so the page names no CRM figure for it, whatever
 * band the plan still carries. Unlike `NONE`, this dash is not a zero.
 */
const NO_CRM = '—'

/** A CRM row: the plan's figure where it carries the CRM, a dash where not. */
function crmColumn(key: string): Array<number | typeof NO_CRM> {
  return PUBLISHED_COLUMNS.map((plan) =>
    PLAN_ENTITLEMENTS[plan].features.crm
      ? (PLAN_ENTITLEMENTS[plan] as unknown as Record<string, number>)[key]
      : NO_CRM,
  )
}

describe('AGL-2469 · the published pricing table is still what the code does', () => {
  // ---------------------------------------------------------------------
  // Premise. Every expectation below indexes PLAN_ENTITLEMENTS by a string
  // key, so a rename would yield `undefined` in each cell and the whole file
  // would pass by comparing nothing to nothing. Assert the shape first.
  // ---------------------------------------------------------------------
  describe('premise — the sources exist and have the published shape', () => {
    it('publishes a column for every plan, and the plans are exactly those', () => {
      // Since pricing v4 (AGL-4126) the columns are the plans SOLD, then
      // Custom; the four plans it retired were removed outright (AGL-4245),
      // so there is no plan row without a column.
      expect(Object.keys(PLAN_ENTITLEMENTS).sort()).toEqual(
        [...PUBLISHED_COLUMNS, 'enterprise'].sort(),
      )
      expect(SELF_SERVE_PLANS).toEqual(PUBLISHED_COLUMNS)
      expect(SELF_SERVE_PLANS).toEqual(['free', 'starter', 'pro'])
    })

    it('reads live numbers, not undefined, for every pinned key', () => {
      for (const key of [
        'hostLimit',
        'screensPerHost',
        'storagePerHostMb',
        'bandwidthGb',
        'formSubmissionsPerMonth',
        'contactsPerHost',
        'crmEmailsPerDay',
        'emailSendsPerMonth',
        'managersPerOrg',
        'membersPerHost',
        'datasetsPerOrg',
        'productsPerHost',
        'posRegisters',
      ]) {
        for (const value of quotaColumn(key)) {
          expect(typeof value).toBe('number')
          expect(Number.isNaN(value)).toBe(false)
        }
      }
    })

    it('reads live booleans for every pinned feature flag', () => {
      for (const flag of [
        'customDomain',
        'commerce',
        'crm',
        'apiAccess',
        'ssoEnabled',
      ]) {
        for (const value of flagColumn(flag)) {
          expect(typeof value).toBe('boolean')
        }
      }
    })
  })

  // ---------------------------------------------------------------------
  // "Sites & publishing"
  // ---------------------------------------------------------------------
  describe('Sites & publishing', () => {
    it('Sites (hosts) — 1 · 1 · 3', () => {
      expect(quotaColumn('hostLimit')).toEqual([1, 1, 3] satisfies Row)
    })

    // Pro 100 → Unlimited: pricing v4 (AGL-4126).
    it('Pages per site — 5 · 25 · Unlimited', () => {
      expect(quotaColumn('screensPerHost')).toEqual([5, 25, UNLIMITED] satisfies Row)
    })

    /**
     * THE PAGE CAUGHT UP ON 2026-09-07. Until that republish the code was
     * ahead of the page on both rows, in the same way and for the same reason
     * as the campaign email row below.
     *
     * `storagePerHostMb` and `bandwidthGb` are per-tier bands whose cost was
     * never multiplied against the tier's price. Bandwidth is the largest
     * single line item on every plan above Pro — a GB of it costs $0.413 of
     * weight at Vercel's dearest region, `ESTIMATED_PAGE_TRANSFER_BYTES`
     * divided into a gigabyte and priced at `perPageView`, before the CDN
     * requests the same views make (the bandwidth row below) — and Agency's
     * 20 TB alone was $3,495/month
     * against a $799 subscription at the $0.175 a GB then in force.
     * `tier-margin-floor.spec.ts` carries the model and the resulting figures.
     */
    /**
     * RE-TRANSCRIBED 2026-10-02 from version `qE5PwfZM-K` (AGL-3469): "250
     * MB · 2 GB · 5 GB · 10 GB · 15 GB · 20 GB · 20 GB" — cut so every tier
     * covers its full-use cost plus 30% after Stripe's fee, storage first
     * because the site count multiplies it.
     */
    it('Storage per site — 250 MB · 2 · 5 GB', () => {
      const PUBLISHED: Row = [250, 2048, 5120]
      expect(quotaColumn('storagePerHostMb')).toEqual(PUBLISHED)
    })

    /**
     * The row the page OWES, pinned ahead of its republish (2026-12-07).
     *
     * The row above is what the live page still says: "Storage per site",
     * with the per-site figure. It is true and it misleads. Storage is
     * one allowance for the workspace, the per-site figure times the sites
     * the plan includes (AGL-2075), so Pro holds 15 GB and the page says 5.
     * `tables.json` now generates the row as "Storage, shared across your
     * sites" with the totals below, and
     * `tools/scripts/publish-pricing-pooled-storage-row.mjs` puts it on the
     * page. No allowance moved: the figures are the same bands, stated as
     * the workspace holds them. When the page is republished, the row above
     * is the one to retire.
     */
    it('Storage, shared across your sites — 250 MB · 2 · 15 GB', () => {
      const OWED: Row = [250, 2048, 15360]
      expect(
        PUBLISHED_COLUMNS.map((plan) => pooledStorageMb(PLAN_ENTITLEMENTS[plan])),
      ).toEqual(OWED)
    })

    /**
     * RE-TRANSCRIBED 2026-10-02 from the republish of screen `v0clP6xQl-` to
     * version `qE5PwfZM-K` (AGL-3469; Starter and Pro were 20 and 30 GB at
     * `-jejSg7GLa`): the compare table (cells `C3oFLVp_Ct`,
     * `xyyWBGRcwZ`, `57wlzIAcAq`, `P9rbaJ3Wmd`, `11Bq-jNDQh`, `IjzIRIwOGn`)
     * and the six mobile plan panels (`4pyJAdNqX5`, `eBq4LpeK4g`,
     * `nGHS0TH9oX`, `XXmf0O3gfa`, `1wzSCLDebB`, `Q5xiBvBks3`) read "2 GB · 15
     * GB · 25 GB · 45 GB · 70 GB · 80 GB · 395 GB", and the Scale
     * room-to-grow strip (`1vMwEC7XXV`, `_99Id5AtWv`) reads "70 GB
     * bandwidth".
     *
     * Vercel bills transfer by the decimal GB, production's Firestore is
     * `nam5`, and the analytics beacon runs a function on every view, so an
     * included gigabyte costs $0.63712 and each paid band is the largest
     * multiple of 5 GB the annual price carries at that
     * (`tier-margin-floor.spec.ts` carries the model and the mutations that
     * prove it). Free's band can never be metered, so it is a give.
     */
    it('Bandwidth / mo — 2 · 15 · 25 GB', () => {
      /** What the page says, in GB (version `qE5PwfZM-K`; the v4 frames too). */
      const PUBLISHED: Row = [2, 15, 25]
      expect(quotaColumn('bandwidthGb')).toEqual(PUBLISHED)
    })

    it.each([
      ['Custom domain & SSL', 'customDomain', 1],
      ['Remove Aglyn branding', 'removeBranding', 1],
      ['URL redirects', 'redirects', 1],
      ['Page versioning', 'versioning', 2],
      // From Pro (column index 2) since pricing v4 moved them in from
      // Business (AGL-4126).
      ['Scheduled publishing', 'scheduledPublishing', 2],
      ['Multilingual sites', 'multilingual', 2],
      ['A/B testing', 'abTesting', 2],
    ])(
      '%s — first ✓ at column %#, dashes before it',
      (_label, flag, firstTick) => {
        const published: TickRow = PUBLISHED_COLUMNS.map(
          (_plan, index) => index >= (firstTick as number),
        ) as unknown as TickRow
        expect(flagColumn(flag as string)).toEqual(published)
      },
    )

    /**
     * "Reusable components" — 1 · ✓ · ✓ (AGL-3615). Free's cell
     * was "—" while components were a Starter feature; Free now saves one per
     * site, and `tools/scripts/publish-pricing-free-component-cell.mjs` sets
     * the cell to "1" on version `oKpP7e6UeG`. A tick is an unlimited
     * allowance, which every paid plan keeps, and the flag that says so.
     */
    it('Reusable components — 1 · ✓ · ✓', () => {
      const [free, ...paid] = quotaColumn('componentsPerHost')
      expect(free).toBe(1)
      expect(flagColumn('reusableComponents')[0]).toBeFalsy()
      for (const value of paid) expect(value).toBe(UNLIMITED)
      expect(flagColumn('reusableComponents').slice(1)).toEqual(paid.map(() => true))
    })
  })

  // ---------------------------------------------------------------------
  // "Team". The page renders seats as "included · max N".
  // ---------------------------------------------------------------------
  describe('Team', () => {
    // Re-transcribed 2026-10-02 from version `qE5PwfZM-K` (AGL-3469): the
    // included seats start small so buying more is a real choice; the
    // maxima did not move.
    // Pro's ceiling is lifted by pricing v4 (AGL-4126): "3 · unlimited".
    it('Team seats — 1 · 2·5 · 3·unlimited', () => {
      expect(quotaColumn('managersPerOrg')).toEqual([1, 2, 3] satisfies Row)
      expect(quotaColumn('maxManagersPerOrg')).toEqual([1, 5, UNLIMITED] satisfies Row)
    })

    it('Site collaborators — 1 · 2·10 · 3·unlimited', () => {
      expect(quotaColumn('membersPerHost')).toEqual([1, 2, 3] satisfies Row)
      expect(quotaColumn('maxMembersPerHost')).toEqual([1, 10, UNLIMITED] satisfies Row)
    })

    // Custom only since pricing v4: Agency, the one plan below it that
    // carried white-label, is retired (AGL-4126).
    it('White-label — Custom only', () => {
      expect(flagColumn('whiteLabel')).toEqual([false, false, false] satisfies TickRow)
      expect(PLAN_ENTITLEMENTS.enterprise.features.whiteLabel).toBe(true)
    })

    it('Single sign-on — Custom only', () => {
      expect(flagColumn('ssoEnabled')).toEqual([false, false, false] satisfies TickRow)
      expect(PLAN_ENTITLEMENTS.enterprise.features.ssoEnabled).toBe(true)
    })
  })

  // ---------------------------------------------------------------------
  // "Content & data"
  // ---------------------------------------------------------------------
  describe('Content & data', () => {
    // Pro's ceiling is lifted by pricing v4 (AGL-4126): "5 · unlimited".
    it('Datasets — — · 2·10 · 5·unlimited', () => {
      expect(quotaColumn('datasetsPerOrg')).toEqual([NONE, 2, 5] satisfies Row)
      expect(quotaColumn('maxDatasetsPerOrg')).toEqual([NONE, 10, UNLIMITED] satisfies Row)
    })

    // Pro 10k → Unlimited: pricing v4 (AGL-4126). Same for the three rows
    // below it.
    it('Records per dataset — — · 1k · Unlimited', () => {
      expect(quotaColumn('recordsPerDataset')).toEqual([NONE, 1000, UNLIMITED] satisfies Row)
    })

    it('Variables per site — 3 · 25 · Unlimited', () => {
      expect(quotaColumn('variablesPerHost')).toEqual([3, 25, UNLIMITED] satisfies Row)
    })

    it('Functions per site — 1 · 10 · Unlimited', () => {
      expect(quotaColumn('functionsPerHost')).toEqual([1, 10, UNLIMITED] satisfies Row)
    })

    it('Workflows per site — — · 3 · Unlimited', () => {
      expect(quotaColumn('workflowsPerHost')).toEqual([NONE, 3, UNLIMITED] satisfies Row)
    })

    it('Workflow runs / mo — — · 500 · 5k', () => {
      expect(quotaColumn('workflowRunsPerMonth')).toEqual([NONE, 500, 5000] satisfies Row)
    })

    /**
     * Agency's cell changed KIND when the code bounded it — "Unlimited"
     * became a number — and since 2026-09-07 the page carries the number,
     * under a row relabeled "per site".
     *
     * This band is per HOST and `meteredIncludedAllowance` expands it by
     * `hostLimit`, so at Agency's 100 hosts an unbounded figure was not
     * merely large — it made the tier's whole cost model unbounded, and an
     * unbounded term reads as ZERO in any analysis that scores an absent band
     * as nothing. It was the biggest thing nobody was counting.
     *
     * Bounding it is safe because Agency METERS: `meteredInfraPassThrough` is
     * true, so submissions past the band bill at the pass-through rate rather
     * than being refused, and a merchant's lead form does not stop working at
     * the band. Re-transcribed 2026-10-02 from version `qE5PwfZM-K`
     * (AGL-3469).
     */
    /**
     * Added above form submissions on 2026-10-06 (AGL-3597), version
     * `oKpP7e6UeG`: a saved form per site was a 500 ceiling on every paid
     * plan and none on Free, sold as a feature it never was.
     */
    // Pro 25 → Unlimited: pricing v4 (AGL-4126).
    it('Saved forms per site — 1 · 5 · Unlimited', () => {
      const PUBLISHED: Row = [1, 5, UNLIMITED]
      expect(quotaColumn('formsPerHost')).toEqual(PUBLISHED)
    })

    it('Form submissions / mo, per site — 20 · 200 · 1k', () => {
      const PUBLISHED: Row = [20, 200, 1000]
      expect(quotaColumn('formSubmissionsPerMonth')).toEqual(PUBLISHED)
      // Every self-serve cell is a finite number, which is the property the
      // cost model needs; only Custom's "Talk to us" is unbounded.
      for (const value of PUBLISHED) expect(Number.isFinite(value)).toBe(true)
      // Metered on every paid plan, so the bound bills rather than refuses.
      for (const plan of PUBLISHED_COLUMNS.slice(1)) {
        expect(PLAN_PRICING[plan].meteredInfraPassThrough).toBe(true)
      }
    })

    /**
     * The row the page called "Contacts included" until 2026-09-07 and now
     * calls "CRM records included (contacts, companies & deals)". The band
     * kept its `contactsPerHost` key and its numbers and counts three
     * collections — the 2026-09-05 decision, AGL-2611 — and the republish
     * brought the page onto the code's figures.
     *
     * Contacts are priced at `perContactMonth` of $0.0002, so the included
     * audience alone cost $20 at Business, $100 at Scale and $200 at Advanced
     * — 14%, 40% and 50% of the subscription — from the one term nobody
     * counted, because an audience is not infrastructure. On Agency it was
     * `UNLIMITED`, which made the tier's cost model unbounded on a second
     * axis after form submissions were closed.
     *
     * Bounding Agency's band required moving `extraContactsUsdPer1k` off
     * `null` in the same change, and the two are pinned together in the
     * `prices` block below. That rate is what makes the bound METER rather
     * than wall: without it `checkCrmRecordsQuota` refuses past the band.
     */
    it('CRM records included — — · 1k · 10k', () => {
      const PUBLISHED = [NO_CRM, 1000, 10000]
      expect(crmColumn('contactsPerHost')).toEqual(PUBLISHED)
      // Every band is finite, the one Free keeps included, which is the
      // property the cost model needs; only Custom's "Talk to us" is
      // unbounded.
      for (const value of quotaColumn('contactsPerHost')) {
        expect(Number.isFinite(value)).toBe(true)
      }
    })

    it("Free's records cell is the CRM it cannot open, not a band of zero", () => {
      // The page dashes the cell because Free opens no CRM for the band to
      // fill. The band itself still holds: people a Free site's forms capture
      // count against a hard 100-record wall with no rate past it. Reading
      // the dash as a zero and "fixing" the entitlement to match would move
      // enforcement that no pricing decision moved.
      expect(PLAN_ENTITLEMENTS.free.features.crm).toBe(false)
      expect(PLAN_ENTITLEMENTS.free.contactsPerHost).toBe(100)
      expect(PLAN_PRICING.free.extraContactsUsdPer1k).toBeNull()
    })

    /**
     * THE CRM ROW AND ONE-TO-ONE EMAIL, BELOW THE RECORDS BAND.
     *
     * The CRM (contacts, leads, companies, deals and tasks) is included from
     * Starter rather than Pro: the field prices a CRM seat at $14–25 a month,
     * so Starter with the CRM included is the competitive entry, and gating
     * a tier higher hands the small-business buyer to a free CRM elsewhere.
     * The Starter card sells this where it used to sell 500 campaign emails.
     *
     * The CRM is paid-only (2026-09-11, AGL-2851): a Free workspace opens no
     * part of it, Leads included. So the page carries one CRM row, with a
     * dash for Free there and on the records band above it, transcribed from
     * screen `v0clP6xQl-` version `uMk4E9o739` (AGL-2831).
     *
     * One-to-one email is a hard daily pace per organization with no overage
     * rate on any tier — `checkCrmEmailQuota` refuses the send past it — set
     * at the count where every plan holds an 80% CRM-axis margin at its
     * annual price with the whole day spent (`tier-margin-floor.spec.ts`),
     * not at a usability figure.
     */
    describe('CRM: contacts, leads, companies, deals & tasks — — · ✓ from Starter', () => {
      const PUBLISHED = [NO_CRM, '✓', '✓']

      it('ticks exactly the plans that carry `features.crm`', () => {
        expect(flagColumn('crm').map((crm) => (crm ? '✓' : NO_CRM))).toEqual(
          PUBLISHED,
        )
        expect(PLAN_ENTITLEMENTS.enterprise.features.crm).toBe(true)
      })

      it('dashes both CRM rows on the same plans', () => {
        // One rule renders the two rows: a plan without `features.crm` names
        // no CRM figure. A plan that gains or loses the CRM moves both.
        expect(crmColumn('contactsPerHost').map((cell) => cell === NO_CRM)).toEqual(
          flagColumn('crm').map((crm) => !crm),
        )
      })

      it('ticks a CRM a paying workspace can open, because the CRM is released', () => {
        // With the CRM's release flag off by default, no workspace would
        // reach the CRM and every tick in this row would promise a locked
        // section (AGL-2772).
        expect(
          RELEASE_FLAGS.find((flag) => flag.key === 'release_crm')
            ?.defaultEnabled,
        ).toBe(true)
      })
    })

    /**
     * CODE AHEAD OF THE PAGE (AGL-4227): every email a plan's sites send in a
     * month — Free's hard 300, Starter's billed 1,000, Pro's 2,500. The
     * generator emits the row (declared missing from the frame until the page
     * session publishes it); this pins the catalog figures the page will
     * carry, so the page's transcription replaces the expectation when it
     * lands.
     */
    it('Emails included / mo — 300 · 1,000 · 2,500 (code ahead of the page)', () => {
      const CODE_AHEAD = [300, 1000, 2500]
      expect(
        PUBLISHED_COLUMNS.map(
          (plan) =>
            EMAIL_SENDS_MONTHLY_CAP_BY_PLAN[plan] ??
            INCLUDED_EMAIL_SENDS_BY_PLAN[plan] ??
            PLAN_ENTITLEMENTS[plan].emailSendsPerMonth,
        ),
      ).toEqual(CODE_AHEAD)
    })

    it('One-to-one emails / day — — · 35 · 150', () => {
      // Starter re-transcribed 2026-10-02 from version `qE5PwfZM-K` (AGL-3469).
      expect(quotaColumn('crmEmailsPerDay')).toEqual([NONE, 35, 150] satisfies Row)
      // Free's dash is a refusal at zero, not an absent row: a per-org
      // `features.crm` grant does not send until this is raised beside it.
      expect(PLAN_ENTITLEMENTS.free.crmEmailsPerDay).toBe(0)
    })

    /**
     * THE PAGE CAUGHT UP ON 2026-09-07. The row now reads "Campaign emails
     * / mo" and carries the code's bands, and the plan cards and room-to-grow
     * strips quote the same figures — Business "25,000 campaign emails/mo",
     * Scale "40,000", Advanced "65,000", Agency "130,000", Enterprise
     * "campaign email volume by agreement". Until that republish this was the
     * one row where the two sides were pinned apart on purpose, with the gap
     * named, because a transcription is only worth anything if it was
     * transcribed.
     *
     * The code had moved beneath the old page in two separate steps.
     *
     * Email sending is priced: our cost is $0.90 per 1,000 delivered
     * messages, and against the old bands that ran 28-36% of the subscription
     * at Business and above. The included bands came down to land every
     * changed tier near 15%, and an overage rate went on beside them.
     *
     * Then campaign email moved UP to Pro. A site that may send campaigns
     * needs its own verified provider sending domain, and provisioning one is
     * a per-site operational cost; holding the allowance at 0 on Starter
     * keeps that cost attached to the tiers that carry it. Starter's column
     * therefore reads as a dash, exactly like Free's.
     *
     * No CHARGED price moved in either step — Starter $25, Business $139,
     * Scale $249, Advanced $399 and Agency $799 were untouched, which is what
     * kept both inside the Sept 1 freeze.
     */
    describe('Campaign emails / mo — the page carries the code\'s bands', () => {
      /**
       * What the page says, per column, and what the code bills against —
       * re-transcribed 2026-10-02 from version `qE5PwfZM-K` (AGL-3469).
       */
      const PUBLISHED = [NONE, NONE, 2500] satisfies Row

      it('— · — · 2,500', () => {
        expect(quotaColumn('emailSendsPerMonth')).toEqual(PUBLISHED)
      })

      it('Starter is a dash, not a smaller number', () => {
        // A reduced band still sells the feature; zero is the feature not
        // being sold, and `reserveCampaignEmailSends` refuses every campaign
        // against it. Pro is where campaign email starts: its email COGS was
        // 8% of its price, which is the band the reduction was aiming at.
        expect(PUBLISHED[1]).toBe(0)
        for (let column = 2; column < PUBLISHED.length; column += 1) {
          expect(`col${column}: ${PUBLISHED[column] > 0}`).toBe(
            `col${column}: true`,
          )
        }
      })

      it('no CHARGED price moved with the email change itself', () => {
        // The allowance reduction is separable from the price moves that came
        // after it: Pro's $69 is pricing v4's (AGL-4126), with its own
        // reasoning, pinned in the `prices` block below.
        expect(
          PUBLISHED_COLUMNS.map((plan) => PLAN_PRICING[plan].basePriceMonthlyUsd),
        ).toEqual([0, 25, 69])
      })
    })

    /**
     * Sending identity is a row of its own, beside the campaign band rather
     * than beside "Custom domain & SSL", which is the site's public web
     * address and authorizes nothing about mail. The page carries it (screen
     * `v0clP6xQl-`, row `Kg15_-jaFq` on version `uMk4E9o739`) and so do the
     * four responsive frames (AGL-2679): — · — · ✓ from Pro.
     */
    describe('Send email from your own domain — — · — · ✓ from Pro', () => {
      it('starts at Pro, and Free and Starter do not carry it', () => {
        expect(flagColumn('customSendingDomain')).toEqual([false, false, true])
      })

      it('is a strictly wider grant than white-label, which has not moved', () => {
        // The point of the carve-out. `whiteLabel` replaces the Aglyn brand
        // everywhere and is still Custom's alone among the plans sold; if this
        // assertion ever fails, the sending gate was widened by widening the
        // brand gate, which hands Pro a set of unrelated features.
        expect(flagColumn('whiteLabel')).toEqual([false, false, false])
        expect(PLAN_ENTITLEMENTS.enterprise.features.whiteLabel).toBe(true)
      })

      it('no CHARGED price moved with it', () => {
        // Adding an inclusion is not a repricing. Pro's $69 is pricing v4's
        // (AGL-4126), pinned in the `prices` block.
        expect(
          PUBLISHED_COLUMNS.map((plan) => PLAN_PRICING[plan].basePriceMonthlyUsd),
        ).toEqual([0, 25, 69])
      })
    })

    it.each([
      ['Actions builder', 'actions', 2],
      ['Appointment bookings', 'bookings', 1],
      ['Video & file uploads', 'videoMedia', 2],
    ])('%s — first ✓ at column %#', (_label, flag, firstTick) => {
      const published = PUBLISHED_COLUMNS.map(
        (_plan, index) => index >= (firstTick as number),
      )
      expect(flagColumn(flag as string)).toEqual(published)
    })
  })

  // ---------------------------------------------------------------------
  // "Commerce"
  // ---------------------------------------------------------------------
  describe('Commerce', () => {
    // Pro 2,500 → Unlimited: pricing v4 (AGL-4126).
    it('Products per site — — · 100 · Unlimited', () => {
      expect(quotaColumn('productsPerHost')).toEqual([NONE, 100, UNLIMITED] satisfies Row)
    })

    it('POS registers per site — — · — · 1', () => {
      expect(quotaColumn('posRegisters')).toEqual([NONE, NONE, 1] satisfies Row)
    })

    /**
     * The per-sale fee ladder came down on 2026-11-24 (AGL-4245) and the page
     * printed it on 2026-11-25: Starter 3% / 1%, Pro 1% / 0%. Custom's "0%" is
     * a fixed fee rather than a band, and the page prints it.
     */
    it('Digital transaction fee — — · 3% · 1% · Custom 0%', () => {
      expect(quotaColumn('transactionFeeDigitalPct')).toEqual([0, 3, 1] satisfies Row)
      expect(PLAN_ENTITLEMENTS.enterprise.transactionFeeDigitalPct).toBe(0)
    })

    it('Physical transaction fee — — · 1% · 0% · Custom 0%', () => {
      expect(quotaColumn('transactionFeePhysicalPct')).toEqual([0, 1, 0] satisfies Row)
      expect(PLAN_ENTITLEMENTS.enterprise.transactionFeePhysicalPct).toBe(0)
    })

    it.each([
      ['Online store', 'commerce', 1],
      ['Product reviews', 'productReviews', 2],
      ['Abandoned cart recovery', 'abandonedCart', 2],
      ['Commerce analytics', 'commerceAnalytics', 2],
      // From Pro since pricing v4 moved them in from Business (AGL-4126).
      ['Subscriptions & memberships', 'storefrontSubscriptions', 2],
      ['Gift cards', 'giftCards', 2],
      ['Content gating', 'contentGating', 2],
    ])('%s — first ✓ at column %#', (_label, flag, firstTick) => {
      const published = PUBLISHED_COLUMNS.map(
        (_plan, index) => index >= (firstTick as number),
      )
      expect(flagColumn(flag as string)).toEqual(published)
    })
  })

  // ---------------------------------------------------------------------
  // "Marketing & analytics" and "Developer & API"
  // ---------------------------------------------------------------------
  describe('Marketing, analytics, developer', () => {
    it('Interactions — ✓ on every plan', () => {
      expect(flagColumn('interactions')).toEqual(
        PUBLISHED_COLUMNS.map(() => true),
      )
      expect(PLAN_ENTITLEMENTS.enterprise.features.interactions).toBe(true)
    })

    it.each([
      ['Announcement bar & popups', 'marketingOverlays', 1],
      // Column 0 = Free as of 2026-08-26 (AGL-1152). This row is the reason
      // the feature matrix is now a tracked document: it was published here
      // and drawn in Figma while no pricing document recorded the gate at all.
      ['CDN & responsive images', 'mediaCdn', 0],
      // Column 1 = Starter since AGL-3207, re-transcribed from the republish
      // of 2026-09-21 (version `5F_18IZmi9`). AGL-3203 sold Starter a
      // 750-credit band while both AI doors were shut, so the tier was the
      // only row on the ladder with a band it could not spend; opening the
      // guided rung is what made the band deliverable.
      ['AI assist', 'aiAssist', 1],
      ['Per-page analytics', 'screenAnalytics', 2],
      ['Sell on the marketplace', 'marketplaceSelling', 2],
      ['Site export & backup', 'siteExport', 2],
      // From Pro since pricing v4 moved them in from Business (AGL-4126).
      ['Webhooks', 'webhooks', 2],
    ])('%s — first ✓ at column %#', (_label, flag, firstTick) => {
      const published = PUBLISHED_COLUMNS.map(
        (_plan, index) => index >= (firstTick as number),
      )
      expect(flagColumn(flag as string)).toEqual(published)
    })

    /**
     * CODE AHEAD OF THE PAGE (AGL-4226). Starter carries the API from its
     * release; the page publishes the tick after billing for it is live (a
     * band going up publishes after billing — `docs/PRICING_SURFACES.md`).
     * The page reads first ✓ at column 2 (Pro) until then. Asserted as the
     * one cell that differs, so no other drift on the row can hide here; when
     * the page republishes, fold this back into the table above at column 1.
     */
    it('API access — first ✓ at column 1 in code; the page still reads column 2', () => {
      const PUBLISHED = PUBLISHED_COLUMNS.map((_plan, index) => index >= 2)
      const CODE_AHEAD = PUBLISHED_COLUMNS.map((_plan, index) => index >= 1)
      expect(flagColumn('apiAccess')).toEqual(CODE_AHEAD)
      expect(
        PUBLISHED_COLUMNS.filter((_plan, index) => PUBLISHED[index] !== CODE_AHEAD[index]),
      ).toEqual(['starter'])
    })

    /**
     * THE PAGE CAUGHT UP ON 2026-10-02 (AGL-3444). Every `/v1` request is a
     * function invocation behind a CDN request that reads, writes and answers
     * — $0.117 per 1,000 at Vercel's dearest region and nam5 where it was
     * priced at $0.002 — so each API band was cut to the dollars it was sized
     * to cost. Version `-jejSg7GLa` read "1.5k / mo" for Business in the
     * compare table and the mobile panels.
     */
    // Pro carries Business's 1.5k since pricing v4 moved the API in (AGL-4126);
    // the v4 frames read "1.5k / mo" in Pro's column.
    // CODE AHEAD OF THE PAGE (AGL-4226): Starter's 500 publishes after
    // billing is live; the page reads "—" in Starter's column until then.
    it('API access — — · 500 · 1.5k per month in code; the page still reads — · — · 1.5k', () => {
      const PUBLISHED: Row = [NONE, NONE, 1500]
      const CODE_AHEAD: Row = [NONE, 500, 1500]
      expect(quotaColumn('apiRequestsPerMonth')).toEqual(CODE_AHEAD)
      expect([PUBLISHED[0], PUBLISHED[2]]).toEqual([CODE_AHEAD[0], CODE_AHEAD[2]])
    })

    /**
     * THE GENERATIVE DOOR (AGL-2900, AGL-3965). ONE POOL since AGL-3965:
     * every paid plan's included credits pay for generation, so the cell is a
     * tick on every paid plan and on Custom, and "300 credits" on Free —
     * whose band is the taste. The page printed "add-on" on the paid plans
     * until the AGL-3965 republish of **2026-10-19** (version `U6Vbrc6Jr5`),
     * published page first, before this merged; this pins the cells that
     * page states.
     */
    describe('Aglyn AI: generate pages, emails, campaigns, products and more', () => {
      it('300 credits · ✓ · ✓ · ✓ — Free generates against its taste, every paid plan against its own credits', () => {
        const PUBLISHED = ['300 credits', '✓', '✓']
        expect(
          PUBLISHED_COLUMNS.map((plan) =>
            !PLAN_ENTITLEMENTS[plan].features.aiGenerative
              ? '—'
              : plan === 'free'
                ? `${PLAN_ENTITLEMENTS[plan].assistCreditsPerMonth} credits`
                : '✓',
          ),
        ).toEqual(PUBLISHED)
        expect(PLAN_ENTITLEMENTS.enterprise.features.aiGenerative).toBe(true)
      })
    })

    /**
     * THE AI CREDITS BAND (AGL-2900), Starter's cell re-transcribed from the
     * AGL-3203 republish of **2026-09-21** (screen `v0clP6xQl-`, version
     * `ZZkN4U426l`).
     *
     * Starter banded at 0 while Free's is 300, so this column published a
     * PAYING plan including fewer AI credits than the free one — on the one
     * row a visitor reads straight down. AGL-3203 set Starter to 750, and the
     * page now serves it on the compare table and in the Starter plan panel.
     *
     * Relabeled "AI credits included / mo" by AGL-3965: the figure is the
     * plan's own band, the one pool every AI action draws on, and the Aglyn
     * AI credit blocks add on top of it (AGL-4144).
     */
    it('AI credits included / mo — 300 · 750 · 2.75k', () => {
      const PUBLISHED: Row = [300, 750, 2750]
      expect(quotaColumn('assistCreditsPerMonth')).toEqual(PUBLISHED)
      // The decision this row records: the first PAID rung must not include
      // less of an axis than the free one.
      expect(PUBLISHED[1]).toBeGreaterThan(PUBLISHED[0])
    })
  })

  // ---------------------------------------------------------------------
  // Headline prices and the add-on rate table.
  // ---------------------------------------------------------------------
  describe('prices', () => {
    /**
     * ONE CHARGED PRICE MOVED, AND THE PAGE HAS CAUGHT UP.
     *
     * This is the row the header's freeze warning is about, so it is worth
     * being exact: Agency $799 -> $1,299 monthly and $649 -> $1,055 annual.
     * Six of the seven columns are untouched.
     *
     * Agency included 100 hosts, 20 TB of bandwidth and an UNBOUNDED
     * form-submission band against $799. It was simultaneously the worst
     * margin on the ladder and the most underpriced against the field: Duda
     * charges ~$1,396-1,493/mo for 100 sites, BigCommerce Enterprise starts
     * at $1,499, Shopify Plus at $2,300. $1,299 still undercuts all three.
     *
     * STRIPE CHARGES THIS. `aglyn_agency_v2` is $1,299/month and
     * `_yearly` is $12,588 — new price objects, since a Stripe price is
     * immutable and the $799 pair is archived. `STRIPE_PRICE_AGENCY` and
     * `STRIPE_PRICE_AGENCY_YEARLY` name the new ids.
     *
     * The page was republished on 2026-08-31 and now quotes $1,299 monthly and
     * $1,049 annual. It trailed the charge for a while, which is the more
     * urgent direction of the two — a page quoting less than checkout takes
     * is a price a customer can point at.
     *
     * Getting it there needed an UNPUBLISH and republish, not a save: an
     * in-place edit to an already-published version never moves the version
     * pointer, and only a pointer move busts the `tenant-data:{hostId}`
     * document cache the render reads through. A saved edit therefore
     * regenerates the page on schedule and re-reads the same cached document
     * forever.
     *
     * The SEO description is a SEVENTH surface and it quoted the price too —
     * `<meta name="description">`, `og:` and `twitter:` all carried "$0 to
     * $799/mo" while the body was already correct. Nothing in CI can see it.
     * `docs/PRICING_SURFACES.md` lists them all.
     */
    /**
     * PRO'S PRICE ROSE IN PRICING V4 (2026-11-03, AGL-4126): $56 → $69 a month
     * and $39 → $49 billed yearly ($588 a year), live Stripe prices
     * `aglyn_pro_v4` and `aglyn_pro_v4_yearly`. A rise publishes on the page
     * BEFORE billing moves, so PUBLISHED carries the v4 figure the v4 frames
     * and `tables.json` carry ("$69 /mo", "$49/mo billed yearly").
     *
     * Agency's $1,299 above is history since pricing v4: Agency is retired
     * and the page publishes no column for it, so it is no longer pinned.
     */
    it('monthly — the page and the code agree on every column', () => {
      // PUBLISHED is transcribed BY HAND from the page and is the whole value
      // of this case: nothing in CI can read that page, so a divergence is
      // only ever visible as a difference between these two rows.
      const PUBLISHED: Row = [0, 25, 69]
      const CODE: Row = [0, 25, 69]
      expect(
        PUBLISHED_COLUMNS.map((plan) => PLAN_PRICING[plan].basePriceMonthlyUsd),
      ).toEqual(CODE)
      expect(
        PUBLISHED_COLUMNS.map((plan, column) => [plan, PUBLISHED[column], CODE[column]])
          .filter(([, was, now]) => was !== now),
      ).toEqual([])
    })

    it('annual, per month — the page and the code agree there too', () => {
      const PUBLISHED: Row = [0, 16, 49]
      const CODE: Row = [0, 16, 49]
      expect(
        PUBLISHED_COLUMNS.map(
          (plan) => PLAN_PRICING[plan].basePriceAnnualMonthlyUsd,
        ),
      ).toEqual(CODE)
      expect(
        PUBLISHED_COLUMNS.map((plan, column) => [plan, PUBLISHED[column], CODE[column]])
          .filter(([, was, now]) => was !== now),
      ).toEqual([])
      // Pro's $49/mo is $588 a year, which is what the live Stripe yearly
      // price `aglyn_pro_v4_yearly` charges — the constant every surface
      // quotes has to be the one Stripe bills, and Stripe prices are
      // immutable.
      expect(PLAN_PRICING.pro.basePriceAnnualMonthlyUsd * 12).toBe(588)
    })

    it('Enterprise publishes no list price — the card reads "Custom"', () => {
      expect(PLAN_PRICING.enterprise.basePriceMonthlyUsd).toBe(0)
      expect(PLAN_PRICING.enterprise.extraHostMonthlyUsd).toBeNull()
    })

    /**
     * The add-on table's first column is Starter — the page states "The Free
     * plan has no paid add-ons", which is `null` on every rate here.
     */
    const PAID = PUBLISHED_COLUMNS.slice(1)

    it('Free buys no add-ons', () => {
      const free = PLAN_PRICING.free
      expect([
        free.extraHostMonthlyUsd,
        free.extraSeatMonthlyUsd,
        free.extraCollaboratorMonthlyUsd,
        free.extraDatasetMonthlyUsd,
        free.extraDataGbMonthlyUsd,
        free.extraApiRequestsUsdPer1k,
        free.extraContactsUsdPer1k,
        free.extraAssistCreditsUsdPer1k,
      ]).toEqual([null, null, null, null, null, null, null, null])
      // …and no Aglyn AI credit block (AGL-4144).
      expect(planSellsAiCredits('free')).toBe(false)
    })

    /**
     * A flat $20 on every tier, Starter included, not a ladder that descends
     * and not a rate below the base ladder's own steps. Storage and form
     * submissions are per-HOST bands, so an extra host adds that tier's bands
     * to the org's included allowance, which rules out a descending ladder;
     * and with no cap on extras, a rate under every rung's step ($8.57 to $16
     * per included host on annual prices) made a plan plus extras cheaper
     * than the next plan at every count, so the rate sits above the steepest
     * step on both billing intervals (2026-09-20).
     */
    // CODE AHEAD OF THE PAGE (AGL-4227): Starter's extra site is $25 in the
    // catalog, a price going UP, which publishes on the page first; the
    // console charges and quotes $20 until the $25 Stripe price exists.
    it('Extra site, per month — $25 · $20 in code; the page still reads $20 · $20', () => {
      const PUBLISHED = [20, 20]
      const CODE_AHEAD = [25, 20]
      expect(PAID.map((p) => PLAN_PRICING[p].extraHostMonthlyUsd)).toEqual(CODE_AHEAD)
      expect(PUBLISHED[1]).toBe(CODE_AHEAD[1])
    })

    it('Extra team seat, per month — $5 · $4', () => {
      expect(PAID.map((p) => PLAN_PRICING[p].extraSeatMonthlyUsd)).toEqual([5, 4])
    })

    it('Extra site collaborator, per month — $3 · $2', () => {
      expect(PAID.map((p) => PLAN_PRICING[p].extraCollaboratorMonthlyUsd)).toEqual([3, 2])
    })

    it('Extra dataset, per month — $2 · $2', () => {
      expect(PAID.map((p) => PLAN_PRICING[p].extraDatasetMonthlyUsd)).toEqual([2, 2])
    })

    /**
     * $0.36 is the 50% retail floor against a `dataStoragePerGbMonth` cost
     * of $0.18 — the rate `checkDataStorageQuota` bills and the figure the
     * page carries. $0.25 was a 28% line margin, close enough to the
     * infrastructure pass-through's 23% that a retail add-on and a cost
     * pass-through looked like the same kind of number while being sold as
     * opposites.
     *
     * ⛔ This is the DATASET add-on line, not the metered storage
     * pass-through: `/pricing` carries two per-GB-month figures and the other
     * one, $0.0349, is correct and must not be touched.
     */
    it('Extra dataset storage, per GB-month — $0.36 on every paid plan', () => {
      const PUBLISHED = [0.36, 0.36]
      expect(PAID.map((p) => PLAN_PRICING[p].extraDataGbMonthlyUsd)).toEqual(
        PUBLISHED,
      )
      // Both halves of the reason, so a future editor cannot restore $0.25
      // without seeing what it costs.
      expect((0.25 - 0.18) / 0.25).toBeLessThan(0.5)
      expect((0.36 - 0.18) / 0.36).toBeGreaterThanOrEqual(0.5)
    })

    /**
     * THE PAGE CAUGHT UP ON 2026-10-02 (AGL-3444, version `-jejSg7GLa`). At
     * $0.117 per 1,000 requests of cost, the 50% retail floor is $0.234, so
     * Advanced's $0.20 and Agency's $0.15 rose to $0.25.
     */
    // Pro carries Business's $0.50 since pricing v4 moved the API and its
    // band in (AGL-4126).
    // CODE AHEAD OF THE PAGE (AGL-4226): Starter bills overage from its
    // release; the page states the rate after billing is live.
    it('API requests per 1,000 over limit — $3.00 · $0.50 in code; the page still reads — · $0.50', () => {
      const PUBLISHED = [null, 0.5]
      const CODE_AHEAD = [3, 0.5]
      expect(PAID.map((p) => PLAN_PRICING[p].extraApiRequestsUsdPer1k)).toEqual(CODE_AHEAD)
      expect(PUBLISHED[1]).toBe(CODE_AHEAD[1])
    })

    /**
     * THE PAGE CAUGHT UP ON 2026-09-07. The row now reads "CRM records, per
     * 1,000 over the included band", Advanced carries $0.40 and Agency's em
     * dash has become a rate.
     *
     * Advanced's $0.25 was the last step of a ladder that descended past its
     * own cost floor: `ORG_COGS_UNIT_RATES_USD.perContactMonth` is $0.0002,
     * which is $0.20 per 1,000, so the old rate carried a 20% line margin —
     * thinner than the 23% the infrastructure pass-through earns by
     * construction, on a line sold as a retail price rather than as cost
     * recovery. It is floored at $0.40, the same figure Scale carries.
     *
     * Agency's em dash was right while its `contactsPerHost` was UNLIMITED
     * (AGL-2482): an overage rate there advertised a fee that could not be
     * charged — `Math.max(0, used - Infinity)` is 0 at every usage level.
     * The band is finite now, so the rate is real.
     */
    it('CRM records per 1,000 over band — $1 · $0.75', () => {
      const PUBLISHED = [1, 0.75]
      expect(PAID.map((p) => PLAN_PRICING[p].extraContactsUsdPer1k)).toEqual(
        PUBLISHED,
      )
      /*
       * Agency's rate is the second half of bounding its band rather than a
       * separate decision.
       *
       * This row has been wrong in both directions. It shipped $0.20 against
       * an `UNLIMITED` band — a fee that could not be charged, since
       * `Math.max(0, used - Infinity)` is 0 at every usage level (AGL-2439) —
       * and was corrected to `null`. A finite band with a null rate is the
       * mirror image: usage past a bound that is silently free, so the bound
       * achieves nothing. The pair is only ever correct together.
       */
      // Agency was removed with the other retired plans (AGL-4245); the pair
      // is held on every plan that publishes a rate.
      for (const plan of PUBLISHED_COLUMNS.filter((p) => p !== 'free')) {
        expect(Number.isFinite(PLAN_ENTITLEMENTS[plan].contactsPerHost)).toBe(true)
        expect(PLAN_PRICING[plan].extraContactsUsdPer1k).not.toBeNull()
      }
      // Custom publishes no rate and, since 2026-09-07, no unbounded band
      // either: its row is a finite fallback that a contract raises, and the
      // page still reads "Talk to us" for it.
      expect(PLAN_ENTITLEMENTS.enterprise.contactsPerHost).toBe(1_000_000)
      expect(PLAN_PRICING.enterprise.extraContactsUsdPer1k).toBeNull()
    })

    /**
     * THE AI CREDITS RATE ROW (AGL-2900), Starter's cell re-transcribed from
     * the AGL-3203 republish of **2026-09-21** (screen `v0clP6xQl-`, version
     * `ZZkN4U426l`).
     *
     * Starter's dash used to be the page correctly saying the plan sold
     * nothing past a band it did not have. AGL-3203 gave it a 750 band, and a
     * finite band with no rate beside it is usage past a bound that is
     * silently free — the shape `plan-entitlements.spec.ts` forbids on every
     * other plan — so the rate moved onto the row and the page now states it.
     */
    it('AI credits per 1,000 over band — $3 · $3', () => {
      const PUBLISHED = [3, 3]
      expect(PAID.map((p) => PLAN_PRICING[p].extraAssistCreditsUsdPer1k)).toEqual(
        PUBLISHED,
      )
      // It JOINED the ladder at Pro's figure rather than stepping above it:
      // the ladder descends with the tier.
      expect(PUBLISHED[0]).toBe(PUBLISHED[1])
      expect(PLAN_PRICING.enterprise.extraAssistCreditsUsdPer1k).toBeNull()
    })

    /**
     * THE AGLYN AI CARD (AGL-2900, AGL-4144). Since AGL-4144 the card sells
     * ONE add-on, AI credits by the block: "$10 / mo" a block of 5,000
     * credits, on top of the plan's included credits, up to 30 blocks per
     * workspace, on any paid plan. Free sells none; Enterprise by agreement.
     * The v4 frames print the card as "AI credits", "$10 / mo a block", and
     * `build-pricing-tables.mts` reconciles that headline exactly.
     */
    describe('Aglyn AI card', () => {
      it('$10 / mo a block — 5,000 AI credits a month each, on top of the plan', () => {
        expect(AI_CREDIT_BLOCK_MONTHLY_USD).toBe(10)
        expect(AI_CREDIT_BLOCK_YEARLY_USD).toBe(120)
        expect(AI_CREDITS_PER_BLOCK).toBe(5000)
        expect(PAID.every((p) => planSellsAiCredits(p))).toBe(true)
        // On any paid plan that is SOLD; Free and Enterprise sell none, and
        // nor does a removed plan id (AGL-4245).
        expect(
          SELF_SERVE_PLANS.filter((p) => p !== 'free').every((p) => planSellsAiCredits(p)),
        ).toBe(true)
        expect(['business', 'scale', 'advanced', 'agency'].some((p) => planSellsAiCredits(p))).toBe(false)
        expect(planSellsAiCredits('free')).toBe(false)
        expect(planSellsAiCredits('enterprise')).toBe(false)
      })

      it('up to 30 blocks per workspace', () => {
        expect(AI_CREDIT_BLOCKS_MAX).toBe(30)
      })
    })

    /**
     * THE SITE CARE CARD (AGL-3954), transcribed from the republish of
     * **2026-10-19** (screen `v0clP6xQl-`, version `4OlwBbptBB`). The card
     * prints one flat "$49 / mo" for every paid plan, and the "Managed"
     * sentence under the add-ons grid prices Managed Starter as Starter plus
     * the add-on: "$74 a month, or $65 a month billed yearly".
     *
     * The card's other figure — $79 per started hour of extra work — and the
     * Site Care project price list in the panel under the cards (one flat
     * price per job since 2026-11-05, redesign from $749) have no constant to
     * pin: extra time bills as invoice items and projects as one-off
     * invoices (AGL-3959, AGL-3970). The list's figures live in
     * `tools/scripts/publish-pricing-site-care-project-prices.mjs`.
     */
    describe('Site Care add-on card', () => {
      it('$49 / mo — flat, on every paid plan', () => {
        expect(SITE_CARE_ADDON_MONTHLY_USD).toBe(49)
      })

      it('Managed Starter is $74 a month, or $65 a month billed yearly', () => {
        expect(PLAN_PRICING.starter.basePriceMonthlyUsd + SITE_CARE_ADDON_MONTHLY_USD).toBe(74)
        expect(
          PLAN_PRICING.starter.basePriceAnnualMonthlyUsd + SITE_CARE_ADDON_MONTHLY_USD,
        ).toBe(65)
      })
    })
  })

  // ---------------------------------------------------------------------
  // "METERED USAGE". The page publishes the MARKED-UP figure; the table in
  // `usage-metering` holds our cost. Multiplying is the check — a change to
  // either the rate or the markup moves the published number.
  // ---------------------------------------------------------------------
  describe('metered usage', () => {
    it('is applied on Starter and Pro, and on neither end', () => {
      // "On Starter through Agency plans, page views, form submissions, and
      // site storage past the amount your plan includes are metered…" and
      // "Free plans are capped rather than billed, and Enterprise usage is
      // set by your agreement."
      expect(PLAN_PRICING.free.meteredInfraPassThrough).toBe(false)
      expect(PLAN_PRICING.enterprise.meteredInfraPassThrough).toBe(false)
      for (const plan of PUBLISHED_COLUMNS.slice(1)) {
        expect(PLAN_PRICING[plan].meteredInfraPassThrough).toBe(true)
      }
    })

    it('is "our infrastructure cost plus a 30% margin, after card fees"', () => {
      // Version `qE5PwfZM-K` (AGL-3476): the margin is what is kept once
      // Stripe's fee comes off, so every billed rate clears it net.
      expect(METERED_MARKUP).toBe(1.3)
      for (const key of ['storagePerGbMonth', 'perPageView', 'perFormSubmission'] as const) {
        expect(METERED_BILLED_RATES_USD[key] * (1 - 0.029)).toBeGreaterThanOrEqual(
          METERED_UNIT_RATES_USD[key] * METERED_MARKUP,
        )
      }
    })

    /**
     * THE PAGE CAUGHT UP ON 2026-10-02 (AGL-1879, AGL-3444, AGL-3476): screen
     * `v0clP6xQl-`, version `qE5PwfZM-K`, cell `aQCceq6U4W` reads "$0.83 /
     * 1,000". Vercel bills transfer by the decimal GB, production's Firestore
     * is `nam5`, and the analytics beacon runs a function on every view, so a
     * billed view costs $0.615385 per 1,000 at the dearest region, and cost +
     * 30% kept after the card fee, rounded up, is $0.83.
     */
    it('Page views (bandwidth + reads) — $0.83 / 1,000: weight plus requests, at the dearest region, at cost + 30% after card fees', () => {
      /** What the live page says, per 1,000 views (version `qE5PwfZM-K`). */
      const PUBLISHED = 0.83
      expect(METERED_BILLED_RATES_USD.perPageView * 1000).toBeCloseTo(PUBLISHED, 6)
    })

    /**
     * THE PAGE, THE CODE AND THE MEASUREMENT NOW AGREE (AGL-2711).
     *
     * This row spent weeks as the one divergence in this file that was not
     * between `/pricing` and the code. Both said $0.13 per 1,000, and the
     * thing they disagreed with was the physical page a customer's visitor
     * downloads: `perPageView` is a COST, calibrated once against a 627 KB
     * cold load, while the published page measured over a thousand. The meter
     * ran at roughly -19% margin against its own published claim.
     *
     * The standing decision was to reduce the weight rather than reprice the
     * promise. That reduction landed and shipped, the page was re-measured at
     * 976.1 KB on 2026-09-09, and it is still far above 627 KB — so the
     * re-peg the reduction was meant to avoid became the honest move, and the
     * rate went to $0.00016153846, a published $0.21 per 1,000.
     *
     * What this case asserts is the INVERSION, not the arithmetic. The rate is
     * now priced for MORE page than the page weighs, deliberately: charging
     * under cost can only be corrected by charging more, and the headroom is
     * what keeps the next correction pointed downward. A page that grows back
     * past its basis fails here, and that failure is the whole point of the
     * row.
     *
     * ⚠️ THE HEADROOM IS NOW A MARGIN, AND THAT IS A DECISION (2026-09-09).
     * This case used to hold the surplus under 5% — "a rounding of the price,
     * not a margin" — and hours after the re-peg the deferral work in AGL-2710
     * shipped and took the page to 748.5 KB, putting the basis 35% above it.
     * The owner reviewed that and kept the $0.21, on the standing reasoning
     * that it is easy to charge less later and hard to charge more, and that
     * pricing twice in one day is the churn measure-once-price-once exists to
     * prevent.
     *
     * So the 5% bound is gone, and what replaces it is not nothing: the
     * divergence has to equal the ratio that was signed off, which is recorded
     * as `acceptedWeightRatio`. Drift is still caught; only a REVIEWED gap is
     * allowed through, and moving that number is the argument.
     *
     * What the surplus costs is written beside it in the budget file rather
     * than left to be rediscovered: at 748.5 KB the true cost is $0.000119378
     * per view, so the billed rate is 1.76x true cost against a published
     * claim of 1.30x. That is the argument for lowering it once the page
     * settles, and lowering is margin-neutral because
     * `ESTIMATED_PAGE_TRANSFER_BYTES` is the paired half (AGL-2712).
     *
     * `tools/tenant-page-budget.json` holds the measurement and
     * `npm run check:page-view-rate` holds the peg; this asserts the two
     * agree, so the record cannot drift from the rate it describes.
     */
    it('the weight basis covers the page, by the margin that was signed off', () => {
      const { wireCalibration } = JSON.parse(
        readFileSync(
          join(__dirname, '..', '..', '..', 'tools', 'tenant-page-budget.json'),
          'utf8',
        ),
      )
      // The basis is pinned, because moving it IS the re-peg and must be
      // argued. The measurement is not: a re-measure is an ordinary event, and
      // pinning it turned this red for recording the truth.
      expect(wireCalibration.pricedForKb).toBe(1012.8)
      expect(wireCalibration.measuredKb).toBeGreaterThan(0)
      // The rate is the one the recorded basis implies, at the per-KB cost the
      // 2026-08-09 calibration fixed — its transfer share re-priced at
      // Vercel's dearest region by the decimal GB, and its reads at nam5
      // (AGL-3444). Seven places, because the rate is the 2026-09-09 peg plus
      // those re-prices rather than a round cost, and the two part company
      // below that.
      const usdPerKb =
        0.0001 / 627 +
        (0.35 * 1024) / 1e9 -
        0.15 / (1024 * 1024) +
        (40 * 0.0000003) / 627
      expect(METERED_UNIT_RATES_USD.perPageView).toBeCloseTo(
        usdPerKb * wireCalibration.pricedForKb,
        7,
      )
      // The basis covers the page rather than falling short of it. This is the
      // assertion that inverted: it read `toBeGreaterThan(rate * 1.5)` while
      // the meter was under-priced.
      const impliedByMeasured = usdPerKb * wireCalibration.measuredKb
      expect(impliedByMeasured).toBeLessThan(
        METERED_UNIT_RATES_USD.perPageView,
      )
      // …and the size of that gap is the one that was reviewed, not whatever
      // the page happens to weigh today. `acceptedWeightRatio` is where the
      // decision is written down, so a page that drifts without anyone looking
      // fails here even though the basis still covers it.
      expect(
        wireCalibration.measuredKb / wireCalibration.pricedForKb,
      ).toBeLessThanOrEqual(wireCalibration.acceptedWeightRatio)
      expect(impliedByMeasured).toBeCloseTo(
        METERED_UNIT_RATES_USD.perPageView * wireCalibration.acceptedWeightRatio,
        6,
      )
      // Rounded the way a published figure is: at the cheapest region's
      // transfer the weight basis lands on the $0.21 per 1,000 the page once
      // quoted. A billed view now adds the dearest region's transfer and the
      // CDN request term to it.
      expect(
        Math.round(
          ((0.0001 * wireCalibration.pricedForKb) / 627) *
            METERED_MARKUP *
            1000 *
            100,
        ) / 100,
      ).toBe(0.21)
    })

    /**
     * THE PAGE CAUGHT UP ON 2026-10-02 (AGL-3444, AGL-3476): cell
     * `_4aeO1e1lf`, version `qE5PwfZM-K`, reads "$0.083 / 1,000". The
     * submission's POST is also a CDN request with bytes through the CDN and
     * the function, priced at the dearest region, and the price keeps cost +
     * 30% after the card fee, rounded up (`METERED_UNIT_RATES_USD` carries the
     * working).
     */
    it('Form submissions — $0.083 / 1,000, at cost + 30% after card fees', () => {
      /** What the live page says, per 1,000 submissions. */
      const PUBLISHED = 0.083
      expect(METERED_BILLED_RATES_USD.perFormSubmission * 1000).toBeCloseTo(PUBLISHED, 6)
    })

    it('Site media & file storage — $0.0349 / GB-mo', () => {
      // Version `qE5PwfZM-K` (AGL-3476).
      expect(METERED_BILLED_RATES_USD.storagePerGbMonth).toBeCloseTo(0.0349, 6)
    })
  })

  /**
   * THE MARKETPLACE TAKE RATE (AGL-2194 P8), published 2026-08-24.
   *
   * Until that date `/pricing` stated this NOWHERE — grepping the live page
   * for "take rate", "revenue share" and "20%" returned zero hits, while
   * `checkout.ts` charged it on every marketplace sale. A publisher on
   * Advanced read "0%" under a heading that says *what Aglyn takes on a sale*
   * and kept 80% of their listing sale. That is the one number on this page
   * where the product charged MORE than the page disclosed.
   *
   * The sentence now published under TRANSACTION FEES reads:
   *
   *   "Selling through the Aglyn marketplace is separate from the rates above
   *    and does not step down with your plan: Aglyn keeps 20% of a marketplace
   *    listing sale on every paid plan, and 30% on Free."
   *
   * Pinned here for the same reason as every other row in this file: the other
   * side of the comparison is OUTSIDE the repo, so these are transcriptions of
   * what the public page served, not values derived from the constants. If
   * `marketplaceFeePct` moves and this file is not updated in the same commit,
   * the published sentence has silently become false — which is exactly how
   * the pre-2026-08-09 metered rates rotted.
   */
  describe('marketplace take rate — fetched 2026-08-24', () => {
    it('is 30% on Free', () => {
      expect(PLAN_ENTITLEMENTS.free.marketplaceFeePct).toBe(30)
    })

    it('is 20% on EVERY paid plan, enterprise included', () => {
      const paid = (Object.keys(PLAN_ENTITLEMENTS) as OrgPlan[]).filter(
        (plan) => plan !== 'free',
      )
      // Named rather than a loop body assertion so a failure prints WHICH plan
      // drifted, not merely that one did.
      expect(
        Object.fromEntries(
          paid.map((plan) => [plan, PLAN_ENTITLEMENTS[plan].marketplaceFeePct]),
        ),
      ).toEqual(Object.fromEntries(paid.map((plan) => [plan, 20])))
    })

    it('is NOT reduced by the storefront transaction fee, which reaches 0%', () => {
      // The published sentence claims the marketplace rate "does not step down
      // with your plan". That claim is only meaningful because the storefront
      // ladder beside it DOES reach zero — if both fell to 0% the sentence
      // would be noise. Custom is where they diverge since pricing v4: its
      // storefront fee is 0% and the marketplace still keeps 20%.
      expect(PLAN_ENTITLEMENTS.enterprise.transactionFeeDigitalPct).toBe(0)
      expect(PLAN_ENTITLEMENTS.enterprise.transactionFeePhysicalPct).toBe(0)
      expect(PLAN_ENTITLEMENTS.enterprise.marketplaceFeePct).toBe(20)
    })
  })
})
